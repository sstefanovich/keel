//! Bookmarks from the Chromium browsers on this computer (Edge, Chrome, Brave), for importing into
//! Waypoints. Each profile keeps them in a JSON file named `Bookmarks`; Keel only reads it (the
//! browser rewrites it from its own copy, so writing to it would be lost or worse). Parsing is done
//! in the app, so this just finds the files and the profiles' names.

use std::collections::HashMap;
use std::path::Path;

#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfile {
    /// "Edge", "Chrome" or "Brave"
    browser: String,
    /// The profile's folder ("Default", "Profile 1")
    profile: String,
    /// The profile's name as the browser shows it ("Work", "Personal"), else the folder
    name: String,
    /// The Bookmarks file, as is
    json: String,
}

/// Where each browser keeps its profiles, under %LOCALAPPDATA%.
const BROWSERS: [(&str, &str); 3] = [
    ("Edge", "Microsoft/Edge/User Data"),
    ("Chrome", "Google/Chrome/User Data"),
    ("Brave", "BraveSoftware/Brave-Browser/User Data"),
];

/// Profile folder → shown name, from a browser's "Local State" file.
fn profile_names(local_state: &str) -> HashMap<String, String> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(local_state) else { return HashMap::new() };
    let Some(cache) = v.pointer("/profile/info_cache").and_then(|c| c.as_object()) else { return HashMap::new() };
    cache
        .iter()
        .filter_map(|(dir, info)| {
            let name = info.get("name")?.as_str()?.trim();
            (!name.is_empty()).then(|| (dir.clone(), name.to_string()))
        })
        .collect()
}

fn profiles_in(browser: &str, user_data: &Path) -> Vec<BrowserProfile> {
    let names = std::fs::read_to_string(user_data.join("Local State")).map(|s| profile_names(&s)).unwrap_or_default();
    let Ok(entries) = std::fs::read_dir(user_data) else { return vec![] };
    let mut out: Vec<BrowserProfile> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let profile = e.file_name().to_string_lossy().into_owned();
            let json = std::fs::read_to_string(e.path().join("Bookmarks")).ok()?;
            Some(BrowserProfile {
                browser: browser.to_string(),
                name: names.get(&profile).cloned().unwrap_or_else(|| profile.clone()),
                profile,
                json,
            })
        })
        .collect();
    // "Default" first, then "Profile 1", "Profile 2"…
    out.sort_by_key(|p| (p.profile != "Default", p.profile.len(), p.profile.clone()));
    out
}

/// Every Edge, Chrome and Brave profile on this computer that has bookmarks.
#[tauri::command]
pub async fn browser_bookmarks() -> Result<Vec<BrowserProfile>, String> {
    let Some(local) = std::env::var_os("LOCALAPPDATA") else { return Ok(vec![]) };
    let local = Path::new(&local);
    Ok(BROWSERS.iter().flat_map(|(browser, rel)| profiles_in(browser, &local.join(rel))).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_profile_names() {
        let names = profile_names(r#"{"profile":{"info_cache":{"Default":{"name":"Work"},"Profile 1":{"name":" Personal "},"Profile 2":{"name":""}}}}"#);
        assert_eq!(names.get("Default").map(String::as_str), Some("Work"));
        assert_eq!(names.get("Profile 1").map(String::as_str), Some("Personal"));
        assert!(!names.contains_key("Profile 2"));
        assert!(profile_names("nope").is_empty());
    }

    #[test]
    fn finds_profiles_with_bookmarks() {
        let dir = std::env::temp_dir().join(format!("keel-bm-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for p in ["Default", "Profile 1", "Profile 10", "System Profile"] {
            std::fs::create_dir_all(dir.join(p)).unwrap();
        }
        std::fs::write(dir.join("Default/Bookmarks"), "{}").unwrap();
        std::fs::write(dir.join("Profile 10/Bookmarks"), "{\"a\":1}").unwrap();
        std::fs::write(dir.join("Profile 1/Bookmarks"), "{}").unwrap();
        std::fs::write(dir.join("Local State"), r#"{"profile":{"info_cache":{"Profile 1":{"name":"Home"}}}}"#).unwrap();
        let found = profiles_in("Edge", &dir);
        let _ = std::fs::remove_dir_all(&dir);
        let got: Vec<_> = found.iter().map(|p| (p.profile.as_str(), p.name.as_str())).collect();
        assert_eq!(got, vec![("Default", "Default"), ("Profile 1", "Home"), ("Profile 10", "Profile 10")]);
        assert_eq!(found[2].json, "{\"a\":1}");
    }
}
