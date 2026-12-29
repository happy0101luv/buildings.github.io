(function () {
  "use strict";

  const workspace = window.WanwuWorkspace;
  if (!workspace) return;

  function bind(home, updateLayout) {
    const button = home.querySelector("#switchView");
    const label = home.querySelector("#currentView");
    const entries = { buyer: home.querySelector("#buyerEntry"), wanwu: home.querySelector("#wanwuEntry") };

    function refresh() {
      const mini = workspace.view() === "mini";
      label.textContent = mini ? "小程序版" : "网页版";
      button.textContent = mini ? "切换为网页版" : "切换为小程序版";
      for (const [module, link] of Object.entries(entries)) link.href = workspace.url(module);
    }

    button.addEventListener("click", () => {
      workspace.setView(workspace.view() === "mini" ? "web" : "mini");
      if (updateLayout) updateLayout();
      else refresh();
    });
    return refresh;
  }

  window.WanwuWorkspaceHome = { bind };
  const home = document.querySelector("[data-workspace-home]");
  if (!home) {
    const initial = document.getElementById("workspaceInitial");
    if (!initial) return;
    const params = new URLSearchParams(location.search);
    const profile = /^#\/?(?:profile|backup)(?:\?|$)/.test(location.hash) || params.get("panel") === "backup";
    const workspaceTabs = document.getElementById("workspaceTabs");
    const homeLink = document.getElementById("workspaceHome");
    homeLink.href = document.getElementById("workspaceTabHome").href = workspace.url("home");
    if (params.get("workspace") === "1" || profile) document.documentElement.dataset.workspaceView = workspace.view();
    workspaceTabs.hidden = !profile;
    homeLink.hidden = profile;
    if (profile) {
      document.getElementById("pageTitle").textContent = "我的";
      document.getElementById("workspaceTabMy").setAttribute("aria-current", "page");
    }
    const retry = document.getElementById("retryWorkspaceInitial");
    retry.onclick = () => location.reload();
    setTimeout(() => {
      if (!initial.isConnected || !retry.hidden) return;
      document.getElementById("workspaceInitialStatus").textContent = "打开页面用时较长，可以重试。";
      retry.hidden = false;
    }, 4000);
    return;
  }
  // Direct links saved by v1.3.43 now open the corresponding top-level page.
  const params = new URLSearchParams(location.search);
  const screen = params.get("screen");
  if (["buyer", "my", "wanwu"].includes(screen)) {
    const backup = screen === "my" && params.get("panel") === "backup";
    const target = new URL(workspace.url(screen, backup ? { from: "buyer", panel: "backup" } : {}));
    const order = params.get("order");
    if (screen === "wanwu" && /^#\/buyer-order-detail\?id=/.test(order || "")) target.hash = order;
    location.replace(target);
    return;
  }
  const refreshHome = bind(home);
  const my = document.getElementById("myEntry");
  function render() {
    refreshHome();
    my.href = workspace.url("my");
  }
  workspace.watch(render);
  render();
})();
