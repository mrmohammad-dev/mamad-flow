import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
const out = "../mamad_flow/static/";
const result = await build({
  entryPoints: ["app.jsx"],
  bundle: true,
  minify: true,
  metafile: true,
  target: "es2022",
  jsx: "automatic",
  outfile: out + "app.js",
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
const libs = new Set(["@fontsource-variable/inter"]);
for (const f of Object.keys(result.metafile.inputs)) {
  if (!f.startsWith("node_modules/")) continue;
  const chunks = f.slice(13).split("/");
  libs.add(chunks.slice(0, chunks[0].startsWith("@") ? 2 : 1).join("/"));
}
const notices = [];
for (const lib of [...libs].sort()) {
  const folder = path.join("node_modules", lib);
  const file = fs.readdirSync(folder).find((f) => /^licen[cs]e(\..+)?$/i.test(f));
  if (!file) throw Error("Missing license for " + lib);
  notices.push(
    lib +
      "\n\n" +
      fs
        .readFileSync(path.join(folder, file), "utf8")
        .trimEnd()
        .replace(/[ \t]+$/gm, ""),
  );
}
fs.writeFileSync(out + "THIRD_PARTY.txt", notices.join("\n\n------------------\n\n") + "\n");
fs.copyFileSync(
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  out + "inter.woff2",
);
