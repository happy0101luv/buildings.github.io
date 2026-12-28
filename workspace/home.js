(function () {
  "use strict";

  const workspace = window.WanwuWorkspace;
  const button = document.getElementById("switchView");
  const label = document.getElementById("currentView");
  const entries = { buyer: document.getElementById("buyerEntry"), wanwu: document.getElementById("wanwuEntry"), my: document.getElementById("myEntry") };

  function render() {
    const mini = workspace.view() === "mini";
    label.textContent = mini ? "小程序版" : "网页版";
    button.textContent = mini ? "切换为网页版" : "切换为小程序版";
    for (const [module, link] of Object.entries(entries)) link.href = workspace.url(module);
  }

  button.addEventListener("click", () => {
    workspace.setView(workspace.view() === "mini" ? "web" : "mini");
    render();
  });
  workspace.watch(render);
  render();
})();
