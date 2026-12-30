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
    panel.dataset.month = month;
    for (const link of panel.querySelectorAll("[data-activity]")) {
      const route = link.dataset.activity;
      link.href = target(route + "?activity=" + month);
      link.querySelector("b").textContent = activity[route].count;
    }
  }

  function taskSummary(snapshot) {
    const records = snapshot.records || [];
    const counts = MiniBuyerBackup.taskCounts(snapshot.buyerOrders || []);
    const receipts = { count: 0, received: 0, remaining: 0 };
    let history = 0, preorders = 0;
    for (const record of records) {
      const payment = MiniCollectionLedger.salePaymentState(record);
      if (MiniInvestment.stage(record)) preorders++;
      if (MiniInvestment.pendingPreorderRefund(record)) preorders++;
      if (payment.buyerTask) preorders++;
      else if (record.status === "已卖出" && payment.waitingForReceipt) {
        receipts.count++;
        receipts.received += payment.received ?? 0;
        receipts.remaining += payment.remaining;
      }
      history += (record.saleTransactions || []).filter(MiniCollectionLedger.isHistorical).length;
    }
    const items = [
      [counts.ship, "单待发货", "buyer:ship", "买手 · 待发货"],
      [receipts.count, "笔收藏待回款", "collection?review=receipts", "收藏待回款"],
      [preorders, "项预定待办", "preorder-notes", "预定待办"],
      [counts.review, "单买手交易待核对", "buyer:review", "买手 · 待核对"],
      [counts.payout, "单待到账", "buyer:payout", "买手 · 待到账"],
      [history, "件历史售出待核对", "collection-ledger?review=history", "历史售出待核对"],
      [counts.confirm, "单待买家确认", "buyer:confirm", "买手 · 待确认"],
    ].filter(([number]) => number > 0);
    return { items, receipts, preorders, total: items.reduce((sum, [n]) => sum + n, 0) };
  }

  function showTasks(home, snapshot) {
    const tasks = home.querySelector(".home-tasks");
    if (!snapshot || !window.MiniInvestment || !window.MiniBuyerBackup || !window.MiniCollectionLedger) {
      showReadError(home);
      return;
    }
    const { items } = taskSummary(snapshot);
    const heading = tasks.querySelector("h2");
    heading.querySelector("button")?.remove();
    const toggle = document.createElement("button");
    if (items.length > 3) {
      toggle.type = "button";
      heading.append(toggle);
    }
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
    function display(expanded) {
      tasks.dataset.expanded = String(expanded);
      toggle.textContent = "共 " + items.length + " 类 · " + (expanded ? "收起" : "展开");
      toggle.setAttribute("aria-expanded", String(expanded));
      tasks.querySelector("div").replaceChildren(...(expanded ? rows : rows.slice(0, 3)));
    }
    toggle.onclick = () => display(tasks.dataset.expanded !== "true");
    display(items.length > 3 && tasks.dataset.expanded === "true");
    showActivity(home, snapshot);
  }

  function showReadError(home) {
    home.querySelector(".home-tasks h2 button")?.remove();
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

    const panel = home.querySelector(".home-activity");
    let rolloverTimer;
    function scheduleRollover() {
      clearTimeout(rolloverTimer);
      if (!panel?.isConnected || document.hidden || !window.MiniInvestment) return;
      // Month boundaries follow the ledger's Shanghai calendar, even when travelling.
      const [year, month] = MiniInvestment.today().split("-").map(Number);
      const next = Date.UTC(year, month, 1) - 8 * 3600000;
      // Cap the wait to avoid overflowing the browser's 32-bit timer in long months.
      rolloverTimer = setTimeout(checkMonth, Math.min(86400000, Math.max(100, next - Date.now())));
    }
    function checkMonth() {
      if (!panel?.isConnected || document.hidden || !window.MiniInvestment) return;
      if (panel.dataset.month !== MiniInvestment.today().slice(0, 7)) {
        if (updateLayout) {
          const snapshot = window.workspaceTaskSnapshot?.();
          if (snapshot) showActivity(home, snapshot);
        } else readTasks(home);
      }
      scheduleRollover();
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearTimeout(rolloverTimer);
      else if (updateLayout) checkMonth(); // The standalone home already reloads on return.
    });
    window.addEventListener("pageshow", event => { if (event.persisted) checkMonth(); });
    window.addEventListener("focus", checkMonth);
    panel?.addEventListener("click", event => {
      const link = event.target.closest("[data-activity][href]");
      if (!link || !window.MiniInvestment) return;
      const month = MiniInvestment.today().slice(0, 7);
      if (month === panel.dataset.month) return;
      // A suspended tab can receive a tap before its timer or IndexedDB read finishes.
      link.href = target(link.dataset.activity + "?activity=" + month);
      checkMonth();
    }, true);

    function refresh() {
      scheduleRollover();
      if (!home.isConnected) return;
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

  window.WanwuWorkspaceHome = { bind, monthActivity, taskSummary };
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
