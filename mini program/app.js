const STORAGE_KEY = "hangar07-collection-v1";
const SCOPED_STORAGE_KEY = `${STORAGE_KEY}:本地镜像`;
const BACKUP_KEY = "hangar07-backups-v1:本地镜像";
const PENDING_SYNC_KEY = "hangar07-pending-sync-v1:本地镜像";
const LIFE_STORAGE_KEY = "wanwu-life-expenses-v1";
const FULL_BACKUP_KEY = "wanwu-full-data-backups-v1";
const COLLECTION_CATEGORIES_KEY = "wanwu-collection-categories-v1";
const SAVINGS_STORAGE_KEY = "wanwu-savings-v1";
const SAVINGS_PRIVACY_KEY = "wanwu-savings-balance-hidden-v1";
const STORAGE_COMPACTED_KEY = "wanwu-storage-compacted-v2";
const COVER_RETRY_PARAMETER = "wanwu-cover-retry";
const appVersion = document.querySelector('meta[name="wanwu-app-version"]')?.content || "";
const APP_UPDATE_TARGET_KEY = "wanwu-app-update-target";
const versionCheckKey = "wanwu-last-version-check:" + location.pathname;
let lastVersionCheck = 0;
try { lastVersionCheck = Number(localStorage.getItem(versionCheckKey)) || 0; } catch {}
const profileVersion = { successAt: lastVersionCheck, retry: null, failed: false, latest: "", message: "", checkedAt: null, request: null, applying: false, progress: null, detailsOpen: false };
const COMPRESSED_IMAGE_MAX_BYTES = 180 * 1024;
const COMPRESSED_IMAGE_MAX_SIDE = 1280;
const businessYear = () => Number(MiniInvestment.today().slice(0, 4));
const businessMonth = () => Number(MiniInvestment.today().slice(5, 7));
const PRIMARY_ROUTES = ["life", "dashboard", "collection", "investment", "savings"];
const buyerDetailRoutes = new Set(["buyer-orders", "buyer-order-detail"]);
const externalMyRoutes = new Set(["profile", "operation-logs", "operation-detail", "import-result", "import-conflicts", "test-data-guide"]);
const ROUTES = [...PRIMARY_ROUTES, ...externalMyRoutes, "tasks", "workspace-home", "collection-wall", "collection-ledger", "buyer-orders", "buyer-order-detail", "add", "life-add", "preorder-notes", "sale-notes", "investment-calendar", "monthly-investment", "investment-records", "record-detail"];
const workspaceParams = new URLSearchParams(location.search);
const inWorkspace = workspaceParams.get("workspace") === "1";
const workspace = window.WanwuWorkspace;
const unifiedRelease = Boolean(workspace?.release);
let workspaceVaultFocused = false;
let refreshWorkspaceHome;
let workspaceHomeElement;
let datePickerLoad;
const TITLES = {
  tasks: "全部待办",
  "workspace-home": "收放有度",
  life: "生活记账",
  dashboard: "总览",
  collection: "收藏库",
  investment: "投资看板",
  "preorder-notes": "预定待办",
  "sale-notes": "闲鱼待卖",
  "investment-calendar": "投资记录",
  "monthly-investment": "投资记录",
  "investment-records": "投资记录",
  "record-detail": "藏品详情",
  "buyer-orders": "买手订单",
  "buyer-order-detail": "买手订单详情",
  "test-data-guide": "测试数据方案",
  "operation-logs": "操作日志",
  "operation-detail": "日志详情",
  "import-result": "导入结果",
  "import-conflicts": "冲突校验",
  savings: "储蓄",
  profile: "我的",
  "collection-wall": "我的收藏墙",
  "collection-ledger": "收藏账单",
  add: "新增收藏",
  "life-add": "新增支出",
};
const workspaceBusiness = MiniWorkspaceBusiness;
const DEFAULT_COLLECTION_CATEGORIES = workspaceBusiness.categories;
const LIFE_CATEGORIES = ["全部", "衣", "食", "住", "行", "玩", "收藏"];
const LIFE_EXPENSE_CATEGORIES = LIFE_CATEGORIES.slice(1);

const shell = document.querySelector("#phoneShell");
const content = document.querySelector("#pageContent");
const pageTitle = document.querySelector("#pageTitle");
const headerBack = document.querySelector("#headerBack");
const workspaceHomeLink = document.querySelector("#workspaceHome");
const workspaceTabs = document.querySelector("#workspaceTabs");
const workspaceTabHome = document.querySelector("#workspaceTabHome");
const workspaceTabMy = document.querySelector("#workspaceTabMy");
const tabbar = document.querySelector("#tabbar");
const floatingAdd = document.querySelector("#floatingAdd");
const formSaveBar = document.querySelector("#formSaveBar");
const formSaveButton = document.querySelector("#formSaveButton");
const toast = document.querySelector("#toast");
let scrollIndicatorTimer = 0;
let wallJob = null;
const WALL_COLUMNS = 8;
const WALL_HEADER_HEIGHT = 310;
const WALL_CARD_HEIGHT = 166;
const WALL_GAP = 10;
const WALL_ROW_HEIGHT = WALL_CARD_HEIGHT + WALL_GAP;
const WALL_PAGE_SIZE = WALL_COLUMNS * Math.floor((4096 - WALL_HEADER_HEIGHT) / WALL_ROW_HEIGHT);
const warmedCoverSources = new Set();
let coverWarmScheduled = false;
let collectionCoverObserver;
let coverAudit;
let pendingCoverAuditResult;
const recoveredCollectionCovers = new Map();
let localProfileData;

function initialCollectionFilters() {
  return {
    collectionSearch: "",
    collectionSearchDraft: "",
    collectionStatus: "全部",
    collectionReceiptOnly: false,
    collectionReceiptMonth: "",
    collectionChannel: "",
    openReceiptBatches: [],
    collectionCategory: "全部分类",
  };
}

const state = {
  route: "dashboard",
  investment: MiniInvestmentUI.initialState(),
  records: [],
  lifeRecords: [],
  lifeCategory: "全部",
  lifeLimit: 40,
  lifeSearch: "",
  lifeYear: businessYear(),
  lifePeriod: "year",
  lifeMonth: businessMonth(),
  ledger: { limit: 40, source: "", year: businessYear(), period: "year", month: businessMonth(), filter: "all", search: "" },
  selectedYear: businessYear(),
  dashboardPeriod: "year",
  dashboardTrendMonth: Number(MiniInvestment.today().slice(5, 7)),
  dashboardTrendExpanded: false,
  ...initialCollectionFilters(),
  collectionCategories: [],
  collectionView: "list",
  editingId: "",
  editingExpenseId: "",
  addReturnRoute: "collection",
  wallYear: "all",
  wallCategory: "全部分类",
  wallLoading: false,
  wallPages: [],
  wallPage: 0,
  failedCovers: new Map(),
  coverRetries: new Map(),
  profile: { username: "本地镜像", authenticated: true },
  profileAvatar: "",
  savings: { currentBalance: 0, months: {}, transactions: [], logs: [] },
  savingsMonth: MiniInvestment.today().slice(0, 7),
  savingsEditing: false,
  savingsRecordView: "ledger",
  savingsBalanceHidden: localStorage.getItem(SAVINGS_PRIVACY_KEY) === "true",
};

function safeParse(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

const operationStore = new MiniOperation.Store();
const collectionLedger = MiniCollectionLedger;
window.workspaceTaskSnapshot = () => operationStore.snapshot;
let operationSaving = false;
let pendingWorkspaceRefresh = false;
function businessSnapshot() {
  return { collectionLedgerVersion: state.collectionLedgerVersion, records: structuredClone(state.records), lifeRecords: structuredClone(state.lifeRecords), collectionCategories: structuredClone(state.collectionCategories), savings: structuredClone(state.savings),
    ...(state.buyerOrders?.length || operationStore.snapshot?.buyerOrders ? { buyerOrders: structuredClone(state.buyerOrders ?? []) } : {}),
    ...(state.importedCollectionBackups?.length ? { importedCollectionBackups: state.importedCollectionBackups } : {}) };
}
function applyBusinessSnapshot(snapshot) {
  for (const key of ['records', 'lifeRecords', 'collectionCategories', 'savings']) state[key] = structuredClone(snapshot[key]);
  state.collectionLedgerVersion = snapshot.collectionLedgerVersion;
  state.buyerOrders = structuredClone(snapshot.buyerOrders ?? []);
  state.collectionOwners = MiniBuyerBackup.collectionOwners(state.buyerOrders);
  state.orderSuffixes = MiniProgramData.orderSuffixes(state.buyerOrders);
  state.importedCollectionBackups = structuredClone(snapshot.importedCollectionBackups || []);
}
function sameNonBuyerData(first, second) {
  const { buyerOrders: firstOrders, ...firstData } = first;
  const { buyerOrders: secondOrders, ...secondData } = second;
  return MiniOperation.equal(firstData, secondData);
}

function workspaceRefreshBlocked() {
  return operationSaving || state.savingsEditing || ["add", "life-add", "import-result", "import-conflicts"].includes(state.route)
    || document.querySelector("dialog[open]");
}

async function refreshWorkspaceData() {
  if (!operationStore.snapshot) return;
  if (workspaceRefreshBlocked()) { pendingWorkspaceRefresh = true; return; }
  const current = await operationStore.getState();
  if (workspaceRefreshBlocked()) { pendingWorkspaceRefresh = true; return; }
  pendingWorkspaceRefresh = false;
  if (current && current.revision > operationStore.revision) {
    operationStore.adopt(current);
    applyBusinessSnapshot(current.snapshot);
  } else if (state.route !== "savings" || renderedSavingsMonth === MiniInvestment.today().slice(0, 7)) return;
  if (state.route === "workspace-home") {
    render();
  } else {
    const scrollTop = content.scrollTop;
    render();
    content.scrollTop = scrollTop;
  }
}

workspaceBusiness.subscribe(() => { void refreshWorkspaceData().catch(() => {}); });
window.addEventListener("pageshow", event => { if (event.persisted) void refreshWorkspaceData().catch(() => {}); });
document.addEventListener("close", () => { if (pendingWorkspaceRefresh) void refreshWorkspaceData().catch(() => {}); }, true);
function syncCompatibility(snapshot, reason) {
  const records = imageLightRecords(snapshot.records);
  const lightCollection = JSON.stringify(records);
  const entries = [[SCOPED_STORAGE_KEY, JSON.stringify(snapshot.records)], [STORAGE_KEY, lightCollection], [LIFE_STORAGE_KEY, JSON.stringify(snapshot.lifeRecords)], [COLLECTION_CATEGORIES_KEY, JSON.stringify(snapshot.collectionCategories)], [SAVINGS_STORAGE_KEY, JSON.stringify(snapshot.savings)], [PENDING_SYNC_KEY, JSON.stringify({ records, reason, savedAt: new Date().toISOString() })]];
  const previous = entries.map(([key]) => [key, localStorage.getItem(key)]);
  const undo = () => {
    for (const [key, value] of previous) {
      try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {}
    }
  };
  const write = () => {
    try {
      for (const [key, value] of entries) localStorage.setItem(key, value);
    } catch (error) {
      if (error.name !== 'QuotaExceededError') throw error;
      undo();
      try {
        for (const [key, value] of entries) {
          const light = key === SCOPED_STORAGE_KEY ? lightCollection : key === LIFE_STORAGE_KEY ? JSON.stringify(imageLightRecords(snapshot.lifeRecords)) : value;
          localStorage.setItem(key, light);
        }
      } catch (retryError) {
        if (retryError.name !== 'QuotaExceededError') throw retryError;
        undo();
      }
    }
  };
  return { write, undo };
}
function orderSuffix(id) {
  return state.orderSuffixes?.get(id) ?? id.slice(-6);
}

function orderNumber(id) {
  return "订单编号：#" + orderSuffix(id);
}

function orderNumberButton(id) {
  const value = "#" + escapeHtml(orderSuffix(id));
  return `<button class="workspace-number" type="button" data-copy-number aria-label="复制订单编号 ${value}" title="复制订单编号">订单编号：<b>${value}</b></button>`;
}

content.addEventListener("click", async event => {
  const button = event.target.closest("[data-copy-number]");
  if (!button) return;
  const value = button.querySelector("b").textContent;
  if (await WorkspaceDialog.copyText(button, value, "订单编号")) showToast("已复制订单编号 " + value);
});

function linkedBuyers(record) {
  return state.collectionOwners?.get(String(record.id)) ?? [];
}
function buyerSale(record) {
  return linkedBuyers(record).find(order => order.sold);
}

function soldUnits(record) {
  return linkedBuyers(record).reduce((total, order) => total + (order.sold
    ? Math.max(0, Math.min(quantity(record), order.collectionUnits ?? quantity(record)) - (order.returnedUnits || 0)) : 0), 0);
}

function batchEditNote(record, orders) {
  if (!orders.length) return "";
  const stock = MiniBuyerBackup.batchStock(record, orders);
  if (!stock.returned && !stock.sold) return "买手已留单。请在关联订单登记成交，避免重复出售。";
  if (!stock.returned && stock.sold === stock.count) return "买手已售出。请在关联订单更正、补收或登记售后。";
  const counts = [stock.returned && `累计收回 ${stock.returned} 件`, `已售 ${stock.sold} 件`,
    stock.reserved && `留单 ${stock.reserved} 件`, `可售 ${stock.available} 件`].filter(Boolean);
  const canSell = stock.available > 0 && record.status === "已入库" && !record.archived && stock.availableCost >= 0;
  return counts.join(" · ") + (canSell ? "。请从藏品详情进入买手继续出售。" : "。请在关联订单中更正交易。");
}

function batchDetails(record) {
  const orders = linkedBuyers(record);
  if (!orders.length || quantity(record) === 1 && orders.length === 1 && !orders[0].returnedUnits) return "";
  const stock = MiniBuyerBackup.batchStock(record, orders);
  const canSell = !record.archived && record.status === "已入库" && stock.available > 0 && stock.availableCost >= 0
    && orders.every(order => order.collectionId === String(record.id));
  return `<div class="batch-info">
    <p>整批 ${stock.count} 件 · 已售 ${stock.sold} 件 · 可售 ${stock.available} 件 · 已收回 ${stock.returned} 件${stock.reserved ? " · 已留单 " + stock.reserved + " 件" : ""}</p>
    <dl class="inv-facts"><div><dt>整批实付</dt><dd>${ledgerMoney(stock.paid)}</dd></div><div><dt>已售分配</dt><dd>${ledgerMoney(stock.allocated)}</dd></div><div><dt>余下成本</dt><dd>${ledgerMoney(stock.remaining)}</dd></div></dl>
    ${canSell ? `<a class="finance-link" data-buyer-handoff href="${escapeHtml(buyerUrl("item", record.id))}">继续出售余量 · ${stock.available} 件 <span>去买手 ›</span></a>` : ""}
  </div>`;
}
function checkSaleSource(snapshot, before) {
  const owners = MiniBuyerBackup.collectionOwners(snapshot.buyerOrders);
  if (!owners.size) return;
  const prior = new Map(before.records.map(row => [String(row.id), row]));
  for (const row of snapshot.records) {
    const id = String(row.id);
    const linked = owners.get(id);
    if (!linked?.length) continue;
    const prev = prior.get(id);
    if (!prev || MiniOperation.equal(prev, row)) continue;
    if (quantity(row) !== quantity(prev)) {
      const stock = MiniBuyerBackup.batchStock(row, linked);
      if (linked.some(order => order.collectionUnits == null || order.collectionUnits > stock.count)
          || stock.available < 0 || stock.availableCost < 0
          || (stock.paid > 0 && (stock.available === 0) !== (stock.availableCost === 0))) {
        throw Error("数量变更会影响买手销量或成本，请先核对关联订单的件数和成本");
      }
    }
    const receipts = new Set(collectionLedger.saleRows(prev).filter(item => item.type === "sale").map(item => item.id));
    if (row.status === "已卖出" && prev.status !== "已卖出"
        || collectionLedger.saleRows(row).some(item => item.type === "sale" && !receipts.has(item.id))) {
      throw Error("买手已占用这批藏品，请在关联订单登记成交或先解除关联");
    }
  }
}

function paymentIdentity(payment, source) {
  const id = String(payment.orderId ?? payment.recordId ?? "");
  const number = payment.orderId ? orderNumber(id) : "藏品编号：#" + id.slice(-6);
  const description = [source?.series, source?.preorderShop || source?.store || source?.shop, payment.label, number].filter(Boolean).join(" · ");
  return { description, image: source && !payment.orderId ? getRecordImage(source) : "", id, number };
}

function paymentPreview(payment, source) {
  const { description, image, id } = paymentIdentity(payment, source);
  return `<div class="payment-preview">
    ${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy">` : '<span aria-hidden="true">暂无<br>封面</span>'}
    <div><strong>${escapeHtml(payment.name)} · ${ledgerMoney(-payment.cents)}</strong>
    <small>${escapeHtml(description)}</small>
    <details><summary>查看原单</summary><p>${escapeHtml(ledgerDate(payment.date))} · ${escapeHtml(payment.label)}<br>原单编号 ${escapeHtml(id)}<br>付款编号 ${escapeHtml(payment.id)}
    ${source?.note ? "<br>" + escapeHtml(source.note) : ""}</p></details></div>
  </div>`;
}

async function comparePayments(rows, sources) {
  const choices = document.createElement("div");
  choices.className = "payment-choices";
  choices.innerHTML = rows.map((row, index) => `<div class="payment-choice">
    ${paymentPreview(row, sources.get(row.id))}
    <label><input type="radio" name="candidate" value="${index}">选择第 ${index + 1} 笔</label></div>`).join("");
  if (rows.length >= 5) {
    const filter = document.createElement("div");
    filter.className = "payment-filter";
    filter.innerHTML = '<input type="search" aria-label="筛选原付款" placeholder="搜系列、店铺或编号尾号"><small role="status"></small>';
    const search = filter.querySelector("input"), count = filter.querySelector("small");
    const items = [...choices.children];
    const keys = rows.map(row => {
      const { description, id } = paymentIdentity(row, sources.get(row.id));
      return [description, id, row.id].join(" ").toLowerCase();
    });
    search.addEventListener("input", () => {
      const needle = search.value.trim().toLowerCase();
      let found = 0;
      items.forEach((item, i) => {
        item.hidden = !keys[i].includes(needle);
        if (!item.hidden) found++;
        else {
          const radio = item.querySelector("input:checked");
          if (radio) {
            radio.checked = false;
            radio.dispatchEvent(new Event("change", { bubbles: true }));
          }
        }
      });
      count.textContent = found ? found + " / " + rows.length + " 笔" : "无匹配，请换个关键词";
      filter.parentElement.scrollIntoView({ block: "nearest" });
    });
    choices.prepend(filter);
  }
  choices.addEventListener("change", () => {
    const selected = choices.querySelector("input:checked");
    const row = selected && rows[Number(selected.value)];
    const number = row && paymentIdentity(row, sources.get(row.id)).number;
    choices.closest("dialog").querySelector("[data-workspace-alternate]").textContent =
      number ? "关联原付款 · " + number : "关联所选付款";
  });
  const result = await WorkspaceDialog.choose({
    title: "选择要关联的原付款", detail: `${rows.length} 笔同名、同日、同额的付款`,
    message: "关联后仅作凭证。若是另一笔购买，可选择独立记账。",
    choiceList: choices, alternateText: "关联所选付款", confirmText: "独立购买", cancelText: "返回核对",
  });
  if (result !== "alternate") return result;
  return rows[Number(choices.querySelector("input:checked").value)];
}

async function choosePayment(expense, payment, records = state.records) {
  const original = records.find(row => String(row.id) === String(payment.recordId));
  const amount = -payment.cents;
  return WorkspaceDialog.choose({
    title: "这两笔收藏付款相同吗？",
    detail: `${payment.name} · ${ledgerDate(payment.date)} · ${ledgerMoney(amount)}\n${paymentIdentity(payment, original).description}`,
    message: `手工记录「${expense.name}」与这笔付款同名、同日、同额。关联后保留凭证，只计算原付款。以下合计仅指这两笔。`,
    alternateText: `关联原付款 · 合计 ${ledgerMoney(amount)}`,
    confirmText: `独立购买 · 合计 ${ledgerMoney(amount * 2)}`,
    cancelText: "返回核对",
  });
}

// Compare only newly introduced pairs. A pre-existing suspicion must not interrupt unrelated edits.
async function checkNewPayments(snapshot, before) {
  if (!snapshot.lifeRecords.some(row => row.category === "收藏" && !row.collectionPaymentRef)) return snapshot;
  const risks = data => {
    const orders = data.buyerOrders || [];
    const rows = collectionLedger.project(data.records, data.lifeRecords, true, MiniBuyerBackup.paymentRows(orders));
    return MiniBuyerBackup.paymentConflicts(MiniBuyerBackup.ledgerRows(orders, rows));
  };
  const key = ({ expense, payment }) => JSON.stringify([expense.id, MiniBuyerBackup.separateKey(payment)]);
  const known = new Set(risks(before).map(key));
  const life = new Map(snapshot.lifeRecords.map(row => [String(row.id), row]));
  for (const pair of risks(snapshot)) {
    const { payment } = pair;
    const expense = life.get(String(pair.expense.id));
    if (known.has(key(pair)) || expense.collectionPaymentRef) continue;
    const choice = await choosePayment(expense, payment, snapshot.records);
    if (!choice) throw Error("已取消保存");
    const updated = choice === "alternate" ? { ...expense, collectionPaymentRef: payment.id }
      : { ...expense, separatePayments: [...(expense.separatePayments || []), MiniBuyerBackup.separateKey(payment)] };
    life.set(String(expense.id), MiniProgramData.trackLifeEdit({ ...updated, updatedAt: new Date().toISOString() }, expense));
  }
  return { ...snapshot, lifeRecords: [...life.values()] };
}

async function persistBusiness(snapshot, reason, options = {}) {
  if (operationSaving) throw Error('正在保存上一项修改，请稍后重试');
  operationSaving = true;
  const buttons = [...content.querySelectorAll('button'), formSaveButton].map(button => [button, button.disabled]);
  buttons.forEach(([button]) => { button.disabled = true; });
  try {
    if (!options.mode) {
      const old = new Map(operationStore.snapshot.records.map(record => [String(record.id), record]));
      snapshot = { ...snapshot, records: snapshot.records.map(record => {
        const previous = old.get(String(record.id));
        const next = collectionLedger.syncSale(record, previous);
        if (!collectionLedger.validRecord(next) && (!previous || collectionLedger.validRecord(previous))) {
          throw new Error("当前修改和已核对的历史收付款冲突，请先核对对应交易");
        }
        return next;
      }) };
    }
    snapshot = collectionLedger.migrateSnapshot(snapshot);
    const meta = { reason, actor: state.profile.username || '本地镜像', ...options };
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!options.mode) {
        checkSaleSource(snapshot, operationStore.snapshot);
        if (!attempt && !options.buyerReview) snapshot = await checkNewPayments(snapshot, operationStore.snapshot);
      }
      snapshot = MiniBuyerBackup.reconcile(snapshot, options.independentBuyerPayment);
      const mirror = syncCompatibility(snapshot, reason);
      try {
        await operationStore.commit(snapshot, meta, mirror.write, mirror.undo);
        break;
      } catch (error) {
        if (error.code !== "STALE_REVISION" || attempt === 3 || options.buyerReview || options.mode && options.mode !== "migration") throw error;
        const current = await operationStore.getState();
        if ((current.restoreEpoch || 0) !== operationStore.restoreEpoch || !sameNonBuyerData(operationStore.snapshot, current.snapshot)) {
          error.latestState = current;
          throw error;
        }
        const { buyerOrders: previousBuyerOrders, ...otherData } = snapshot;
        snapshot = current.snapshot.buyerOrders ? { ...otherData, buyerOrders: current.snapshot.buyerOrders } : otherData;
        operationStore.adopt(current);
      }
    }
    applyBusinessSnapshot(snapshot);
    workspaceBusiness.announce(options.buyerReview ? "buyer" : "wanwu");
  } catch (error) {
    applyBusinessSnapshot(operationStore.snapshot);
    throw error;
  } finally {
    operationSaving = false;
    buttons.forEach(([button, disabled]) => { if (button.isConnected) button.disabled = disabled; });
    if (pendingWorkspaceRefresh) void refreshWorkspaceData().catch(() => {});
  }
}
async function saveBusiness(reason, options) {
  const editor = content.querySelector("form[data-draft-id]");
  try { await persistBusiness(businessSnapshot(), reason, options); return true; }
  catch (error) {
    const latest = error.code === "STALE_REVISION" && error.latestState;
    if (latest && editor?.isConnected && latest.revision > operationStore.revision) {
      // render() captures this tab's draft against its original baseline before
      // rebuilding the form. Never replay the failed write automatically.
      operationStore.adopt(latest);
      applyBusinessSnapshot(latest.snapshot);
      render();
      const review = content.querySelector("[data-draft-review]");
      if (review) review.focus({ preventScroll: true });
      else if (!content.querySelector("[data-expense-missing], [data-collection-missing]")) {
        showToast("已载入其他页面的修改，请核对后再保存");
      }
    } else showToast(error.message || '保存失败，请检查本机存储空间');
    return false;
  }
}
async function saveSavingsData(reason = '储蓄数据更新') {
  state.savings.currentBalance = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
  return saveBusiness(reason);
}
async function saveCollectionCategories(reason = '分类标签更新') { return saveBusiness(reason); }

function visibleCollectionCategories() {
  return state.collectionCategories.filter((category) => !category.hidden);
}

async function saveLifeRecords(reason = '生活支出更新', options) {
  const previous = new Map(operationStore.snapshot.lifeRecords.map(record => [String(record.id), record]));
  const now = new Date().toISOString();
  state.lifeRecords = state.lifeRecords.map(record => {
    const old = previous.get(String(record.id));
    if (old && MiniOperation.equal(MiniOperation.life(record), MiniOperation.life(old))) return record;
    return MiniProgramData.trackLifeEdit({ ...record, updatedAt: now }, old);
  });
  return saveBusiness(reason, options);
}
async function saveRecords(reason = '资料更新', options) {
  const previous = new Map(operationStore.snapshot.records.map(record => [String(record.id), record]));
  state.records = state.records.map(record => {
    const old = previous.get(String(record.id));
    return old && !MiniOperation.equal(old, record) ? MiniProgramData.trackCollectionEdit(record, old) : record;
  });
  return saveBusiness(reason, options);
}

function getCollectionBackups() {
  const backups = safeParse(localStorage.getItem(BACKUP_KEY), []);
  return Array.isArray(backups) ? backups : [];
}

function imageLightRecords(records) {
  return records.map(({ embeddedCover: _embeddedCover, ...record }) => ({
    ...record,
    imageUrl: String(record.imageUrl || "").startsWith("data:") ? "" : record.imageUrl || "",
  }));
}

function buildLightSnapshot(snapshot) {
  return {
    records: imageLightRecords(snapshot.records),
    lifeRecords: imageLightRecords(snapshot.lifeRecords),
    collectionCategories: structuredClone(snapshot.collectionCategories),
    savings: structuredClone(snapshot.savings),
  };
}

function getLegacyFullBackups() {
  const backups = safeParse(localStorage.getItem(FULL_BACKUP_KEY), []);
  return Array.isArray(backups) ? backups : [];
}

function repairBackupRecord(record) {
  return MiniInvestment.repairPaymentCompletionDate(MiniInvestment.repairInitialPaymentDate(record));
}

async function buildDataArchive(option = "current") {
  const saved = await operationStore.archive({ includeRecoveredCovers: true, includeBackupHistory: option === "history" });
  const archive = await buildDataArchiveFrom(saved);
  if (option === "history") {
    archive.recoveryHistory = saved.backupHistory.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
  }
  if (option === "redacted") {
    archive.redactedBuyerContact = true;
    if (archive.buyerOrders) archive.buyerOrders = archive.buyerOrders.map(({ buyer, recipient, phone, address, tracking, note, history, photos, ...order }) => ({
      ...order, photos: [], history: (history ?? []).map(entry => ({ ...entry, buyer: "已脱敏" })),
    }));
    archive.operationAssets = archive.operationAssets.filter(asset => !MiniBuyerBackup.isReceipt(asset));
    archive.operationLogs = [];
  }
  return archive;
}

async function readCachedCoverData(url) {
  if (/^data:image\//i.test(url)) return url;
  try {
    const source = new URL(url, document.baseURI);
    source.hash = "";
    for (const cacheName of ["wanwu-mini-covers-v1", "wanwu-mini-rendered-covers-v1"]) {
      const response = await window.caches?.match(source.href, { cacheName });
      if (!response?.ok || !response.headers.get("content-type")?.startsWith("image/")) continue;
      const blob = await response.blob();
      if (blob.size) return await readImageDataUrl(blob);
    }
  } catch {}
  return "";
}

async function buildDataArchiveFrom(saved) {
  const snapshot = collectionLedger.migrateSnapshot(saved.snapshot);
  const recoveredCovers = new Map((saved.recoveredCovers || []).map(entry => [entry.id, entry]));
  const packedCovers = new Map();
  const records = [];
  let recoveredCoverLinks = 0;
  for (const record of snapshot.records) {
    const repaired = repairBackupRecord(record);
    const recovered = recoveredCollectionCover(record, recoveredCovers);
    const source = record.coverRemoved ? "" : recovered || normalizeAssetUrl(record.imageUrl || "") || normalizeAssetUrl(record.catalogCoverImage || "");
    const external = /^(https?:|\/\/)/i.test(source);
    if (recovered && /^data:image\//i.test(source)) { records.push({ ...repaired, imageUrl: source }); continue; }
    if (!recovered && !external) { records.push(repaired); continue; }
    if (!packedCovers.has(source)) packedCovers.set(source, await readCachedCoverData(source));
    const embedded = packedCovers.get(source) || embeddedCollectionCover(record, source);
    if (!embedded) recoveredCoverLinks++;
    if (recovered) records.push({ ...repaired, imageUrl: embedded || source });
    else records.push(embedded ? { ...repaired, embeddedCover: { source, data: embedded } } : repaired);
  }
  return {
    exportedAt: new Date().toISOString(),
    app: "玩物不丧志",
    version: snapshot.buyerOrders?.length ? 7 : collectionLedger.archiveVersion,
    collectionLedgerVersion: snapshot.collectionLedgerVersion,
    operationLogs: saved.operationLogs,
    operationAssets: saved.operationAssets,
    records,
    ...(snapshot.buyerOrders ? { buyerOrders: snapshot.buyerOrders } : {}),
    ...(recoveredCoverLinks ? { recoveredCoverLinks } : {}),
    backups: collectionLedger.backupHistory(snapshot.importedCollectionBackups, getCollectionBackups()),
    lifeRecords: saved.snapshot.lifeRecords,
    lifeCategories: [...LIFE_EXPENSE_CATEGORIES],
    collectionCategories: saved.snapshot.collectionCategories,
    savings: saved.snapshot.savings,
  };
}

function downloadArchive(archive, filename) {
  const blob = new Blob([JSON.stringify(archive)], { type: "application/json;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function fullBackupCount() {
  return operationStore.backups.length + legacyBackupVersions().length;
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatMoney(value) {
  return Number(value || 0).toLocaleString("zh-CN", { maximumFractionDigits: 2 }).replace(/\.\d$/, "$&0");
}

function fittedMoney(value, prefix = "") {
  // Keep a little room for wider fallback fonts and the currency sign.
  const width = [...(prefix + value)].reduce((total, char) => total + (/[,.]/.test(char) ? 0.36 : 0.68), 0);
  return `<span class="fitted-money" style="--money-width:${width.toFixed(2)}">${prefix ? `<b>${escapeHtml(prefix)}</b>` : ""}${escapeHtml(value)}</span>`;
}

function formatDate(value) {
  if (!value) return "未填写日期";
  return String(value).replaceAll("-", ".");
}

function quantity(record) {
  const value = Math.floor(Number(record.quantity || 1));
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function recordPrice(record) {
  const value = Number(record.price ?? record.totalPrice ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function saleProfit(record, saleId = collectionLedger.salePaymentState(record).sale?.id) {
  const rows = collectionLedger.saleRows(record).filter(row => row.saleId === saleId);
  const receipt = rows.find(row => row.type === "sale");
  const bookedProfit = receipt ? receipt.profitCents != null : rows.some(row => row.type === "buyer-refund" && row.profitCents != null);
  return bookedProfit ? collectionLedger.totals(rows).profit / 100 : null;
}

function saleProfitText(record, saleId) {
  const profit = saleProfit(record, saleId);
  if (profit != null) return signedMoney(profit);
  return !saleId && collectionLedger.salePaymentState(record).waitingForReceipt ? "待到账" : "商家付款待核对";
}

function signedMoney(value) {
  const amount = MiniProgramData.currencyCents(value) / 100;
  return `${amount > 0 ? "+" : amount < 0 ? "-" : ""}¥${formatMoney(Math.abs(amount))}`;
}

function profitClass(value) {
  return value > 0 ? "profit" : value < 0 ? "loss" : "even";
}

function investmentMoney(value) {
  const amount = Number(value || 0);
  return `${amount < 0 ? "-" : ""}¥${formatMoney(Math.abs(amount))}`;
}

function paidAmount(record) {
  return MiniInvestment.paidCents(record) / 100;
}

function preorderStage(record) {
  return MiniInvestment.stage(record);
}

function preorderStageLabel(record) {
  if (buyerSale(record)) {
    const remaining = quantity(record) - soldUnits(record);
    return remaining ? `在库 ${remaining} 件` : "买手已售出";
  }
  const payment = collectionLedger.salePaymentState(record);
  if (payment.buyerTask === "receipt") return "已收货 · 待到账";
  if (payment.buyerTask === "settlement") return "已收货 · 待结清";
  if (payment.buyerTask === "buyer") return "已售出 · 待买家确认";
  if (MiniInvestment.latestPreorderSale(record)?.status === "confirmed") return "已卖出 · 已入账";
  if (record.status === "已卖出" && payment.waitingForReceipt) return "已卖出 · 待到账";
  if (record.preorderCancellation) return "预定已取消";
  const stage = preorderStage(record);
  return ({ payment: "待补款", arrival: "待到货" })[stage] || record.status || "已入库";
}

function yearOf(record) {
  const date = MiniInvestment.purchaseDateOf(record);
  return date ? Number(date.slice(0, 4)) : null;
}

const isOpenPreorder = record => record.status === "预定中" && !record.preorderCancellation;

function selectedYearValue(value) {
  return value === "all" ? "all" : Number(value);
}

function yearOptions(records, selectedYear, includeAll = true) {
  const currentYear = businessYear();
  const dataYears = records.flatMap(record => record.parts ? record.parts.map(part => part.date) : [record.date || record.createdAt || ""])
    .map(date => Number(String(date).slice(0, 4)))
    .filter((year) => Number.isInteger(year) && year > 1900);
  const earliestYear = Math.min(currentYear, ...dataYears);
  const pastYears = Array.from({ length: currentYear - earliestYear + 1 }, (_, index) => currentYear - index);
  const years = new Set([...dataYears.filter(year => year > currentYear), ...pastYears]);
  if (Number.isInteger(selectedYear) && selectedYear > 1900 && selectedYear < 10000) years.add(selectedYear);
  return [
    includeAll ? `<option value="all" ${selectedYear === "all" ? "selected" : ""}>全部年份</option>` : "",
    ...[...years].sort((a, b) => b - a).map((year) => `<option value="${year}" ${year === selectedYear ? "selected" : ""}>${year} 年</option>`),
  ].join("");
}

function normalizeAssetUrl(url = "") {
  const value = String(url).trim();
  if (value.startsWith("./assets/")) return `../${value.slice(2)}`;
  if (value.startsWith("/assets/")) return `../${value.slice(1)}`;
  return value;
}

function recoveredCollectionCover(record, covers = recoveredCollectionCovers) {
  if (record.coverRemoved === true) return "";
  const recovered = covers.get(String(record.id));
  return recovered?.original === normalizeAssetUrl(record.imageUrl || "")
    && recovered.alternate === normalizeAssetUrl(record.catalogCoverImage || "") ? recovered.url : "";
}

function getRecordImage(record) {
  if (record.coverRemoved === true) return "";
  const source = recoveredCollectionCover(record) || normalizeAssetUrl(record.imageUrl || "") || normalizeAssetUrl(record.catalogCoverImage || "");
  return embeddedCollectionCover(record, source) || source;
}

function embeddedCollectionCover(record, source) {
  const embedded = record.embeddedCover;
  return embedded?.source === source && typeof embedded.data === "string" && /^data:image\/[\w.+-]+;base64,/i.test(embedded.data)
    ? embedded.data : "";
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function currentRoute() {
  const route = location.hash.replace(/^#\/?/, "").split("?")[0];
  return ROUTES.includes(route) ? route : "dashboard";
}

function navigate(route, options = {}) {
  if (!ROUTES.includes(route)) return;
  rememberRouteState(options);
  // Explicit full-list links start a new history entry. Ordinary tab changes
  // and Back still use the previous search, scroll position and selection.
  const collection = route === "collection" && options.fullList
    ? { ...initialCollectionFilters(), collectionView: state.collectionView } : undefined;
  const life = route === "life" && options.fullList
    ? { lifeYear: "all", lifeMonth: businessMonth(), lifePeriod: "year", lifeCategory: "全部", lifeSearch: "", lifeLimit: 40 } : undefined;
  if (collection || life) Object.assign(state, collection || life);
  MiniInvestmentUI.closeDialog();
  if (options.investmentContext) Object.assign(state.investment, options.investmentContext);
  if (options.ledger) state.ledger = options.ledger;
  if (route !== "savings") state.savingsEditing = false;
  if (route === "collection-wall") {
    state.addReturnRoute = "profile";
    releaseWallImage();
  }
  if (route === "add") {
    state.addReturnRoute = state.route === "add" ? state.addReturnRoute : state.route;
    state.editingId = options.editingId || "";
  }
  if (route === "life-add") {
    state.addReturnRoute = state.route === "life-add" ? state.addReturnRoute : state.route;
    state.editingExpenseId = options.editingId || "";
  }
  const params = new URLSearchParams();
  if (options.id) params.set("id", options.id);
  if (options.kind) params.set("kind", options.kind);
  if (options.month) params.set("month", options.month);
  if (options.focus) params.set("focus", options.focus);
  for (const key of ["view", "scope", "date", "range", "type", "schedule", "search", "category", "review"]) if (options[key]) params.set(key, options[key]);
  if (["add", "life-add"].includes(route) && options.editingId) params.set("edit", options.editingId);
  const nextHash = `#/${route}${params.size ? `?${params}` : ""}`;
  if (location.hash === nextHash && !options.ledger) render();
  else {
    const buyerFromMy = buyerDetailRoutes.has(route) && (state.route === "profile" || buyerDetailRoutes.has(state.route) && history.state?.buyerFromMy);
    history.pushState({ wanwuParent: location.hash, buyerFromMy, collection, life, activitySearch: options.activitySearch, receiptTarget: options.receiptTarget, activeTab: history.state?.activeTab, editingId: state.editingId, editingExpenseId: state.editingExpenseId, addReturnRoute: state.addReturnRoute, investment: structuredClone(state.investment), dashboard: dashboardRouteState() }, "", nextHash);
    render();
  }
}

function dashboardRouteState() {
  return { selectedYear: state.selectedYear, dashboardPeriod: state.dashboardPeriod, dashboardTrendMonth: state.dashboardTrendMonth, dashboardTrendExpanded: state.dashboardTrendExpanded };
}

const collectionRouteFields = ["collectionStatus", "collectionReceiptOnly", "collectionReceiptMonth", "collectionChannel", "collectionCategory", "collectionSearch", "collectionSearchDraft", "collectionView", "openReceiptBatches"];

function activeNavigationRoute() {
  if (PRIMARY_ROUTES.includes(state.route)) return state.route;
  if (externalMyRoutes.has(state.route) || state.route === "workspace-home" || buyerDetailRoutes.has(state.route) && history.state?.buyerFromMy) return null;
  if (PRIMARY_ROUTES.includes(history.state?.activeTab)) return history.state.activeTab;
  const parent = (history.state?.wanwuParent || "").replace(/^#\/?/, "").split("?")[0];
  if (PRIMARY_ROUTES.includes(parent)) return parent;
  if (state.route === "life-add") return "life";
  if (["collection-wall", "collection-ledger", "buyer-orders", "buyer-order-detail"].includes(state.route)) return "collection";
  if (["add", "record-detail"].includes(state.route)) return "collection";
  return "investment";
}

function rememberRouteState({ listFocus = null } = {}) {
  const life = Object.fromEntries(["lifeYear", "lifePeriod", "lifeMonth", "lifeCategory", "lifeSearch", "lifeLimit"].map(key => [key, state[key]]));
  const collection = Object.fromEntries(collectionRouteFields.map(key => [key, state[key]]));
  history.replaceState({ ...history.state, listFocus, activeTab: activeNavigationRoute(), scrollTop: content.scrollTop, investment: structuredClone(state.investment), editingId: state.editingId, editingExpenseId: state.editingExpenseId, addReturnRoute: state.addReturnRoute, dashboard: dashboardRouteState(), life, collection, ledger: state.ledger, savingsMonth: state.savingsMonth }, "", location.href);
  MiniInvestmentUI.persistView();
}

function restoreRouteState() {
  MiniInvestmentUI.closeDialog();
  if (history.state?.investment) state.investment = { ...state.investment, ...history.state.investment };
  state.investment.monthlySearchDraft = history.state?.investment?.monthlySearchDraft ?? null;
  state.investment.noteDraft = history.state?.investment?.noteDraft ?? null;
  if (history.state?.dashboard) {
    for (const key of Object.keys(dashboardRouteState())) if (history.state.dashboard[key] !== undefined) state[key] = history.state.dashboard[key];
  }
  if (currentRoute() === "life" && history.state?.life) Object.assign(state, history.state.life);
  if (currentRoute() === "collection" && history.state?.collection) {
    for (const field of collectionRouteFields) {
      const value = history.state.collection[field];
      if (field === "openReceiptBatches") state[field] = Array.isArray(value) ? value.filter(id => typeof id === "string") : [];
      else if (typeof value === typeof state[field]) state[field] = value;
    }
    if (state.collectionChannel !== "other" && !Object.hasOwn(MiniBuyerBackup.channels, state.collectionChannel)) state.collectionChannel = "";
    if (state.collectionCategory !== "全部分类" && !visibleCollectionCategories().some(item => item.name === state.collectionCategory)) state.collectionCategory = "全部分类";
  }
  if (currentRoute() === "collection-ledger" && history.state?.ledger) Object.assign(state.ledger, history.state.ledger);
  if (currentRoute() === "savings" && MiniInvestment.dateValue(`${history.state?.savingsMonth}-01`)) state.savingsMonth = history.state.savingsMonth;
  if (currentRoute() === "add" && history.state?.editingId) state.editingId = history.state.editingId;
  if (currentRoute() === "life-add" && history.state?.editingExpenseId) state.editingExpenseId = history.state.editingExpenseId;
  if (history.state?.addReturnRoute) state.addReturnRoute = history.state.addReturnRoute;
  render();
  if (history.state?.scrollTop != null) content.scrollTo({ top: history.state.scrollTop, behavior: "instant" });
  if (history.state?.listFocus) restoreListFocus(history.state.listFocus);
}

function fromBuyerDetail() {
  return state.route === "record-detail" && !history.state?.wanwuParent && history.length > 1
    && new URLSearchParams(location.hash.split("?")[1]).get("from") === "buyer"
    && document.referrer && new URL(document.referrer).origin === location.origin;
}

function goBack() {
  if (fromBuyerDetail()) return history.back();
  if (state.route === "import-conflicts") MiniImportUI.goToResult();
  else if (state.route === "import-result") navigate("profile");
  else if (history.state?.wanwuParent) { rememberRouteState(); history.back(); }
  else if (state.route === "operation-detail") navigate("operation-logs");
  else if (state.route === "operation-logs") navigate("profile");
  else if (state.route === "buyer-order-detail") navigate("buyer-orders");
  else if (state.route === "buyer-orders") navigate(content.querySelector(".month-activity") ? "workspace-home" : "profile");
  else if (state.route === "collection-ledger") navigate("collection");
  else if (["monthly-investment", "investment-records"].includes(state.route)) navigate("dashboard");
  else navigate(state.route === "test-data-guide" ? "profile" : ["preorder-notes", "sale-notes", "investment-calendar", "record-detail"].includes(state.route) ? "investment" : state.addReturnRoute || "collection");
}

function recordCard(record, index, { showPurchase = false, receivables = null, saleMatches = null } = {}) {
  const image = getRecordImage(record);
  const price = recordPrice(record);
  const isSold = record.status === "已卖出";
  const order = buyerSale(record);
  const payment = collectionLedger.salePaymentState(record);
  const profit = isSold ? saleProfit(record) : 0;
  const arrivalDate = MiniInvestment.dateValue(record.arrivalCompletedDate);
  const purchaseDate = MiniInvestment.dateValue(record.purchaseDate) || (!record.arrivalCompletedAt && !arrivalDate ? MiniInvestment.dateValue(record.date) : "");
  const dateLabel = record.status === "预定中" ? "预定于" : arrivalDate && !showPurchase ? "入库于" : "购买于";
  const displayDate = showPurchase || record.status === "预定中" ? purchaseDate : arrivalDate || purchaseDate;
  const orders = linkedBuyers(record);
  const waiting = orders.length > 1 && orders.filter(row => MiniBuyerBackup.pendingReceipt(row)).length;
  const sideValue = orders.length > 1 ? `<strong>买手 ${orders.length} 单</strong>${waiting ? `<small>${waiting} 单待到账</small>` : ""}` : order ? `<strong>${MiniBuyerBackup.summary(order).status}</strong>` : isSold
    ? payment.waitingForReceipt ? `<strong aria-label="预计待到账">${ledgerMoney(payment.remaining)}</strong>`
      : profit == null ? '<strong class="price-pending-value">商家付款待核对</strong>'
      : `<strong class="sale-result ${profitClass(profit)}" aria-label="售出盈亏">${signedMoney(profit)}</strong>`
    : payment.buyer
      ? `<strong>${ledgerMoney(payment.remaining || payment.received || 0)}</strong><small>${payment.remaining > 0 || payment.received == null ? "预计待到账" : "已到账"}</small>`
    : record.pricePending
      ? `<strong class="price-pending-value">价格待定</strong>`
      : `<strong>¥${formatMoney(price)}</strong>`;
  return `
    <article class="record-card" ${receiptTargetAttribute(receivables || saleMatches)}data-record-id="${escapeHtml(record.id)}" tabindex="0" role="button" aria-label="编辑 ${escapeHtml(record.name)}">
      <div class="record-image">
        ${collectionImageMarkup(record, image, index < 4)}
      </div>
      <div class="record-main">
        <h3>${escapeHtml(record.name || "未命名收藏")}</h3>
        <p>${escapeHtml([showPurchase && quantity(record) + " 件", record.category, record.series, record.archived ? "已归档" : ""].filter(Boolean).join(" · ") || "未填写分类")}</p>
        <time>${displayDate ? `${dateLabel} ${escapeHtml(formatDate(displayDate))}` : "日期待核对"}</time>
      </div>
      <div class="record-side">
        <span class="status-badge${preorderStage(record) ? " preorder" : isSold ? " sold" : ""}">${escapeHtml(preorderStageLabel(record))}</span>
        ${receivables ? `<strong class="row-receivable">${fittedMoney(receivableTotals(receivables).label)}</strong><small>${receivables.length} 笔待到账</small>`
          : saleMatches ? `<strong>已售 ${saleMatches.length} 单</strong>` : sideValue}
      </div>
    </article>`;
}

function showcaseItem(record, index, { receivables = null, saleMatches = null } = {}) {
  const image = getRecordImage(record);
  const name = record.name || "未命名收藏";
  const matches = (saleMatches || receivables || []).filter(line => line.order);
  const single = matches.length === 1 && matches[0].order;
  const pending = receivables ?? matches.map(line => MiniBuyerBackup.pendingReceipt(line.order)).filter(Boolean);
  const amount = pending.length ? receivableTotals(pending).label : "";
  const splitStatus = pending.length && pending.length < matches.length ? ` · ${pending.length} 待收` : "";
  const badge = single ? orderNumber(single.id) : matches.length ? `${matches.length} 单${splitStatus}` : "";
  const title = [name, single && single.buyer, badge, amount && "预计待到账 " + amount].filter(Boolean).join(" · ");
  // Variants often differ only by the final model number.
  const chars = Array.from(name);
  const caption = chars.length > 5
    ? `<span>${escapeHtml(chars.slice(0, -3).join(""))}</span><span>${escapeHtml(chars.slice(-3).join(""))}</span>`
    : escapeHtml(name);
  return `
    <article class="showcase-item" ${receiptTargetAttribute(receivables || saleMatches)}data-record-id="${escapeHtml(record.id)}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(title)}" title="${escapeHtml(title)}">
      ${image ? collectionImageMarkup(record, image, index < 8) : `<span class="showcase-placeholder"><i data-lucide="package-open"></i></span>`}
      <span class="showcase-name">${caption}</span>
      ${badge ? `<span class="showcase-order" aria-hidden="true">${escapeHtml(badge)}</span>` : ""}
      ${amount ? `<span class="showcase-receivable">${fittedMoney(amount)}</span>` : ""}
    </article>`;
}

function collectionImageMarkup(record, image, eager) {
  if (!image) return `<i data-lucide="package-open"></i>`;
  const id = String(record.id);
  if (state.failedCovers.get(id) === image) return `<i class="image-load-failed" data-lucide="image-off"></i>`;
  const retry = state.coverRetries.get(id);
  const saved = retry?.image === image ? retry : null;
  return `<img data-record-image data-cover-attempt="${saved?.attempt || "initial"}" ${eager ? "src" : "data-cover-src"}="${escapeHtml(saved?.url || image)}" alt="${escapeHtml(record.name || "藏品图片")}" decoding="async" />`;
}

function collectionWallScope() {
  const available = state.records.filter(record => !record.archived && !record.preorderCancellation && record.status !== "已卖出" && soldUnits(record) < quantity(record));
  const years = [...new Set(available.map(yearOf).filter(Number.isInteger))].sort((a, b) => b - a);
  const categories = [...new Set(available.map(record => record.category || "其他"))];
  if (state.wallYear !== "all" && !years.includes(Number(state.wallYear))) state.wallYear = "all";
  if (state.wallCategory !== "全部分类") {
    const key = MiniProgramData.categoryKey(state.wallCategory);
    state.wallCategory = categories.find(category => MiniProgramData.categoryKey(category) === key) || "全部分类";
  }
  const records = available.filter(record =>
    (state.wallYear === "all" || yearOf(record) === Number(state.wallYear))
    && (state.wallCategory === "全部分类" || MiniProgramData.categoryKey(record.category || "其他") === MiniProgramData.categoryKey(state.wallCategory))
  );
  return { years, categories, records };
}

function collectionWallView() {
  const { years, categories, records } = collectionWallScope();
  const loading = state.wallLoading;
  const { wallPages, wallPage } = state;
  const currentPage = wallPages[wallPage];
  return `<section class="page wall-page">
    <div class="wall-intro"><p class="eyebrow">THE COLLECTION WALL</p><h2>把喜欢的东西，<b>一件件留下来</b></h2><p>${escapeHtml(state.profile.username || "收藏家")} 的收藏记录 · ${records.length} 件</p></div>
    <div class="wall-filters">
      <label><select id="wallYear"><option value="all">全部年份</option>${years.map((year) => `<option value="${year}" ${Number(state.wallYear) === year ? "selected" : ""}>${year} 年</option>`).join("")}</select></label>
      <label><select id="wallCategory"><option value="全部分类">全部分类</option>${categories.map((category) => `<option value="${escapeHtml(category)}" ${state.wallCategory === category ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")}</select></label>
    </div>
    ${!currentPage ? `<div class="wall-loader${loading ? " is-loading" : " is-idle"}">
      <div class="loader-shelf"><b class="loader-hook"></b><span></span><span></span><span></span><span></span><i></i><span></span><span></span><span></span><i></i></div>
      <h3>搬运藏品图片</h3><p id="wallLoadingText">已检查 0/${records.length} 件，0 张封面可以上墙</p>
      <div class="loader-track"><b id="wallProgressBar"></b><em id="wallProgressCart">玩</em></div><div class="loader-meta"><strong id="wallProgressPercent">0%</strong><span id="wallProgressCount">0 / ${records.length} 张封面就位</span></div>
    </div>
    <button class="generate-wall" id="generateWall" type="button" ${loading || !records.length ? "disabled" : ""}><i data-lucide="sparkles"></i>${loading ? "正在生成…" : "生成收藏墙"}</button>` : `${wallPages.length > 1 ? `<nav class="wall-pages" aria-label="收藏墙分图">
      <button type="button" data-wall-page="previous" ${wallPage === 0 ? "disabled" : ""}>上一张</button>
      <span role="status">第 ${wallPage + 1} 张 / 共 ${wallPages.length} 张</span>
      <button type="button" data-wall-page="next" ${wallPage + 1 === wallPages.length ? "disabled" : ""}>下一张</button></nav>` : ""}
    <button class="wall-image-preview" id="openWallImage" type="button" aria-label="打开收藏墙图片"><img src="${currentPage.url}" alt="生成的收藏墙长图" /></button>
    <button class="save-wall" id="saveWall" type="button"><i data-lucide="image-down"></i>保存到相册</button>
    ${currentPage.missingCovers.length ? `<details class="wall-missing-covers" ${wallPages.length === 1 ? "open" : ""}><summary>${currentPage.missingCovers.length} 张封面使用了占位图</summary><ul>${currentPage.missingCovers.map(record => `<li><span>${escapeHtml(record.name)}</span><button type="button" data-wall-edit-cover="${escapeHtml(record.id)}">更换图片</button></li>`).join("")}</ul></details>` : ""}`}
  </section>`;
}

function allLifeExpenses() {
  const records = new Map(state.records.map(record => [String(record.id), record]));
  const orders = state.buyerOrders ?? [];
  return MiniBuyerBackup.ledgerRows(orders, collectionLedger.project(state.records, state.lifeRecords, true, MiniBuyerBackup.paymentRows(orders))).map(row => {
    if (row.type === "buyer-order") return row;
    const record = records.get(String(row.recordId));
    if (!record || row.type === "manual" || row.type === "manual-review") return { ...row, sourceType: "life" };
    return { ...row, sourceId: record.id, sourceType: "collection", amount: -row.cents / 100, category: "收藏", displayCategory: record.category || "其他",
      note: [record.series, row.note].filter(Boolean).join(" · "), imageUrl: record.imageUrl || record.catalogCoverImage || "" };
  }).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.id).localeCompare(String(b.id)));
}

function ledgerDate(date) { return !date ? "日期待核对" : date.length === 10 ? formatDate(date) : date.replace("-", " 年 ") + (date.length === 4 ? " 年" : " 月"); }
function ledgerMoney(cents) { return `${cents < 0 ? "−" : ""}¥${formatMoney(Math.abs(cents) / 100)}`; }
function ledgerProfit(cents) { return cents == null ? "成本待核对" : `${cents > 0 ? "盈利" : cents < 0 ? "亏损" : "持平"} ¥${formatMoney(Math.abs(cents) / 100)}`; }
function ledgerCash(row) { return `${row.cents > 0 && row.type !== "historical-sale" ? "+" : ""}${ledgerMoney(row.cents)}`; }

function expenseCard(expense) {
  if (expense.sourceType === "buyer") return buyerLedgerCard(expense);
  const image = normalizeAssetUrl(expense.imageUrl || "");
  const icon = { "衣": "shirt", "食": "utensils", "住": "house", "行": "car-front", "玩": "gamepad-2", "收藏": "package" }[expense.category] || "receipt-text";
  const isCollection = expense.sourceType === "collection";
  const manualReview = expense.type === "manual-review";
  const dateLabel = expense.periodLabel || (expense.type === "sale" && !expense.date ? "到账日期待补" : ledgerDate(expense.date));
  const hasProfit = ["sale", "historical-sale", "buyer-refund", "stock-return"].includes(expense.type);
  const ledgerDetail = expense.profitIncluded ? "已计入售出盈亏"
    : expense.type === "stock-return" && expense.profitCents != null ? `冲回成本 ${ledgerMoney(expense.profitCents)}` : ledgerProfit(expense.profitCents);
  const movedProfit = expense.profitDate && expense.profitDate !== expense.date && !expense.periodLabel ? ` · 盈亏归 ${ledgerDate(expense.profitDate)}` : "";
  const amountMarkup = expense.voucher
    ? `<div class="expense-amount"><strong>¥${formatMoney(expense.amount)}</strong><span>仅作凭证</span></div>`
    : expense.profitOnly
    ? `<div class="expense-amount collection-value"><strong class="${profitClass(expense.profitCents)}">${signedMoney(expense.profitCents / 100)}</strong><span>售出盈亏</span></div>`
    : isCollection
    ? `<div class="expense-amount collection-value"><strong class="${expense.cents > 0 ? "profit" : "owned"}">${ledgerCash(expense)}</strong>${hasProfit ? `<span>${escapeHtml(ledgerDetail)}</span>` : `<span>${escapeHtml(expense.displayCategory)}</span>`}</div>`
    : `<div class="expense-amount"><strong>-¥${formatMoney(expense.amount)}</strong><span>${escapeHtml(expense.category)}</span></div>`;
  return `<article class="expense-card${state.highlightExpense === String(expense.id) ? " just-saved" : ""}" data-expense-id="${escapeHtml(expense.id)}" data-expense-source="${escapeHtml(expense.sourceType || "life")}" data-source-id="${escapeHtml(expense.sourceId || expense.id)}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(expense.name)}">
    <div class="expense-icon ${expense.category === "收藏" ? "collection" : ""}">${image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" decoding="async" />` : `<i data-lucide="${icon}"></i>`}</div>
    <div class="expense-main"><h3>${escapeHtml(expense.name || "生活支出")}${isCollection || manualReview ? ` · ${escapeHtml(expense.label)}` : ""}</h3><p>${isCollection ? escapeHtml(expense.note || expense.displayCategory || "收藏") : manualReview ? `${expense.reviewReason === "missing" ? "原收藏付款无法找到" : "与关联付款金额不同"}，暂未计入支出` : `${escapeHtml(expense.category || "其他")} · ${escapeHtml(expense.note || "生活记账")}`}</p><time>${escapeHtml(dateLabel + movedProfit)}</time></div>
    ${amountMarkup}
  </article>`;
}

// In a profit view the primary amount is the result after costs. Keep the
// original receipt visible even when it was posted in a different period.
function profitCard(row) {
  const sale = row.type === "sale";
  const cash = row.type === "stock-return" ? "" :
    `${sale ? "实际到账" : row.label} ${ledgerDate(row.date)} · ${ledgerCash(row)}`;
  return expenseCard({ ...row, profitOnly: true, label: sale ? "售出盈亏" : row.label,
    note: [cash, row.note].filter(Boolean).join(" · "),
    periodLabel: `盈亏归 ${ledgerDate(row.profitDate)}` });
}

function buyerTimeline(parts) {
  return [...parts].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999")).map(part => [
    ledgerDate(part.date) + " · " + (part.kind || (part.profit != null ? "盈亏调整" : part.buyerRefund ? "售后退款" : "售后补收")),
    signedMoney((part.profit ?? ((part.revenue || 0) - (part.payment || 0) - (part.buyerRefund || 0))) / 100)
  ]);
}

function buyerCashParts(row) {
  return (row.parts || []).filter(part => part.profit == null);
}

function buyerLedgerCard(row, highlighted = false) {
  const price = cents => cents == null ? "待核对" : ledgerMoney(cents);
  const buyer = row.buyer || "未填买家";
  const identity = `<div class="buyer-ledger-identity"><span>${escapeHtml(buyer)}</span>${orderNumberButton(row.sourceId)}</div>`;
  const title = [row.name, buyer, orderNumber(row.sourceId)].filter(Boolean).join(" · ");
  const types = MiniProgramData.ledgerPartTypes(row).filter(type => type !== "售出盈亏");
  const note = [row.note, ...types].filter(Boolean).join(" · ") || "买手订单";
  const cash = buyerCashParts(row);
  const refund = cash.reduce((sum, part) => sum + (part.buyerRefund || 0), 0);
  const progress = row.receiptProgress;
  const expense = progress ? ["已收款", progress.received] : [row.periodLabel ? "本期支出" : "支出", row.expenseCents];
  const income = progress ? ["预计待收", progress.remaining] : [row.periodLabel ? "本期净收入" : "净收入", row.incomeCents];
  const breakdown = cash.length > 1 ? `<div class="buyer-cash-parts">
    ${buyerTimeline(cash).slice(-3).map(([caption, value]) => `<div><span>${escapeHtml(caption)}</span><b>${escapeHtml(value)}</b></div>`).join("")}
    ${cash.length > 3 ? `<small>仅列最近 3 笔，点开查看全部 ${cash.length} 笔收支 ›</small>` : ""}
  </div>` : "";
  const amount = row.profitCents ?? row.estimatedProfit;
  const month = row.profitMonth;
  const label = month ? "盈亏计入" : row.periodLabel ? "本期盈亏" : row.profitCents != null ? "最终盈亏" : "预计收益";
  const profit = month
    ? `<button type="button" class="profit-month-link" data-profit-month="${escapeHtml(month)}" aria-label="查看 ${escapeHtml(month)} 的订单盈亏">${escapeHtml(month.replace("-", "."))} ›</button>`
    : amount != null ? signedMoney(amount / 100) : escapeHtml(row.orderStatus || "待核对");
  return `<article class="expense-card buyer-ledger-card${highlighted ? " ledger-focused" : ""}" data-expense-id="${escapeHtml(row.id)}" data-expense-source="buyer" data-source-id="${escapeHtml(row.sourceId)}">
    <button type="button" class="buyer-card-open" aria-label="查看 ${escapeHtml(title)}"></button>
    <div class="expense-main"><h3>${escapeHtml(row.name)}</h3>${identity}<p>${escapeHtml(note)}</p>${breakdown || `<time>${row.date ? ledgerDate(row.date) : row.parts ? "日期待核对" : "等待结算"}</time>`}</div>
    <dl class="buyer-ledger-money">
      <div><dt>${expense[0]}</dt><dd>${price(expense[1])}</dd></div>
      <div><dt>${income[0]}</dt><dd>${price(income[1])}</dd></div>
      <div><dt>${label}</dt><dd class="${profitClass(amount)}">${profit}</dd></div>
    </dl>${refund ? `<small class="buyer-refund-note">净收入已扣除买家退款 ${ledgerMoney(refund)}</small>` : ""}</article>`;
}

function buyerOrderCard(order, deal = false) {
  const facts = MiniBuyerBackup.summary(order);
  const receiptProgress = MiniBuyerBackup.receiptProgress(order, facts);
  const date = deal ? order.dealDate : facts.posted ? facts.settledDate : "";
  return buyerLedgerCard({ id: `buyer:${order.id}`, sourceId: order.id, name: order.name, buyer: order.buyer, date, receiptProgress,
    note: [(order.collectionUnits ?? 1) + " 件", facts.status,
      order.archived && "已归档", MiniBuyerBackup.channels[order.channel]].filter(Boolean).join(" · "),
    expenseCents: facts.posted ? facts.expense : null, incomeCents: facts.posted ? facts.netReceipt : null, profitCents: facts.profit, estimatedProfit: facts.estimatedProfit });
}

function buyerJournalIndex() {
  return new Map(allLifeExpenses().filter(row => row.sourceType === "buyer").map(row => [row.sourceId, row]));
}

function filterBuyerOrders(orders, search, journal) {
  if (!search.trim()) return orders;
  journal ??= buyerJournalIndex();
  return orders.filter(order => {
    const row = journal.get(order.id);
    return MiniProgramData.matchesLedgerRow({
      ...row, sourceType: "buyer", sourceId: order.id, date: order.dealDate, name: order.name, buyer: order.buyer, tracking: order.tracking, channel: order.channel,
      orderStatus: row?.orderStatus || MiniBuyerBackup.summary(order).status,
      note: [row?.note, order.note, order.store, MiniBuyerBackup.channels[order.channel], order.archived && "已归档"].filter(Boolean).join(" ")
    }, search, { includePartDates: false });
  });
}

function emptyActivityResults(message, canClear) {
  if (!canClear) return `<div class="empty-state"><p>${message}</p></div>`;
  return `<div class="empty-state life-empty"><div><p>${message}</p>
    <button type="button" data-clear-activity-search>清除搜索</button></div></div>`;
}

function buyerOrdersView(journal) {
  const orders = state.buyerOrders ?? [];
  const search = history.state?.activitySearch || "";
  const matched = filterBuyerOrders(orders, search, journal).slice().sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const limit = history.state?.activityLimit || 40;
  return `<section class="page buyer-orders-page"><div class="archive-intro"><h2>买手订单 <small>${orders.length} 单</small></h2></div>
    <label class="search-box"><i data-lucide="search"></i><input id="activitySearch" type="search" aria-label="搜索全部买手订单" value="${escapeHtml(search)}" placeholder="搜商品、买家、单号或状态"></label>
    <div id="activityResults"><p class="activity-summary" role="status">全部账期 · ${search.trim() ? "匹配" : "共"} ${matched.length} 单</p>
      ${matched.length ? `<div class="expense-list">${matched.slice(0, limit).map(order => buyerOrderCard(order)).join("")}</div>${moreRows("activity", matched.length, limit)}`
        : emptyActivityResults(search.trim() ? "没有匹配的买手订单" : "暂无买手订单", search.trim())}
    </div></section>`;
}

function manualActivityCard(visible) {
  const payments = collectionLedger.paymentAssociations([
    ...state.records.flatMap(record => collectionLedger.paymentRows(record).map(row => ({ ...row, recordId: record.id }))),
    ...MiniBuyerBackup.paymentRows(state.buyerOrders),
  ]);
  const matched = new Map();
  for (const order of state.buyerOrders) {
    for (const id of order.matchedRows || []) matched.set(id, order.id);
  }
  return row => {
    const booked = visible.get(String(row.id));
    if (booked) return expenseCard(booked);
    const payment = payments.get(row.collectionPaymentRef);
    const buyer = payment?.orderId || matched.get(String(row.id));
    const source = buyer || payment?.recordId;
    return expenseCard({ ...row, sourceType: "life", voucher: true }) +
      (source ? `<button type="button" class="finance-link" data-voucher-target="${buyer ? "buyer" : "collection"}" data-original="${escapeHtml(source)}" data-ref="${escapeHtml(row.collectionPaymentRef || "")}">已关联，不重复计入<span>查看原付款 ›</span></button>` : "");
  };
}

function activityView(month, journal) {
  const { rows, count } = WanwuWorkspaceHome.monthActivity(state, month)[state.route];
  const life = state.route === "life";
  const visible = life && new Map(allLifeExpenses().filter(row => row.sourceType === "life").map(row => [String(row.id), row]));
  const [title, unit, date, card, more, placeholder] = {
    life: ["生活记账", "笔", row => row.date, life && manualActivityCard(visible), "查看全部生活账单", "搜名称、分类、备注或日期"],
    collection: ["新增收藏", "件", MiniInvestment.purchaseDateOf, (row, i) => recordCard(row, i, { showPurchase: true }), "查看收藏库", "搜藏品、系列、店铺或购买日期"],
    "buyer-orders": ["买手成交", "单", order => order.dealDate, order => buyerOrderCard(order, true), "查看全部买手订单", "搜商品、买家、订单尾号"],
  }[state.route];
  rows.sort((a, b) => date(b).localeCompare(date(a)));
  const search = history.state?.activitySearch || "";
  const needle = MiniProgramData.normalizeSearchQuery(search);
  const terms = needle.split(" ");
  const filtered = state.route === "buyer-orders" ? filterBuyerOrders(rows, search, journal)
    : needle ? rows.filter(row => MiniProgramData.matchesRecordTerms(row, terms, date(row))) : rows;
  const limit = Math.max(40, Number(history.state?.activityLimit) || 40);
  const collection = state.route === "collection";
  const matches = collection ? filtered.reduce((n, row) => n + quantity(row), 0) : filtered.length;
  let subtotal;
  if (life) {
    const booked = filtered.map(row => visible.get(String(row.id))).filter(row => row?.type === "manual");
    subtotal = "支出 " + ledgerMoney(collectionLedger.totals(booked).lifeExpense)
      + (filtered.length !== booked.length ? " · 不含凭证及待核对款" : "");
  } else if (collection) {
    subtotal = "实付净额 " + ledgerMoney(collectionLedger.totals(filtered.flatMap(row => collectionLedger.paymentRows(row))).paidNet);
  } else {
    const priced = filtered.filter(row => row.price != null);
    const received = filtered.filter(row => row.price == null && row.channel === "wechat"
      && row.wechatState === "received" && row.wechatAmount != null);
    const unknown = matches - priced.length - received.length;
    subtotal = [
      priced.length && "成交价合计 " + ledgerMoney(priced.reduce((n, row) => n + row.price, 0)),
      received.length && "微信实收 " + ledgerMoney(received.reduce((n, row) => n + row.wechatAmount, 0)) + "（" + received.length + " 单未拆价）",
      unknown && unknown + " 单未填价",
    ].filter(Boolean).join(" · ") || (needle ? "" : "暂无成交");
  }
  return `<section class="page month-activity" data-month="${month}"><div class="archive-intro">
    <h2>${month.replace("-", " 年 ")} 月${title} <small>${count} ${unit}</small></h2>
    ${life ? '<p>手工记录 · 含已关联凭证</p>' : ""}
    </div>
    <button type="button" class="finance-link" data-go="${state.route}">${more}<span>›</span></button>
    <label class="search-box"><i data-lucide="search"></i><input id="activitySearch" type="search" aria-label="搜索本月动态" value="${escapeHtml(search)}" placeholder="${placeholder}"></label>
    <div id="activityResults">
      <p class="activity-summary" role="status">${needle ? "匹配" : "共"} ${matches} ${unit}${subtotal ? " · " + subtotal : ""}</p>
      ${filtered.length ? `<div class="${collection ? "record-list" : "expense-list"}">${filtered.slice(0, limit).map(card).join("")}</div>${moreRows("activity", filtered.length, limit)}`
        : emptyActivityResults(needle ? "该月没有匹配的记录" : "这个月暂无记录", needle)}
    </div>
  </section>`;
}

function buyerUrl(action, id) {
  const url = new URL(workspace.url("buyer"));
  url.searchParams.set(action, id);
  if (action === "item" || action === "edit") url.searchParams.set("from", "ledger");
  return url.href;
}

function buyerOrderDetailView() {
  const id = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
  const order = state.buyerOrders?.find(item => item.id === id);
  if (!order) return '<section class="page"><p>找不到这笔买手订单。</p><button type="button" data-go="buyer-orders">返回买手订单</button></section>';
  const facts = MiniBuyerBackup.summary(order);
  const progress = MiniBuyerBackup.receiptProgress(order, facts);
  const summaries = progress
    ? [["已收款", progress.received], ["预计待收", progress.remaining], ["预计收益", facts.estimatedProfit]]
    : [["最终支出", facts.posted ? facts.expense : null], ["最终收入", facts.posted ? facts.netReceipt : null], [facts.posted ? "最终盈亏" : "预计收益", facts.profit ?? facts.estimatedProfit]];
  const amounts = [["购入费用", order.cost], ["成交价", order.price], ["另收邮费", order.postageQuote], [order.feeBasis ? "预计平台手续费" : "平台手续费", order.expectedFee], ["卖家实付运费", order.sellerPostage], ["快递总价", order.courierTotal], ["买家承担运费", order.buyerPostage], ["微信实收", order.wechatAmount], [facts.needsReceipt ? "预计净到账" : "净到账", facts.receipt]];
  const info = [["完整订单编号", order.id], ["购入店铺", order.store], ["购入日期", order.purchaseDate], ["买家", order.buyer], ["交易渠道", MiniBuyerBackup.channels[order.channel]], ["邮寄方式", MiniBuyerBackup.modes[order.mailMode]], ["成交日期", order.dealDate], ["发货日期", order.shippedDate], ["确认收货", order.confirmedDate], ["微信收款日期", order.wechatDate], ["最后到账日期", facts.receiptDate], ["结算日期", facts.posted && facts.settledDate], ["快递公司", order.carrier], ["运单号", order.tracking], ["收件人", order.recipient], ["手机号", order.phone], ["收货地址", order.address], ["备注", order.note]];
  const list = rows => `<dl class="buyer-detail-fields">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
  const linkedItem = state.records.find(item => String(item.id) === order.collectionId);
  const timeline = MiniBuyerBackup.ledgerRows([order], collectionLedger.project(state.records, state.lifeRecords))
    .find(row => row.type === "buyer-order")?.parts ?? [];
  const overlaps = facts.needsOverlap ? MiniBuyerBackup.reviewOptions(order, operationStore.snapshot) : [];
  return `<section class="page buyer-detail" data-buyer-detail="${escapeHtml(order.id)}"><div class="archive-intro"><h2>${escapeHtml(order.name)}</h2><p>${escapeHtml(facts.status)}${order.archived ? " · 已归档" : ""} · 买手订单</p></div>
    <div class="buyer-number-detail">${orderNumberButton(order.id)}<p>收放有度生成的订单编号。点击复制后可在买手页搜索。</p></div>
    <section class="ledger-statement">${list(summaries.map(([label, value]) => [label, value == null ? "待核对" : ledgerMoney(value)]))}</section>
    ${facts.prepaidReview ? '<p class="finance-note">微信已收足预计金额，请编辑原订单核对整单实收和最后到账日期。</p>' : ""}
    <div class="finance-actions">
      <a class="finance-link" data-buyer-handoff href="${escapeHtml(buyerUrl('edit', order.id))}">编辑原订单 ›</a>
      ${linkedItem ? `<button class="finance-link" data-linked-item type="button">查看原藏品 · ${escapeHtml(linkedItem.name)} ›</button>` : ""}
    </div>
    ${order.matchedRows?.length ? `<section class="ledger-statement"><h3>已合并 ${order.matchedRows.length} 笔原账单</h3>
      <p>${facts.needsOverlap ? "原账单可能有变化，请重新核对。" : "已按一笔收付统计，原始资料保留。"}</p><button class="inv-outline-button" type="button" data-unlink-order>解除合并</button></section>` : ""}
    ${timeline.length ? `<section class="ledger-statement"><h3>入账明细</h3>${list(buyerTimeline(timeline))}</section>` : ""}
    ${facts.needsReceipt || facts.needsOverlap ? `<form class="ledger-statement buyer-review" data-buyer-review><h3>核对账单</h3>
      ${facts.needsReceipt ? `<label><input type="checkbox" name="receipt"> 已核对净到账 ${ledgerMoney(facts.receipt)}</label>` : ""}
      ${facts.needsOverlap ? `<fieldset><legend>疑似重复的原账单</legend>
        ${overlaps.map(row => `<label><input type="checkbox" name="links" value="${escapeHtml(row.id)}"> ${escapeHtml(`${row.label} · ${row.date} · ${ledgerMoney(row.cents)}`)}</label>`).join("")}
        <label>核对结果<select name="choice"><option value="">请选择</option>${overlaps.length ? '<option value="link">与选中的原账单合并统计</option>' : ""}<option value="separate">确认是独立订单</option></select></label></fieldset>` : ""}
      <p data-buyer-review-error role="alert"></p><button type="submit" class="inv-outline-button">保存核对结果</button>
    </form>` : ""}
    <section class="ledger-statement"><h3>金额明细</h3>${list(amounts.filter(([, value]) => value != null).map(([label, value]) => [label, ledgerMoney(value)]))}</section>
    ${order.adjustments?.length ? `<section class="ledger-statement"><h3>售后款项</h3>${list(order.adjustments.map(({ date, cents }) => [`${date} ${cents < 0 ? "退款" : "补收"}`, ledgerMoney(cents)]))}</section>` : ""}
    <section class="ledger-statement"><h3>订单资料</h3>${list(info.filter(([, value]) => value))}${order.history.length ? `<p>取消成交历史</p><ul>${order.history.map(row => `<li>${escapeHtml([row.date, row.buyer, MiniBuyerBackup.channels[row.channel]].filter(Boolean).join(" · "))}</li>`).join("")}</ul>` : ""}</section>
    ${order.photos.length ? `<section class="ledger-statement"><h3>购入小票</h3><div class="buyer-receipts">${order.photos.map((photo, i) => `<button class="inv-outline-button" type="button" data-buyer-photo="${i}">${escapeHtml(photo.name)}</button>`).join("")}</div><div data-buyer-receipt-preview role="status"></div></section>` : ""}</section>`;
}

function bindBuyerOrderDetail() {
  const root = content.querySelector("[data-buyer-detail]");
  const order = state.buyerOrders.find(item => item.id === root.dataset.buyerDetail);
  root.querySelector("[data-linked-item]")?.addEventListener("click", () => navigate("record-detail", { id: order.collectionId, kind: "collection" }));
  root.querySelector("[data-unlink-order]")?.addEventListener("click", async () => {
    if (!await WorkspaceDialog.confirm({ title: "解除合并", message: "买手订单和原账单将分开统计，独立的收付都会计入账本。", confirmText: "解除合并" })) return;
    try {
      const latest = await operationStore.getState();
      if (!root.isConnected || latest.revision !== operationStore.revision) throw Error("资料已更新，请重新核对");
      await persistBusiness(MiniBuyerBackup.unlinkOrder(order, latest.snapshot), "解除买手账单合并", { buyerReview: true });
      showToast("已分开统计");
      render();
    } catch (error) { showToast(error.message); }
  });
  root.querySelector("[data-buyer-review]")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const choices = new FormData(form);
    try {
      const latest = await operationStore.getState();
      if (latest.revision !== operationStore.revision) throw Error("资料已更新，请刷新后重新核对这笔订单");
      const snapshot = MiniBuyerBackup.reviewOrder(order, latest.snapshot, { receipt: choices.has("receipt"), choice: choices.get("choice"), links: choices.getAll("links") });
      await persistBusiness(snapshot, "核对买手账单", { buyerReview: true });
      showToast("已保存买手账单核对结果");
      render();
    } catch (error) { form.querySelector("[data-buyer-review-error]").textContent = error.message; }
  });
  root.addEventListener("click", async event => {
    const button = event.target.closest("[data-buyer-photo]");
    if (!button) return;
    const photo = order.photos[Number(button.dataset.buyerPhoto)];
    const target = root.querySelector("[data-buyer-receipt-preview]");
    const request = button.dataset.buyerPhoto;
    target.dataset.request = request;
    target.textContent = "正在读取小票…";
    const asset = await operationStore.asset(photo.assetId);
    if (!root.isConnected || target.dataset.request !== request) return;
    if (!asset || !MiniBuyerBackup.validPhoto(asset.src)) { target.textContent = "暂时找不到小票原图"; return; }
    const image = new Image();
    image.src = asset.src;
    image.alt = photo.name;
    target.replaceChildren(image);
  });
}

function ledgerPeriod(year, period, month) {
  if (period === "month") {
    const monthYear = year === "all" ? businessYear() : year;
    const monthText = String(month).padStart(2, "0");
    return { key: `${monthYear}-${monthText}`, label: `${monthYear} 年 ${monthText} 月`, year: monthYear };
  }
  return year === "all" ? { key: "", label: "全部年份" } : { key: String(year), label: `${year} 年` };
}

function ledgerMonthOptions(month) {
  return Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === month ? "selected" : ""}>${i + 1} 月</option>`).join("");
}

function buyerRowsForPeriod(rows, key, profitOnly = false) {
  return rows.flatMap(row => {
    if (!row.parts) return [];
    const parts = row.parts.filter(part => collectionLedger.forPeriod(part.date, key));
    if (!parts.length || profitOnly && !parts.some(part => part.profit != null)) return [];
    if (!key) return [row];
    const totals = collectionLedger.totals([row], key);
    const postedHere = parts.some(part => part.profit != null);
    const profitMonth = !postedHere && row.profitDate && !collectionLedger.forPeriod(row.profitDate, key)
      ? row.profitDate.slice(0, 7) : "";
    return [{ ...row, parts, date: parts.map(part => part.date).sort().at(-1), periodLabel: true, estimatedProfit: null,
      profitMonth, expenseCents: totals.payment, incomeCents: totals.revenue - totals.buyerRefund,
      profitCents: postedHere ? totals.profit : null }];
  });
}

function byLedgerDate(first, second) {
  return String(second.date || "").localeCompare(String(first.date || "")) || String(first.id).localeCompare(String(second.id));
}

function moreRows(type, count, limit) {
  return count > limit ? `<button class="finance-link" type="button" data-load-rows="${type}">再看 ${Math.min(40, count - limit)} 条 · 已加载 ${limit} / ${count}</button>` : "";
}

function lifeExpensePeriods() {
  const expenses = allLifeExpenses().filter(item => item.type !== "historical-sale");
  const period = ledgerPeriod(state.lifeYear, state.lifePeriod, state.lifeMonth);
  const periodExpenses = expenses.filter(item => !item.parts && collectionLedger.forPeriod(item.date, period.key)).concat(buyerRowsForPeriod(expenses, period.key)).sort(byLedgerDate);
  const profitDetails = period.key ? expenses.filter(row => !row.parts && row.profitCents != null && row.profitCents !== 0
    && collectionLedger.forPeriod(row.profitDate, period.key) && !collectionLedger.forPeriod(row.date, period.key))
    .sort((a, b) => b.profitDate.localeCompare(a.profitDate)) : [];
  return { expenses, periodExpenses, profitDetails, period, totals: collectionLedger.totals(expenses, period.key) };
}

function lifeExpenseResults({ periodExpenses, profitDetails, period }) {
  const search = state.lifeSearch.trim().toLowerCase();
  const matches = (item, includeProfitDate) => {
    const matchesCategory = state.lifeCategory === "全部" || item.category === state.lifeCategory;
    return matchesCategory && MiniProgramData.matchesLedgerRow(item, search, { includeProfitDate });
  };
  const filtered = periodExpenses.filter(row => matches(row, false));
  const relatedProfit = profitDetails.filter(row => matches(row, true));
  const limit = state.lifeLimit || 40;
  const subtotal = !["全部","收藏"].includes(state.lifeCategory)
    ? ledgerMoney(collectionLedger.totals(periodExpenses.filter(item => item.category === state.lifeCategory)).lifeExpense) : "";
  const matched = search && collectionLedger.totals(filtered, period.key);
  const excluded = search ? filtered.filter(row => row.type === "manual-review" || row.type === "historical-sale").length : 0;
  const onlyProfit = !filtered.length && relatedProfit.length > 0;
  const searchSummary = onlyProfit ? `匹配 ${relatedProfit.length} 条跨期盈亏 · 不计本期收支` : search ? [
    `匹配 ${filtered.length} 笔`,
    (matched.manual + matched.payment || !matched.buyerRefund) ? `支出 ${ledgerMoney(matched.manual + matched.payment)}` : "",
    matched.buyerRefund ? `买家退款 ${ledgerMoney(matched.buyerRefund)}` : "",
    matched.revenue || matched.merchantRefund ? `收入 ${ledgerMoney(matched.revenue + matched.merchantRefund)}` : "",
    filtered.some(row => row.parts && buyerCashParts(row).length > 1) ? "买手按整单汇总本期收支" : "",
    excluded ? `${excluded} 笔待核对未计入` : "",
    relatedProfit.length ? `${relatedProfit.length} 条跨期盈亏不计收支` : "",
  ].filter(Boolean).join(" · ") : "";
  const dated = filtered.filter(row => row.date?.length === 10).slice(0, limit);
  const undated = filtered.filter(row => row.date?.length !== 10).slice(0, limit - dated.length);

  const category = state.lifeCategory === "全部" ? "" : escapeHtml(state.lifeCategory);
  const count = filtered.length + relatedProfit.length;
  const profits = relatedProfit.slice(0, Math.max(0, limit - filtered.length));
  const loaded = dated.length + undated.length + profits.length;
  const summary = search
    ? `<strong>${searchSummary}</strong>${subtotal ? `<br>${category}类合计 ${subtotal}` : ""}`
    : `${subtotal ? `${category}类合计 ${subtotal} · ` : ""}共 ${filtered.length} 笔${relatedProfit.length ? ` · ${relatedProfit.length} 条跨期盈亏` : ""}`;
  const progress = count > 40
    ? `<span class="life-progress">已加载 ${loaded}${relatedProfit.length ? ` / ${count} 条` : " 笔"}</span>` : "";
  const meta = `<div class="list-meta" role="status"><span>${summary}</span>${progress}</div>`;
  if (!count) {
    const message = search ? (category ? `「${category}」分类中没有匹配的流水` : "没有匹配的流水")
      : category ? `所选期间没有「${category}」类流水` : "这个期间还没有流水";
    return meta + `<div class="empty-state life-empty"><div><p>${message}</p>
      ${search ? '<button type="button" data-clear-life-search>清除搜索</button>' : ""}
      ${category ? '<button type="button" data-all-life-categories>查看全部分类</button>' : ""}
    </div></div>`;
  }
  return meta + `<div class="expense-list">
    ${dated.map(expenseCard).join("")}
    ${undated.length ? `<h3 class="ledger-undated">日期未补全</h3>${undated.map(expenseCard).join("")}` : ""}
    ${profits.length ? `<h3 class="ledger-undated">跨期售出盈亏</h3>${profits.map(profitCard).join("")}` : ""}
    ${moreRows("life", count, limit)}
  </div>`;
}

function historicalSummary(rows, link = false) {
  const history = rows.filter(row => row.type === "historical-sale");
  const known = history.filter(row => row.profitCents != null);
  if (!history.length) return "";
  const amount = known.length ? signedMoney(known.reduce((sum, row) => sum + row.profitCents, 0) / 100) : "成本待补";
  const text = `历史成交参考 ${amount} · ${history.length} 笔待核对`;
  const migrated = history.filter(row => row.legacyDefaultYear);
  const note = [ "全部年份 · 未计入收支", known.length < history.length && (history.length - known.length) + " 笔成本待补",
    migrated.length && `其中 ${migrated.length} 笔曾按旧版默认值计入，原金额合计 ${ledgerMoney(migrated.reduce((sum, row) => sum + row.cents, 0))}` ].filter(Boolean).join(" · ");
  return link ? `<button class="finance-link" data-statement="history" type="button">${text} ›<small>${note}</small></button>`
    : `<p class="finance-note">${text}<br>${note}</p>`;
}

function lifeSummary({ period, totals }) {
  const collectionOnly = state.lifeCategory === "收藏";
  return `
    <div class="investment-card life-investment">
      <div class="money-card-heading">
        <h3 class="life-card-title">${period.label}${collectionOnly ? "收藏净投入" : "生活支出"}</h3>
        <div class="annual-toggle life-period"><button type="button" data-life-period="year" aria-pressed="${state.lifePeriod === "year"}" class="${state.lifePeriod === "year" ? "active" : ""}">全年</button><button type="button" data-life-period="month" aria-pressed="${state.lifePeriod === "month"}" class="${state.lifePeriod === "month" ? "active" : ""}">按月</button></div>
      </div>
      <div class="big-money">${fittedMoney(ledgerMoney(collectionOnly ? totals.net : totals.lifeExpense))}</div>
      ${state.lifePeriod === "month" ? `<label class="ledger-month">月份 <select id="lifeMonthSelect">${ledgerMonthOptions(state.lifeMonth)}</select></label>` : ""}
      <div class="investment-split"><div role="button" tabindex="0" data-statement="${collectionOnly ? "paid" : "all"}">${collectionOnly ? "实付净额" : "收藏净投入"}<strong>${fittedMoney(ledgerMoney(collectionOnly ? totals.paidNet : totals.net))}</strong></div><div role="button" tabindex="0" data-statement="profit">售出盈亏<strong class="${profitClass(totals.profit)}">${fittedMoney(signedMoney(totals.profit / 100))}</strong></div></div>
    </div>
    <button type="button" class="finance-link" data-statement="all">查看收藏收支明细 <span>现金净流出 ${ledgerMoney(totals.cashOut)} ›</span></button>
    ${collectionOnly ? historicalSummary(allLifeExpenses(), true) : ""}`;
}

function lifeView() {
  const view = lifeExpensePeriods();
  const { expenses, periodExpenses, period } = view;
  return `<section class="page">
    <div class="life-topbar"><div class="archive-intro life-intro"><h2>生活记账 <small>${periodExpenses.length} 笔</small></h2></div><select class="year-select" id="lifeYearSelect" aria-label="选择生活账本年份">${yearOptions(expenses.concat(expenses.filter(row => row.profitDate).map(row => ({ date: row.profitDate }))), period.year ?? state.lifeYear, state.lifePeriod === "year")}</select></div>
    <div id="lifeSummary">${lifeSummary(view)}</div>
    <label class="search-box life-search"><i data-lucide="search"></i><input id="lifeSearch" value="${escapeHtml(state.lifeSearch)}" aria-label="搜索生活记账" placeholder="搜名称、买家、单号、日期或流水类型" /></label>
    <div class="segment life-segment" id="lifeSegment">${LIFE_CATEGORIES.map((category) => `<button type="button" data-life-category="${category}" aria-pressed="${state.lifeCategory === category}" class="${state.lifeCategory === category ? "active" : ""}">${category}</button>`).join("")}</div>
    <div id="lifeExpenseResults">${lifeExpenseResults(view)}</div>
  </section>`;
}

function collectionLedgerPeriod() {
  const { year, period, month, filter, source } = state.ledger;
  const active = ledgerPeriod(year, period, month);
  const all = allLifeExpenses().filter(row => row.category === "收藏");
  const expenses = all.filter(item => item.type !== "historical-sale");
  let rows = filter === "history"
    ? all.filter(row => row.type === "historical-sale" || row.defaultedReceipt || row.needsReceiptReview)
    : filter === "profit"
      ? expenses.filter(row => !row.parts && row.profitCents != null && collectionLedger.forPeriod(row.profitDate, active.key)).concat(buyerRowsForPeriod(expenses, active.key, true))
      : expenses.filter(row => !row.parts && (!row.needsReceiptReview || !active.key) && collectionLedger.forPeriod(row.date, active.key)).concat(buyerRowsForPeriod(expenses, active.key));
  if (filter !== "history") {
    if (source === "undated") {
      rows = expenses.flatMap(row => {
        if (!row.parts) return !row.date || row.date.length < 10 ? [row] : [];
        const parts = row.parts.filter(part => !part.date || part.date.length < 10);
        if (!parts.length) return [];
        const totals = collectionLedger.totals([{ ...row, parts }]);
        return [{ ...row, parts, date: "", expenseCents: totals.payment, incomeCents: totals.revenue - totals.buyerRefund,
          periodLabel: true, estimatedProfit: null, profitCents: parts.some(part => part.profit != null) ? totals.profit : null }];
      });
    } else if (source === "overlap" || source === "receipt") {
      rows = state.buyerOrders.flatMap(order => {
        const facts = MiniBuyerBackup.summary(order);
        if (!(source === "overlap" ? facts.needsOverlap : facts.needsReceipt)) return [];
        return [{ id: "buyer:" + order.id, sourceId: order.id, sourceType: "buyer", name: order.name, buyer: order.buyer, tracking: order.tracking, channel: order.channel, parts: [],
          date: facts.receiptDate || order.purchaseDate, note: source === "overlap" ? "疑似重复 · 点此核对" : "净到账待核实 · 点此核对",
          estimatedProfit: facts.estimatedProfit }];
      });
      if (source === "overlap") rows.push(...expenses.filter(row => row.type === "manual-review"));
    } else if (source) rows = rows.filter(row => row.sourceType === source);
    if (filter === "paid") rows = rows.filter(row => ["payment","merchant-refund","manual"].includes(row.type) || row.expenseCents > 0);
  }
  rows.sort((a,b) => filter === "profit" ? String(b.parts ? b.date : b.profitDate).localeCompare(String(a.parts ? a.date : a.profitDate)) || byLedgerDate(a,b) : byLedgerDate(a,b));
  return { active, expenses, rows, totals: collectionLedger.totals(expenses, active.key) };
}

function duplicateReviewMarkup() {
  const { receipts, payments } = MiniBuyerBackup.duplicateReview(state.buyerOrders, allLifeExpenses());
  const originals = new Map(state.records.map(item => [String(item.id), item]));
  if (!receipts.length && !payments.length) return "";
  const open = (type, id, label) => `<button type="button" class="text-action" data-review-kind="${type}" data-review-id="${escapeHtml(id)}">${label} ›</button>`;
  return `<details class="inv-panel" id="duplicateReview"><summary>跨账本核对 · ${receipts.length + payments.length} 组疑似重复</summary>
    <p class="inv-footnote">全部期间 · 仅提示，不会自动修改账目。差额按每组分别估算。</p>
    ${receipts.map(({ row, order, facts }) => `<article class="ledger-timeline-row"><strong>${escapeHtml(row.name)} · 同一藏品</strong>
      <p>买手 ${ledgerDate(facts.receiptDate)} 收 ${ledgerMoney(facts.receipt)}<br>收藏 ${ledgerDate(row.date)} 收 ${ledgerMoney(row.cents)}</p>
      <small>若撤回收藏误记，到账减少 ${ledgerMoney(row.cents)}。请在交易时间线逐笔核实。</small>
      <div>${open("buyer", order.id, "查看原订单")} ${open("collection", row.recordId, "核对收藏到账")}</div></article>`).join("")}
    ${payments.map(({ expense, payment }) => `<article class="ledger-timeline-row"><strong>${escapeHtml(expense.name)} · ${ledgerDate(payment.date)}</strong>
      <small>${escapeHtml(paymentIdentity(payment, originals.get(String(payment.recordId))).description)}</small>\n      <p>手工支出与${escapeHtml(payment.label)}各 ${ledgerMoney(-payment.cents)}。关联后支出减少 ${ledgerMoney(-payment.cents)}。</p>
      <div>${open("collection", payment.recordId, "查看原付款")} ${open("life", expense.id, "核对手工记录")}</div></article>`).join("")}
  </details>`;
}

function collectionLedgerView() {
  const { active, expenses, rows, totals } = collectionLedgerPeriod();
  const { year, period, month, filter, search, source } = state.ledger;
  const special = ["overlap", "receipt", "undated"].includes(source);
  const sources = [["", "全部来源"], ["collection", "藏品自动记账"], ["life", "手工收藏支出"], ["buyer", "买手订单"],
    ["undated", "日期待补"], ["overlap", "疑似重复或关联失效"], ["receipt", "买手实收待核实"]];
  const amounts = [["实际付款", totals.payment], ["商家退款", totals.merchantRefund], ["售出到账", totals.revenue], ["买家退款", totals.buyerRefund]];
  return `<section class="page collection-ledger-page" id="collectionLedger">
    <div class="ledger-controls">
      <div class="ledger-toggle" role="group" aria-label="账单期间"><button type="button" data-ledger-period="year" aria-pressed="${period === "year"}">全年</button><button type="button" data-ledger-period="month" aria-pressed="${period === "month"}">按月</button></div>
      <select class="year-select" id="ledgerYearSelect" aria-label="选择收藏账单年份">${yearOptions(expenses.concat(expenses.filter(row => row.profitDate).map(row => ({ date: row.profitDate }))), active.year ?? year, period === "year")}</select>
      ${period === "month" ? `<select class="year-select" id="ledgerMonthSelect" aria-label="选择收藏账单月份">${ledgerMonthOptions(month)}</select>` : ""}
    </div>
    <section class="ledger-statement">
      <div class="ledger-statement-head"><h2>${active.label}收藏净投入</h2><strong>${fittedMoney(ledgerMoney(totals.net))}</strong></div>
      <dl class="ledger-statement-summary"><div><dt>实付净额</dt><dd>${fittedMoney(ledgerMoney(totals.paidNet))}</dd></div><div><dt>售出盈亏</dt><dd class="${profitClass(totals.profit)}">${fittedMoney(signedMoney(totals.profit / 100))}</dd></div></dl>
      <dl class="ledger-amounts">${amounts.map(([label, value]) => `<div><dt>${label}</dt><dd>${ledgerMoney(value)}</dd></div>`).join("")}
        <div class="ledger-cash-total"><dt>收藏现金净流出</dt><dd>${ledgerMoney(totals.cashOut)}</dd></div></dl>
    </section>
    ${duplicateReviewMarkup()}
    <div class="ledger-record-tools">
      <div class="ledger-toggle" role="group" aria-label="账单明细类型">${[["all", "全部流水"], ["paid", "实付净额"], ["profit", "售出盈亏"], ["history", "历史核对"]].map(([key, text]) =>
        `<button type="button" data-ledger-filter="${key}" aria-pressed="${filter === key}">${text}</button>`).join("")}</div>
      ${filter !== "history" ? `<select id="ledgerSource" class="year-select" aria-label="按来源或核对状态筛选">${sources.map(([key, label]) =>
        `<option value="${key}" ${key === source ? "selected" : ""}>${label}</option>`).join("")}</select>
        ${special ? '<small>待核对明细跨全部年份。上方金额仍按所选账期汇总。</small>' : ""}` : ""}
      <label class="search-box"><i data-lucide="search"></i><input id="ledgerSearch" type="search" aria-label="搜索收藏账单" value="${escapeHtml(search)}" placeholder="搜藏品、买家、单号或流水类型" /></label>
    </div>
    ${filter === "history" ? historicalSummary(rows) : ""}
    ${filter === "history" && rows.length ? '<button type="button" class="inv-outline-button" id="ledgerHistoryBatch" disabled>核对所选</button>' : ""}
    <button type="button" class="inv-outline-button" data-go="buyer-orders">查看全部买手订单${state.buyerOrders?.length ? `（${state.buyerOrders.length}）` : ""}</button>
    <div id="ledgerRows">${collectionLedgerRows(rows)}</div>
  </section>`;
}

function ledgerMatchSummary(rows) {
  const { year, period, month, filter, source, search } = state.ledger;
  if (!search.trim() && !source && filter === "all") return "";
  const items = [`匹配 ${rows.length} 笔`];
  if (filter === "history" || ["overlap", "receipt", "undated"].includes(source)) {
    items.push("跨账期核对清单");
  } else {
    const { key } = ledgerPeriod(year, period, month);
    const totals = collectionLedger.totals(rows, key);
    if (filter === "paid" || totals.payment || totals.merchantRefund) items.push("实付净额 " + ledgerMoney(totals.paidNet));
    if (filter !== "paid") {
      if (totals.revenue) items.push("到账 " + ledgerMoney(totals.revenue));
      if (totals.buyerRefund) items.push("买家退款 " + ledgerMoney(totals.buyerRefund));
      const hasProfit = rows.some(row => row.parts ? row.parts.some(part => part.profit != null)
        : row.profitCents != null && collectionLedger.forPeriod(row.profitDate, key));
      if (hasProfit) items.push("盈亏 " + signedMoney(totals.profit / 100));
    }
    if (search.trim() && rows.some(row => buyerCashParts(row).length > 1)) items.push("买手按整单汇总本期收支");
  }
  return `<div class="ledger-match-summary" role="status">${items.map(text => `<span>${text}</span>`).join("")}</div>`;
}

function collectionLedgerRows(rows) {
  const { filter, search } = state.ledger;
  const needle = search.trim().toLowerCase();
  const matched = rows.filter(row => MiniProgramData.matchesLedgerRow(row, needle, { includeProfitDate: filter === "profit" }));
  if (!matched.length) {
    if (!needle && !state.ledger.source) return '<div class="empty-state"><p>这个期间没有相关流水</p></div>';
    return `<div class="empty-state life-empty"><div><p>未找到匹配的流水</p>
      ${needle ? '<button type="button" data-clear-ledger-search>清除搜索</button>' : ""}
      ${state.ledger.source ? '<button type="button" data-clear-ledger-source>查看全部来源</button>' : ""}
    </div></div>`;
  }
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const target = filter === "profit" && needle.startsWith("#") &&
    params.get("month") === ledgerPeriod(state.ledger.year, state.ledger.period, state.ledger.month).key
    ? params.get("focus") : "";
  const card = row => {
    if (row.parts) return buyerLedgerCard(row, row.id === target);
    if (filter === "profit") return profitCard(row);
    if (filter !== "history") return expenseCard(row);
    return `<div class="ledger-history-row"><label><input type="checkbox" data-ledger-review="${escapeHtml(row.id)}" aria-label="选择 ${escapeHtml(row.name)}" /></label>${expenseCard(row)}</div>`;
  };
  const limit = filter === "history" ? matched.length : state.ledger.limit || 40;
  const page = matched.slice(0,limit);
  const undated = filter === "all" ? page.filter(row => !row.date) : [];
  const visible = undated.length ? page.filter(row => row.date) : page;
  const summary = filter === "paid" ? [["collection", "藏品"], ["buyer", "买手"], ["life", "手工"]].map(([key, label]) =>
    label + " " + ledgerMoney(collectionLedger.totals(matched.filter(row => row.sourceType === key).map(row =>
      row.parts ? { ...row, parts: undefined } : row)).paidNet)).join(" · ") : "";
  return `${ledgerMatchSummary(matched)}${summary ? `<p class="finance-note">当前结果 · ${summary}</p>` : ""}<div class="expense-list">${visible.map(card).join("")}${undated.length ? `<h3 class="ledger-undated">日期待补</h3>${undated.map(card).join("")}` : ""}${moreRows("ledger", matched.length, limit)}</div>`;
}

function receiptDateField(date = "", name = "date") {
  return `<label>实际到账日期<input name="${name}" inputmode="numeric" value="${escapeHtml(date)}" placeholder="YYYY-MM-DD，可只填年月或年份" /></label>`;
}

function ledgerReceiptFields(sale, suffix = "") {
  const amount = sale.actualAmountCents == null ? (sale.type === "historical-sale" ? sale.dealAmountCents / 100 : "") : sale.actualAmountCents / 100;
  const deal = sale.dealAmountCents == null ? "" : `原成交 ${ledgerMoney(sale.dealAmountCents)}`;
  return `<label>实际到手金额<input name="amount${suffix}" type="number" min="0" step="0.01" ${suffix && sale.type === "historical-sale" ? "" : "required"} value="${amount}" placeholder="${escapeHtml(deal)}" /></label>
    ${receiptDateField(sale.actualDate || "", `date${suffix}`)}`;
}

async function saveLedgerRecords(records, message) {
  const old = new Map(state.records.map(record => [String(record.id), record]));
  const next = records.map(record => {
    const previous = old.get(String(record.id));
    if (record === previous) return record;
    const updatedAt = new Date(Math.max(Date.now(), (Date.parse(previous?.updatedAt) || 0) + 1)).toISOString();
    return MiniProgramData.trackCollectionEdit({ ...record, updatedAt }, previous);
  });
  await persistBusiness({ ...businessSnapshot(), records: next }, message);
  showToast(message);
  const scroll = content.scrollTop;
  render();
  content.scrollTop = scroll;
}

function bindCollectionLedgerEvents() {
  content.querySelectorAll("[data-review-kind]").forEach(button => button.addEventListener("click", () => {
    const { reviewId: id, reviewKind: kind } = button.dataset;
    if (kind === "life") navigate("life-add", { editingId: id });
    else if (kind === "buyer") navigate("buyer-order-detail", { id });
    else navigate("record-detail", { id, kind: "collection" });
  }));
  // A shorter result must not push the control being used down the screen.
  const holdScroll = top => {
    const page = content.querySelector("#collectionLedger");
    page.style.minHeight = "";
    if (top > content.scrollHeight - content.clientHeight) {
      page.style.minHeight = Math.ceil(content.clientHeight + top) + "px";
    }
    content.scrollTo({ top, behavior: "instant" });
  };
  const change = (key, value, selector) => {
    if (state.ledger[key] === value) return;
    if (key === "filter" && (value === "history" || ["overlap", "receipt", "undated"].includes(state.ledger.source))) state.ledger.source = "";
    state.ledger[key] = value;
    state.ledger.limit = 40;
    if (key === "period" && value === "month" && state.ledger.year === "all") state.ledger.year = businessYear();
    const top = content.scrollTop;
    render({ keepScroll: true });
    holdScroll(top);
    content.querySelector(selector)?.focus({ preventScroll: true });
    rememberRouteState();
  };
  for (const button of content.querySelectorAll("[data-ledger-period], [data-ledger-filter]")) {
    const { ledgerPeriod, ledgerFilter } = button.dataset;
    button.addEventListener("click", () => ledgerPeriod ? change("period", ledgerPeriod, `[data-ledger-period="${ledgerPeriod}"]`)
      : change("filter", ledgerFilter, `[data-ledger-filter="${ledgerFilter}"]`));
  }
  content.querySelector("#ledgerSource")?.addEventListener("change", event => {
    if (["overlap", "receipt", "undated"].includes(event.target.value)) state.ledger.filter = "all";
    change("source", event.target.value, "#ledgerSource");
  });
  content.querySelector("#ledgerYearSelect").addEventListener("change", event => change("year", selectedYearValue(event.target.value), "#ledgerYearSelect"));
  content.querySelector("#ledgerMonthSelect")?.addEventListener("change", event => change("month", Number(event.target.value), "#ledgerMonthSelect"));
  const results = content.querySelector("#ledgerRows");
  const batch = content.querySelector("#ledgerHistoryBatch");
  const { rows } = collectionLedgerPeriod();
  // Retain checks during a search. Only visible, checked rows can enter the review dialog.
  const checks = new Set();
  const selected = () => [...results.querySelectorAll("[data-ledger-review]:checked")].map(input => input.dataset.ledgerReview);
  const updateBatch = () => {
    if (!batch) return;
    const count = selected().length;
    batch.disabled = !count;
    batch.textContent = checks.size ? `核对所选（当前 ${count} 笔）` : "核对所选";
  };
  results.addEventListener("change", event => {
    const id = event.target.dataset.ledgerReview;
    if (!id) return;
    if (event.target.checked) checks.add(id);
    else checks.delete(id);
    updateBatch();
  });
  const search = content.querySelector("#ledgerSearch");
  const updateSearch = event => {
    if (event.isComposing) return;
    const top = content.scrollTop;
    state.ledger.search = search.value;
    state.ledger.limit = 40;
    results.innerHTML = collectionLedgerRows(rows);
    if (batch) {
      for (const input of results.querySelectorAll("[data-ledger-review]")) {
        input.checked = checks.has(input.dataset.ledgerReview);
      }
      updateBatch();
    }
    bindExpenseCards(results);
    window.lucide?.createIcons?.({ root: results });
    holdScroll(top);
    rememberRouteState();
  };
  search.addEventListener("input", updateSearch);
  search.addEventListener("compositionend", updateSearch);
  results.addEventListener("click", event => {
    if (event.target.closest("[data-clear-ledger-search]")) {
      search.value = "";
      updateSearch(event);
      if (!event.detail) search.focus({ preventScroll: true });
    } else if (event.target.closest("[data-clear-ledger-source]")) {
      change("source", "", "#ledgerSource");
    }
  });
  bindExpenseCards(results);
  batch?.addEventListener("click", () => {
    const ids = new Set(selected());
    const matchingRows = rows.filter(row => ids.has(row.id));
    if (!matchingRows.length) return;
    const dialog = MiniInvestmentUI.showDialog("核对历史售出", matchingRows.map((row, index) => `<fieldset class="ledger-review-fields"><legend>${escapeHtml(row.name)} · ${escapeHtml(ledgerProfit(row.profitCents))}</legend>${row.type === "historical-sale" ? "<p>预填成交价供对照，请按实收填写。金额留空则跳过，实收为零请填 0。</p>" : ""}${ledgerReceiptFields(row, `-${index}`)}<small data-receipt-preview aria-live="polite"></small></fieldset>`).join(""), async data => {
      const updates = new Map(state.records.map(record => [String(record.id), record]));
      let reviewed = 0, undated = 0;
      matchingRows.forEach((row, index) => {
        if (row.type === "historical-sale" && !String(data.get(`amount-${index}`) || "").trim()) return;
        reviewed++;
        if (!String(data.get(`date-${index}`) || "").trim()) undated++;
        const key = String(row.sourceId);
        updates.set(key, collectionLedger.setReceipt(updates.get(key), row.saleId, { amount: data.get(`amount-${index}`), date: data.get(`date-${index}`) }, { receiptId: row.receiptId }));
      });
      if (!reviewed) throw Error("没有填写实收金额，历史售出会继续保留。");
      await saveLedgerRecords([...updates.values()], undated ? `已保存，${undated} 笔到账日期待补` : `已核对 ${reviewed} 笔历史售出`);
    });
    dialog.querySelectorAll(".ledger-review-fields").forEach((fields, index) => {
      const row = matchingRows[index];
      const preview = fields.querySelector("[data-receipt-preview]");
      const update = () => {
        try {
          const raw = fields.querySelector('input[type="number"]').value;
          if (!raw && row.type === "historical-sale") { preview.textContent = "跳过此笔，保留成交参考。"; return; }
          const amount = MiniInvestment.moneyInput(raw, "实收金额", true);
          const date = collectionLedger.postedDate(fields.querySelector('[name^="date-"]').value, row.dealDate);
          const period = date ? "计入 " + ledgerDate(date) : "日期待补，只计入全部年份";
          const profit = row.type === "historical-sale" && row.costCents != null ? " · " + ledgerProfit(amount - row.costCents) : "";
          preview.textContent = period + " · 实收 " + ledgerMoney(amount) + profit;
        } catch (error) { preview.textContent = error.message; }
      };
      fields.addEventListener("input", update);
      update();
    });
  });
}

function receiptTargetAttribute(lines) {
  if (!lines || !(state.collectionSearch || state.collectionReceiptMonth || state.collectionChannel)) return "";
  const ids = lines.filter(line => line.order).map(line => line.order.id);
  return ids.length ? `data-receipt-targets="${escapeHtml(JSON.stringify(ids))}" ` : "";
}

function linkedOrderLink(order, receipt, record, { compact = false, target = false } = {}) {
  const name = order.buyer || order.name || "买手订单";
  const facts = MiniBuyerBackup.summary(order);
  const status = order.archived ? "已归档" : facts.status;
  const amount = receipt ? receivableTotals([receipt]).label : "";
  const original = order.collectionUnits ?? quantity(record);
  const alias = order.buyer && order.name && order.name !== record.name ? order.name : "";
  const returned = order.returnedUnits || 0;
  const count = returned === original ? `已全退 · 收回 ${returned} 件`
    : returned ? `已售 ${original - returned} 件 · 收回 ${returned} 件` : `${order.sold ? "已售 " : ""}${original} 件`;
  const cost = order.cost == null ? "待核对" : ledgerMoney(order.cost - facts.restoredCost);
  const info = [order.dealDate || "待成交", count, !compact && returned < original && `${returned ? "已售" : ""}成本 ${cost}`];
  const profit = !receipt && facts.posted ? `<strong class="${profitClass(facts.profit)}">${fittedMoney(signedMoney(facts.profit / 100))}</strong>` : "";
  const channel = receipt && MiniBuyerBackup.channels[order.channel];
  const paid = receipt?.received > 0 ? `微信已收 ${ledgerMoney(receipt.received)}` : "";
  const payment = [channel, paid].filter(Boolean).join(" · ");
  return `<a class="linked-order${receipt ? " is-pending" : ""}${target ? " receipt-target" : ""}" data-buyer-handoff href="${escapeHtml(buyerUrl("edit", order.id))}">
    <span class="linked-order-info">${target ? '<span class="receipt-match">本次查找</span>' : ""}<strong>${escapeHtml(name)}</strong>
      ${alias ? `<small>${escapeHtml(alias)}</small>` : ""}${payment ? `<span class="receipt-payment">${escapeHtml(payment)}</span>` : ""}<small>${escapeHtml(info.filter(Boolean).join(" · "))}</small><small>${escapeHtml(orderNumber(order.id))}</small></span>
    <span class="linked-order-action">${receipt ? `<strong>${fittedMoney(amount)}</strong>核对到账 ›` : profit + escapeHtml(status) + " ›"}</span>
  </a>`;
}

function collectionTimeline(record) {
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const target = params.get("focus");
  const rows = collectionLedger.recordRows(record).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.id.localeCompare(b.id));
  const focus = target && (rows.find(row => row.id === target)
    || rows.find(row => row.type === "payment" && (row.legacyRoot === target || row.aliases?.includes(target))))?.id;
  const orders = linkedBuyers(record);
  const savedTarget = history.state?.receiptTarget;
  const targets = new Set(Array.isArray(savedTarget) ? savedTarget : [savedTarget]);
  const linkedOrder = buyerSale(record) || orders[0];
  const associations = collectionLedger.paymentAssociations(rows);
  const vouchers = state.lifeRecords.filter(expense => expense.category === "收藏" && associations.has(expense.collectionPaymentRef));
  const sales = collectionLedger.salesOf(record, { includePending: true }).filter(sale => !collectionLedger.saleClosed(sale) || sale.actualAmountCents != null);
  const byId = new Map(sales.map(sale => [sale.id, sale]));
  const stockReturn = collectionLedger.stockReturnCandidate(record);
  const receiptAction = (action, label, saleId, receiptId = "") => linkedOrder?.sold && (action === "add-receipt" || action === "receipt" && byId.get(saleId)?.actualAmountCents == null) ? "" : `<button type="button" class="inv-outline-button" data-ledger-action="${action}" data-ledger-sale="${escapeHtml(saleId)}" data-ledger-receipt="${escapeHtml(receiptId)}">${label}</button>`;
  const returnButton = stockReturn ? receiptAction("stock-return", "确认已收回藏品", stockReturn.sale.id) : "";
  const canCorrectReturn = row => {
    const sale = byId.get(row.saleId);
    return sale?.closed && sale.returned && (sale.stockReturnDate ? row.type === "stock-return"
      : row.returnsStock);
  };
  return `<section class="inv-panel ledger-timeline" id="collectionTimeline"><h3>交易时间线</h3>
    ${orders.length ? orders.map(order => ({ order, receipt: MiniBuyerBackup.pendingReceipt(order) }))
      .sort((a, b) => Number(Boolean(b.receipt)) - Number(Boolean(a.receipt)))
      .map(({ order, receipt }) => {
        const matched = targets.has(order.id);
        if (receipt || orders.length > 1 || order.returnedUnits || matched) return linkedOrderLink(order, receipt, record, { target: matched });
        const label = (order.sold ? "" : "买手已留单" + (order.archived ? "（已归档）" : "") + " · ") + "打开关联买手订单";
        return `<a class="finance-link" data-buyer-handoff href="${escapeHtml(buyerUrl("edit", order.id))}">${escapeHtml(label)} ›</a>`;
      }).join("")
      : !record.archived && record.status === "已入库" && (rows.some(row => row.type === "payment") || record.paid === 0) ? `<a class="finance-link" data-buyer-handoff href="${escapeHtml(buyerUrl("item", record.id))}">交给买手处理 ›</a>` : ""}
    ${record.archived ? '<button type="button" class="inv-outline-button" data-ledger-action="unarchive">恢复到收藏列表</button>' : ""}
    ${rows.length ? rows.map(row => `<article class="ledger-timeline-row${row.id === focus ? " ledger-focused" : ""}" ${row.id === focus ? 'tabindex="-1"' : ""}>
      <div><strong>${escapeHtml(row.label)}</strong> <time>${escapeHtml(ledgerDate(row.date))}</time><b>${ledgerCash(row)}</b></div>
      ${row.note ? `<small>${escapeHtml(row.note)}</small>` : ""}
      ${["sale", "historical-sale"].includes(row.type) ? `<small>${row.costCents == null ? "" : `成本 ${ledgerMoney(row.costCents)} · `}${escapeHtml(ledgerProfit(row.profitCents))}${row.dealDate ? ` · 成交 ${escapeHtml(ledgerDate(row.dealDate))}` : ""}${row.profitCents != null && row.profitDate && row.profitDate !== row.date ? ` · 盈亏归 ${escapeHtml(ledgerDate(row.profitDate))}` : ""}</small>` : ""}
      ${row.type === "sale" && byId.get(row.saleId)?.receipts ? `<div class="ledger-timeline-actions">${receiptAction("receipt", "更正到账", row.saleId, row.receiptId)}${collectionLedger.canClearReceipt(byId.get(row.saleId)) ? receiptAction("clear", "撤回误记到账", row.saleId, row.receiptId) : ""}</div>` : ""}
      ${row.type === "buyer-refund" ? `<div class="ledger-timeline-actions"><button type="button" class="inv-outline-button" data-ledger-action="edit-refund" data-ledger-sale="${escapeHtml(row.saleId)}" data-ledger-refund="${escapeHtml(row.refundId)}">更正买家退款</button><button type="button" class="inv-outline-button" data-ledger-action="void-refund" data-ledger-sale="${escapeHtml(row.saleId)}" data-ledger-refund="${escapeHtml(row.refundId)}">撤回误记退款</button></div>` : ""}
      ${stockReturn?.refundId && stockReturn.sale.id === row.saleId && stockReturn.refundId === row.refundId ? `<div class="ledger-timeline-actions">${returnButton}</div>` : ""}
      ${canCorrectReturn(row) ? `<div class="ledger-timeline-actions">${receiptAction("correct-stock-return", "更正收回日期", row.saleId)}</div>` : ""}
    </article>`).join("") : '<p class="inv-footnote">尚无金额流水</p>'}
    ${vouchers.length ? `<section class="ledger-vouchers"><h4>关联手工凭证</h4>${vouchers.map(expense => {
      const payment = associations.get(expense.collectionPaymentRef);
      const matching = payment.cents === -MiniProgramData.currencyCents(expense.amount);
      return `<details class="ledger-voucher"><summary>${escapeHtml(expense.name)} · ${ledgerMoney(MiniProgramData.currencyCents(expense.amount))}</summary>
        <p>${escapeHtml(ledgerDate(expense.date))} · ${matching ? "已与收藏付款合并计账" : "关联金额待核对"}</p>
        ${expense.note ? `<p>${escapeHtml(expense.note)}</p>` : ""}
        ${expense.imageUrl ? `<img src="${escapeHtml(normalizeAssetUrl(expense.imageUrl))}" alt="手工凭证图片" loading="lazy" />` : ""}
        <div class="ledger-timeline-actions"><button type="button" class="inv-outline-button" data-ledger-action="edit-voucher" data-voucher-id="${escapeHtml(expense.id)}">编辑凭证</button>
        <button type="button" class="inv-outline-button" data-ledger-action="unlink-voucher" data-voucher-id="${escapeHtml(expense.id)}">解除关联</button></div></details>`;
    }).join("")}</section>` : ""}
    ${MiniInvestment.legacyExpense(record).cents > 0 ? '<div class="ledger-timeline-actions"><button type="button" class="inv-outline-button" data-ledger-action="legacy-payment">核对历史付款</button></div>' : ""}
    ${sales.map(sale => `<div class="ledger-timeline-actions">${!sale.receipts || sale.actualAmountCents == null ? receiptAction("receipt", sale.actualAmountCents != null ? "更正到账" : sale.source === "legacy_deal" && !sale.receiptCleared ? "核对历史售出" : "登记实际到账", sale.id) : ""}
      ${sale.actualAmountCents != null && !collectionLedger.saleClosed(sale) ? receiptAction("add-receipt", "登记下一笔到账", sale.id) : ""}
      ${sale.actualAmountCents != null && !collectionLedger.saleClosed(sale) ? `<button type="button" class="inv-outline-button" data-ledger-action="refund" data-ledger-sale="${escapeHtml(sale.id)}">登记买家退款</button>` : ""}
      ${stockReturn?.sale.id === sale.id && !stockReturn.refundId ? returnButton : ""}
      ${sale.actualAmountCents != null && !sale.receipts && collectionLedger.canClearReceipt(sale) ? receiptAction("clear", "撤回误记到账", sale.id) : ""}</div>`).join("")}
  </section>`;
}

function reviewLegacyPayment(record, save) {
  const fieldset = (part = {}, i = 0) => `<fieldset class="ledger-review-fields" data-ledger-part><legend>付款 ${i + 1}</legend>
    <label>类型<select name="type"><option value="purchase" ${part.type === "purchase" ? "selected" : ""}>收藏购买</option><option value="deposit" ${part.type === "deposit" ? "selected" : ""}>预定定金</option><option value="balance" ${part.type === "balance" ? "selected" : ""}>补尾款</option></select></label>
    <label>实付金额<input name="amount" type="number" min="0.01" step="0.01" value="${part.amountCents ? part.amountCents / 100 : ""}" /></label><label>实际付款日期<input name="date" value="${escapeHtml(part.date || "")}" placeholder="YYYY-MM-DD，可只填年月或年份" /></label></fieldset>`;
  const parts = record.legacyPayment?.parts?.length ? record.legacyPayment.parts : [{}];
  const dialog = MiniInvestmentUI.showDialog("核对历史付款", `<p>旧实付 ${ledgerMoney(MiniInvestment.legacyExpense(record).cents)}。输入已经查到的付款，其余金额仍保留在原历史购入。</p><div id="ledgerPaymentParts">${parts.map(fieldset).join("")}</div><button type="button" class="inv-outline-button" id="ledgerAddPart">再加一笔</button>`, async data => {
    const types = data.getAll("type"), amounts = data.getAll("amount"), dates = data.getAll("date");
    await save(types.map((type, i) => ({ type, amount: amounts[i], date: dates[i] })));
  });
  const fields = dialog.querySelector("#ledgerPaymentParts");
  dialog.querySelector("#ledgerAddPart").addEventListener("click", () => fields.insertAdjacentHTML("beforeend", fieldset({}, fields.childElementCount)));
}

function bindCollectionTimeline() {
  if (state.route !== "record-detail") return;
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const timeline = content.querySelector("#collectionTimeline");
  content.querySelector("[data-view-batch]")?.addEventListener("click", () => timeline?.scrollIntoView({ block: "start" }));
  if (!timeline) return;
  const receiptTarget = timeline.querySelector(".receipt-target");
  if (receiptTarget) {
    receiptTarget.scrollIntoView({ block: "center", behavior: "instant" });
  } else if (params.has("focus")) {
    const target = timeline.querySelector(".ledger-focused") || timeline;
    const top = content.scrollTop + target.getBoundingClientRect().top - content.getBoundingClientRect().top;
    content.scrollTo({ top: top - Math.max(12, (content.clientHeight - target.offsetHeight) / 2), behavior: "instant" });
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  const find = () => state.records.find(record => String(record.id) === params.get("id"));
  timeline.addEventListener("click", event => {
    const button = event.target.closest("[data-ledger-action]");
    if (!button) return;
    const record = find();
    const action = button.dataset.ledgerAction;
    if (["edit-voucher", "unlink-voucher"].includes(action)) {
      const voucher = () => {
        const current = find();
        if (!current) return null;
        const links = collectionLedger.paymentAssociations(collectionLedger.paymentRows(current));
        return state.lifeRecords.find(row => String(row.id) === button.dataset.voucherId && links.has(row.collectionPaymentRef));
      };
      const expense = voucher();
      if (!expense) return;
      if (action === "edit-voucher") {
        navigate("life-add", { editingId: expense.id });
        return;
      }
      MiniInvestmentUI.showDialog("解除关联", `<p>「${escapeHtml(expense.name)}」会作为独立支出计入生活记账，收藏付款继续保留。</p>`, async () => {
        const current = voucher();
        if (!current) throw Error("这份凭证的关联已变化，请重新打开");
        state.lifeRecords = state.lifeRecords.map(row => row === current ? { ...row, collectionPaymentRef: "" } : row);
        if (!await saveLifeRecords("解除手工凭证关联")) return false;
        const scroll = content.scrollTop;
        render();
        content.scrollTop = scroll;
        showToast("已解除关联，凭证计为独立支出");
      });
      return;
    }
    const save = (next, message) => saveLedgerRecords(state.records.map(item => item === find() ? next : item), message);
    if (action === "unarchive") {
      save({ ...record, archived: false }, "已恢复到收藏列表").catch(error => showToast(error.message));
      return;
    }
    if (action === "legacy-payment") {
      reviewLegacyPayment(record, parts => save(collectionLedger.setLegacyPayments(find(), parts), "历史付款已核对"));
      return;
    }
    const sale = collectionLedger.salesOf(record, { includePending: true }).find(sale => sale.id === button.dataset.ledgerSale);
    if (!sale) return;
    if (["edit-refund", "void-refund"].includes(action)) {
      const refund = collectionLedger.activeRefunds(sale).find(refund => refund.id === button.dataset.ledgerRefund);
      if (!refund) return;
      const voided = action === "void-refund";
      const fields = voided ? `<p>撤回 ${escapeHtml(ledgerDate(refund.date))} 的 ${ledgerMoney(refund.amountCents)} 误记退款。</p>`
        : `<label>实际退款扣款<input name="amount" type="number" min="0.01" step="0.01" required value="${refund.amountCents / 100}" /></label>
           <label>实际扣款日期<input name="date" type="date" required value="${escapeHtml(refund.date)}" max="${todayValue()}" /></label>
           <label>退款凭证编号<input name="reference" maxlength="80" value="${escapeHtml(refund.reference || "")}" /></label>`;
      const reopening = sale.closed ? '<label class="ledger-check"><input name="reopen" type="checkbox" />若整单退款失效，确认恢复出售并撤销本次误记的收回</label>' : "";
      MiniInvestmentUI.showDialog(voided ? "撤回误记退款" : "更正买家退款", fields + reopening, async data => {
        await save(collectionLedger.correctBuyerRefund(find(), sale.id, refund.id,
          { amount: data.get("amount"), date: data.get("date"), reference: data.get("reference"), voided, reopen: data.has("reopen") }), voided ? "误记退款已撤回" : "买家退款已更正");
      });
      return;
    }
    if (action === "stock-return" || action === "correct-stock-return") {
      const correcting = action === "correct-stock-return";
      const date = correcting ? collectionLedger.returnDate(sale) : todayValue();
      MiniInvestmentUI.showDialog(correcting ? "更正收回日期" : "确认已收回藏品", `<label>实际收回日期<input name="date" type="date" required value="${escapeHtml(date || "")}" max="${todayValue()}" /></label>`, async data => {
        const update = correcting ? collectionLedger.correctStockReturnDate : collectionLedger.confirmStockReturn;
        await save(update(find(), sale.id, data.get("date")), correcting ? "收回日期已更正" : "藏品已恢复入库");
      });
      return;
    }
    const receiptId = button.dataset.ledgerReceipt || undefined;
    if (["receipt", "add-receipt"].includes(action)) {
      const add = action === "add-receipt";
      const entry = receiptId && collectionLedger.activeReceipts(sale).find(receipt => receipt.id === receiptId);
      if (receiptId && !entry) return;
      const values = add ? {} : entry ? { actualAmountCents: entry.amountCents, actualDate: entry.date } : sale;
      const id = add ? crypto.randomUUID() : receiptId;
      const installment = sale.source !== "preorder" && !add && sale.actualAmountCents == null
        ? '<label class="ledger-check"><input name="partial" type="checkbox" />分次收款，保留预计待收金额</label>' : "";
      const final = sale.source !== "preorder" && (add || sale.receiptPlanOpen)
        ? '<label class="ledger-check"><input name="final" type="checkbox" />这笔出售已完成结算</label>' : "";
      MiniInvestmentUI.showDialog(button.textContent.trim(), ledgerReceiptFields(values) + installment + final, async data => {
        await save(collectionLedger.setReceipt(find(), sale.id, { amount: data.get("amount"), date: data.get("date"), partial: data.has("partial"), final: data.has("final") },
          { add, receiptId: id }), "售出到账资料已保存");
      });
      return;
    }
    else if (action === "refund") MiniInvestmentUI.showDialog("登记买家退款", `<label>实际退款扣款<input name="amount" type="number" min="0.01" step="0.01" required /></label>
      <label>实际扣款日期<input name="date" type="date" required value="${todayValue()}" max="${todayValue()}" /></label>
      <label>原订单总额 <small>与到手金额不同可填写</small><input name="orderAmount" type="number" min="0" step="0.01" value="${sale.orderAmountCents == null ? "" : sale.orderAmountCents / 100}" /></label>
      <label>退款凭证编号 <small>选填，用于合并备份时核对</small><input name="reference" maxlength="80" /></label>
      <label class="ledger-check"><input name="closeSale" type="checkbox" />已全额退款，结束这笔出售</label>
      ${sale.source !== "preorder" || record.arrivalCompletedDate || record.arrivalCompletedAt ? '<label class="ledger-check"><input name="returned" type="checkbox" />藏品已实际收回，可重新出售</label>' : ""}`, async data => {
      await save(collectionLedger.recordBuyerRefund(find(), sale.id, { amount: data.get("amount"), date: data.get("date"),
        orderAmount: data.get("orderAmount"), reference: data.get("reference"), closeSale: data.has("closeSale"), returned: data.has("returned") }), "买家退款已登记");
    });
    else if (action === "clear") {
      const owner = linkedBuyers(record).length === 1 && buyerSale(record);
      const facts = owner && MiniBuyerBackup.summary(owner);
      const duplicate = facts?.posted && sale.source === "ordinary" && collectionLedger.activeReceipts(sale).length === 1
        && !collectionLedger.saleRows(record).some(row => row.saleId === sale.id && owner.matchedRows?.includes(row.id));
      const message = duplicate
        ? `<p>买手订单 ${ledgerDate(facts.receiptDate)} 已收 ${ledgerMoney(facts.receipt)}。确认这笔收藏售出是重复登记的吗？</p>
          <p>确认后会撤回收藏端的出售及到账 ${ledgerMoney(sale.actualAmountCents)}，保留买手结算和撤回记录。若是另一笔交易，请取消。</p>`
        : "<p>这笔收款会从收藏账单中撤回，保留其余交易记录。</p>";
      MiniInvestmentUI.showDialog(duplicate ? "仅保留买手结算" : "撤回误记到账", message, async () => {
        const cleared = collectionLedger.setReceipt(find(), sale.id, {}, { clear: true, receiptId });
        if (!duplicate) return save(cleared, "已撤回误记到账");
        await save({ ...cleared, status: "已入库", sale: null, soldDate: "", soldPrice: null }, "已撤回重复出售及到账，保留买手结算");
      });
    }
  });
}

function brandRow(ledger = allLifeExpenses()) {
  const currentYear = Number(MiniInvestment.today().slice(0, 4));
  const monthly = state.dashboardPeriod === "month";
  const selectedYear = monthly && state.selectedYear === "all" ? currentYear : state.selectedYear;
  const { total: tasks, preorders, items } = WanwuWorkspaceHome.taskSummary(state);
  const { collections } = MiniInvestmentUI.preorderTaskTotal(state.records);
  const ledgerYears = ledger.flatMap(row => (row.parts ? row.parts.map(part => part.date) : [row.date, row.profitDate]).filter(Boolean).map(date => Number(date.slice(0, 4))));
  const years = [...new Set([currentYear, ...state.records.map(yearOf), ...ledgerYears, ...MiniInvestment.calendarEvents(state.records).map((event) => Number(event.date.slice(0, 4))), ...(state.selectedYear === "all" ? [] : [Number(state.selectedYear)])])].filter((year) => Number.isInteger(year) && year > 1900 && year < 10000).sort((a, b) => b - a);
  return `
    <div class="brand-row">
      <img class="brand-logo" src="../assets/brand/wanwu_full_logo_light.png" alt="玩物不丧志" />
      <div class="brand-actions">
        <select class="year-select" id="yearSelect" aria-label="选择年份">
          ${monthly ? "" : `<option value="all" ${selectedYear === "all" ? "selected" : ""}>全部年份</option>`}${years.map((year) => `<option value="${year}" ${year === selectedYear ? "selected" : ""}>${year} 年</option>`).join("")}
        </select>
        <button class="notice-btn" type="button" aria-label="通知" title="${tasks ? tasks === preorders ? `${tasks} 个待办 · 涉及 ${collections} 件藏品` : `${tasks} 个待办 · 共 ${items.length} 类` : "暂无预定待办"}"><i data-lucide="bell"></i>${tasks ? '<span class="notice-dot" aria-hidden="true"></span>' : ""}</button>
      </div>
    </div>`;
}

function dashboardTrendView() {
  const year = state.selectedYear === "all" ? Number(MiniInvestment.today().slice(0, 4)) : Number(state.selectedYear);
  const selectedMonth = Math.max(1, Math.min(12, Number(state.dashboardTrendMonth) || Number(MiniInvestment.today().slice(5, 7))));
  const monthKey = `${year}-${String(selectedMonth).padStart(2, "0")}`;
  const events = MiniInvestment.monthEvents(state.records, monthKey);
  return `<div class="trend-card">
    <p class="finance-note">下方仅统计藏品付款与补款安排，不含独立买手订单和手工账。</p>
      ${MiniInvestmentUI.trendChartMarkup(monthKey, { expanded: state.dashboardTrendExpanded })}
    <section class="trend-month-details" id="dashboardTrendDetails" ${state.dashboardTrendExpanded ? "" : "hidden"}><header><h3>${year} 年 ${String(selectedMonth).padStart(2, "0")} 月明细</h3>${events.length > 3 ? `<button type="button" class="trend-view-all" data-trend-more="${monthKey}">查看全部${events.length}条 ›</button>` : `<span>${events.length} 条</span>`}</header>${events.length ? events.slice(0, 3).map(MiniInvestmentUI.trendEventRow).join("") : `<p class="trend-empty">${year} 年 ${String(selectedMonth).padStart(2, "0")} 月暂无投资记录</p>`}${events.length > 3 ? `<p class="trend-preview-count">已展示 3 / ${events.length} 条</p>` : ""}</section>
  </div>`;
}

function recentCollectionCash(ledger, month, limit) {
  const cash = [];
  function add(row, date, cents, label) {
    if (!cents || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !collectionLedger.forPeriod(date, month)) return;
    cash.push({ id: row.id, sourceType: row.sourceType, sourceId: row.sourceId || row.id,
      name: row.name, date, cents, label });
  }
  for (const row of ledger) {
    if (row.category !== "收藏") continue;
    if (row.parts) {
      // One order can have several cash dates. A profit posting is never a second receipt.
      for (const part of row.parts) {
        const cents = (part.revenue ?? 0) - (part.payment ?? 0) - (part.buyerRefund ?? 0);
        add(row, part.date, cents, "买手" + (part.kind || (cents < 0 ? "退款" : "补收")));
      }
    } else if (["payment", "merchant-refund", "manual", "sale", "buyer-refund"].includes(row.type)) {
      add(row, row.date, row.cents, row.type === "manual" ? "手工支出" : row.label);
    }
  }
  return cash.sort(byLedgerDate).slice(0, limit);
}

function dashboardCashView(ledger, month) {
  const monthly = state.dashboardPeriod === "month";
  const rows = recentCollectionCash(ledger, month, monthly ? 4 : 2);
  const [year, number] = month.split("-").map(Number);
  const title = (year === businessYear() ? "" : year + " 年 ") + number + " 月收藏收支";
  const totals = collectionLedger.totals(ledger, month);
  const summary = [
    ["paid", "实付净额", ledgerMoney(totals.paidNet)],
    ["profit", "售出盈亏", signedMoney(totals.profit / 100), profitClass(totals.profit)],
    ["all", "净投入", ledgerMoney(totals.net)],
  ];
  return `<section class="dashboard-cash" data-month="${month}">
    <header><h2>${title}</h2><button type="button" data-month-ledger="all">查看账单 ›</button></header>
    ${monthly ? "" : `<div class="cash-summary">${summary.map(([filter, label, amount, tone]) =>
      `<button type="button" data-month-ledger="${filter}">${label}<strong class="${tone || ""}">${fittedMoney(amount)}</strong></button>`).join("")}</div>`}
    ${rows.map(row => `<button type="button" class="cash-row" data-expense-id="${escapeHtml(row.id)}"
      data-expense-source="${escapeHtml(row.sourceType)}" data-source-id="${escapeHtml(row.sourceId)}">
      <time datetime="${row.date}">${row.date.slice(5).replace("-", ".")}</time>
      <span>${escapeHtml(row.label)} · ${escapeHtml(row.name || "收藏")}</span>
      <strong class="${row.cents > 0 ? "profit" : ""}">${ledgerCash(row)}</strong>
    </button>`).join("") || '<p>本月暂无收付流水</p>'}
  </section>`;
}

function taskLinks({ items, receipts }, all = false) {
  return items.map(([count, description, action, label]) => {
    const value = `<span>${count} ${description[0]} ›</span>`;
    if (action === "preorder-notes") return all ? `<button type="button" class="finance-link" data-inv-more="preorder">${label}${value}</button>` : "";
    if (action.startsWith("buyer:")) return `<a href="${escapeHtml(buyerUrl("todo", action.slice(6)))}" class="finance-link">${label}${value}</a>`;
    if (action.startsWith("collection-ledger")) return `<button class="finance-link" type="button" data-statement="history">${label}${value}</button>`;
    return `<button type="button" data-receipts class="finance-link"><div>${label}<br><small>已收 ${ledgerMoney(receipts.received)} · 预计还收 ${ledgerMoney(receipts.remaining)}</small></div>${value}</button>`;
  }).join("");
}

function tasksView() {
  const summary = WanwuWorkspaceHome.taskSummary(state);
  return `<section class="page inv-page"><section class="inv-panel"><h2>共 ${summary.items.length} 类 · ${summary.total} 项待办</h2>
    ${taskLinks(summary, true) || '<p>暂无待办</p>'}</section></section>`;
}

function dashboardView() {
  const allRecords = state.records.filter(record => !record.archived);
  if (!state.records.length && !state.buyerOrders.length && !state.lifeRecords.some(row => row.category === "收藏")) {
    return `<section class="page">
      ${brandRow()}
      <div class="onboarding">
        <p class="eyebrow">FIRST COLLECTION</p>
        <span class="onboarding-count">0 / 1</span>
        <h2>建立第一份收藏</h2>
        <div class="onboarding-progress"></div>
        <div class="onboarding-actions">
          <button class="primary" type="button" data-go="add">添加第一件收藏</button>
        </div>
        <div class="ready-row"><b>本机资料库已就绪</b><span>下一步 · 添加收藏</span></div>
      </div>
      ${MiniInvestmentUI.recentPrompt()}
    </section>`;
  }

  const currentYear = businessYear();
  const currentMonth = businessMonth();
  const yearRecords = state.selectedYear === "all"
    ? allRecords
    : allRecords.filter((record) => yearOf(record) === state.selectedYear);
  const monthYear = state.selectedYear === "all" ? currentYear : state.selectedYear;
  const monthKey = `${monthYear}-${String(currentMonth).padStart(2, "0")}`;
  const monthRecords = allRecords.filter(record => MiniInvestment.purchaseDateOf(record).startsWith(monthKey));
  const records = state.dashboardPeriod === "month" ? monthRecords : yearRecords;
  const paymentPeriod = state.dashboardPeriod === "month" ? monthKey : state.selectedYear === "all" ? "" : `${state.selectedYear}`;
  const ledger = allLifeExpenses();
  const finance = collectionLedger.totals(ledger, paymentPeriod);
  const summary = WanwuWorkspaceHome.taskSummary(state);
  const taskCount = summary.total;
  const reminders = taskLinks(summary);
  const count = records.reduce((sum, record) => sum + quantity(record), 0);
  const preorders = records.filter(isOpenPreorder);
  const preorderCount = preorders.reduce((sum, record) => sum + quantity(record), 0);
  const canceledCount = records.filter(record => record.status === "预定中" && record.preorderCancellation).reduce((sum, record) => sum + quantity(record), 0);
  const soldCount = records.reduce((sum, record) => sum + (record.status === "已卖出" ? quantity(record) : soldUnits(record)), 0);
  const paymentPending = state.records.filter(record => preorderStage(record) === "payment");
  const arrivalPending = state.records.filter(record => preorderStage(record) === "arrival");
  const due = MiniInvestment.amountSummary(paymentPending.map(record => MiniInvestment.dueCents(record)));
  const paymentText = due.allUnknown ? "金额待定"
    : `${due.partial ? "已知 " : ""}${fittedMoney(investmentMoney(due.amountCents / 100))} 待支付${due.partial ? ` · 另 ${due.unknownAmounts} 笔待定` : ""}`;
  const recent = [...records].sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, 3);
  const recentImage = recent.map(getRecordImage).find(Boolean);
  const reportTitle = state.dashboardPeriod === "month"
    ? `${monthYear} 年 ${String(currentMonth).padStart(2, "0")} 月收藏净投入`
    : state.selectedYear === "all" ? "全部年份收藏净投入" : `${state.selectedYear} 年收藏净投入`;
  const otherYear = monthYear !== currentYear;
  const monthLabel = otherYear ? currentMonth + " 月" : "本月";
  const countLabel = state.dashboardPeriod === "month" ? monthLabel + "新增"
    : state.selectedYear === "all" ? "全部新增" : otherYear ? monthYear + " 年新增" : "本年新增";
  return `<section class="page">
    ${brandRow(ledger)}
    <div class="annual-card${recentImage ? " has-thumb" : ""}">
      <div class="money-card-heading">
        <p class="eyebrow">ANNUAL ACQUISITION REPORT</p>
        <div class="annual-toggle"><button data-dashboard-period="year" aria-pressed="${state.dashboardPeriod === "year"}" class="${state.dashboardPeriod === "year" ? "active" : ""}" type="button">全年</button><button data-dashboard-period="month" aria-pressed="${state.dashboardPeriod === "month"}" class="${state.dashboardPeriod === "month" ? "active" : ""}" type="button">${monthLabel}</button></div>
      </div>
      <div class="annual-report-title">
        <h3>${reportTitle}</h3>
        <button type="button" data-statement="all" aria-label="查看收藏账单，含买手与独立支出">查看账单 ›</button>
      </div>
      <p class="annual-amount" role="button" tabindex="0" data-statement="all"><small>${finance.net < 0 ? "−¥" : "¥"}</small><strong>${fittedMoney(formatMoney(Math.abs(finance.net) / 100))}</strong></p>
      <div class="annual-footer">
        <div class="annual-details">
          <dl class="annual-finance-meta"><div role="button" tabindex="0" data-statement="paid"><dt>实付净额</dt><dd>${fittedMoney(ledgerMoney(finance.paidNet))}</dd></div><div role="button" tabindex="0" data-statement="profit"><dt>售出盈亏${summary.receipts.count ? " · 截至目前" : ""}</dt><dd class="${profitClass(finance.profit)}">${fittedMoney(signedMoney(finance.profit / 100))}</dd></div></dl>
          <p class="annual-meta">新增 ${count} 件&nbsp; · &nbsp;当前 ${taskCount} 项待办</p>
        </div>
        ${recentImage ? `<div class="annual-thumb"><img src="${escapeHtml(recentImage)}" alt="最近收藏" /><span>最近收藏</span></div>` : ""}
      </div>
    </div>
    <div class="stat-grid">
      <div class="stat-card"><p>${countLabel}</p><strong>${count}</strong> 件<small>${count - preorderCount - soldCount - canceledCount} 已入库 · ${preorderCount} 预定${soldCount ? ` · ${soldCount} 已卖出` : ""}${canceledCount ? ` · ${canceledCount} 已取消` : ""}</small></div>
      <div class="stat-card"><p>当前待补款</p><strong>${paymentPending.reduce((sum, record) => sum + quantity(record), 0)}</strong> 件<small class="stat-payment">${paymentText}</small></div>
      <div class="stat-card"><p>当前待到货</p><strong>${arrivalPending.reduce((sum, record) => sum + quantity(record), 0)}</strong> 件<small>查看到货进度</small></div>
    </div>
    ${MiniInvestmentUI.recentPrompt(reminders)}
    ${dashboardCashView(ledger, monthKey)}
    ${dashboardTrendView()}
    <div class="section-heading"><h2>最近收藏</h2><button class="text-action" type="button" data-go="collection">查看收藏库 ›</button></div>
    <div class="recent-list">${recent.map(recordCard).join("")}</div>
  </section>`;
}

function receivableTotals(lines) {
  const known = lines.filter(line => line.remaining != null);
  const amount = known.reduce((sum, line) => sum + line.remaining, 0);
  const unknown = lines.length - known.length;
  const label = !unknown ? ledgerMoney(amount) : known.length ? ledgerMoney(amount) + " + 待定" : "待核对";
  return { label, unknown };
}

function receivablesCard(lines, { label, unknown }) {
  const unconfirmed = lines.filter(line => line.awaitingBuyer).length;
  const detail = [unconfirmed && `含 ${unconfirmed} 笔待买家确认`, unknown && `${unknown} 笔金额待核对`].filter(Boolean).join(" · ");
  const received = lines.reduce((sum, line) => sum + line.received, 0);
  const fee = lines.reduce((sum, line) => sum + line.fee, 0);
  return `<div class="investment-card receivables-card">
    <button type="button" class="pending-revenue-trigger" id="collectionReceiptShortcut" aria-pressed="true">
      <span class="money-card-heading"><span class="eyebrow">预计待到账</span><span class="investment-pill">${state.collectionReceiptMonth ? "查看全部月份盈亏" : "查看售出盈亏"} ›</span></span>
      <span class="big-money">${fittedMoney(label)}</span>
    </button>
    <p>${lines.length} 笔待到账 · ${detail || "已扣除已收部分和预计手续费"}</p>
    <div class="investment-split collection-investment-split">
      <div>已收部分<strong>${fittedMoney(ledgerMoney(received))}</strong></div>
      <div>预计手续费<strong>${fittedMoney(ledgerMoney(fee))}</strong></div>
    </div>
  </div>`;
}

function receivableRecord(record, index, receivables) {
  if (state.collectionView === "grid") return showcaseItem(record, index, { receivables });
  const card = recordCard(record, index, { receivables });
  const orders = receivables.filter(line => line.order);
  if (!orders.length) return card;
  const links = orders.map(line => linkedOrderLink(line.order, line, record, { compact: true })).join("");
  return `<div class="receipt-entry">${card}${orders.length === 1 ? links
    : `<details data-receipt-batch="${escapeHtml(record.id)}" ${state.openReceiptBatches.includes(String(record.id)) ? "open" : ""}><summary>选择待到账订单（${orders.length} 笔）</summary>${links}</details>`}</div>`;
}

function matchedSaleRecord(record, index, orders) {
  const saleMatches = orders.filter(order => !isFullReturn(order, record)).map(order => ({ order }));
  if (state.collectionView === "grid") return showcaseItem(record, index, { saleMatches });
  const links = saleMatches.map(({ order }) =>
    linkedOrderLink(order, MiniBuyerBackup.pendingReceipt(order), record, { compact: true })).join("");
  return `<div class="receipt-entry sale-matches">${recordCard(record, index, { saleMatches })}${links}</div>`;
}

function applyCollectionSearch(query, { preserveDraft = false } = {}) {
  const pending = preserveDraft && state.collectionSearchDraft.trim() !== state.collectionSearch;
  let next = query.trim();
  if (state.collectionStatus === "已卖出") {
    const { month, search, channel, clearMonth, clearChannel } = MiniProgramData.splitSalesQuery(next, state.collectionReceiptOnly);
    if (month || clearMonth) state.collectionReceiptMonth = month;
    if (channel || clearChannel) state.collectionChannel = channel;
    if (clearMonth || clearChannel) {
      // A reset alone retains the previous keywords. A new query replaces them.
      const previous = clearMonth ? MiniProgramData.parseReceiptQuery(state.collectionSearch).search : state.collectionSearch;
      next = search || previous;
    } else if (month || channel) next = search;
    const parsed = MiniProgramData.parseReceiptQuery(next);
    if (parsed.issue || (!state.collectionReceiptOnly && parsed.month)) state.collectionReceiptMonth = "";
  }
  state.collectionSearch = next.trim();
  if (!pending) state.collectionSearchDraft = state.collectionSearch;
}

function receiptChannelPicker(current) {
  const options = { "": "全部渠道", xianyu: "仅闲鱼", wechat: "仅微信", both: "混合收款", other: "其他/未填" };
  return `<label class="receipt-month receipt-channel${current ? " active" : ""}">
    <span aria-hidden="true">${current ? escapeHtml(options[current]) : "渠道"}</span><i data-lucide="chevron-down"></i>
    <select id="receiptChannel" aria-label="筛选收款渠道">
      ${Object.entries(options).map(([key, label]) => `<option value="${key}" ${key === current ? "selected" : ""}>${label}</option>`).join("")}
    </select>
  </label>`;
}

function receiptMonthLabel(key) {
  if (key.length === 10) return key.replace("-", "年").replace("-", "月") + "日";
  if (key.length === 5) return Number(key.slice(0, 2)) + "月" + Number(key.slice(-2)) + "日";
  if (key.length === 2) return Number(key) + "月";
  return key === "unknown" ? "月份待补" : key.replace("-", "年") + "月";
}

function receiptDateWarning({ invalid, choices }) {
  const title = invalid ? "成交日期无效" : "请选择一个成交日期";
  const message = invalid ? "「" + invalid + "」不是有效日期，请检查年月日。" : "输入的日期不一致，请选择要查询的范围。";
  return `<div class="receipt-date-warning" id="receiptDateWarning" role="alert">
    <strong>${title}</strong><p>${escapeHtml(message)}</p>
    <div>${choices.map(key => `<button type="button" class="chip" data-deal-month="${escapeHtml(key)}">${escapeHtml(receiptMonthLabel(key))}</button>`).join("")}
    <button type="button" class="chip" data-deal-month="">不限日期</button></div>
  </div>`;
}

function receiptMonthPicker(months, current, count) {
  const values = [...months.keys()].filter(key => key !== "unknown").sort().reverse();
  if ([2, 5, 10].includes(current.length)) values.unshift(current);
  if (months.has("unknown")) values.push("unknown");
  const label = receiptMonthLabel;
  const compact = current.length === 10 ? current : label(current);
  return `<label class="receipt-month${current ? " active" : ""}">
    <span aria-hidden="true">${current ? escapeHtml(compact) : "成交月份"}</span><i data-lucide="chevron-down"></i>
    <select id="receiptMonth" aria-label="筛选成交月份"><option value="">全部月份</option>
      ${values.map(key => `<option value="${escapeHtml(key)}" ${key === current ? "selected" : ""}>${escapeHtml(label(key))} · ${key === current ? count : months.get(key)} 笔</option>`).join("")}
    </select>
  </label>`;
}

function isFullReturn(order, record) {
  return order.sold && order.collectionId === String(record.id) && order.returnedUnits > 0
    && order.returnedUnits === (order.collectionUnits ?? quantity(record));
}

function saleBreakdown(freight, returns, profit) {
  const fees = freight ? `<p class="sold-freight">自付运费 ${ledgerMoney(freight)} · 已从售出盈亏中扣除</p>` : "";
  if (!returns.length) return fees;

  const pending = returns.filter(item => item.profitCents == null).length;
  const booked = pending < returns.length ? ` · 损益 ${signedMoney(profit / 100)}（已计入）` : "";
  return `${fees}<details class="full-returns"${state.collectionSearch ? " open" : ""}>
    <summary>已全退 ${returns.length} 单${booked}${pending ? ` · ${pending} 单待结算` : ""}</summary>
    ${returns.map(({ order, record, receipt, profitCents }) => {
      const title = order ? [order.name, order.buyer || "未填买家"] : [record.name, "收藏售出"];
      const reference = order ? orderNumber(order.id) : receipt.dealDate || "成交日待补";
      const target = order ? `data-return-order="${escapeHtml(order.id)}"`
        : `data-return-record="${escapeHtml(record.id)}" data-receipt="${escapeHtml(receipt.id)}"`;
      const amount = profitCents != null ? signedMoney(profitCents / 100) : order ? MiniBuyerBackup.summary(order).status : "成本待核对";
      return `<button type="button" ${target}>
        <span>${escapeHtml(title.join(" · "))}<small>${escapeHtml(reference)} · 收回 ${order ? order.returnedUnits : quantity(record)} 件</small></span>
        <strong>${escapeHtml(amount)} ›</strong>
      </button>`;
    }).join("")}
  </details>`;
}

function receiptOrderNote(search, pendingLines, orderIds) {
  const suffixes = MiniProgramData.orderSearchTerms(search).find(term => term.suffixes)?.suffixes;
  if (!suffixes?.length) return "";
  const visible = pendingLines ? pendingLines.map(line => line.order?.id).filter(Boolean) : [...orderIds];
  const ids = new Set(visible.map(MiniProgramData.categoryKey));
  if (!ids.size) return "";
  const missing = [];
  let ambiguous = 0;
  for (const suffix of suffixes) {
    let matches = 0;
    for (const id of ids) if (id.endsWith(suffix)) matches++;
    if (matches === 0) missing.push(suffix);
    if (matches > 1) ambiguous++;
  }
  const notes = [];
  if (missing.length) {
    const first = missing[0];
    const label = first.length <= 10 ? "订单编号：#" + first : "订单尾号 " + first.slice(-8);
    notes.push("未匹配的" + label + (missing.length > 1 ? " 等 " + missing.length + " 个单号" : ""));
  }
  if (ambiguous) notes.push("同一尾号匹配多单，每单只算一次");
  return notes.length ? `<p class="finance-note" id="receiptOrderNote" role="status">本次匹配 ${ids.size} 单 · ${escapeHtml(notes.join(" · "))}</p>` : "";
}

function collectionView() {
  const soldOnly = state.collectionStatus === "已卖出";
  const receiptOnly = soldOnly && state.collectionReceiptOnly;
  const pendingByRecord = new Map();
  const saleMatches = new Map();
  const directMatches = new Map();
  const receiptMonths = new Map();
  const receiptQuery = soldOnly ? MiniProgramData.parseReceiptQuery(state.collectionSearch) : null;
  const dateIssue = receiptQuery?.issue;
  let otherChannelCount = 0;
  let hasOtherReceipts = false;
  // On the profit tab keep a typed month visible in the query. The amount
  // shortcut separately remembers the month to return to on the receipts tab.
  const saleQuery = receiptOnly ? null : receiptQuery;
  const saleMonth = saleQuery?.month || "";
  const selectedMonth = receiptOnly ? state.collectionReceiptMonth : "";
  const returnMonth = soldOnly && !receiptOnly ? state.collectionReceiptMonth : "";
  const channel = soldOnly ? state.collectionChannel : "";
  if (selectedMonth.length === 7) receiptMonths.set(selectedMonth, 0);
  const needsReceipt = record => {
    if (!pendingByRecord.has(record)) {
      const payment = collectionLedger.salePaymentState(record);
      const lines = (saleMatches.get(record) || linkedBuyers(record)).flatMap(order => {
        const receipt = MiniBuyerBackup.pendingReceipt(order);
        return receipt ? [{ ...receipt, order }] : [];
      });
      if (!saleMatches.has(record) && (payment.waitingForReceipt || payment.remaining > 0)) {
        const hasPrice = payment.sale?.dealAmountCents != null || MiniInvestment.cents(record.soldPrice, true) != null;
        lines.push({ id: "sale:" + record.id, platform: payment.sale?.platform, dealDate: payment.sale?.dealDate || record.soldDate, remaining: hasPrice ? payment.remaining : null,
          received: payment.received ?? 0, fee: 0, awaitingBuyer: payment.buyerTask === "buyer" });
      }
      const candidates = MiniProgramData.filterReceiptLines(record, lines, receiptOnly ? receiptQuery.search : "");
      const matching = channel ? MiniProgramData.filterReceiptLines(record, candidates, "", "", channel) : candidates;
      if (receiptOnly && (state.collectionCategory === "全部分类" || record.category === state.collectionCategory)) {
        if (channel) {
          hasOtherReceipts ||= candidates.length > 0;
          otherChannelCount += candidates.filter(line => MiniProgramData.matchesReceiptMonth(line, selectedMonth)).length;
        }
        for (const line of lines) {
          const key = MiniProgramData.receiptMonth(line);
          if (!receiptMonths.has(key)) receiptMonths.set(key, 0);
        }
        for (const line of matching) {
          const key = MiniProgramData.receiptMonth(line);
          receiptMonths.set(key, receiptMonths.get(key) + 1);
        }
      }
      const month = selectedMonth || saleMonth;
      pendingByRecord.set(record, month ? matching.filter(line => MiniProgramData.matchesReceiptMonth(line, month)) : matching);
    }
    return pendingByRecord.get(record).length > 0;
  };
  const inStock = state.collectionStatus === "已入库";
  const returnsOnly = new Set();
  const matched = MiniProgramData.filterCollectionRecords(state.records.filter(record => {
    if (dateIssue) {
      // Keep the month picker useful for correcting the date, without
      // presenting the unfiltered amounts as the result of this search.
      if (receiptOnly) needsReceipt(record);
      return false;
    }
    if (saleQuery && (state.collectionSearch || channel)) {
      const orders = linkedBuyers(record);
      let hits = MiniProgramData.soldOrderMatches(record, orders, saleQuery.search);
      if (channel || saleMonth) {
        const sameMonth = (hits ?? orders).filter(order => order.sold && MiniProgramData.matchesReceiptMonth(order, saleMonth));
        // A prior direct sale and a later buyer sale may share one batch but use different channels.
        const sales = hits ? [] : collectionLedger.salesOf(record, { includePending: true })
          .filter(sale => MiniProgramData.matchesReceiptMonth(sale, saleMonth));
        const buyerHits = sameMonth.filter(order => !channel || (order.channel || "other") === channel);
        const direct = sales.filter(sale => !channel || (MiniProgramData.receiptChannel(sale.platform) || "other") === channel);
        if (channel && !record.archived && (state.collectionCategory === "全部分类" || record.category === state.collectionCategory)) {
          otherChannelCount += sameMonth.length - buyerHits.length + sales.length - direct.length;
        }
        if (direct.length) {
          directMatches.set(record, new Set(direct.map(sale => sale.id)));
          if (!buyerHits.length && direct.every(sale => sale.returned)) returnsOnly.add(record);
        }
        if (buyerHits.length || !direct.length) hits = buyerHits;
      }
      if (hits) {
        if (!hits.length) return false;
        saleMatches.set(record, hits);
        if (hits.every(order => isFullReturn(order, record))) returnsOnly.add(record);
        return !record.archived || needsReceipt(record);
      }
    }
    if (record.archived && !(soldOnly && needsReceipt(record))) return false;
    if (inStock && soldUnits(record) >= quantity(record)) return false;
    if (!soldOnly || record.status === "已卖出" || MiniInvestment.pendingPreorderSale(record) || soldUnits(record) > 0) return true;
    if (receiptOnly || !(record.saleTransactions?.some(sale => sale.returned)
        || linkedBuyers(record).some(order => isFullReturn(order, record)))) return false;
    returnsOnly.add(record);
    return true;
  }), {
    statuses: state.collectionStatus === "全部" || soldOnly ? [] : [state.collectionStatus],
    categories: state.collectionCategory === "全部分类" ? [] : [state.collectionCategory],
    search: soldOnly ? "" : state.collectionSearch,
  });
  const awaitingReceipt = soldOnly ? matched.filter(needsReceipt) : [];
  const scoped = (receiptOnly ? awaitingReceipt : matched.filter(record => !record.archived))
    .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  // Returned inventory stays in stock. Keep the booked loss even if there is no current sale.
  const filtered = returnsOnly.size ? scoped.filter(row => !returnsOnly.has(row)) : scoped;
  // For a specific buyer order, omit independent collection transactions and count only matching units.
  const batches = saleMatches.size ? scoped.filter(row => !saleMatches.has(row) || directMatches.has(row)) : scoped;
  const summary = MiniProgramData.summarizeCollectionRecords(batches, {
    separateReturns: soldOnly && !receiptOnly, directMatches,
  });
  const fullReturns = summary.returnedSales ?? [];
  let soldFreight = 0;
  const orderIds = new Set();
  let stockAllocated = 0;
  for (const row of scoped) {
    const selected = saleMatches.get(row);
    if (selected ? directMatches.has(row) : returnsOnly.has(row)) summary.totalCount -= quantity(row);
    const orders = selected || (directMatches.has(row) ? [] : linkedBuyers(row));
    if (!orders.length) continue;
    if (receiptOnly) {
      const matchedUnits = pendingByRecord.get(row).reduce((count, { order }) =>
        count + (order?.collectionUnits ?? quantity(row)) - (order?.returnedUnits || 0), 0);
      summary.totalCount += matchedUnits - quantity(row);
      continue;
    }
    const stock = MiniBuyerBackup.batchStock(row, orders);
    if (inStock) {
      summary.totalCount -= stock.sold;
      stockAllocated += stock.allocated;
    }
    if (selected) summary.totalCount += stock.sold;
    else if (soldOnly && row.status !== "已卖出" && !returnsOnly.has(row)) {
      summary.totalCount -= quantity(row) - stock.sold;
    }
    const lines = new Map(MiniBuyerBackup.ledgerRows(orders, collectionLedger.recordRows(row))
      .filter(item => item.type === "buyer-order").map(line => [line.sourceId, line]));
    for (const order of orders) {
      if (!order.sold || orderIds.has(order.id)) continue;
      orderIds.add(order.id);
      const line = lines.get(order.id);
      if (soldOnly && isFullReturn(order, row)) {
        fullReturns.push({ order, profitCents: line?.profitCents });
        continue;
      }
      if (line?.profitCents == null) continue;
      if (soldOnly) {
        for (const part of line.parts) if (part.kind === "运费") soldFreight += part.payment;
      }
      if (selected || row.status !== "已卖出") {
        summary.soldCount += (order.collectionUnits ?? quantity(row)) - (order.returnedUnits || 0);
        summary.soldCost += (order.cost - MiniBuyerBackup.summary(order).restoredCost) / 100;
      }
      summary.soldRevenue += line.incomeCents / 100;
      summary.realizedProfit += line.profitCents / 100;
      summary.netInvestment -= line.profitCents / 100;
    }
  }
  const { totalCount, soldCount, soldCost, soldRevenue, paymentPendingCount, arrivalPendingCount, pendingSaleCount, pendingCostReviewCount } = summary;
  const returnProfit = fullReturns.reduce((sum, item) => sum + (item.profitCents ?? 0), 0);
  const realizedProfit = (Math.round(summary.realizedProfit * 100) + returnProfit) / 100;
  const pendingAmounts = new Map();
  for (const record of awaitingReceipt) {
    for (const line of pendingByRecord.get(record)) pendingAmounts.set(line.id, line);
  }
  const pendingLines = [...pendingAmounts.values()];
  const orderNote = soldOnly && state.collectionSearch
    ? receiptOrderNote(state.collectionSearch, receiptOnly ? pendingLines : null, orderIds) : "";
  const period = selectedMonth || saleMonth;
  const shortDay = period.length === 5;
  const byYear = new Map();
  if (shortDay || period.length === 2) {
    const countSale = line => {
      const key = shortDay ? (line.order?.dealDate || line.dealDate) : MiniProgramData.receiptMonth(line);
      byYear.set(key, (byYear.get(key) || 0) + 1);
    };
    if (receiptOnly) pendingLines.forEach(countSale);
    else {
      for (const record of scoped) {
        for (const order of saleMatches.get(record) || []) countSale(order);
        if (!directMatches.has(record)) continue;
        for (const sale of collectionLedger.salesOf(record, { includePending: true })) {
          if (directMatches.get(record).has(sale.id)) countSale(sale);
        }
      }
    }
  }
  const yearOptions = [...byYear.keys()].sort().reverse();
  const day = shortDay && yearOptions.length === 1 ? yearOptions[0] : shortDay || period.length === 10 ? period : "";
  const dayScope = day ? `<div class="finance-note">${escapeHtml(receiptMonthLabel(day))}成交${day.length === 5 ? " · 不限年份" : ""}
    <button type="button" class="text-action" data-deal-month="${escapeHtml(day.slice(0, -3))}">查看整月 ›</button></div>` : "";
  const monthScope = yearOptions.length > 1
    ? `<div class="filter-row receipt-years" role="group" aria-label="限定成交年份"><span class="filter-label">跨年合计</span><div class="category-filter-scroll">${yearOptions.map(key => `<button type="button" class="chip" data-deal-month="${escapeHtml(key)}">${shortDay ? escapeHtml(key.slice(0, 4)) + "年" : escapeHtml(receiptMonthLabel(key))} · ${byYear.get(key)} 笔</button>`).join("")}</div></div>`
    : "";
  const pendingReceiptCount = pendingLines.filter(line => !line.awaitingBuyer).length;
  const outstanding = receivableTotals(returnMonth
    ? pendingLines.filter(line => MiniProgramData.matchesReceiptMonth(line, returnMonth)) : pendingLines);
  const renderRecord = (row, index) => {
    if (receiptOnly) return receivableRecord(row, index, pendingByRecord.get(row));
    if (saleMatches.has(row)) return matchedSaleRecord(row, index, saleMatches.get(row));
    if (soldOnly && state.collectionSearch && state.collectionView === "grid") {
      return matchedSaleRecord(row, index, linkedBuyers(row).filter(order => order.sold));
    }
    return state.collectionView === "grid" ? showcaseItem(row, index) : recordCard(row, index);
  };
  const statusLabel = state.collectionStatus === "全部" ? "" : state.collectionStatus;
  const categoryLabel = state.collectionCategory === "全部分类" ? "" : state.collectionCategory;
  const scopeLabel = MiniProgramData.collectionScopeLabel(state.collectionStatus, state.collectionCategory);
  const hasActiveFilters = Boolean(state.collectionSearch || statusLabel || categoryLabel);
  const narrowed = Boolean(state.collectionSearch || categoryLabel || selectedMonth || channel);
  const emptyMessage = fullReturns.length ? "本次筛选的商品已全部收回，损益见上方明细" : !receiptOnly ? "没有匹配的藏品" : narrowed ? "当前筛选下没有待到账款项" : "暂无待到账款项";
  const emptyButton = narrowed ? "清空筛选" : receiptOnly ? "查看售出记录" : "查看全部藏品";
  const otherMonths = selectedMonth && !pendingLines.length
    ? [...receiptMonths.values()].reduce((sum, count) => sum + count, 0) : 0;
  const otherChannels = !filtered.length && !fullReturns.length && otherChannelCount > 0;
  const relaxBoth = selectedMonth && hasOtherReceipts && !otherMonths && !otherChannels && !pendingLines.length;
  const alternatives = [
    relaxBoth ? '<button id="relaxReceiptFilters" type="button" class="clear-collection-filters">不限月份和渠道查看</button>' : "",
    otherChannels ? '<button id="showAllReceiptChannels" type="button" class="clear-collection-filters">查看其他渠道的匹配记录</button>' : "",
    otherMonths ? `<button id="showAllReceiptMonths" type="button" class="clear-collection-filters">查看${day ? "全部" : "其他"}月份的 ${otherMonths} 笔</button>` : "",
    hasActiveFilters ? `<button class="clear-collection-filters" id="clearCollectionFilters" type="button">${emptyButton}</button>` : "",
  ].join("");
  const finance = hasActiveFilters ? {
    paidNet: Math.round(summary.paidNet * 100), profit: Math.round(realizedProfit * 100), net: Math.round(summary.netInvestment * 100),
  } : collectionLedger.totals(allLifeExpenses());
  const headline = soldOnly
    ? `<div class="big-money sale-headline ${profitClass(realizedProfit)}">${fittedMoney(formatMoney(Math.abs(realizedProfit)), `${realizedProfit > 0 ? "+" : realizedProfit < 0 ? "-" : ""}¥`)}</div>`
    : `<div class="big-money">${fittedMoney(ledgerMoney(finance.net))}</div>`;
  const investmentDetails = inStock && stockAllocated > 0
    ? `<div class="investment-split collection-investment-split sold-investment-split batch-cost"><div>整批实付<strong>${fittedMoney(ledgerMoney(finance.paidNet))}</strong></div><div>已售分配<strong>${fittedMoney(ledgerMoney(stockAllocated))}</strong></div><div>余下成本<strong>${fittedMoney(ledgerMoney(finance.paidNet - stockAllocated))}</strong></div></div>
      <p>净投入按整批实付减已实现盈亏计算，余下成本只算在库部分。</p>`
    : soldOnly
    ? `<div class="investment-split collection-investment-split sold-investment-split"><div>购入成本<strong>${fittedMoney(`¥${formatMoney(soldCost)}`)}</strong></div><div>售出净回款<strong>${fittedMoney(investmentMoney(soldRevenue))}</strong></div><div data-pending-revenue>
      <button type="button" class="pending-revenue-trigger" id="collectionReceiptShortcut" aria-pressed="false" ${!awaitingReceipt.length && !returnMonth ? "disabled" : ""}>
        <span>${returnMonth ? `${returnMonth.length === 10 ? escapeHtml(returnMonth.slice(5)) : returnMonth.length === 7 ? escapeHtml(returnMonth) : escapeHtml(receiptMonthLabel(returnMonth))} 待收` : "预计待到账"} ${awaitingReceipt.length || returnMonth ? "›" : ""}</span><strong>${fittedMoney(outstanding.label)}</strong>
      </button></div></div>`
    : `<div class="investment-split collection-investment-split"><div>实付净额<strong>${fittedMoney(ledgerMoney(finance.paidNet))}</strong></div><div>售出盈亏<strong class="${profitClass(finance.profit)}">${fittedMoney(signedMoney(finance.profit / 100))}</strong></div></div>`;
  return `<section class="page">
    <div class="archive-intro"><p class="eyebrow">COLLECTION ARCHIVE</p><h2>我的收藏 <small>${dateIssue ? "" : totalCount + " 件"}</small></h2></div>
    ${dateIssue ? receiptDateWarning(dateIssue) : receiptOnly ? receivablesCard(pendingLines, outstanding) : `<div class="investment-card">
      <div class="money-card-heading"><p class="eyebrow">${soldOnly ? "SALE PERFORMANCE" : "COLLECTION NET INVESTMENT"}</p><span class="investment-pill">${escapeHtml(scopeLabel)}</span></div>
      ${headline}
      <p>${soldOnly ? `${returnMonth ? "全部月份 · " : saleMonth ? receiptMonthLabel(yearOptions.length === 1 ? yearOptions[0] : saleMonth) + (yearOptions.length > 1 ? "跨年成交 · " : "成交 · ") : ""}${soldCount} 件已入账${pendingSaleCount ? ` · ${pendingSaleCount} 笔待买家确认` : ""}${pendingReceiptCount ? ` · ${pendingReceiptCount} 笔待到账` : ""}` : `${totalCount} 件藏品&nbsp; · &nbsp;${paymentPendingCount} 待补款&nbsp; · &nbsp;${arrivalPendingCount} 待到货`}${pendingCostReviewCount ? ` · ${pendingCostReviewCount} 笔商家付款待核对` : ""}</p>
      ${investmentDetails}
      ${soldOnly ? saleBreakdown(soldFreight, fullReturns, returnProfit) : ""}
    </div>`}
    ${dateIssue ? "" : dayScope || (orderNote && !returnMonth ? "" : receiptOnly ? '<p class="finance-note">仅统计筛选范围内的待收款项</p>' : returnMonth ? `<p class="finance-note">点待收金额返回${escapeHtml(receiptMonthLabel(returnMonth))}的待到账明细</p>` : saleMatches.size ? '<p class="finance-note">仅统计匹配的订单和藏品</p>' : hasActiveFilters ? '<p class="finance-note">仅统计当前筛选的藏品</p>' : '<button class="finance-link" type="button" data-statement="all">全账本 · 含买手和手工收藏支出 <span>查看明细 ›</span></button>')}
    ${orderNote}
    <form class="search-box collection-search" id="collectionSearchForm">
      <i data-lucide="search"></i>
      <input id="collectionSearch" ${dateIssue ? 'aria-invalid="true" aria-describedby="receiptDateWarning"' : ""} value="${escapeHtml(state.collectionSearchDraft)}" placeholder="${soldOnly ? "藏品 / 买家 / 单号 / 成交日期" : "搜藏品、厂牌、分类、备注或购买日期"}" aria-label="${receiptOnly ? "搜索待到账藏品、买家、订单号、运单号或成交日期" : soldOnly ? "搜索售出藏品、买家、订单号、运单号或成交日期" : "搜索藏品"}" enterkeyhint="search" autocapitalize="none" spellcheck="false" />
      <button type="button" id="clearCollectionSearch" aria-label="清除搜索" ${state.collectionSearch || state.collectionSearchDraft ? "" : "hidden"}><i data-lucide="x"></i></button>
      <button id="collectionSearchButton" type="submit" aria-label="执行搜索"><i data-lucide="search"></i></button>
    </form>
    <div class="segment" id="statusSegment">
      ${["全部", "已入库", "已卖出", "待补款", "待到货"].map((item) => `<button type="button" data-status="${item}" class="${state.collectionStatus === item ? "active" : ""}">${item}</button>`).join("")}
    </div>
    ${soldOnly ? `<div class="filter-row receipt-filters" role="group" aria-label="售出回款筛选"><span class="filter-label">回款</span><div class="category-filter-scroll">
      <button type="button" class="chip ${receiptOnly ? "" : "active"}" data-receipt-filter="all" aria-pressed="${!receiptOnly}">全部售出</button>
      <button type="button" class="chip ${receiptOnly ? "active" : ""}" data-receipt-filter="pending" aria-pressed="${receiptOnly}">待到账</button>
    </div><div class="receipt-selectors">${receiptChannelPicker(channel)}${receiptOnly ? receiptMonthPicker(receiptMonths, selectedMonth, pendingLines.length) : ""}</div></div>${monthScope}` : ""}
    <div class="filter-row"><span class="filter-label">分类</span><div class="category-filter-scroll"><button class="chip ${state.collectionCategory === "全部分类" ? "active" : ""}" type="button" data-category="全部分类">全部分类</button>${visibleCollectionCategories().map((category) => `<button class="chip ${state.collectionCategory === category.name ? "active" : ""}" type="button" data-category="${escapeHtml(category.name)}">${escapeHtml(category.name)}</button>`).join("")}</div><button class="chip manage-chip" id="manageCategories" type="button" aria-haspopup="dialog">管理</button></div>
    <div class="list-meta"><span id="collectionResultCount" aria-live="polite">${dateIssue ? "请先确认成交日期" : "当前显示 " + totalCount + " 件"}</span><div class="view-switch"><button type="button" data-list-view="list" class="${state.collectionView === "list" ? "active" : ""}">清单</button><button type="button" data-list-view="grid" class="${state.collectionView === "grid" ? "active" : ""}">展柜</button></div></div>
    ${coverAudit ? `<p class="collection-cover-status" id="collectionCoverStatus" role="status">${collectionCoverProgress()}</p>` : ""}
    ${dateIssue ? "" : filtered.length ? `<div class="record-list ${state.collectionView}">${filtered.map(renderRecord).join("")}</div>` : `<div class="empty-state collection-empty"><p>${emptyMessage}${alternatives}</p></div>`}
  </section>`;
}

function categoryManagerRows() {
  return state.collectionCategories.map((category, index) => `<div class="category-manager-row ${category.hidden ? "is-hidden" : ""}">
    <div><strong>${escapeHtml(category.name)}</strong>${category.hidden ? "<small>已隐藏</small>" : ""}</div>
    <div class="category-manager-actions">
      <button type="button" data-category-move="-1" data-category-index="${index}" aria-label="上移 ${escapeHtml(category.name)}" ${index === 0 ? "disabled" : ""}><i data-lucide="arrow-up"></i></button>
      <button type="button" data-category-move="1" data-category-index="${index}" aria-label="下移 ${escapeHtml(category.name)}" ${index === state.collectionCategories.length - 1 ? "disabled" : ""}><i data-lucide="arrow-down"></i></button>
      <button class="category-visibility" type="button" data-category-visibility="${index}" aria-pressed="${category.hidden}" aria-label="${category.hidden ? "显示" : "隐藏"}分类 ${escapeHtml(category.name)}">${category.hidden ? "显示" : "隐藏"}</button>
    </div>
  </div>`).join("");
}

function categoryManagerView() {
  return `<dialog class="category-manager-backdrop" id="categoryManagerBackdrop" aria-labelledby="categoryManagerTitle">
    <section class="category-manager-sheet">
      <header class="category-manager-head"><div><h2 id="categoryManagerTitle">分类标签</h2><p>调整展示顺序，隐藏不常用分类</p></div><button id="closeCategoryManager" type="button" aria-label="关闭分类管理"><i data-lucide="x"></i></button></header>
      <div class="category-manager-list">${categoryManagerRows()}</div>
      <footer class="category-manager-foot"><button class="category-reset" id="resetCategories" type="button">恢复默认</button><button class="category-done" id="finishCategoryManager" type="button">完成</button></footer>
    </section>
  </dialog>`;
}

// Keep the sheet out of the scrolling list. Its lifetime ends with this view,
// even if history navigation removes the dialog without a close event.
function openCategoryManager(trigger) {
  content.insertAdjacentHTML("beforeend", categoryManagerView());
  const dialog = content.querySelector("#categoryManagerBackdrop");
  const list = dialog.querySelector(".category-manager-list");
  const first = dialog.querySelector("#closeCategoryManager");
  const last = dialog.querySelector("#finishCategoryManager");
  // WebKit may apply :focus-visible to focus assigned by showModal() after a tap.
  dialog.toggleAttribute("data-pointer", trigger.detail > 0);
  dialog.addEventListener("pointerdown", () => dialog.setAttribute("data-pointer", ""));
  const close = () => {
    dialog.close();
    refreshCollectionFilters();
    if (!dialog.hasAttribute("data-pointer")) content.querySelector("#manageCategories")?.focus({ preventScroll: true });
  };
  first.addEventListener("click", close);
  last.addEventListener("click", close);
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("click", event => { if (event.target === dialog) close(); });
  dialog.addEventListener("keydown", event => {
    dialog.removeAttribute("data-pointer");
    if (event.key !== "Tab") return;
    const boundary = event.shiftKey ? first : last;
    if (event.target !== boundary) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
  });

  async function update(reason, selector) {
    const saved = await saveCollectionCategories(reason);
    if (!dialog.isConnected) return;
    if (!saved) return close();
    const top = list.scrollTop;
    list.innerHTML = categoryManagerRows();
    window.lucide?.createIcons?.();
    list.scrollTop = top;
    const target = dialog.querySelector(selector);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }
  list.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    if (button.hasAttribute("data-category-move")) {
      const from = Number(button.dataset.categoryIndex);
      const delta = Number(button.dataset.categoryMove);
      const to = from + delta;
      state.collectionCategories = MiniProgramData.moveCategoryConfig(state.collectionCategories, from, delta);
      const direction = state.collectionCategories[to + delta] ? delta : -delta;
      return update("调整分类顺序", `[data-category-index="${to}"][data-category-move="${direction}"]`);
    }
    const index = Number(button.dataset.categoryVisibility);
    const result = MiniProgramData.toggleCategoryVisibility(state.collectionCategories, index);
    if (!result.category) return;
    state.collectionCategories = result.categories;
    if (result.hidden && state.collectionCategory === result.category.name) state.collectionCategory = "全部分类";
    return update(result.hidden ? "隐藏分类" : "显示分类", `[data-category-visibility="${index}"]`);
  });
  dialog.querySelector("#resetCategories").addEventListener("click", () => {
    state.collectionCategories = MiniProgramData.normalizeCategoryConfig([], state.records, DEFAULT_COLLECTION_CATEGORIES);
    state.collectionCategory = "全部分类";
    list.scrollTop = 0;
    return update("恢复默认分类", "#resetCategories");
  });
  window.lucide?.createIcons?.();
  dialog.showModal();
}


function outlookEstimate(estimate, cents) {
  return estimate == null ? "" : "预计储蓄扣除已知补款后 " + savingsMoney(estimate - cents / 100) + "，不改变实际存款";
}

function paymentOutlook(estimate = null) {
  const plan = MiniInvestment.upcomingPayments(state.records);
  const undated = plan.unscheduled.length;
  if (!plan.count && !undated) return "";
  const links = [];
  if (plan.count) {
    const details = [plan.overdue && `含逾期 ${plan.overdue} 笔`, plan.partial && `另 ${plan.unknownAmounts} 笔金额待定`].filter(Boolean);
    const total = plan.allUnknown ? "金额待定" : (plan.partial ? "已知 " : "") + ledgerMoney(plan.amountCents);
    const forecast = outlookEstimate(estimate, plan.amountCents);
    const estimateLine = plan.allUnknown ? ""
      : `<small data-outlook-estimate="${plan.amountCents}" ${forecast ? "" : "hidden"}>${forecast}</small>`;
    links.push(`<button class="finance-link" type="button" data-outlook data-payment-scope="upcoming">未来 30 天及逾期补款 · ${plan.count} 笔 <span>${total} ›</span>${details.length ? `<small>${details.join(" · ")}</small>` : ""}${estimateLine}</button>`);
  }
  if (undated) {
    const quarter = plan.quarter ? `仅定季度 ${plan.quarter} 笔` : "查看待办";
    links.push(`<button class="finance-link" type="button" ${plan.count ? "" : "data-outlook"} data-payment-scope="unscheduled">未定日期补款 · ${undated} 笔 <span>${quarter} ›</span></button>`);
  }
  return `<div class="payment-outlook">${links.join("")}</div>`;
}

function savingsMonthData(month = state.savingsMonth) {
  return state.savings.months[month] || { salary: null, actual: null, note: "", confirmed: false, confirmedAt: "" };
}

function savingsExpenseTotal(month = state.savingsMonth) {
  return collectionLedger.totals(allLifeExpenses(), month).lifeExpense / 100;
}

function savingsEstimate(month = state.savingsMonth) {
  const data = savingsMonthData(month);
  return data.salary == null ? null : Number(data.salary) - savingsExpenseTotal(month);
}

function savingsMoney(value) {
  if (value == null || value === "") return "—";
  const amount = Number(value || 0);
  return `${amount < 0 ? "-" : ""}¥${Math.abs(amount).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function savingsMonthLabel(month = state.savingsMonth) {
  const [year, number] = month.split("-");
  return `${year} 年 ${number} 月`;
}

function savingsShortMonth(month = state.savingsMonth) {
  return `${Number(month.slice(5))} 月`;
}

function savingsLedgerRows() {
  const entries = state.savings.transactions.map(transaction => ({
    ...transaction, time: MiniOperation.knownTime(transaction.createdAt), amountCents: MiniProgramData.currencyCents(transaction.amount),
  })).filter(entry => entry.amountCents);
  const undated = entries.filter(entry => !entry.time && entry.type !== "opening_balance");
  const dated = entries.filter(entry => entry.time || entry.type === "opening_balance")
    .sort((a, b) => a.time.localeCompare(b.time));
  let balanceCents = 0;
  const ordered = dated.map(entry => {
    balanceCents += entry.amountCents;
    return { ...entry, balanceAfter: balanceCents / 100, balanceLabel: undated.length ? "已排序流水余额" : "余额" };
  }).reverse();
  return [...ordered, ...undated.reverse()];
}

function savingsTransactionView(transaction) {
  const time = MiniOperation.formatSavingsTime(transaction.createdAt);
  const positive = Number(transaction.amount) >= 0;
  return `<article class="savings-transaction-item">
    <div><strong>${escapeHtml(transaction.title)}</strong><p>${escapeHtml(transaction.note || "无备注")}</p><time>${escapeHtml(time)}</time></div>
    <div><b class="${positive ? "positive" : "negative"}">${positive ? "+" : "−"}${savingsMoney(Math.abs(transaction.amount))}</b><span>${transaction.balanceAfter == null ? "当时余额未知" : `${transaction.balanceLabel} ${savingsMoney(transaction.balanceAfter)}`}</span></div>
  </article>`;
}

function savingsLogView(log) {
  const icon = log.type === "manual" ? "pen-line" : log.type === "edit" ? "file-pen-line" : "check";
  const time = MiniOperation.formatSavingsTime(log.createdAt);
  return `<article class="savings-log-item">
    <i data-lucide="${icon}"></i>
    <div class="savings-log-body">
      <div class="savings-log-title"><strong>${escapeHtml(log.title)}</strong><time>${escapeHtml(time)}</time></div>
      <dl>
        <div><dt>预计储蓄</dt><dd>${savingsMoney(log.estimated)}</dd></div>
        <div><dt>实际储蓄</dt><dd>${log.actual == null ? "未填写" : savingsMoney(log.actual)}</dd></div>
        <div><dt>${log.balanceSource === "backup" ? "来源备份余额" : "当时存款"}</dt><dd>${log.balance == null ? "余额未知" : savingsMoney(log.balance)}</dd></div>
        ${log.note ? `<div class="savings-log-note"><dt>备注</dt><dd>${escapeHtml(log.note)}</dd></div>` : ""}
      </dl>
    </div>
  </article>`;
}

function savingsRecordsMarkup() {
  const ledgerActive = state.savingsRecordView !== "log";
  const ledgerRows = ledgerActive ? savingsLedgerRows() : [];
  const logs = state.savings.logs;
  return `
      <div class="savings-record-head"><div><p class="eyebrow">${ledgerActive ? "ACCOUNT LEDGER" : "CHANGE LOG"}</p><h2>${ledgerActive ? "资金流水" : "储蓄日志"}</h2><small>${ledgerActive ? "只有这里的金额会改变当前存款" : "记录每一次确认、编辑与手动调整"}</small></div><span>${ledgerActive ? `${ledgerRows.length} 笔流水` : `${logs.length} 条日志`}</span></div>
      <div class="savings-record-tabs" role="tablist" aria-label="储蓄记录类型"><button type="button" data-savings-record-view="ledger" class="${ledgerActive ? "active" : ""}" role="tab" aria-selected="${ledgerActive}">资金流水</button><button type="button" data-savings-record-view="log" class="${ledgerActive ? "" : "active"}" role="tab" aria-selected="${!ledgerActive}">操作日志</button></div>
      ${ledgerActive
        ? `<div class="savings-ledger-list">${ledgerRows.length ? ledgerRows.map(savingsTransactionView).join("") : '<div class="empty-state"><p>还没有资金流水</p></div>'}</div>`
        : `<div class="savings-log-list">${logs.length ? logs.map(savingsLogView).join("") : '<div class="empty-state"><p>还没有储蓄日志</p></div>'}</div>`}`;
}

const savingsDraftFields = { salary: "工资收入", actual: "实际储蓄", note: "备注" };
const comparableSavingsField = (field, value) => field !== "note" && MiniProgramData.isCentAmount(value) ? MiniProgramData.currencyCents(value) : value;
const savingsDraftKey = "wanwu-savings-drafts-v1";
const savingsDrafts = readSavingsDrafts();

function readSavingsDrafts() {
  const result = new Map();
  try {
    const saved = safeParse(sessionStorage.getItem(savingsDraftKey), {});
    for (const [month, draft] of Object.entries(saved || {})) {
      if (!MiniInvestment.dateValue(`${month}-01`) || draft?.posted !== null && !Number.isFinite(draft?.posted)) continue;
      const values = Object.fromEntries(Object.keys(savingsDraftFields).filter(field =>
        typeof draft.values?.[field] === "string" && typeof draft.base?.[field] === "string").map(field => [field, draft.values[field]]));
      if (!Object.keys(values).length) continue;
      const base = Object.fromEntries(Object.keys(values).map(field => [field, draft.base[field]]));
      result.set(month, { values, base, posted: draft.posted, editing: draft.editing === true });
    }
  } catch {}
  return result;
}

function persistSavingsDrafts() {
  try {
    const nonempty = [...savingsDrafts].filter(([, draft]) => Object.keys(draft.values).length);
    if (nonempty.length) sessionStorage.setItem(savingsDraftKey, JSON.stringify(Object.fromEntries(nonempty)));
    else sessionStorage.removeItem(savingsDraftKey);
  } catch {}
}

function savingsEditor(month = state.savingsMonth) {
  const data = savingsMonthData(month);
  const ledgerAmount = MiniProgramData.savingsMonthPostedAmount(state.savings, month);
  // Reversing a deposit nets its two transactions to zero. Keep an explicitly cleared field blank.
  const posted = data.confirmed && data.actual == null && ledgerAmount === 0 ? null : ledgerAmount;
  const current = { salary: String(data.salary ?? ""), actual: String(data.actual ?? posted ?? ""), note: data.note || "" };
  const values = { ...current }, conflicts = {};
  const draft = savingsDrafts.get(month);
  for (const [field, value] of Object.entries(draft?.values || {})) {
    const updated = comparableSavingsField(field, current[field]) !== comparableSavingsField(field, draft.base[field]);
    const postedChanged = field === "actual" && posted !== draft.posted;
    const alreadyApplied = comparableSavingsField(field, current[field]) === comparableSavingsField(field, value)
      && (!postedChanged || MiniProgramData.savingsActualDelta(posted, value === "" ? null : Number(value)) === 0);
    if ((updated || postedChanged) && !alreadyApplied) conflicts[field] = { current: current[field], draft: value };
    else values[field] = value;
  }
  return { month, posted, current, values, conflicts };
}

function savingsDraftReview({ posted, conflicts }) {
  if (!Object.keys(conflicts).length) return "";
  const describe = (field, value) => value === "" ? "未填写" : field !== "note" && MiniProgramData.isCentAmount(value) ? savingsMoney(Number(value)) : value;
  return `<section id="savingsDraftReview" class="form-section">
    <h3 class="form-title">核对储蓄草稿</h3>
    <p role="status">这个月的账本已更新，请确认要保留的内容。</p>
    ${Object.entries(conflicts).map(([field, { current, draft }]) => {
      const validActual = field === "actual" && (draft === "" || MiniProgramData.isCentAmount(draft));
      const delta = validActual ? MiniProgramData.savingsActualDelta(posted, draft === "" ? null : Number(draft)) : null;
      const effect = delta == null ? "" : delta === 0 ? " · 存款无变化" : ` · 保存后存款 ${signedMoney(delta)}`;
      return `<label class="field"><span>${savingsDraftFields[field]}</span><select data-savings-draft-field="${field}">
        <option value="">选择要保留的内容</option><option value="current">当前账本 · ${escapeHtml(describe(field, current))}</option>
        <option value="draft">草稿 · ${escapeHtml(describe(field, draft) + effect)}</option></select></label>`;
    }).join("")}
    ${conflicts.actual ? `<p>当前已入账 ${savingsMoney(posted ?? 0)}</p>` : ""}
    <button class="inv-outline-button" id="applySavingsDraftReview" type="button" disabled>确认核对</button>
  </section>`;
}

let renderedSavingsMonth = "";
let savingsMonthTimer;

function scheduleSavingsMonthRefresh() {
  const next = MiniInvestment.shiftMonth(renderedSavingsMonth, 1);
  const delay = Date.parse(next + "-01T00:00:00+08:00") - Date.now();
  // Longer waits exceed the browser timer limit. Check again partway through the month.
  savingsMonthTimer = setTimeout(() => {
    if (state.route !== "savings") return;
    if (renderedSavingsMonth === MiniInvestment.today().slice(0, 7)) scheduleSavingsMonthRefresh();
    else void refreshWorkspaceData().catch(() => {});
  }, Math.min(2_000_000_000, Math.max(1000, delay + 100)));
}

function futureSavingsMonth(month) {
  return month > MiniInvestment.today().slice(0, 7);
}

function savingsMonthStatus(editor, calendar = false) {
  const { month, posted, current, values, conflicts } = editor;
  if (Object.keys(conflicts).length) return "待核对";
  const changed = Object.keys(values).some(field => comparableSavingsField(field, values[field]) !== comparableSavingsField(field, current[field]));
  if (changed) return "草稿";
  const data = savingsMonthData(month);
  if (futureSavingsMonth(month) && posted == null) return data.salary != null ? "已存计划" : calendar ? "未计划" : "计划";
  if (data.confirmed) return data.actual == null ? "仅测算" : "已入账";
  if (posted != null || data.salary != null || !calendar || month === MiniInvestment.today().slice(0, 7)) return "待确认";
  return "未记录";
}

function savingsCalendar(year) {
  const today = MiniInvestment.today().slice(0, 7);
  return Array.from({ length: 12 }, (_, index) => {
    const month = `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;
    const status = savingsMonthStatus(savingsEditor(month), true);
    return `<button type="button" data-savings-month="${month}" aria-pressed="${month === state.savingsMonth}" ${month === today ? 'aria-current="date"' : ""}>
      <strong>${index + 1} 月</strong><span data-status-label="${status}">${status}</span>
    </button>`;
  }).join("");
}

function savingsView() {
  renderedSavingsMonth = MiniInvestment.today().slice(0, 7);
  const data = savingsMonthData();
  const editor = savingsEditor();
  const needsReview = Boolean(Object.keys(editor.conflicts).length);
  const expense = savingsExpenseTotal();
  const estimate = savingsEstimate();
  const balance = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
  const locked = Boolean(data.confirmed) && !state.savingsEditing;
  const confirmedLog = data.confirmed && state.savings.logs.find(log => log.month === state.savingsMonth && log.createdAt === data.confirmedAt && log.estimated != null);
  const changedEstimate = confirmedLog && estimate != null && Math.round(confirmedLog.estimated * 100) !== Math.round(estimate * 100);
  const future = futureSavingsMonth(state.savingsMonth);
  const status = savingsMonthStatus(editor);
  return `<section class="page savings-page">
    <div class="savings-balance-card">
      <div class="savings-balance-head"><div><p class="eyebrow">CURRENT DEPOSIT</p><h2>当前存款</h2></div><button id="adjustSavingsBalance" type="button"><i data-lucide="pen-line"></i>调整</button></div>
      <p class="savings-balance-amount">${fittedMoney(savingsMoney(balance))}</p>
      <div class="savings-balance-meta"><span><i></i>已同步至本机</span><span>${savingsShortMonth()} ${editor.posted == null ? "未入账" : signedMoney(editor.posted)}</span></div>
    </div>

    <div class="savings-month-toolbar">
      <button id="savingsPrevMonth" type="button" aria-label="上个月">‹</button>
      <button type="button" id="openSavingsMonths" aria-haspopup="dialog" aria-controls="savingsMonths">${savingsMonthLabel()}<i data-lucide="chevron-down"></i></button>
      <button id="savingsNextMonth" type="button" aria-label="下个月">›</button>
    </div>
    <dialog class="savings-dialog savings-months" id="savingsMonths" aria-labelledby="savingsMonthsHeading">
      <header><h2 id="savingsMonthsHeading" tabindex="-1" autofocus>选择储蓄月份</h2><button type="button" data-close-months aria-label="关闭月份选择">×</button></header>
      <div class="savings-month-toolbar">
        <button type="button" data-year-step="-1" aria-label="上一年">‹</button>
        <strong id="savingsCalendarYear" aria-live="polite"></strong>
        <button type="button" data-year-step="1" aria-label="下一年">›</button>
      </div>
      <div class="savings-month-grid"></div>
      <p class="savings-month-key">仅测算时不计入存款。填写实际储蓄后才入账，填 0 元也算已确认。</p>
      <footer>
        <label>快速跳转<input id="savingsMonthInput" type="month" value="${state.savingsMonth}" aria-label="选择月份" /></label>
        <button type="button" data-current-month>回到本月</button>
      </footer>
    </dialog>

    ${state.savingsMonth === MiniInvestment.today().slice(0,7) ? paymentOutlook(estimate) : ""}
    ${changedEstimate ? `<p class="finance-note">确认时预计 ${savingsMoney(confirmedLog.estimated)}，当前预计 ${savingsMoney(estimate)}。账单发生变化，已确认的存款保持原值。</p>` : ""}
    <div class="savings-plan-card ${locked ? "is-locked" : ""}">
      <div class="savings-plan-head"><div><p class="eyebrow">MONTHLY PLAN</p><h2>本月储蓄测算</h2></div><span class="savings-status ${data.confirmed && !needsReview && status !== "草稿" ? "confirmed" : ""}">${status}</span></div>
      ${savingsDraftReview(editor)}
      <label class="savings-field"><span>本月工资收入</span><div><b>¥</b><input id="savingsSalary" type="number" min="0" step="0.01" inputmode="decimal" value="${escapeHtml(editor.values.salary)}" placeholder="填入实际到账工资" ${locked || editor.conflicts.salary ? "readonly" : ""} /></div></label>
      <button type="button" class="savings-expense-row" data-month-expenses><div><span>本月生活支出</span><small><i></i>查看当月生活记账 ›</small></div><strong>${savingsMoney(expense)}</strong></button>
      <div class="savings-formula"><span>收入</span><i>−</i><span>支出</span><i>=</i><span>预计储蓄</span></div>
      <div class="savings-estimate"><div><span>预计可储蓄</span><small>随收入和支出自动计算</small></div><strong id="savingsEstimate">${savingsMoney(estimate)}</strong></div>
      <label class="savings-field"><span>实际储蓄 <small>${future ? "到当月后填写" : "月底确认后填写"}</small></span><div><b>¥</b><input id="savingsActual" type="number" step="0.01" inputmode="decimal" value="${escapeHtml(editor.values.actual)}" placeholder="${future ? "仅做计划" : "暂未确认"}" ${locked || editor.conflicts.actual || (future && !editor.values.actual) ? "readonly" : ""} /></div></label>
      <label class="savings-field savings-note"><span>备注 <small>选填</small></span><div><input id="savingsNote" type="text" maxlength="60" value="${escapeHtml(editor.values.note)}" placeholder="例如：本月奖金单独存入" ${locked || editor.conflicts.note ? "readonly" : ""} /></div></label>
      <p class="savings-change-hint" id="savingsChangeHint">${locked ? "本月记录已锁定，如需修改请先进入编辑模式。" : future ? "未来月份仅保存计划，不计入当前存款。" : "未填写实际储蓄时，只保存测算，不改变当前存款。"}</p>
      <div class="savings-form-actions">${state.savingsEditing ? '<button class="secondary" id="cancelSavingsEdit" type="button">取消编辑</button>' : ""}<button class="primary" id="saveSavingsMonth" type="button" ${needsReview ? "disabled" : ""}>${locked ? "编辑本月记录" : future && editor.posted == null ? "保存储蓄计划" : state.savingsEditing ? "保存修改" : "确认本月记录"}</button></div>
    </div>

    <section class="savings-records">${savingsRecordsMarkup()}</section>

    <dialog class="savings-dialog" id="savingsEditDialog">
      <form method="dialog"><p class="eyebrow">EDIT CONFIRMATION</p><h2 tabindex="-1" autofocus>编辑已确认记录？</h2><p>确认后才会解锁本月数据。再次保存时只会把实际储蓄的差额写入资金流水，并生成一条修改日志。</p><div><button value="cancel" type="submit">暂不编辑</button><button id="confirmSavingsEdit" value="default" type="submit">确认编辑</button></div></form>
    </dialog>
    <dialog class="savings-dialog" id="savingsBalanceDialog">
      <form method="dialog" id="savingsBalanceForm"><p class="eyebrow">BALANCE ADJUSTMENT</p><h2>调整当前存款</h2><p>用于补录原有存款、利息或其他修正，保存后会按差额新增资金流水和操作日志。</p><label class="savings-field"><span>调整后的存款</span><div><b>¥</b><input name="balance" type="number" step="0.01" inputmode="decimal" value="${balance}" required /></div></label><label class="savings-field savings-note"><span>变更说明 <small>选填</small></span><div><input name="note" type="text" maxlength="60" placeholder="例如：补录原有存款" /></div></label><div><button value="cancel" type="button">取消</button><button value="default" type="submit">确认调整</button></div></form>
    </dialog>
  </section>`;
}

function profileSavingsCard() {
  const data = savingsMonthData(MiniInvestment.today().slice(0, 7));
  const estimate = data.salary == null ? null : Number(data.salary) - savingsExpenseTotal(MiniInvestment.today().slice(0, 7));
  const hidden = state.savingsBalanceHidden;
  return `<div class="profile-savings-card">
    <button class="profile-savings-privacy" id="toggleSavingsPrivacy" type="button" aria-label="${hidden ? "显示金额" : "隐藏金额"}" aria-pressed="${hidden}"><i data-lucide="${hidden ? "eye-off" : "eye"}"></i></button>
    <button class="profile-savings-main" type="button" data-go="savings">
      <div class="profile-savings-head"><div><p class="eyebrow">CURRENT DEPOSIT</p><h3>当前存款</h3></div></div>
      <div class="profile-savings-amount"><strong>${fittedMoney(hidden ? "¥••••••" : savingsMoney(state.savings.currentBalance))}</strong><span>进入储蓄 <b>›</b></span></div>
      <div class="profile-savings-meta"><div>本月预计 <b>${fittedMoney(hidden ? "¥••••" : savingsMoney(estimate))}</b></div><div>实际储蓄 <b>${fittedMoney(hidden ? "¥••••" : data.actual == null ? "待确认" : savingsMoney(data.actual))}</b></div></div>
    </button>
  </div>`;
}

function profileVersionMarkup() {
  return `<div class="account-card app-version-card" id="appVersionCard">
      <div><h3>${unifiedRelease ? "收放有度" : "当前版本"} ${appVersion ? `v${escapeHtml(appVersion)}` : "暂未识别"}</h3><p id="appVersionStatus" role="status"></p><small id="appVersionChecked"></small></div>
      <button class="app-version-button" id="refreshAppVersion" type="button"><i data-lucide="refresh-cw" aria-hidden="true"></i><span>检查更新</span></button>
    </div>
    <section class="app-update-progress" id="appUpdateProgress" aria-labelledby="appUpdateTitle" hidden>
      <div class="app-update-heading"><h3 id="appUpdateTitle"></h3><strong id="appUpdatePercent"></strong></div>
      <progress aria-label="版本更新进度"></progress>
      <p id="appUpdateStatus" role="status"></p>
      <details id="appUpdateDetails"${profileVersion.detailsOpen ? " open" : ""}><summary>查看更新明细</summary><ol></ol></details>
    </section>`;
}

const backupMarkerKey = "wanwu-last-full-export-v1";
function exportStatus() {
  let marker;
  try { marker = JSON.parse(localStorage.getItem(backupMarkerKey)); } catch {}
  if (!marker || !Number.isFinite(Date.parse(marker.time))) return "此浏览器尚无完整导出记录。";
  return `上次发起完整导出 ${new Date(marker.time).toLocaleString("zh-CN", { hour12: false })}${operationStore.revision !== marker.revision ? " · 此后资料有更新" : ""}。请在下载目录确认文件。`;
}

function backupScope(option) {
  if (option === "redacted") return "移除买手联系资料、小票和操作日志。仍含收藏、生活、储蓄和交易金额，请勿直接公开分享。";
  return "完整备份包含收件人、手机号、地址、小票和操作日志。" + (option === "history" ? "含所选历史版本，请妥善保管。" : "请妥善保管。");
}

function profileView() {
  const activeRecords = state.records.filter(record => !record.archived);
  const count = activeRecords.reduce((sum, record) => sum + quantity(record), 0);
  const yearCount = activeRecords.filter((record) => yearOf(record) === businessYear()).reduce((sum, record) => sum + quantity(record), 0);
  const preorders = activeRecords.filter(isOpenPreorder).length;
  const categoryCounts = activeRecords.reduce((map, record) => map.set(record.category || "其他", (map.get(record.category || "其他") || 0) + quantity(record)), new Map());
  const favorite = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "等待第一件收藏";
  const username = state.profile.username || "本地镜像";
  const wishes = safeParse(localStorage.getItem("news_wish"), []);
  const wishCount = Array.isArray(wishes) ? new Set(wishes).size : 0;
  return `<section class="page">
    <div class="profile-head"><div class="avatar">${state.profileAvatar ? `<img src="${escapeHtml(state.profileAvatar)}" alt="当前头像" />` : `<span id="profileInitial">${escapeHtml(username.slice(0, 1))}</span>`}</div><div class="profile-name"><h2><span id="profileUsername">${escapeHtml(username)}</span> <span class="login-badge">本机资料库</span></h2><p>收藏与储蓄数据已保存在当前设备</p></div><button class="avatar-action" id="changeAvatar" type="button">更换头像 ›</button><input id="profileAvatarFile" type="file" accept="image/jpeg,image/png,image/webp" hidden /></div>
    ${profileVersionMarkup()}
    ${profileSavingsCard()}
    <p class="profile-section-title">收藏画像</p>
    <div class="collection-portrait"><p class="eyebrow">MY COLLECTION</p><h3>${escapeHtml(count ? `${favorite}收藏者` : "等待第一件收藏")}</h3><p>${count ? `最常收藏 ${favorite}` : "从第一件藏品开始生成收藏画像"}</p><div class="portrait-stats"><div><strong>${count}</strong><span>件收藏</span></div><div><strong>${yearCount}</strong><span>今年新增</span></div><div><strong>${preorders}</strong><span>仍在预定</span></div></div><div class="portrait-actions"><button type="button" class="portrait-link" data-go="collection">打开收藏库 <b aria-hidden="true">›</b></button><button type="button" data-go="collection-wall">生成收藏墙</button></div></div>
    <button type="button" class="profile-ledger-link" data-go="collection-ledger"><i data-lucide="receipt-text"></i><span>收藏账单</span><i data-lucide="chevron-right"></i></button>
    ${state.buyerOrders?.length ? `<button type="button" class="profile-ledger-link" data-go="buyer-orders"><i data-lucide="package"></i><span>买手订单 · ${state.buyerOrders.length} 单</span><i data-lucide="chevron-right"></i></button>` : ""}
    <p class="profile-section-title">购买计划</p>
    <a href="../app/index.html?wish" class="wish-card profile-feature-link" aria-label="查看愿望画板"><div class="wish-card-top"><p class="eyebrow">WISH BOARD</p><h3>愿望清单</h3><p>收好每一个想入手的玩具</p></div><div class="wish-card-foot"><span>${wishCount} 件愿望</span><b>查看愿望画板 ›</b></div></a>
    <p class="profile-section-title">参与共建</p>
    <a href="../app/index.html?contributions" class="project-card profile-feature-link" aria-label="进入补完计划"><p class="eyebrow">PROJECT COMPLETION</p><h3>补完计划</h3><p>提建议、查看处理进度</p><b>进入 ›</b></a>
    <p class="profile-section-title">数据与备份</p>
    <div class="data-vault">
      <div class="data-vault-head"><div><h3>资料保险箱</h3><p>收藏、生活记账、储蓄与买手订单的 JSON 备份</p></div><i data-lucide="shield-check"></i></div>
      <label class="backup-content-choice">备份内容 <select id="backupContent"><option value="current">当前数据</option><option value="history">当前数据与最近 ${Math.min(15, operationStore.backups.length)} 个历史版本</option><option value="redacted">买手信息脱敏副本</option></select></label>
      <p class="backup-privacy-hint" id="backupPrivacyHint">${backupScope("current")}</p>
      <p class="backup-privacy-hint" id="backupExportStatus">${escapeHtml(exportStatus())}</p>
      <p class="backup-privacy-hint">仅保存在当前浏览器和网址下。切换本机与网站入口时，请先导出再导入。</p>
      <div class="data-actions">
        <button id="exportBackup" type="button"><i data-lucide="download"></i><span>导出数据<small>按标准模板保存</small></span></button>
        <button id="copyBackup" type="button"><i data-lucide="copy"></i><span>复制备份<small>复制完整 JSON</small></span></button>
        <button id="importBackup" type="button"><i data-lucide="upload"></i><span>合并导入<small>自动去重并保留本机</small></span></button>
        <button id="restorePrevious" type="button"><i data-lucide="history"></i><span>恢复上版<small>恢复最近历史版本</small></span></button>
        <button id="reloadCollectionImages" type="button"><i data-lucide="refresh-cw"></i><span>重新加载图片<small>检查并补载所有封面</small></span></button>
        <button id="openOperationLogs" type="button" data-go="operation-logs"><i data-lucide="clipboard-list"></i><span>操作日志<small>查看全部变更记录</small></span></button>
      </div>
      <p class="data-backup-status">已自动保存 ${fullBackupCount()} 个版本 · ${state.records.length} 条收藏、${state.lifeRecords.length} 笔支出、${Object.keys(state.savings.months).length} 个月储蓄、${state.buyerOrders?.length ?? 0} 单买手订单</p>
      <button id="backupHistory" class="backup-history-trigger" type="button">查看历史版本</button>
      <button class="clear-test-data" id="clearBusinessData" type="button"><span><b>清空收藏与生活记账</b><small>清空前保存历史版本</small></span><i data-lucide="trash-2"></i></button>
      ${MiniImportUI.profileLinks()}
      <input id="backupImportFile" type="file" accept="application/json,.json" hidden />
    </div>
    ${workspace?.local ? `<a id="workspaceBuyerData" class="workspace-backup-link" href="${escapeHtml(workspace.url("legacyBuyer", { panel: "backup", from: "my" }))}"><i data-lucide="folder-open"></i><span>导出旧版买手备份<small>已有买手备份可直接在资料保险箱选择「合并导入」</small></span><i data-lucide="chevron-right"></i></a>` : ""}
    ${workspace && workspaceParams.get("from") === "buyer" ? `<a id="workspaceBuyerReturn" class="workspace-backup-link" href="${escapeHtml(workspace.url("buyer"))}"><i data-lucide="arrow-up-right"></i><span>返回买手订单</span><i data-lucide="chevron-right"></i></a>` : ""}
    <p class="profile-section-title">测试工具</p>
    <button class="clear-test-data" id="clearTestData" type="button"><span><b>清理投资测试数据</b><small>仅处理带测试标记的藏品</small></span><i data-lucide="trash-2"></i></button>
    <p class="profile-section-title">账户与安全</p>
    <div class="account-card"><div><h3>本地资料库</h3><p>支持 JSON 备份与恢复</p></div><a href="${escapeHtml(workspace?.url("home") ?? "../")}">退出到首页 ›</a></div>
  </section>`;
}

function todayValue() {
  return MiniInvestment.today();
}

function preorderPlanField(source, type, key, label) {
  const { date, quarter } = MiniInvestment.schedule(source, type);
  return `<div class="field expected-field" data-preorder-plan>
    <div class="field-heading"><span>${label} <small>选填</small></span><button class="mode-toggle" type="button" data-plan-toggle>${quarter ? "⇄ 按具体日期" : "⇄ 按季度"}</button></div>
    <input name="${key}Mode" type="hidden" value="${quarter ? "quarter" : "date"}" />
    <input name="${key}Date" type="hidden" value="${escapeHtml(date)}" />
    <div class="ant-date-picker-host" data-antd-date-picker data-input-name="${key}Date" data-placeholder="暂不确定" ${quarter ? "hidden" : ""}></div>
    <input name="${key}Quarter" type="hidden" value="${escapeHtml(quarter)}" />
    <div class="ant-date-picker-host" data-antd-date-picker data-input-name="${key}Quarter" data-picker="quarter" data-placeholder="选择预计季度" ${quarter ? "" : "hidden"}></div>
  </div>`;
}

function addView() {
  const existing = state.records.find((record) => String(record.id) === String(state.editingId));
  const source = existing || {};
  const category = source.category || "高达模型";
  const status = source.status || "已入库";
  const confirmedPreorderSale = MiniInvestment.latestPreorderSale(source)?.status === "confirmed";
  const lockStatus = Boolean(source.preorderCancellation || MiniInvestment.pendingPreorderSale(source) || confirmedPreorderSale);
  const relatedOrders = existing ? linkedBuyers(existing) : [];
  const delaySale = status !== "已卖出" && (relatedOrders.length || source.archived
    || MiniInvestment.isPreorder(source) && !source.arrivalCompletedDate && !source.arrivalCompletedAt);
  const pricePending = Boolean(source.pricePending);
  const priceValue = pricePending ? "" : (source.price ?? source.totalPrice ?? "");
  const imageValue = source.imageUrl || "";
  const image = getRecordImage(source);
  const missing = Boolean(state.editingId && !existing);
  return `<form class="page form-page" id="collectionForm"${existing ? ' data-collection-edit="true"' : ""}${missing ? ' data-collection-missing="true"' : ""}>
    <section class="form-section">
      ${missing ? '<p role="status">原藏品已删除。可核对草稿后另存为新收藏。</p><button type="button" class="inv-outline-button" id="copyDeletedCollection">另存为新收藏</button>' : ""}
      <p class="eyebrow">COLLECTION DETAILS</p><h2 class="form-title">藏品资料</h2>
      <label class="field"><span>藏品名称<b>*</b></span><input name="name" required maxlength="80" value="${escapeHtml(source.name || "")}" placeholder="例如：MGEX 强袭自由高达" /></label>
      <label class="field"><span>收藏分类 <small>可自定义</small></span><input name="category" value="${escapeHtml(category)}" maxlength="30" placeholder="填写分类名称" /></label>
      <div class="quick-categories">${visibleCollectionCategories().map((item) => `<button type="button" data-quick-category="${escapeHtml(item.name)}" class="${item.name === category ? "active" : ""}">${escapeHtml(item.name)}</button>`).join("")}</div>
      <label class="field"><span>厂牌 / 系列<b>*</b></span><input name="series" required maxlength="80" value="${escapeHtml(source.series || "")}" placeholder="例如：BANDAI / MGEX" /></label>
    </section>
    <section class="form-section">
      <p class="eyebrow">PURCHASE STATUS</p><h2 class="form-title">购买状态</h2>
      ${relatedOrders.length ? `<p class="inv-footnote">${escapeHtml(batchEditNote(source, relatedOrders))}</p>` : ""}
      <label class="field"><span>收藏状态</span><input type="hidden" name="status" value="${escapeHtml(status)}" /><div class="status-segment"><button type="button" data-form-status="已入库" ${lockStatus ? "disabled" : ""} class="${status === "已入库" ? "active" : ""}">已入库</button><button type="button" data-form-status="预定中" ${lockStatus ? "disabled" : ""} class="${status === "预定中" ? "active" : ""}">预定中</button><button type="button" data-form-status="已卖出" ${lockStatus || delaySale ? "disabled" : ""} class="${status === "已卖出" ? "active" : ""}">已卖出</button></div></label>
      <div class="form-two"><label class="field"><span>数量</span><input name="quantity" type="number" min="1" max="${Math.max(quantity(source), MiniInvestment.MAX_QUANTITY)}" step="1" value="${quantity(source)}" /></label><div class="field"><div class="field-heading"><span id="collectionPriceLabel">总价（人民币）</span><button class="inline-toggle" id="togglePricePending" type="button">设为待定</button></div><input aria-labelledby="collectionPriceLabel" name="price" type="number" min="0" step="0.01" value="${escapeHtml(priceValue)}" placeholder="0" /><input name="pricePending" type="hidden" value="${pricePending}" /></div></div>
      <label class="field"><span>购买 / 预定日期 <small>记不清可留空</small></span><input name="date" type="hidden" value="${escapeHtml(source.purchaseDateUnknown ? "" : source.purchaseDate || source.date || todayValue())}" /><div class="ant-date-picker-host" data-antd-date-picker data-input-name="date" data-placeholder="选择日期" data-allow-clear="true"></div></label>
      <div id="preorderFields" hidden>
        <div class="form-two">
          <label class="field"><span>预定渠道</span><select name="preorderChannel"><option value="">${existing ? "待补充" : "请选择"}</option>${MiniInvestment.PREORDER_CHANNELS.map(channel => `<option ${channel === source.preorderChannel ? "selected" : ""}>${channel}</option>`).join("")}</select></label>
          <label class="field"><span>预定店铺 <small>选填</small></span><input name="preorderShop" maxlength="80" value="${escapeHtml(source.preorderShop || "")}" placeholder="店铺名称" /></label>
        </div>
        ${existing ? "" : `<div class="form-two">
          <label class="field"><span>付款状态</span><select name="paymentStatus"><option value="unpaid">未付款</option><option value="paid">已付款</option></select></label>
          <label class="field" id="preorderPaymentMethod" hidden><span>付款方式</span><select name="paymentMethod"><option value="deposit">定金</option><option value="full">全款</option></select></label>
        </div>
        <div class="form-two" id="preorderInitialPayment" hidden>
          <label class="field" id="preorderDeposit" hidden><span>定金金额（人民币）</span><input name="depositAmount" type="number" min="0.01" step="0.01" /></label>
          <label class="field"><span>实际付款日期</span><input name="initialPaymentDate" type="date" max="${todayValue()}" /></label>
        </div>`}
        <div class="form-two">${preorderPlanField(source, "payment", "due", "预计补款")}${preorderPlanField(source, "arrival", "arrival", "预计到货")}</div>
        <p class="preorder-money-preview" id="preorderMoneyPreview" aria-live="polite"></p>
      </div>
    </section>
    <section class="form-section"><p class="eyebrow">PRIVATE NOTE</p><h2 class="form-title">收藏备注 <small>可选</small></h2><label class="field"><textarea name="note" maxlength="800" placeholder="缺件、存放位置、版本状态…">${escapeHtml(source.note || "")}</textarea></label></section>
    <section class="form-section"><p class="eyebrow">PRODUCT IMAGE</p><h2 class="form-title">产品图片 <small>可选</small></h2>
      <div class="image-uploader"><div class="image-preview" id="imagePreview">${image ? `<img src="${escapeHtml(image)}" alt="产品图预览" />` : `<b>＋</b><span>产品图</span>`}</div><div class="image-actions"><button id="chooseImage" type="button">上传图片</button><button id="clearImage" class="alt" type="button">移除图片</button></div></div>
      <input name="imageUrl" type="hidden" value="${escapeHtml(imageValue)}" /><input id="imageFile" type="file" accept="image/jpeg,image/png,image/webp" hidden /><p class="upload-note" id="uploadNote">上传后自动压缩为 WebP，较大图片会进行多轮压缩。</p>
    </section>
    <section class="sale-editor" id="saleEditor" ${!confirmedPreorderSale && (status === "已卖出" || (existing && status !== "预定中")) ? "" : "hidden"}>
      <div class="sale-editor-head"><div><p class="eyebrow">SALE STATUS</p><h2 class="form-title">出售藏品</h2></div></div>
      <div class="sale-status-segment" ${existing ? "" : "hidden"}><button type="button" data-sale-status="已入库" ${lockStatus ? "disabled" : ""} class="${status !== "已卖出" ? "active" : ""}">仍在收藏</button><button type="button" data-sale-status="已卖出" ${lockStatus || delaySale ? "disabled" : ""} class="${status === "已卖出" ? "active" : ""}">已卖出</button></div>
      <div id="saleFields" ${status === "已卖出" ? "" : "hidden"}><div class="form-two"><label class="field"><span>售出价格（人民币）<b>*</b></span><input name="soldPrice" type="number" min="0" step="0.01" value="${source.soldPrice ?? ""}" placeholder="请输入实际售出总价" ${status === "已卖出" ? "required" : "disabled"} /></label><label class="field"><span>售出日期</span><input name="soldDate" type="date" max="${todayValue()}" value="${escapeHtml(source.soldDate || source.sale?.soldDate || (existing?.status === "已卖出" ? "" : todayValue()))}" ${status === "已卖出" ? "" : "disabled"} /></label></div>
      <div class="form-two" ${source.status === "已卖出" ? "hidden" : ""}><label class="field"><span>实际到手金额 <small>到账后填写</small></span><input name="actualSaleAmount" type="number" min="0" step="0.01" /></label><label class="field"><span>实际到账日期</span><input name="actualSaleDate" type="date" max="${todayValue()}" /></label></div></div>
    </section>
    ${existing ? `<button class="delete-record" id="deleteRecord" type="button">${collectionLedger.shouldArchive(existing) ? "归档这条收藏" : "删除这条收藏"}</button>` : ""}
  </form>`;
}

function lifeAddView() {
  const existing = state.lifeRecords.find((record) => String(record.id) === String(state.editingExpenseId));
  const source = existing || {};
  const category = source.category || "食";
  const imageValue = source.imageUrl || "";
  const image = normalizeAssetUrl(imageValue);
  const missing = Boolean(state.editingExpenseId && !existing);
  return `<form class="page form-page" id="lifeExpenseForm"${state.editingExpenseId ? ' data-expense-edit="true"' : ""}${missing ? ' data-expense-missing="true"' : ""}>
    <section class="form-section">
      <p class="eyebrow">LIFE EXPENSE</p><h2 class="form-title">生活支出</h2>
      ${missing ? '<p role="status">原支出已删除。可以保留草稿，也可以确认另存为新支出。</p><button type="button" class="inv-outline-button" id="copyDeletedExpense">另存为新支出</button>' : ""}
      <label class="field"><span>支出名称<b>*</b></span><input name="name" required maxlength="80" value="${escapeHtml(source.name || "")}" placeholder="例如：午餐、房租、电影票" /></label>
      <label class="field"><span>支出分类<b>*</b></span><input type="hidden" name="category" value="${escapeHtml(category)}" /></label>
      <div class="quick-categories life-category-picks">${LIFE_EXPENSE_CATEGORIES.map((item) => `<button type="button" data-life-pick="${item}" class="${item === category ? "active" : ""}">${item}</button>`).join("")}</div>
      <div class="form-two"><label class="field"><span>金额（人民币）<b>*</b></span><input name="amount" type="number" min="0.01" max="${Math.max(MiniOperation.MAX_NEW_EXPENSE_CENTS / 100, Number(source.amount) || 0)}" step="0.01" required value="${Number(source.amount || 0) || ""}" placeholder="0" /></label><label class="field"><span>支出日期</span><input name="date" type="hidden" value="${escapeHtml(source.date || todayValue())}" /><div class="ant-date-picker-host" data-antd-date-picker data-input-name="date" data-placeholder="选择日期" data-allow-clear="false"></div></label></div>
      <label class="field" id="manualCollectionLink" ${category === "收藏" ? "" : "hidden"}><span>关联收藏或买手付款 <small>同一笔只计一次</small></span><select name="collectionPaymentRef" aria-describedby="manualLinkStatus"></select><small id="manualLinkStatus" hidden></small></label>
      <div id="linkedPaymentPreview" hidden></div>
      <button type="button" class="inv-outline-button" id="editLinkedCollectionPayment" hidden>查看关联的收藏付款</button>
    </section>
    <section class="form-section"><p class="eyebrow">EXPENSE NOTE</p><h2 class="form-title">支出备注 <small>可选</small></h2><label class="field"><textarea name="note" maxlength="800" placeholder="用途、付款方式、同行人…">${escapeHtml(source.note || "")}</textarea></label></section>
    <section class="form-section"><p class="eyebrow">RECEIPT IMAGE</p><h2 class="form-title">支出图片 <small>可选</small></h2>
      <div class="image-uploader"><div class="image-preview" id="lifeImagePreview">${image ? `<img src="${escapeHtml(image)}" alt="支出图片预览" />` : `<b>＋</b><span>支出图</span>`}</div><div class="image-actions"><button id="chooseLifeImage" type="button">上传图片</button><button id="clearLifeImage" class="alt" type="button">移除图片</button></div></div>
      <input name="imageUrl" type="hidden" value="${escapeHtml(imageValue)}" /><input id="lifeImageFile" type="file" accept="image/jpeg,image/png,image/webp" hidden /><p class="upload-note" id="lifeUploadNote">上传后自动压缩为 WebP，较大图片会进行多轮压缩。</p>
    </section>
    ${existing ? `<button class="delete-record" id="deleteExpense" type="button">删除这笔支出</button>` : ""}
  </form>`;
}

const formDrafts = new Map();
const formDraftPrefix = "wanwu-form-draft:";
const draftFields = form => [...form.elements].filter(input => input.name && input.type !== "file" && input.type !== "button");
const formValues = form => Object.fromEntries(draftFields(form).map(input => [input.name, input.value]));
const expenseDraftLabels = { name: "支出名称", category: "支出分类", amount: "金额", date: "支出日期", note: "备注", imageUrl: "支出图片", collectionPaymentRef: "关联收藏付款" };
const collectionDraftLabels = {
  name: "藏品名称", category: "收藏分类", series: "厂牌 / 系列", status: "收藏状态", quantity: "数量",
  price: "总价", pricePending: "总价是否待定", date: "购买 / 预定日期", preorderChannel: "预定渠道", preorderShop: "预定店铺",
  dueMode: "预计补款方式", dueDate: "预计补款日期", dueQuarter: "预计补款季度",
  arrivalMode: "预计到货方式", arrivalDate: "预计到货日期", arrivalQuarter: "预计到货季度",
  note: "收藏备注", imageUrl: "产品图片", soldPrice: "售出价格", soldDate: "售出日期",
  actualSaleAmount: "实际到手金额", actualSaleDate: "实际到账日期"
};
const draftLabels = form => form.dataset.expenseEdit ? expenseDraftLabels : form.dataset.collectionEdit ? collectionDraftLabels : null;

function rememberFormDraft() {
  const form = content.querySelector("form[data-draft-id]");
  if (!form) return;
  const fields = formValues(form);
  const values = Object.fromEntries(Object.entries(fields).filter(([name, value]) => form.draftBaseline[name] !== value));
  for (const [name, conflict] of Object.entries(form.draftConflicts || {})) values[name] = conflict.draft;
  const id = form.dataset.draftId;
  if (!Object.keys(values).length && !form.dataset.coverEdit && !form.picturePending) return discardFormDraft(form, false);
  const draft = { values, coverEdit: form.draftCoverEdit || form.dataset.coverEdit || "", lastKnownPrice: form.elements.price?.dataset.lastKnownPrice || "",
    picturePending: Boolean(form.picturePending),
    ...(draftLabels(form) ? { editValues: fields } : {}),
    ...(draftLabels(form) ? { baseline: Object.fromEntries(Object.keys(values).flatMap(name => {
      const conflict = form.draftConflicts?.[name];
      const base = conflict ? conflict.base : form.draftBaseline[name];
      return base === undefined ? [] : [[name, base]];
    })) } : {}) };
  formDrafts.delete(id);
  formDrafts.set(id, draft);
  if (formDrafts.size > 24) discardStoredDraft(formDrafts.keys().next().value);
  try {
    // A stored expense may already have a photo. Only a changed file needs reselecting.
    const picturePending = draft.picturePending || Boolean(values.imageUrl?.startsWith("data:"));
    const stored = { ...draft, values: { ...values }, editValues: draft.editValues ? { ...draft.editValues } : undefined,
      baseline: draft.baseline ? { ...draft.baseline } : undefined, picturePending };
    if (picturePending) delete stored.values.imageUrl;
    if (stored.editValues?.imageUrl?.startsWith("data:")) delete stored.editValues.imageUrl;
    if (stored.baseline?.imageUrl?.startsWith("data:")) {
      // Never serialize a large original photo. A removal is unambiguous if
      // the exact version shown by this form is still current after reload.
      if (!form.draftConflicts?.imageUrl) stored.imageRevision = form.draftRevision;
      delete stored.baseline.imageUrl;
    }
    sessionStorage.setItem(formDraftPrefix + id, JSON.stringify(stored));
  } catch {}
}

function discardStoredDraft(id) {
  formDrafts.delete(id);
  try { sessionStorage.removeItem(formDraftPrefix + id); } catch {}
}

function discardFormDraft(form, done = true) {
  if (!form.dataset.draftId) return;
  discardStoredDraft(form.dataset.draftId);
  if (done) delete form.dataset.draftId;
}

function restoreFormDraft(form) {
  let id = history.state?.formDraftId;
  if (!id) {
    id = crypto.randomUUID();
    history.replaceState({ ...history.state, formDraftId: id }, "", location.href);
  }
  form.dataset.draftId = id;
  form.draftRevision = operationStore.revision;
  form.draftBaseline = formValues(form);
  if (form.dataset.expenseEdit && !form.dataset.expenseMissing) {
    const expense = state.lifeRecords.find(row => String(row.id) === state.editingExpenseId);
    form.draftBaseline.collectionPaymentRef = expense?.collectionPaymentRef || "";
  }
  let draft = formDrafts.get(id);
  try { draft ||= safeParse(sessionStorage.getItem(formDraftPrefix + id), null); } catch {}
  if (!draft) return;
  const copy = (history.state?.copyExpenseDraft && form.id === "lifeExpenseForm")
    || (history.state?.copyCollectionDraft && form.id === "collectionForm");
  const recover = form.dataset.expenseMissing || form.dataset.collectionMissing || copy;
  const values = { ...(recover ? draft.editValues ?? draft.expenseValues : {}), ...draft.values };
  const labels = draftLabels(form);
  if (labels && !form.dataset.expenseMissing) {
    const baseline = draft.baseline || draft.expenseBaseline || {};
    const conflicts = Object.entries(values).flatMap(([name, value]) => {
      if (name === "imageUrl" && draft.imageRevision != null && draft.imageRevision === form.draftRevision) return [];
      const current = form.draftBaseline[name], base = baseline[name];
      return Object.hasOwn(labels, name) && current !== value && current !== base
        ? [[name, { current, draft: value, base }]] : [];
    });
    if (conflicts.length) {
      form.draftConflicts = Object.fromEntries(conflicts);
      for (const [name] of conflicts) delete values[name];
    }
  }
  form.restoredDraft = values;
  if (form.draftConflicts?.imageUrl) form.draftCoverEdit = draft.coverEdit;
  form.dataset.coverEdit = draft.picturePending || form.draftConflicts?.imageUrl ? "" : draft.coverEdit || "";
  for (const input of draftFields(form)) {
    if (input.name !== "collectionPaymentRef" && Object.hasOwn(values, input.name)) input.value = values[input.name];
  }
  if (form.elements.price) form.elements.price.dataset.lastKnownPrice = draft.lastKnownPrice;
  form.picturePending = draft.picturePending;
  if (draft.picturePending) showToast("文字草稿已恢复，请重新选择待上传的图片");
}

function bindDraftReview(form, setPaymentRef) {
  const conflicts = Object.entries(form.draftConflicts || {});
  if (!conflicts.length) return;
  const labels = draftLabels(form);
  const subject = form.dataset.expenseEdit ? "支出" : "藏品";
  const labelValue = (name, value) => {
    if (!value) return "未填写";
    if (name === "imageUrl") return "有图片";
    if (name === "collectionPaymentRef") return "已关联";
    if (name === "pricePending") return value === "true" ? "总价待定" : "总价已定";
    if (name.endsWith("Mode")) return value === "quarter" ? "按季度" : "按具体日期";
    return value;
  };
  const compareValue = (name, value) => {
    if (name === "imageUrl" && /^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) {
      return `<img src="${escapeHtml(value)}" alt="图片预览">`;
    }
    if (["amount", "price", "soldPrice", "actualSaleAmount"].includes(name) && value && Number.isFinite(Number(value))) {
      return escapeHtml(savingsMoney(value));
    }
    return escapeHtml(labelValue(name, value));
  };
  const review = document.createElement("section");
  review.className = "form-section";
  review.dataset.draftReview = "";
  review.tabIndex = -1;
  review.innerHTML = `<h2 class="form-title">核对${subject}草稿</h2><p role="status">其他页面已修改这条${subject}。请选择要保留的内容，核对后再保存。</p>
    ${conflicts.map(([name, item]) => `<label class="field"><span>${labels[name]}</span>
      <span class="draft-comparison">${["current", "draft"].map(key => `<span><small>${key === "current" ? "已保存" : "我的草稿"}</small><strong>${compareValue(name, item[key])}</strong></span>`).join("")}</span>
      <select data-draft-choice="${name}">
      <option value="">选择要保留的内容</option><option value="current">已保存 · ${escapeHtml(labelValue(name, item.current))}</option>
      <option value="draft">草稿 · ${escapeHtml(labelValue(name, item.draft))}</option></select></label>`).join("")}
    <button type="button" class="inv-outline-button" data-apply-expense-draft disabled>确认核对</button>`;
  form.prepend(review);
  formSaveButton.disabled = true;
  formSaveButton.textContent = "请先核对草稿";
  const remove = form.querySelector("#deleteExpense, #deleteRecord");
  if (remove) remove.disabled = true;
  const confirmReview = review.querySelector("[data-apply-expense-draft]");
  const choices = [...review.querySelectorAll("[data-draft-choice]")];
  review.addEventListener("change", () => { confirmReview.disabled = choices.some(choice => !choice.value); });
  confirmReview.addEventListener("click", () => {
    if (choices.some(choice => !choice.value)) return;
    for (const choice of choices) {
      const name = choice.dataset.draftChoice;
      const value = form.draftConflicts[name][choice.value];
      if (name === "imageUrl") form.dataset.coverEdit = choice.value === "draft" ? form.draftCoverEdit || "" : "";
      if (name === "collectionPaymentRef") setPaymentRef(value);
      else form.elements[name].value = value;
    }
    delete form.draftConflicts;
    delete form.draftCoverEdit;
    render();
  });
}

function refreshWorkspaceLayout() {
  const onHome = state.route === "workspace-home";
  const onMy = externalMyRoutes.has(state.route) || buyerDetailRoutes.has(state.route) && history.state?.buyerFromMy;
  if (workspace) workspaceHomeLink.href = workspace.url("home");
  workspaceTabHome.href = workspaceHomeLink.href;
  workspaceHomeLink.hidden = onHome || state.route === "profile";
  tabbar.hidden = onHome || onMy;
  workspaceTabs.hidden = !(onHome || onMy);
  if (onHome) workspaceTabHome.setAttribute("aria-current", "page"); else workspaceTabHome.removeAttribute("aria-current");
  if (onMy) workspaceTabMy.setAttribute("aria-current", "page"); else workspaceTabMy.removeAttribute("aria-current");
  const mode = (inWorkspace || onHome || onMy) ? workspace?.view() ?? "mini" : "mini";
  if (inWorkspace || onHome || onMy) document.documentElement.dataset.workspaceView = mode;
  else delete document.documentElement.dataset.workspaceView;
  document.documentElement.dataset.workspaceSection = onHome ? "home" : onMy ? "my" : "wanwu";
  const title = onHome ? "收放有度" : onMy ? "我的 · 收放有度" : "玩物不丧志";
  document.title = `${title} · ${mode === "mini" ? "小程序版" : "网页版"}`;
  refreshWorkspaceHome?.();
  const buyerBackup = document.getElementById("workspaceBuyerData");
  if (buyerBackup) buyerBackup.href = workspace.url("legacyBuyer", { panel: "backup", from: "my" });
  const buyerReturn = document.getElementById("workspaceBuyerReturn");
  if (buyerReturn) buyerReturn.href = workspace.url("buyer");
}

function mountDatePickers() {
  if (!content.querySelector("[data-antd-date-picker]")) return;
  if (window.WanwuAntDatePicker) {
    window.WanwuAntDatePicker.mountAll(content);
    return;
  }
  if (datePickerLoad) return;
  const script = document.createElement("script");
  script.src = document.querySelector('link[rel="workspace-deferred"]').href;
  script.onload = () => mountDatePickers();
  script.onerror = () => {
    datePickerLoad = null;
    script.remove();
    if (content.querySelector("[data-antd-date-picker]")) showToast("日期选择器加载失败，请重新打开表单");
  };
  datePickerLoad = script;
  document.head.append(script);
}

let renderedRouteUrl = "";
function render({ keepScroll = false } = {}) {
  const categoryLeft = keepScroll ? content.querySelector("[data-category]")?.parentElement.scrollLeft : 0;
  clearTimeout(savingsMonthTimer);
  rememberFormDraft();
  collectionCoverObserver?.disconnect();
  state.route = currentRoute();
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const editId = params.get("edit") || "";
  if (params.get("review") && !history.state?.reviewOpened) {
    if (state.route === "collection" && params.get("review") === "receipts") {
      Object.assign(state, initialCollectionFilters(), { collectionStatus: "已卖出", collectionReceiptOnly: true, collectionView: "list" });
    }
    if (state.route === "collection-ledger" && params.get("review") === "history") {
      Object.assign(state.ledger, { filter: "history", year: "all", period: "year", source: "", search: "" });
    }
    history.replaceState({ ...history.state, reviewOpened: true }, "", location.href);
  }
  const activity = params.get("activity");
  const showActivity = ["life", "collection", "buyer-orders"].includes(state.route) && /^\d{4}-(0[1-9]|1[0-2])$/.test(activity);
  if (state.route === "add") state.editingId = editId;
  if (state.route === "life-add") state.editingExpenseId = editId;
  if (state.route !== "savings") state.savingsEditing = false;
  else if (savingsDrafts.has(state.savingsMonth)) state.savingsEditing = savingsDrafts.get(state.savingsMonth).editing;
  pageTitle.textContent = state.route === "add" && state.editingId ? "修改收藏" : state.route === "life-add" && state.editingExpenseId ? "修改支出" : TITLES[state.route];
  const formMode = state.route === "add" || state.route === "life-add";
  const wallMode = state.route === "collection-wall";
  if (!wallMode && (wallJob || state.wallPages.length)) releaseWallImage();
  const secondaryMode = buyerDetailRoutes.has(state.route) || ["tasks", "preorder-notes", "sale-notes", "investment-calendar", "monthly-investment", "investment-records", "record-detail", "test-data-guide", "operation-logs", "operation-detail", "import-result", "import-conflicts", "collection-ledger"].includes(state.route);
  shell.classList.toggle("form-mode", formMode);
  shell.classList.toggle("wall-mode", wallMode);
  shell.classList.toggle("secondary-mode", secondaryMode);
  headerBack.textContent = fromBuyerDetail() ? "返回买手" : "上一级";
  headerBack.hidden = !formMode && !wallMode && !secondaryMode;
  formSaveBar.hidden = !formMode;
  if (formMode) {
    const lifeMode = state.route === "life-add";
    formSaveButton.textContent = lifeMode ? (state.editingExpenseId ? "保存修改" : "保存支出") : (state.editingId ? "保存修改" : "保存收藏");
    formSaveButton.setAttribute("form", lifeMode ? "lifeExpenseForm" : "collectionForm");
    formSaveButton.disabled = lifeMode
      ? Boolean(state.editingExpenseId) && !state.lifeRecords.some(record => String(record.id) === state.editingExpenseId)
      : Boolean(state.editingId) && !state.records.some(record => String(record.id) === state.editingId);
  }
  floatingAdd.hidden = !["life", "dashboard", "collection"].includes(state.route);
  floatingAdd.setAttribute("aria-label", state.route === "life" ? "新增支出" : "新增收藏");
  const activeTab = activeNavigationRoute();
  tabbar.querySelectorAll("button").forEach((button) => { button.classList.toggle("active", button.dataset.route === activeTab); if (button.dataset.route === activeTab) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current"); });
  const views = { tasks: tasksView, life: lifeView, dashboard: dashboardView, collection: collectionView, investment: MiniInvestmentUI.boardView, savings: savingsView, profile: profileView, "collection-wall": collectionWallView, "collection-ledger": collectionLedgerView, add: addView, "life-add": lifeAddView, "preorder-notes": () => MiniInvestmentUI.notesView("preorder"), "sale-notes": () => MiniInvestmentUI.notesView("sale"), "investment-calendar": MiniInvestmentUI.recordsView, "monthly-investment": MiniInvestmentUI.recordsView, "investment-records": MiniInvestmentUI.recordsView, "record-detail": MiniInvestmentUI.detailView, "test-data-guide": MiniInvestmentUI.guideView, "operation-logs": MiniOperationUI.listView, "operation-detail": MiniOperationUI.detailView, "import-result": MiniImportUI.resultView, "import-conflicts": MiniImportUI.conflictsView };
  Object.assign(views, { "buyer-orders": buyerOrdersView, "buyer-order-detail": buyerOrderDetailView });
  window.WanwuAntDatePicker?.unmountAll(content);
  if (state.route === "workspace-home") {
    if (!workspaceHomeElement) {
      workspaceHomeElement = document.getElementById("workspaceHomeTemplate").content.firstElementChild.cloneNode(true);
      refreshWorkspaceHome = window.WanwuWorkspaceHome.bind(workspaceHomeElement, refreshWorkspaceLayout);
    }
    if (!workspaceHomeElement.isConnected) content.replaceChildren(workspaceHomeElement);
  } else content.innerHTML = showActivity ? activityView(activity) : views[state.route]();
  const addSlot = content.querySelector(".dashboard-add-slot");
  if (addSlot) addSlot.append(floatingAdd);
  else if (floatingAdd.parentElement !== shell) shell.insertBefore(floatingAdd, tabbar);
  refreshWorkspaceLayout();
  const form = formMode && content.querySelector(".form-page");
  if (form) {
    restoreFormDraft(form);
    const discard = document.createElement("button");
    discard.className = "inv-outline-button";
    discard.type = "button";
    discard.textContent = "清除草稿";
    discard.addEventListener("click", async () => {
      if (!form.draftConflicts && !form.dataset.coverEdit && !form.picturePending && MiniOperation.equal(formValues(form), form.draftBaseline)) return showToast("当前没有修改");
      const confirmed = await WorkspaceDialog.confirm({
        title: "清除草稿", message: "这份草稿中未保存的修改将被清除。",
        confirmText: "清除草稿", danger: true,
      });
      if (!confirmed || !form.isConnected) return;
      discardFormDraft(form);
      render();
    });
    form.append(discard);
  }
  if (state.route === "record-detail") {
    const id = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
    const record = state.records.find(item => String(item.id) === id);
    if (record) content.querySelector(".inv-detail")?.insertAdjacentHTML("beforeend", collectionTimeline(record));
  }
  mountDatePickers();
  // Finish the route reset now. A smooth scroll can outlive the page and
  // move the previous list after Back has already restored its position.
  if (!keepScroll) content.scrollTo({ top: 0, behavior: "instant" });
  bindViewEvents();
  if (state.route === "collection" && !showActivity) revealCollectionCategory(categoryLeft);
  if (form) {
    for (const [name, value] of Object.entries(formValues(form))) {
      if (!Object.hasOwn(form.restoredDraft || {}, name)) form.draftBaseline[name] = value;
    }
  }
  bindCollectionTimeline();
  renderedRouteUrl = location.href;
  window.lucide?.createIcons?.();
  if (pendingWorkspaceRefresh && !workspaceRefreshBlocked()) void refreshWorkspaceData().catch(() => {});
}

const listRowSelector = "[data-record-id], [data-expense-id], [data-inv-detail]";
const listRowAction = row => row.querySelector(".buyer-card-open") || row;

function listRowFocus(row, event) {
  // Only keyboard and assistive activations should restore a focus ring on Back.
  if (event.detail) return null;
  const index = Array.from(content.querySelectorAll(listRowSelector)).indexOf(row);
  const { recordId, expenseId, invDetail, eventId, detailKind } = row.dataset;
  return { index, recordId, expenseId, invDetail, eventId, detailKind };
}

function bindListRow(row, open) {
  const action = listRowAction(row);
  const activate = event => open(listRowFocus(row, event));
  action.addEventListener("click", activate);
  if (action.tagName !== "BUTTON") action.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    activate(event);
  });
}

function restoreListFocus({ control, paymentScope, index, recordId, expenseId, invDetail, eventId, detailKind }) {
  if (control === "payment-outlook") {
    // Settling the last payment can remove one or both outlook links.
    const links = Array.from(content.querySelectorAll("[data-payment-scope]"));
    const trigger = links.find(link => link.dataset.paymentScope === paymentScope) || links[0]
      || content.querySelector("#openSavingsMonths, [data-inv-more=preorder]");
    trigger?.focus({ preventScroll: true });
    trigger?.scrollIntoView({ block: "nearest", behavior: "instant" });
    return;
  }
  if (control === "monthly-calendar") {
    const trigger = content.querySelector("[data-monthly-calendar]:enabled")
      || content.querySelector("[data-records-view=list]");
    trigger?.focus({ preventScroll: true });
    return;
  }
  const rows = Array.from(content.querySelectorAll(listRowSelector));
  // A single item may have several payments in the same list.
  const matches = ({ dataset: data }) => data.recordId === recordId && data.expenseId === expenseId
    && data.invDetail === invDetail && data.eventId === eventId && data.detailKind === detailKind;
  const row = rows[index] && matches(rows[index]) ? rows[index]
    : rows.find(matches) || rows[Math.min(index, rows.length - 1)];
  const target = row ? listRowAction(row) : content.querySelector("#activitySearch, #lifeSearch, #collectionSearch, #ledgerSearch, [data-monthly-reset], [data-inv-filter] input");
  target?.focus({ preventScroll: true });
  // A fast Enter can interrupt Tab scrolling before the new row becomes visible.
  if (invDetail && row) requestAnimationFrame(() => {
    if (!row.isConnected || document.activeElement !== target) return;
    const bounds = content.getBoundingClientRect();
    const tabs = content.querySelector(".records-view-tabs")?.getBoundingClientRect();
    const top = tabs && tabs.top <= bounds.top + 1 ? tabs.bottom : bounds.top;
    const box = row.getBoundingClientRect();
    if (box.top < top - 1) content.scrollBy({ top: box.top - top - 4, behavior: "instant" });
    else if (box.bottom > bounds.bottom + 1) content.scrollBy({ top: box.bottom - bounds.bottom + 4, behavior: "instant" });
  });
}

function focusNextPage(list, offset) {
  const row = list.querySelectorAll(listRowSelector)[offset];
  if (!row) return;
  listRowAction(row).focus({ preventScroll: true });
  row.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function bindRecordCards(root = content) {
  root.querySelectorAll("[data-record-id]").forEach(card => {
    bindListRow(card, listFocus => navigate("record-detail", {
      id: card.dataset.recordId, kind: "collection", listFocus,
      receiptTarget: card.dataset.receiptTargets ? JSON.parse(card.dataset.receiptTargets) : undefined,
    }));
  });
}

function bindActivityRows(root) {
  root.querySelector("[data-clear-activity-search]")?.addEventListener("click", event => {
    const input = content.querySelector("#activitySearch");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (!event.detail) input.focus({ preventScroll: true });
  });
  root.querySelector("[data-load-rows=activity]")?.addEventListener("click", event => {
    const limit = history.state?.activityLimit || 40;
    history.replaceState({ ...history.state, activityLimit: limit + 40 }, "", location.href);
    render({ keepScroll: true });
    if (!event.detail) focusNextPage(content.querySelector("#activityResults"), limit);
  });
  root.querySelectorAll("[data-voucher-target]").forEach(button => button.addEventListener("click", () => {
    const { voucherTarget, original: id, ref: focus } = button.dataset;
    if (voucherTarget === "buyer") navigate("buyer-order-detail", { id });
    else navigate("record-detail", { id, kind: "collection", focus });
  }));
}

function bindCommonButtons() {
  bindActivityRows(content);
  const input = content.querySelector("#activitySearch");
  let journal;
  const updateActivity = event => {
    if (event.isComposing) return;
    history.replaceState({ ...history.state, activityLimit: 40, activitySearch: input.value }, "");
    const template = document.createElement("template");
    const month = input.closest("[data-month]")?.dataset.month;
    if (state.route === "buyer-orders" && input.value.trim()) journal ??= buyerJournalIndex();
    template.innerHTML = month ? activityView(month, journal) : buyerOrdersView(journal);
    const result = template.content.querySelector("#activityResults");
    content.querySelector("#activityResults").replaceWith(result);
    bindActivityRows(result);
    bindRecordCards(result);
    bindExpenseCards(result);
    window.lucide?.createIcons?.({ root: result });
  };
  input?.addEventListener("input", updateActivity);
  input?.addEventListener("compositionend", updateActivity);
  content.querySelectorAll("[data-go]").forEach(button => button.addEventListener("click", () => {
    const activitySearch = button.dataset.go === "buyer-orders" ? content.querySelector("#ledgerSearch, #activitySearch")?.value : "";
    const fullList = button.dataset.go === "collection" || button.dataset.go === "life";
    navigate(button.dataset.go, { activitySearch, fullList });
  }));
  content.querySelector(".notice-btn")?.addEventListener("click", () => {
    const { total, preorders } = WanwuWorkspaceHome.taskSummary(state);
    if (total === preorders) MiniInvestmentUI.openNotes("preorder");
    else navigate("tasks");
  });
  content.querySelector("[data-receipts]")?.addEventListener("click", () => navigate("collection", { review: "receipts" }));
  content.querySelector("#yearSelect")?.addEventListener("change", (event) => { state.selectedYear = selectedYearValue(event.target.value); renderDashboardInPlace("#yearSelect"); });
  content.querySelectorAll("[data-trend-month]").forEach((button) => button.addEventListener("click", () => {
    state.dashboardTrendMonth = Number(button.dataset.trendMonth);
    state.dashboardTrendExpanded = true;
    renderDashboardInPlace(`[data-trend-month="${state.dashboardTrendMonth}"]`);
  }));
  content.querySelector("[data-trend-toggle]")?.addEventListener("click", () => {
    state.dashboardTrendExpanded = !state.dashboardTrendExpanded;
    renderDashboardInPlace("[data-trend-toggle]");
  });
  content.querySelector("[data-trend-more]")?.addEventListener("click", (event) => MiniInvestmentUI.openMonthlyDetails(event.currentTarget.dataset.trendMore));
  content.querySelectorAll("[data-dashboard-period]").forEach((button) => button.addEventListener("click", event => {
    if (state.dashboardPeriod === button.dataset.dashboardPeriod) return;
    state.dashboardPeriod = button.dataset.dashboardPeriod;
    if (state.dashboardPeriod === "month" && state.selectedYear === "all") state.selectedYear = businessYear();
    renderDashboardInPlace(event.detail === 0 ? "[data-dashboard-period].active" : "");
  }));
  bindRecordCards();
}

function renderDashboardInPlace(focusSelector = "") {
  const scroll = content.scrollTop;
  render();
  content.scrollTo({ top: scroll, behavior: "instant" });
  if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
  rememberRouteState();
}

function revealCollectionCategory(left = 0) {
  const bar = content.querySelector("[data-category]").parentElement;
  bar.scrollLeft = left;
  const selected = bar.querySelector(".active")?.getBoundingClientRect();
  const bounds = bar.getBoundingClientRect();
  if (selected && (selected.left < bounds.left || selected.right > bounds.right)) {
    bar.scrollLeft += selected.left < bounds.left ? selected.left - bounds.left : selected.right - bounds.right;
  }
}

function refreshCollectionFilters(focusSelector = "") {
  // An asynchronous category save may finish after leaving the archive.
  if (!content.querySelector("#statusSegment") || currentRoute() !== "collection") return;
  const top = content.scrollTop;
  const anchor = () => content.querySelector("#statusSegment").getBoundingClientRect().top;
  const before = anchor();
  const keyboard = document.activeElement?.matches(":focus-visible");
  render({ keepScroll: true });
  // A filtered summary can wrap differently. Anchor the controls, even when
  // an empty result would otherwise clamp the scroll position to zero.
  const warning = content.querySelector("#receiptDateWarning");
  const target = top > 0 && !warning ? Math.max(0, content.scrollTop + anchor() - before) : 0;
  if (target > content.scrollHeight - content.clientHeight) {
    content.querySelector(".page").style.minHeight = Math.ceil(content.clientHeight + target) + "px";
  }
  content.scrollTo({ top: target, behavior: "instant" });
  if (focusSelector && (keyboard || focusSelector === "#collectionSearch")) {
    content.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  rememberRouteState();
}

function bindCollectionEvents() {
  // The monthly activity list shares the collection route, but uses its own search.
  const search = content.querySelector("#collectionSearch");
  if (!search) return;
  content.querySelectorAll("[data-return-record]").forEach(button =>
    button.addEventListener("click", () => navigate("record-detail", { id: button.dataset.returnRecord, kind: "collection", focus: button.dataset.receipt })));
  content.querySelectorAll("[data-return-order]").forEach(button =>
    button.addEventListener("click", () => navigate("buyer-order-detail", { id: button.dataset.returnOrder })));
  for (const group of content.querySelectorAll("[data-receipt-batch]")) {
    group.addEventListener("toggle", () => {
      if (!group.isConnected) return;
      const id = group.dataset.receiptBatch;
      if (state.openReceiptBatches.includes(id) === group.open) return;
      state.openReceiptBatches = group.open ? [...state.openReceiptBatches, id] : state.openReceiptBatches.filter(key => key !== id);
      rememberRouteState();
    });
  }
  const clearSearch = content.querySelector("#clearCollectionSearch");
  clearSearch.addEventListener("click", event => {
    state.collectionSearch = state.collectionSearchDraft = "";
    refreshCollectionFilters(event.detail === 0 ? "#collectionSearch" : "");
  });
  const count = content.querySelector("#collectionResultCount");
  const previousCount = count.textContent;
  const syncPrompt = () => {
    clearSearch.hidden = !search.value && !state.collectionSearch;
    const pending = search.value.trim() !== state.collectionSearch;
    count.textContent = pending ? "点搜索更新结果" : previousCount;
    if (pending && state.collectionSearch) {
      const active = document.createElement("span");
      active.className = "applied-query";
      active.textContent = "当前搜索：" + state.collectionSearch;
      active.title = state.collectionSearch;
      count.append(active);
    }
  };
  syncPrompt();
  let draftTimer;
  const updateDraft = event => {
    if (!search.isConnected) return;
    state.collectionSearchDraft = search.value;
    syncPrompt();
    clearTimeout(draftTimer);
    if (event.isComposing) return;
    if (!search.value && state.collectionSearch) {
      // Backspace is an explicit clear, except while composing Chinese text.
      state.collectionSearch = "";
      refreshCollectionFilters(document.activeElement === search ? "#collectionSearch" : "");
      return;
    }
    draftTimer = setTimeout(() => {
      if (search.isConnected) rememberRouteState();
    }, 160);
  };
  search.addEventListener("input", updateDraft);
  search.addEventListener("compositionend", updateDraft);
  content.querySelector("#collectionSearchForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    applyCollectionSearch(search.value);
    search.blur();
    refreshCollectionFilters();
  });
  const setReceiptFilter = (only, leavingSales = false, shortcut = false) => {
    // Interpret only the committed query when switching between sales scopes.
    let query = state.collectionSearch;
    if (leavingSales && query && !MiniProgramData.filterCollectionRecords(state.records, { search: query }).length) query = "";
    // Only the amount shortcut carries the month through an all-time profit view.
    if (!only && !shortcut) state.collectionReceiptMonth = "";
    if (leavingSales) state.collectionChannel = "";
    state.collectionReceiptOnly = only;
    applyCollectionSearch(query, { preserveDraft: true });
  };
  content.querySelectorAll("[data-status]").forEach((button) => button.addEventListener("click", () => {
    const leavingSales = state.collectionStatus === "已卖出" && button.dataset.status !== "已卖出";
    state.collectionStatus = button.dataset.status;
    setReceiptFilter(false, leavingSales);
    refreshCollectionFilters("[data-status].active");
  }));
  const filterReceipts = (only, shortcut = false) => {
    setReceiptFilter(only, false, shortcut);
    refreshCollectionFilters("[data-receipt-filter].active");
  };
  content.querySelector("#receiptMonth")?.addEventListener("change", event => {
    if (!event.target.isConnected || !state.collectionReceiptOnly) return;
    const parsed = MiniProgramData.parseReceiptQuery(state.collectionSearch);
    if (parsed.issue) applyCollectionSearch(parsed.search, { preserveDraft: true });
    state.collectionReceiptMonth = event.target.value;
    refreshCollectionFilters("#receiptMonth");
  });
  content.querySelector("#receiptChannel")?.addEventListener("change", event => {
    if (!event.target.isConnected || state.collectionStatus !== "已卖出") return;
    state.collectionChannel = event.target.value;
    refreshCollectionFilters("#receiptChannel");
  });
  content.querySelector("#collectionReceiptShortcut")?.addEventListener("click", () => filterReceipts(!state.collectionReceiptOnly, true));
  content.querySelectorAll("[data-receipt-filter]").forEach(button =>
    button.addEventListener("click", () => filterReceipts(button.dataset.receiptFilter === "pending")));
  content.querySelectorAll("[data-category]").forEach(button => button.addEventListener("click", () => {
    state.collectionCategory = button.dataset.category;
    refreshCollectionFilters("[data-category].active");
  }));
  content.querySelectorAll("[data-list-view]").forEach(button => button.addEventListener("click", () => {
    state.collectionView = button.dataset.listView;
    refreshCollectionFilters("[data-list-view].active");
  }));
  content.querySelectorAll("[data-deal-month]").forEach(button => button.addEventListener("click", () => {
    const month = button.dataset.dealMonth;
    const { search } = MiniProgramData.parseReceiptQuery(state.collectionSearch);
    state.collectionReceiptMonth = state.collectionReceiptOnly ? month : "";
    const token = month.length === 2 || month.length === 5 ? receiptMonthLabel(month) : month;
    applyCollectionSearch(state.collectionReceiptOnly ? search : (token + " " + search), { preserveDraft: true });
    refreshCollectionFilters();
  }));
  content.querySelector("#relaxReceiptFilters")?.addEventListener("click", () => {
    state.collectionChannel = state.collectionReceiptMonth = "";
    refreshCollectionFilters();
  });
  content.querySelector("#showAllReceiptChannels")?.addEventListener("click", () => {
    state.collectionChannel = "";
    refreshCollectionFilters();
  });
  content.querySelector("#showAllReceiptMonths")?.addEventListener("click", () => {
    state.collectionReceiptMonth = "";
    refreshCollectionFilters();
  });
  content.querySelector("#clearCollectionFilters")?.addEventListener("click", event => {
    Object.assign(state, MiniProgramData.resetCollectionFilters(state));
    refreshCollectionFilters(event.detail === 0 ? "#collectionSearch" : "");
  });
  content.querySelector("#manageCategories")?.addEventListener("click", openCategoryManager);
  observeCollectionCovers();
  scheduleCoverWarmup();
  if (pendingCoverAuditResult) {
    const result = pendingCoverAuditResult;
    pendingCoverAuditResult = null;
    showCollectionCoverResult(result);
  }
}

function observeCollectionCovers() {
  const deferred = content.querySelectorAll("img[data-cover-src]");
  const start = image => {
    const url = image.dataset.coverSrc;
    delete image.dataset.coverSrc;
    image.src = url;
    markCollectionCoverLoaded(image);
  };
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected || !target.dataset.coverSrc) continue;
        observer.unobserve(target);
        start(target);
      }
    }, { root: content, rootMargin: "240px 0px" });
    collectionCoverObserver = observer;
    for (const image of deferred) observer.observe(image);
  } else {
    for (const image of deferred) start(image);
  }
  for (const image of content.querySelectorAll("img[data-record-image][src]")) markCollectionCoverLoaded(image);
}

function scheduleCoverWarmup() {
  if (!navigator.serviceWorker?.controller || coverWarmScheduled) return;
  coverWarmScheduled = true;
  const warm = () => {
    coverWarmScheduled = false;
    const worker = navigator.serviceWorker.controller;
    if (!worker || state.route !== "collection") return;
    const sources = new Set();
    for (const record of state.records) {
      const image = getRecordImage(record);
      if (!image || image.startsWith("data:") || image.startsWith("blob:")) continue;
      try {
        const url = new URL(image, document.baseURI);
        if (url.origin === location.origin && !warmedCoverSources.has(url.href)) sources.add(url.href);
      } catch {}
    }
    if (sources.size) {
      worker.postMessage({ type: "warm-collection-covers", urls: [...sources] });
      for (const url of sources) warmedCoverSources.add(url);
    }
  };
  if ("requestIdleCallback" in window) window.requestIdleCallback(warm, { timeout: 1500 });
  else window.setTimeout(warm, 500);
}

function coverRetryUrl(image) {
  if (!navigator.serviceWorker?.controller) return image;
  try {
    const url = new URL(image, document.baseURI);
    if (url.protocol === "https:" || (url.protocol === "http:" && location.protocol === "http:")) {
      // Preserve the exact encoding of an external provider's signed query.
      url.search += `${url.search ? "&" : "?"}${COVER_RETRY_PARAMETER}=${Date.now()}`;
      return url.href;
    }
  } catch {}
  return image;
}

function retryCollectionCovers() {
  for (const [id, image] of state.failedCovers) {
    state.coverRetries.set(id, { image, url: coverRetryUrl(image), attempt: "retry" });
  }
  state.failedCovers.clear();
}

function reportExternalCover(image, type) {
  const worker = navigator.serviceWorker?.controller;
  const source = image.currentSrc || image.src;
  if (!worker || !/^https?:\/\//i.test(source)) return;
  try {
    if (new URL(source).origin !== location.origin) worker.postMessage({ type, url: source });
  } catch {}
}

function collectionCoverProgress() {
  return `正在检查封面 ${coverAudit.checked}/${coverAudit.total}`;
}

function showCollectionCoverResult({ total, available, restored, failed, missing, removed, writeFailed }) {
  const summary = `已检查 ${total} 张 · ${available} 张可显示${restored ? `（补回 ${restored} 张）` : ""} · ${failed} 张加载失败 · ${missing} 张未找到原图${removed ? ` · ${removed} 张已手动移除` : ""}${writeFailed ? " · 补回结果本次可用，保存失败" : ""}`;
  const dialog = document.createElement("dialog");
  dialog.className = "savings-dialog cover-check-dialog";
  dialog.setAttribute("aria-labelledby", "collectionCoverResultTitle");
  dialog.setAttribute("aria-describedby", "collectionCoverResultSummary");
  dialog.innerHTML = `<form method="dialog"><h2 id="collectionCoverResultTitle" tabindex="-1" autofocus>封面检查完成</h2><p id="collectionCoverResultSummary">${escapeHtml(summary)}</p><div><button type="submit">确定</button></div></form>`;
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  shell.append(dialog);
  dialog.showModal();
}

function probeCollectionCover(url) {
  return new Promise(resolve => {
    const image = new Image();
    const finish = loaded => {
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      reportExternalCover(image, loaded ? "collection-cover-rendered" : "collection-cover-failed");
      if (!loaded) image.removeAttribute("src");
      resolve(loaded);
    };
    const timeout = window.setTimeout(() => finish(false), 8000);
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    image.src = url;
  });
}

async function checkCollectionCover(url, previouslyFailed = false) {
  const canRetry = navigator.onLine && !/^(data|blob):/i.test(url);
  const initial = canRetry && previouslyFailed ? coverRetryUrl(url) : url;
  if (await probeCollectionCover(initial)) return true;
  if (!canRetry) return false;
  await new Promise(resolve => window.setTimeout(resolve, 200));
  return probeCollectionCover(coverRetryUrl(url));
}

async function previousCollectionCovers() {
  const sources = new Map();
  const add = (id, ...values) => {
    const entry = sources.get(String(id)) || new Set();
    for (const value of values) {
      const url = normalizeAssetUrl(value || "");
      if (url) entry.add(url);
    }
    if (entry.size) sources.set(String(id), entry);
  };
  const addRecords = records => {
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (record?.id != null) add(record.id, record.imageUrl, record.catalogCoverImage);
    }
  };
  const snapshots = await Promise.allSettled(operationStore.backups.map(entry => operationStore.getState(entry.id)));
  for (const result of snapshots) if (result.status === "fulfilled") addRecords(result.value?.snapshot?.records);
  for (const entry of getLegacyFullBackups()) addRecords(safeParse(entry?.payload, null)?.records);
  for (const entry of getCollectionBackups()) addRecords(safeParse(entry?.payload, null));

  try {
    const { operationLogs, operationAssets } = await operationStore.all();
    const assets = new Map(operationAssets.map(asset => [asset.id, asset.src]));
    const coverAsset = value => assets.get(value?.assetId);
    const logs = operationLogs.filter(event => event.module === "collection" && event.entityId)
      .sort((a, b) => (b.sequence || 0) - (a.sequence || 0) || String(b.occurredAt).localeCompare(String(a.occurredAt)));
    for (const event of logs) add(event.entityId, coverAsset(event.after?.封面), coverAsset(event.before?.封面));
  } catch {}
  return sources;
}

async function checkAllCollectionCovers() {
  if (!state.records.length) return showToast("当前没有收藏可检查");
  if (coverAudit) return navigate("collection");
  pendingCoverAuditResult = null;
  const records = state.records.slice();
  coverAudit = { total: records.length, checked: 0, available: 0, restored: 0, failed: 0, missing: 0, removed: 0 };
  navigate("collection");
  let previous;
  const changes = new Map();
  let nextIndex = 0;
  const advance = () => {
    coverAudit.checked++;
    const status = content.querySelector("#collectionCoverStatus");
    if (status) status.textContent = collectionCoverProgress();
  };
  const checkNext = async () => {
    while (nextIndex < records.length) {
      const record = records[nextIndex++];
      if (record.coverRemoved === true) {
        coverAudit.removed++;
        advance();
        continue;
      }
      const id = String(record.id);
      const original = normalizeAssetUrl(record.imageUrl || "");
      const alternate = normalizeAssetUrl(record.catalogCoverImage || "");
      const displayed = getRecordImage(record);
      const known = new Set([original, displayed, alternate].filter(Boolean));
      let usable = "";
      for (const url of known) {
        if (await checkCollectionCover(url, state.failedCovers.get(id) === url)) { usable = url; break; }
      }
      if (!usable) {
        previous ??= previousCollectionCovers().catch(() => new Map());
        for (const url of (await previous).get(id) || []) {
          if (known.has(url)) continue;
          known.add(url);
          if (await checkCollectionCover(url)) { usable = url; break; }
        }
      }
      const live = state.records.find(row => String(row.id) === id);
      if (live && live.coverRemoved !== true && normalizeAssetUrl(live.imageUrl || "") === original && normalizeAssetUrl(live.catalogCoverImage || "") === alternate) {
        if (usable) {
          state.failedCovers.delete(id);
          state.coverRetries.delete(id);
          if (usable !== (original || alternate) && usable !== displayed) {
            const entry = { id, original, alternate, url: usable };
            recoveredCollectionCovers.set(id, entry);
            changes.set(id, entry);
          } else if (usable === (original || alternate) && recoveredCollectionCovers.delete(id)) {
            changes.set(id, { id, original, alternate, url: "" });
          }
        }
      }
      if (usable) {
        coverAudit.available++;
        if (usable !== displayed) coverAudit.restored++;
      } else if (known.size) {
        coverAudit.failed++;
      } else {
        coverAudit.missing++;
      }
      advance();
    }
  };
  await Promise.all(Array.from({ length: Math.min(records.length, 4) }, checkNext));
  if (changes.size) {
    try { await operationStore.saveRecoveredCovers([...changes.values()]); }
    catch { coverAudit.writeFailed = true; }
  }
  pendingCoverAuditResult = coverAudit;
  coverAudit = null;
  if (state.route === "collection") {
    const scrollTop = content.scrollTop;
    render();
    content.scrollTop = scrollTop;
  } else {
    showToast("封面检查完成，返回收藏查看结果");
  }
}

function changeLifePeriod(changes, trigger) {
  if (Object.entries(changes).every(([key, value]) => state[key] === value)) return;
  const restoreFocus = trigger?.matches(":focus-visible");
  Object.assign(state, changes, { lifeLimit: 40 });
  if (state.lifePeriod === "month" && state.lifeYear === "all") state.lifeYear = businessYear();
  render();
  if (restoreFocus) {
    const target = trigger.id ? "#" + trigger.id : "[data-life-period].active";
    content.querySelector(target)?.focus({ preventScroll: true });
  }
  rememberRouteState();
}

function bindLifePeriod(root) {
  root.querySelectorAll("[data-life-period]").forEach(button => button.addEventListener("click", () => {
    changeLifePeriod({ lifePeriod: button.dataset.lifePeriod }, button);
  }));
  root.querySelector("#lifeMonthSelect")?.addEventListener("change", event => {
    changeLifePeriod({ lifeMonth: Number(event.target.value) }, event.target);
  });
}

function bindLifeEvents() {
  content.querySelector("#lifeYearSelect")?.addEventListener("change", event => {
    changeLifePeriod({ lifeYear: selectedYearValue(event.target.value) }, event.target);
  });
  const summary = content.querySelector("#lifeSummary");
  // The home activity drill-down has the same cards but no category toolbar.
  if (!summary) return bindExpenseCards(content);
  bindLifePeriod(summary);
  const search = content.querySelector("#lifeSearch");
  const results = content.querySelector("#lifeExpenseResults");
  const segment = content.querySelector("#lifeSegment");
  const categories = segment.querySelectorAll("[data-life-category]");
  let periods;
  const updateResults = (changeSummary = false) => {
    if (!results.isConnected) return;
    const anchor = segment.getBoundingClientRect().top;
    // Keep enough space to hold the filters still when a long list becomes empty.
    const space = content.getBoundingClientRect().bottom - results.getBoundingClientRect().top;
    results.style.minHeight = content.scrollTop > 0 ? Math.max(0, Math.min(content.clientHeight, space)) + "px" : "";
    periods ??= lifeExpensePeriods();
    if (changeSummary) {
      summary.innerHTML = lifeSummary(periods);
      bindLifePeriod(summary);
      bindStatementButtons(summary);
    }
    results.innerHTML = lifeExpenseResults(periods);
    bindExpenseCards(results);
    window.lucide?.createIcons?.({ root: results });
    const offset = segment.getBoundingClientRect().top - anchor;
    if (offset) content.scrollBy({ top: offset, behavior: "instant" });
  };
  const updateSearch = event => {
    state.lifeSearch = event.target.value;
    state.lifeLimit = 40;
    clearTimeout(bindLifeEvents.searchTimer);
    if (!event.isComposing) bindLifeEvents.searchTimer = setTimeout(() => {
      if (!results.isConnected) return;
      updateResults();
      // The browser may already have captured reload state by the time pagehide fires.
      rememberRouteState();
    }, 160);
  };
  search.addEventListener("input", updateSearch);
  search.addEventListener("compositionend", updateSearch);
  results.addEventListener("click", event => {
    if (event.target.closest("[data-all-life-categories]")) {
      const all = segment.querySelector('[data-life-category="全部"]');
      all.click();
      all.focus({ preventScroll: true });
    } else if (event.target.closest("[data-clear-life-search]")) {
      clearTimeout(bindLifeEvents.searchTimer);
      search.value = state.lifeSearch = "";
      state.lifeLimit = 40;
      updateResults();
      rememberRouteState();
      if (event.detail === 0) search.focus({ preventScroll: true });
    }
  });
  categories.forEach(button => button.addEventListener("click", () => {
    const next = button.dataset.lifeCategory;
    if (state.lifeCategory === next) return;
    clearTimeout(bindLifeEvents.searchTimer);
    const wasCollection = state.lifeCategory === "收藏";
    state.lifeCategory = next;
    state.lifeLimit = 40;
    categories.forEach(item => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-pressed", String(item === button));
    });
    updateResults(wasCollection !== (next === "收藏"));
    rememberRouteState();
  }));
  bindExpenseCards(results);
}

function bindExpenseCards(results) {
  results.querySelector("[data-load-rows]:not([data-load-rows=activity])")?.addEventListener("click", event => {
    const life = event.currentTarget.dataset.loadRows === "life";
    if (life) state.lifeLimit = (state.lifeLimit || 40) + 40;
    else state.ledger.limit = (state.ledger.limit || 40) + 40;
    const list = content.querySelector(life ? "#lifeExpenseResults" : "#ledgerRows");
    const top = content.scrollTop;
    const offset = list.querySelectorAll(listRowSelector).length;
    list.innerHTML = life ? lifeExpenseResults(lifeExpensePeriods()) : collectionLedgerRows(collectionLedgerPeriod().rows);
    bindExpenseCards(list);
    window.lucide?.createIcons?.({ root: list });
    content.scrollTo({ top, behavior: "instant" });
    if (!event.detail) focusNextPage(list, offset);
    rememberRouteState();
  });
  results.querySelectorAll("[data-expense-id]").forEach((card) => {
    bindListRow(card, listFocus => {
      if (card.dataset.expenseSource === "buyer") {
        navigate("buyer-order-detail", { listFocus, id: card.dataset.sourceId });
      } else if (card.dataset.expenseSource === "collection") {
        navigate("record-detail", { listFocus, id: card.dataset.sourceId, kind: "collection", focus: card.dataset.expenseId });
      } else {
        navigate("life-add", { listFocus, editingId: card.dataset.expenseId });
      }
    });
    const jump = card.querySelector("[data-profit-month]");
    jump?.addEventListener("click", event => {
      const key = jump.dataset.profitMonth;
      const [year, month] = key.split("-").map(Number);
      const id = card.dataset.sourceId;
      const suffix = id.slice(-6).toLowerCase();
      const shared = state.buyerOrders.some(order => order.id !== id && order.id.toLowerCase().endsWith(suffix));
      navigate("collection-ledger", { month: key, focus: card.dataset.expenseId,
        ledger: { year, month, period: "month", filter: "profit", source: "buyer", search: "#" + (shared ? id : suffix), limit: 40 } });
      const target = content.querySelector("#ledgerRows .ledger-focused");
      target?.scrollIntoView({ block: "nearest", behavior: "instant" });
      if (event.detail === 0) target?.querySelector(".buyer-card-open")?.focus({ preventScroll: true });
      rememberRouteState();
    });
  });
}

function bindSavingsEvents() {
  const planAtRender = state.savingsMonth > renderedSavingsMonth;
  scheduleSavingsMonthRefresh();
  const salaryInput = content.querySelector("#savingsSalary");
  const actualInput = content.querySelector("#savingsActual");
  const noteInput = content.querySelector("#savingsNote");
  const estimateElement = content.querySelector("#savingsEstimate");
  const hintElement = content.querySelector("#savingsChangeHint");
  const currentData = savingsMonthData();
  const displayed = savingsEditor();
  const previousActual = displayed.posted;

  const latestEditor = () => {
    const latest = savingsEditor(displayed.month);
    if (displayed.month === state.savingsMonth && MiniOperation.equal(latest.current, displayed.current) && latest.posted === previousActual
      && MiniOperation.equal(savingsMonthData(), currentData)) return latest;
    render();
    showToast("月度账本已更新，请核对最新数据");
    return null;
  };
  const review = content.querySelector("#savingsDraftReview");
  if (review) {
    const picks = [...review.querySelectorAll("[data-savings-draft-field]")];
    const apply = review.querySelector("#applySavingsDraftReview");
    review.addEventListener("change", () => { apply.disabled = picks.some(select => !select.value); });
    apply.addEventListener("click", () => {
      if (picks.some(select => !select.value) || !latestEditor()) return;
      const draft = savingsDrafts.get(displayed.month);
      for (const select of picks) {
        const field = select.dataset.savingsDraftField;
        if (select.value === "current") delete draft.values[field];
        draft.base[field] = displayed.current[field];
        if (field === "actual") draft.posted = previousActual;
      }
      draft.editing = Boolean(currentData.confirmed);
      persistSavingsDrafts();
      render();
    });
  }

  const recordsPanel = content.querySelector(".savings-records");
  recordsPanel?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-savings-record-view]");
    if (!button || state.savingsRecordView === button.dataset.savingsRecordView) return;
    state.savingsRecordView = button.dataset.savingsRecordView;
    recordsPanel.innerHTML = savingsRecordsMarkup();
    recordsPanel.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    window.lucide?.createIcons?.({ root: recordsPanel });
  });

  const inputNumber = (input) => {
    if (!input?.validity.valid || input.value === "") return null;
    const value = Number(input.value);
    return Number.isFinite(value) ? value : null;
  };

  const updateDraft = () => {
    const salary = inputNumber(salaryInput);
    const estimate = salary == null || !MiniProgramData.isCentAmount(salaryInput.value) ? null : salary - savingsExpenseTotal();
    if (estimateElement) estimateElement.textContent = savingsMoney(estimate);
    const outlook = content.querySelector("[data-outlook-estimate]");
    if (outlook) {
      outlook.textContent = outlookEstimate(estimate, Number(outlook.dataset.outlookEstimate));
      outlook.hidden = estimate == null;
    }
    if (!hintElement || (currentData.confirmed && !state.savingsEditing)) return;
    if (futureSavingsMonth(displayed.month) && previousActual == null) {
      hintElement.textContent = actualInput.value ? "请清空未来月份草稿中的实际储蓄，再保存计划。" : "未来月份仅保存计划，不计入当前存款。";
      return;
    }
    if (!actualInput.validity.valid || actualInput.value && !MiniProgramData.isCentAmount(actualInput.value)) {
      hintElement.textContent = "请填写有效的实际储蓄金额，最多保留两位小数。";
      hintElement.className = "savings-change-hint";
      return;
    }
    const actual = inputNumber(actualInput);
    const delta = MiniProgramData.savingsActualDelta(previousActual, actual);
    if (actual == null) {
      hintElement.textContent = previousActual == null ? "未填写实际储蓄时，只保存测算，不改变当前存款。" : "清空后保存，将从当前存款中撤回原入账金额。";
      hintElement.className = "savings-change-hint";
    } else if (delta === 0 && previousActual != null) {
      hintElement.textContent = "与已入账金额相同，当前存款不会变化。";
      hintElement.className = "savings-change-hint";
    } else {
      hintElement.textContent = `确认后，当前存款将${delta >= 0 ? "增加" : "减少"} ${savingsMoney(Math.abs(delta))}。`;
      hintElement.className = `savings-change-hint ${delta >= 0 ? "positive" : "negative"}`;
    }
  };

  for (const [field, input] of Object.entries({ salary: salaryInput, actual: actualInput, note: noteInput })) {
    input?.addEventListener("input", () => {
      if (input.readOnly) return;
      const draft = savingsDrafts.get(displayed.month) || { base: {}, posted: previousActual, values: {} };
      if (comparableSavingsField(field, input.value) === comparableSavingsField(field, displayed.current[field])) delete draft.values[field];
      else {
        draft.base[field] = displayed.current[field];
        draft.values[field] = input.value;
        if (field === "actual") draft.posted = previousActual;
      }
      draft.editing = state.savingsEditing;
      savingsDrafts.set(displayed.month, draft);
      persistSavingsDrafts();
      const status = savingsMonthStatus(savingsEditor(displayed.month));
      const badge = content.querySelector(".savings-status");
      badge.textContent = status;
      badge.classList.toggle("confirmed", currentData.confirmed && status !== "草稿");
      updateDraft();
    });
  }
  if (savingsDrafts.has(state.savingsMonth) || !currentData.confirmed && previousActual != null) updateDraft();

  const monthsDialog = content.querySelector("#savingsMonths");
  const selectMonth = (month, focusSelector) => {
    if (!MiniInvestment.dateValue(`${month}-01`)) return;
    monthsDialog.close();
    if (month !== state.savingsMonth) {
      state.savingsMonth = month;
      state.savingsEditing = false;
      render({ keepScroll: true });
      rememberRouteState();
    }
    if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
  };
  for (const [selector, step] of [["#savingsPrevMonth", -1], ["#savingsNextMonth", 1]]) {
    content.querySelector(selector)?.addEventListener("click", event => {
      selectMonth(MiniInvestment.shiftMonth(state.savingsMonth, step), event.detail === 0 ? selector : "");
    });
  }
  let calendarYear;
  const showYear = year => {
    calendarYear = year;
    monthsDialog.querySelector("#savingsCalendarYear").textContent = year + " 年";
    monthsDialog.querySelector('[data-year-step="-1"]').disabled = year <= 1;
    monthsDialog.querySelector('[data-year-step="1"]').disabled = year >= 9999;
    monthsDialog.querySelector(".savings-month-grid").innerHTML = savingsCalendar(year);
  };
  content.querySelector("#openSavingsMonths")?.addEventListener("click", () => {
    showYear(Number(state.savingsMonth.slice(0, 4)));
    monthsDialog.showModal();
  });
  monthsDialog.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-close-months")) monthsDialog.close();
    if (button.dataset.yearStep) showYear(calendarYear + Number(button.dataset.yearStep));
    const month = button.hasAttribute("data-current-month") ? MiniInvestment.today().slice(0, 7) : button.dataset.savingsMonth;
    if (month) selectMonth(month, event.detail === 0 ? "#openSavingsMonths" : "");
  });
  content.querySelector("#savingsMonthInput")?.addEventListener("change", event => {
    selectMonth(event.target.value, "#openSavingsMonths");
    event.target.value = state.savingsMonth;
  });

  const editDialog = content.querySelector("#savingsEditDialog");
  content.querySelector("#saveSavingsMonth")?.addEventListener("click", async () => {
    if (planAtRender !== futureSavingsMonth(displayed.month)) {
      render();
      return showToast("月份已切换，请核对后再保存");
    }
    const latest = latestEditor();
    if (!latest) return;
    if (Object.keys(latest.conflicts).length) return showToast("请先核对储蓄草稿");
    if (currentData.confirmed && !state.savingsEditing) {
      editDialog?.showModal();
      return;
    }

    if (!salaryInput.validity.valid) {
      salaryInput.focus();
      return showToast("请填写有效的工资金额，最多保留两位小数");
    }
    if (!actualInput.validity.valid) {
      actualInput.focus();
      return showToast("请填写有效的实际储蓄金额，最多保留两位小数");
    }
    const salary = inputNumber(salaryInput);
    const actual = inputNumber(actualInput);
    const future = futureSavingsMonth(displayed.month);
    // Existing posted amounts may be retained or reversed, never silently rewritten.
    if (future && actual != null && actual !== previousActual) {
      actualInput.focus();
      return showToast("未来月份只能保存计划，请清空实际储蓄");
    }
    const planOnly = future && actual == null;
    if (salary == null || salary < 0) {
      salaryInput?.focus();
      showToast("请先填写本月工资收入");
      return;
    }
    if (!MiniProgramData.isCentAmount(salaryInput.value) || actual != null && !MiniProgramData.isCentAmount(actualInput.value)) {
      return showToast("工资或储蓄金额超出可精确记录的范围");
    }

    if ((currentData.confirmed || planOnly) && MiniOperation.equal({ salary: currentData.salary, actual: currentData.actual ?? null, note: currentData.note || "" }, { salary, actual, note: String(noteInput?.value || "").trim().slice(0, 60) })) return showToast("内容没有变化");
    const previousSavings = structuredClone(state.savings);
    const delta = MiniProgramData.savingsActualDelta(previousActual, actual);
    const wasConfirmed = Boolean(currentData.confirmed);
    const adjustingPostedAmount = wasConfirmed || previousActual != null && previousActual !== 0;
    const createdAt = new Date().toISOString();
    const balanceBefore = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
    try { MiniProgramData.validateSavingsChange(balanceBefore, delta); }
    catch (error) { return showToast(error.message); }
    const nextData = {
      salary,
      actual,
      note: String(noteInput?.value || "").trim().slice(0, 60),
      confirmed: !planOnly,
      confirmedAt: planOnly ? "" : createdAt,
    };
    if (delta !== 0) {
      const id = `transaction-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      state.savings.transactions.push({
        id,
        operationId: id,
        type: adjustingPostedAmount ? "monthly_adjustment" : "monthly_saving",
        month: state.savingsMonth,
        title: adjustingPostedAmount ? `${savingsShortMonth()}储蓄修正` : `${savingsShortMonth()}实际储蓄`,
        amount: delta,
        note: adjustingPostedAmount ? `实际储蓄由 ${savingsMoney(previousActual)} 修改为 ${savingsMoney(actual)}` : nextData.note || "月度记录首次确认",
        createdAt,
      });
    }
    state.savings.currentBalance = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
    state.savings.months[state.savingsMonth] = nextData;
    state.savings.logs.unshift({
      id: `savings-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type: wasConfirmed ? "edit" : "month",
      month: state.savingsMonth,
      title: planOnly ? `${savingsShortMonth()}储蓄计划已保存` : wasConfirmed ? `${savingsShortMonth()}记录已修改` : `${savingsShortMonth()}记录已确认`,
      estimated: salary - savingsExpenseTotal(),
      actual,
      balance: state.savings.currentBalance,
      balanceBefore,
      balanceAfter: state.savings.currentBalance,
      note: nextData.note,
      createdAt,
    });
    if (!await saveSavingsData(planOnly ? "保存储蓄计划" : wasConfirmed ? "修改月度储蓄记录" : "确认月度储蓄记录")) {
      state.savings = previousSavings;
      return;
    }
    savingsDrafts.delete(displayed.month);
    persistSavingsDrafts();
    state.savingsEditing = false;
    showToast(planOnly ? "储蓄计划已保存" : wasConfirmed ? "修改已保存并记录日志" : "本月记录已确认并锁定");
    render();
  });

  content.querySelector("#confirmSavingsEdit")?.addEventListener("click", (event) => {
    event.preventDefault();
    state.savingsEditing = true;
    editDialog?.close();
    render();
    content.querySelector("#savingsSalary")?.focus();
  });
  content.querySelector("#cancelSavingsEdit")?.addEventListener("click", () => {
    savingsDrafts.delete(displayed.month);
    persistSavingsDrafts();
    state.savingsEditing = false;
    showToast("已取消编辑");
    render();
  });

  const balanceDialog = content.querySelector("#savingsBalanceDialog");
  const balanceForm = content.querySelector("#savingsBalanceForm");
  content.querySelector("#adjustSavingsBalance")?.addEventListener("click", () => {
    balanceForm.reset();
    balanceForm.elements.balance.value = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
    balanceDialog.showModal();
  });
  balanceForm?.querySelector('[value="cancel"]').addEventListener("click", () => balanceDialog.close());
  // Enter in a field should never silently cancel or post a balance adjustment.
  balanceForm?.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.target.tagName !== "INPUT") return;
    event.preventDefault();
    if (balanceForm.reportValidity()) balanceForm.querySelector('[value="default"]').focus();
  });
  balanceForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const nextBalance = Number(formData.get("balance"));
    if (!Number.isFinite(nextBalance)) return showToast("请输入正确的存款金额");
    if (!MiniProgramData.isCentAmount(formData.get("balance"))) return showToast("存款金额超出可精确记录的范围");
    const balanceBefore = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
    const delta = MiniProgramData.savingsActualDelta(balanceBefore, nextBalance);
    try { MiniProgramData.validateSavingsChange(balanceBefore, delta); }
    catch (error) { return showToast(error.message); }
    if (!delta) {
      balanceDialog?.close();
      return showToast("金额没有变化");
    }
    const previousSavings = structuredClone(state.savings);
    const createdAt = new Date().toISOString();
    const note = String(formData.get("note") || "").trim().slice(0, 60);
    const id = `transaction-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const isOpeningBalance = state.savings.transactions.length === 0;
    state.savings.transactions.push({
      id,
      operationId: id,
      type: isOpeningBalance ? "opening_balance" : delta > 0 ? "manual_increase" : "manual_decrease",
      month: state.savingsMonth,
      title: isOpeningBalance ? "期初存款" : delta > 0 ? "手动增加存款" : "手动减少存款",
      amount: delta,
      note: note || (isOpeningBalance ? "首次录入当前存款" : "手动校正当前存款"),
      createdAt,
    });
    state.savings.currentBalance = MiniProgramData.savingsLedgerBalance(state.savings.transactions);
    state.savings.logs.unshift({
      id: `savings-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type: "manual",
      month: state.savingsMonth,
      title: "手动调整当前存款",
      estimated: null,
      actual: null,
      balance: state.savings.currentBalance,
      balanceBefore,
      balanceAfter: state.savings.currentBalance,
      note,
      createdAt,
    });
    if (!await saveSavingsData("手动调整当前存款")) {
      state.savings = previousSavings;
      return;
    }
    balanceDialog?.close();
    showToast("当前存款已更新并记录日志");
    render();
  });
}

function formatFileSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function dataUrlByteSize(dataUrl) {
  const base64 = String(dataUrl || "").split(",")[1] || "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
}

function readImageDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("图片读取失败"));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

async function resizeImage(file, maxSide, quality) {
  const source = await readImageDataUrl(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error("图片格式无效"));
    image.onload = () => {
      let width = image.naturalWidth;
      let height = image.naturalHeight;
      if (Math.max(width, height) > maxSide) {
        const ratio = maxSide / Math.max(width, height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d", { alpha: true }).drawImage(image, 0, 0, width, height);
      resolve(canvas.toDataURL("image/webp", quality));
    };
    image.src = source;
  });
}

async function compressImage(file) {
  const firstPass = await resizeImage(file, COMPRESSED_IMAGE_MAX_SIDE, .78);
  const firstPassBytes = dataUrlByteSize(firstPass);
  if (firstPassBytes <= COMPRESSED_IMAGE_MAX_BYTES) return firstPass;
  const adaptiveRatio = Math.sqrt(COMPRESSED_IMAGE_MAX_BYTES / Math.max(1, firstPassBytes));
  const secondSide = Math.max(480, Math.min(960, Math.round(COMPRESSED_IMAGE_MAX_SIDE * adaptiveRatio * .9)));
  return resizeImage(file, secondSide, .56);
}

function bindFormImage(form, { fileId, previewId, noteId, chooseId, clearId, label, onChange }) {
  const picker = form.querySelector(fileId);
  const preview = form.querySelector(previewId);
  const note = form.querySelector(noteId);
  const clear = form.querySelector(clearId);
  // A recovered or catalog cover can be visible without a stored image URL.
  const hasPicture = () => Boolean(form.elements.imageUrl.value || preview.querySelector("img"));
  const reminder = document.createElement("p");
  reminder.className = "upload-reminder";
  reminder.setAttribute("role", "status");
  if (form.picturePending) {
    reminder.textContent = hasPicture()
      ? "新图片未恢复。请重新选择图片，否则保存时会保留原图。"
      : "草稿图片未恢复。请重新选择图片，否则将不带图片保存。";
    preview.parentElement.before(reminder);
  }
  clear.disabled = !hasPicture();
  let revision = 0;
  let pending = false;
  const update = (url, message) => {
    form.picturePending = false;
    reminder.remove();
    clear.disabled = !url;
    form.elements.imageUrl.value = url;
    preview.innerHTML = url ? `<img src="${escapeHtml(normalizeAssetUrl(url))}" alt="${label}预览" />` : `<b>＋</b><span>${label}</span>`;
    note.textContent = message;
  };
  if (Object.hasOwn(form.restoredDraft || {}, "imageUrl") || form.dataset.coverEdit === "removed") {
    const image = form.elements.imageUrl.value;
    update(image, image ? "已恢复图片草稿" : "已恢复移除图片的操作，保存后生效。");
  }
  form.querySelector(chooseId).addEventListener("click", () => picker.click());
  clear.addEventListener("click", () => {
    revision++;
    pending = false;
    update("", "图片已移除，可重新上传。");
    onChange?.("removed");
  });
  picker.addEventListener("change", async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return showToast("请选择 JPG、PNG 或 WebP 图片");
    const request = ++revision;
    const isCurrent = () => form.isConnected && request === revision;
    pending = true;
    clear.disabled = false;
    note.textContent = "正在压缩图片…";
    try {
      const image = await compressImage(file);
      if (!isCurrent()) return;
      update(image, `已从 ${formatFileSize(file.size)} 压缩至 ${formatFileSize(dataUrlByteSize(image))}，保存后写入当前设备。`);
      onChange?.("replaced");
      showToast("图片压缩完成");
    } catch (error) {
      if (isCurrent()) {
        note.textContent = error.message || "图片处理失败";
        showToast(note.textContent);
      }
    } finally {
      if (isCurrent()) {
        pending = false;
        clear.disabled = !hasPicture();
      }
    }
  });
  return () => pending;
}

function bindAddEvents() {
  const form = content.querySelector("#collectionForm");
  if (!form) return;
  form.querySelector("#copyDeletedCollection")?.addEventListener("click", async () => {
    const confirmed = await WorkspaceDialog.confirm({
      title: "另存为新收藏", message: "将使用草稿新建一条收藏。请核对资料和付款金额，再点击保存。", confirmText: "继续另存",
    });
    if (!confirmed || !form.isConnected) return;
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    params.delete("edit");
    history.replaceState({ ...history.state, editingId: "", copyCollectionDraft: true }, "", `#/add${params.size ? `?${params}` : ""}`);
    render();
  });
  let coverEdit = form.dataset.coverEdit || "";
  const imagePending = bindFormImage(form, {
    fileId: "#imageFile", previewId: "#imagePreview", noteId: "#uploadNote", chooseId: "#chooseImage", clearId: "#clearImage",
    label: "产品图", onChange: change => { coverEdit = change; form.dataset.coverEdit = change; },
  });
  const editing = state.records.find((record) => String(record.id) === String(state.editingId));
  const wasPreorder = MiniInvestment.isPreorder(editing);
  content.querySelectorAll("[data-quick-category]").forEach(button => button.classList.toggle("active", button.dataset.quickCategory === form.elements.category.value));
  content.querySelectorAll("[data-quick-category]").forEach((button) => button.addEventListener("click", () => {
    form.elements.category.value = button.dataset.quickCategory;
    content.querySelectorAll("[data-quick-category]").forEach((item) => item.classList.toggle("active", item === button));
  }));

  form.querySelectorAll("[data-plan-toggle]").forEach(button => {
    const field = button.closest("[data-preorder-plan]");
    const mode = field.querySelector('[name$="Mode"]');
    const showMode = () => {
      const quarter = mode.value === "quarter";
      field.querySelector("[data-antd-date-picker]:not([data-picker])").hidden = quarter;
      field.querySelector('[data-picker="quarter"]').hidden = !quarter;
      button.textContent = quarter ? "⇄ 按具体日期" : "⇄ 按季度";
    };
    showMode();
    button.addEventListener("click", () => { mode.value = mode.value === "quarter" ? "date" : "quarter"; showMode(); });
  });

  let paymentDateEdited = Object.hasOwn(form.restoredDraft || {}, "initialPaymentDate");
  const confirmedPreorderSale = MiniInvestment.latestPreorderSale(editing)?.status === "confirmed";
  const syncPreorderControls = () => {
    const isPreorder = form.elements.status.value === "预定中";
    const showPreorder = isPreorder || wasPreorder;
    const pricePending = form.elements.pricePending.value === "true";
    const priceInput = form.elements.price;
    const priceToggle = form.querySelector("#togglePricePending");
    const settlement = MiniInvestment.settlementEntry(editing);
    form.querySelector("#preorderFields").hidden = !showPreorder;
    form.querySelector("#collectionPriceLabel").textContent = showPreorder ? "商品总价（人民币）" : "总价（人民币）";
    form.elements.preorderChannel.required = isPreorder && !wasPreorder;
    priceToggle.hidden = showPreorder && !editing?.pricePending;
    priceToggle.classList.toggle("active", pricePending);
    priceToggle.textContent = pricePending ? "填写商品总价" : "设为待定";
    const paidInFull = editing?.payments?.some(entry => entry.type === "purchase" && entry.actualDateRecorded);
    priceInput.readOnly = pricePending || Boolean(settlement || paidInFull);
    priceInput.required = isPreorder && !pricePending;
    priceInput.placeholder = pricePending ? "待定" : "0";

    const total = pricePending ? null : MiniInvestment.cents(priceInput.value, true);
    let paid = editing ? MiniInvestment.paidCents(editing) : 0;
    if (!editing) {
      const isPaid = isPreorder && form.elements.paymentStatus.value === "paid";
      const isDeposit = isPaid && form.elements.paymentMethod.value === "deposit";
      const paymentDate = form.elements.initialPaymentDate;
      form.querySelector("#preorderPaymentMethod").hidden = !isPaid;
      form.querySelector("#preorderInitialPayment").hidden = !isPaid;
      form.querySelector("#preorderDeposit").hidden = !isDeposit;
      form.elements.depositAmount.required = isDeposit;
      form.elements.depositAmount.disabled = !isDeposit;
      paymentDate.required = isPaid;
      paymentDate.disabled = !isPaid;
      if (!paymentDateEdited) paymentDate.value = form.elements.date.value || todayValue();
      paid = isDeposit ? MiniInvestment.cents(form.elements.depositAmount.value) : isPaid ? total ?? 0 : 0;
    }
    const due = settlement ? 0 : total == null ? null : Math.max(0, total - paid);
    const formattedDue = due == null ? "金额待确认" : "¥" + formatMoney(due / 100);
    form.querySelector("#preorderMoneyPreview").textContent = (editing ? "累计实付" : "本次计入投入") + " ¥" + formatMoney(paid / 100) + " · 剩余待补 " + formattedDue;
  };

  const selectStatus = status => {
    const isSold = status === "已卖出";
    if (status === "预定中" && !wasPreorder && form.elements.pricePending.value === "true") {
      form.elements.pricePending.value = "false";
      form.elements.price.value = form.elements.price.dataset.lastKnownPrice || "";
    }
    form.elements.status.value = status;
    content.querySelectorAll("[data-form-status]").forEach(button => button.classList.toggle("active", button.dataset.formStatus === status));
    content.querySelectorAll("[data-sale-status]").forEach(button => button.classList.toggle("active", button.dataset.saleStatus === status));
    content.querySelector("#saleEditor").hidden = Boolean(editing && buyerSale(editing)) || confirmedPreorderSale || !isSold && (!editing || status === "预定中");
    content.querySelector("#saleFields").hidden = !isSold;
    for (const input of [form.elements.soldPrice, form.elements.soldDate]) {
      input.required = isSold && !confirmedPreorderSale && (input.name !== "soldDate" || editing?.status !== "已卖出");
      input.disabled = !isSold || confirmedPreorderSale;
    }
    syncPreorderControls();
  };
  content.querySelectorAll("[data-form-status], [data-sale-status]").forEach(button => {
    button.addEventListener("click", () => selectStatus(button.dataset.formStatus || button.dataset.saleStatus));
  });

  content.querySelector("#togglePricePending")?.addEventListener("click", () => {
    const priceInput = form.elements.price;
    const isPending = form.elements.pricePending.value === "true";
    if (isPending) {
      form.elements.pricePending.value = "false";
      priceInput.value = priceInput.dataset.lastKnownPrice || "";
      syncPreorderControls();
      priceInput.focus();
    } else {
      priceInput.dataset.lastKnownPrice = priceInput.value;
      priceInput.value = "";
      form.elements.pricePending.value = "true";
      syncPreorderControls();
    }
  });
  for (const name of ["price", "depositAmount"]) form.elements[name]?.addEventListener("input", syncPreorderControls);
  for (const name of ["paymentStatus", "paymentMethod", "date"]) form.elements[name]?.addEventListener("change", syncPreorderControls);
  form.elements.initialPaymentDate?.addEventListener("input", () => { paymentDateEdited = true; });
  selectStatus(form.elements.status.value);
  bindDraftReview(form);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.draftConflicts) return showToast("请先核对藏品草稿");
    if (imagePending()) return showToast("图片还在压缩，请稍后保存");
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const series = String(data.get("series") || "").trim();
    if (!name || !series) return showToast("请填写藏品名称和厂牌 / 系列");
    const existing = state.records.find((record) => String(record.id) === String(state.editingId));
    if (state.editingId && !existing) return showToast("找不到要修改的藏品，请返回列表重试");
    const status = String(data.get("status") || "已入库");
    if (existing && linkedBuyers(existing).length && existing.status !== "已卖出" && status === "已卖出") return showToast("买手已占用这批藏品，请到关联订单登记成交或先解除关联");
    if (existing?.archived && existing.status !== "已卖出" && status === "已卖出") return showToast("请先恢复藏品，再登记售出");
    const isPreorder = status === "预定中";
    const hasPreorder = isPreorder || MiniInvestment.isPreorder(existing);
    const pricePending = data.get("pricePending") === "true";
    const priceInput = String(data.get("price") || "");
    const price = pricePending ? null : Number(priceInput || 0);
    const preorderChannel = String(data.get("preorderChannel") || "");
    if (isPreorder && !MiniInvestment.isPreorder(existing) && !preorderChannel) return showToast("请选择预定渠道");
    if (isPreorder && !pricePending && !priceInput) return showToast("请填写商品总价");
    const plan = (key, mode) => hasPreorder && data.get(key + "Mode") === mode ? String(data.get(key + (mode === "quarter" ? "Quarter" : "Date")) || "") : "";
    const saleAmount = confirmedPreorderSale ? existing.soldPrice : Math.max(0, Number(data.get("soldPrice") || 0));
    if (status === "已卖出" && !confirmedPreorderSale && !String(data.get("soldPrice") || "").trim()) return showToast("请填写卖出价格");

    const next = {
      ...(existing || {}),
      id: existing?.id || (crypto.randomUUID?.() || `local-${Date.now()}`),
      name,
      category: String(data.get("category") || "高达模型").trim() || "高达模型",
      series,
      status,
      quantity: Number(data.get("quantity") || 1),
      price,
      pricePending,
      paid: existing ? paidAmount(existing) : isPreorder ? 0 : price || 0,
      soldPrice: status === "已卖出" ? saleAmount : null,
      soldDate: status === "已卖出" ? confirmedPreorderSale ? existing.soldDate : String(data.get("soldDate") || "") : "",
      date: String(data.get("date") || ""),
      purchaseDateUnknown: !data.get("date"),
      expectedMode: "",
      expectedDate: "",
      expectedQuarter: "",
      dueDate: plan("due", "date"),
      dueQuarter: plan("due", "quarter"),
      arrivalDate: plan("arrival", "date"),
      arrivalQuarter: plan("arrival", "quarter"),
      ...(hasPreorder ? { preorderChannel, preorderShop: String(data.get("preorderShop") || "").trim() } : {}),
      note: String(data.get("note") || "").trim(),
      imageUrl: String(data.get("imageUrl") || ""),
      catalogId: existing?.catalogId || "",
    };
    if (coverEdit === "removed" && existing) {
      next.catalogCoverImage = "";
      next.coverRemoved = true;
    } else if (coverEdit === "replaced") {
      delete next.coverRemoved;
    }
    if (coverEdit) delete next.embeddedCover;
    let prepared;
    let correctPurchasePrice;
    try {
      if (next.date && (!MiniInvestment.dateValue(next.date) || next.date > todayValue())) throw new Error("购买日期请选择今天或之前的有效日期");
      const newTotal = MiniInvestment.totalCents(next);
      correctPurchasePrice = !isPreorder && MiniInvestment.canCorrectPurchasePrice(existing) && newTotal != null && newTotal !== MiniInvestment.totalCents(existing);
      const initialPayment = !existing && isPreorder ? {
        method: data.get("paymentStatus") === "paid" ? data.get("paymentMethod") : "unpaid",
        amount: data.get("depositAmount"),
        date: data.get("initialPaymentDate"),
      } : undefined;
      prepared = MiniInvestment.prepareRecord(next, existing, todayValue(), { correctPurchasePrice, initialPayment });
      if (!confirmedPreorderSale && status === "已卖出" && existing?.status !== "已卖出" && (data.get("actualSaleAmount") || data.get("actualSaleDate"))) {
        prepared = collectionLedger.syncSale(prepared, existing);
        const sale = prepared.saleTransactions?.findLast(entry => !collectionLedger.saleClosed(entry));
        if (!sale) throw new Error("找不到本次出售记录，请重新打开藏品");
        prepared = collectionLedger.setReceipt(prepared, sale.id, { amount: data.get("actualSaleAmount"), date: data.get("actualSaleDate") });
      }
      if (correctPurchasePrice) {
        const confirmed = await WorkspaceDialog.confirm({
          title: "更正购买金额",
          message: `将原购买金额从 ¥${formatMoney(MiniInvestment.paidCents(existing) / 100)} 更正为 ¥${formatMoney(newTotal / 100)}，并更新原付款及关联账目。`,
          confirmText: "确认更正",
        });
        if (!confirmed || !form.isConnected) return;
      }
    } catch (error) { return showToast(error.message); }
    const categoryResult = MiniProgramData.ensureCategoryConfig(state.collectionCategories, prepared.category);
    prepared.category = categoryResult.name || "高达模型";
    if (existing && MiniOperation.equal(MiniOperation.collection(existing), MiniOperation.collection(prepared))) return showToast("内容没有变化");
    prepared.updatedAt = new Date().toISOString();
    state.collectionCategories = categoryResult.categories;
    state.records = existing ? state.records.map((record) => String(record.id) === String(existing.id) ? prepared : record) : [prepared, ...state.records];
    const clearRecoveredCoverId = existing && coverEdit ? String(existing.id) : "";
    if (!await saveRecords(existing ? "修改收藏" : "新增收藏", { correctPurchasePrice, clearRecoveredCoverId })) return;
    discardFormDraft(form);
    if (clearRecoveredCoverId) recoveredCollectionCovers.delete(clearRecoveredCoverId);
    if (existing && (coverEdit || getRecordImage(existing) !== getRecordImage(prepared))) {
      const id = String(existing.id);
      state.failedCovers.delete(id);
      state.coverRetries.delete(id);
    }
    state.editingId = "";
    showToast(categoryResult.added
      ? `${existing ? "收藏已更新" : "收藏已保存"}，已创建分类「${categoryResult.name}」`
      : existing ? "收藏已更新" : "收藏已保存");
    if (existing && ["record-detail", "collection-wall"].includes(state.addReturnRoute)) goBack();
    else navigate(state.addReturnRoute === "life" ? "life" : "collection");
  });
  content.querySelector("#deleteRecord")?.addEventListener("click", async () => {
    const existing = state.records.find((record) => String(record.id) === String(state.editingId));
    if (!existing) return;
    const archived = collectionLedger.shouldArchive(existing);
    const stage = preorderStage(existing);
    const pending = stage === "payment" ? "这条预定还有商家尾款，归档后可在预定待办继续登记。"
      : stage === "arrival" ? "这条预定尚未到货，归档后可在预定待办确认到货。" : "";
    const action = archived ? "归档收藏" : "删除收藏";
    const confirmed = await WorkspaceDialog.confirm({
      title: action,
      message: archived ? `归档「${existing.name}」后会保留关联账单和售出记录。${pending ? "\n" + pending : ""}` : `确定删除「${existing.name}」吗？`,
      confirmText: action, danger: !archived,
    });
    if (!confirmed || !form.isConnected) return;
    const updatedAt = new Date(Math.max(Date.now(), (Date.parse(existing.updatedAt) || 0) + 1)).toISOString();
    state.records = archived ? state.records.map(record => record === existing ? { ...record, archived: true, updatedAt } : record) : state.records.filter(record => record !== existing);
    if (!await saveRecords(archived ? "归档收藏" : "删除收藏")) return;
    discardFormDraft(form);
    state.editingId = "";
    showToast(archived ? "收藏已归档，关联账单已保留" : "收藏已删除");
    navigate(state.addReturnRoute === "life" ? "life" : "collection");
  });
}

function bindLifeAddEvents() {
  const form = content.querySelector("#lifeExpenseForm");
  if (!form) return;
  form.querySelector("#copyDeletedExpense")?.addEventListener("click", async () => {
    const confirmed = await WorkspaceDialog.confirm({
      title: "另存为新支出", message: "将使用这份草稿新建一笔支出，可在核对后保存。", confirmText: "继续另存",
    });
    if (!confirmed || !form.isConnected) return;
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    params.delete("edit");
    history.replaceState({ ...history.state, editingExpenseId: "", copyExpenseDraft: true }, "", `#/life-add${params.size ? `?${params}` : ""}`);
    render();
  });
  const link = form.elements.collectionPaymentRef;
  const editLinked = form.querySelector("#editLinkedCollectionPayment");
  const physicalPayments = state.records.flatMap(record => collectionLedger.paymentRows(record)
    .map(row => ({ ...row, recordId: record.id, name: record.name }))).concat(MiniBuyerBackup.paymentRows(state.buyerOrders));
  const payments = collectionLedger.paymentAssociations(physicalPayments);
  // Legacy aliases can resolve an existing voucher, but are not additional purchases.
  const originalIds = new Set(physicalPayments.map(row => row.id));
  const candidates = [...payments.values()].filter(row => originalIds.has(row.id));
  const items = new Map(state.records.map(record => [String(record.id), record]));
  const orders = new Map((state.buyerOrders ?? []).map(order => [order.id, order]));
  const sources = new Map([...payments.values()].map(row => [row.id, row.orderId ? orders.get(row.orderId) : items.get(String(row.recordId))]));
  const preview = form.querySelector("#linkedPaymentPreview");
  const previouslyLinked = state.lifeRecords.find(row => String(row.id) === state.editingExpenseId)?.collectionPaymentRef;
  let selectedLink = form.restoredDraft?.collectionPaymentRef ?? previouslyLinked ?? "";
  const linkStatus = form.querySelector("#manualLinkStatus");
  const matchesBuyerPayment = (row, name, cents, date) => row.orderId && -row.cents === cents && row.date === date
    && row.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase();
  const dateMismatch = (payment, date) => Boolean(date && payment?.dates.some(paid => !date.startsWith(paid)));
  const dateWarning = payment => `支出日期与收藏付款日期 ${payment.dates.map(ledgerDate).join("、")} 不同，关联后按收藏付款日期记账。`;
  const refreshLinkStatus = () => {
    const missing = Boolean(selectedLink) && !payments.has(selectedLink);
    const payment = payments.get(selectedLink);
    const amountMismatch = payment && -payment.cents !== MiniProgramData.currencyCents(form.elements.amount.value);
    const knownSeparate = state.lifeRecords.find(row => String(row.id) === state.editingExpenseId)?.separatePayments;
    const warning = missing ? "原收藏付款无法找到。请选择对应付款，或确认作为独立支出。"
      : amountMismatch ? "关联付款与支出金额不同，请核对。"
      : dateMismatch(payment, form.elements.date.value) ? dateWarning(payment) : !selectedLink && knownSeparate?.length ? "此记录已确认为独立购买" : "";
    linkStatus.hidden = !warning;
    linkStatus.textContent = warning;
    editLinked.hidden = link.disabled || !payment;
    preview.hidden = editLinked.hidden;
    preview.innerHTML = preview.hidden ? "" : paymentPreview(payment, sources.get(payment.id));
    editLinked.textContent = payment?.orderId ? "查看关联的买手订单" : "查看关联的收藏付款";
  };
  const updateLink = () => {
    const amount = MiniProgramData.currencyCents(form.elements.amount.value);
    const options = candidates.filter(row => row.id === selectedLink || (row.orderId
      ? matchesBuyerPayment(row, form.elements.name.value, amount, form.elements.date.value) : -row.cents === amount));
    if (selectedLink && !originalIds.has(selectedLink) && payments.has(selectedLink)) options.unshift(payments.get(selectedLink));
    const missing = selectedLink && !payments.has(selectedLink);
    link.closest("label").hidden = form.elements.category.value !== "收藏" || (!options.length && !missing);
    link.disabled = link.closest("label").hidden;
    const exact = options.some(row => row.date === form.elements.date.value && -row.cents === amount
      && row.name.trim().toLocaleLowerCase() === form.elements.name.value.trim().toLocaleLowerCase());
    link.innerHTML = '<option value="">' + (exact ? "同名同日同额 · 保存时核对" : "作为独立支出") + '</option>'
      + (missing ? `<option value="${escapeHtml(selectedLink)}">保留待核对关联</option>` : "")
      + options.map(row => `<option value="${escapeHtml(row.id)}">${row.orderId && options.length === 1 ? `${row.label} · ` : ""}${escapeHtml(row.name)} · ${escapeHtml(ledgerDate(row.date))} · ${ledgerMoney(-row.cents)}${options.length > 1 ? ` · ${escapeHtml(paymentIdentity(row, sources.get(row.id)).description)}` : ""}</option>`).join("");
    link.value = selectedLink;
    refreshLinkStatus();
  };
  updateLink();
  bindDraftReview(form, value => { selectedLink = value; updateLink(); });
  form.querySelectorAll("[data-life-pick]").forEach(button => button.classList.toggle("active", button.dataset.lifePick === form.elements.category.value));
  form.elements.amount.addEventListener("input", updateLink);
  form.elements.name.addEventListener("input", updateLink);
  form.elements.date.addEventListener("change", updateLink);
  link.addEventListener("change", () => { selectedLink = link.value; refreshLinkStatus(); });
  editLinked.addEventListener("click", () => {
    const row = payments.get(link.value);
    if (row?.orderId) navigate("buyer-order-detail", { id: row.orderId });
    else if (row) navigate("record-detail", { id: row.recordId, kind: "collection", focus: row.id });
  });
  const imagePending = bindFormImage(form, { fileId: "#lifeImageFile", previewId: "#lifeImagePreview", noteId: "#lifeUploadNote", chooseId: "#chooseLifeImage", clearId: "#clearLifeImage", label: "支出图" });
  content.querySelectorAll("[data-life-pick]").forEach((button) => button.addEventListener("click", () => {
    form.elements.category.value = button.dataset.lifePick;
    content.querySelectorAll("[data-life-pick]").forEach((item) => item.classList.toggle("active", item === button));
    updateLink();
  }));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const existing = state.lifeRecords.find((record) => String(record.id) === String(state.editingExpenseId));
    if (state.editingExpenseId && !existing) return showToast("原支出已删除，请确认是否另存为新支出");
    if (form.draftConflicts) return showToast("请先核对支出草稿");
    if (imagePending()) return showToast("图片还在压缩，请稍后保存");
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const category = String(data.get("category") || "").trim();
    const amount = Number(data.get("amount") || 0);
    if (!name) return showToast("请填写支出名称");
    if (!LIFE_EXPENSE_CATEGORIES.includes(category)) return showToast("请选择支出分类");
    if (!Number.isFinite(amount) || amount <= 0) return showToast("请填写正确的支出金额");
    const date = MiniInvestment.dateValue(data.get("date"));
    if (!date) return showToast("请选择有效的支出日期");
    const amountCents = MiniProgramData.currencyCents(amount);
    if (!Number.isSafeInteger(amountCents) || (amountCents > MiniOperation.MAX_NEW_EXPENSE_CENTS && amount !== Number(existing?.amount))) {
      return showToast("支出金额超出可记录范围");
    }
    const next = {
      ...(existing || {}),
      id: existing?.id || (crypto.randomUUID?.() || `expense-${Date.now()}`),
      name,
      category,
      amount,
      date,
      note: String(data.get("note") || "").trim(),
      imageUrl: String(data.get("imageUrl") || ""),
    };
    let paymentRef = category === "收藏" ? String(data.get("collectionPaymentRef") || "") : "";
    const changedPayment = !existing || existing.category !== category || existing.name !== name || existing.date !== date || MiniProgramData.currencyCents(existing.amount) !== amountCents || Boolean(existing.collectionPaymentRef);
    const matches = !paymentRef && category === "收藏" ? candidates.filter(row =>
      -row.cents === amountCents && row.date === date && row.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase()
      && !next.separatePayments?.includes(MiniBuyerBackup.separateKey(row))) : [];
    const duplicates = changedPayment ? matches.filter(row => row.orderId) : [];
    if (matches.length > 1) {
      const choice = await comparePayments(matches, sources);
      if (!choice || !form.isConnected) return;
      if (choice === true) next.separatePayments = [...new Set([...(next.separatePayments || []), ...matches.map(MiniBuyerBackup.separateKey)])];
      else paymentRef = choice.id;
    } else if (duplicates.length) {
      const separate = await WorkspaceDialog.confirm({ title: "已有一笔相同的买手付款",
        message: "名称、金额和日期都相同。可以返回关联买手付款，也可以确认这是另一笔独立支出。",
        cancelText: "返回关联", confirmText: "确认为独立支出" });
      if (!separate || !form.isConnected) { if (link.isConnected) link.focus(); return; }
    }
    if (matches.length <= 1 && existing && category === "收藏" && !paymentRef && !duplicates.length && !existing.collectionPaymentRef) {
      const physical = state.records.flatMap(record => collectionLedger.paymentRows(record)
        .map(row => ({ ...row, recordId: record.id, name: record.name })));
      const conflicts = MiniBuyerBackup.paymentConflicts([...physical, { ...next, type: "manual", cents: -amountCents }]);
      for (const { payment } of conflicts) {
        const choice = await choosePayment(next, payment);
        if (!choice || !form.isConnected) return;
        if (choice === "alternate") { paymentRef = payment.id; break; }
        next.separatePayments = [...(next.separatePayments || []), MiniBuyerBackup.separateKey(payment)];
      }
    }
    if (paymentRef) {
      const match = payments.get(paymentRef);
      const preservesAmounts = paymentRef === existing?.collectionPaymentRef && date === existing.date
        && amountCents === MiniProgramData.currencyCents(existing.amount);
      if ((!match || -match.cents !== amountCents) && !preservesAmounts) {
        return showToast("金额与关联付款不同，请更正原收藏付款，或改为独立支出");
      }
      if (!preservesAmounts && dateMismatch(match, date)) {
        const confirmed = await WorkspaceDialog.confirm({
          title: "保存关联凭证", message: `${dateWarning(match)}确认将这笔支出保存为关联凭证吗？`, confirmText: "保存凭证",
        });
        if (!confirmed || !form.isConnected) return;
      }
      next.collectionPaymentRef = paymentRef;
      if (next.separatePayments) next.separatePayments = [];
    } else if (existing?.collectionPaymentRef) next.collectionPaymentRef = "";
    if (existing && MiniOperation.equal(MiniOperation.life(existing), MiniOperation.life(next))) return showToast("内容没有变化");
    if (existing) state.lifeRecords = state.lifeRecords.map((record) => String(record.id) === String(existing.id) ? next : record);
    else state.lifeRecords.unshift(next);
    if (!await saveLifeRecords(existing ? "修改生活支出" : "新增生活支出", !paymentRef && duplicates.length ? {
      independentBuyerPayment: { id: String(next.id), orders: duplicates.map(row => row.orderId) }
    } : undefined)) return;
    discardFormDraft(form);
    state.editingExpenseId = "";
    showToast(existing ? "支出已更新" : "支出已保存");
    if (existing && history.state?.wanwuParent && ["life", "collection-ledger", "record-detail", "import-result", "buyer-order-detail"].includes(state.addReturnRoute)) {
      state.highlightExpense = String(next.id);
      window.setTimeout(() => { if (state.highlightExpense === String(next.id)) state.highlightExpense = ""; }, 2300);
      goBack();
      return;
    }
    state.lifeYear = Number(next.date.slice(0, 4)) || state.lifeYear;
    state.lifeMonth = Number(next.date.slice(5, 7));
    if (state.lifeCategory !== "全部") state.lifeCategory = next.category;
    state.lifeSearch = "";
    if (existing && ["record-detail", "import-result"].includes(state.addReturnRoute)) goBack();
    else {
      history.replaceState({ wanwuParent: history.state?.wanwuParent }, "", "#/life");
      render();
    }
  });
  content.querySelector("#deleteExpense")?.addEventListener("click", async () => {
    const existing = state.lifeRecords.find((record) => String(record.id) === String(state.editingExpenseId));
    if (!existing) return;
    const confirmed = await WorkspaceDialog.confirm({
      title: "删除生活支出", message: `确定删除「${existing.name}」吗？`, confirmText: "删除支出", danger: true,
    });
    if (!confirmed || !form.isConnected) return;
    state.lifeRecords = state.lifeRecords.filter((record) => String(record.id) !== String(existing.id));
    if (!await saveLifeRecords("删除生活支出")) return;
    discardFormDraft(form);
    state.editingExpenseId = "";
    showToast("支出已删除");
    if (history.state?.wanwuParent && ["life", "collection-ledger", "record-detail", "import-result"].includes(state.addReturnRoute)) goBack();
    else navigate("life");
  });
}

function isValidImportedRecord(record) {
  return MiniInvestment.validImportedRecord(record) && collectionLedger.validRecord(record);
}

function isValidImportedExpense(record) {
  return Boolean(
    record
    && record.id
    && record.name
    && LIFE_EXPENSE_CATEGORIES.includes(record.category)
    && MiniInvestment.dateValue(record.date)
    && MiniProgramData.isCentAmount(record.amount)
    && Number(record.amount) > 0
  );
}

async function persistAllData(records, lifeRecords, reason, collectionCategories = state.collectionCategories, savings = state.savings, options = {}) {
  const mode = reason === '合并导入' ? 'import' : reason === '恢复上版' ? 'restore' : reason === '清空收藏与生活记账' ? 'clear' : undefined;
  const canonicalRecords = MiniProgramData.canonicalizeRecordCategories(records, collectionCategories);
  const { buyerOrders = state.buyerOrders, ...commitOptions } = options;
  return persistBusiness({ records: structuredClone(canonicalRecords), lifeRecords: structuredClone(lifeRecords), collectionCategories: structuredClone(collectionCategories), savings: structuredClone(savings),
    ...(buyerOrders?.length || operationStore.snapshot?.buyerOrders ? { buyerOrders: structuredClone(buyerOrders ?? []) } : {}),
    ...(state.importedCollectionBackups?.length ? { importedCollectionBackups: state.importedCollectionBackups } : {}) }, reason, { mode, ...commitOptions });
}

function importedCategoryConfig(archive, records) {
  if (Array.isArray(archive)) return MiniProgramData.normalizeCategoryConfig([], records, []);
  if (Array.isArray(archive?.collectionCategories)) return MiniProgramData.normalizeCategoryConfig(archive.collectionCategories, records, []);
  if (Array.isArray(archive?.categories)) return MiniProgramData.normalizeCategoryConfig(archive.categories, records, []);
  if (Array.isArray(archive?.categoryOrder)) {
    const hidden = new Set(Array.isArray(archive.hiddenCategories) ? archive.hiddenCategories.map(String) : []);
    const legacy = archive.categoryOrder.map((name) => ({ name, hidden: hidden.has(String(name)) }));
    return MiniProgramData.normalizeCategoryConfig(legacy, records, []);
  }
  return MiniProgramData.normalizeCategoryConfig([], records, []);
}

async function copyBackupToClipboard(option) {
  const archive = await buildDataArchive(option);
  const contentText = JSON.stringify(archive, null, 2);
  try {
    await navigator.clipboard.writeText(contentText);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = contentText;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) throw new Error("copy failed");
  }
  showToast(backupSavedMessage(option === "redacted" ? "已复制脱敏副本" : "已复制完整数据", archive));
}

function backupSavedMessage(label, archive) {
  const savings = Object.keys(archive.savings.months).length;
  const remaining = archive.recoveredCoverLinks ? ` · ${archive.recoveredCoverLinks} 张封面保留链接` : "";
  const buyer = archive.buyerOrders?.length ? ` · ${archive.buyerOrders.length} 笔买手订单` : "";
  const history = archive.recoveryHistory?.length ? ` · ${archive.recoveryHistory.length} 个历史版本` : "";
  return `${label}，包含 ${savings} 个月储蓄记录${buyer}${history}${remaining}`;
}

async function recoverLegacyBackupImages(snapshot, createdAt) {
  if (!Number.isFinite(Date.parse(createdAt))) return snapshot;
  const { operationLogs, operationAssets } = await operationStore.all();
  const assets = new Map(operationAssets.map(asset => [asset.id, asset.src]));
  const events = new Map();
  operationLogs.filter(event => event.occurredAt && event.entityId).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || (a.sequence || 0) - (b.sequence || 0)).forEach(event => {
    const key = `${event.module}:${event.entityId}`;
    if (!events.has(key)) events.set(key, []);
    events.get(key).push(event);
  });
  for (const [list, module, field] of [[snapshot.records, "collection", "封面"], [snapshot.lifeRecords, "life", "图片"]]) {
    for (const row of list) {
      if (row.imageUrl || row.coverRemoved === true) continue;
      const related = events.get(`${module}:${row.id}`) || [];
      const last = related.findLast(event => event.occurredAt <= createdAt && event.after && Object.hasOwn(event.after, field));
      const next = related.find(event => event.occurredAt >= createdAt && event.before && Object.hasOwn(event.before, field));
      const image = last ? last.after?.[field] : next?.before[field];
      if (image?.assetId && assets.has(image.assetId)) row.imageUrl = assets.get(image.assetId);
    }
  }
  return snapshot;
}

function legacyBackupVersions(current = state) {
  const versions = [];
  const full = getLegacyFullBackups();
  const collection = collectionLedger.backupHistory(current.importedCollectionBackups, getCollectionBackups());
  if (!full.length && !collection.length) return versions;
  const currentPayload = JSON.stringify(buildLightSnapshot(current));
  for (const backup of full) {
    if (!backup?.payload || backup.payload === currentPayload) continue;
    const snapshot = safeParse(backup.payload, null);
    if (snapshot && Array.isArray(snapshot.records) && Array.isArray(snapshot.lifeRecords)) {
      versions.push({ createdAt: backup.createdAt, snapshot, legacy: true });
    }
  }
  const currentRecordsPayload = JSON.stringify(imageLightRecords(current.records));
  const retained = { lifeRecords: current.lifeRecords, collectionCategories: current.collectionCategories, savings: current.savings };
  for (const backup of collection) {
    if (!backup?.payload || backup.payload === currentRecordsPayload) continue;
    const records = safeParse(backup.payload, null);
    if (Array.isArray(records) && records.every(record => isValidImportedRecord(repairBackupRecord(record)))) {
      versions.push({
        createdAt: backup.createdAt, legacy: true, collectionOnly: true,
        snapshot: { ...retained, records },
      });
    }
  }
  return versions;
}

async function readBackupVersions() {
  const { current, backups } = await operationStore.readBackupHistory();
  const modern = backups.filter(entry => !MiniOperation.equal(entry.snapshot, current.snapshot));
  return { current, versions: [...modern, ...legacyBackupVersions(current.snapshot)] };
}

function backupPreview({ snapshot, collectionOnly, legacy, createdAt }) {
  const parts = [MiniOperation.formatOperationDate(createdAt)];
  if (collectionOnly) parts.push(`仅收藏 · ${snapshot.records.length} 条`);
  else {
    const expenses = snapshot.lifeRecords || [];
    const cents = expenses.reduce((sum, item) => sum + MiniProgramData.currencyCents(item.amount), 0);
    parts.push(`${snapshot.records.length} 条收藏`, `${expenses.length} 笔支出记录合计 ${savingsMoney(cents / 100)}`);
    if (!legacy) parts.push(`${snapshot.buyerOrders?.length ?? 0} 笔买手订单`);
    if (snapshot.savings?.currentBalance != null) parts.push(`存款 ${savingsMoney(snapshot.savings.currentBalance)}`);
  }
  return parts.filter(Boolean).join(" · ");
}

async function openBackupHistory() {
  if (content.querySelector("#backupHistoryDialog")) return;
  try {
    const { current, versions } = await readBackupVersions();
    if (state.route !== "profile" || content.querySelector("#backupHistoryDialog") || operationSaving) return;
    const revision = current.revision;
    if (revision < operationStore.revision) return showToast("本机数据已变化，请重新查看历史版本");
    if (revision > operationStore.revision) {
      operationStore.adopt(current);
      applyBusinessSnapshot(current.snapshot);
      render();
    }
    if (!versions.length) return showToast("暂时没有可以恢复的历史版本");
    const options = versions.map(({ createdAt, snapshot, collectionOnly, imported }, index) => {
      const date = MiniOperation.formatOperationDate(createdAt);
      const description = collectionOnly ? `仅收藏 · ${snapshot.records.length} 条` : `${snapshot.records.length} 条收藏 · ${snapshot.lifeRecords.length} 笔支出 · ${Object.keys(snapshot.savings?.months || {}).length} 个月储蓄`;
      return `<option value="${index}">${index + 1} · ${escapeHtml(date)} · ${description}${imported ? " · 来自备份" : ""}</option>`;
    });
    const dialog = document.createElement("dialog");
    dialog.className = "savings-dialog backup-history-dialog";
    dialog.id = "backupHistoryDialog";
    dialog.setAttribute("aria-labelledby", "backupHistoryTitle");
    dialog.innerHTML = `<form method="dialog"><h2 id="backupHistoryTitle" tabindex="-1" autofocus>历史版本</h2><label>选择版本<select name="version">${options.join("")}</select></label><output class="backup-preview" aria-live="polite"></output><div><button type="submit" value="cancel">取消</button><button type="submit" value="restore">恢复所选版本</button></div></form>`;
    const picker = dialog.querySelector("select");
    const preview = () => { dialog.querySelector("output").textContent = backupPreview(versions[Number(picker.value)]); };
    picker.addEventListener("change", preview);
    preview();
    dialog.querySelector("form").addEventListener("submit", event => {
      if (event.submitter?.value === "cancel") return;
      event.preventDefault();
      const selected = versions[Number(event.currentTarget.elements.version.value)];
      dialog.close();
      if (selected) restorePreviousData(selected, revision);
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    content.append(dialog);
    dialog.showModal();
  } catch {
    showToast("历史版本读取失败，请重试");
  }
}

async function restorePreviousData(selected = null, revision = null) {
  try {
    const history = selected ? null : await readBackupVersions();
    const version = selected || history.versions[0];
    const expectedRevision = revision ?? history?.current.revision;
    if (!version) return showToast("暂时没有可以恢复的历史版本");
    const snapshot = version.legacy ? structuredClone(version.snapshot) : version.snapshot;
    if (version.legacy) {
      await recoverLegacyBackupImages(version.collectionOnly ? { ...snapshot, lifeRecords: [] } : snapshot, version.createdAt);
    }
    const current = await operationStore.getState();
    if (current?.revision !== expectedRevision) return showToast("本机数据已变化，请重新选择恢复");
    const records = snapshot.records.map(repairBackupRecord);
    if (!records.every(isValidImportedRecord) || !snapshot.lifeRecords.every(isValidImportedExpense)) {
      return showToast("历史版本校验失败，无法恢复");
    }
    const buyerOrders = version.legacy || version.collectionOnly ? state.buyerOrders : snapshot.buyerOrders ?? [];
    const scope = version.collectionOnly ? `${records.length} 条收藏` : `${records.length} 条收藏、${snapshot.lifeRecords.length} 笔生活支出、${buyerOrders?.length ?? 0} 笔买手订单和该版本的储蓄记录`;
    if (!await WorkspaceDialog.confirm({
      title: selected ? "恢复所选版本" : "恢复上一个版本",
      message: selected ? `将恢复 ${backupPreview(version)}。当前版本会保留在历史版本中。` : `将恢复 ${scope}。当前版本会保留在历史版本中。`, confirmText: "确认恢复", danger: true,
    })) return;
    const latest = await operationStore.getState();
    if (latest?.revision !== expectedRevision) return showToast("本机数据已变化，请重新选择恢复");
    const categories = MiniProgramData.normalizeCategoryConfig(snapshot.collectionCategories, records, DEFAULT_COLLECTION_CATEGORIES);
    MiniProgramData.validateSavingsAmounts(snapshot.savings || latest.snapshot.savings);
    const savings = MiniProgramData.normalizeSavingsData(snapshot.savings || latest.snapshot.savings);
    if (operationSaving || operationStore.busy) return showToast("正在保存上一项修改，请稍后重试");
    if (operationStore.revision !== latest.revision) {
      operationStore.adopt(latest);
      applyBusinessSnapshot(latest.snapshot);
    }
    await persistAllData(records.map(MiniInvestment.normalizeRecord), snapshot.lifeRecords, "恢复上版", categories, savings, { buyerOrders, restoreBackupId: version.id, note: selected ? "通过资料保险箱恢复所选历史版本" : "通过资料保险箱恢复最近历史版本" });
    state.failedCovers.clear();
    state.coverRetries.clear();
    const collectionYears = state.records.map(yearOf).filter(Number.isFinite);
    state.selectedYear = collectionYears.length ? "all" : businessYear();
    const lifeYears = state.lifeRecords.map((record) => Number(String(record.date || "").slice(0, 4))).filter(Number.isFinite);
    state.lifeYear = lifeYears.length ? "all" : businessYear();
    showToast(`已恢复上版：${state.records.length} 条收藏、${state.lifeRecords.length} 笔支出`);
    render();
  } catch (error) {
    showToast(error.code === "STALE_REVISION" ? "本机数据已变化，请重新选择恢复"
      : error.code === "INVALID_SAVINGS_AMOUNT" ? error.message : "恢复失败，当前数据未改变");
  }
}

function compareAppVersions(first, second) {
  const right = second.split(".").map(Number);
  return first.split(".").map(Number).reduce((result, part, index) => result || part - right[index], 0);
}

function renderProfileVersionStatus() {
  const card = content.querySelector("#appVersionCard");
  if (!card) return;
  const updateAvailable = Boolean(profileVersion.latest && (!appVersion || compareAppVersions(profileVersion.latest, appVersion) > 0));
  const button = card.querySelector("#refreshAppVersion");
  card.dataset.updateAvailable = String(updateAvailable);
  card.querySelector("#appVersionStatus").textContent = profileVersion.message;
  const when = new Date(profileVersion.successAt);
  card.querySelector("#appVersionChecked").textContent = profileVersion.successAt && Number.isFinite(when.getTime())
    ? "上次检查成功 " + when.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  button.disabled = Boolean(profileVersion.request || profileVersion.applying);
  button.querySelector("span").textContent = profileVersion.applying ? "正在更新…"
    : profileVersion.progress?.stage === "failed" ? "重试更新" : updateAvailable ? "更新并重启" : "检查更新";
  renderAppUpdateProgress();
}

function renderAppUpdateProgress() {
  const panel = content.querySelector("#appUpdateProgress");
  if (!panel) return;
  const progress = profileVersion.progress;
  panel.hidden = !progress;
  if (!progress) return;
  const { stage, version, files, error } = progress;
  const reportedReady = files.filter(file => file.state === "ready").length;
  const ready = stage === "failed" ? 0 : reportedReady;
  const preparedBeforeFailure = progress.preparedBeforeFailure ?? reportedReady;
  const meter = panel.querySelector("progress");
  const count = files.length
    ? stage === "failed" ? `准备到 ${preparedBeforeFailure} / ${files.length} 项时中断` : `已准备 ${ready} / ${files.length} 项`
    : "";
  const current = files.find(file => file.state === "downloading");
  const failed = files.find(file => file.state === "failed");
  const labels = {
    "index.html": "新版页面入口", "app.js": "收藏库页面脚本", "styles.css": "页面样式",
    "operation-store.js": "本地数据模块", "import-data.js": "备份导入模块",
    "collection-ledger.js": "收藏与生活记账模块",
  };
  const label = file => labels[file?.name] || file?.name || "";
  const stages = {
    checking: "正在检查新版资源…",
    downloading: current ? `正在下载 ${label(current)}` : "正在准备新版资源",
    activating: "正在保存新版入口",
    ready: "新版资源已准备好",
    restarting: "正在重启页面…",
    failed: failed ? `${label(failed)} · ${failed.reason}` : error || "更新暂时中断，请重试",
  };
  panel.dataset.stage = stage;
  panel.querySelector("#appUpdateTitle").textContent = version ? `更新到 v${version}` : "检查更新";
  panel.querySelector("#appUpdatePercent").textContent = files.length && stage !== "failed" ? `${Math.floor(ready / files.length * 100)}%` : "";
  panel.querySelector("#appUpdateStatus").textContent = [count, stages[stage]].filter(Boolean).join(" · ");
  if (files.length) {
    meter.max = files.length;
    meter.value = ready;
  } else {
    meter.removeAttribute("value");
  }
  meter.hidden = stage === "failed";
  const details = panel.querySelector("details");
  details.hidden = !files.length;
  if (details.open !== profileVersion.detailsOpen) details.open = profileVersion.detailsOpen;
  const messages = { waiting: "等待下载", downloading: "正在准备", ready: "已缓存", failed: "失败", discarded: "已清理", unpublished: "未启用" };
  details.querySelector("ol").innerHTML = files.map(({ name, state: reportedState, reason, at }) => {
    const state = stage === "failed" && reportedState === "ready" ? "unpublished" : reportedState;
    const time = at ? new Date(at).toLocaleTimeString("zh-CN", { hour12: false }) : "";
    return `<li data-state="${escapeHtml(state)}"><span>${escapeHtml(labels[name] || name)}</span><span>${messages[state] || ""}</span>${time || reason ? `<small>${escapeHtml([time, reason].filter(Boolean).join(" · "))}</small>` : ""}</li>`;
  }).join("");
}

function autoCheckVersion(recovered = false) {
  if (document.hidden || state.route !== "profile" || profileVersion.applying || profileVersion.request) return;
  if (!recovered && profileVersion.checkedAt != null && Date.now() - profileVersion.checkedAt < 30000) return;
  return checkProfileVersion({ automatic: true });
}

function checkProfileVersion({ automatic = false, retry = false } = {}) {
  if (profileVersion.request) return profileVersion.request;
  window.clearTimeout(profileVersion.retry);
  if (!retry) profileVersion.message = "正在检查更新…";
  profileVersion.checkedAt = Date.now();
  profileVersion.request = (async () => {
    const url = new URL("./index.html", document.baseURI);
    url.searchParams.set("wanwu-version-check", Date.now());
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    try {
      // Always yield before finally clears the shared request, even when already offline.
      await Promise.resolve();
      if (!navigator.onLine) throw Error("offline");
      let version;
      if (unifiedRelease) {
        profileVersion.manifest = await workspace.installedRelease(controller.signal);
        version = profileVersion.manifest.version;
      } else {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const latestPage = new DOMParser().parseFromString(await response.text(), "text/html");
        version = latestPage.querySelector('meta[name="wanwu-app-version"]')?.content;
      }
      if (!/^\d+\.\d+\.\d+$/.test(version || "")) throw new Error("Version is unavailable");
      profileVersion.successAt = Date.now();
      profileVersion.failed = false;
      try { localStorage.setItem(versionCheckKey, String(profileVersion.successAt)); } catch {}
      if (appVersion && compareAppVersions(version, appVersion) < 0) {
        profileVersion.latest = appVersion;
        profileVersion.message = `当前已运行较新的 v${appVersion}`;
        return appVersion;
      }
      profileVersion.latest = version;
      profileVersion.message = version === appVersion ? "已是最新版" : `发现新版 v${version}，需要重启`;
      return version;
    } catch (error) {
      profileVersion.failed = true;
      const offline = !navigator.onLine || error.message === "offline";
      const invalid = error.message === "Version is unavailable" || error instanceof SyntaxError || error.message?.includes("发布清单");
      const unavailable = /^HTTP /.test(error.message) || error.message?.includes("本机服务");
      const hint = offline ? "当前离线，联网后可检查更新"
        : controller.signal.aborted ? "检查超时，请稍后重试"
        : invalid ? "版本信息不完整，请稍后重试"
        : unavailable ? "更新服务暂不可用，请稍后重试" : "无法连接更新服务，请检查网络";
      if (automatic && !retry && !offline && !invalid) {
        profileVersion.message = "正在重新连接更新服务…";
        profileVersion.retry = window.setTimeout(() => {
          if (state.route === "profile" && !document.hidden && !profileVersion.applying)
            void checkProfileVersion({ automatic: true, retry: true });
          else {
            profileVersion.message = hint;
            renderProfileVersionStatus();
          }
        }, 1600);
      } else profileVersion.message = hint;
      return "";
    } finally {
      window.clearTimeout(timeout);
      profileVersion.request = null;
      renderProfileVersionStatus();
    }
  })();
  renderProfileVersionStatus();
  return profileVersion.request;
}

function prepareProfileUpdate(serviceWorker, version, registration) {
  return new Promise((resolve, reject) => {
    const worker = registration?.installing || registration?.waiting || registration?.active;
    const workerPath = new URL("./offline-worker.js", location.href).pathname;
    let channel;
    let timeout;
    const finish = (error, version) => {
      window.clearTimeout(timeout);
      serviceWorker.removeEventListener("controllerchange", requestUpdate);
      worker?.removeEventListener("statechange", checkInstallation);
      channel?.port1.close();
      if (error) reject(error);
      else resolve(version);
    };
    const armTimeout = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => finish(new Error("等待更新响应超时")), 60000);
    };
    const controlsPage = () => serviceWorker.controller && new URL(serviceWorker.controller.scriptURL).pathname === workerPath;
    const checkInstallation = () => {
      // A failed install never dispatches controllerchange. The workspace
      // worker may still control this page but cannot prepare a mini update.
      if (registration && (!worker || worker.state === "redundant") && !controlsPage()) {
        finish(new Error("离线资源安装失败，请重试更新"));
      }
    };
    const requestUpdate = () => {
      if (!controlsPage()) return;
      worker?.removeEventListener("statechange", checkInstallation);
      channel?.port1.close();
      channel = new MessageChannel();
      channel.port1.onmessage = event => {
        const payload = event.data;
        if (payload?.type === "progress") {
          armTimeout();
          profileVersion.progress = payload;
          if (payload.stage === "failed") profileVersion.detailsOpen = true;
          renderAppUpdateProgress();
          return;
        }
        finish(null, payload?.version);
      };
      try {
        serviceWorker.controller.postMessage({ type: "prepare-app-update", version, showProgress: true }, [channel.port2]);
      } catch (error) {
        finish(error);
      }
    };
    armTimeout();
    serviceWorker.addEventListener("controllerchange", requestUpdate);
    worker?.addEventListener("statechange", checkInstallation);
    checkInstallation();
    requestUpdate();
  });
}

async function updateFromProfile() {
  if (profileVersion.applying) return;
  profileVersion.applying = true;
  profileVersion.progress = { stage: "checking", version: "", files: [] };
  try {
    const version = await checkProfileVersion();
    if (!version) {
      profileVersion.progress = null;
      return;
    }
    if (state.route !== "profile") {
      profileVersion.progress = null;
      return;
    }
    const sameVersion = version === appVersion;
    if (sameVersion && profileVersion.message.startsWith("当前已运行较新的")) {
      profileVersion.progress = null;
      return;
    }
    if (unifiedRelease) {
      profileVersion.progress.version = version;
      profileVersion.message = "正在核对首页、买手与玩物不丧志的本机资源…";
      renderProfileVersionStatus();
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 45000);
      try {
        await workspace.verifyRelease(profileVersion.manifest, controller.signal, files => {
          Object.assign(profileVersion.progress, { stage: "downloading", files });
          renderAppUpdateProgress();
        });
      } finally { window.clearTimeout(timeout); }
      if (sameVersion) {
        profileVersion.message = "已是最新版，三个模块的资源完整";
        profileVersion.progress = null;
      } else if (state.route === "profile" && !operationSaving) {
        profileVersion.progress.stage = "restarting";
        renderAppUpdateProgress();
        try { sessionStorage.setItem(APP_UPDATE_TARGET_KEY, version); } catch {}
        await workspace.switchToRelease(version, true);
      } else {
        profileVersion.message = `工作台 v${version} 已通过校验，可返回我的完成更新`;
        profileVersion.progress = null;
      }
      return;
    }
    const serviceWorker = navigator.serviceWorker;
    if (sameVersion && !serviceWorker?.controller) {
      profileVersion.progress = null;
      return;
    }
    profileVersion.progress.version = version;
    profileVersion.message = sameVersion ? "正在检查本机离线资源…" : `正在获取 v${version}…`;
    renderProfileVersionStatus();
    if (serviceWorker?.controller) {
      const registration = new URL(serviceWorker.controller.scriptURL).pathname !== new URL("./offline-worker.js", location.href).pathname
        ? await serviceWorker.register("./offline-worker.js", { updateViaCache: "none" }) : null;
      const prepared = await prepareProfileUpdate(serviceWorker, version, registration);
      if (prepared !== version) throw new Error("新版资料暂未准备好");
      if (sameVersion) {
        profileVersion.message = profileVersion.progress.reused === false ? "离线资源已修复" : "已是最新版，离线资源完整";
        profileVersion.progress = null;
        return;
      }
      if (state.route === "profile" && !operationSaving) {
        if (inWorkspace && !workspace?.pane) await workspace?.prepareWorkspaceRelease(prepared);
        profileVersion.progress.stage = "restarting";
        renderAppUpdateProgress();
        try { sessionStorage.setItem(APP_UPDATE_TARGET_KEY, prepared); } catch {}
        if (workspace?.pane) await window.parent.WanwuWorkspaceShell.reload(prepared);
        else location.reload();
      }
      else profileVersion.message = `新版 v${prepared} 已准备好，需要重启`;
    } else if (!operationSaving) {
      if (inWorkspace && !workspace?.pane) await workspace?.prepareWorkspaceRelease(version);
      profileVersion.progress.stage = "restarting";
      renderAppUpdateProgress();
      try { sessionStorage.setItem(APP_UPDATE_TARGET_KEY, version); } catch {}
      const url = new URL(location.href);
      url.searchParams.set("wanwu-version-check", Date.now());
      if (workspace?.pane) await window.parent.WanwuWorkspaceShell.reload(version);
      else location.replace(url);
    }
  } catch (error) {
    if (profileVersion.progress.stage !== "failed") Object.assign(profileVersion.progress, { stage: "failed", error: error.message });
    profileVersion.detailsOpen = true;
    profileVersion.message = "新版下载失败，点击重试";
  } finally {
    profileVersion.applying = false;
    renderProfileVersionStatus();
  }
}

function bindProfileVersion() {
  content.querySelector("#refreshAppVersion").addEventListener("click", updateFromProfile);
  content.querySelector("#appUpdateDetails").addEventListener("toggle", event => {
    if (event.target.isConnected) profileVersion.detailsOpen = event.target.open;
  });
  renderProfileVersionStatus();
}

function bindProfileEvents() {
  bindProfileVersion();
  autoCheckVersion();
  const avatarFile = content.querySelector("#profileAvatarFile");
  const avatarButton = content.querySelector("#changeAvatar");
  avatarButton.addEventListener("click", () => avatarFile.click());
  avatarFile.addEventListener("change", async () => {
    const file = avatarFile.files[0];
    avatarFile.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return showToast("请选择 JPG、PNG 或 WebP 图片");
    avatarButton.disabled = true;
    try {
      const image = await resizeImage(file, 256, .8);
      await operationStore.saveAvatar(image);
      state.profileAvatar = image;
      if (state.route === "profile") render();
      showToast("头像已更新");
    } catch (error) {
      showToast(error.message || "头像更新失败");
    } finally {
      avatarButton.disabled = false;
    }
  });
  content.querySelector("#toggleSavingsPrivacy")?.addEventListener("click", () => {
    state.savingsBalanceHidden = !state.savingsBalanceHidden;
    localStorage.setItem(SAVINGS_PRIVACY_KEY, String(state.savingsBalanceHidden));
    render();
  });
  content.querySelector("#backupContent")?.addEventListener("change", event => {
    const selected = event.currentTarget;
    content.querySelector("#backupPrivacyHint").textContent = backupScope(selected.value);
    for (const hint of content.querySelectorAll("#copyBackup small, #exportBackup small")) hint.textContent = selected.selectedOptions[0].textContent;
  });
  content.querySelector("#exportBackup")?.addEventListener("click", async () => {
    try {
      const option = content.querySelector("#backupContent").value;
      const revision = operationStore.revision;
      const archive = await buildDataArchive(option);
      downloadArchive(archive, `hangar07-backup${option === "redacted" ? "-redacted" : option === "history" ? "-with-history" : ""}-${todayValue()}.json`);
      if (option !== "redacted") {
        try { localStorage.setItem(backupMarkerKey, JSON.stringify({ time: archive.exportedAt, revision })); } catch {}
        const status = content.querySelector("#backupExportStatus");
        if (status) status.textContent = exportStatus();
      }
      showToast(backupSavedMessage(option === "redacted" ? "已导出脱敏副本" : "已导出完整数据", archive));
    } catch { showToast("导出失败，请重试"); }
  });
  content.querySelector("#copyBackup")?.addEventListener("click", async () => {
    try { await copyBackupToClipboard(content.querySelector("#backupContent").value); } catch { showToast("复制失败，请改用导出数据"); }
  });
  const importInput = content.querySelector("#backupImportFile");
  content.querySelector("#importBackup")?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (file) await MiniImportUI.start(file);
  });
  content.querySelector("#restorePrevious")?.addEventListener("click", () => restorePreviousData());
  content.querySelector("#backupHistory")?.addEventListener("click", openBackupHistory);
  content.querySelector("#reloadCollectionImages")?.addEventListener("click", checkAllCollectionCovers);
  content.querySelector("#clearTestData")?.addEventListener("click", MiniInvestmentUI.clearFixtures);
  content.querySelector("#clearBusinessData")?.addEventListener("click", async () => {
    if (!state.records.length && !state.lifeRecords.length) return showToast("当前没有可清空的收藏或生活记账");
    const revision = operationStore.revision;
    const confirmed = await WorkspaceDialog.confirm({
      title: "清空收藏与生活记账",
      message: `将清空当前设备的 ${state.records.length} 条收藏和 ${state.lifeRecords.length} 笔生活支出。清空前会保存历史版本，储蓄继续保留。`,
      confirmText: "确认清空", danger: true,
    });
    if (!confirmed) return;
    if (operationStore.revision !== revision) return showToast("本机数据已变化，请重新确认清空范围");
    const categories = DEFAULT_COLLECTION_CATEGORIES.map((name) => ({ name, hidden: false }));
    try {
      await persistAllData([], [], "清空收藏与生活记账", categories, state.savings);
      Object.assign(state, initialCollectionFilters());
      state.failedCovers.clear();
      state.coverRetries.clear();
      state.selectedYear = businessYear();
      state.lifeYear = businessYear();
      showToast("收藏与生活记账已清空");
      render();
    } catch {
      showToast("清空失败：本机存储不可用，当前数据未改变");
    }
  });
}

async function startWallLoading() {
  releaseWallImage();
  const { records } = collectionWallScope();
  if (!records.length) { render(); return; }
  const job = new AbortController();
  wallJob = job;
  state.wallLoading = true;
  render();
  try {
    const reportProgress = (checked, covers) => {
      if (wallJob !== job) return;
      const percent = Math.round(checked / records.length * 100);
      content.querySelector("#wallLoadingText").textContent = checked === records.length ? "封面检查完成，正在合成收藏墙图片…" : `已检查 ${checked}/${records.length} 条，${covers} 张封面可以上墙`;
      content.querySelector("#wallProgressBar").style.width = `${percent}%`;
      content.querySelector("#wallProgressCart").style.left = `${Math.max(1, percent - 4)}%`;
      content.querySelector("#wallProgressPercent").textContent = `${percent}%`;
      content.querySelector("#wallProgressCount").textContent = `${covers} / ${records.length} 张封面就位`;
    };
    const pages = [];
    let offset = 0, covers = 0, pageSize = WALL_PAGE_SIZE;
    while (offset < records.length) {
      const section = records.slice(offset, offset + pageSize);
      const number = section.length < records.length ? pages.length + 1 : null;
      const page = await createCollectionWallImage(section, job.signal, (checked, loaded) => reportProgress(offset + checked, covers + loaded), number);
      job.signal.throwIfAborted();
      if (!page.blob) {
        if (section.length === 1) throw new Error("无法编码收藏墙图片");
        pageSize = Math.ceil(section.length / 2);
        continue;
      }
      pages.push(page);
      offset += section.length;
      covers += section.length - page.missingCovers.length;
    }
    job.signal.throwIfAborted();
    state.wallPages = pages.map(page => ({ ...page, url: URL.createObjectURL(page.blob) }));
  } catch {
    if (!job.signal.aborted) showToast("收藏墙图片生成失败，请重试");
  } finally {
    if (wallJob === job) {
      wallJob = null;
      state.wallLoading = false;
      render();
    }
  }
}

function loadWallImage(url, signal) {
  return new Promise((resolve) => {
    if (!url || signal.aborted) return resolve(null);
    let source;
    try { source = new URL(url, location.href); } catch { return resolve(null); }
    const image = new Image();
    image.decoding = "async";
    if (["https:", "http:"].includes(source.protocol) && source.origin !== location.origin) {
      image.crossOrigin = "anonymous";
    }
    const finish = (result) => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      image.onload = null;
      image.onerror = null;
      resolve(result);
    };
    const cancel = () => {
      finish(null);
      image.removeAttribute("src");
    };
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    const timeout = setTimeout(cancel, 6000);
    signal.addEventListener("abort", cancel, { once: true });
    image.src = source.href;
  });
}

function releaseWallImage() {
  wallJob?.abort();
  wallJob = null;
  state.wallLoading = false;
  state.wallPages.forEach(page => URL.revokeObjectURL(page.url));
  state.wallPages = [];
  state.wallPage = 0;
}

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function drawCover(context, image, x, y, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const sourceWidth = width / scale;
  const sourceHeight = height / scale;
  const sourceX = (image.naturalWidth - sourceWidth) / 2;
  const sourceY = (image.naturalHeight - sourceHeight) / 2;
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, x, y, width, height);
}

async function createCollectionWallImage(records, signal, reportProgress, pageNumber) {
  const padding = 36;
  const tile = 116;
  const imageSize = 110;
  const rows = Math.ceil(records.length / WALL_COLUMNS);
  const width = 1080;
  const height = WALL_HEADER_HEIGHT + rows * WALL_ROW_HEIGHT;
  const totalValue = records.reduce((sum, record) => sum + recordPrice(record), 0);
  const totalPaid = MiniInvestment.paidInPeriodCents(records) / 100;
  const totalPieces = records.reduce((sum, record) => sum + quantity(record), 0);
  const preorderCount = records.filter((record) => record.status === "预定中").length;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return { blob: null, missingCovers: [] };
  context.fillStyle = "#f3f0e9";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#c9272d";
  context.fillRect(22, 20, width - 44, 14);
  context.font = "700 18px sans-serif";
  context.fillText("WANWU COLLECTION ARCHIVE", padding, 72);
  context.fillStyle = "#11100f";
  context.font = "900 34px sans-serif";
  context.fillText("这面墙，花了", padding, 122);
  context.fillStyle = "#c9272d";
  context.font = "900 52px sans-serif";
  context.fillText(`¥${formatMoney(totalPaid)}`, padding, 180);
  context.fillStyle = "#746e65";
  context.font = "17px sans-serif";
  context.fillText(`藏品总价值 ¥${formatMoney(totalValue)}`, padding, 211);
  context.textAlign = "right";
  context.fillText(`${state.profile.username || "收藏家"} · ${records.length} 件收藏${pageNumber ? ` · 第 ${pageNumber} 张` : ""}`, width - padding, 71);
  context.textAlign = "left";
  const statValues = [totalPieces, records.length, preorderCount];
  const statLabels = ["件玩具", "条收藏记录", "件还在路上"];
  statValues.forEach((value, index) => {
    const x = 660 + index * 125;
    context.fillStyle = "#11100f";
    context.font = "900 42px sans-serif";
    context.textAlign = "center";
    context.fillText(String(value), x, 135);
    context.fillStyle = "#746e65";
    context.font = "15px sans-serif";
    context.fillText(statLabels[index], x, 165);
    if (index < 2) {
      context.fillStyle = "#d4cfc7";
      context.fillRect(x + 61, 96, 1, 82);
    }
  });
  context.textAlign = "left";
  context.fillStyle = "#11100f";
  context.fillRect(padding, 236, width - padding * 2, 2);
  context.font = "15px sans-serif";
  context.fillText("我的玩具阵列 · COLLECTION INDEX", padding, 263);
  const ellipsis = (textValue, maxWidth) => {
    let value = String(textValue || "未命名收藏");
    while (value.length > 1 && context.measureText(value).width > maxWidth) value = `${value.slice(0, -2)}…`;
    return value;
  };
  const batchSize = 4;
  const missingCovers = [];
  let loaded = 0;
  for (let start = 0; start < records.length; start += batchSize) {
    signal.throwIfAborted();
    const batch = records.slice(start, start + batchSize);
    const images = await Promise.all(batch.map(async record => {
      const source = getRecordImage(record);
      const cached = /^(https?:|\/\/)/i.test(source) ? await readCachedCoverData(source) : "";
      return loadWallImage(cached || source, signal);
    }));
    signal.throwIfAborted();
    images.forEach((image, batchIndex) => {
      const index = start + batchIndex;
      const x = padding + (index % WALL_COLUMNS) * (tile + WALL_GAP);
      const y = 278 + Math.floor(index / WALL_COLUMNS) * WALL_ROW_HEIGHT;
      context.fillStyle = "#fff";
      context.fillRect(x, y, tile, WALL_CARD_HEIGHT);
      context.fillStyle = "#e4e0d8";
      context.fillRect(x + 3, y + 3, imageSize, imageSize);
      if (image?.naturalWidth && image?.naturalHeight) {
        drawCover(context, image, x + 3, y + 3, imageSize, imageSize);
        loaded++;
      } else {
        missingCovers.push(records[index]);
        context.fillStyle = "#aaa198";
        context.font = "42px sans-serif";
        context.textAlign = "center";
        context.fillText("◇", x + tile / 2, y + 66);
        context.textAlign = "left";
      }
      context.fillStyle = "#11100f";
      context.font = "700 13px sans-serif";
      context.fillText(`▪ ${ellipsis(records[index].name, tile - 12)}`, x + 5, y + 132);
      context.fillStyle = "#746e65";
      context.font = "12px sans-serif";
      context.fillText(`¥${formatMoney(recordPrice(records[index]))}`, x + 5, y + 153);
      if (image) image.src = "";
    });
    reportProgress(start + batch.length, loaded);
    if (start % (batchSize * 4) === 0) await nextPaint();
  }
  signal.throwIfAborted();
  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    return { blob, missingCovers };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function saveCollectionWall() {
  const { wallPages, wallPage } = state;
  const page = wallPages[wallPage];
  if (!page) return showToast("当前没有可保存的收藏");
  const { blob, url: imageUrl } = page;
  const suffix = wallPages.length > 1 ? `-${String(wallPage + 1).padStart(String(wallPages.length).length, "0")}` : "";
  const filename = `我的收藏墙-${todayValue()}${suffix}.png`;
  const imageFile = new File([blob], filename, { type: "image/png" });
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (navigator.share && navigator.canShare?.({ files: [imageFile] })) {
    try {
      await navigator.share({ files: [imageFile], title: "我的收藏墙" });
      showToast("请在系统菜单中选择“存储图像”");
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (!isIOS) throw error;
    }
  }
  if (isIOS) {
    openIOSImageSaver(imageUrl);
    return;
  }
  const link = document.createElement("a");
  link.download = filename;
  link.href = imageUrl;
  link.click();
  showToast("收藏墙长图已下载");
}

function openIOSImageSaver(imageUrl) {
  document.querySelector("#iosImageSaver")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "ios-image-saver";
  overlay.id = "iosImageSaver";
  overlay.innerHTML = `<div class="ios-image-saver-bar"><button type="button" aria-label="关闭图片预览">关闭</button><div><b>保存到 iPhone 相册</b><span>长按下方图片，选择“存储到照片”</span></div></div><img src="${imageUrl}" alt="收藏墙长图，请长按保存到照片" />`;
  document.body.append(overlay);
  overlay.querySelector("button")?.addEventListener("click", () => overlay.remove());
  showToast("请长按收藏墙图片并选择“存储到照片”");
}

function bindCollectionWallEvents() {
  content.querySelectorAll("[data-wall-edit-cover]").forEach(button => button.addEventListener("click", () => navigate("add", { editingId: button.dataset.wallEditCover })));
  for (const field of ["wallYear", "wallCategory"]) {
    content.querySelector("#" + field)?.addEventListener("change", (event) => {
      state[field] = event.target.value;
      if (state.wallLoading) startWallLoading();
      else { releaseWallImage(); render(); }
    });
  }
  content.querySelector("#generateWall")?.addEventListener("click", startWallLoading);
  content.querySelectorAll("[data-wall-page]").forEach(button => button.addEventListener("click", () => {
    const direction = button.dataset.wallPage;
    state.wallPage += direction === "next" ? 1 : -1;
    render();
    (content.querySelector(`[data-wall-page="${direction}"]:enabled`) || content.querySelector("#openWallImage"))?.focus({ preventScroll: true });
  }));
  content.querySelector("#openWallImage")?.addEventListener("click", () => {
    const page = state.wallPages[state.wallPage];
    if (page) window.open(page.url, "_blank", "noopener,noreferrer");
  });
  content.querySelector("#saveWall")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = "正在准备图片…";
    try { await saveCollectionWall(); }
    catch (error) { if (error?.name !== "AbortError") showToast("图片保存失败，请稍后重试"); }
    finally {
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = '<i data-lucide="image-down"></i>保存到相册';
        window.lucide?.createIcons?.();
      }
    }
  });
}

function bindStatementButtons(root) {
  root.querySelectorAll('[data-statement][role="button"]').forEach(button => button.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); button.click(); }
  }));
  root.querySelectorAll("[data-statement], [data-month-ledger]").forEach(button => button.addEventListener("click", () => {
    const cashMonth = button.closest(".dashboard-cash")?.dataset.month.split("-").map(Number);
    const period = cashMonth ? [cashMonth[0], "month", cashMonth[1]]
      : state.route === "dashboard" ? [state.selectedYear, state.dashboardPeriod, businessMonth()]
      : state.route === "life" ? [state.lifeYear, state.lifePeriod, state.lifeMonth] : ["all","year",businessMonth()];
    const [year, range, month] = period;
    state.ledger = { year: button.dataset.statement === "history" && state.route !== "life" ? "all" : year, period: button.dataset.statement === "history" && state.route !== "life" ? "year" : range, month, source: "", filter: button.dataset.monthLedger || button.dataset.statement, search: "", limit: 40 };
    navigate("collection-ledger");
  }));
}

function bindViewEvents() {
  if (state.route === "investment") content.querySelector(".inv-recent, .inv-panel")?.insertAdjacentHTML("beforebegin", paymentOutlook());
  content.querySelectorAll("[data-payment-scope]").forEach(button => button.addEventListener("click", event => {
    const { paymentScope } = button.dataset;
    MiniInvestmentUI.openNotes("preorder", paymentScope, event.detail === 0 ? { control: "payment-outlook", paymentScope } : null);
  }));
  bindCommonButtons();
  bindStatementButtons(content);
  if (state.route === "dashboard") bindExpenseCards(content);
  content.querySelector("[data-month-expenses]")?.addEventListener("click", () => {
    const [year, month] = state.savingsMonth.split("-").map(Number);
    Object.assign(state, { lifeYear: year, lifePeriod: "month", lifeMonth: month, lifeSearch: "", lifeCategory: "全部", lifeLimit: 40 });
    navigate("life");
  });
  content.querySelectorAll("[data-buyer-handoff]").forEach(link => link.addEventListener("click", rememberRouteState));
  MiniInvestmentUI.bind();
  MiniOperationUI.bind();
  MiniImportUI.bind();
  if (state.route === "life") bindLifeEvents();
  if (state.route === "collection-ledger") bindCollectionLedgerEvents();
  if (state.route === "buyer-orders") bindExpenseCards(content);
  if (state.route === "buyer-order-detail" && content.querySelector("[data-buyer-detail]")) bindBuyerOrderDetail();
  if (state.route === "savings") bindSavingsEvents();
  if (state.route === "collection") bindCollectionEvents();
  if (state.route === "profile") {
    bindProfileEvents();
    if (!localProfileData) {
      loadLocalProfile().then(() => {
        if (state.route !== "profile") return;
        const scrollTop = content.scrollTop;
        render();
        content.scrollTop = scrollTop;
      });
    }
  }
  if (state.route === "collection-wall") bindCollectionWallEvents();
  if (state.route === "add") bindAddEvents();
  if (state.route === "life-add") bindLifeAddEvents();
}

function loadLocalProfile() {
  localProfileData ??= Promise.allSettled([
    operationStore.getState("profile-avatar").then(saved => {
      state.profileAvatar ||= saved?.src || "";
    }),
    MiniImportUI.loadIndex(),
  ]);
  return localProfileData;
}

async function hydrateProfileSnapshot() {
  try {
    const session = await fetch("../api-snapshots/app-session.json").then((response) => response.json());
    if (session.user) state.profile = { ...session.user, authenticated: session.authenticated };
    if (state.route === "profile") {
      const username = state.profile.username || "本地镜像";
      const name = content.querySelector("#profileUsername");
      const initial = content.querySelector("#profileInitial");
      if (name) name.textContent = username;
      if (initial) initial.textContent = username.slice(0, 1);
    }
  } catch {}
}

tabbar.addEventListener("click", (event) => {
  const button = event.target.closest("[data-route]");
  if (button) navigate(button.dataset.route);
});
function openWorkspaceHome(event) {
  if (workspace?.pane) return;
  if (!operationStore.snapshot || !window.WanwuWorkspaceHome || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (state.route !== "workspace-home") navigate("workspace-home");
}
workspaceHomeLink.addEventListener("click", openWorkspaceHome);
workspaceTabHome.addEventListener("click", openWorkspaceHome);
workspaceTabMy.addEventListener("click", () => {
  if (state.route !== "profile") navigate("profile");
});
workspace?.watch(refreshWorkspaceLayout);
floatingAdd.addEventListener("click", () => navigate(state.route === "life" ? "life-add" : "add"));
headerBack.addEventListener("click", () => {
  state.editingId = "";
  state.editingExpenseId = "";
  goBack();
});
// Back/Forward can fire popstate followed by hashchange. Rebuilding a
// second time discards focus or input already moved by the user. Always
// restore history entries (even at the same URL), and keep fragment-only
// navigation working when no popstate was delivered.
window.addEventListener("popstate", restoreRouteState);
window.addEventListener("hashchange", event => {
  if (event.newURL && event.newURL !== location.href) return;
  if (renderedRouteUrl !== location.href) restoreRouteState();
});
window.addEventListener("pagehide", () => { rememberFormDraft(); rememberRouteState(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshWorkspaceData().catch(() => {});
  autoCheckVersion();
});
function markCollectionCoverLoaded(image) {
  if (!image.matches?.("img[data-record-image]") || !image.complete || !image.naturalWidth || image.classList.contains("loaded")) return;
  image.classList.add("loaded");
  const id = image.closest("[data-record-id]")?.dataset.recordId;
  state.failedCovers.delete(id);
  if (image.dataset.coverAttempt === "fallback") {
    const record = state.records.find(item => String(item.id) === id);
    if (record) state.coverRetries.set(id, { image: getRecordImage(record), url: image.src, attempt: "fallback" });
  } else {
    state.coverRetries.delete(id);
  }
  reportExternalCover(image, "collection-cover-rendered");
}

content.addEventListener("load", event => markCollectionCoverLoaded(event.target), true);
content.addEventListener("error", (event) => {
  const image = event.target;
  if (!image.matches?.("img[data-record-image]")) return;
  const id = image.closest("[data-record-id]")?.dataset.recordId;
  const record = state.records.find(item => String(item.id) === id);
  const holder = image.parentElement;
  if (!record || !holder) return;
  reportExternalCover(image, "collection-cover-failed");
  const source = getRecordImage(record);
  const attempt = image.dataset.coverAttempt;
  if (attempt === "initial" && navigator.onLine && /^(https?:|\/\/)/i.test(image.src)) {
    image.dataset.coverAttempt = "retry";
    window.setTimeout(() => {
      if (image.isConnected) {
        image.removeAttribute("src");
        image.src = coverRetryUrl(source);
      }
    }, 200);
    return;
  }
  const fallback = normalizeAssetUrl(record.catalogCoverImage || "");
  if (fallback && fallback !== source && attempt !== "fallback") {
    image.dataset.coverAttempt = "fallback";
    image.src = fallback;
    return;
  }
  state.failedCovers.set(id, source);
  holder.classList.add("image-load-failed");
  image.remove();
  holder.insertAdjacentHTML("afterbegin", '<i data-lucide="image-off"></i>');
  window.lucide?.createIcons?.();
}, true);
window.addEventListener("online", () => {
  if (profileVersion.failed) {
    profileVersion.checkedAt = null;
    autoCheckVersion(true);
  }
  if (state.route !== "collection" || !state.failedCovers.size) return;
  const scrollTop = content.scrollTop;
  retryCollectionCovers();
  render();
  content.scrollTop = scrollTop;
});
content.addEventListener("scroll", () => {
  content.classList.add("is-scrolling");
  window.clearTimeout(scrollIndicatorTimer);
  const route = location.hash;
  scrollIndicatorTimer = window.setTimeout(() => {
    content.classList.remove("is-scrolling");
    // Chromium can snapshot reload state before pagehide. Write the settled
    // list position once, without overwriting newer search or pagination state.
    if (route === location.hash && ["life", "collection", "collection-ledger", "buyer-orders", "investment-records", "preorder-notes", "sale-notes"].includes(state.route)
        && history.state?.scrollTop !== content.scrollTop) {
      history.replaceState({ ...history.state, scrollTop: content.scrollTop }, "");
    }
  }, 550);
}, { passive: true });

document.addEventListener('submit', event => { if (operationSaving) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
document.addEventListener('click', event => { if (operationSaving && !event.target.closest('dialog.workspace-dialog') && event.target.closest('button,a,[role=button]')) { event.preventDefault(); event.stopImmediatePropagation(); showToast('正在保存，请稍候'); } }, true);
window.wanwuReady = (async () => {
  const legacyBackupRoute = /^#\/?backup(?:\?|$)/.test(location.hash);
  const openBackupPanel = legacyBackupRoute || workspaceParams.get("panel") === "backup";
  if (legacyBackupRoute || (openBackupPanel && !location.hash)) history.replaceState(history.state, "", "#/profile");
  if (currentRoute() === "collection-ledger" && new URLSearchParams(location.hash.split("?")[1]).get("review") === "history") {
    Object.assign(state.ledger, { filter: "history", year: "all" });
  }
  state.route = currentRoute();
  refreshWorkspaceLayout();
  if (state.route === "profile") {
    document.getElementById("workspaceInitial")?.insertAdjacentHTML("afterbegin", profileVersionMarkup());
    bindProfileVersion();
    window.lucide?.createIcons?.();
  }
  const { snapshot, migrated } = await operationStore.open(workspaceBusiness.loadLegacy);
  applyBusinessSnapshot(snapshot);
  const savedCovers = await operationStore.getState("recovered-collection-covers").catch(() => null);
  for (const entry of savedCovers?.entries || []) recoveredCollectionCovers.set(entry.id, entry);
  if (currentRoute() === "profile") await loadLocalProfile();
  const categories = MiniProgramData.normalizeCategoryConfig(state.collectionCategories, state.records, DEFAULT_COLLECTION_CATEGORIES);
  const repaired = MiniProgramData.canonicalizeRecordCategories(state.records, categories).map(record => {
    const reconciled = repairBackupRecord(record);
    return reconciled.status !== "已卖出" && reconciled.sale?.status === "sold" ? MiniInvestment.normalizeRecord(reconciled) : reconciled;
  });
  const reconciled = MiniBuyerBackup.reconcile({ ...snapshot, records: repaired, collectionCategories: categories });
  if (!MiniOperation.equal(snapshot, collectionLedger.migrateSnapshot(reconciled))) {
    try { await persistBusiness(reconciled, '升级收藏与生活记账', { mode: 'migration' }); }
    catch (error) {
      if (error.code !== 'STALE_REVISION') throw error;
      const current = await operationStore.getState();
      if (!current || collectionLedger.migrateSnapshot(current.snapshot) !== current.snapshot) throw error;
      operationStore.adopt(current);
      applyBusinessSnapshot(current.snapshot);
    }
  } else if (migrated) {
    try { syncCompatibility(snapshot, "迁移本机数据").write(); } catch {}
  }
  state.selectedYear = Math.max(businessYear(), ...state.records.map(yearOf).filter(Number.isInteger));
  if (!location.hash) history.replaceState(null, '', '#/dashboard');
  if (openBackupPanel) {
    const openVault = () => {
      if (workspaceVaultFocused || state.route !== "profile") return;
      const vault = content.querySelector(".data-vault");
      if (!vault) return;
      workspaceVaultFocused = true;
      vault.scrollIntoView({ block: "start" });
    };
    requestAnimationFrame(openVault);
  }
  restoreRouteState();
  try {
    const target = sessionStorage.getItem(APP_UPDATE_TARGET_KEY);
    if (target === appVersion) {
      sessionStorage.removeItem(APP_UPDATE_TARGET_KEY);
      showToast(`已更新到 v${appVersion}`);
    }
  } catch {}
  hydrateProfileSnapshot();
  void refreshWorkspaceData().catch(() => {});
})().catch(error => {
  const initialStatus = document.getElementById("workspaceInitialStatus");
  if (initialStatus) {
    initialStatus.textContent = error.message || "无法读取本机资料，请重试。";
    document.getElementById("retryWorkspaceInitial").hidden = false;
    return;
  }
  content.innerHTML = `<section class="page"><div class="empty-state"><p>${escapeHtml(error.message)}</p><button type="button" id="retryOperationStorage">重新加载</button></div></section>`;
  content.querySelector('#retryOperationStorage').onclick = () => location.reload();
});

if (navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener("controllerchange", scheduleCoverWarmup);
  // Start after the page's own scripts and initial view are ready.
  window.wanwuReady.then(() => navigator.serviceWorker.register("./offline-worker.js", { updateViaCache: "none" })).catch(() => {});
}
