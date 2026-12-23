// Reading product barcodes from camera frames. The WebView on Windows has no BarcodeDetector, so
// this uses ZXing compiled to WebAssembly, loaded from the app itself (never from a CDN).
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

let prepared = false;

/** The retail barcode (EAN/UPC) in a frame, or undefined. */
export async function readProductCode(frame: ImageData): Promise<string | undefined> {
  if (!prepared) {
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) } });
    prepared = true;
  }
  const hits = await readBarcodes(frame, { formats: ["EAN13", "EAN8", "UPCA", "UPCE"], tryHarder: true, maxNumberOfSymbols: 1 });
  return hits.find((h) => h.isValid && h.text)?.text;
}
