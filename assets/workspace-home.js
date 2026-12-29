(function () {
  "use strict";

  const workspace = window.WanwuWorkspace;
  if (!workspace) return;

  function target(action) {
    const buyer = action === "buyer" || action.startsWith("buyer:");
    const url = new URL(workspace.url(buyer ? "buyer" : "wanwu"));
    if (action === "buyer") url.searchParams.set("new", "1");
    else if (buyer) url.searchParams.set("todo", action.slice(6));
    else url.hash = "/" + action;
    return url.href;
  }

  // Both entry pages and the drill-down lists use the same dates and exclusions.
  function monthActivity(snapshot, month) {
    const life = (snapshot.lifeRecords || []).filter(row => row.date?.startsWith(month));
    const collection = (snapshot.records || []).filter(record =>
      !record.archived && MiniInvestment.purchaseDateOf(record).startsWith(month));
    const orders = (snapshot.buyerOrders || []).filter(order =>
      !order.archived && order.sold && order.dealDate?.startsWith(month));
    return {
      life: { rows: life, count: life.length },
      collection: { rows: collection, count: collection.reduce((n, record) => n + (Number(record.quantity) || 1), 0) },
      "buyer-orders": { rows: orders, count: orders.length },
    };
  }

  function showActivity(home, snapshot) {
    const panel = home.querySelector(".home-activity");
    if (!panel) return;
    const month = MiniInvestment.today().slice(0, 7);
    const activity = monthActivity(snapshot, month);
    for (const link of panel.querySelectorAll("[data-activity]")) {
      const route = link.dataset.activity;
      link.href = target(route + "?activity=" + month);
      link.querySelector("b").textContent = activity[route].count;
    }
  }

  function showTasks(home, snapshot) {
    const tasks = home.querySelector(".home-tasks");
    if (!snapshot || !window.MiniInvestment || !window.MiniBuyerBackup || !window.MiniCollectionLedger) {
      showReadError(home);
      return;
    }
    const records = snapshot.records || [], orders = snapshot.buyerOrders || [];
    const soon = new Date(MiniInvestment.today() + "T00:00:00Z");
    soon.setUTCDate(soon.getUTCDate() + 6);
    const end = soon.toISOString().slice(0,10);
    const pending = records.filter(record => MiniInvestment.stage(record) === "payment")
      .map(record => MiniInvestment.schedule(record, "payment").date).filter(date => date && date <= end);
    const counts = MiniBuyerBackup.taskCounts(orders);
    const history = records.filter(record => record.saleTransactions?.some(MiniCollectionLedger.isHistorical)).length;
    const items = [
      [counts.ship, "单待发货", "buyer:ship"],
      [pending.length, "件待补款 · 含逾期与未来 7 天", "preorder-notes"],
      [counts.review, "单买手交易待核对", "buyer:review"],
      [counts.payout, "单待到账", "buyer:payout"],
      [history, "件历史售出待核对", "collection-ledger?review=history"],
      [counts.confirm, "单待买家确认", "buyer:confirm"],
    ].filter(([number]) => number > 0).slice(0,3);
    const rows = items.map(([number, label, action]) => {
      const link = document.createElement("a");
      link.href = target(action);
      link.textContent = number + " " + label;
      return link;
    });
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "home-clear";
      empty.textContent = "暂无待办";
      rows.push(empty);
    }
    tasks.querySelector("div").replaceChildren(...rows);
    showActivity(home, snapshot);
  }

  function showReadError(home) {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "home-retry";
    retry.textContent = "暂时无法读取本机记录，点此重试";
    retry.onclick = () => readTasks(home);
    home.querySelector(".home-tasks div").replaceChildren(retry);
    for (const link of home.querySelectorAll("[data-activity]")) {
      link.removeAttribute("href");
      link.querySelector("b").textContent = "—";
    }
  }

  // Before the first journal migration, mirror the legacy input without writing it.
  function initialSnapshot() {
    const key = "hangar07-collection-v1";
    const records = JSON.parse(localStorage.getItem(key + ":本地镜像") ?? localStorage.getItem(key) ?? "[]");
    const lifeRecords = JSON.parse(localStorage.getItem("wanwu-life-expenses-v1") ?? "[]");
    return { records: records.map(MiniInvestment.normalizeRecord), lifeRecords };
  }

  let readSequence = 0;
  function readTasks(home) {
    if (!home.isConnected) return;
    const sequence = ++readSequence;
    const fail = () => {
      if (sequence === readSequence) showReadError(home);
    };
    const display = current => {
      if (sequence !== readSequence) return;
      try { showTasks(home, current ? current.snapshot : initialSnapshot()); }
      catch { fail(); }
    };
    let request, fresh = false;
    try { request = indexedDB.open("wanwu-operation-journal-v1"); }
    catch { fail(); return; }
    request.onblocked = fail;
    request.onupgradeneeded = event => {
      // The app creates the journal with its full schema on first use.
      fresh = event.oldVersion === 0;
      request.transaction.abort();
    };
    request.onerror = event => {
      event.preventDefault();
      if (fresh && request.error?.name === "AbortError") display(null);
      else fail();
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        const read = db.transaction("state").objectStore("state").get("current");
        read.onsuccess = () => display(read.result);
        read.onerror = fail;
      } catch { fail(); }
      finally { db.close(); }
    };
  }

  function bind(home, updateLayout) {
    const button = home.querySelector("#switchView");
    const label = home.querySelector("#currentView");
    const entries = { buyer: home.querySelector("#buyerEntry"), wanwu: home.querySelector("#wanwuEntry") };

    function refresh() {
      for (const link of home.querySelectorAll("[data-quick]")) link.href = target(link.dataset.quick);
      if (updateLayout) showTasks(home, window.workspaceTaskSnapshot?.());
      else readTasks(home);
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

  window.WanwuWorkspaceHome = { bind, monthActivity };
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
  if (window.BroadcastChannel) {
    const channel = new BroadcastChannel("wanwu-workspace-business");
    channel.onmessage = () => readTasks(home);
    addEventListener("pagehide", event => { if (!event.persisted) channel.close(); });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
  workspace.watch(render);
  render();
})();
