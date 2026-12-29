(function () {
  "use strict";

  const script = document.currentScript?.src ?? new URL("../assets/workspace-navigation.js", location.href);
  const site = new URL("../", script);
  const local = location.hostname === "127.0.0.1" && location.port === "4322";
  const root = local ? new URL("/workspace/", location.origin) : site;
  const releasePath = /^(\/workspace\/releases\/(\d+\.\d+\.\d+)\/)/;
  const running = releasePath.exec(location.pathname);
  const release = running?.[2] ?? "";
  const releaseKey = "wanwu-workspace-active-release";
  const versionPattern = /^\d+\.\d+\.\d+$/;
  const compareVersions = (left, right) => {
    const parts = right.split(".").map(Number);
    return left.split(".").map(Number).reduce((result, part, index) => result || part - parts[index], 0);
  };
  const preferenceKey = "wanwu-workspace-view";
  const viewport = matchMedia("(max-width: 660px)");
  const requested = new URLSearchParams(location.search).get("view");
  const pane = window.parent !== window && new URLSearchParams(location.search).has("pane");
  const valid = value => value === "web" || value === "mini";
  let fallback = valid(requested) ? requested : null;

  function view() {
    try {
      const saved = localStorage.getItem(preferenceKey);
      if (valid(saved)) return saved;
    } catch {}
    return fallback ?? (viewport.matches ? "mini" : "web");
  }

  function setView(value) {
    if (!valid(value)) return;
    fallback = value;
    try { localStorage.setItem(preferenceKey, value); } catch {}
  }

  function activeRelease() {
    try {
      const saved = localStorage.getItem(releaseKey);
      if (release && versionPattern.test(saved) && compareVersions(saved, release) > 0) return saved;
    } catch {}
    return release;
  }

  function releaseBase(version) {
    return version ? new URL(`releases/${version}/`, root) : root;
  }

  function url(destination, { from, panel } = {}) {
    const paths = { home: "", buyer: "buyer/", legacyBuyer: "http://127.0.0.1:4336/index.html" };
    const path = paths[destination] ?? (local ? "mini%20program/index.html" : "mini%20program/workspace.html");
    const link = new URL(path, local ? releaseBase(pane ? release : activeRelease()) : site);
    link.searchParams.set("view", view());
    if (destination !== "home") link.searchParams.set("workspace", "1");
    if (destination === "legacyBuyer") link.searchParams.set("legacy", "1");
    if (from) link.searchParams.set("from", from);
    if (panel) link.searchParams.set("panel", panel);
    if (destination === "my") link.hash = "/profile";
    if (destination === "wanwu") link.hash = "/dashboard";
    return link.href;
  }

  function watch(callback) {
    viewport.addEventListener("change", callback);
    addEventListener("storage", event => { if (event.key === preferenceKey || event.key === releaseKey || event.key === null) callback(); });
    addEventListener("pageshow", callback);
  }

  async function installedRelease(signal) {
    const response = await fetch(new URL("/__workspace_release", root), { cache: "no-store", signal });
    if (!response.ok) throw new Error("本机服务尚未提供完整的工作台版本");
    const manifest = await response.json();
    if (!versionPattern.test(manifest?.version) || !Array.isArray(manifest.files) || !manifest.files.length) {
      throw new Error("无法读取本机工作台发布清单");
    }
    return manifest;
  }

  async function verifyRelease(manifest, signal, report) {
    const base = releaseBase(manifest.version);
    const files = manifest.files.map(({ path, sha256, size }) => ({ name: path, sha256, size, state: "waiting" }));
    const entrypoints = new Set(["index.html", "buyer/index.html", "mini program/index.html", "view/index.html"]);
    for (const { name, sha256, size } of files) {
      if (typeof name !== "string" || !name.split("/").every(part => /^[\w .-]+$/.test(part) && !part.startsWith("."))
        || !/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size <= 0) throw new Error("工作台发布清单包含无效资源");
      entrypoints.delete(name);
    }
    if (entrypoints.size) throw new Error("工作台发布清单缺少入口");
    const update = () => report(files.map(file => ({ ...file })));
    let index = 0;
    let failed;
    const verify = async () => {
      while (!failed && index < files.length) {
        const file = files[index++];
        try {
          file.state = "downloading";
          update();
          const response = await fetch(new URL(file.name, base), { cache: "no-store", signal });
          if (!response.ok || response.redirected) throw new Error("文件无法读取");
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength !== file.size) throw new Error("文件长度与发布清单不一致");
          const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
          if (digest !== file.sha256) throw new Error("文件校验失败");
          file.state = "ready";
        } catch (error) {
          failed ??= new Error(`${file.name} · ${error.message}`);
          file.state = "failed";
          file.reason = error.message;
        }
        file.at = Date.now();
        update();
      }
    };
    await Promise.all(Array.from({ length: 4 }, verify));
    if (failed) throw failed;
  }

  function switchToRelease(version, publish = false) {
    if (pane && window.parent.WanwuWorkspaceShell) return window.parent.WanwuWorkspaceShell.reload(version, publish);
    if (!running || !versionPattern.test(version) || compareVersions(version, release) <= 0) return;
    if (publish) {
      try {
        if (compareVersions(version, activeRelease()) >= 0) localStorage.setItem(releaseKey, version);
        else version = activeRelease();
      } catch {}
    }
    const target = new URL(location.href);
    target.pathname = releaseBase(version).pathname + target.pathname.slice(running[1].length);
    location.replace(target);
  }

  async function prepareWorkspaceRelease(version) {
    if (local || !versionPattern.test(version) || !navigator.serviceWorker || !window.caches) return;
    const registration = await workspaceRegistration;
    if (!registration) throw new Error("暂时无法准备新版工作台，请重试");
    await registration.update();
    const cacheName = `shoufang-workspace:${root.pathname}:${version}:${root.pathname}`;
    const deadline = Date.now() + 20000;
    while (!await caches.match(new URL("index.html", root), { cacheName })) {
      if (Date.now() >= deadline) throw new Error("新版首页和买手尚未准备好，请稍后重试");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }

  function showReleaseNotice() {
    const next = activeRelease();
    let notice = document.getElementById("workspaceReleaseNotice");
    if (next === release) { notice?.remove(); return; }
    if (!notice) {
      const style = document.createElement("link");
      style.rel = "stylesheet";
      style.href = new URL("assets/workspace-release.css", releaseBase(release)).href;
      document.head.append(style);
      notice = document.createElement("aside");
      notice.id = "workspaceReleaseNotice";
      const label = document.createElement("span");
      label.setAttribute("role", "status");
      const action = document.createElement("button");
      action.type = "button";
      action.textContent = "更新此页";
      action.onclick = () => switchToRelease(activeRelease());
      notice.append(label, action);
      document.body.append(notice);
    }
    notice.querySelector("span").textContent = `收放有度 v${next} 已就绪`;
  }

  function followLink(event, navigate) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.("a[href]");
    if (!anchor || anchor.hasAttribute("download") || anchor.target && anchor.target !== "_self") return;
    navigate(new URL(anchor.href), event);
  }

  if (pane) {
    document.documentElement.dataset.workspacePane = "true";
    document.addEventListener("click", event => followLink(event, (link, click) => {
      window.parent.WanwuWorkspaceShell?.follow(window, link, click);
    }));
  }
  let workspaceRegistration;
  window.WanwuWorkspace = { view, setView, url, watch, local, pane, release, installedRelease, compareVersions, verifyRelease, switchToRelease, prepareWorkspaceRelease };
  if (!pane && navigator.serviceWorker && (!local || release)
    && (!location.pathname.includes('/mini%20program/') || new URLSearchParams(location.search).get('workspace') === '1')) {
    const worker = new URL(local ? '/workspace-offline.js' : 'workspace-offline.js', site);
    if (local) worker.searchParams.set('release', release);
    const scope = local ? '/' : root.pathname;
    workspaceRegistration = navigator.serviceWorker.getRegistration(new URL(scope, location.origin).href).then(registration => {
      const active = registration?.active || registration?.waiting || registration?.installing;
      const installed = active && new URL(active.scriptURL).searchParams.get('release');
      if (local && versionPattern.test(installed) && compareVersions(installed, release) > 0) return;
      return navigator.serviceWorker.register(worker.href, { scope, updateViaCache: 'none' });
    }).catch(() => {});
  }
  if (release) {
    watch(() => { if (document.body) showReleaseNotice(); });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showReleaseNotice, { once: true });
    else showReleaseNotice();
  }
})();
