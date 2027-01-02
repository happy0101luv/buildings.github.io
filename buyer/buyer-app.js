import {
  actualProfit, calculatedPayout, cancelSale, cardFinanceLane, channels, countOrderUnits, commitImport, createBackup, dateFields, dealPrice, estimatedProfit, estimateXianyuFee, findOperationTransfer,
  formatMoney, getImportConflict, getOperation, getTransfer, getVersionReview, hasWechat, hasXianyu, imageBytes,
  imageLimit, imageTypes, isEstimatedOrder, isWechatPaid, listOperations, listTransfers, listVersions, localDate, logExport, mailModes, migrateStorage, moneyFields,
  normalizeRecord, observeStorage, operationChildren, operationClock, operationDay, operationField, operationTypes, paymentStates,
  prepareImport, profitBreakdown, readArchive, readOperationLogs, readVersionArchive, realPayout, recordTransferAttempt,
  sharedSellerPostage, shippingPayers, statusLabels, summarizeOrderProfits, textFields,
} from './records.js?v=1.4.49';
import * as legacyRecords from './records.js?v=1.4.49';
import { parseShippingDetails } from './shipping-address.mjs';

let enhancedControls;

function syncBuyerControls(scope) {
  enhancedControls?.syncBuyerControls(scope);
}

function focusBuyerControl(control) {
  if (enhancedControls) return enhancedControls.focusBuyerControl(control);
  control?.focus({ preventScroll: true });
  control?.scrollIntoView({ block: 'nearest' });
}

function confirmDiscardEdits(container) {
  if (enhancedControls) return enhancedControls.confirmDiscardEdits(container);
  return WorkspaceDialog.confirm({
    title: '退出编辑？', message: '本次修改还没保存，退出后将丢失这些修改。',
    confirmText: '放弃修改', cancelText: '继续编辑', danger: true,
  });
}

async function enhanceBuyerControls() {
  const script = document.querySelector('link[data-buyer-controls]');
  const styles = document.querySelector('link[data-buyer-control-styles]');
  if (!script || !styles) return;
  const cssReady = new Promise((resolve, reject) => {
    styles.onload = resolve;
    styles.onerror = reject;
    styles.rel = 'stylesheet';
  });
  let controls;
  try {
    [controls] = await Promise.all([import(script.href), cssReady]);
  } catch {
    // The list and the original HTML form work without the optional widgets.
    return;
  }
  function mount() {
    // Do not replace a focused field mid-composition or while a picker is open.
    if (document.activeElement?.matches('input, select, textarea')) {
      document.addEventListener('focusout', () => setTimeout(mount, 0), { once: true });
      return;
    }
    controls.mountBuyerControls();
    enhancedControls = controls;
  }
  mount();
}

const byId = (id) => document.getElementById(id);
const editor = byId('editor');
const editorForm = byId('editorForm');
const orderDetail = byId('orderDetail');
const orderDetailBody = byId('orderDetailBody');
const newButton = byId('newRecord');
const backup = byId('backup');
const activity = byId('dataActivity');
const profitBoard = byId('profitBoard');
const list = byId('recordList');
const search = byId('search');
const channelFilter = byId('channelFilter');
const workspaceParams = new URLSearchParams(location.search);
const sharedBuyer = new URL('.', import.meta.url).pathname.endsWith('/buyer/');
const backupHandoff = !sharedBuyer && workspaceParams.get('panel') === 'backup' && workspaceParams.get('from') === 'my';
const legacyBuyer = !sharedBuyer && (workspaceParams.get('legacy') === '1' || backupHandoff);
if (!sharedBuyer && !legacyBuyer) {
  location.replace(`http://127.0.0.1:4322/workspace/buyer/${location.search}`);
  await new Promise(() => {});
}
const inWorkspace = sharedBuyer || backupHandoff;
if (sharedBuyer) await import(new URL('../assets/workspace-navigation.js?v=8', location.href).href);
const workspace = window.WanwuWorkspace;
if (sharedBuyer && (workspaceParams.get('panel') === 'backup' || /^#\/?backup(?:\?|$)/.test(location.hash))) {
  location.replace(workspace.url('my', { from: 'buyer', panel: 'backup' }));
  await new Promise(() => {});
}
const records = sharedBuyer ? await import('./workspace-records.js?v=1.4.49') : legacyRecords;
const { getDashboard, getRecordDetail, getSelectedOrderCards, readReceiptOriginal, readReceiptThumbnail, statusOf } = records;
const phoneViewport = matchMedia('(max-width: 660px)');
const viewPreferenceKey = 'buyer-view-mode';
const workspaceListKey = 'buyer-workspace-list';
const field = (name) => editorForm.elements.namedItem(name);
const editableMoneyFields = moneyFields.filter((key) => !['payoutAmount', 'expectedPostage'].includes(key));
const payoutInputs = ['price', 'postageQuote', 'expectedFee'];
const tradeStages = [...editorForm.querySelectorAll('[data-trade-stage]')];
const broadcast = new BroadcastChannel('buyer-tracker');
const actionLabels = {
  unsold: ['登记成交', 'dealSection'], cancelled: ['登记成交', 'dealSection'], ship: ['登记发货', 'shippingSection'],
  confirm: ['确认收货', 'confirmationSection'], payout: ['登记到账', 'settlementSection'],
  review: ['核对资料', 'settlementSection'], settled: ['查看收益', 'settlementSection'], archived: ['查看详情', 'productSection'],
};
const escaping = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const dashboardCacheKey = 'buyer-dashboard-v1';
const pageSize = 30;
let pageLimit = pageSize;
let readController;
let readTimer;
let detailGeneration = 0;
let openedDetail;
let detailPhotoUrls = [];
let dataState = 'opening';
let readError = '';
let waitingForList = true;
let slowRead = false;
let migrationError = '';
let migrationDone = false;
let migrationRunning = false;
let migrationRefresh;
let listMarkup = '';
let currentFilter = 'all';
let editing;
let recalculateLegacyPayout = false;
let platformFeeInputMode = 'initial';
let recalculateLegacyFreight = false;
let postageFromShare = false;
let activeStage = 'productSection';
let dealAccessible = false;
let photos = [];
// Kept only in this editor and its draft. Saved photos belong to the saved order.
let photoSources = [];
let photoUrls = [];
let thumbnailGeneration = 0;
let receiptGeneration = 0;
let originalReceiptUrl;
let dirty = false;
let saving = false;
let confirmingExit = false;
let addingPhotos = false;
let importJob = null;
let activityBusy = false;
let toastTime;
let selectedPeriod = '';
let editorGeneration = 0;
const orderDraftKey = 'shoufang-buyer-order-draft';
const chosenView = readViewPreference();
if (inWorkspace) restoreWorkspaceList();
let dashboard = readDashboardCache();
let dashboardKey = dashboard ? JSON.stringify(['all', '', '']) : '';
let fromCache = Boolean(dashboard);
const selectedOrderIds = new Set();
let selectingOrders = false;
const selectionKey = 'buyer-reload-selection';
let offeredLimit = pageSize;
const offeredOrderIds = readSelectionOffer();
const quickProfit = byId('quickProfit');
let profitBoardRead;
let profitBoardMarkup = '';
let profitGroups;
let profitFilter = 'all';

function readDashboardCache() {
  try {
    const raw = localStorage.getItem(dashboardCacheKey);
    if (!raw || raw.length > 48000) return null;
    const saved = JSON.parse(raw);
    if (sharedBuyer && !Number.isSafeInteger(saved.units)) return null;
    if (!saved.overview?.complete || !Number.isSafeInteger(saved.overview.revision) || !Array.isArray(saved.items)
      || saved.items.length > pageSize || saved.items.some((item) => !Object.hasOwn(statusLabels, item.status))) return null;
    return saved;
  } catch { return null; }
}

function writeDashboardCache(data) {
  if (!data.overview.complete) return;
  const items = data.items.slice(0, pageSize).map(({ id, name, units, returnedUnits, channel, mailMode, wechatState, cost, price, status, actual, profit, breakdown }) =>
    ({ id, name, units, returnedUnits, channel, mailMode, wechatState, cost, price, status, actual, profit, breakdown }));
  try {
    localStorage.setItem(dashboardCacheKey, JSON.stringify({ overview: data.overview, items, total: data.total, units: data.units, returnedUnits: data.returnedUnits, more: data.total > items.length }));
  } catch { /* The committed database can be read without a local mirror. */ }
}

function readViewPreference() {
  const requested = workspaceParams.get('view');
  if (requested === 'web' || requested === 'mini') {
    try { localStorage.setItem(viewPreferenceKey, requested); } catch {}
    return requested;
  }
  try {
    const stored = localStorage.getItem(viewPreferenceKey);
    return stored === 'web' || stored === 'mini' ? stored : null;
  } catch {
    return null;
  }
}

function restoreWorkspaceList() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(workspaceListKey));
    if (!saved) return;
    if (typeof saved.period === 'string' && /^\d{4}(-\d{2})?$/.test(saved.period)) selectedPeriod = saved.period;
    if (Object.hasOwn(statusLabels, saved.filter) || saved.filter === 'all') currentFilter = saved.filter;
    if (typeof saved.query === 'string') search.value = saved.query;
    if (Object.hasOwn(channels, saved.channel)) channelFilter.value = saved.channel;
  } catch {}
}

// Only offer a reload of this tab's list. Going Home or following a shortcut starts fresh.
function readSelectionOffer() {
  if (!sharedBuyer) return new Set();
  try {
    const saved = JSON.parse(sessionStorage.getItem(selectionKey));
    sessionStorage.removeItem(selectionKey);
    const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload' || performance.navigation?.type === 1;
    if (reload && saved?.href === location.href && Array.isArray(saved.ids)) {
      if (Number.isSafeInteger(saved.limit) && saved.limit >= pageSize) offeredLimit = saved.limit;
      return new Set(saved.ids.filter(id => typeof id === 'string' && id));
    }
  } catch { /* Session storage may be unavailable. */ }
  return new Set();
}

function rememberSelection() {
  const ids = selectingOrders ? selectedOrderIds : offeredOrderIds;
  try {
    const limit = selectingOrders ? pageLimit : offeredLimit;
    if (ids.size) sessionStorage.setItem(selectionKey, JSON.stringify({ href: location.href, ids: [...ids], limit }));
    else sessionStorage.removeItem(selectionKey);
  } catch { /* Selection remains usable in memory. */ }
}

function saveWorkspaceList() {
  if (!inWorkspace) return;
  try { sessionStorage.setItem(workspaceListKey, JSON.stringify({ filter: currentFilter, query: search.value, channel: channelFilter.value, period: selectedPeriod })); } catch {}
}

function showView() {
  const view = workspace?.view() ?? chosenView ?? (phoneViewport.matches ? 'mini' : 'web');
  document.documentElement.dataset.view = view;
  const home = new URL(workspace?.url('home') ?? byId('workspaceHome').href);
  home.searchParams.set('view', view);
  byId('workspaceHome').href = home.href;
  if (sharedBuyer && workspaceParams.get('from') === 'ledger' && history.length > 1
      && document.referrer && new URL(document.referrer).origin === location.origin) {
    const back = byId('workspaceHome');
    back.textContent = '← 返回原页';
    back.setAttribute('aria-label', '返回原页');
    back.onclick = event => { event.preventDefault(); event.stopPropagation(); history.back(); };
  }
  const backupReturn = byId('backupReturnMy');
  const my = new URL(backupReturn.href);
  my.searchParams.set('view', view);
  backupReturn.href = my.href;
  backupReturn.hidden = !backupHandoff;
  newButton.hidden = legacyBuyer;
  byId('editRecord').hidden = legacyBuyer;
  if (inWorkspace) document.title = `买手 Buyer · ${view === 'mini' ? '小程序版' : '网页版'}`;
}

phoneViewport.addEventListener('change', showView);
workspace?.watch(showView);
window.addEventListener('pagehide', saveWorkspaceList);
showView();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => escaping[character]);
}

function moneyClass(amount) {
  if (amount > 0) return 'is-profit';
  if (amount < 0) return 'is-loss';
  return '';
}

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTime);
  toastTime = setTimeout(() => { toast.hidden = true; }, 3200);
}

function downloadJson(content, filename) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return blob.size;
}

function exportFilename(prefix) {
  const timestamp = new Date().toTimeString().slice(0, 8).replaceAll(':', '-');
  return `${prefix}-${localDate()}-${timestamp}.json`;
}

async function exportJson(title, filename, build, versionId) {
  let bytes;
  try {
    bytes = downloadJson(await build(), filename);
  } catch (error) {
    await recordTransferAttempt({ kind: 'export', status: 'failed', filename, bytes: null, note: error.message }).catch(() => {});
    throw error;
  }
  try {
    await logExport(title, filename, bytes, versionId);
  } catch {
    throw new Error('已发起下载，导出记录保存失败。');
  }
}

function listCriteria() {
  const channel = channelFilter.value;
  const query = search.value.trim();
  return { filter: currentFilter, channel, query, key: JSON.stringify([currentFilter, channel, query]), home: currentFilter === 'all' && !channel && !query };
}

function profitBreakdownMarkup(items) {
  return items.map(({ label, amount, signed }) => `<div><dt>${escapeHtml(label)}</dt><dd>${formatMoney(amount, signed)}</dd></div>`).join('');
}

function orderAction(status, record) {
  if (status === 'payout' && record.channel === 'wechat') return ['登记微信收款', 'dealSection'];
  return actionLabels[status];
}

const orderSuffix = id => records.orderSuffix?.(id) ?? id.slice(-6);
const orderNumber = id => '订单编号：#' + orderSuffix(id);
const collectionNumber = id => '藏品编号：#' + id.slice(-6);

function orderNumberButton(id) {
  const suffix = '#' + escapeHtml(orderSuffix(id));
  return `<button type="button" class="workspace-number" data-copy-number aria-label="复制订单编号 ${suffix}" title="复制订单编号">订单编号：<b class="card-suffix">${suffix}</b></button>`;
}

async function copyOrderNumber(button, message) {
  const value = button.querySelector('.card-suffix').textContent;
  if (message) message.textContent = '';
  if (!await WorkspaceDialog.copyText(button, value, '订单编号')) return;
  const feedback = '已复制订单编号 ' + value;
  if (message) message.textContent = feedback;
  else notify(feedback);
}

function orderUnitsText({ units = 1, returnedUnits = 0 }, label = '已收回') {
  const original = label === '本期收回' || returnedUnits ? '原单 ' : '';
  return `${original}${units} 件` + (returnedUnits ? ` · ${label} ${returnedUnits} 件` : '');
}

function renderCard(record) {
  const { status, actual, profit } = record;
  const meta = [record.buyer && `买家 ${record.buyer}`, channels[record.channel], mailModes[record.mailMode]].filter(Boolean).join(' · ')
    || (record.store ? `购入店铺 ${record.store}` : '购入资料可随时补录');
  const [action, section] = orderAction(status, record);
  const wechatBadge = record.channel === 'wechat' && record.wechatState !== 'none'
    ? `<span class="badge ${record.wechatState}">微信${paymentStates[record.wechatState]}</span>` : '';
  const afterSaleBadge = record.afterSale ? '<span class="badge review">售后待处理</span>' : '';
  const profitLabel = actual ? '净收益' : '预计收益';
  const amounts = [...(record.breakdown ?? [])];
  const progress = record.receiptProgress;
  if (record.channel === 'both' && progress?.received > 0) {
    amounts.push({ label: '已收款', amount: progress.received });
    if (progress.remaining != null) amounts.push({ label: '预计待收', amount: progress.remaining });
  }
  const breakdown = profitBreakdownMarkup(amounts);
  const id = escapeHtml(record.id);
  return `<article class="record-card">
    <div class="card-heading"><div class="card-name">
    ${selectingOrders ? `<label class="card-checkbox"><input type="checkbox" data-select-order="${id}" aria-label="选择 ${escapeHtml(record.name)} · ${escapeHtml(record.buyer || '未填买家')} · ${escapeHtml(orderNumber(record.id))}"></label>` : ''}
    <h3><button class="card-title" type="button" data-record="${id}">${escapeHtml(record.name)}</button></h3></div>
    <div class="card-badges"><span class="badge ${status}">${statusLabels[status]}</span>${wechatBadge}${afterSaleBadge}</div></div>
    <p class="card-meta"><span>${record.units > 1 || record.returnedUnits ? escapeHtml(orderUnitsText(record)) + ' · ' : ''}${escapeHtml(meta)}</span>${orderNumberButton(record.id)}</p>
    ${record.reviewReason ? `<p class="review-reason">${escapeHtml(record.reviewReason)}</p>` : ''}
    <div class="card-bottom"><dl class="card-money">
      <div><dt>购入</dt><dd>${formatMoney(record.cost)}</dd></div>
      <div><dt>${record.receiptOnly ? '微信实收' : '成交'}</dt><dd>${formatMoney(record.price)}</dd></div>
      <div><dt>${profitLabel}</dt><dd class="${moneyClass(profit)}">${formatMoney(profit, true)}</dd></div>
    </dl><button type="button" class="button button-light card-action" data-record="${id}" data-section="${section}">${action}</button></div>
    <div class="card-finance">${breakdown ? `<dl class="card-money" aria-label="收益明细">${breakdown}</dl>` : ''}</div>
  </article>`;
}

function renderStorageNotice() {
  let text = '';
  if (dataState === 'blocked') text = '正在等待其他买手页面释放本机存储，释放后会自动继续。';
  else if (dataState === 'newer') text = '本机存储已升级，请刷新页面。';
  else if (readError) text = fromCache ? `已显示上次保存的交易。${readError}` : readError;
  else if (migrationError) text = `旧资料整理暂缓。${migrationError}`;
  else if (fromCache) text = '已显示上次保存的交易，正在更新。';
  else if (dashboard && !dashboard.overview.complete) text = `正在整理旧记录，已整理 ${dashboard.overview.total} 条。`;
  else if (slowRead) text = '本机记录仍在读取，可先新增商品或打开数据与备份。';
  byId('storageNotice').hidden = !text;
  byId('storageNoticeText').textContent = text;
  byId('retryRecords').hidden = !(readError || migrationError || ['blocked', 'newer'].includes(dataState));
}

function renderProfitAmount(total, amount, signed = true) {
  const formatted = formatMoney(amount, signed);
  if (total.textContent !== formatted) {
    total.textContent = formatted;
    total.style.setProperty('--amount-length', formatted.length);
    total.toggleAttribute('data-wide', formatted.length >= 11);
    total.toggleAttribute('data-extra-wide', formatted.length >= 14);
  }
  total.className = signed ? moneyClass(amount) : '';
}

function renderEstimatedTotal(amountId, countId, amount, count) {
  renderProfitAmount(byId(amountId), amount);
  const description = byId(countId);
  const countLabel = count == null ? '' : `${count} 笔可预估`;
  if (description.textContent !== countLabel) description.textContent = countLabel;
}

function renderFilterContext(criteria, view) {
  const notice = byId('filterContext');
  const active = [criteria.query && '关键词', criteria.channel && (channels[criteria.channel] || '渠道')].filter(Boolean);
  const counts = view?.overview.counts;
  const total = criteria.filter === 'all' && counts
    ? view.overview.total - counts.cancelled - counts.archived : counts?.[criteria.filter];
  notice.hidden = !active.length || !view?.overview.complete || !total || total <= view.total;
  if (notice.hidden) return;
  const label = statusLabels[criteria.filter] || '在用订单';
  byId('filterExplanation').textContent = `已按${active.join('和')}筛选，匹配 ${view.total} 单`;
  byId('showFilterGroup').textContent = `查看全部${label}（${total} 单）`;
}

function renderList() {
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === currentFilter));
  }
  const overview = dashboard?.overview;
  const totals = overview?.complete ? overview : null;
  byId('reviewCount').textContent = totals?.counts?.review ?? '—';
  for (const status of ['ship', 'confirm', 'payout']) byId(`${status}Count`).textContent = totals?.[status] ?? '—';
  const selector = byId('profitPeriod');
  const periods = Object.keys(totals?.periods ?? {}).sort((a, b) => b.slice(0, 4).localeCompare(a.slice(0, 4))
    || a.length - b.length || b.localeCompare(a));
  if (totals && selector.dataset.keys !== periods.join()) {
    selector.replaceChildren(new Option('全部账期', ''), ...periods.map(key => new Option(key.length === 4 ? key + ' 年' : key, key)));
    selector.dataset.keys = periods.join();
  }
  // A cached overview can predate the selected month. Wait for the live list.
  if (totals && !fromCache && selectedPeriod && !periods.includes(selectedPeriod)) {
    selectedPeriod = '';
    saveWorkspaceList();
    notify('原账期已没有记录，已切回全部账期。');
  }
  if (totals) selector.value = periods.includes(selectedPeriod) ? selectedPeriod : '';
  selector.hidden = !periods.length;
  const period = totals?.periods?.[selector.value];
  const netProfit = period?.netProfit ?? totals?.netProfit;
  byId('periodOrders').hidden = !period;
  byId('periodOrders').textContent = period ? `查看这 ${period.orders} 单 ›` : '';
  byId('listTitle').textContent = period ? '交易记录 · 全部账期' : '交易记录';
  renderProfitAmount(byId('profitValue'), netProfit);
  byId('settledCount').textContent = period ? `${period.orders} 单 · 含本期售后` : totals ? `${totals.settled} 笔已结算交易${totals.afterSaleSettled ? ` · 含售后待处理 ${totals.afterSaleSettled} 单` : ""}` : '';
  const estimates = totals?.estimatesReady ? totals : null;
  renderEstimatedTotal('estimatedProfitValue', 'estimatedOrderCount', estimates?.estimatedProfit, estimates?.estimatedCount);
  const criteria = listCriteria();
  const view = dashboardKey === criteria.key ? dashboard : null;
  // Keep the previous layout until the new query completes, but never let the
  // previous result handle clicks, keyboard actions or bulk selection.
  const switching = waitingForList && !view && dashboard && !readError;
  list.setAttribute('aria-busy', String(waitingForList));
  list.inert = Boolean(switching);
  byId('filterContext').inert = Boolean(switching);
  if (switching) {
    byId('loadMoreRecords').disabled = true;
    renderStorageNotice();
    renderOrderSelection();
    return;
  }
  renderFilterContext(criteria, view);
  const visible = view?.items ?? [];
  byId('listCount').textContent = view ? `${view.overview.complete ? '' : '已整理 '}${view.total} 单${view.units == null ? '' : ` · ${view.returnedUnits ? '原单 ' : ''}${view.units} 件`}` : '';
  let markup;
  if (visible.length) markup = visible.map(renderCard).join('');
  else if (readError || migrationError && !waitingForList) {
    markup = '<div class="empty-state"><h3>暂时无法确认本机订单</h3></div>';
  } else if (waitingForList) {
    markup = '<p class="loading">正在读取本机记录…</p>';
  } else if (view && !view.overview.complete) {
    markup = '<p class="loading">正在整理旧记录…</p>';
  } else if (view?.overview.total === 0 && criteria.home) {
    markup = legacyBuyer ? '<div class="empty-state"><h3>旧版买手没有交易记录</h3></div>'
      : '<div class="empty-state"><span class="empty-mark" aria-hidden="true"></span><h3>还没有交易记录</h3><p>先记下商品和购入费用，成交后再补买家与发货信息。</p><button class="text-button" type="button" data-new>新增第一件商品</button></div>';
  } else if (view?.archivedMatches) {
    markup = `<div class="empty-state"><h3>在用订单中没有找到</h3>
      <button class="button button-light" type="button" data-search-archive>已归档有 ${view.archivedMatches} 单，去查看 ›</button>
      <button class="text-button" type="button" data-reset>清除筛选</button></div>`;
  } else {
    markup = '<div class="empty-state"><h3>没有符合条件的商品</h3><button class="text-button" type="button" data-reset>清除筛选</button></div>';
  }
  if (markup !== listMarkup) { listMarkup = markup; list.innerHTML = markup; }
  byId('recordPagination').hidden = !view?.more || fromCache;
  byId('loadMoreRecords').disabled = waitingForList;
  byId('loadMoreRecords').textContent = waitingForList ? '正在加载…' : `加载更多（已显示 ${visible.length} 单）`;
  renderStorageNotice();
  renderOrderSelection();
}

// Count the entire filtered set, even when only the first page has been rendered.
function selectionScope() {
  if (!selectingOrders || fromCache || waitingForList || readError ||
      dashboardKey !== listCriteria().key || !dashboard?.overview.complete) return null;
  if (dashboard.matchingIds) return dashboard.matchingIds;
  return dashboard.more ? null : new Set(dashboard.items.map(row => row.id));
}

function positionQuickProfit() {
  const hide = !selectingOrders || !selectedOrderIds.size || byId('orderSelectionBar').getBoundingClientRect().bottom > 0;
  if (quickProfit.hidden !== hide) quickProfit.hidden = hide;
}

function layoutQuickProfit() {
  // Reserve space before the first check at the end of a long list.
  byId('main').classList.toggle('has-long-selection', selectingOrders && list.offsetHeight + 24 >= innerHeight);
  positionQuickProfit();
}

window.addEventListener('scroll', positionQuickProfit, { passive: true });
window.addEventListener('resize', layoutQuickProfit);

function renderOrderSelection() {
  const toggle = byId('toggleOrderSelection');
  toggle.textContent = selectingOrders ? '结束多选' : '多选订单';
  toggle.setAttribute('aria-pressed', String(selectingOrders));
  byId('orderSelectionBar').hidden = !selectingOrders;
  byId('resumeSelection').hidden = selectingOrders || !offeredOrderIds.size || !dashboard?.overview.complete || fromCache || !!readError;
  byId('restoreOrderSelection').disabled = waitingForList;
  byId('restoreOrderSelection').textContent = `恢复上次选择（${offeredOrderIds.size} 单）`;
  layoutQuickProfit();
  if (!selectingOrders) return;
  const ids = selectionScope();
  const count = selectedOrderIds.size;
  let current = 0;
  if (ids) for (const id of selectedOrderIds) if (ids.has(id)) current++;
  const other = count - current;
  const scope = ids ? `当前 ${current} 单 · 其他 ${other} 单` : waitingForList ? '正在筛选…' : '范围待核对';
  byId('selectedOrderCount').textContent = `已选 ${count} 单` + (count ? ' · ' + scope : '');
  const keep = byId('keepMatchingOrders');
  keep.hidden = !ids || !current || !other;
  keep.setAttribute('aria-label', `只保留当前结果中已选的 ${current} 单`);
  byId('selectMatchingOrders').disabled = !ids?.size || current === ids.size;
  byId('clearOrderSelection').disabled = !count;
  byId('openProfitBoard').disabled = quickProfit.disabled = !count || !ids;
  byId('quickProfitCount').textContent = `已选 ${count} 单`;
  for (const checkbox of list.querySelectorAll('[data-select-order]')) {
    const checked = selectedOrderIds.has(checkbox.dataset.selectOrder);
    checkbox.checked = checked;
    checkbox.closest('.record-card').classList.toggle('is-selected', checked);
  }
}

function selectMatchingOrders() {
  const ids = selectionScope();
  if (!ids) return;
  for (const id of ids) selectedOrderIds.add(id);
  renderOrderSelection();
}

function keepMatchingOrders() {
  const ids = selectionScope();
  if (!ids || ![...selectedOrderIds].some(id => ids.has(id))) return;
  for (const id of selectedOrderIds) if (!ids.has(id)) selectedOrderIds.delete(id);
  renderOrderSelection();
}

function periodPartMarkup(part) {
  const event = part.kind === '售后退款' ? '实际退款' : part.kind === '售后补收' ? '实际补收' : '实际收回';
  const actual = part.actualDate ? `<span class="period-dates"><span>${event} ${escapeHtml(part.actualDate)}</span><span>核算日 ${escapeHtml(part.date)}</span></span>` : '';
  return `<small class="profit-period-part">${actual ? '' : escapeHtml(part.date) + ' · '}${escapeHtml(part.kind)}${part.returnedUnits ? `（${escapeHtml(part.returnedUnits)} 件）` : ''} <span>${formatMoney(part.cents, true)}</span>${actual}</small>`;
}

function selectionPeriodMarkup(period) {
  if (!period) return '';
  if (!period.parts.length) return '<small>本期无入账</small>';
  return period.parts.map(periodPartMarkup).join('');
}

function profitRowAmount(value, label = '') {
  const amount = formatMoney(value, true);
  return `<span class="profit-order-amount"${amount.length >= 10 ? ' data-wide' : ''}><strong class="${moneyClass(value)}">${amount}</strong>${label ? `<small>${label}</small>` : ''}</span>`;
}

function excludedReason(row) {
  if (row.status === 'unsold') return '待卖出';
  if (row.status === 'cancelled' || row.status === 'archived') return statusLabels[row.status];
  if (row.cost == null) return '成本待补';
  if (row.price == null) return '成交价待补';
  return '收益待定';
}

function orderProfitRow(record) {
  const settled = record.actual && record.profit != null;
  const estimated = isEstimatedOrder(record);
  const label = settled ? '已结算收益' : estimated ? '预计收益' : excludedReason(record);
  const details = [statusLabels[record.status], channels[record.channel], orderUnitsText(record, '累计收回')].filter(Boolean).join(' · ');
  const sale = ['unsold', 'cancelled'].includes(record.stage) ? '' :
    `<span>${record.receiptOnly ? '微信实收' : '卖出'} <b>${formatMoney(record.price)}</b></span>`;
  return `<li><button class="profit-order" type="button" data-profit-record="${escapeHtml(record.id)}"${estimated ? ' data-estimated' : ''}>
    <span class="profit-order-name"><strong>${escapeHtml(record.name)}</strong><small class="profit-order-meta">${escapeHtml(record.buyer || '未填买家')} · ${escapeHtml(details)}</small><small>${escapeHtml(orderNumber(record.id))}</small>${selectionPeriodMarkup(record.period)}</span>
    ${profitRowAmount(settled || estimated ? record.profit : null, label)}
    <span class="op-chevron" aria-hidden="true">›</span>
    <span class="profit-order-trade"><span>投入 <b>${formatMoney(record.cost)}</b></span>${sale}</span></button></li>`;
}

function profitBoardNotice(message, retry = false) {
  byId('profitBoardFeedback').hidden = !message;
  byId('profitBoardMessage').textContent = message;
  byId('retryProfitBoard').hidden = !retry;
}

function renderProfitScope({ groups, count, missingPrices }) {
  const reasons = new Map();
  let stock = 0, knownStock = 0;
  for (const row of groups.excluded) {
    const reason = excludedReason(row);
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    if (row.status === 'unsold' && row.cost != null) {
      knownStock++;
      stock += row.cost;
    }
  }
  const notes = [];
  if (reasons.size) {
    const items = [...reasons].map(([reason, n]) => {
      const extra = reason === '待卖出' && knownStock ? `（${knownStock < n ? '已知' : ''}本金 ${formatMoney(stock)}）` : '';
      return `${n} 单${reason}${extra}`;
    });
    notes.push(`已计入 ${count} 单。另有${items.join('、')}，未计入汇总。`);
  }
  if (missingPrices) notes.push(`${missingPrices} 单缺成交价，卖出仅统计已知金额，收益按收款记录计算。`);
  const scope = byId('profitScope');
  scope.textContent = notes.join(' ');
  scope.hidden = !notes.length;
}

function showProfitDetails(open) {
  const toggle = byId('toggleProfitDetails');
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? '收起明细' : '计算明细';
  byId('profitDetails').hidden = !open;
}

function renderProfitTotals(summary) {
  const { groups, total, estimated, settled, charges, cost, sales, count, missingPrices } = summary;
  const expected = groups.estimated.length;
  renderProfitAmount(byId('selectedProfitTotal'), total);
  renderProfitAmount(byId('selectedEstimatedProfit'), estimated);
  const estimateButton = byId('showEstimatedOrders');
  estimateButton.hidden = !expected;
  estimateButton.setAttribute('aria-label', `含预计收益 ${formatMoney(estimated, true)}，查看 ${expected} 单预计收益`);
  renderProfitAmount(byId('selectedCost'), cost, false);
  renderProfitAmount(byId('selectedSales'), sales, false);
  const salesLabel = missingPrices ? '已知卖出金额' : '卖出总额';
  byId('selectedSalesLabel').textContent = salesLabel;
  byId('selectedSettledCount').textContent = `已结算 · ${groups.settled.length} 单`;
  renderProfitAmount(byId('selectedSettledProfit'), count ? settled : null);
  renderProfitScope(summary);
  byId('toggleProfitDetails').disabled = !count;
  if (!count) showProfitDetails(false);
  const items = [
    ...(sales == null ? [] : [{ label: salesLabel, amount: sales, signed: false }]),
    { label: '购入成本', amount: -cost },
    ...[...charges].filter(([, amount]) => amount).map(([label, amount]) => ({ label, amount, signed: true })),
    { label: expected ? '净收益（含预计）' : '净收益', amount: total, signed: true },
  ];
  byId('profitCalculations').innerHTML = count ? profitBreakdownMarkup(items) : '';
  const notes = [];
  if (expected) notes.push(`净收益含 ${expected} 单预计收益，预计收益不等于待收货款。`);
  if (charges.get('到账差额')) notes.push('到账差额为实收与按成交价、邮费及手续费推算金额的差额。');
  if (groups.settled.length) notes.push('已结算部分按实收核算，费用只扣一次。');
  byId('profitExplanation').textContent = notes.join(' ');
}

function renderProfitOrders() {
  const { all, posted } = profitGroups;
  const button = byId('onlyPostedOrders');
  button.hidden = !posted.length || posted.length === all.length;
  if (!profitGroups[profitFilter]?.length || (profitFilter === 'posted' && button.hidden)) profitFilter = 'all';
  const onlyPosted = profitFilter === 'posted';
  button.textContent = onlyPosted ? `查看全部（${all.length} 单）` : `只看本期有入账（${posted.length} 单）`;
  byId('profitOrdersTitle').textContent = onlyPosted ? '本期入账' : '每单收益';
  const labels = { all: '全部', estimated: '预计', settled: '已结算', excluded: '未计入' };
  byId('profitFilters').hidden = !all.length;
  for (const filter of byId('profitFilters').children) {
    const key = filter.dataset.profitFilter;
    const size = profitGroups[key].length;
    filter.hidden = !size;
    filter.textContent = `${labels[key]} ${size}`;
    filter.setAttribute('aria-pressed', String(profitFilter === key));
  }
  const markup = profitGroups[profitFilter].map(orderProfitRow).join('');
  if (profitBoardMarkup !== markup) {
    byId('profitOrderList').innerHTML = markup;
    profitBoardMarkup = markup;
  }
}

function filterProfitOrders(filter) {
  profitFilter = filter;
  renderProfitOrders();
  saveBoardPosition();
}

byId('profitFilters').addEventListener('click', event => {
  const button = event.target.closest('[data-profit-filter]');
  if (button) filterProfitOrders(button.dataset.profitFilter);
});
byId('showEstimatedOrders').addEventListener('click', () => filterProfitOrders('estimated'));
byId('onlyPostedOrders').addEventListener('click', () => filterProfitOrders(profitFilter === 'posted' ? 'all' : 'posted'));
byId('toggleProfitDetails').addEventListener('click', () => {
  showProfitDetails(byId('profitDetails').hidden);
  saveBoardPosition();
});

async function renderProfitBoard() {
  profitBoardRead?.abort();
  const controller = new AbortController();
  const ids = [...selectedOrderIds];
  profitBoardRead = controller;
  const summary = byId('profitBoardSummary');
  const orderList = byId('profitOrderList');
  orderList.setAttribute('aria-busy', 'true');
  if (!orderList.children.length) profitBoardNotice('正在读取所选订单…');
  try {
    const period = sharedBuyer ? selectedPeriod : '';
    const rows = await getSelectedOrderCards(ids, controller.signal, period);
    if (!profitBoard.open || profitBoardRead !== controller) return;
    const totals = summarizeOrderProfits(rows);
    profitGroups = totals.groups;
    renderProfitTotals(totals);
    byId('selectedPeriodPanel').hidden = !period;
    if (period) {
      const { posted } = profitGroups;
      const amount = posted.reduce((sum, row) => sum + row.period.total, 0);
      byId('selectedPeriodLabel').textContent = period + ' · 本期净收益';
      byId('selectedPeriodCount').textContent = `${posted.length} 单有入账 · 按入账日`;
      renderProfitAmount(byId('selectedPeriodProfit'), amount);
    }
    const matches = selectionScope();
    const other = matches && ids.filter(id => !matches.has(id)).length;
    const quantity = rows.length === ids.length ? ` · ${orderUnitsText(countOrderUnits(rows))}` : '';
    summary.textContent = `已选 ${ids.length} 单${quantity}${other ? `（含其他结果 ${other} 单）` : ''}`;
    renderProfitOrders();
    profitBoardNotice(rows.length < ids.length ? `${ids.length - rows.length} 单暂时无法读取，可以重试。` : '', rows.length < ids.length);
  } catch (error) {
    if (profitBoard.open && profitBoardRead === controller && error.name !== 'AbortError') profitBoardNotice(error.message, true);
  } finally {
    if (profitBoardRead === controller) orderList.setAttribute('aria-busy', 'false');
  }
}

async function refreshRecords() {
  clearTimeout(readTimer);
  readController?.abort();
  const controller = new AbortController();
  readController = controller;
  const criteria = listCriteria();
  waitingForList = true;
  slowRead = false;
  readError = '';
  renderList();
  const slowTimer = setTimeout(() => { if (controller === readController) { slowRead = true; renderStorageNotice(); } }, 550);
  let deadline;
  try {
    const loading = getDashboard({ ...criteria, limit: pageLimit, includeMatchingIds: selectingOrders,
      selectionIds: selectingOrders ? selectedOrderIds : offeredOrderIds, signal: controller.signal });
    const waitLimit = new Promise((_, reject) => {
      deadline = setTimeout(() => {
        reject(new Error('本机记录读取超时，请重试。'));
        controller.abort();
      }, records.listReadTimeout ?? 5000);
    });
    const stored = await Promise.race([loading, waitLimit]);
    if (controller !== readController) return;
    // Check existence against the entire order index, including other filters and pages.
    for (const id of stored.missingIds ?? []) {
      selectedOrderIds.delete(id);
      offeredOrderIds.delete(id);
    }
    dashboard = stored;
    if (sharedBuyer) dataState = 'ready';
    dashboardKey = criteria.key;
    fromCache = false;
    readError = '';
    if (criteria.home) writeDashboardCache(stored);
  } catch (error) {
    if (controller === readController && error.name !== 'AbortError') {
      readError = error.message || '本机记录读取失败，请重试。';
    }
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(deadline);
    if (controller === readController) {
      waitingForList = false;
      slowRead = false;
      renderList();
    }
  }
}

function filterRecords(event) {
  // Keep the viewport anchored through intermediate WebKit layouts. A list-only
  // minimum depends on the changing height of the summary, toolbar and notices.
  const main = byId('main');
  const preserve = window.scrollY > 0 && byId('filters').getBoundingClientRect().bottom > 0;
  main.style.minHeight = preserve ? `calc(100dvh - ${Math.floor(main.getBoundingClientRect().top)}px)` : '';
  pageLimit = pageSize;
  readController?.abort();
  readController = undefined;
  clearTimeout(readTimer);
  if (event?.type !== 'input') {
    void refreshRecords();
    return;
  }
  waitingForList = true;
  readError = '';
  renderList();
  readTimer = setTimeout(() => { void refreshRecords(); }, 90);
}

function setFilter(value) {
  currentFilter = value;
  filterRecords();
  const bar = byId('filters');
  const selected = bar.querySelector('[aria-pressed="true"]');
  if (selected && bar.scrollWidth > bar.clientWidth) {
    const bounds = bar.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.left < bounds.left) bar.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) bar.scrollLeft += item.right - bounds.right;
  }
}

function loadMoreRecords() {
  if (waitingForList || dashboardKey !== listCriteria().key || !dashboard?.more) return;
  pageLimit += pageSize;
  void refreshRecords();
}

function amountFromInput(value) {
  const text = value.trim();
  if (!text) return null;
  if (!/^(?:\d{1,8}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return NaN;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function appendAdjustment(entry = { id: crypto.randomUUID(), date: localDate(), cents: null }) {
  const row = document.createElement('div');
  row.className = 'after-sale-entry';
  row.dataset.adjustmentId = entry.id;
  row.innerHTML = `<label>类型<select data-adjustment-kind><option value="refund">退款</option><option value="extra">补收</option></select></label>
    <label>金额（元）<input data-adjustment-amount inputmode="decimal" maxlength="11"></label>
    <label>实际日期<input data-adjustment-date type="date"></label><button type="button" class="button button-light" data-remove-adjustment>移除</button>`;
  row.querySelector('[data-adjustment-kind]').value = entry.cents > 0 ? 'extra' : 'refund';
  row.querySelector('[data-adjustment-amount]').value = entry.cents == null ? '' : (Math.abs(entry.cents) / 100).toFixed(2);
  row.querySelector('[data-adjustment-date]').value = entry.date;
  byId('afterSaleEntries').append(row);
  return row.querySelector('[data-adjustment-amount]');
}

const adjustmentValues = row => [...row.querySelectorAll('select,input')].map(input => input.value);
const editorDraftControls = () => [...editorForm.elements].filter(control => (control.name || control.id)
  && control.matches('input:not([type=file]), select, textarea') && !control.closest('.buyer-control, .after-sale-entry'));

function listOrderDrafts() {
  try {
    const drafts = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key !== orderDraftKey && !key.startsWith(orderDraftKey + ':')) continue;
      const draft = JSON.parse(sessionStorage.getItem(key));
      if (draft?.id && draft.fields) drafts.push({ ...draft, key });
    }
    return drafts.sort((a, b) => (b.time || 0) - (a.time || 0));
  } catch { return []; }
}

function showDraftLinks() {
  if (!sharedBuyer) return;
  const root = byId('orderDrafts'), drafts = listOrderDrafts();
  root.hidden = !drafts.length;
  root.querySelector('summary').textContent = '未保存草稿 · ' + drafts.length;
  root.querySelector('div').replaceChildren(...drafts.map(draft => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-light';
    const line = document.createElement('div');
    line.className = 'draft-entry';
    const meta = document.createElement('small');
    const stage = { productSection: '商品与购入', dealSection: '买家与成交', shippingSection: '发货', confirmationSection: '确认收货', settlementSection: '到账与结算' };
    const when = draft.time ? new Date(draft.time).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false }) : '';
    meta.textContent = [stage[draft.activeStage] || '编辑中', when].filter(Boolean).join(' · ');
    button.textContent = (draft.fields.name || '未命名商品') + ' · ' + (draft.isNew ? '草稿编号：#' + orderSuffix(draft.id) : orderNumber(draft.id)) + ' ›';
    button.append(meta);
    button.dataset.resumeDraft = draft.id;
    button.onclick = () => resumeOrderDraft(draft);
    const manage = document.createElement('button');
    manage.type = 'button';
    manage.className = 'button button-light';
    manage.textContent = '核对';
    manage.onclick = async () => {
      try { showDraftReview(draft, draft.isNew ? null : await getRecordDetail(draft.id)); }
      catch (error) { notify(error.message); }
    };
    line.append(button, manage);
    return line;
  }));
}

function showDraftReview(draft, current) {
  const dialog = byId('draftReview');
  if (editor.open || dialog.open) return;
  const conflict = !draft.isNew && (!current || current.revision !== draft.revision);
  byId('draftWarning').textContent = conflict
    ? '原订单已变化，已保留草稿并暂停恢复。可复制备注后再核对原单。'
    : '仅供对照。丢弃草稿不会删除正式订单。';
  const content = byId('draftComparison');
  content.replaceChildren();
  const fields = { name:'商品', store:'店铺', purchaseDate:'购入日期', cost:'购入成本', originItem:'关联藏品', collectionUnits:'成交件数', returnedUnits:'收回件数', buyer:'买家', dealDate:'成交日期', price:'成交价', wechatAmount:'微信实收', verifiedPayout:'净到账', payoutDate:'到账日期', note:'备注' };
  for (const [key, label] of Object.entries(fields)) {
    const value = draft.fields[key] || '';
    const source = current?.[({originItem:'collectionId', verifiedPayout:'payoutAmount'})[key] || key];
    const original = source == null ? '' : moneyFields.includes(key) || key === 'verifiedPayout' ? (source / 100).toFixed(2) : String(source);
    if (key !== 'name' && original === value) continue;
    const row = document.createElement('section');
    for (const text of [label, '草稿　' + (value || '未填'), current && '当前　' + (original || '未填')].filter(Boolean)) {
      const el = document.createElement(row.childElementCount ? 'span' : 'strong');
      el.textContent = text;
      row.append(el);
    }
    content.append(row);
  }
  const note = byId('draftNote'), message = byId('draftMessage');
  message.textContent = '';
  note.value = draft.fields.note || '';
  byId('copyDraft').disabled = !note.value;
  byId('copyDraft').onclick = async () => {
    try { await navigator.clipboard.writeText(note.value); message.textContent = '备注已复制'; }
    catch { note.focus(); note.select(); message.textContent = '请手动复制选中的备注'; }
  };
  byId('discardDraft').onclick = async () => {
    if (!await WorkspaceDialog.confirm({title:'丢弃这份草稿？', message:'未保存的修改与草稿小票将删除，正式订单不受影响。', confirmText:'丢弃草稿', cancelText:'保留', danger:true})) return;
    try {
      const stored = JSON.parse(sessionStorage.getItem(draft.key));
      if (stored?.id !== draft.id || stored.time !== draft.time) throw Error('草稿已变化，请重新核对');
      sessionStorage.removeItem(draft.key);
      if (history.state?.buyerDraft === draft.id) history.replaceState({ ...history.state, buyerDraft:null }, '');
      if (draft.photoKey) void draftWrite.then(() => records.saveDraftPhotos(draft.photoKey, null)).catch(() => {});
      dialog.close();
      showDraftLinks();
      notify('已丢弃这份草稿');
    } catch (error) { message.textContent = error.message; }
  };
  dialog.showModal();
}

function rememberOrderDraft() {
  if (!sharedBuyer || !editor.open || !dirty) return;
  try {
    const fields = Object.fromEntries(editorDraftControls().map(control => [control.name || control.id,
      control.type === 'checkbox' ? control.checked : control.value]));
    const adjustments = [...byId('afterSaleEntries').children].map(row => [row.dataset.adjustmentId, ...adjustmentValues(row)]);
    const key = orderDraftKey + ':' + editing.id;
    sessionStorage.setItem(key, JSON.stringify({ href: location.href, time: Date.now(), sourceStore: editor.dataset.sourceStore, id: editing.id, revision: editing.revision, isNew: editor.dataset.newOrder === 'true',
      activeStage, dealAccessible, recalculateLegacyPayout, recalculateLegacyFreight, postageFromShare, platformFeeInputMode,
      fields, adjustments, sourceEdits: [...sourceEdits], scroll: byId('editorBody').scrollTop, photoKey: editor.dataset.photoDraftKey,
      photoSources, hasPhotoDraft: editor.dataset.photoDraft === 'true' }));
    if (editor.dataset.draftStorage === orderDraftKey) sessionStorage.removeItem(orderDraftKey);
    editor.dataset.draftStorage = key;
    if (history.state?.buyerDraft !== editing.id) history.replaceState({ ...history.state, buyerDraft: editing.id }, '');
    return true;
  } catch {
    byId('editorMessage').textContent = '草稿未能写入本机，刷新前请先保存订单。';
    return false;
  }
}

let draftWrite = Promise.resolve();
function forgetOrderDraft(id) {
  if (!sharedBuyer) return;
  try {
    if (editor.dataset.draftStorage) sessionStorage.removeItem(editor.dataset.draftStorage);
    history.replaceState({ ...history.state, buyerDraft: null }, '');
    showDraftLinks();
  } catch {}
  if (id) void draftWrite.then(() => records.saveDraftPhotos(id, null)).catch(() => {});
}

async function resumeOrderDraft(draft) {
  try {
    if (!draft || !sharedBuyer || editor.open) return;
    const found = draft.isNew ? null : await getRecordDetail(draft.id);
    if (!draft.isNew && (!found || found.revision !== draft.revision)) {
      showDraftReview(draft, found);
      return;
    }
    const storedPhotos = draft.hasPhotoDraft && draft.photoKey ? await records.readDraftPhotos(draft.photoKey).catch(() => null) : null;
    if (editor.open) return;
    openEditor(found, 'productSection', '', draft);
    editor.dataset.draftStorage = draft.key;
    editor.dataset.sourceStore = draft.sourceStore || '';
    editing.id = draft.id;
    if (draft.photoKey) editor.dataset.photoDraftKey = draft.photoKey;
    activeStage = draft.activeStage;
    dealAccessible = draft.dealAccessible;
    recalculateLegacyPayout = draft.recalculateLegacyPayout;
    recalculateLegacyFreight = draft.recalculateLegacyFreight;
    postageFromShare = draft.postageFromShare;
    platformFeeInputMode = draft.platformFeeInputMode;
    for (const control of editorDraftControls()) {
      const value = draft.fields[control.name || control.id];
      if (control.type === 'checkbox') control.checked = Boolean(value);
      else if (typeof value === 'string') control.value = value;
    }
    byId('afterSaleEntries').replaceChildren();
    for (const [id, ...values] of draft.adjustments) {
      appendAdjustment({ id, cents: null, date: '' });
      byId('afterSaleEntries').lastElementChild.querySelectorAll('select,input').forEach((input, index) => { input.value = values[index]; });
    }
    if (storedPhotos) {
      photos = storedPhotos;
      photoSources = photos.map((_, i) => draft.photoSources?.[i] ?? draft.fields.originItem ?? '');
      editor.dataset.photoDraft = 'true';
      renderReceipts();
    }
    dirty = true;
    renderDraft();
    for (const input of byId('stockReturnDates').querySelectorAll('input')) {
      if (typeof draft.fields[input.name] === 'string') {
        input.value = draft.fields[input.name];
        input.dataset.edited = '1';
      }
    }
    renderDraft();
    byId('editorBody').scrollTop = draft.scroll;
    byId('editorMessage').textContent = draft.hasPhotoDraft && !storedPhotos ? '已恢复草稿，未保存的小票请重新添加。' : '已恢复未保存的草稿';
  } catch { notify('草稿读取失败，请在未保存草稿中核对。'); }
}

function applyReturnDates(draft, validate) {
  const container = byId('stockReturnDates');
  const plan = records.planReturns(draft, editing.collectionId === draft.collectionId ? editing : null);
  while (container.childElementCount > plan.length) container.lastElementChild.remove();
  plan.forEach((row, i) => {
    let label = container.children[i];
    if (!label) {
      label = document.createElement('label');
      label.className = 'batch-quantity';
      label.innerHTML = '<span></span><input type="date" name="returnDate' + i + '">';
      container.append(label);
    }
    label.firstElementChild.textContent = (plan.length > 1 ? '第 ' + (i + 1) + ' 次' : '') + '收回 ' + row.units + ' 件的日期';
    const input = label.lastElementChild;
    input.max = localDate();
    input.min = draft.dealDate || '';
    if (!input.dataset.edited && input.value !== row.date) input.value = row.date;
    row.date = input.value;
    if (validate && (!row.date || !input.validity.valid)) {
      failField(input.name, '请核对实物收回日期，不能早于成交或晚于今天。');
    }
  });
  if (plan.length) draft.stockReturns = plan;
}

function draftRecord(validate = false) {
  const value = { ...editing, photos, sold: field('sold').checked, afterSale: field('afterSale').checked };
  for (const key of [...Object.keys(textFields), ...dateFields, 'channel', 'mailMode', 'wechatState', 'shippingPayer']) value[key] = field(key).value.trim();
  const hasSavedPayout = Boolean(editing.payoutDate) && editing.payoutAmount != null;
  const keepSettledPostage = value.mailMode === editing.mailMode && hasSavedPayout && !recalculateLegacyPayout;
  for (const key of editableMoneyFields) {
    const control = field(key);
    if (control.disabled && key !== 'price') {
      if (!['courierTotal', 'sellerPostage'].includes(key) && !(key === 'postageQuote' && keepSettledPostage)) value[key] = null;
      continue;
    }
    const input = key === 'expectedFee' && platformFeeInputMode === 'estimate' ? '' : control.value;
    const amount = amountFromInput(input);
    if (validate && !control.disabled && Number.isNaN(amount)) failField(key, '请输入有效金额，最多八位整数和两位小数。');
    value[key] = control.disabled && Number.isNaN(amount) ? editing.price : amount;
  }
  applyFreightDraft(value);
  if (value.channel === 'both') {
    const legacyReceipt = editing.channel === 'both' && editing.wechatState === 'received' && editing.wechatAmount == null && !editing.wechatDate;
    value.wechatState = value.wechatAmount != null || value.wechatDate || legacyReceipt ? 'received' : 'none';
  } else if (value.channel !== 'wechat') value.wechatState = 'pending';
  if (value.wechatState !== 'received') value.wechatDate = '';
  const useFeeEstimate = hasXianyu(value.channel) && value.expectedFee == null
    && (!hasSavedPayout || editing.feeBasis === 'xianyu-estimate' || platformFeeInputMode !== 'initial' || recalculateLegacyPayout || value.channel !== editing.channel);
  value.feeBasis = useFeeEstimate ? 'xianyu-estimate' : undefined;
  if (value.channel === 'wechat' || !value.channel) {
    value.payoutDate = '';
    value.payoutAmount = null;
    delete value.payoutBasis;
  } else if (editing.payoutBasis === 'calculated' || editing.payoutAmount == null || recalculateLegacyPayout
    || editing.feeBasis !== value.feeBasis || payoutInputs.some((key) => editing[key] !== value[key])) {
    value.payoutBasis = 'calculated';
  }
  if (byId('shippingState').value === 'pending') value.shippedDate = '';
  if (byId('confirmState').value === 'pending' || !value.shippedDate) value.confirmedDate = '';
  if (!value.sold) value.afterSale = false;
  delete value.adjustments;
  value.collectionId = byId('originItem').value || undefined;
  const source = sourceChoices.find(row => row.id === value.collectionId);
  if (source) {
    const units = Number(field('collectionUnits').value);
    const unchanged = value.collectionId === editing.collectionId && units === (editing.collectionUnits ?? source.totalUnits)
      && editing.cost === value.cost;
    const returned = Number(field('returnedUnits').value || 0);
    if (validate && (!Number.isInteger(units) || units < 1 || units > source.quantity)) failField('collectionUnits', '请核对本单成交件数。');
    if (validate && !unchanged && units < source.quantity && (value.cost == null || value.cost > source.cost || source.cost > 0 && value.cost === source.cost))
      failField('cost', '只卖出部分藏品，请填写这部分的实际购入成本。');
    if (validate && (!Number.isInteger(returned) || returned < 0 || returned > units)) failField('returnedUnits', '收回件数不能超过本单成交件数。');
    if (validate && !unchanged && units === source.quantity && value.cost !== source.cost)
      failField('cost', '本单包含全部可售余量，购入成本应为 ' + formatMoney(source.cost) + '。');
    value.collectionUnits = units;
    value.returnedUnits = value.sold && returned || undefined;
  }
  if (validate && value.collectionId && !source && (value.sold || value.collectionId !== editing.collectionId))
    failField('originItem', '原藏品已变化或正在读取，请核对后重新选择。');
  delete value.stockReturns;
  const draft = normalizeRecord(value);
  if (!draft.sellerPostage) delete draft.sellerPostageDate;
  const verified = amountFromInput(field('verifiedPayout').value);
  delete draft.receiptPending;
  delete draft.receiptReviewed;
  if (hasXianyu(draft.channel) && field('verifiedPayout').value.trim()) {
    if (validate && !Number.isSafeInteger(verified)) failField('verifiedPayout', '请填写实际到账金额，最多两位小数。');
    if (validate && !draft.payoutDate) failField('payoutDate', '请填写实际到账日期。');
    if (Number.isSafeInteger(verified) && draft.payoutDate) {
      draft.payoutAmount = verified;
      delete draft.payoutBasis;
      draft.receiptReviewed = true;
    }
  } else if (hasXianyu(draft.channel) && draft.payoutDate) {
    draft.payoutBasis = 'calculated';
    draft.payoutAmount = calculatedPayout(draft);
    draft.receiptPending = true;
  }
  const receipt = realPayout(draft);
  const adjustments = [...byId('afterSaleEntries').children].flatMap(row => {
    const input = row.querySelector('[data-adjustment-amount]');
    const amount = amountFromInput(input.value);
    const date = row.querySelector('[data-adjustment-date]').value;
    if (!amount || !date || !draft.sold || receipt?.amount == null || !receipt.date || date < receipt.date || date > localDate()) {
      if (validate) {
        input.focus();
        throw Error('请为售后款项填写正数金额和实际日期，日期应在原到账日与今天之间。');
      }
      return [];
    }
    return [{ id: row.dataset.adjustmentId, date, cents: row.querySelector('[data-adjustment-kind]').value === 'refund' ? -amount : amount }];
  });
  if (validate && draft.returnedUnits && !adjustments.some(entry => entry.cents < 0))
    failField('returnedUnits', '请先登记退款，或清空实物收回件数。');
  if (adjustments.length) draft.adjustments = adjustments;
  if (records.planReturns) applyReturnDates(draft, validate);
  return draft;
}

function keepsLegacyCollectFreight(value) {
  return value.mailMode === 'collect' && editing.mailMode === 'collect' && editing.shippingBasis !== 'by-method'
    && editing.sellerPostage > 0 && !recalculateLegacyFreight;
}

function applyFreightDraft(value) {
  const sameMethod = value.mailMode === editing.mailMode;
  if (value.mailMode !== 'shared') {
    value.shippingPayer = '';
    value.buyerPostage = null;
  }
  value.postageFromShare = postageFromShare;
  if (!sameMethod) {
    delete value.shippingBasis;
    value.expectedPostage = null;
    if (value.mailMode !== 'included') value.sellerPostage = null;
    if (value.mailMode !== 'collect' && (value.mailMode !== 'shared' || !value.shippingPayer)) value.courierTotal = null;
  }
  if (value.mailMode === 'collect' && !keepsLegacyCollectFreight(value) || value.mailMode === 'shared' && value.shippingPayer) {
    value.shippingBasis = 'by-method';
  }
  if (value.mailMode === 'included' && (!sameMethod || value.sellerPostage !== editing.sellerPostage)) {
    value.shippingBasis = 'by-method';
    value.courierTotal = value.sellerPostage;
  }
}

function failField(name, message) {
  const control = field(name);
  const stage = control?.closest('[data-trade-stage]');
  if (control?.closest('details')) control.closest('details').open = true;
  if (stage) {
    if (stage.id === 'dealSection') dealAccessible = true;
    activeStage = stage.id;
    renderStages(draftRecord());
  }
  control?.setAttribute('aria-invalid', 'true');
  if (control) syncBuyerControls(control);
  focusBuyerControl(control);
  throw new Error(message);
}

function validateDeal(record) {
  if (!record.buyer) failField('buyer', '登记成交时请填写买家称呼。');
  if (!record.channel) failField('channel', '登记成交时请选择交易渠道。');
  if (dealPrice(record) == null) {
    if (isWechatPaid(record)) failField('wechatAmount', '请填写微信实收金额。');
    failField('price', '登记成交时请填写卖出金额。零元转出可填 0。');
  }
  if (!record.dealDate) failField('dealDate', '请填写成交日期。');
}

function validateShippingMethod(record) {
  if (!record.mailMode && (!editing.shippedDate || editing.mailMode)) failField('mailMode', '请先选择邮寄方式。');
}

function validateDraft(record) {
  if (!record.name) failField('name', '请填写商品名。');
  if (record.sold) validateDeal(record);
  if (hasWechat(record.channel) && record.wechatState === 'received') {
    if (record.wechatAmount == null) failField('wechatAmount', '请补充微信实收金额，未收款请改为未收钱。');
    if (!record.wechatDate) failField('wechatDate', '请补充微信实际收款日期。');
  }
  const dateError = records.receiptDateError?.(record, localDate());
  if (dateError) failField(...dateError);
  if (byId('shippingState').value === 'done') {
    validateShippingMethod(record);
    if (!record.shippedDate) failField('shippedDate', '请填写发货日期。');
  }
  if (record.shippedDate && byId('confirmState').value === 'done' && !record.confirmedDate) failField('confirmedDate', '请填写买家确认日期。');
  if (record.shippedDate && record.dealDate && record.shippedDate < record.dealDate) failField('shippedDate', '发货日期不能早于成交日期。');
  if (record.adjustments?.length && record.receiptPending) failField('verifiedPayout', '已有售后款项，请先核实到账。');
  if (record.shippedDate && !record.sold) failField('sold', '请先勾选已成交，再保存发货信息。');
  if (record.confirmedDate && (!record.shippedDate || record.confirmedDate < record.shippedDate)) {
    failField('confirmedDate', '确认日期需在发货当天或之后。');
  }
  if (record.payoutBasis === 'calculated' && record.payoutDate && record.payoutAmount == null) {
    if (record.price == null) failField('price', '请填写卖出金额后再确认到账。');
    failField('expectedFee', '请核对平台手续费和另收邮费，到账净额需在有效金额范围内。');
  }
  if (record.channel === 'both' && record.wechatAmount != null && record.payoutAmount != null && record.payoutAmount < record.wechatAmount) {
    failField('wechatAmount', '微信实收属于本单实收，请核对它是否超过整单净到账。');
  }
  if (record.mailMode === 'shared' && record.shippingPayer && record.buyerPostage != null && record.courierTotal != null && record.buyerPostage > record.courierTotal) {
    failField('buyerPostage', '买家承担的运费应小于或等于快递总价。');
  }
}

function renderDraft() {
  const channel = field('channel').value;
  const wechat = channel === 'wechat';
  const mixed = channel === 'both';
  const state = field('wechatState');
  if (wechat && !state.value) state.value = 'pending';
  const wechatPaid = isWechatPaid({ channel, wechatState: state.value });
  const showWechatMoney = mixed || wechatPaid;
  byId('wechatPanel').hidden = !hasWechat(channel);
  byId('wechatTitle').textContent = mixed ? '微信收款明细（选填）' : '微信收款';
  byId('wechatStateField').hidden = !wechat;
  state.disabled = !wechat;
  byId('wechatBadge').hidden = !wechat;
  byId('wechatMoney').hidden = !showWechatMoney;
  field('wechatAmount').disabled = !showWechatMoney;
  field('wechatDate').disabled = !showWechatMoney;
  byId('wechatBadge').textContent = wechat ? paymentStates[state.value] : '';
  byId('wechatBadge').className = `badge ${state.value}`;
  byId('wechatHint').textContent = mixed ? '可记本单里通过微信收到的部分，总额按整单成交资料计算。'
    : wechatPaid ? '填写微信实际收到的总金额，包含已收到的邮费。' : '核实转账后标记，收款可以早于发货。';
  setFormField('salePriceField', 'price', !wechatPaid);
  byId('payoutDateField').hidden = wechat;
  field('payoutDate').disabled = wechat;
  setFormField('platformFeeField', 'expectedFee', hasXianyu(channel));
  byId('reviewPlatformFee').hidden = !hasXianyu(channel);
  byId('reviewWechat').hidden = !wechat;
  setFormField('shippedDateField', 'shippedDate', byId('shippingState').value === 'done');
  setFormField('confirmedDateField', 'confirmedDate', byId('confirmState').value === 'done');
  byId('afterSaleLabel').hidden = !field('sold').checked;
  const method = field('mailMode').value;
  const payerSelected = method === 'shared' && Boolean(field('shippingPayer').value);
  setFormField('postageQuoteField', 'postageQuote', method === 'shared');
  setFormField('shippingPayerField', 'shippingPayer', method === 'shared');
  setFormField('courierTotalField', 'courierTotal', method === 'collect' || payerSelected);
  setFormField('buyerPostageField', 'buyerPostage', payerSelected);
  setFormField('sellerPostageField', 'sellerPostage', method === 'included');
  syncSharePostage();

  const draft = draftRecord();
  setFormField('sellerPostageDateField', 'sellerPostageDate', draft.sellerPostage > 0);
  const receipt = realPayout(draft);
  const adjustments = byId('afterSaleEntries').children.length;
  const canAddAdjustment = draft.sold && !draft.receiptPending && receipt?.date && receipt.amount != null;
  const hasReturn = Number(field('returnedUnits').value) > 0;
  byId('returnedUnitsField').hidden = !draft.collectionId || !draft.sold || (!adjustments && !hasReturn);
  byId('afterSalePayments').hidden = !canAddAdjustment && !adjustments && !hasReturn;
  byId('addAfterSaleEntry').disabled = !canAddAdjustment || adjustments >= 100;
  renderStages(draft);
  renderFreight(draft);
  renderPlatformFee(draft);
  renderPayout(draft);
  const preview = records.accounting?.(draft);
  const final = preview ? preview.posted : statusOf({ ...draft, afterSale: false }) === 'settled';
  const profit = preview ? (final ? preview.profit : preview.estimatedProfit) : final ? actualProfit(draft) : estimatedProfit(draft);
  byId('draftProfitLabel').textContent = final ? '实际净收益' : '预计净收益';
  byId('draftProfit').textContent = formatMoney(profit, true);
  byId('draftProfit').className = moneyClass(profit);
  let hint = '填写购入成本、成交价和运费后可预估。';
  if (final) hint = '按实际到账、购入成本、自付运费及已登记的退款或补收计算。';
  else if (statusOf(draft) === 'review') hint = '请核对实收金额、日期、购入成本和自付运费。';
  else if (profit != null) hint = draft.expectedFee == null && hasXianyu(channel) ? '预计金额未计平台手续费。' : '收货确认、到账与成本核对齐全后结算。';
  if (!final && draft.adjustments?.length && profit != null) hint += ' 预计收益已计入登记的退款和补收。';
  if (preview?.restoredCost) hint += ' 实际收回的藏品按本单件数比例转回库存成本 ' + formatMoney(preview.restoredCost) + '。';
  const estimate = calculatedPayout(draft);
  if (draft.receiptReviewed && draft.payoutAmount != null && estimate != null && estimate !== draft.payoutAmount) {
    hint += ` 实收与预计相差 ${formatMoney(draft.payoutAmount - estimate, true)}，已保留实收金额。`;
  }
  byId('draftProfitHint').textContent = hint;
  syncBuyerControls(editorForm);
  rememberOrderDraft();
}

function setFormField(id, name, visible) {
  byId(id).hidden = !visible;
  field(name).disabled = !visible;
}

function renderPlatformFee(record) {
  const estimate = estimateXianyuFee(record);
  const usesEstimate = record.feeBasis === 'xianyu-estimate';
  const control = field('expectedFee');
  if (usesEstimate && platformFeeInputMode !== 'manual') {
    platformFeeInputMode = 'estimate';
    control.value = record.expectedFee == null ? '' : (record.expectedFee / 100).toFixed(2);
  }
  const canApply = estimate != null && !control.value.trim();
  const hint = byId('platformFeeHint');
  hint.hidden = !usesEstimate && !canApply;
  const mixedWithoutSplit = record.channel === 'both' && record.wechatAmount == null;
  const base = mixedWithoutSplit ? '整单金额' : '闲鱼部分';
  hint.textContent = estimate ? `按${base} ${formatMoney(estimate.base)} 的 0.6% 预估，单笔最高 ¥60.00。${canApply ? `可采用预估 ${formatMoney(estimate.fee)}。` : ''}`
    : '填写卖出金额后会预估平台手续费。';
  byId('usePlatformFeeEstimate').hidden = !canApply;
}

function syncSharePostage() {
  if (!postageFromShare) return;
  if (field('mailMode').value === 'shared' && field('shippingPayer').value === 'advance') {
    const raw = field('buyerPostage').value;
    field('postageQuote').value = Number.isSafeInteger(amountFromInput(raw)) ? raw : '';
  } else {
    postageFromShare = false;
    field('postageQuote').value = '';
  }
}

function renderFreight(draft) {
  const { mailMode, shippingPayer, buyerPostage, courierTotal, sellerPostage } = draft;
  const legacyCollect = keepsLegacyCollectFreight(draft);
  byId('useCollectRule').hidden = !legacyCollect;
  byId('useBuyerPostage').hidden = !(shippingPayer === 'advance' && buyerPostage > 0 && buyerPostage <= courierTotal && draft.postageQuote !== buyerPostage);
  let note = '';
  if (legacyCollect) note = `这笔旧单原来记了卖家实付 ${formatMoney(sellerPostage)}，核对后可按到付重算。`;
  else if (mailMode === 'collect') note = '买家向快递付运费，卖家自付 ¥0.00。快递总价可选填。';
  else if (mailMode === 'included') note = '填一次实际付给快递的金额，结算时会计入成本。';
  else if (mailMode === 'shared' && !shippingPayer) note = sellerPostage == null ? '先选怎么付，再填两边的运费。' : `这笔旧单原来记了卖家实付 ${formatMoney(sellerPostage)}，选好怎么付后可重算。`;
  else if (mailMode === 'shared' && sellerPostage != null) {
    note = `买家承担 ${formatMoney(buyerPostage)}，卖家承担 ${formatMoney(courierTotal - buyerPostage)}，卖家付给快递 ${formatMoney(sellerPostage)}。`;
  } else if (mailMode === 'shared') note = '根据快递总价和买家份额计算卖家应付与实付。';
  byId('freightNote').textContent = note;
}

function renderStages(draft) {
  const price = dealPrice(draft);
  const hasDeal = draft.sold && Boolean(draft.buyer && draft.channel && draft.dealDate) && price != null;
  const arrived = Boolean(draft.payoutDate && editing.payoutDate && draft.sold);
  const shown = {
    productSection: true, dealSection: dealAccessible,
    shippingSection: Boolean(draft.shippedDate || hasDeal),
    confirmationSection: Boolean(draft.shippedDate), settlementSection: Boolean(draft.confirmedDate || arrived),
  };
  if (activeStage && !shown[activeStage]) activeStage = tradeStages.filter(({ id }) => shown[id]).at(-1).id;
  const payout = realPayout(draft);
  const summaries = {
    productSection: draft.name ? draft.cost == null ? '已填写商品' : `购入 ${formatMoney(draft.cost)}` : '待建档',
    dealSection: hasDeal ? `${draft.price == null ? '微信实收' : '已成交'} · ${formatMoney(price)}` : '待登记成交',
    shippingSection: draft.shippedDate ? `已发货 · ${draft.shippedDate}` : `${mailModes[draft.mailMode] || ''}${draft.mailMode ? ' · ' : ''}待发货`,
    confirmationSection: draft.confirmedDate ? `已确认 · ${draft.confirmedDate}` : '待买家确认',
    settlementSection: draft.afterSale ? '售后待处理' : statusOf(draft) === 'settled' ? `已结算 · ${formatMoney(records.accounting?.(draft)?.profit ?? actualProfit(draft), true)}`
      : draft.receiptPending || records.accounting?.(draft)?.prepaidReview ? '实收待核对' : payout?.amount != null && payout.date ? '待核对成本' : '待到账',
  };
  for (const stage of tradeStages) {
    stage.hidden = !shown[stage.id];
    const open = !stage.hidden && activeStage === stage.id;
    const button = stage.querySelector('.stage-toggle');
    button.setAttribute('aria-expanded', String(open));
    stage.querySelector('.stage-content').hidden = !open;
    stage.querySelector('[data-stage-summary]').textContent = summaries[stage.id];
  }
}

function renderPayout(draft) {
  const wechat = draft.channel === 'wechat';
  const payout = realPayout(draft);
  const legacy = !wechat && draft.payoutBasis !== 'calculated' && draft.payoutAmount != null;
  const actual = !draft.receiptPending && payout?.amount != null && Boolean(payout.date);
  byId('verifyPayout').hidden = !hasXianyu(draft.channel);
  const expected = calculatedPayout(draft);
  byId('acceptEstimate').disabled = expected == null;
  byId('acceptEstimate').textContent = expected == null ? '实收一致' : '实收一致 · ' + formatMoney(expected);
  const amount = payout?.amount ?? calculatedPayout(draft);
  byId('payoutLabel').textContent = actual ? '本单实际净到账（元）' : '本单预计净到账（元）';
  byId('payoutValue').textContent = formatMoney(amount);
  byId('recalculatePayout').hidden = !legacy;
  const prepaid = draft.channel === 'both' && draft.wechatDate && draft.wechatAmount > 0 ? draft.wechatAmount : 0;
  byId('verifiedPayoutLabel').textContent = prepaid ? '整单实收（含微信，元）' : '核实净到账（元）';
  if (prepaid) {
    const remainder = amount == null ? null : amount - prepaid;
    const detail = remainder == null ? '请核对整单金额。'
      : remainder < 0 ? '微信实收超过整单金额，请核对。'
      : remainder === 0 ? '微信已收齐。'
      : `${actual ? '实际' : '预计'}尾款 ${formatMoney(remainder)}。`;
    byId('payoutHint').textContent = `微信已收 ${formatMoney(prepaid)}，${detail}请填写微信与尾款合计的净到账金额。`;
  } else if (legacy) byId('payoutHint').textContent = '已核实到账。修改成交价或手续费不会改动原实收。';
  else if (wechat) byId('payoutHint').textContent = '以「微信收款」里的实收金额和日期结算。';
  else {
    const postage = draft.mailMode === 'shared' || draft.postageQuote > 0 ? '＋另收邮费' : '';
    const fee = draft.feeBasis === 'xianyu-estimate' ? '预计平台手续费' : '平台手续费';
    const formula = `卖出金额${postage}－${fee}。`;
    byId('payoutHint').textContent = actual ? formula : `${formula}填写到账日并核实实收后记账，留空只保存预估。`;
  }
}

function timelineMarkup(record, facts = records.accounting?.(record)) {
  const payout = realPayout(record);
  const wechatPayment = record.channel === 'both' && record.wechatState === 'received' && record.wechatDate && record.wechatAmount > 0;
  const prepaid = wechatPayment ? record.wechatAmount : 0;
  const payoutEvent = prepaid && payout?.amount >= prepaid
    ? payout.amount === prepaid ? '核对整单 · 微信已收齐' : `尾款到账 ${formatMoney(payout.amount - prepaid)}`
    : `实际到账 ${formatMoney(payout?.amount)}`;
  const returns = records.stockTimeline?.(record) || [];
  const restored = returns.reduce((sum, row) => sum + row.cents, 0);
  const returned = returns.reduce((sum, row) => sum + row.units, 0);
  const remaining = record.collectionUnits == null ? '' : ` · 仍售出 ${record.collectionUnits - returned} 件`;
  const summary = returns.length > 1 ? `累计收回 ${returned} 件${remaining} · 累计恢复成本 ${formatMoney(restored)}` : '';
  const timeline = [
    [record.purchaseDate, `购入 ${formatMoney(record.cost)}`],
    [record.sold && record.dealDate, record.price == null ? '已成交 · 商品价未单列' : `成交 ${formatMoney(record.price)}`],
    ...returns.map((row, index) => [row.date,
      `实物收回 ${row.units} 件 · 恢复库存成本 ${formatMoney(row.cents)}` + (row.date !== row.postedDate ? ' · 核算日 ' + row.postedDate : ''),
      index === returns.length - 1 ? summary : '']),
    [record.shippedDate, '已发货'],
    [record.confirmedDate, '买家已确认'],
    [wechatPayment && record.wechatDate, `微信收款 ${formatMoney(prepaid)}`],
    [!facts?.needsReceipt && payout?.date, payoutEvent],
    ...(record.adjustments ?? []).map(entry => [entry.date, `${entry.cents < 0 ? '售后退款' : '售后补收'} ${formatMoney(entry.cents, true)}`,
      facts?.posted && entry.date < facts.settledDate ? '核算日 ' + facts.settledDate : '']),
    ...record.history.map((item) => [item.date, `取消成交 · ${item.buyer} · ${channels[item.channel] ?? ''}`]),
  ].filter(([date]) => date).sort(([first], [second]) => first.localeCompare(second));
  return timeline.map(([date, event, note]) => `<li><time datetime="${date}">${date}</time>${escapeHtml(event)}${note ? `<span class="return-summary">${escapeHtml(note)}</span>` : ''}</li>`).join('');
}

function receiptThumbnail(photo, index) {
  return `<button class="receipt-thumb" type="button" data-photo="${index}" aria-label="查看小票 ${index + 1}"><span aria-hidden="true">小票 ${index + 1}</span><img loading="lazy" decoding="async" alt="${escapeHtml(photo.name)}" hidden></button>`;
}

function loadReceiptThumbnails(container, receipts, urls, isCurrent) {
  receipts.forEach((photo, index) => {
    void readReceiptThumbnail(photo).then((blob) => {
      if (!blob || !isCurrent()) return;
      const thumb = container.querySelector(`[data-photo="${index}"]`);
      if (!thumb) return;
      urls[index] = URL.createObjectURL(blob);
      const image = thumb.querySelector('img');
      image.src = urls[index];
      image.hidden = false;
      thumb.querySelector('span').hidden = true;
    }).catch(() => {});
  });
}

function renderReceipts() {
  const generation = ++thumbnailGeneration;
  photoUrls.forEach((url) => URL.revokeObjectURL(url));
  photoUrls = [];
  const receiptList = byId('receiptList');
  byId('receiptCount').textContent = `${photos.length} / ${imageLimit} 张`;
  receiptList.innerHTML = photos.map((photo, index) => `<div class="receipt-item">${receiptThumbnail(photo, index)}
    <button class="receipt-remove" type="button" data-remove-photo="${index}" aria-label="移除小票 ${index + 1}">×</button>
  </div>`).join('');
  loadReceiptThumbnails(receiptList, photos, photoUrls, () => generation === thumbnailGeneration);
  if (sharedBuyer && editor.open && dirty) {
    const id = editing.id;
    const key = editor.dataset.photoDraftKey;
    const current = () => editing?.id === id && editor.open && dirty && generation === thumbnailGeneration;
    const message = byId('receiptMessage');
    const issues = message.textContent;
    const count = byId('receiptCount').textContent;
    byId('receiptCount').textContent = '正在保存…';
    message.textContent = '正在保存小票草稿…';
    rememberOrderDraft();
    const draftPhotos = photos.slice();
    draftWrite = draftWrite.then(() => records.saveDraftPhotos(key, draftPhotos)).then(() => {
      if (!current()) return;
      editor.dataset.photoDraft = 'true';
      const remembered = rememberOrderDraft();
      byId('receiptCount').textContent = count;
      message.textContent = remembered ? issues || '小票草稿已存本机' : '小票草稿未保存，请先保存商品。';
    }).catch(() => {
      if (current()) {
        byId('receiptCount').textContent = count;
        message.textContent = '小票草稿未保存，请先保存商品。';
      }
    });
  }
}

function detailSection(id, title, items, extra = '') {
  const rows = items.filter(([, value]) => value != null && value !== '' && value !== '—').map(([label, value, wide]) =>
    `<div${wide ? ' class="detail-wide"' : ''}><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
  return `<section class="form-card detail-section" id="view-${id}"><h3>${title}</h3>${rows ? `<dl class="detail-grid">${rows}</dl>` : ''}${extra}</section>`;
}

function renderOrderDetail(record, section) {
  const view = { record, section };
  openedDetail = view;
  detailPhotoUrls.forEach((url) => URL.revokeObjectURL(url));
  detailPhotoUrls = [];

  byId('orderDetailTitle').textContent = record.name;
  const stage = statusOf(record);
  const status = record.archived ? 'archived' : stage;
  const facts = records.accounting?.(record);
  const actual = facts ? facts.posted : statusOf({ ...record, afterSale: false }) === 'settled';
  const profit = !record.sold ? null
    : facts ? (actual ? facts.profit : facts.estimatedProfit) : actual ? actualProfit(record) : estimatedProfit(record);
  const payout = realPayout(record);
  const hasPayout = !facts?.needsReceipt && Boolean(payout?.date) && payout.amount != null;
  const hasAddress = record.recipient || record.phone || record.address;
  const timeline = timelineMarkup(record, facts);
  const parts = profitBreakdown(record, actual, facts?.restoredCost).filter(({ signed }) => signed);
  const breakdown = profitBreakdownMarkup(parts);
  const receipts = record.photos.length ? `<div class="detail-receipts"><h4>购入小票</h4><div class="receipts">${record.photos.map(receiptThumbnail).join('')}</div><p class="form-message" id="detailReceiptMessage" role="status"></p></div>` : '';
  const dealItems = [
    ['成交状态', record.sold ? '已成交' : statusLabels[stage]], ['买家', record.buyer],
    ['交易渠道', channels[record.channel]], ['成交日期', record.dealDate],
    ['成交价', formatMoney(record.price)],
  ];
  if (hasXianyu(record.channel)) dealItems.push([record.feeBasis === 'xianyu-estimate' ? '预计平台手续费' : '平台手续费', formatMoney(record.expectedFee)]);
  if (record.channel === 'wechat') dealItems.push(['微信收款', paymentStates[record.wechatState]]);
  if (hasWechat(record.channel) && record.wechatState === 'received') {
    dealItems.push(['微信实收', formatMoney(record.wechatAmount)], ['微信收款日期', record.wechatDate]);
  }
  const copyAddress = hasAddress ? '<button class="text-button detail-copy" type="button" data-copy-address>复制寄件信息</button><p class="form-message" id="detailAddressMessage" role="status"></p>' : '';
  const reviewLink = workspace ? new URL(workspace.url('wanwu')) : null;
  if (reviewLink) reviewLink.hash = `/buyer-order-detail?id=${encodeURIComponent(record.id)}`;
  const source = record.collectionId && sharedBuyer ? new URL(workspace.url('wanwu')) : null;
  if (source) source.hash = '/record-detail?' + new URLSearchParams({ kind: 'collection', id: record.collectionId, from: 'buyer' });
  const origin = source ? '<a class="detail-source" data-original-item href="' + escapeHtml(source.href) + '"><span>' +
    escapeHtml(collectionNumber(record.collectionId)) + (record.collectionUnits ? ' · 本单 ' + record.collectionUnits + ' 件' : ' · 原批次') +
    (record.returnedUnits ? ' · 收回 ' + record.returnedUnits + ' 件' : '') + '</span><b>查看原付款 ›</b></a>' : '';
  orderDetailBody.innerHTML = `
    <div class="profit-line detail-profit"><div><span class="badge ${status}">${statusLabels[status]}</span><p>${actual ? '实际净收益' : '预计净收益'}</p></div><strong class="${moneyClass(profit)}">${formatMoney(profit, true)}</strong></div>
    <div class="order-copy">
      ${orderNumberButton(record.id)}
      <button type="button" data-copy-order>复制完整订单编号</button>
      <p>这是收放有度生成的订单编号，与平台订单号不同。点击编号复制后，可在买手页搜索。</p>
      <span role="status"></span>
    </div>
    ${detailSection('productSection', '商品与购入', [['购入店铺', record.store], ['购入日期', record.purchaseDate], ['购入费用', formatMoney(record.cost)]], origin + receipts || (record.cost == null && !record.store && !record.purchaseDate ? '<p class="field-hint">待补购入资料</p>' : ''))}
    ${detailSection('dealSection', '买家与成交', dealItems)}
    ${record.sold || record.mailMode ? detailSection('shippingSection', '收货地址与发货', [
      ['邮寄方式', mailModes[record.mailMode]],
      ['另收邮费', record.mailMode === 'shared' ? formatMoney(record.postageQuote) : ''],
      ['发货状态', record.shippedDate ? '已发货' : '未发货'], ['发货日期', record.shippedDate],
      ['收件人', record.recipient], ['手机号', record.phone], ['买家收货地址', record.address, true],
      ['快递公司', record.carrier], ['运单号', record.tracking], ['半包付费方式', shippingPayers[record.shippingPayer]],
      ['快递总价', formatMoney(record.courierTotal)], ['买家承担运费', formatMoney(record.buyerPostage)],
      ['自付运费', record.sellerPostage ? formatMoney(record.sellerPostage) : ''],
      ['自付运费日期', record.sellerPostage ? record.sellerPostageDate || record.shippedDate : ''],
    ], copyAddress) : ''}
    ${record.shippedDate ? detailSection('confirmationSection', '买家确认收货', [['确认状态', record.confirmedDate ? '已确认' : '待买家确认'], ['确认日期', record.confirmedDate]]) : ''}
    ${record.sold ? detailSection('settlementSection', '到账与结算', [
      ['到账状态', facts?.prepaidReview ? '微信已收足，请核对整单到账' : facts?.needsReceipt ? '实收待核对' : hasPayout ? '已到账' : '待到账'], ['最后到账日期', payout?.date],
      ['实际净到账', hasPayout ? formatMoney(payout.amount) : ''],
      [actual ? '实际净收益' : '预计净收益', formatMoney(profit, true)],
    ], breakdown ? `<dl class="card-money card-finance detail-finance" aria-label="收益明细">${breakdown}</dl>` : '') : ''}
    ${reviewLink && (facts?.needsOverlap || facts?.needsReceipt) ? `<a class="button button-light" href="${escapeHtml(reviewLink.href)}">核对收藏账单</a>` : ''}
    ${record.note || record.afterSale ? detailSection('note', '备注与售后', [['备注', record.note, true], ['售后状态', record.afterSale ? '售后待处理' : '']]) : ''}
    ${timeline ? detailSection('timeline', '交易时间线', [], `<ol class="timeline">${timeline}</ol>`) : ''}`;
  loadReceiptThumbnails(orderDetailBody, record.photos, detailPhotoUrls, () => openedDetail === view);
}

function openOrderDetail(record, section, restoring) {
  renderOrderDetail(record, section);
  showBuyerLayer(orderDetail, restoring);
  orderDetailBody.scrollTop = 0;
  if (section) byId(`view-${section}`)?.scrollIntoView({ block: 'start' });
}

let sourceChoices = [];
let activeSource = '';
let sourceEdits = new Map();
const sourceFields = ['name', 'purchaseDate', 'cost', 'store', 'collectionUnits', 'returnedUnits'];
function snapshotSource() {
  return {
    fields: Object.fromEntries(sourceFields.map(key => [key, field(key).value])),
    dates: [...byId('stockReturnDates').querySelectorAll('input')].map(input => input.value),
    sourceStore: editor.dataset.sourceStore,
  };
}

function switchSource(id) {
  if (id === activeSource) return;
  sourceEdits.set(activeSource, snapshotSource());
  activeSource = id;
  const restored = sourceEdits.get(id);
  dirty = true;
  if (!restored) {
    applySource(id);
    renderDraft();
    return;
  }
  byId('stockReturnDates').replaceChildren();
  showSourceUnits(id, restored.fields);
  for (const key of sourceFields) field(key).value = restored.fields[key];
  editor.dataset.sourceStore = restored.sourceStore || '';
  // Rebuild the individual return rows before restoring their custom dates.
  draftRecord();
  byId('stockReturnDates').querySelectorAll('input').forEach((input, i) => {
    if (restored.dates[i] == null) return;
    input.value = restored.dates[i];
    input.dataset.edited = '1';
  });
  renderDraft();
}
function showSourceUnits(id, order = {}) {
  const item = sourceChoices.find(row => row.id === id);
  byId('collectionUnitsField').hidden = !(item?.quantity > 1);
  field('collectionUnits').value = order.collectionUnits ?? item?.quantity ?? '';
  field('returnedUnits').value = order.returnedUnits || '';
  field('collectionUnits').max = item?.quantity ?? '';
  byId('sourceHint').textContent = item?.totalUnits > 1
    ? '整批 ' + item.totalUnits + ' 件 · 其他订单已售 ' + item.soldUnits + ' 件 · 已收回 ' + item.returnedUnits
      + ' 件。本单可用 ' + item.quantity + ' 件，成本 ' + formatMoney(item.cost) + '。'
      + (item.quantity > 1 ? '部分出售请填写对应件数和成本。' : '')
    : '沿用原付款，避免重复购入。退货时先登记售后退款，收到实物后再填写收回件数。';
}
function applySource(id) {
  byId('stockReturnDates').replaceChildren();
  const original = id && id === editing.collectionId;
  showSourceUnits(id, original ? editing : {});
  const item = sourceChoices.find(row => row.id === id);
  if (!item) return;
  if (original) {
    field('name').value = editing.name;
    field('store').value = editor.dataset.sourceStore = editing.store || '';
    field('cost').value = editing.cost == null ? '' : (editing.cost / 100).toFixed(2);
    field('purchaseDate').value = editing.purchaseDate || '';
    return;
  }
  for (const [key, value] of Object.entries({ name: item.name, purchaseDate: item.date, cost: (item.cost / 100).toFixed(2), store: item.store })) {
    if (key === 'store' && field(key).value && field(key).value !== editor.dataset.sourceStore) continue;
    if (key === 'store') editor.dataset.sourceStore = value || '';
    field(key).value = value || '';
  }
}

async function showSources(order, generation, requested = '') {
  if (!sharedBuyer) return;
  const select = byId('originItem');
  sourceChoices = [];
  const chosen = requested || order.collectionId || '';
  activeSource = chosen;
  select.disabled = true;
  select.replaceChildren(new Option('独立购入', ''));
  if (chosen) select.add(new Option('正在核对原藏品…', chosen, true, true));
  byId('collectionChoice').hidden = !chosen;
  try {
    const items = await records.collectionSources(order.id);
    if (generation !== editorGeneration) return;
    sourceChoices = items;
    showSourceUnits(chosen, order);
    select.replaceChildren(new Option('独立购入', ''));
    const seen = new Set(), repeated = new Set();
    for (const { name } of items) {
      if (seen.has(name)) repeated.add(name);
      seen.add(name);
    }
    for (const item of items) {
      const identity = repeated.has(item.name) ? [item.series, item.store, collectionNumber(item.id)] : [];
      const parts = [item.name, ...identity, item.totalUnits > 1 && '可用 ' + item.quantity + ' 件', formatMoney(item.cost), item.date || '日期待补'];
      select.add(new Option(parts.filter(Boolean).join(' · '), item.id));
    }
    if (chosen && !items.some(item => item.id === chosen)) {
      select.add(new Option('原藏品已变化，请核对', chosen));
      byId('editorMessage').textContent = '原藏品已变化，请重新选择。';
    }
    select.value = chosen;
    byId('collectionChoice').hidden = !items.length && !chosen;
    select.disabled = false;
    if (requested && !dirty) applySource(requested);
    if (editor.open) renderDraft();
  } catch {
    if (generation === editorGeneration && chosen) byId('editorMessage').textContent = '关联藏品暂时无法读取，请重新打开。';
  }
}

byId('originItem').addEventListener('change', event => {
  switchSource(event.target.value);
});

function openEditor(record, section, requested = "", draft = null) {
  if (legacyBuyer) return;
  detailGeneration += 1;
  editing = record ?? normalizeRecord({ id: crypto.randomUUID() });
  sourceEdits = new Map(draft?.sourceEdits || []);
  editor.dataset.newOrder = String(!record);
  editor.dataset.photoDraftKey = `buyer-draft:${crypto.randomUUID()}`;
  delete editor.dataset.photoDraft;
  recalculateLegacyPayout = false;
  platformFeeInputMode = editing.feeBasis === 'xianyu-estimate' ? 'estimate' : 'initial';
  recalculateLegacyFreight = false;
  postageFromShare = Boolean(editing.postageFromShare);
  dealAccessible = Boolean(record);
  activeStage = section || (record ? orderAction(statusOf(editing), editing)?.[1] : '') || 'productSection';
  editorGeneration += 1;
  photos = [...editing.photos];
  photoSources = photos.map(() => editing.collectionId || '');
  dirty = false;
  addingPhotos = false;
  byId('saveRecord').disabled = false;
  editorForm.reset();
  editor.dataset.sourceStore = editing.collectionId ? editing.store || '' : '';
  byId('stockReturnDates').replaceChildren();
  field('collectionUnits').value = editing.collectionUnits ?? '';
  field('returnedUnits').value = editing.returnedUnits ?? '';
  delete editor.dataset.draftStorage;
  const fields = draft?.fields;
  void showSources(fields ? { ...editing, id: draft.id, collectionId: fields.originItem,
    collectionUnits: fields.collectionUnits, returnedUnits: fields.returnedUnits } : editing, editorGeneration, requested);
  editorForm.querySelectorAll('[aria-invalid="true"]').forEach((control) => control.removeAttribute('aria-invalid'));
  byId('editorKicker').textContent = record ? '编辑商品' : '买手 Buyer';
  byId('editorTitle').textContent = record?.name || '新增商品';
  byId('editorMessage').textContent = '';
  byId('receiptMessage').textContent = '';
  byId('shippingParseMessage').textContent = '';
  editorForm.querySelectorAll('.record-extra').forEach((section) => { section.open = false; });
  for (const key of [...Object.keys(textFields), ...dateFields, 'channel', 'mailMode', 'wechatState', 'shippingPayer']) field(key).value = editing[key] ?? '';
  for (const key of editableMoneyFields) {
    const value = key === 'sellerPostage' && editing.mailMode !== 'included' ? null : editing[key];
    field(key).value = value == null ? '' : (value / 100).toFixed(2);
  }
  field('verifiedPayout').value = editing.payoutAmount != null && !records.accounting?.(editing)?.needsReceipt
    ? (editing.payoutAmount / 100).toFixed(2) : '';
  field('sold').checked = editing.sold;
  field('afterSale').checked = editing.afterSale;
  byId('afterSaleEntries').replaceChildren();
  (editing.adjustments ?? []).forEach(appendAdjustment);
  byId('shippingState').value = editing.shippedDate ? 'done' : 'pending';
  byId('confirmState').value = editing.confirmedDate ? 'done' : 'pending';
  const cancelable = editing.sold && !editing.shippedDate && editing.payoutAmount == null && editing.wechatState !== 'received' && !editing.afterSale;
  const archivable = ['settled', 'cancelled'].includes(statusOf(editing));
  byId('cancelDeal').hidden = !cancelable;
  byId('archiveRecord').hidden = !archivable && !editing.archived;
  byId('archiveRecord').textContent = editing.archived ? '恢复归档' : '归档商品';
  byId('recordTools').hidden = !record || (!cancelable && !archivable && !editing.archived);
  renderReceipts();
  renderDraft();
  const timeline = timelineMarkup(editing);
  byId('historySection').hidden = !timeline;
  byId('timeline').innerHTML = timeline;
  editor.showModal();
  byId('editorBody').scrollTop = 0;
  if (record && activeStage !== 'productSection') byId(activeStage).scrollIntoView({ block: 'nearest' });
}

function showStage(stage, { collapse = false } = {}) {
  if (stage === 'dealSection') dealAccessible = true;
  activeStage = collapse && activeStage === stage ? '' : stage;
  renderDraft();
  if (activeStage) byId(activeStage).scrollIntoView({ block: 'nearest' });
}

function advanceStage(target) {
  const draft = draftRecord(true);
  if (!draft.name) failField('name', '请先填写商品名。');
  if (target === 'shippingSection') {
    const date = draft.dealDate || localDate();
    validateDeal({ ...draft, dealDate: date });
    if (!field('sold').checked || !field('dealDate').value) dirty = true;
    field('sold').checked = true;
    field('dealDate').value = date;
  } else if (target === 'confirmationSection') {
    validateShippingMethod(draft);
    if (byId('shippingState').value !== 'done' || !field('shippedDate').value) dirty = true;
    byId('shippingState').value = 'done';
    field('shippedDate').value ||= localDate();
    renderDraft();
    validateDraft(draftRecord(true));
  } else if (target === 'settlementSection') {
    if (!draft.shippedDate) failField('shippingState', '请先登记发货。');
    if (byId('confirmState').value !== 'done' || !field('confirmedDate').value) dirty = true;
    byId('confirmState').value = 'done';
    field('confirmedDate').value ||= localDate();
    renderDraft();
    validateDraft(draftRecord(true));
  }
  showStage(target);
}

async function openStoredRecord(id, section, beforeOpen, restoring = false) {
  const generation = ++detailGeneration;
  const record = await getRecordDetail(id);
  if (generation !== detailGeneration || editor.open || orderDetail.open) return false;
  if (!record) throw new Error('本机找不到这件商品。');
  if (beforeOpen?.() === false) return false;
  openOrderDetail(record, section, restoring);
  return true;
}

async function closeEditor() {
  if (saving || confirmingExit) return;
  if (dirty) {
    confirmingExit = true;
    try {
      if (!await confirmDiscardEdits(editor)) return;
    } finally { confirmingExit = false; }
  }
  if (editor.open) finishEditing();
}

// The native close event is queued. Refreshing immediately must not restore
// a saved order or delete a different editor's receipt draft.
function finishEditing() {
  dirty = false;
  forgetOrderDraft(editor.dataset.photoDraftKey);
  editor.close();
}

async function persistDraft(record, message) {
  saving = true;
  byId('saveRecord').disabled = true;
  const slow = setTimeout(() => { byId('editorMessage').textContent = '正在等待本机存储，表单资料已保留。'; }, 550);
  try {
    const saved = await records.saveRecord(record);
    finishEditing();
    if (orderDetail.open && openedDetail?.record.id === saved.id) {
      const scroll = orderDetailBody.scrollTop;
      renderOrderDetail(saved, openedDetail.section);
      orderDetailBody.scrollTop = scroll;
    }
    notify(saved.overlapPending ? '订单已保存，疑似重复付款请在详情核对。' : message);
    broadcast.postMessage('changed');
    refreshAfterWrite();
  } catch (error) {
    byId('editorMessage').textContent = error.message || '保存失败，请重试。';
  } finally {
    clearTimeout(slow);
    saving = false;
    byId('saveRecord').disabled = false;
  }
}

async function addReceipts(fileList) {
  const generation = editorGeneration;
  const receiptSource = activeSource;
  addingPhotos = true;
  byId('saveRecord').disabled = true;
  byId('receipts').disabled = true;
  byId('receiptMessage').textContent = '正在读取小票…';
  const issues = [];
  const added = [];
  for (const file of fileList) {
    if (photos.length + added.length >= imageLimit) {
      issues.push(`每件商品最多上传 ${imageLimit} 张小票。`);
      break;
    }
    if (!imageTypes.includes(file.type) || file.size === 0) {
      issues.push('请选择 JPEG、PNG 或 WebP 图片。');
      continue;
    }
    try {
      const bitmap = await createImageBitmap(file);
      try {
        let blob = file;
        if (file.size > imageBytes) {
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 3200 / Math.max(bitmap.width, bitmap.height));
          canvas.width = Math.max(1, Math.round(bitmap.width * scale));
          canvas.height = Math.max(1, Math.round(bitmap.height * scale));
          canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', .88));
        }
        if (!blob || blob.size > imageBytes) issues.push('有小票处理后仍超过 5 MB，请改用较小的图片。');
        else added.push({ name: file.name.slice(0, 120), blob });
      } finally {
        bitmap.close();
      }
    } catch {
      issues.push('有图片无法打开，请重新选择。');
    }
  }
  if (generation !== editorGeneration || !editor.open) return;
  addingPhotos = false;
  byId('saveRecord').disabled = false;
  byId('receipts').disabled = false;
  const accepted = added.slice(0, imageLimit - photos.length);
  photos.push(...accepted);
  photoSources.push(...accepted.map(() => receiptSource));
  if (added.length) dirty = true;
  byId('receiptMessage').textContent = [...new Set(issues)].join(' ');
  renderReceipts();
}

function closeBackup() {
  if (!importJob?.committing) backup.close();
}

document.querySelectorAll('[data-filter]').forEach((button) => {
  button.addEventListener('click', () => setFilter(button.dataset.filter));
});
byId('profitPeriod').addEventListener('change', event => {
  selectedPeriod = event.target.value;
  saveWorkspaceList();
  renderList();
});
const periodBoard = byId('periodBoard');
// Keep the parent dialog mounted so Back doesn't rebuild its list or reset scroll.
function currentBuyerLayer() {
  const board = profitBoard.open ? 'profitBoard' : periodBoard.open ? 'periodBoard' : '';
  const detail = orderDetail.open && openedDetail;
  if (!board && !detail) return null;
  return {
    board, id: detail?.record?.id, section: detail?.section, period: selectedPeriod,
    detail: orderDetailBody.scrollTop,
    periodFilter: periodBoard.open ? periodFilter : null,
    shown: byId('periodRows').children.length, scroll: byId('periodRows').parentElement.scrollTop,
    profitScroll: byId('profitBoardBody').scrollTop, profitFilter, profitExpanded: !byId('profitDetails').hidden,
  };
}

function showBuyerLayer(dialog, restoring) {
  if (!sharedBuyer || restoring) return dialog.showModal();
  // WebKit can reload the parent document after a trip to a collection payment.
  // Keep order IDs, never the records, and save the parent's position before opening a child.
  const parent = currentBuyerLayer();
  const listState = parent ? history.state?.buyerList : {
    page: window.scrollY, limit: pageLimit, selected: selectingOrders ? [...selectedOrderIds] : undefined,
  };
  history.replaceState({ ...history.state, buyerList: listState, buyerLayer: parent }, '');
  dialog.showModal();
  history.pushState({ ...history.state, buyerLayer: currentBuyerLayer() }, '');
}

function saveBoardPosition() {
  if (sharedBuyer && history.state?.buyerLayer && !orderDetail.open) {
    history.replaceState({ ...history.state, buyerLayer: currentBuyerLayer() }, '');
  }
}

function closeBuyerLayer(dialog) {
  const layer = history.state?.buyerLayer;
  if (sharedBuyer && layer && (layer.id ? dialog === orderDetail : layer.board === dialog.id)) history.back();
  else dialog.close();
}

for (const dialog of [orderDetail, profitBoard, periodBoard]) {
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeBuyerLayer(dialog);
  });
}

let layerChange = 0;
async function followBuyerHistory(target) {
  const generation = ++layerChange;
  const current = currentBuyerLayer();
  if (!current && !target) return;
  // An editor or photo on top of the detail must handle dismissal first.
  const image = byId('imageViewer');
  if (current && (editor.open || image.open)) {
    history.pushState({ ...history.state, buyerLayer: current }, '');
    if (image.open) image.close();
    else await closeEditor();
    return;
  }
  ++detailGeneration;
  if (orderDetail.open && current.id !== target?.id) orderDetail.close();
  if (profitBoard.open && target?.board !== 'profitBoard') profitBoard.close();
  if (periodBoard.open && target?.board !== 'periodBoard') periodBoard.close();
  if (!target) {
    if (history.state?.buyerList) history.replaceState({ ...history.state, buyerList: null }, '');
    return;
  }
  const parent = target.board && byId(target.board);
  if (parent && document.activeElement === parent) {
    parent.querySelector('h2[autofocus]').focus({ preventScroll: true });
  }
  // Forward navigation may return to a board that has already closed.
  if (target.board && !periodBoard.open && !profitBoard.open) {
    if (target.period !== selectedPeriod && (!target.period || dashboard?.overview.periods?.[target.period])) {
      selectedPeriod = target.period;
      saveWorkspaceList();
      renderList();
    }
    if (target.board === 'profitBoard' && selectedOrderIds.size) {
      await openSelectedProfitBoard({ filter: target.profitFilter ?? (target.onlyPosted ? 'posted' : 'all'), expanded: target.profitExpanded, restoring: true });
      byId('profitBoardBody').scrollTop = target.profitScroll;
    } else if (target.board === 'periodBoard' && selectedPeriod) {
      await showPeriodOrders(target);
    } else {
      history.back();
      return;
    }
  }
  if (target.id && !orderDetail.open && generation === layerChange) {
    const opened = await openStoredRecord(target.id, target.section, () => generation === layerChange, true);
    if (opened && target.detail) orderDetailBody.scrollTop = target.detail;
  }
}
if (sharedBuyer) window.addEventListener('popstate', event => {
  void followBuyerHistory(event.state?.buyerLayer).catch(error => notify(error.message));
});

const returnKey = 'buyer-origin-return';
orderDetailBody.addEventListener('click', event => {
  if (!event.target.closest('[data-original-item]') || event.metaKey || event.ctrlKey || event.shiftKey) return;
  saveWorkspaceList();
  const target = { ...history.state?.buyerList, ...currentBuyerLayer() };
  // WebKit can restore the URL without its history state on cross-document back.
  try { sessionStorage.setItem(returnKey, JSON.stringify({ href: location.href, target })); } catch {}
  history.replaceState({ ...history.state, buyerReturn: target }, '');
});

function consumeBuyerReturn() {
  let target = history.state?.buyerReturn;
  try {
    const saved = JSON.parse(sessionStorage.getItem(returnKey));
    sessionStorage.removeItem(returnKey);
    const back = performance.getEntriesByType('navigation')[0]?.type === 'back_forward' || performance.navigation?.type === 2;
    if (!target && back && saved?.href === location.href) target = saved.target;
  } catch {}
  if (target) {
    const { page, limit, selected, ...buyerLayer } = target;
    history.replaceState({ ...history.state, buyerList: { page, limit, selected }, buyerLayer, buyerReturn: null }, '');
  }
  return target;
}
window.addEventListener('pageshow', event => { if (event.persisted) consumeBuyerReturn(); });

async function restoreBuyerReturn(target) {
  if (editor.open || orderDetail.open) return;
  window.scrollTo(0, target.page);
  if (target.id || target.board) await followBuyerHistory(target);
  else history.replaceState({ ...history.state, buyerList: null }, '');
}
let periodRead = 0;
// When filtering, keep the page and scroll offset of the unfiltered list.
let periodFilter = null;
const archiveToggle = byId('onlyArchivedOrders');

function renderPeriodOrders(orders, position) {
  const list = byId('periodRows'), more = byId('morePeriod');
  const archived = orders.filter(row => row.archived);
  if (!archived.length && periodFilter) {
    position = periodFilter;
    periodFilter = null;
  }
  const rows = periodFilter ? archived : orders;
  const total = rows.reduce((n, row) => n + row.total, 0);
  byId('periodTotal').textContent = periodFilter
    ? `已归档 ${rows.length} 单 · 小计 ${formatMoney(total, true)}`
    : `${orders.length} 单 · 本期净收益 ${formatMoney(total, true)}`;
  byId('periodScope').textContent = orderUnitsText(countOrderUnits(rows), '本期收回') + ' · 按入账日期';
  periodBoard.classList.toggle('period-filterable', archived.length > 0 && orders.length > archived.length);
  archiveToggle.hidden = !archived.length;
  archiveToggle.textContent = periodFilter ? `查看全部（${orders.length} 单）` : `含已归档 ${archived.length} 单 ›`;
  archiveToggle.setAttribute('aria-label', periodFilter ? archiveToggle.textContent : `只看已归档 ${archived.length} 单`);
  archiveToggle.onclick = () => {
    const previous = periodFilter;
    periodFilter = previous ? null : { shown: list.children.length, scroll: list.parentElement.scrollTop };
    renderPeriodOrders(orders, previous || {});
    saveBoardPosition();
  };
  list.replaceChildren();
  list.inert = false;
  let shown = 0;
  const append = () => {
    const batch = rows.slice(shown, shown + 40);
    list.insertAdjacentHTML('beforeend', batch.map(row => `<li>
      <button class="profit-order" type="button" data-period-record="${escapeHtml(row.id)}">
        <span class="profit-order-name"><strong>${row.archived ? '<span class="period-archived">已归档</span>' : ''}${escapeHtml(row.name)}</strong>
        <small class="profit-order-meta">${escapeHtml(row.buyer || '未填买家')} · ${escapeHtml(orderUnitsText(row, '本期收回'))}</small>
        <small>${escapeHtml(orderNumber(row.id))}</small>
        ${row.parts.map(periodPartMarkup).join('')}</span>
        ${profitRowAmount(row.total)}
        <span aria-hidden="true">›</span>
      </button></li>`).join(''));
    shown += batch.length;
    more.hidden = shown >= rows.length;
    more.textContent = `继续查看（还剩 ${rows.length - shown} 单）`;
  };
  more.onclick = () => {
    append();
    saveBoardPosition();
  };
  append();
  while (shown < rows.length && shown < position.shown) append();
  list.parentElement.scrollTop = position.scroll || 0;
}

async function showPeriodOrders(restore) {
  const key = byId('profitPeriod').value;
  if (!key || !sharedBuyer) return periodBoard.close();
  const request = ++periodRead;
  const list = byId('periodRows'), more = byId('morePeriod');
  const position = periodBoard.open ? { shown: list.children.length, scroll: list.parentElement.scrollTop } : restore || {};
  if (!periodBoard.open) {
    periodFilter = restore?.periodFilter || null;
    list.replaceChildren();
  }
  byId('periodTitle').textContent = key + ' · 收益明细';
  byId('periodTotal').textContent = '正在核对本期收益…';
  byId('periodScope').textContent = '';
  archiveToggle.hidden = true;
  list.inert = true;
  more.hidden = true;
  if (!periodBoard.open) showBuyerLayer(periodBoard, Boolean(restore));
  try {
    const orders = await records.getPeriodOrders(key);
    if (request !== periodRead || !periodBoard.open) return;
    renderPeriodOrders(orders, position);
  } catch (error) {
    if (request === periodRead) {
      list.replaceChildren();
      list.inert = false;
      byId('periodTotal').textContent = error.message;
    }
  }
}
byId('periodOrders').addEventListener('click', () => showPeriodOrders());
byId('periodRows').addEventListener('click', async event => {
  const row = event.target.closest('[data-period-record]');
  if (!row) return;
  try { await openStoredRecord(row.dataset.periodRecord, undefined, () => periodBoard.open); }
  catch (error) { byId('periodScope').textContent = error.message; }
});
periodBoard.addEventListener('close', () => {
  if (periodBoard.open) return;
  ++periodRead;
  byId('morePeriod').onclick = null;
  archiveToggle.onclick = null;
  periodFilter = null;
});
window.addEventListener('scroll', () => {
  if (window.scrollY <= 0) byId('main').style.minHeight = '';
}, { passive: true });
function clearListConditions(filter) {
  search.value = '';
  channelFilter.value = '';
  syncBuyerControls(byId('main'));
  setFilter(filter);
}
byId('showFilterGroup').addEventListener('click', () => clearListConditions(currentFilter));
search.addEventListener('input', filterRecords);
channelFilter.addEventListener('change', filterRecords);
newButton.addEventListener('click', () => openEditor());
function toggleSelection(restore) {
  selectingOrders = !selectingOrders;
  if (restore && selectingOrders) {
    for (const id of offeredOrderIds) selectedOrderIds.add(id);
    if (dashboard?.more) pageLimit = Math.max(pageLimit, Math.min(offeredLimit, dashboard.total));
  }
  offeredOrderIds.clear();
  if (!selectingOrders) selectedOrderIds.clear();
  if (selectingOrders && (dashboard?.more || waitingForList || fromCache)) void refreshRecords();
  else renderList();
}
byId('toggleOrderSelection').addEventListener('click', () => toggleSelection(false));
byId('restoreOrderSelection').addEventListener('click', () => toggleSelection(true));
byId('dismissOrderSelection').addEventListener('click', () => {
  offeredOrderIds.clear();
  renderOrderSelection();
});
byId('selectMatchingOrders').addEventListener('click', selectMatchingOrders);
byId('keepMatchingOrders').addEventListener('click', keepMatchingOrders);
byId('clearOrderSelection').addEventListener('click', () => {
  selectedOrderIds.clear();
  renderOrderSelection();
});
list.addEventListener('change', (event) => {
  const id = event.target.dataset.selectOrder;
  if (!selectingOrders || !id) return;
  if (event.target.checked) selectedOrderIds.add(id);
  else selectedOrderIds.delete(id);
  renderOrderSelection();
});
async function openSelectedProfitBoard({ filter = 'all', expanded = false, restoring = false } = {}) {
  if (!selectedOrderIds.size || profitBoard.open) return;
  profitFilter = filter;
  byId('profitFilters').hidden = true;
  byId('onlyPostedOrders').hidden = true;
  byId('profitOrdersTitle').textContent = '每单收益';
  byId('selectedPeriodPanel').hidden = true;
  renderProfitTotals(summarizeOrderProfits([]));
  profitBoard.toggleAttribute('data-many', selectedOrderIds.size > 4);
  byId('profitBoardSummary').textContent = `已选 ${selectedOrderIds.size} 单`;
  byId('profitOrderList').replaceChildren();
  profitBoardMarkup = '';
  showBuyerLayer(profitBoard, restoring);
  byId('profitBoardBody').scrollTop = 0;
  await renderProfitBoard();
  if (expanded && profitBoard.open && !byId('toggleProfitDetails').disabled) showProfitDetails(true);
}
byId('openProfitBoard').addEventListener('click', openSelectedProfitBoard);
quickProfit.addEventListener('click', openSelectedProfitBoard);
byId('retryProfitBoard').addEventListener('click', renderProfitBoard);
profitBoard.addEventListener('close', () => {
  if (profitBoard.open) return;
  profitBoardRead?.abort();
  profitGroups = null;
});
byId('profitOrderList').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-profit-record]');
  if (!button) return;
  button.disabled = true;
  try { await openStoredRecord(button.dataset.profitRecord, undefined, () => profitBoard.open); }
  catch (error) { profitBoardNotice(error.message); }
  finally { button.disabled = false; }
});
list.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-copy-number')) return copyOrderNumber(button);
  if (button.hasAttribute('data-new')) openEditor();
  if (button.hasAttribute('data-search-archive')) setFilter('archived');
  if (button.hasAttribute('data-reset')) clearListConditions('all');
  if (button.dataset.record) {
    button.disabled = true;
    try { await openStoredRecord(button.dataset.record, button.dataset.section); }
    catch (error) { notify(error.message); }
    finally { button.disabled = false; }
  }
});

editorForm.addEventListener('input', (event) => {
  if (event.target.closest('.buyer-control') || event.target.id === 'originItem') return;
  if (event.target.closest('#stockReturnDates')) event.target.dataset.edited = '1';
  if (event.target.id === 'shippingPaste') {
    byId('shippingParseMessage').textContent = '';
    return;
  }
  dirty = true;
  if (event.target === field('postageQuote')) postageFromShare = false;
  if (event.target === field('expectedFee')) platformFeeInputMode = 'manual';
  event.target.removeAttribute('aria-invalid');
  byId('editorMessage').textContent = '';
  if (event.target === field('wechatState') && event.target.value === 'received') field('sold').checked = true;
  if (field('sold').checked && !field('dealDate').value) field('dealDate').value = localDate();
  if (event.target.id === 'shippingState' && event.target.value === 'done' && !field('shippedDate').value) field('shippedDate').value = localDate();
  if (event.target.id === 'confirmState' && event.target.value === 'done' && !field('confirmedDate').value) field('confirmedDate').value = localDate();
  renderDraft();
});

byId('editRecord').addEventListener('click', () => {
  if (!openedDetail || !orderDetail.open || editor.open) return;
  const draft = sharedBuyer && listOrderDrafts().find(d => !d.isNew && d.id === openedDetail.record.id);
  if (draft) void resumeOrderDraft(draft);
  else openEditor(openedDetail.record, openedDetail.section);
});

byId('addAfterSaleEntry').addEventListener('click', () => {
  dirty = true;
  const input = appendAdjustment();
  renderDraft();
  input.focus();
});
byId('afterSaleEntries').addEventListener('click', event => {
  const remove = event.target.closest('[data-remove-adjustment]');
  if (!remove) return;
  remove.closest('.after-sale-entry').remove();
  dirty = true;
  renderDraft();
});

orderDetail.addEventListener('close', () => {
  if (orderDetail.open) return;
  openedDetail = undefined;
  detailPhotoUrls.forEach((url) => URL.revokeObjectURL(url));
  detailPhotoUrls = [];
  orderDetailBody.replaceChildren();
});

editorForm.addEventListener('click', (event) => {
  const button = event.target.closest('[data-open-stage], [data-next-stage]');
  if (!button) return;
  if (button.dataset.openStage) {
    showStage(button.dataset.openStage, { collapse: button.classList.contains('stage-toggle') });
    return;
  }
  try {
    byId('editorMessage').textContent = '';
    advanceStage(button.dataset.nextStage);
  } catch (error) {
    byId('editorMessage').textContent = error.message;
  }
});

byId('useBuyerPostage').addEventListener('click', () => {
  postageFromShare = true;
  dirty = true;
  renderDraft();
});

byId('useCollectRule').addEventListener('click', () => {
  recalculateLegacyFreight = true;
  dirty = true;
  renderDraft();
});

byId('acceptEstimate').addEventListener('click', () => {
  const estimated = calculatedPayout(draftRecord());
  if (estimated == null) return;
  field('verifiedPayout').value = (estimated / 100).toFixed(2);
  dirty = true;
  renderDraft();
});
byId('recalculatePayout').addEventListener('click', () => {
  field('verifiedPayout').value = '';
  recalculateLegacyPayout = true;
  dirty = true;
  renderDraft();
});

byId('usePlatformFeeEstimate').addEventListener('click', () => {
  platformFeeInputMode = 'estimate';
  dirty = true;
  renderDraft();
});

let confirmingSource = false;
async function confirmSourceChange(record, changedSale, moved) {
  const warning = moved.length ? '小票 ' + moved.join('、') + ' 在其他购入来源下添加，保存后会归入当前商品。' : '';
  if (!changedSale) return WorkspaceDialog.confirm({
    title: '把小票带到当前商品？', message: warning, detail: '如需替换，请返回核对并移除原小票。',
    confirmText: '保留小票并保存', cancelText: '返回核对', danger: true,
  });
  const describe = order => {
    const linked = sourceChoices.find(item => item.id === order.collectionId);
    const source = order.collectionId ? (linked?.name || order.name) + ' · ' + collectionNumber(order.collectionId) : '独立购入';
    const units = order.collectionId ? ' · 售出 ' + (order.collectionUnits ?? linked?.totalUnits ?? 1)
      + ' 件 · 收回 ' + (order.returnedUnits || 0) + ' 件' : '';
    const profit = records.accounting(order).profit;
    return source + units + ' · 成本 ' + formatMoney(order.cost) + ' · 收益 ' + (profit == null ? '待结算' : formatMoney(profit, true));
  };
  return WorkspaceDialog.confirm({
    title: '更换已成交订单的关联藏品？',
    message: '原单 ' + describe(editing) + '。修改后 ' + describe(record) + '。',
    detail: '保存后将重新分配库存。请核对收回记录和退款。' + warning,
    confirmText: '确认更换并保存', cancelText: '返回核对', danger: true,
  });
}

editorForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || addingPhotos || confirmingSource) return;
  try {
    const record = draftRecord(true);
    validateDraft(record);
    const changedSale = editing.sold && (editing.collectionId || '') !== (record.collectionId || '');
    const moved = photoSources.flatMap((id, i) => id === (record.collectionId || '') ? [] : [i + 1]);
    if (sharedBuyer && (changedSale || moved.length)) {
      const generation = editorGeneration;
      confirmingSource = true;
      try {
        if (!await confirmSourceChange(record, changedSale, moved) || !editor.open || generation !== editorGeneration) return;
      } finally { confirmingSource = false; }
    }
    void persistDraft(record, '商品已保存');
  } catch (error) {
    byId('editorMessage').textContent = error.message;
  }
});

async function copyShippingAddress(parts, message) {
  const address = parts.map((part) => part.trim()).filter(Boolean).join('\n');
  if (!address) {
    message.textContent = '请先填写寄件信息。';
    return;
  }
  try {
    await navigator.clipboard.writeText(address);
    message.textContent = '寄件信息已复制。';
  } catch {
    message.textContent = '浏览器未能复制，请手动复制寄件信息。';
  }
}

byId('copyAddress').addEventListener('click', () => {
  void copyShippingAddress(['recipient', 'phone', 'address'].map((key) => field(key).value), byId('editorMessage'));
});

byId('parseShipping').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const generation = editorGeneration;
  const input = byId('shippingPaste');
  const message = byId('shippingParseMessage');
  let raw = input.value.trim();
  if (!raw) {
    button.disabled = true;
    try { raw = (await navigator.clipboard.readText()).trim().slice(0, input.maxLength); }
    catch { /* The textarea also accepts a manual paste. */ }
    finally { button.disabled = false; }
    if (generation !== editorGeneration || !editor.open) return;
    if (input.value.trim()) raw = input.value.trim();
    else if (raw) input.value = raw;
  }
  if (!raw) {
    message.textContent = '先将收货信息粘贴到上方。';
    focusBuyerControl(input);
    return;
  }

  const parsed = parseShippingDetails(raw);
  const labels = { recipient: '收件人', phone: '手机号', address: '地址' };
  const filled = [];
  const missed = [];
  for (const [key, label] of Object.entries(labels)) {
    if (!parsed[key]) { missed.push(label); continue; }
    const control = field(key);
    const value = parsed[key].slice(0, textFields[key]);
    if (control.value !== value) dirty = true;
    control.value = value;
    filled.push(label);
  }
  syncBuyerControls(editorForm);
  message.textContent = filled.length ? `已填${filled.join('、')}。${missed.length ? `请核对${missed.join('、')}。` : ''}` : '请核对原文中的收件人、手机号和地址，再试一次。';
});

byId('cancelDeal').addEventListener('click', async () => {
  if (saving || !editing) return;
  if (dirty) {
    byId('editorMessage').textContent = '请先保存当前修改。';
    return;
  }
  const order = editing;
  const confirmed = await WorkspaceDialog.confirm({
    title: '取消成交',
    message: `取消「${order.buyer || order.name}」的成交？购入资料与小票会保留。`,
    confirmText: '取消成交', cancelText: '保留成交', danger: true,
  });
  if (!confirmed || saving || dirty || !editor.open || order !== editing) return;
  setFilter('cancelled');
  await persistDraft(cancelSale(order), '成交已取消');
});

byId('archiveRecord').addEventListener('click', () => {
  if (saving) return;
  if (dirty) {
    byId('editorMessage').textContent = '请先保存当前修改。';
    return;
  }
  const archived = !editing.archived;
  void persistDraft({ ...editing, archived }, archived ? '商品已归档' : '商品已恢复');
});

byId('receipts').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = '';
  void addReceipts(files);
});
async function previewReceipt(photo, button, message, isCurrent) {
  const generation = ++receiptGeneration;
  button.disabled = true;
  message.textContent = '';
  try {
    const blob = await readReceiptOriginal(photo);
    if (generation !== receiptGeneration || !isCurrent()) return;
    originalReceiptUrl = URL.createObjectURL(blob);
    byId('largeReceipt').src = originalReceiptUrl;
    byId('imageViewer').showModal();
  } catch (error) {
    if (generation === receiptGeneration && isCurrent()) message.textContent = error.message;
  } finally { button.disabled = false; }
}

byId('receiptList').addEventListener('click', (event) => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.photo != null) {
    const index = Number(target.dataset.photo);
    const photo = photos[index];
    void previewReceipt(photo, target, byId('receiptMessage'), () => editor.open && photos[index] === photo);
  } else if (target.dataset.removePhoto != null) {
    photos.splice(Number(target.dataset.removePhoto), 1);
    photoSources.splice(Number(target.dataset.removePhoto), 1);
    dirty = true;
    renderReceipts();
  }
});

orderDetailBody.addEventListener('click', (event) => {
  if (!openedDetail) return;
  const view = openedDetail;
  const photo = event.target.closest('[data-photo]');
  if (photo) {
    void previewReceipt(view.record.photos[Number(photo.dataset.photo)], photo, byId('detailReceiptMessage'),
      () => orderDetail.open && !editor.open && openedDetail === view);
  } else if (event.target.closest('[data-copy-number]')) {
    void copyOrderNumber(event.target.closest('[data-copy-number]'), orderDetailBody.querySelector('.order-copy [role=status]'));
  } else if (event.target.closest('[data-copy-order]')) {
    const message = orderDetailBody.querySelector('.order-copy [role=status]');
    const id = view.record.id;
    void (async () => {
      try {
        await navigator.clipboard.writeText(id);
        message.textContent = '完整订单编号已复制';
      } catch {
        if (!message.isConnected || !orderDetail.open) return;
        message.textContent = '请手动复制';
        const field = document.createElement('input');
        field.readOnly = true;
        field.value = id;
        field.setAttribute('aria-label', '完整订单编号');
        message.append(field);
        field.focus();
        field.select();
      }
    })();
  } else if (event.target.closest('[data-copy-address]')) {
    const { recipient, phone, address } = view.record;
    void copyShippingAddress([recipient, phone, address], byId('detailAddressMessage'));
  }
});

document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => {
  if (button.dataset.close === 'editor') void closeEditor();
  else if (button.dataset.close === 'backup') closeBackup();
  else if (button.dataset.close === 'dataActivity' && activityBusy) return;
  else if (['orderDetail', 'periodBoard', 'profitBoard'].includes(button.dataset.close)) closeBuyerLayer(byId(button.dataset.close));
  else byId(button.dataset.close).close();
}));
editor.addEventListener('cancel', (event) => { event.preventDefault(); void closeEditor(); });
editor.addEventListener('close', () => {
  if (editor.open) return;
  photoUrls.forEach((url) => URL.revokeObjectURL(url));
  photoUrls = [];
  photos = [];
  byId('receipts').disabled = false;
  editorGeneration += 1;
  thumbnailGeneration += 1;
  receiptGeneration += 1;
});
byId('imageViewer').addEventListener('close', () => {
  byId('largeReceipt').removeAttribute('src');
  if (originalReceiptUrl) URL.revokeObjectURL(originalReceiptUrl);
  originalReceiptUrl = undefined;
});

function openLocalBackup() {
  byId('importPreview').hidden = true;
  byId('backupMessage').textContent = '';
  backup.showModal();
}
backup.addEventListener('cancel', (event) => { if (importJob?.committing) event.preventDefault(); });

// 日志列表、日期分组和前后对照沿用「玩物不丧志」小程序版的交互。
const marks = { create: '+', edit: '改', sale: '售', ship: '寄', confirm: '收', wechat: '微', payout: '款', cancel: '撤', archive: '档', afterSale: '后', import: '入', export: '出', restore: '复', remove: '移' };
const currencies = new Set(moneyFields);

function fieldValue(value, field) {
  if (value == null || value === '') return '未填写';
  if (typeof value === 'number' && currencies.has(field)) return formatMoney(value);
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
}

function operationRow(event) {
  const summary = event.changes.slice(0, 2).map(({ field, before, after }) => event.type === 'create' || event.module === 'data'
    ? `${operationField(field)} ${fieldValue(after, field)}`
    : `${operationField(field)} ${fieldValue(before, field)} → ${fieldValue(after, field)}`).join(' · ');
  const display = event.module === 'data' ? '数据与备份' : '商品与交易';
  return `<button class="op-row" type="button" data-op-open="${escapeHtml(event.id)}">
    <span class="op-row-icon ${event.type === 'cancel' ? 'op-danger' : ''}" aria-hidden="true">${marks[event.type]}</span>
    <span class="op-row-main"><span class="op-row-title"><b>${escapeHtml(event.title)}</b></span>
    <span class="op-row-name">${escapeHtml(event.entityName)}</span><span class="op-row-summary">${escapeHtml(summary)}</span>
    <span class="op-row-meta">${display} · ${operationClock(event)}${event.parentId ? ' · 批量明细' : ''}</span></span>
    <span class="op-chevron" aria-hidden="true">›</span></button>`;
}

function bindOperationJournal({ openRecord, openTransfer }) {
  const byId = (id) => document.getElementById(id);
  const dialog = byId('operationJournal');
  const body = byId('operationBody');
  const index = byId('operationListView');
  const rows = byId('operationList');
  const detail = byId('operationDetail');
  const notice = byId('operationMessage');
  const filterForm = byId('operationFilters');
  const back = byId('operationBack');
  const typeSelect = filterForm.elements.namedItem('type');
  for (const [type, label] of Object.entries(operationTypes)) typeSelect.add(new Option(label, type));
  const filter = { query: '', type: '', from: '', to: '', limit: 30 };
  let generation = 0;
  let positions = 0;
  let stack = [];
  let childLimit = 30;

  async function loadList() {
    const token = ++generation;
    back.hidden = true;
    detail.hidden = true;
    index.hidden = false;
    byId('operationTitle').textContent = '操作日志';
    const active = [operationTypes[filter.type], filter.from && `${filter.from} 起`, filter.to && `至 ${filter.to}`].filter(Boolean).join(' · ');
    byId('operationActive').hidden = !active;
    byId('operationFilterSummary').textContent = active;
    byId('operationFilterToggle').setAttribute('aria-pressed', String(Boolean(active)));
    try {
      const result = await listOperations(filter);
      if (!dialog.open || generation !== token) return;
      let previousDay = '';
      const bodyRows = result.rows.map((event) => {
        const day = operationDay(event);
        const heading = day === previousDay ? '' : `<h3 class="op-day">${day}</h3>`;
        previousDay = day;
        return heading + operationRow(event);
      }).join('');
      if (bodyRows) {
        rows.innerHTML = `${bodyRows}<footer class="op-list-footer"><span>已显示 ${result.rows.length} 条</span>${result.more ? '<button type="button" class="button button-light" data-op-more>加载更早记录</button>' : ''}</footer>`;
      } else {
        rows.innerHTML = filter.query || active
          ? '<div class="op-empty"><h3>没有匹配的操作</h3><button type="button" class="text-button" data-op-reset>清除筛选</button></div>'
          : '<div class="op-empty"><h3>还没有操作日志</h3><p>保存商品变更后，操作会在这里显示。</p></div>';
      }
      body.scrollTop = positions;
    } catch (error) {
      if (generation === token) rows.innerHTML = `<div class="op-empty">${escapeHtml(error.message)} <button type="button" class="text-button" data-op-retry>重新读取</button></div>`;
    }
  }

  async function loadDetail(id, keepScroll = false) {
    const token = ++generation;
    const previousScroll = keepScroll ? body.scrollTop : 0;
    back.hidden = false;
    index.hidden = true;
    detail.hidden = false;
    byId('operationTitle').textContent = '变更详情';
    detail.innerHTML = '<p class="op-empty">正在读取变更详情…</p>';
    try {
      const event = await getOperation(id);
      const [children, transferId] = await Promise.all([
        ['import', 'restore'].includes(event?.type) ? operationChildren(id, childLimit) : null,
        event?.module === 'data' ? findOperationTransfer(event.parentId || id) : null,
      ]);
      if (!dialog.open || generation !== token) return;
      if (!event) {
        detail.innerHTML = '<p class="op-empty">没有找到这条操作。</p>';
        return;
      }
      const values = event.changes.map(({ field, before, after }) => `<article class="op-change">
        <h4>${escapeHtml(operationField(field))}</h4><div class="op-change-values">
        <div><small>变更前</small>${escapeHtml(fieldValue(before, field))}</div><span aria-hidden="true">→</span>
        <div><small>变更后</small>${escapeHtml(fieldValue(after, field))}</div></div></article>`).join('');
      detail.innerHTML = `<div class="op-detail-head"><span class="op-detail-icon" aria-hidden="true">${marks[event.type]}</span>
        <p>${operationTypes[event.type]}</p><h3>${escapeHtml(event.title)}</h3><p>${escapeHtml(event.entityName)}</p></div>
        <section class="op-panel"><h3>操作信息</h3><dl class="op-info">
        <div><dt>操作时间</dt><dd>${operationDay(event)} ${operationClock(event)}</dd></div>
        ${event.businessDate ? `<div><dt>业务日期</dt><dd>${escapeHtml(event.businessDate)}</dd></div>` : ''}
        <div><dt>操作人</dt><dd>本机用户</dd></div><div><dt>来源</dt><dd>${event.source === 'import' ? '合并导入' : '本机操作'}</dd></div></dl></section>
        <section class="op-panel"><h3>${event.module === 'data' ? '操作结果' : '变更明细'}</h3>${values}</section>
        ${children?.rows.length ? `<section class="op-panel op-batch"><h3>逐项变更</h3>${children.rows.map(operationRow).join('')}
        ${children.more ? '<button type="button" class="button button-light" data-op-more-children>加载更多明细</button>' : ''}</section>` : ''}
        ${event.entityId ? `<button type="button" class="button button-light op-related" data-op-record="${escapeHtml(event.entityId)}">查看当前商品</button>` : ''}
        ${transferId ? `<button type="button" class="button button-light op-related" data-op-transfer="${escapeHtml(transferId)}">查看导入导出记录</button>` : ''}
        ${event.parentId ? `<button type="button" class="button button-light op-related" data-op-open="${escapeHtml(event.parentId)}">查看所属批量操作</button>` : ''}`;
      body.scrollTop = previousScroll;
    } catch (error) {
      if (generation === token) detail.innerHTML = `<p class="op-empty">${escapeHtml(error.message)}</p>`;
    }
  }

  function resetFilters() {
    Object.assign(filter, { query: '', type: '', from: '', to: '', limit: 30 });
    filterForm.reset();
    byId('operationSearch').value = '';
    byId('operationFilterError').textContent = '';
    filterForm.hidden = true;
    byId('operationFilterToggle').setAttribute('aria-expanded', 'false');
    syncBuyerControls(dialog);
    positions = 0;
    void loadList();
  }

  byId('operationSearchForm').addEventListener('submit', (event) => {
    event.preventDefault();
    filter.query = byId('operationSearch').value.trim().toLocaleLowerCase();
    filter.limit = 30;
    positions = 0;
    void loadList();
  });
  byId('operationFilterToggle').addEventListener('click', (event) => {
    filterForm.hidden = !filterForm.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!filterForm.hidden));
  });
  filterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const { type, from, to } = Object.fromEntries(new FormData(filterForm));
    if (from && to && from > to) {
      byId('operationFilterError').textContent = '开始日期不能晚于结束日期。';
      return;
    }
    byId('operationFilterError').textContent = '';
    Object.assign(filter, { type, from, to, limit: 30 });
    filterForm.hidden = true;
    byId('operationFilterToggle').setAttribute('aria-expanded', 'false');
    positions = 0;
    void loadList();
  });

  back.addEventListener('click', () => {
    stack.pop();
    childLimit = 30;
    if (stack.length) void loadDetail(stack.at(-1));
    else void loadList();
  });

  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.opOpen) {
      if (!stack.length) positions = body.scrollTop;
      const prior = stack.indexOf(button.dataset.opOpen);
      if (prior >= 0) stack = stack.slice(0, prior + 1);
      else stack.push(button.dataset.opOpen);
      childLimit = 30;
      void loadDetail(stack.at(-1));
    }
    if (button.hasAttribute('data-op-more')) {
      positions = body.scrollTop;
      filter.limit += 30;
      void loadList();
    }
    if (button.hasAttribute('data-op-more-children')) {
      childLimit += 30;
      void loadDetail(stack.at(-1), true);
    }
    if (button.hasAttribute('data-op-reset')) resetFilters();
    if (button.hasAttribute('data-op-retry')) void loadList();
    if (button.dataset.opRecord) {
      button.disabled = true;
      try { await openRecord(button.dataset.opRecord); }
      catch (error) { notice.textContent = error.message; }
      finally { button.disabled = false; }
    }
    if (button.dataset.opTransfer) openTransfer(button.dataset.opTransfer);
    if (button.id === 'exportOperationLogs') {
      button.disabled = true;
      try {
        const filename = exportFilename('buyer-operation-logs');
        await exportJson('导出操作日志', filename, async () => JSON.stringify({
          format: 'buyer-operation-logs', version: 1, exportedAt: new Date().toISOString(), operationLogs: await readOperationLogs(),
        }, null, 2));
        notice.textContent = '已发起日志下载。';
        if (dialog.open && !stack.length) void loadList();
      } catch (error) {
        notice.textContent = `日志导出操作未完成。${error.message}`;
      } finally {
        button.disabled = false;
      }
    }
  });

  dialog.addEventListener('close', () => { generation += 1; });
  return {
    open(id) {
      positions = 0;
      stack = id ? [id] : [];
      notice.textContent = '';
      dialog.showModal();
      if (id) void loadDetail(id);
      else void loadList();
    },
  };
}

const operationJournal = bindOperationJournal({
  openRecord(id) {
    return openStoredRecord(id, 'productSection', () => {
      byId('operationJournal').close();
      closeBackup();
    });
  },
  openTransfer(id) {
    byId('operationJournal').close();
    showActivity('transfer', id);
  },
});
byId('openOperations').addEventListener('click', () => operationJournal.open());

byId('downloadBackup').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await exportJson('导出完整备份', exportFilename('buyer-backup'), async () => createBackup(await readArchive()));
    byId('backupMessage').textContent = '已发起完整备份下载。';
  } catch (error) {
    byId('backupMessage').textContent = `备份失败。${error.message}`;
  } finally {
    button.disabled = false;
  }
});

const transferKind = { import: '导入备份', export: '导出文件', restore: '恢复版本' };
const transferStatus = { completed: '已完成', pending: '待处理', failed: '失败', cancelled: '已取消', downloaded: '已发起下载', rolledBack: '已随版本恢复' };
const itemStatus = { added: '已新增', updated: '采用备份', skipped: '重复跳过', retained: '保留本机', pending: '待核对' };
const countLabels = { added: '新增', updated: '更新', skipped: '重复跳过', retained: '保留本机', pending: '待处理', removed: '移出', logs: '恢复日志', transfers: '恢复传输记录' };
let activityDepth = [];
let activityGeneration = 0;
let activityLimit = 30;
let activeReview;

function byteSize(bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function operationTimestamp(entry) {
  return `${operationDay(entry)} ${operationClock(entry)}`;
}

function countMarkup(counts) {
  const content = Object.entries(counts ?? {}).filter(([key]) => Object.hasOwn(countLabels, key))
    .map(([key, value]) => `<span>${countLabels[key]} <strong>${value}</strong></span>`).join('');
  return content ? `<div class="activity-counts">${content}</div>` : '';
}

function comparisonMarkup(comparison, beforeLabel = '本机', afterLabel = '备份') {
  if (!comparison?.length) return '<p class="activity-note">本机与备份的商品资料一致。</p>';
  return `<div class="activity-compare-head"><strong>${beforeLabel}</strong><strong>${afterLabel}</strong></div>${comparison.map(({ field, before, after }) => `<article class="op-change">
    <h4>${escapeHtml(operationField(field))}</h4><div class="op-change-values"><div>${escapeHtml(fieldValue(before, field))}</div>
    <span aria-hidden="true">→</span><div>${escapeHtml(fieldValue(after, field))}</div></div></article>`).join('')}`;
}

function itemMarkup(rows, { preview = false, canReview = false } = {}) {
  return `<ul class="activity-items">${rows.map((row) => `<li><strong>${escapeHtml(row.name)}</strong>
    <span class="badge ${row.status === 'pending' ? 'payout' : ''}">${preview && row.status === 'added' ? '待新增' : itemStatus[row.status]}</span>
    ${canReview && row.status === 'pending' ? `<button class="text-button" type="button" data-review-record="${escapeHtml(row.id)}">查看差异</button>` : ''}
    ${row.comparison?.length && (preview || row.status !== 'pending') ? `<details><summary>前后对照</summary>${comparisonMarkup(row.comparison)}</details>` : ''}
  </li>`).join('')}</ul>`;
}

function activityListTabs(view) {
  return `<nav class="activity-tabs" aria-label="备份记录类型"><button type="button" data-activity-tab="transfers" aria-pressed="${view === 'transfers'}">导入导出记录</button>
    <button type="button" data-activity-tab="versions" aria-pressed="${view === 'versions'}">历史版本</button></nav>`;
}

function transferListMarkup(transfers) {
  return transfers.map((entry) => `<button class="activity-row" type="button" data-transfer="${escapeHtml(entry.id)}"><span>
    <strong>${transferKind[entry.kind]}</strong><small>${escapeHtml(entry.filename || '本机历史版本')} · ${operationTimestamp(entry)}</small></span>
    <span class="badge ${entry.status === 'pending' ? 'payout' : entry.status === 'failed' ? 'review' : ''}">${transferStatus[entry.status]}</span></button>`).join('');
}

function versionTitle(version) {
  return version.kind === 'restore' ? '恢复前版本' : '导入前版本';
}

function versionListMarkup(versions) {
  return versions.map((version) => `<button class="activity-row" type="button" data-version="${escapeHtml(version.id)}"><span>
    <strong>${versionTitle(version)}</strong><small>${operationTimestamp(version)} · ${version.recordCount} 条记录 · ${version.photoCount} 张小票</small></span>
    <span class="op-chevron" aria-hidden="true">›</span></button>`).join('');
}

function transferDetailMarkup(entry) {
  const metadata = [operationTimestamp(entry), byteSize(entry.bytes), entry.version && `V${entry.version}`].filter(Boolean).join(' · ');
  return `<section class="op-panel"><h3 class="activity-heading">${escapeHtml(entry.filename || transferKind[entry.kind])}</h3>
    <span class="badge ${entry.status === 'pending' ? 'payout' : ''}">${transferStatus[entry.status]}</span><p class="activity-meta">${metadata}</p>
    ${entry.note ? `<p class="activity-note">${escapeHtml(entry.note)}</p>` : ''}${countMarkup(entry.counts)}
    ${entry.summaryOnly && entry.status === 'pending' ? '<p class="activity-note">这是从备份恢复的结果摘要。逐条核对在原设备的导入记录中继续。</p>' : ''}
    <div class="backup-actions">
    ${entry.snapshotId ? `<button class="button button-light" type="button" data-version="${escapeHtml(entry.snapshotId)}">查看操作前版本</button>` : ''}
    ${entry.fromVersionId ? `<button class="button button-light" type="button" data-version="${escapeHtml(entry.fromVersionId)}">查看所用版本</button>` : ''}
    ${entry.journalId ? `<button class="button button-light" type="button" data-activity-journal="${escapeHtml(entry.journalId)}">查看操作日志</button>` : ''}</div></section>
    ${entry.rows?.length ? `<section class="op-panel"><h3>逐件处理结果</h3>${itemMarkup(entry.rows.slice(0, activityLimit), { canReview: entry.status === 'pending' })}
    ${entry.rows.length > activityLimit ? '<button type="button" class="text-button" data-activity-more>加载更多结果</button>' : ''}</section>` : ''}`;
}

const activityTitles = { transfers: '导入导出记录', versions: '历史版本', transfer: '传输详情', conflict: '核对商品差异', version: '历史版本详情' };

async function renderActivity() {
  const page = activityDepth.at(-1);
  const token = ++activityGeneration;
  const container = byId('activityContent');
  byId('activityTitle').textContent = activityTitles[page.view];
  byId('activityBack').hidden = activityDepth.length < 2;
  container.innerHTML = '<p class="op-empty">正在读取…</p>';
  activeReview = null;
  try {
    let html;
    let review;
    if (page.view === 'transfers' || page.view === 'versions') {
      const transfers = page.view === 'transfers';
      const rows = transfers ? await listTransfers(activityLimit + 1) : await listVersions(activityLimit + 1);
      html = activityListTabs(page.view) + (rows.length ? (transfers ? transferListMarkup : versionListMarkup)(rows.slice(0, activityLimit))
        : `<p class="op-empty">${!migrationDone ? '正在整理已有资料…' : transfers ? '还没有导入导出记录。' : '还没有历史版本。'}</p>`)
        + (rows.length > activityLimit ? '<button type="button" class="text-button" data-activity-more>加载更多</button>' : '');
    } else if (page.view === 'transfer') {
      const result = await getTransfer(page.id);
      html = result ? transferDetailMarkup(result) : '<p class="op-empty">找不到这次传输记录。</p>';
    } else if (page.view === 'conflict') {
      review = await getImportConflict(page.id, page.recordId);
      html = review ? `<section class="op-panel"><h3 class="activity-heading">${escapeHtml(review.candidate.name)}</h3>
        ${review.before ? '' : '<p class="activity-note">本机当前没有这件商品。</p>'}${comparisonMarkup(review.comparison)}</section>` : '<p class="op-empty">这条差异已处理，返回可查看处理结果。</p>';
    } else {
      review = await getVersionReview(page.id);
      html = review ? `<section class="op-panel"><h3 class="activity-heading">${versionTitle(review)}</h3><p class="activity-meta">${operationTimestamp(review)}</p>
        <dl class="op-info"><div><dt>版本内容</dt><dd>${review.recordCount} 条记录 · ${review.photoCount} 张小票</dd></div>
        <div><dt>当前本机</dt><dd>${review.currentCount} 条记录</dd></div></dl></section>
        <div class="backup-actions"><button type="button" class="button button-light" data-download-version>下载此版本</button>
        </div>` : '<p class="op-empty">找不到这个历史版本。</p>';
    }
    if (token === activityGeneration && activity.open) {
      activeReview = review;
      container.innerHTML = html;
    }
  } catch (error) {
    if (token === activityGeneration) container.innerHTML = `<p class="op-empty">${escapeHtml(error.message)}</p>`;
  }
}

function showActivity(view, id, recordId) {
  if (!activity.open) {
    activityDepth = view === 'transfer' ? [{ view: 'transfers' }] : [];
    activity.showModal();
  }
  activityDepth.push({ view, id, recordId });
  activityLimit = 30;
  byId('activityMessage').textContent = '';
  byId('activityBody').scrollTop = 0;
  void renderActivity();
}

function backActivity() {
  if (activityBusy || activityDepth.length < 2) return;
  activityDepth.pop();
  activityLimit = 30;
  byId('activityBody').scrollTop = 0;
  byId('activityMessage').textContent = '';
  void renderActivity();
}

async function mutateActivity(button, action, onSuccess) {
  activityBusy = true;
  button.disabled = true;
  byId('activityMessage').textContent = '';
  try {
    const result = await action();
    activityBusy = false;
    onSuccess(result);
  } catch (error) {
    byId('activityMessage').textContent = error.message;
    if (error.code === 'STALE_DATA') void renderActivity();
  } finally {
    activityBusy = false;
    button.disabled = false;
  }
}

byId('openTransfers').addEventListener('click', () => showActivity('transfers'));
byId('openVersions').addEventListener('click', () => showActivity('versions'));
byId('activityBack').addEventListener('click', backActivity);
activity.addEventListener('cancel', (event) => { if (activityBusy) event.preventDefault(); });
activity.addEventListener('close', () => { activityGeneration += 1; });
byId('activityContent').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button || activityBusy) return;
  const page = activityDepth.at(-1);
  if (button.dataset.activityTab) {
    activityDepth = [];
    showActivity(button.dataset.activityTab);
  }
  if (button.hasAttribute('data-activity-more')) { activityLimit += 30; void renderActivity(); }
  if (button.dataset.transfer) showActivity('transfer', button.dataset.transfer);
  if (button.dataset.version) showActivity('version', button.dataset.version);
  if (button.dataset.reviewRecord) showActivity('conflict', page.id, button.dataset.reviewRecord);
  if (button.dataset.activityJournal) { activity.close(); operationJournal.open(button.dataset.activityJournal); }
  if (button.hasAttribute('data-download-version') && activeReview) {
    const review = activeReview;
    const filename = exportFilename(review.kind === 'import' ? 'buyer-before-import' : 'buyer-before-restore');
    void mutateActivity(button, () => exportJson('下载历史版本', filename, async () => {
      const version = await readVersionArchive(review.id);
      if (!version) throw new Error('找不到这个历史版本。');
      return createBackup(version);
    }, review.id), () => { byId('activityMessage').textContent = '已发起历史版本下载。'; });
  }
});

function setImportBusy(busy) {
  byId('backupFile').disabled = busy;
  byId('confirmImport').disabled = busy;
  byId('cancelImport').disabled = Boolean(importJob?.committing);
}

async function cancelBackupImport() {
  const job = importJob;
  if (!job || job.committing) return;
  importJob = null;
  if (job.reader.readyState === FileReader.LOADING) job.reader.abort();
  byId('importPreview').hidden = true;
  setImportBusy(false);
  byId('backupMessage').textContent = '已取消导入。';
  try {
    await recordTransferAttempt({ kind: 'import', status: 'cancelled', filename: job.file.name, bytes: job.file.size });
  } catch (error) {
    byId('backupMessage').textContent = `已取消导入，记录保存失败。${error.message}`;
  }
}

function readImportFile(job) {
  return new Promise((resolve, reject) => {
    job.reader.onload = () => resolve(job.reader.result);
    job.reader.onerror = () => reject(job.reader.error);
    job.reader.onabort = () => reject(new Error('读取已取消。'));
    job.reader.onprogress = (event) => {
      if (job !== importJob || !event.lengthComputable) return;
      byId('importProgress').max = event.total || 1;
      byId('importProgress').value = event.loaded;
    };
    job.reader.readAsArrayBuffer(job.file);
  });
}

async function setImportPreview(job) {
  byId('importSummary').textContent = '正在检查商品、图片和历史记录…';
  const plan = await prepareImport(job.bytes, job.file.name);
  if (job !== importJob) return;
  byId('importProgress').hidden = true;
  if (plan.existingId) {
    importJob = null;
    byId('importPreview').hidden = true;
    showActivity('transfer', plan.existingId);
    byId('activityMessage').textContent = '已找到这份备份的待处理记录。';
    return;
  }
  job.plan = plan;
  byId('importSummary').textContent = `V${plan.version} · ${plan.rows.length} 条记录 · ${plan.photoCount} 张小票 · ${plan.operationLogs.length} 条日志 · ${plan.transferHistory.length} 条传输记录`;
  const rows = plan.rows.filter((row) => row.status === 'pending');
  byId('importPreviewRows').innerHTML = countMarkup(plan.counts)
    + (rows.length ? `<p class="activity-note">有差异的商品会留待逐条核对。</p>${itemMarkup(rows.slice(0, 8), { preview: true })}` : '')
    + (rows.length > 8 ? '<p class="activity-note">其余差异可在导入结果中查看。</p>' : '');
  byId('confirmImport').hidden = false;
}

async function recordImportFailure(job, error) {
  const message = error instanceof SyntaxError ? '备份文件无法读取，请检查 JSON 格式。' : error.message;
  byId('backupMessage').textContent = `导入失败。${message}`;
  try {
    await recordTransferAttempt({ kind: 'import', status: 'failed', filename: job.file.name, bytes: job.file.size, note: message });
  } catch {
    byId('backupMessage').textContent = `导入失败，结果记录未保存。${message}`;
  }
}

byId('backupFile').addEventListener('change', async (event) => {
  if (legacyBuyer) return;
  const input = event.target;
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (importJob) void cancelBackupImport();
  const job = { file, reader: new FileReader() };
  importJob = job;
  byId('importFilename').textContent = file.name;
  byId('importSummary').textContent = `正在读取 ${byteSize(file.size)} 的备份…`;
  byId('importProgress').removeAttribute('value');
  byId('importProgress').hidden = false;
  byId('importPreviewRows').textContent = '';
  byId('confirmImport').hidden = true;
  byId('importPreview').hidden = false;
  byId('backupMessage').textContent = '';
  setImportBusy(true);
  try {
    job.bytes = await readImportFile(job);
    if (job === importJob) await setImportPreview(job);
  } catch (error) {
    if (job === importJob) {
      importJob = null;
      byId('importPreview').hidden = true;
      await recordImportFailure(job, error);
    }
  } finally {
    if (!importJob || importJob === job) setImportBusy(false);
  }
});

byId('cancelImport').addEventListener('click', cancelBackupImport);
backup.addEventListener('close', () => { void cancelBackupImport(); });
byId('confirmImport').addEventListener('click', async () => {
  if (legacyBuyer) return;
  const job = importJob;
  if (!job?.plan || job.committing) return;
  job.committing = true;
  setImportBusy(true);
  byId('backupMessage').textContent = '';
  try {
    const result = await commitImport(job.plan);
    importJob = null;
    byId('importPreview').hidden = true;
    broadcast.postMessage('changed');
    refreshAfterWrite();
    showActivity('transfer', result.id);
  } catch (error) {
    if (error.code === 'STALE_DATA') {
      try {
        await setImportPreview(job);
        byId('backupMessage').textContent = error.message;
      } catch (previewError) {
        job.plan = null;
        byId('confirmImport').hidden = true;
        await recordImportFailure(job, previewError);
      }
    } else await recordImportFailure(job, error);
  } finally {
    job.committing = false;
    setImportBusy(false);
  }
});

function refreshAfterWrite() {
  void refreshRecords().then(() => {
    if (!profitBoard.open || waitingForList) return;
    if (selectedOrderIds.size) void renderProfitBoard();
    else if (!orderDetail.open) closeBuyerLayer(profitBoard);
  });
  if (!listCriteria().home) void getDashboard().then(writeDashboardCache).catch(() => {});
  if (periodBoard.open) void showPeriodOrders();
}

function refreshMigratedActivity() {
  if (activity.open && !activityBusy && ['versions', 'transfers'].includes(activityDepth.at(-1)?.view)) void renderActivity();
}

function startStorageMigration() {
  if (sharedBuyer || migrationRunning || migrationDone) return;
  migrationRunning = true;
  migrationError = '';
  void migrateStorage((progress) => {
    if (progress.id === 'estimated-profit') {
      if (!dashboard?.overview.estimatesReady) void refreshRecords();
    } else if (progress.id === 'records' || progress.id === cardFinanceLane) {
      if (progress.complete) {
        clearTimeout(migrationRefresh);
        migrationRefresh = undefined;
        refreshAfterWrite();
      } else if (migrationRefresh == null) {
        migrationRefresh = setTimeout(() => { migrationRefresh = undefined; void refreshRecords(); }, 140);
      }
    } else if (progress.complete) refreshMigratedActivity();
  }).then(() => {
    migrationDone = true;
    refreshMigratedActivity();
  }).catch((error) => {
    migrationError = error.message;
    renderStorageNotice();
  }).finally(() => { migrationRunning = false; });
}

byId('retryRecords').addEventListener('click', () => {
  if (dataState === 'newer') { location.reload(); return; }
  void refreshRecords();
  startStorageMigration();
});
byId('loadMoreRecords').addEventListener('click', loadMoreRecords);
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) loadMoreRecords();
  }, { rootMargin: '140px' });
  observer.observe(byId('recordPagination'));
}
if (sharedBuyer) records.observeOrders(refreshAfterWrite);
else broadcast.addEventListener('message', refreshAfterWrite);
if (legacyBuyer) observeStorage((next) => {
  const previous = dataState;
  dataState = next;
  renderStorageNotice();
  if (next === 'ready' && ['blocked', 'error'].includes(previous)) {
    void refreshRecords();
    startStorageMigration();
  }
});
if (sharedBuyer && Object.hasOwn(statusLabels, workspaceParams.get('todo'))) {
  currentFilter = workspaceParams.get('todo');
  search.value = channelFilter.value = '';
  // Apply the Home shortcut once. Reload should restore the user's later filters.
  const url = new URL(location.href);
  url.searchParams.delete('todo');
  history.replaceState(history.state, '', url);
  saveWorkspaceList();
}
newButton.disabled = false;
byId('toggleOrderSelection').disabled = false;
renderList();
if (backupHandoff) openLocalBackup();
const returning = performance.getEntriesByType('navigation')[0]?.type === 'back_forward' || performance.navigation?.type === 2;
const buyerReturn = sharedBuyer && (consumeBuyerReturn() ||
  (returning && history.state?.buyerList && { ...history.state.buyerList, ...history.state.buyerLayer }));
if (buyerReturn) {
  offeredOrderIds.clear();
  pageLimit = buyerReturn.limit;
  if (buyerReturn.period) selectedPeriod = buyerReturn.period;
  if (Array.isArray(buyerReturn.selected)) {
    selectingOrders = true;
    for (const id of buyerReturn.selected) if (typeof id === 'string') selectedOrderIds.add(id);
  }
}
const firstRefresh = refreshRecords();
firstRefresh.then(() => {
  requestAnimationFrame(() => { setTimeout(enhanceBuyerControls, 0); });
});
if (sharedBuyer) {
  window.addEventListener('pagehide', rememberOrderDraft);
  window.addEventListener('pagehide', rememberSelection);
  document.addEventListener('visibilitychange', () => { if (document.hidden) rememberSelection(); });
  void (async () => {
    showDraftLinks();
    if (buyerReturn) {
      await firstRefresh;
      try { await restoreBuyerReturn(buyerReturn); } catch (error) { notify(error.message); }
      return;
    }
    const item = workspaceParams.get('item');
    const edit = workspaceParams.get('edit');
    const create = workspaceParams.get('new') === '1';
    const explicit = item || edit || create;
    const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload' || performance.navigation?.type === 1;
    const layer = history.state?.buyerLayer;
    if (reload && layer) {
      // Reload offers the previous selection on the list. Discard only our own modal entries.
      history.go(-(Number(!!layer.board) + Number(!!layer.id)));
    }
    const draft = listOrderDrafts().find(d => edit ? d.id === edit && !d.isNew
      : item ? d.isNew && d.fields.originItem === item
      : create ? d.isNew && !d.fields.originItem
      : !workspaceParams.has('todo') && (history.state?.buyerDraft === d.id || d.key === orderDraftKey || reload && !history.state?.buyerDraft && d.href === location.href));
    if (!explicit) return resumeOrderDraft(draft);
    const url = new URL(location.href);
    for (const key of ['item', 'edit', 'new']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
    if (draft) return resumeOrderDraft(draft);
    if (editor.open) return;
    if (edit) {
      const order = await getRecordDetail(edit);
      if (order && !editor.open) openEditor(order);
      else if (!order) notify('原订单已变化，请重新打开。');
    } else openEditor(null, 'productSection', item || '');
  })().catch(error => notify(error.message));
}
setTimeout(startStorageMigration, 0);
