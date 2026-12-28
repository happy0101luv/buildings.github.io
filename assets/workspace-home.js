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
  if (!home) return;
  const refreshHome = bind(home);
  const my = document.getElementById("myEntry");
  function render() {
    refreshHome();
    my.href = workspace.url("my");
  }
  workspace.watch(render);
  render();
})();
