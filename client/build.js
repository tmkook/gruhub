import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
for (const file of ["index.html", "style.css", "app.js"]) {
  await copyFile("src/" + file, "dist/" + file);
}
await copyFile(
  "node_modules/basecoat-css/dist/basecoat-vega.cdn.min.css",
  "dist/basecoat.css",
);
