const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

const path = resolve(__dirname, "../mini program/index.html");
const workspacePath = resolve(__dirname, "../mini program/workspace.html");
const panePath = resolve(__dirname, "../view/index.html");
const index = pathToFileURL(path);
const html = readFileSync(path, "utf8");
const homepage = readFileSync(resolve(__dirname, "../index.html"), "utf8");
const homePanel = /<!-- workspace-home-start -->([\s\S]*?)<!-- workspace-home-end -->/.exec(homepage)?.[1];
if (!homePanel) throw new Error("Workspace homepage markup is missing");
const template = /(<template id="workspaceHomeTemplate">)[\s\S]*?(<\/template>)/;
if (!template.test(html)) throw new Error("Workspace homepage template is missing");
const withHome = html.replace(template, (_match, start, end) => start + homePanel.replace(/((?:src|href)=")\.\//g, "$1../") + end);
const updated = withHome.replace(/<(script|link)\b[^>]*>/gi, (tag, type) => {
  const script = type.toLowerCase() === "script";
  if (!script && !/\srel="(?:stylesheet|workspace-deferred)"/i.test(tag)) return tag;
  const source = (script ? /\ssrc="([^"]+)"/i : /\shref="([^"]+)"/i).exec(tag)?.[1];
  if (!source) return tag;
  const url = new URL(source.replaceAll("&amp;", "&"), index);
  if (url.protocol !== "file:") return tag;

  const text = readFileSync(url, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const hash = createHash("sha256").update(text).digest("hex");
  const clean = tag.replace(/\sdata-shell-sha256="[^"]*"/i, "");
  return clean.replace(/\s*(\/?>)$/, (_end, closing) => ' data-shell-sha256="' + hash + '"' + (closing === "/>" ? " " : "") + closing);
});
const pane = updated.replace(/(<(?:script|link)\b[^>]*\s(?:src|href)=")\.\//gi, "$1../mini%20program/");

if (process.argv.includes("--check")) {
  const matches = (path, expected) => {
    try { return readFileSync(path, "utf8") === expected; }
    catch (error) { if (error.code !== "ENOENT") throw error; return false; }
  };
  if (updated !== html || !matches(workspacePath, updated) || !matches(panePath, pane)) {
    process.stderr.write("Mini Program asset hashes are stale. Run node scripts/update-mini-shell-integrity.cjs.\n");
    process.exitCode = 1;
  }
} else {
  if (updated !== html) writeFileSync(path, updated);
  writeFileSync(workspacePath, updated);
  mkdirSync(dirname(panePath), { recursive: true });
  writeFileSync(panePath, pane);
}
