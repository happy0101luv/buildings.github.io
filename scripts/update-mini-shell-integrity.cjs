const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const path = resolve(__dirname, "../mini program/index.html");
const workspacePath = resolve(__dirname, "../mini program/workspace.html");
const index = pathToFileURL(path);
const html = readFileSync(path, "utf8");
const updated = html.replace(/<(script|link)\b[^>]*>/gi, (tag, type) => {
  const script = type.toLowerCase() === "script";
  if (!script && !/\srel="stylesheet"/i.test(tag)) return tag;
  const source = (script ? /\ssrc="([^"]+)"/i : /\shref="([^"]+)"/i).exec(tag)?.[1];
  if (!source) return tag;
  const url = new URL(source.replaceAll("&amp;", "&"), index);
  if (url.protocol !== "file:") return tag;

  const text = readFileSync(url, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const hash = createHash("sha256").update(text).digest("hex");
  const clean = tag.replace(/\sdata-shell-sha256="[^"]*"/i, "");
  return clean.replace(/\s*(\/?>)$/, (_end, closing) => ' data-shell-sha256="' + hash + '"' + (closing === "/>" ? " " : "") + closing);
});

if (process.argv.includes("--check")) {
  let workspace = "";
  try { workspace = readFileSync(workspacePath, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (updated !== html || workspace !== updated) {
    process.stderr.write("Mini Program asset hashes are stale. Run node scripts/update-mini-shell-integrity.cjs.\n");
    process.exitCode = 1;
  }
} else {
  if (updated !== html) writeFileSync(path, updated);
  writeFileSync(workspacePath, updated);
}
