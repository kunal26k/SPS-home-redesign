// Copies the Hairline ESM build into vendor/ so the static page can import it without a bundler or CDN.
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("vendor", { recursive: true });
copyFileSync("node_modules/@lucasmarkes/hairline/dist/index.js", "vendor/hairline.js");
copyFileSync("node_modules/@lucasmarkes/hairline/LICENSE", "vendor/hairline.LICENSE");
console.log("vendor/hairline.js updated");
