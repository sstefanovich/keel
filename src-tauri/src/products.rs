//! Barcode lookup for the Cellar and the Stores: Open Food Facts first (free, no key; good for
//! coffee, tea and spices), then UPCitemdb's free trial (better for wine and spirits). The page
//! reads the answer: this only fetches it.

use std::time::Duration;

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProductAnswer {
    /// "openfoodfacts" or "upcitemdb"
    source: String,
    /// The response as sent
    body: String,
}

/// A retail barcode: 8 to 14 digits (EAN-8, UPC-A, EAN-13, GTIN-14).
pub fn clean_code(code: &str) -> Option<String> {
    let digits: String = code.chars().filter(|c| !c.is_whitespace() && *c != '-').collect();
    (digits.len() >= 8 && digits.len() <= 14 && digits.chars().all(|c| c.is_ascii_digit())).then_some(digits)
}

/// What a barcode is, from whichever service knows it; None when neither does.
#[tauri::command]
pub async fn product_lookup(code: String) -> Result<Option<ProductAnswer>, String> {
    let Some(code) = clean_code(&code) else { return Err("That doesn't look like a product barcode".into()) };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        // Open Food Facts asks API clients to say who they are
        .user_agent("Keel/0.1 (personal pantry; https://github.com/sstefanovich/keel)")
        .build()
        .map_err(|e| e.to_string())?;
    let mut reached = false;

    let off = client
        .get(format!("https://world.openfoodfacts.org/api/v2/product/{code}.json"))
        .query(&[("fields", "product_name,generic_name,brands,quantity,origins,categories,image_front_url,image_url")])
        .send()
        .await;
    if let Ok(res) = off {
        reached = true;
        if res.status().is_success() {
            let body = res.text().await.map_err(|e| e.to_string())?;
            let found = serde_json::from_str::<serde_json::Value>(&body).ok().and_then(|j| j.get("status").and_then(|s| s.as_i64())) == Some(1);
            if found {
                return Ok(Some(ProductAnswer { source: "openfoodfacts".into(), body }));
            }
        }
    }

    let upc = client.get("https://api.upcitemdb.com/prod/trial/lookup").query(&[("upc", code.as_str())]).send().await;
    if let Ok(res) = upc {
        reached = true;
        if res.status().is_success() {
            let body = res.text().await.map_err(|e| e.to_string())?;
            let found = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|j| j.get("items").and_then(|i| i.as_array()).map(|a| !a.is_empty()))
                == Some(true);
            if found {
                return Ok(Some(ProductAnswer { source: "upcitemdb".into(), body }));
            }
        } else if res.status().as_u16() == 429 {
            return Err("The barcode lookup is busy for today; fill it in by hand".into());
        }
    }

    if reached { Ok(None) } else { Err("Couldn't reach the barcode lookup (are you online?)".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_8_to_14_digits() {
        assert_eq!(clean_code(" 0 12345-678905 "), Some("012345678905".into()));
        assert_eq!(clean_code("1234567"), None);
        assert_eq!(clean_code("12345abc"), None);
    }
}
