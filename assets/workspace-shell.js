(function () {
  "use strict";
  const workspace = window.WanwuWorkspace;
  const container = document.getElementById("workspacePanes");
  if (!workspace || !container) return;

  const base = new URL("../", document.currentScript.src);
  const version = document.querySelector('meta[name="workspace-version"]').content;
  const home = document.querySelector("[data-workspace-home]");
  const tabs = document.querySelector(".workspace-tabs");
  const loading = document.getElementById("workspaceLoading");
  const loadingStatus = loading.querySelector("[role=status]");
  const retry = loading.querySelector("button");
  const labels = { buyer: "买手 Buyer", wanwu: "玩物不丧志", my: "我的" };
  const defaultRoutes = { wanwu: "#/dashboard", my: "#/profile" };
  const panes = new Map();
  const miniPaths = ["mini%20program/index.html", "mini%20program/workspace.html", "view/index.html"].map(path => new URL(path, base).pathname);
  let active;
  let homeFocus;
  let homeScroll = 0;

  function currentScreen() {
    const params = new URLSearchParams(location.search);
    const screen = params.get("screen");
    if (!Object.hasOwn(labels, screen)) return { screen: "home" };
    return {
      screen,
      route: screen === "wanwu" && /^#\/buyer-order-detail\?id=/.test(params.get("order") || "") ? params.get("order") : "",
      backup: screen === "my" && params.get("panel") === "backup",
    };
  }

  function frameUrl({ screen, route, backup }) {
    const url = new URL(screen === "buyer" ? "buyer/" : "view/index.html", base);
    url.searchParams.set("workspace", "1");
    url.searchParams.set("view", workspace.view());
    url.searchParams.set("pane", screen);
    url.searchParams.set("workspace-version", version);
    if (backup) {
      url.searchParams.set("from", "buyer");
      url.searchParams.set("panel", "backup");
    }
    url.hash = route || defaultRoutes[screen] || "";
    return url;
  }

  function applyDestination(pane, { route, backup }) {
    if (route && pane.frame.contentWindow.location.hash !== route) {
      pane.frame.contentWindow.location.replace(route);
    }
    if (backup) pane.frame.contentWindow.dispatchEvent(new Event("workspace-show-backup"));
  }

  function show(destination, moveFocus = false) {
    const { screen } = destination;
    const old = active;
    if (old === "home" && screen !== "home") homeScroll = window.scrollY;
    if (old && old !== screen) panes.get(old)?.frame.contentWindow.dispatchEvent(new Event("workspace-pane-leave"));
    active = screen;
    const isHome = screen === "home";
    container.hidden = isHome;
    for (const pane of panes.values()) pane.frame.hidden = pane.screen !== screen || !pane.ready;
    home.hidden = tabs.hidden = !isHome;
    if (isHome) {
      document.title = "收放有度";
      window.scrollTo(0, homeScroll);
      if (moveFocus) homeFocus?.focus({ preventScroll: true });
      return;
    }
    document.title = labels[screen] + " · 收放有度";
    retry.hidden = true;
    let pane = panes.get(screen);
    if (!pane) {
      const frame = document.createElement("iframe");
      frame.className = "workspace-pane";
      frame.dataset.screen = screen;
      frame.title = labels[screen];
      frame.setAttribute("allow", "clipboard-read 'self'; clipboard-write 'self'");
      frame.hidden = true;
      pane = { screen, frame, ready: false, destination };
      panes.set(screen, pane);
      frame.addEventListener("load", function loaded() {
        pane.ready = Boolean(frame.contentDocument?.querySelector(screen === "buyer" ? "#recordList" : "#phoneShell"));
        pane.failed = !pane.ready;
        if (pane.ready) {
          frame.removeEventListener("load", loaded);
          applyDestination(pane, pane.destination);
        }
        if (active !== screen) return;
        frame.hidden = !pane.ready;
        loading.hidden = pane.ready;
        retry.hidden = pane.ready;
        if (!pane.ready) loadingStatus.textContent = `${labels[screen]}暂时无法打开`;
        if (pane.ready && moveFocus) frame.focus({ preventScroll: true });
      });
      frame.src = frameUrl(destination).href;
      container.append(frame);
    } else {
      pane.destination = destination;
      if (pane.ready) {
        applyDestination(pane, destination);
        if (moveFocus) pane.frame.focus({ preventScroll: true });
      }
    }
    loading.hidden = pane.ready;
    if (!pane.ready) {
      retry.hidden = !pane.failed;
      loadingStatus.textContent = pane.failed ? `${labels[screen]}暂时无法打开` : `正在打开${labels[screen]}…`;
    }
  }

  function open(destination, anchor) {
    const previous = currentScreen();
    const { screen, route, backup } = destination;
    if (active === "home" && anchor instanceof HTMLElement) homeFocus = anchor;
    if (screen !== previous.screen || route !== previous.route || Boolean(backup) !== Boolean(previous.backup)) {
      const url = new URL(location.href);
      if (screen === "home") url.searchParams.delete("screen");
      else url.searchParams.set("screen", screen);
      if (route) url.searchParams.set("order", route); else url.searchParams.delete("order");
      if (backup) url.searchParams.set("panel", "backup"); else url.searchParams.delete("panel");
      history.pushState(null, "", url);
    }
    show(destination, true);
  }

  function follow(source, url, event) {
    const pane = source === window ? null : panes.get(active);
    if (source !== window && pane?.frame.contentWindow !== source) return;
    if (url.origin !== base.origin) return;
    let destination;
    if ([base.pathname, new URL("index.html", base).pathname].includes(url.pathname)) destination = { screen: "home" };
    if ([new URL("buyer/", base).pathname, new URL("buyer/index.html", base).pathname].includes(url.pathname)) destination = { screen: "buyer" };
    if (miniPaths.includes(url.pathname)) {
      if (url.hash === "#/dashboard") destination = { screen: "wanwu" };
      if (url.hash === "#/profile") destination = { screen: "my", backup: url.searchParams.get("panel") === "backup" };
      if (/^#\/buyer-order-detail\?id=/.test(url.hash)) destination = { screen: "wanwu", route: url.hash };
    }
    if (!destination) return;
    event.preventDefault();
    open(destination, event.target.closest("a"));
  }

  async function reload(nextVersion, publish) {
    if (workspace.local) return workspace.switchToRelease(nextVersion, publish);
    if (navigator.serviceWorker) {
      const registration = await navigator.serviceWorker.getRegistration(base.href);
      if (registration) {
        await registration.update();
        const cacheName = `shoufang-workspace:${base.pathname}:${nextVersion}:${base.pathname}`;
        const key = new URL("index.html", base);
        const deadline = Date.now() + 30000;
        while (!await caches.match(key, { cacheName })) {
          if (Date.now() >= deadline) throw new Error("新版首页和买手尚未准备好，请稍后重试");
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
    }
    const url = new URL(location.href);
    url.searchParams.set("wanwu-version-check", Date.now());
    location.replace(url);
  }

  window.WanwuWorkspaceShell = { follow, reload };
  retry.addEventListener("click", () => {
    panes.get(active)?.frame.remove();
    panes.delete(active);
    show(currentScreen(), true);
  });
  document.addEventListener("click", event => workspace.followLink(event, (url, click) => follow(window, url, click)));
  addEventListener("popstate", () => show(currentScreen(), true));
  const loadedUrl = new URL(location.href);
  if (loadedUrl.searchParams.has("wanwu-version-check")) {
    loadedUrl.searchParams.delete("wanwu-version-check");
    history.replaceState(null, "", loadedUrl);
  }
  show(currentScreen());
})();
