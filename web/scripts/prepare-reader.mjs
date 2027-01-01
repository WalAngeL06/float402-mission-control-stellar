// Stage local runtime assets from the locked dependencies. No external CDN.
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const web = join(import.meta.dirname, "..");
const out = join(web,"public","ocr");
await mkdir(out,{recursive:true});
for (const file of [
  "pdfjs-dist/build/pdf.worker.min.mjs",
  "tesseract.js/dist/worker.min.js",
  "tesseract.js-core/tesseract-core-lstm.wasm.js",
  "tesseract.js-core/tesseract-core-lstm.wasm",
  ...["eng","tur"].map(lang=>"@tesseract.js-data/"+lang+"/4.0.0_best_int/"+lang+".traineddata.gz")
]) {
  await copyFile(join(web,"node_modules",file),join(out,file.split("/").at(-1)));
}
