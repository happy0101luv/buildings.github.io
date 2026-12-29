import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const site = new URL("https://example.test/buildings.github.io/");
const manifestPath = new URL("../manifest.json", import.meta.url);
const manifestUrl = new URL("manifest.json", site);

test("all workspace entries share one standalone Home Screen app scope", async () => {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const start = new URL(manifest.start_url, manifestUrl);
  const scope = new URL(manifest.scope, manifestUrl);
  assert.equal(manifest.name, "收放有度");
  assert.equal(manifest.short_name, manifest.name);
  assert.equal(manifest.display, "standalone");
  assert.equal(start.href, site.href);
  assert.equal(scope.href, site.href);
  assert.equal(new URL(manifest.id, start).href, site.href);

  const entries = [
    ["index.html", ""],
    ["buyer/index.html", "buyer/"],
    ["mini program/workspace.html", "mini%20program/workspace.html?workspace=1#/dashboard"],
    ["mini program/workspace.html", "mini%20program/workspace.html?workspace=1#/profile"],
    ["mini program/index.html", "mini%20program/index.html?workspace=1#/profile"],
    ["view/index.html", "view/index.html?workspace=1&pane=my#/profile"],
  ];
  for (const [filename, entry] of entries) {
    const html = await readFile(new URL(`../${filename}`, import.meta.url), "utf8");
    const route = new URL(entry, site);
    const link = /rel="manifest" href="([^"]+)"/.exec(html);
    assert.ok(link, filename);
    assert.equal(route.origin, scope.origin);
    assert.ok(route.pathname.startsWith(scope.pathname), route.href);
    assert.equal(new URL(link[1], route).href, manifestUrl.href);
    assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/);
    assert.match(html, /name="apple-mobile-web-app-title" content="收放有度"/);
    const icon = /rel="apple-touch-icon" href="([^"]+)"/.exec(html);
    assert.equal(new URL(icon[1], route).href, new URL("assets/brand/shoufang-180.png", site).href);
  }
});

test("the Home Screen icons match their declared PNG sizes", async () => {
  const { icons } = JSON.parse(await readFile(manifestPath, "utf8"));
  for (const { src, sizes } of [...icons, { src: "assets/brand/shoufang-180.png", sizes: "180x180" }]) {
    const bytes = await readFile(new URL(src, manifestPath));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes);
  }
});
