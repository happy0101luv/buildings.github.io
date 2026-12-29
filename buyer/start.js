(function () {
  const startup = document.getElementById("buyerStartup");
  const retry = document.getElementById("retryBuyerStartup");
  const retryUrl = new URL(location.href);
  retryUrl.searchParams.set("wanwu-version-check", Date.now());
  retry.href = retryUrl.href;
  const status = startup.querySelector("[role=status]");
  status.textContent = "正在启动买手…";
  retry.hidden = true;

  function showFailure(message) {
    if (!startup.isConnected) return;
    status.textContent = message;
    retry.hidden = false;
    startup.parentElement.setAttribute("aria-busy", "false");
  }

  const timeout = setTimeout(() => showFailure("启动买手用时较长，可以重新加载。"), 4000);
  const entry = document.querySelector('link[rel="modulepreload"][href^="./app.js"]');
  const entryUrl = new URL(entry.href);
  const retryAttempt = new URLSearchParams(location.search).get("wanwu-version-check");
  if (/^\d+$/.test(retryAttempt || "")) entryUrl.searchParams.set("buyer-retry", retryAttempt);
  import(entryUrl.href).catch(() => showFailure("买手页面资源加载失败，请重试。"))
    .finally(() => clearTimeout(timeout));
})();
