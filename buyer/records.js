// The event comparison and Shanghai date grouping are adapted from 玩物不丧志's operation-store.js.
const stable = (value) => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);
const equal = (first, second) => stable(first ?? null) === stable(second ?? null);

export const operationTypes = {
  create: '新增商品', edit: '修改商品', sale: '成交', ship: '发货', confirm: '确认收货',
  wechat: '微信收款', payout: '实际到账', cancel: '取消成交', archive: '归档',
  afterSale: '售后', import: '合并导入', export: '导出', restore: '恢复版本', remove: '移出商品',
};

const fields = {
  name: '商品名', store: '购入店铺', purchaseDate: '购入日期', cost: '购入费用',
  buyer: '买家', channel: '交易渠道', mailMode: '邮寄方式', recipient: '收件人',
  phone: '手机号', address: '收货地址', sold: '成交状态', dealDate: '成交日期', price: '成交价',
  postageQuote: '约定另收邮费', expectedPostage: '预计自付运费', expectedFee: '平台手续费', feeBasis: '手续费来源',
  sellerPostage: '自己实付快递', courierTotal: '快递总价', carrier: '快递公司', tracking: '运单号',
  shippingPayer: '半包付费方式', buyerPostage: '买家承担运费', postageFromShare: '按半包份额填入另收邮费',
  shippedDate: '发货日期', confirmedDate: '买家确认日期', wechatState: '微信收款状态',
  wechatAmount: '微信实收', wechatDate: '微信收款日期', payoutAmount: '实际净到账', payoutDate: '到账日期',
  payoutBasis: '净到账来源',
  archived: '归档状态', afterSale: '售后状态', adjustments: '售后款项', sellerPostageDate: '自付运费日期', photos: '购入小票', note: '备注', history: '已取消的成交',
  added: '新增商品', updated: '更新商品', skipped: '重复跳过', logs: '恢复历史日志', filename: '文件名',
  pending: '待处理', retained: '保留本机', removed: '移出商品', transfers: '恢复传输记录',
};

const dateOptions = { timeZone: 'Asia/Shanghai', hourCycle: 'h23' };
const dayFormat = new Intl.DateTimeFormat('sv-SE', { ...dateOptions, year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFormat = new Intl.DateTimeFormat('zh-CN', { ...dateOptions, hour: '2-digit', minute: '2-digit', second: '2-digit' });

export const operationDay = (event) => dayFormat.format(new Date(event.occurredAt));
export const operationClock = (event) => clockFormat.format(new Date(event.occurredAt));
export const operationField = (key) => fields[key] ?? key;

function changes(before, after) {
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .filter((key) => !equal(before?.[key], after?.[key]))
    .map((field) => ({ field, before: before?.[field] ?? null, after: after?.[field] ?? null }));
}

function operationEvent(info) {
  return {
    id: crypto.randomUUID(), occurredAt: new Date().toISOString(), sequence: 0,
    module: 'trade', type: 'edit', title: '修改商品', businessDate: '',
    entityId: '', entityName: '', parentId: '', changes: [], source: 'manual', ...info,
  };
}

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

function validChangeValue(value) {
  return value === null || typeof value === 'boolean' || typeof value === 'string' && value.length <= 1200
    || typeof value === 'number' && Number.isSafeInteger(value);
}

function validateOperations(rows) {
  if (!Array.isArray(rows)) throw new Error('备份里的操作日志格式不正确。');
  const seen = new Map();
  for (const entry of rows) {
    if (!entry || typeof entry.id !== 'string' || !uuid.test(entry.id) || !Object.hasOwn(operationTypes, entry.type)
      || !['trade', 'data'].includes(entry.module) || !['manual', 'import'].includes(entry.source)
      || typeof entry.occurredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.occurredAt)
      || !Number.isFinite(Date.parse(entry.occurredAt)) || !Number.isSafeInteger(entry.sequence) || entry.sequence < 0
      || typeof entry.businessDate !== 'string' || entry.businessDate && !/^\d{4}-\d{2}-\d{2}$/.test(entry.businessDate)
      || typeof entry.entityId !== 'string' || entry.entityId && !uuid.test(entry.entityId)
      || typeof entry.parentId !== 'string' || entry.parentId && !uuid.test(entry.parentId)
      || typeof entry.title !== 'string' || !entry.title || entry.title.length > 80
      || typeof entry.entityName !== 'string' || entry.entityName.length > 180 || !Array.isArray(entry.changes)
      || entry.changes.length > Object.keys(fields).length
      || entry.changes.some((item) => !item || !Object.hasOwn(fields, item.field) || !validChangeValue(item.before) || !validChangeValue(item.after))) {
      throw new Error('备份里有无法识别的操作日志。');
    }
    const { id, occurredAt, sequence, module, type, source, title, entityId, entityName, parentId, businessDate } = entry;
    const clean = {
      id, occurredAt, sequence, module, type, source, title, entityId, entityName, parentId, businessDate,
      changes: entry.changes.map(({ field, before, after }) => ({ field, before, after })),
    };
    if (seen.has(id) && !equal(seen.get(id), clean)) throw new Error('备份中同一日志编号对应不同内容。');
    seen.set(id, clean);
  }
  return [...seen.values()];
}

export const channels = { xianyu: '闲鱼', wechat: '微信', both: '闲鱼＋微信' };
export const mailModes = { collect: '到付', shared: '半包', included: '包邮' };
export const shippingPayers = { direct: '各自付给快递', advance: '我先垫付快递费' };
export const paymentStates = { pending: '未收钱', received: '已收钱', none: '无需微信收款' };
export const statusLabels = {
  unsold: '待卖出', ship: '待发货', confirm: '待确认', payout: '待到账', review: '待核对',
  settled: '已结算', cancelled: '已取消', archived: '已归档',
};
export const statusOrder = ['ship', 'confirm', 'payout', 'review', 'unsold', 'settled', 'cancelled', 'archived'];
export const imageLimit = 5;
export const imageBytes = 5 * 1024 * 1024;
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const textFields = {
  name: 90, store: 100, buyer: 80, recipient: 80, phone: 40, address: 500,
  carrier: 60, tracking: 90, note: 1200,
};
export const dateFields = ['purchaseDate', 'dealDate', 'shippedDate', 'confirmedDate', 'wechatDate', 'payoutDate', 'sellerPostageDate'];
export const moneyFields = ['cost', 'price', 'postageQuote', 'expectedPostage', 'expectedFee', 'courierTotal', 'sellerPostage', 'buyerPostage', 'wechatAmount', 'payoutAmount'];

export function hasWechat(channel) {
  return channel === 'wechat' || channel === 'both';
}

export function hasXianyu(channel) {
  return channel === 'xianyu' || channel === 'both';
}

export function estimateXianyuFee(record) {
  if (!hasXianyu(record.channel) || record.price == null) return null;
  const wechat = record.channel === 'both' ? record.wechatAmount ?? 0 : 0;
  const base = Math.max(0, record.price + (record.postageQuote ?? 0) - wechat);
  return { base, fee: Math.min(6000, Math.round(base * 6 / 1000)) };
}

export function isWechatPaid({ channel, wechatState }) {
  return channel === 'wechat' && wechatState === 'received';
}

export function dealPrice(record) {
  return record.price ?? (isWechatPaid(record) ? record.wechatAmount : null);
}

export function calculatedPayout({ price, postageQuote, expectedFee }) {
  if (price == null) return null;
  const amount = price + (postageQuote ?? 0) - (expectedFee ?? 0);
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 9999999999 ? amount : null;
}

export function sharedSellerPostage({ shippingPayer, buyerPostage, courierTotal }) {
  if (!Object.hasOwn(shippingPayers, shippingPayer) || buyerPostage == null || courierTotal == null || buyerPostage > courierTotal) return null;
  return shippingPayer === 'advance' ? courierTotal : courierTotal - buyerPostage;
}

export function realPayout(record) {
  if (record.channel === 'wechat') {
    return record.wechatState === 'received' ? { amount: record.wechatAmount, date: record.wechatDate } : null;
  }
  const amount = record.payoutBasis === 'calculated' && !record.receiptReviewed && record.payoutDate ? calculatedPayout(record) : record.payoutAmount;
  return { amount, date: record.payoutDate };
}

export function estimatedProfit(record) {
  const { postageQuote, cost, sellerPostage, expectedPostage, expectedFee } = record;
  const price = dealPrice(record);
  const postage = sellerPostage ?? expectedPostage ?? (record.mailMode === 'collect' ? 0 : null);
  if (price == null || cost == null || postage == null) return null;
  if (record.price == null && isWechatPaid(record)) return price - cost - postage;
  return price + (postageQuote ?? 0) - cost - postage - (expectedFee ?? 0);
}

export function actualProfit(record) {
  const payout = realPayout(record);
  if (payout?.amount == null || !payout.date || record.cost == null || record.sellerPostage == null) return null;
  return payout.amount - record.cost - record.sellerPostage + (record.adjustments ?? []).reduce((sum, entry) => sum + entry.cents, 0);
}

export function profitBreakdown(record, actual, restoredCost = 0) {
  if (!record.sold) return [];
  const items = [];
  const add = (label, amount, signed = true) => {
    if (amount != null && (amount !== 0 || !signed)) items.push({ label, amount, signed });
  };
  const includeReceipt = actual || Boolean(record.adjustments?.length && realPayout(record)?.amount != null && !record.receiptPending);
  const recordedPayout = includeReceipt && record.payoutBasis !== 'calculated' && hasXianyu(record.channel);
  if (recordedPayout || record.payoutBasis === 'calculated' || !includeReceipt && !(record.price == null && isWechatPaid(record))) {
    add('另收邮费', record.postageQuote);
    add(record.feeBasis === 'xianyu-estimate' ? '预计平台手续费' : '平台手续费', -record.expectedFee);
  }
  if (includeReceipt) {
    const payout = realPayout(record)?.amount;
    if (payout !== dealPrice(record) || recordedPayout && items.length > 0) add('实际净到账', payout, false);
  }
  if (record.sellerPostage != null) add('自付运费', -record.sellerPostage);
  else if (!actual) add('预计自付运费', -record.expectedPostage);
  add('收回库存成本', restoredCost);
  if (includeReceipt) {
    const adjustments = record.adjustments ?? [];
    add('售后退款', adjustments.filter(entry => entry.cents < 0).reduce((sum, entry) => sum + entry.cents, 0));
    add('售后补收', adjustments.filter(entry => entry.cents > 0).reduce((sum, entry) => sum + entry.cents, 0));
  }
  return items;
}

export function statusOf(record) {
  if (!record.sold) return record.history.length ? 'cancelled' : 'unsold';
  if (record.afterSale) return 'review';
  if (!record.shippedDate) return 'ship';
  if (!record.confirmedDate) return 'confirm';
  const payout = realPayout(record);
  if (record.channel === 'wechat' && record.wechatState === 'received' && (payout.amount == null || !payout.date)) return 'review';
  if (payout?.amount == null || !payout.date) return 'payout';
  if (actualProfit(record) == null) return 'review';
  return 'settled';
}

export function formatMoney(value, signed = false) {
  if (value == null) return '—';
  const sign = value < 0 ? '−' : value > 0 && signed ? '+' : '';
  return `${sign}¥${(Math.abs(value) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function localDate() {
  return dayFormat.format(new Date());
}

function cleanDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return '';
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? '' : value;
}

function cleanText(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function normalizeRecord(value) {
  const record = {
    id: value.id,
    revision: Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0,
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
    sold: value.sold === true,
    archived: value.archived === true,
    afterSale: value.afterSale === true,
    channel: Object.hasOwn(channels, value.channel) ? value.channel : '',
    mailMode: Object.hasOwn(mailModes, value.mailMode) ? value.mailMode : '',
    shippingPayer: value.mailMode === 'shared' && Object.hasOwn(shippingPayers, value.shippingPayer) ? value.shippingPayer : '',
    wechatState: Object.hasOwn(paymentStates, value.wechatState) ? value.wechatState : 'pending',
    history: Array.isArray(value.history) ? value.history.map((item) => ({
      buyer: cleanText(item?.buyer, 80), channel: Object.hasOwn(channels, item?.channel) ? item.channel : '',
      date: cleanDate(item?.date),
    })).filter((item) => item.buyer && item.date) : [],
    photos: Array.isArray(value.photos) ? value.photos : [],
  };
  for (const [key, length] of Object.entries(textFields)) record[key] = cleanText(value[key], length);
  for (const key of dateFields) record[key] = cleanDate(value[key]);
  if (Array.isArray(value.adjustments) && value.adjustments.length) record.adjustments = value.adjustments.map(({ id, date, cents }) => ({ id, date, cents }));
  if (!record.sellerPostageDate) delete record.sellerPostageDate;
  for (const key of moneyFields) {
    record[key] = Number.isSafeInteger(value[key]) && value[key] >= 0 && value[key] <= 9999999999 ? value[key] : null;
  }
  if (value.collectionId) record.collectionId = String(value.collectionId);
  if (record.collectionId && value.collectionUnits != null) record.collectionUnits = value.collectionUnits;
  if (record.collectionId && record.sold && value.returnedUnits != null) {
    record.returnedUnits = value.returnedUnits;
    if (value.stockReturns) record.stockReturns = value.stockReturns.map(({ date, units }) => ({ date, units }));
  }
  if (value.receiptReviewed) record.receiptReviewed = true;
  if (value.receiptPending) record.receiptPending = true;
  if (record.channel === 'both' && record.wechatState !== 'received') {
    record.wechatState = record.wechatAmount != null || record.wechatDate ? 'received' : 'none';
  }
  if (value.shippingBasis === 'by-method' && record.mailMode) {
    record.shippingBasis = 'by-method';
    record.expectedPostage = null;
    if (record.mailMode === 'collect') record.sellerPostage = 0;
    if (record.mailMode === 'shared' && record.shippingPayer) record.sellerPostage = sharedSellerPostage(record);
  }
  if (value.postageFromShare && record.shippingPayer === 'advance' && record.buyerPostage != null) {
    record.postageFromShare = true;
    record.postageQuote = record.buyerPostage;
  }
  if (record.mailMode !== 'shared') record.buyerPostage = null;
  if (!hasXianyu(record.channel)) record.expectedFee = null;
  else if (value.feeBasis === 'xianyu-estimate') {
    record.feeBasis = 'xianyu-estimate';
    record.expectedFee = estimateXianyuFee(record)?.fee ?? null;
  }
  if (value.payoutBasis === 'calculated' && !record.receiptReviewed && record.channel !== 'wechat') {
    record.payoutBasis = 'calculated';
    record.payoutAmount = record.payoutDate ? calculatedPayout(record) : null;
  }
  return record;
}

export function cancelSale(record) {
  const history = [...record.history, { buyer: record.buyer, channel: record.channel, date: localDate() }];
  const { id, revision, name, store, cost, purchaseDate, photos, note, collectionId, collectionUnits } = record;
  return normalizeRecord({ id, revision, name, store, cost, purchaseDate, photos, note, history, collectionId, collectionUnits });
}

async function contentDigest(bytes) {
  const checksum = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function prepareRecord(record) {
  const photos = await Promise.all(record.photos.map(async (photo) => {
    if (photo.digest || photo.assetId) return photo;
    const digest = await contentDigest(await photo.blob.arrayBuffer());
    return { ...photo, digest };
  }));
  return { ...record, photos };
}

function operationProjection(record) {
  if (!record) return null;
  const data = {};
  for (const key of [...Object.keys(textFields), ...dateFields, ...moneyFields]) data[key] = record[key] === '' ? null : record[key];
  return {
    ...data, sold: record.sold, archived: record.archived, afterSale: record.afterSale,
    channel: channels[record.channel] ?? null, mailMode: mailModes[record.mailMode] ?? null,
    shippingPayer: shippingPayers[record.shippingPayer] ?? null,
    ...(record.postageFromShare ? { postageFromShare: true } : {}),
    wechatState: hasWechat(record.channel) ? paymentStates[record.wechatState] : null,
    ...(record.feeBasis === 'xianyu-estimate' ? { feeBasis: '按闲鱼基础费率预估' } : {}),
    ...(record.payoutBasis === 'calculated' && record.payoutAmount != null ? { payoutBasis: '按成交资料计算' } : {}),
    photos: record.photos.map(({ name, digest }) => ({ name, digest })), history: record.history,
  };
}

function displayChange(change) {
  const { field, before, after } = change;
  if (field === 'phone') {
    const mask = (value) => value ? `尾号 ${value.replace(/\D/g, '').slice(-4) || '未提取'}` : null;
    return { field, before: mask(before), after: before && after && mask(before) === mask(after) ? `${mask(after)}（已更新）` : mask(after) };
  }
  if (field === 'address' || field === 'recipient') {
    return { field, before: before ? '已填写' : null, after: after ? before ? '已更新' : '已填写' : null };
  }
  if (field === 'photos' || field === 'history') {
    const unit = field === 'photos' ? '张' : '笔';
    const previous = before?.length ?? 0;
    const current = after?.length ?? 0;
    return { field, before: `${previous} ${unit}`, after: `${current} ${unit}${previous === current ? '（内容已更新）' : ''}` };
  }
  return change;
}

function deriveRecordOperations(before, after, group = {}) {
  let delta = changes(operationProjection(before), operationProjection(after));
  if (!before) delta = delta.filter(({ after: value }) => value !== false && (!Array.isArray(value) || value.length));
  if (!delta.length) return [];
  delta = delta.map(displayChange);
  const common = { occurredAt: new Date().toISOString(), entityId: after.id, entityName: after.name, ...group };
  if (before?.sold && !after.sold && after.history.length > before.history.length) {
    return [operationEvent({ ...common, type: 'cancel', title: '取消成交', changes: delta, businessDate: after.history.at(-1).date })];
  }

  const steps = [];
  function step(type, title, changedFields, businessDate = '') {
    const details = delta.filter((change) => changedFields.includes(change.field));
    if (!details.length) return;
    delta = delta.filter((change) => !changedFields.includes(change.field));
    steps.push({ type, title, changes: details, businessDate });
  }
  if (before?.sold || after.sold) step('sale', !before?.sold && after.sold ? '登记成交' : '更新成交', ['sold', 'price', 'dealDate'], after.dealDate);
  if (before?.wechatState === 'received' || after.wechatState === 'received' || before && before.wechatState !== after.wechatState) {
    step('wechat', after.wechatState === 'received' ? '登记微信收款' : '更新微信收款状态', ['wechatState', 'wechatAmount', 'wechatDate'], after.wechatDate);
  }
  if (before?.shippedDate || after.shippedDate) step('ship', !before?.shippedDate ? '登记发货' : '更新发货', ['shippedDate', 'carrier', 'tracking'], after.shippedDate);
  step('confirm', !before?.confirmedDate ? '确认买家收货' : '更新收货确认', ['confirmedDate'], after.confirmedDate);
  step('payout', before?.payoutDate ? '更新实际到账' : '登记实际到账', ['payoutAmount', 'payoutDate', 'payoutBasis'], after.payoutDate);
  step('archive', after.archived ? '归档商品' : '恢复归档', ['archived']);
  step('afterSale', after.afterSale ? '标记售后待处理' : '结束售后待处理', ['afterSale']);
  if (delta.length) steps.unshift({ type: before ? 'edit' : 'create', title: before ? '修改商品' : '新增商品', changes: delta });
  return steps.map((entry, index) => operationEvent({ ...common, ...entry, sequence: (group.sequence ?? 0) + index }));
}

const storageEvents = new EventTarget();
let database;
let openingDatabase;
let storageStatus = 'opening';

export function observeStorage(listener) {
  const handler = (event) => listener(event.detail);
  storageEvents.addEventListener('status', handler);
  listener(storageStatus);
  return () => storageEvents.removeEventListener('status', handler);
}

function announceStorage(status) {
  if (storageStatus === status) return;
  storageStatus = status;
  storageEvents.dispatchEvent(new CustomEvent('status', { detail: status }));
}

function installStorage(request, oldVersion) {
  const db = request.result;
  if (oldVersion < 1) db.createObjectStore('records', { keyPath: 'id' });
  const events = oldVersion < 2 ? db.createObjectStore('events', { keyPath: 'id' }) : request.transaction.objectStore('events');
  if (oldVersion < 2) {
    events.createIndex('chronology', ['occurredAt', 'sequence', 'id']);
    events.createIndex('parent', 'parentId');
  }
  if (oldVersion < 3) {
    events.createIndex('entity', 'entityId');
    const transfers = db.createObjectStore('transfers', { keyPath: 'id' });
    transfers.createIndex('fingerprint', 'fingerprint');
    transfers.createIndex('journal', 'journalId');
    db.createObjectStore('versions', { keyPath: 'id' });
    db.createObjectStore('meta', { keyPath: 'id' }).put({ id: 'business', revision: Date.now() });
  }
  const state = db.createObjectStore('state', { keyPath: 'id' });
  state.add(emptyOverview(oldVersion === 0));
  for (const lane of ['records', 'versions', 'transfers']) state.add({ id: lane, last: '', complete: oldVersion === 0, scanned: 0 });
  state.add({ id: 'legacy-events', last: '', complete: oldVersion !== 2, scanned: 0 });
  state.add(initialFinanceProgress(true));
  db.createObjectStore('cards', { keyPath: 'id' }).createIndex('order', ['rank', 'sortTime', 'id']);
  for (const name of ['versionIndex', 'transferIndex']) db.createObjectStore(name, { keyPath: 'id' }).createIndex('chronology', ['occurredAt', 'id']);
  db.createObjectStore('assets', { keyPath: 'id' });
}

function openDatabase() {
  if (database) return Promise.resolve(database);
  if (openingDatabase) return openingDatabase;
  announceStorage('opening');
  openingDatabase = new Promise((resolve, reject) => {
    const request = indexedDB.open('buyer-tracker', 4);
    request.onupgradeneeded = ({ oldVersion }) => installStorage(request, oldVersion);
    request.onblocked = () => announceStorage('blocked');
    request.onerror = () => {
      announceStorage(request.error?.name === 'VersionError' ? 'newer' : 'error');
      reject(request.error || new Error('无法打开本机数据。'));
    };
    request.onsuccess = () => {
      const opened = request.result;
      database = opened;
      const disconnect = (status) => {
        opened.close();
        if (database === opened) database = undefined;
        announceStorage(status);
      };
      opened.onversionchange = () => disconnect('newer');
      opened.onclose = () => disconnect('error');
      resolve(opened);
      announceStorage('ready');
    };
  }).finally(() => { openingDatabase = undefined; });
  return openingDatabase;
}

function transactionTimeout() {
  return Object.assign(new Error(storageStatus === 'blocked' ? '正在等待其他买手页面释放数据库。' : '本机存储响应较慢，可以重试。'), { code: 'STORAGE_WAIT' });
}

async function useStores(names, mode, operation, { timeout = 9000, signal } = {}) {
  let timer;
  let transaction;
  let stop;
  let signalCleanup;
  try {
    const cancelled = new Promise((_, reject) => {
      const interrupt = (error) => {
        if (!transaction) { reject(error); return; }
        stop = error;
        try { transaction.abort(); } catch { /* A completed commit still delivers oncomplete. */ }
      };
      timer = setTimeout(() => interrupt(transactionTimeout()), timeout);
      if (signal) {
        const abort = () => interrupt(new DOMException('读取已取消。', 'AbortError'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        signalCleanup = () => signal.removeEventListener('abort', abort);
      }
    });
    const db = await Promise.race([openDatabase(), cancelled]);
    return await new Promise((resolve, reject) => {
      transaction = db.transaction(names, mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(stop || transaction.error || new Error('本机数据事务失败。'));
      const fail = (error) => { stop = error; transaction.abort(); };
      const guard = (callback) => (...args) => { try { callback(...args); } catch (error) { fail(error); } };
      guard(operation)(transaction, (value) => { result = value; }, fail, guard);
    });
  } finally {
    clearTimeout(timer);
    signalCleanup?.();
  }
}

/* Legacy transfers are populated in short background transactions, outside the schema upgrade. */
function legacyTransfer(event) {
  return {
    id: event.id, journalId: event.id, occurredAt: event.occurredAt, filename: event.entityName,
    bytes: null, kind: event.type, status: event.type === 'export' ? 'downloaded' : 'completed', summaryOnly: true,
    counts: Object.fromEntries(event.changes.filter(({ field, after }) => receiptCounts.includes(field) && Number.isSafeInteger(after))
      .map(({ field, after }) => [field, after])),
  };
}

function emptyOverview(complete) {
  return {
    id: 'current', complete, revision: 0, total: 0, netProfit: 0, settled: 0, ship: 0, confirm: 0, payout: 0,
    estimatesReady: true, estimatedProfit: 0, estimatedCount: 0,
    counts: Object.fromEntries(statusOrder.map((status) => [status, 0])),
  };
}

const cardFinanceVersion = 3;
export const cardFinanceLane = `card-finance-v${cardFinanceVersion}`;

function projectCard(raw, accounting) {
  const record = normalizeRecord(raw);
  const { id, name, buyer, store, channel, mailMode, wechatState, cost, updatedAt } = record;
  const price = dealPrice(record);
  const receiptOnly = record.price == null && isWechatPaid(record);
  const stage = accounting?.stage ?? statusOf(record);
  const status = record.archived ? 'archived' : stage;
  const actual = accounting ? accounting.posted : statusOf({ ...record, afterSale: false }) === 'settled';
  const searchable = searchKey([name, buyer, store, record.tracking, ...record.history.map(entry => entry.buyer)].join(' '));
  const profit = !record.sold ? null : accounting ? (actual ? accounting.profit : accounting.estimatedProfit)
    : actual ? actualProfit(record) : estimatedProfit(record);
  return { id, name, buyer, store, channel, mailMode, wechatState, tracking: record.tracking, units: record.collectionUnits ?? 1, returnedUnits: record.returnedUnits ?? 0, afterSale: record.afterSale, cost, price, receiptOnly, status, stage, actual, profit, searchable,
    reviewReason: [accounting?.needsOverlap && '疑似重复收付', accounting?.needsReceipt && '实收待核对',
      accounting?.prepaidReview && '微信已收足，请核对整单到账',
      record.cost > 0 && !record.purchaseDate && !record.collectionId && '购入日期待补'].filter(Boolean).join(' · '),
    receiptProgress: accounting?.receiptProgress,
    breakdown: profitBreakdown(record, actual, accounting?.restoredCost), financeVersion: cardFinanceVersion, rank: statusOrder.indexOf(status), sortTime: -updatedAt };
}

export function isEstimatedOrder(card) {
  return !card.actual && card.profit != null && !['archived', 'cancelled'].includes(card.status);
}

// Use the same card profits as the ledger, in cents. The breakdown explains
// those numbers; a recorded net payout is not another sale or a second fee.
export function summarizeOrderProfits(rows) {
  const groups = { all: rows, settled: [], estimated: [], excluded: [], posted: [] };
  const charges = new Map();
  const add = (label, amount) => {
    if (amount) charges.set(label, (charges.get(label) ?? 0) + amount);
  };
  let cost = 0, sales = 0, missingPrices = 0, settled = 0, estimated = 0;
  for (const row of rows) {
    if (row.period?.parts.length) groups.posted.push(row);
    if (row.cost == null || row.profit == null || (!row.actual && !isEstimatedOrder(row))) {
      groups.excluded.push(row);
      continue;
    }
    if (row.actual) {
      groups.settled.push(row);
      settled += row.profit;
    } else {
      groups.estimated.push(row);
      estimated += row.profit;
    }
    cost += row.cost;
    if (row.price == null) {
      // Some old sales have a payout but no gross price. Don't infer a price.
      missingPrices++;
      add('未填成交价订单扣费后收入', row.profit + row.cost);
      continue;
    }
    sales += row.price;
    let difference = row.profit - (row.price - row.cost);
    for (const { label, amount, signed } of row.breakdown ?? []) {
      if (!signed) continue;
      add(label, amount);
      difference -= amount;
    }
    // An actual transfer can differ from price + postage - quoted fees.
    add('到账差额', difference);
  }
  const count = rows.length - groups.excluded.length;
  return {
    groups, count, missingPrices, estimated, settled, charges,
    total: count ? settled + estimated : null,
    cost: count ? cost : null, sales: count > missingPrices ? sales : null,
  };
}

function adjustEstimatedOverview(overview, card, sign) {
  if (!isEstimatedOrder(card)) return;
  overview.estimatedProfit += sign * card.profit;
  overview.estimatedCount += sign;
}

function adjustOverview(overview, card, sign) {
  overview.total += sign;
  overview.counts[card.status] += sign;
  if (card.actual ?? card.stage === 'settled') {
    overview.settled += sign;
    overview.netProfit += sign * (card.profit ?? 0);
  } else if (['ship', 'confirm', 'payout'].includes(card.status)) overview[card.status] += sign;
  // Updates behind the scan cursor already contribute to the partial totals.
  if (overview.estimatesReady || (overview.estimateThrough != null && indexedDB.cmp(card.id, overview.estimateThrough) <= 0)) {
    adjustEstimatedOverview(overview, card, sign);
  }
}

function writeOverview(transaction, updates, revision, complete) {
  const cards = transaction.objectStore('cards');
  const state = transaction.objectStore('state');
  const previous = updates.map(([id]) => cards.get(id));
  const current = state.get('current');
  current.onsuccess = () => {
    const overview = current.result;
    for (const [index, [id, record]] of updates.entries()) {
      if (previous[index].result) adjustOverview(overview, previous[index].result, -1);
      if (record) {
        const card = projectCard(record);
        adjustOverview(overview, card, 1);
        cards.put(card);
      } else cards.delete(id);
    }
    overview.revision = revision ?? overview.revision;
    overview.complete = complete ?? overview.complete;
    state.put(overview);
  };
}

function searchKey(value) {
  return value.normalize('NFKC').toLocaleLowerCase('zh-CN');
}

function matchesCard(card, filter, channel, words, legacy = false) {
  if (filter === 'all' ? ['archived', 'cancelled'].includes(card.status) : card.status !== filter) return false;
  if (channel && card.channel !== channel && card.channel !== 'both') return false;
  if (!words.length) return true;
  const id = searchKey(card.id);
  // The standalone reader can still receive cached cards from older versions.
  const text = legacy ? searchKey(card.searchable) : card.searchable;
  return words.every(term => {
    if (term.suffixes) return term.suffixes.some(suffix => id.endsWith(suffix));
    if (term.tracking && globalThis.MiniProgramData.trackingKey(card.tracking).includes(term.tracking)) return true;
    const word = typeof term === 'string' ? term : term.literal;
    if (!word) return false;
    // An explicit order suffix must never match a product name or buyer nickname.
    if (word.startsWith('#')) return word.length > 1 && id.endsWith(word.slice(1));
    return text.includes(word) || word === id || (word.length >= 4 && id.endsWith(word));
  });
}

function queryWords(query) {
  // Workspace search shares shipment parsing with the two journals.
  if (globalThis.MiniProgramData?.orderSearchTerms) return globalThis.MiniProgramData.orderSearchTerms(query);
  return searchKey(query).trim().replace(/#\s+/g, '#').split(/\s+/).filter(Boolean);
}

export function countOrderUnits(rows) {
  let units = 0, returnedUnits = 0;
  for (const row of rows) {
    units += row.units ?? 1;
    returnedUnits += row.returnedUnits ?? 0;
  }
  return { units, returnedUnits };
}

export function indexOrderCards(records, revision, accounting, collections = []) {
  let batchSizes;
  const overview = { ...emptyOverview(true), revision };
  const periods = {};
  const bookings = new Map();
  overview.afterSaleSettled = 0;
  const cards = records.map(record => {
    const facts = accounting(record);
    const card = projectCard(record, facts);
    // Older linked orders used the entire batch, as in batchStock. Keep the original accounting inputs.
    if (record.collectionId && record.collectionUnits == null) {
      batchSizes ??= new Map(collections.map(item => [String(item.id), Number(item.quantity) || 1]));
      card.units = batchSizes.get(record.collectionId) ?? 1;
    }
    if (facts.posted && facts.settledDate) {
      if (record.afterSale) overview.afterSaleSettled++;
      const adjustmentRows = record.adjustments ?? [];
      const adjustments = adjustmentRows.reduce((sum, row) => sum + row.cents, 0);
      const entries = [
        { date: facts.settledDate, cents: facts.profit - (facts.restoredCost || 0) - adjustments, kind: '结算收益' },
        ...(facts.restorations || []).map(({ date, actualDate, cents, units }) =>
          ({ date, actualDate, cents, returnedUnits: units, kind: '收回库存成本' })),
        ...adjustmentRows.map(({ date, cents }) => ({
          date, cents, kind: cents < 0 ? '售后退款' : '售后补收',
          ...(date < facts.settledDate ? { actualDate: date, date: facts.settledDate } : {}),
        })),
      ];
      bookings.set(record.id, entries);
      const counted = new Set();
      for (const { date, cents: amount } of entries) {
        for (const period of [date.slice(0, 4), date.slice(0, 7)]) {
          const total = periods[period] ??= { netProfit: 0, orders: 0 };
          total.netProfit += amount;
          if (!counted.has(period)) total.orders++;
          counted.add(period);
        }
      }
    }
    adjustOverview(overview, card, 1);
    return card;
  }).sort((left, right) => left.rank - right.rank || left.sortTime - right.sortTime || left.id.localeCompare(right.id));
  overview.periods = periods;
  return { overview, cards, bookings, byId: new Map(cards.map(card => [card.id, card])) };
}

export function searchOrderCards(cards, { filter = 'all', channel = '', query = '' } = {}) {
  const words = queryWords(query);
  return cards.filter(card => matchesCard(card, filter, channel, words));
}

export function getDashboard({ filter = 'all', channel = '', query = '', limit = 30, signal, includeMatchingIds = false } = {}) {
  return useStores(['state', 'cards'], 'readonly', (transaction, result) => {
    const snapshot = transaction.objectStore('state').get('current');
    const words = queryWords(query);
    snapshot.onsuccess = () => {
      const overview = snapshot.result;
      const count = filter === 'all' ? overview.total - overview.counts.cancelled - overview.counts.archived : overview.counts[filter];
      const knownCount = !channel && !words.length && !includeMatchingIds ? count : null;
      const matchingIds = includeMatchingIds ? new Set() : undefined;
      const items = [];
      let matched = 0;
      const request = transaction.objectStore('cards').index('order').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || (knownCount != null && items.length >= Math.min(knownCount, limit))) {
          const total = knownCount ?? matched;
          result({ overview, items, total, more: total > items.length, matchingIds });
          return;
        }
        if (matchesCard(cursor.value, filter, channel, words, true)) {
          matched += 1;
          matchingIds?.add(cursor.value.id);
          if (items.length < limit) items.push(cursor.value);
        }
        cursor.continue();
      };
    };
  }, { signal, timeout: 4500 });
}

export function getMatchingOrderIds({ filter = 'all', channel = '', query = '', signal } = {}) {
  const words = queryWords(query);
  return useStores('cards', 'readonly', (transaction, result) => {
    const ids = [];
    const request = transaction.objectStore('cards').index('order').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { result(ids); return; }
      if (matchesCard(cursor.value, filter, channel, words, true)) ids.push(cursor.value.id);
      cursor.continue();
    };
  }, { signal, timeout: 4500 });
}

export function getSelectedOrderCards(ids, signal) {
  if (!ids.length) return Promise.resolve([]);
  return useStores('cards', 'readonly', (transaction, result) => {
    const cards = transaction.objectStore('cards');
    const requests = ids.map((id) => cards.get(id));
    requests.at(-1).onsuccess = () => result(requests.map((request) => request.result).filter(Boolean));
  }, { signal, timeout: 4500 });
}

const storedAssets = new WeakMap();

function packRecord(transaction, record) {
  const assets = transaction.objectStore('assets');
  if (!storedAssets.has(transaction)) storedAssets.set(transaction, new Set());
  const seen = storedAssets.get(transaction);
  const photos = record.photos.map((photo) => {
    if (photo.assetId) return { name: photo.name, digest: photo.digest, assetId: photo.assetId };
    if (!photo.digest || !photo.blob) throw new Error('小票尚未整理，无法写入。');
    const assetId = `${photo.digest}:${photo.blob.type}`;
    if (!seen.has(assetId)) {
      seen.add(assetId);
      const exists = assets.getKey(assetId);
      exists.onsuccess = () => { if (!exists.result) assets.add({ id: assetId, blob: photo.blob }); };
    }
    return { name: photo.name, digest: photo.digest, assetId };
  });
  return { ...record, photos };
}

function hydrateRecords(transaction, records, done, fail) {
  const blobs = new Map();
  const ids = new Set(records.flatMap((record) => record.photos).filter((photo) => photo.assetId && !photo.blob).map((photo) => photo.assetId));
  if (!ids.size) { done(records); return; }
  const assets = transaction.objectStore('assets');
  for (const id of ids) {
    const request = assets.get(id);
    request.onsuccess = () => {
      if (!request.result?.blob) { fail(new Error('有小票原图无法读取，请从完整备份恢复。')); return; }
      blobs.set(id, request.result.blob);
      if (blobs.size === ids.size) done(records.map((record) => ({ ...record,
        photos: record.photos.map((photo) => photo.blob ? photo : { ...photo, blob: blobs.get(photo.assetId) }),
      })));
    };
  }
}
export function getRecords() {
  return useStores(['records', 'assets'], 'readonly', (transaction, result, fail) => {
    const request = transaction.objectStore('records').getAll();
    request.onsuccess = () => hydrateRecords(transaction, request.result.map(normalizeRecord), result, fail);
  }, { timeout: 30000 });
}

export function getRecord(id) {
  return useStores(['records', 'assets'], 'readonly', (transaction, result, fail) => {
    const request = transaction.objectStore('records').get(id);
    request.onsuccess = () => {
      if (!request.result) { result(null); return; }
      hydrateRecords(transaction, [normalizeRecord(request.result)], ([record]) => result(record), fail);
    };
  });
}

export function getRecordDetail(id) {
  return useStores('records', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('records').get(id);
    request.onsuccess = () => result(request.result ? normalizeRecord(request.result) : null);
  });
}

function readAsset(id) {
  return useStores('assets', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('assets').get(id);
    request.onsuccess = () => result(request.result?.blob ?? null);
  });
}

export async function readReceiptOriginal(photo) {
  const blob = photo.blob ?? await readAsset(photo.assetId);
  if (!blob) throw new Error('这张小票的原图无法读取。');
  return blob;
}

export async function makeThumbnail(blob) {
  const image = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 192 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', .78));
  } finally { image.close(); }
}

const thumbnailJobs = new Map();

export function readReceiptThumbnail(photo) {
  const key = photo.assetId ? `thumb:${photo.assetId}` : photo.blob;
  if (thumbnailJobs.has(key)) return thumbnailJobs.get(key);
  const job = (async () => {
    const cached = photo.assetId ? await readAsset(key) : null;
    if (cached) return cached;
    const blob = await makeThumbnail(await readReceiptOriginal(photo));
    if (blob && photo.assetId) {
      await useStores('assets', 'readwrite', (transaction) => transaction.objectStore('assets').put({ id: key, blob })).catch(() => {});
    }
    return blob;
  })().finally(() => thumbnailJobs.delete(key));
  thumbnailJobs.set(key, job);
  return job;
}

export async function saveRecord(record) {
  const original = await getRecordDetail(record.id);
  const [before, after] = await Promise.all([original && prepareRecord(original), prepareRecord(record)]);
  return useStores(['records', 'events', 'meta', 'assets', 'state', 'cards'], 'readwrite', (transaction, result, fail) => {
    const meta = transaction.objectStore('meta');
    const business = meta.get('business');
    const store = transaction.objectStore('records');
    const request = store.get(record.id);
    request.onsuccess = () => {
      if ((request.result?.revision ?? 0) !== record.revision) {
        fail(new Error('这件商品已在其他页面更新。请关闭详情并重新打开。'));
        return;
      }
      const operations = deriveRecordOperations(before, after);
      if (request.result && !operations.length) {
        result(before);
        return;
      }
      const revision = business.result.revision + 1;
      const saved = { ...after, revision: Math.max(record.revision + 1, revision), updatedAt: Date.now() };
      store.put(packRecord(transaction, saved));
      meta.put({ id: 'business', revision });
      writeOverview(transaction, [[saved.id, saved]], revision);
      const events = transaction.objectStore('events');
      for (const operation of operations) events.add(operation);
      result(saved);
    };
  });
}

const archiveStores = ['records', 'events', 'transfers', 'meta'];
const versionStores = [...archiveStores, 'versions', 'assets', 'state', 'cards', 'transferIndex', 'versionIndex'];
const receiptCounts = ['added', 'updated', 'skipped', 'retained', 'pending', 'removed', 'logs', 'transfers'];
const transferKinds = ['import', 'export', 'restore'];
const transferStatuses = ['completed', 'pending', 'failed', 'cancelled', 'downloaded', 'rolledBack'];

function transferStamp(info) {
  return { id: crypto.randomUUID(), occurredAt: new Date().toISOString(), counts: {}, filename: '', bytes: null, ...info };
}

function transferSummary(transfer) {
  const { id, occurredAt, kind, status, filename, bytes, counts, journalId } = transfer;
  const note = cleanText(transfer.note, 250);
  return { id, occurredAt, kind, status, filename, bytes, counts, journalId: journalId ?? '', note };
}

function putTransfer(transaction, transfer) {
  transaction.objectStore('transfers').put({ ...transfer, storageRevision: (transfer.storageRevision ?? 0) + 1 });
  transaction.objectStore('transferIndex').put({ ...transferSummary(transfer), summaryOnly: transfer.summaryOnly, snapshotId: transfer.snapshotId });
}

function scanArchive(transaction, callback) {
  const records = transaction.objectStore('records').getAll();
  const events = transaction.objectStore('events').getAll();
  const transfers = transaction.objectStore('transfers').getAll();
  const business = transaction.objectStore('meta').get('business');
  business.onsuccess = () => callback({
    records: records.result.map(normalizeRecord), operationLogs: events.result, transfers: transfers.result,
    revision: business.result.revision,
  });
}

function matchingBatch(transfers, fingerprint) {
  return transfers.find((entry) => entry.kind === 'import' && entry.status === 'pending' && !entry.summaryOnly && entry.fingerprint === fingerprint);
}

function itemCounts(rows) {
  const counts = { added: 0, updated: 0, skipped: 0, retained: 0, pending: 0 };
  for (const row of rows) counts[row.status] += 1;
  return counts;
}

function captureVersion(transaction, archive, kind, relatedId, occurredAt) {
  const version = {
    id: crypto.randomUUID(), kind, relatedId, occurredAt, records: archive.records,
    recordCount: archive.records.length, photoCount: archive.records.reduce((total, record) => total + record.photos.length, 0),
    eventIds: archive.operationLogs.map(({ id }) => id), transferHistory: archive.transfers.map(transferSummary),
  };
  transaction.objectStore('versions').add(version);
  transaction.objectStore('versionIndex').put(archiveVersionInfo(version));
  return version.id;
}

function archiveVersionInfo(version) {
  const { id, kind, occurredAt, recordCount, photoCount, relatedId } = version;
  return { id, kind, occurredAt, recordCount, photoCount, relatedId };
}

function compareCandidate(before, after) {
  return changes(operationProjection(before), operationProjection(after));
}

function compareForReview(delta) {
  return delta.map((change) => change.field === 'photos' || change.field === 'history' ? displayChange(change) : change);
}

export async function prepareImport(bytes, filename) {
  const archive = readBackup(new TextDecoder().decode(bytes));
  const fingerprint = await contentDigest(bytes);
  const baseline = await useStores(['records', 'transfers', 'meta', 'assets'], 'readonly', (transaction, result, fail) => {
    const pending = transaction.objectStore('transfers').index('fingerprint').getAll(fingerprint);
    const store = transaction.objectStore('records');
    const records = archive.records.map(({ id }) => store.get(id));
    const business = transaction.objectStore('meta').get('business');
    business.onsuccess = () => {
      const existing = matchingBatch(pending.result, fingerprint);
      if (existing) { result({ existing }); return; }
      hydrateRecords(transaction, records.map((request) => request.result).filter(Boolean).map(normalizeRecord),
        (rows) => result({ records: rows, revision: business.result.revision }), fail);
    };
  }, { timeout: 30000 });
  if (baseline.existing) return { existingId: baseline.existing.id };
  const existing = new Map(baseline.records.map((record) => [record.id, record]));
  const rows = [];
  for (const incoming of archive.records) {
    const candidate = await prepareRecord(incoming);
    const raw = existing.get(candidate.id);
    const before = raw ? await prepareRecord(normalizeRecord(raw)) : null;
    const delta = before ? compareCandidate(before, candidate) : [];
    const status = !before ? 'added' : delta.length ? 'pending' : 'skipped';
    rows.push({ id: candidate.id, name: candidate.name, status, candidate, comparison: compareForReview(delta) });
  }
  return {
    id: crypto.randomUUID(), filename: cleanText(filename, 180), bytes: bytes.byteLength, fingerprint, revision: baseline.revision,
    version: archive.version, rows, counts: itemCounts(rows), photoCount: archive.records.reduce((count, record) => count + record.photos.length, 0),
    operationLogs: archive.operationLogs, transferHistory: archive.transferHistory,
  };
}

function stale(message) {
  return Object.assign(new Error(message), { code: 'STALE_DATA' });
}

function persistRecord(transaction, record, previous, revision) {
  const saved = { ...record, revision: Math.max((previous?.revision ?? 0) + 1, revision), updatedAt: Date.now() };
  transaction.objectStore('records').put(packRecord(transaction, saved));
  return saved;
}

function appendOperations(transaction, entries) {
  const store = transaction.objectStore('events');
  for (const entry of entries) store.add(entry);
}

export function commitImport(plan) {
  return useStores(versionStores, 'readwrite', (transaction, result, fail) => scanArchive(transaction, (archive) => {
    const existing = matchingBatch(archive.transfers, plan.fingerprint);
    if (existing) { result({ id: existing.id }); return; }
    if (plan.revision !== archive.revision) { fail(stale('本机数据已更新，已重新检查导入预览。')); return; }

    const savedEvents = new Map(archive.operationLogs.map((event) => [event.id, event]));
    const incomingLogs = [];
    for (const event of plan.operationLogs) {
      const saved = savedEvents.get(event.id);
      if (saved && !equal(saved, event)) { fail(new Error('备份中的日志编号与本机日志冲突。')); return; }
      if (!saved) incomingLogs.push(event);
    }
    const savedTransfers = new Set(archive.transfers.map(({ id }) => id));
    const incomingTransfers = plan.transferHistory.filter(({ id }) => !savedTransfers.has(id));
    const at = new Date().toISOString();
    const batch = operationEvent({ occurredAt: at, module: 'data', type: 'import', title: '导入备份', entityName: plan.filename, source: 'import' });
    const counts = { ...plan.counts, logs: incomingLogs.length, transfers: incomingTransfers.length };
    // A pending replacement may be accepted later. Preserve the pre-import state before either path can change it.
    const snapshotId = counts.added || counts.pending || counts.logs || counts.transfers
      ? captureVersion(transaction, archive, 'import', plan.id, at) : '';
    const entries = [];
    const updates = [];
    for (const row of plan.rows) {
      if (row.status !== 'added') continue;
      updates.push([row.id, persistRecord(transaction, row.candidate, null, archive.revision + 1)]);
      entries.push(...deriveRecordOperations(null, row.candidate, { parentId: batch.id, occurredAt: at, source: 'import', sequence: entries.length + 1 }));
    }
    if (counts.added) {
      transaction.objectStore('meta').put({ id: 'business', revision: archive.revision + 1 });
      writeOverview(transaction, updates, archive.revision + 1);
    }
    batch.changes = changes(null, counts);
    appendOperations(transaction, [...incomingLogs, batch, ...entries]);
    for (const entry of incomingTransfers) putTransfer(transaction, { ...entry, summaryOnly: true });
    const rows = plan.rows.map(({ id, name, status, candidate, comparison }) => ({
      id, name, status, ...(status === 'pending' ? { candidate: packRecord(transaction, candidate), comparison } : {}),
    }));
    putTransfer(transaction, transferStamp({
      id: plan.id, occurredAt: at, kind: 'import', status: counts.pending ? 'pending' : 'completed',
      filename: plan.filename, bytes: plan.bytes, fingerprint: plan.fingerprint, version: plan.version,
      rows, counts, snapshotId, journalId: batch.id,
    }));
    result({ id: plan.id });
  }), { timeout: 30000 });
}

export function getTransfer(id) {
  return useStores('transfers', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('transfers').get(id);
    request.onsuccess = () => {
      const transfer = request.result;
      if (!transfer) { result(null); return; }
      const rows = transfer.rows?.map(({ candidate, ...row }) => row);
      result({ ...transfer, rows });
    };
  });
}

export function findOperationTransfer(id) {
  return useStores('transfers', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('transfers').index('journal').getKey(id);
    request.onsuccess = () => result(request.result);
  });
}

function listIndex(name, limit) {
  return useStores(name, 'readonly', (transaction, result) => {
    const rows = [];
    const request = transaction.objectStore(name).index('chronology').openCursor(null, 'prev');
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || rows.length >= limit) { result(rows); return; }
      rows.push(cursor.value);
      cursor.continue();
    };
  });
}

export const listTransfers = (limit = Infinity) => listIndex('transferIndex', limit);

export async function getImportConflict(id, recordId) {
  const state = await useStores(['transfers', 'records', 'assets'], 'readonly', (transaction, result, fail) => {
    const receipt = transaction.objectStore('transfers').get(id);
    const current = transaction.objectStore('records').get(recordId);
    current.onsuccess = () => {
      const row = receipt.result?.rows?.find((item) => item.id === recordId);
      if (receipt.result?.status !== 'pending' || row?.status !== 'pending') { result(null); return; }
      const records = current.result ? [row.candidate, normalizeRecord(current.result)] : [row.candidate];
      hydrateRecords(transaction, records, ([candidate, before]) => result({ candidate, before }), fail);
    };
  });
  if (!state) return null;
  const [candidate, before] = await Promise.all([prepareRecord(state.candidate), state.before ? prepareRecord(state.before) : null]);
  return {
    recordId, id, before, candidate, revision: before?.revision ?? null,
    comparison: compareForReview(compareCandidate(before, candidate)),
  };
}

export function resolveImportConflict(review, decision) {
  return useStores(['records', 'events', 'transfers', 'meta', 'assets', 'state', 'cards', 'transferIndex'], 'readwrite', (transaction, result, fail) => {
    const transfers = transaction.objectStore('transfers');
    const receipt = transfers.get(review.id);
    const current = transaction.objectStore('records').get(review.recordId);
    const meta = transaction.objectStore('meta');
    const business = meta.get('business');
    business.onsuccess = () => {
      const transfer = receipt.result;
      const row = transfer?.rows?.find((item) => item.id === review.recordId);
      if (transfer?.status !== 'pending' || row?.status !== 'pending' || (current.result?.revision ?? null) !== review.revision) {
        fail(stale('本机商品或处理结果已更新，请核对最新对照。'));
        return;
      }
      const delta = compareCandidate(review.before, review.candidate);
      row.status = decision === 'keep' ? 'retained' : delta.length ? 'updated' : 'skipped';
      if (row.status === 'updated') {
        const revision = business.result.revision + 1;
        const saved = persistRecord(transaction, review.candidate, review.before, revision);
        writeOverview(transaction, [[saved.id, saved]], revision);
        meta.put({ id: 'business', revision });
      }
      const item = operationEvent({
        module: 'data', type: 'import', title: decision === 'keep' ? '导入核对 · 保留本机' : '导入核对 · 采用备份',
        entityId: row.id, entityName: row.name, parentId: transfer.journalId, source: 'import',
        sequence: (transfer.resolvedCount ?? 0) * 100 + transfer.rows.length * 100 + 1,
        changes: decision === 'take' && delta.length ? delta.map(displayChange) : changes(null, { [row.status]: 1 }),
      });
      appendOperations(transaction, [item]);
      row.comparison = delta.map(displayChange);
      delete row.candidate;
      transfer.resolvedCount = (transfer.resolvedCount ?? 0) + 1;
      transfer.counts = { ...transfer.counts, ...itemCounts(transfer.rows) };
      transfer.status = transfer.counts.pending ? 'pending' : 'completed';
      putTransfer(transaction, transfer);
      result(transfer.id);
    };
  });
}

export const listVersions = (limit = Infinity) => listIndex('versionIndex', limit);

export function getVersionReview(id) {
  return useStores(['versions', 'records', 'meta'], 'readonly', (transaction, result) => {
    const version = transaction.objectStore('versions').get(id);
    const records = transaction.objectStore('records').getAllKeys();
    const business = transaction.objectStore('meta').get('business');
    business.onsuccess = () => {
      if (!version.result) { result(null); return; }
      const keep = new Set(version.result.records.map((record) => record.id));
      result({
        ...archiveVersionInfo(version.result), revision: business.result.revision, currentCount: records.result.length,
        removeCount: records.result.filter((recordId) => !keep.has(recordId)).length,
      });
    };
  });
}

export function readVersionArchive(id) {
  return useStores(['versions', 'events', 'assets'], 'readonly', (transaction, result, fail) => {
    const version = transaction.objectStore('versions').get(id);
    const events = transaction.objectStore('events').getAll();
    events.onsuccess = () => {
      if (!version.result) { result(null); return; }
      const ids = new Set(version.result.eventIds);
      hydrateRecords(transaction, version.result.records, (records) => result({
        records, operationLogs: events.result.filter((event) => ids.has(event.id)), transferHistory: version.result.transferHistory,
      }), fail);
    };
  }, { timeout: 30000 });
}

export async function restoreVersion(review) {
  const [previous, source] = await Promise.all([getRecords(), readVersionArchive(review.id)]);
  if (!source) throw new Error('找不到这个历史版本。');
  const [oldRecords, restored] = await Promise.all([Promise.all(previous.map(prepareRecord)), Promise.all(source.records.map(prepareRecord))]);
  const before = new Map(oldRecords.map((record) => [record.id, record]));
  return useStores(versionStores, 'readwrite', (transaction, result, fail) => scanArchive(transaction, (archive) => {
    if (review.revision !== archive.revision) { fail(stale('本机数据已更新，请重新核对恢复范围。')); return; }
    const at = new Date().toISOString();
    const transfer = transferStamp({ occurredAt: at, kind: 'restore', status: 'completed', fromVersionId: review.id });
    transfer.snapshotId = captureVersion(transaction, archive, 'restore', transfer.id, at);
    const batch = operationEvent({ occurredAt: at, module: 'data', type: 'restore', title: '恢复历史版本', entityName: '商品、交易与小票' });
    const counts = { added: 0, updated: 0, removed: 0 };
    const entries = [];
    const updates = [];
    const revision = archive.revision + 1;
    const restoredIds = new Set(restored.map((record) => record.id));
    for (const record of restored) {
      const original = before.get(record.id);
      const operations = deriveRecordOperations(original, record, { occurredAt: at, parentId: batch.id, sequence: entries.length + 1 });
      if (!operations.length) continue;
      updates.push([record.id, persistRecord(transaction, record, original, revision)]);
      if (original) counts.updated += 1;
      else counts.added += 1;
      entries.push(...operations);
    }
    for (const record of archive.records) {
      if (restoredIds.has(record.id)) continue;
      transaction.objectStore('records').delete(record.id);
      updates.push([record.id, null]);
      counts.removed += 1;
      entries.push(operationEvent({
        occurredAt: at, parentId: batch.id, type: 'remove', title: '恢复版本 · 移出商品', sequence: entries.length + 1,
        entityId: record.id, entityName: record.name, changes: changes({ name: record.name, cost: record.cost }, null),
      }));
    }
    transaction.objectStore('meta').put({ id: 'business', revision });
    writeOverview(transaction, updates, revision);
    batch.changes = changes(null, counts);
    appendOperations(transaction, [batch, ...entries]);
    const transfersAtVersion = new Set(source.transferHistory.map(({ id }) => id));
    for (const entry of archive.transfers) {
      if (entry.status !== 'pending' || entry.summaryOnly || transfersAtVersion.has(entry.id)) continue;
      const rows = entry.rows.map(({ candidate, ...row }) => row);
      putTransfer(transaction, { ...entry, rows, status: 'rolledBack', note: '已恢复到本批导入之前。' });
    }
    putTransfer(transaction, { ...transfer, counts, journalId: batch.id });
    result(transfer.id);
  }), { timeout: 30000 });
}

export function recordTransferAttempt({ kind, status, filename, bytes, note }) {
  return useStores(['transfers', 'transferIndex'], 'readwrite', (transaction, result) => {
    const transfer = transferStamp({ kind, status, filename: cleanText(filename, 180), bytes, note: cleanText(note, 250) });
    putTransfer(transaction, transfer);
    result(transfer.id);
  });
}

export function getOperation(id) {
  return useStores('events', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('events').get(id);
    request.onsuccess = () => result(request.result);
  });
}

export function operationChildren(id, limit) {
  return useStores('events', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('events').index('parent').getAll(id);
    request.onsuccess = () => {
      const children = request.result.sort((first, second) => first.sequence - second.sequence);
      result({ rows: children.slice(0, limit), more: children.length > limit });
    };
  });
}

function matchesOperation(event, filter) {
  const { query, from, to, type } = filter;
  if (event.parentId && !query && !from && !to && !type || type && event.type !== type) return false;
  const day = operationDay(event);
  if (from && day < from || to && day > to) return false;
  return !query || [event.title, event.entityName, ...event.changes.flatMap(({ field, before, after }) => [operationField(field), before, after])]
    .join(' ').toLocaleLowerCase().includes(query);
}

export function listOperations(filter) {
  return useStores('events', 'readonly', (transaction, result) => {
    const rows = [];
    const cursorRequest = transaction.objectStore('events').index('chronology').openCursor(null, 'prev');
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        result({ rows, more: false });
        return;
      }
      if (matchesOperation(cursor.value, filter)) {
        if (rows.length === filter.limit) {
          result({ rows, more: true });
          return;
        }
        rows.push(cursor.value);
      }
      cursor.continue();
    };
  });
}

export function readArchive() {
  return useStores([...archiveStores, 'assets'], 'readonly', (transaction, result, fail) => scanArchive(transaction, (archive) => {
    hydrateRecords(transaction, archive.records, (records) => result({
      records, operationLogs: archive.operationLogs, transferHistory: archive.transfers.map(transferSummary),
    }), fail);
  }), { timeout: 30000 });
}

export function readOperationLogs() {
  return useStores('events', 'readonly', (transaction, result) => {
    const request = transaction.objectStore('events').index('chronology').getAll();
    request.onsuccess = () => result(request.result);
  });
}

export function logExport(title, filename, bytes, fromVersionId = '') {
  return useStores(['events', 'transfers', 'transferIndex'], 'readwrite', (transaction) => {
    const event = operationEvent({
      module: 'data', type: 'export', title, entityName: filename, changes: changes(null, { filename }),
    });
    appendOperations(transaction, [event]);
    putTransfer(transaction, transferStamp({
      occurredAt: event.occurredAt, kind: 'export', status: 'downloaded', journalId: event.id, filename, bytes, fromVersionId,
    }));
  });
}

const storageLanes = ['records', cardFinanceLane, 'legacy-events', 'transfers', 'versions'];
const yieldStorage = () => new Promise((resolve) => setTimeout(resolve, 0));
let runningMigration;

function backfillEstimatedOverview() {
  return useStores(['cards', 'state'], 'readwrite', (transaction, result, _fail, guard) => {
    const state = transaction.objectStore('state');
    const current = state.get('current');
    current.onsuccess = guard(() => {
      const overview = current.result;
      if (overview.estimatesReady) { result(true); return; }
      overview.estimatedProfit ??= 0;
      overview.estimatedCount ??= 0;
      const after = overview.estimateThrough == null ? null : IDBKeyRange.lowerBound(overview.estimateThrough, true);
      const request = transaction.objectStore('cards').openCursor(after);
      let scanned = 0;
      request.onsuccess = guard(() => {
        const cursor = request.result;
        if (!cursor || scanned === 50) {
          overview.estimatesReady = !cursor;
          if (!cursor) delete overview.estimateThrough;
          state.put(overview);
          result(overview.estimatesReady);
          return;
        }
        adjustEstimatedOverview(overview, cursor.value, 1);
        overview.estimateThrough = cursor.primaryKey;
        scanned += 1;
        cursor.continue();
      });
    });
  });
}

function initialFinanceProgress(complete = false) {
  return { id: cardFinanceLane, last: '', complete, scanned: 0 };
}

function needsFinanceRefresh(card) {
  return !Array.isArray(card.breakdown) || card.financeVersion !== cardFinanceVersion && card.actual && hasXianyu(card.channel);
}

function readStorageBatch(lane) {
  const source = { 'legacy-events': 'events', [cardFinanceLane]: 'cards' }[lane] ?? lane;
  const limit = { records: 20, [cardFinanceLane]: 20, 'legacy-events': 30, transfers: 1, versions: 1 }[lane];
  return useStores(['state', source], 'readonly', (transaction, result) => {
    const state = transaction.objectStore('state').get(lane);
    state.onsuccess = () => {
      const progress = state.result ?? initialFinanceProgress();
      if (progress.complete) { result({ progress, entries: [], complete: true }); return; }
      const entries = [];
      const request = transaction.objectStore(source).openCursor(progress.last ? IDBKeyRange.lowerBound(progress.last, true) : null);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || entries.length === limit) {
          result({ progress, entries, complete: !cursor });
          return;
        }
        entries.push(cursor.value);
        cursor.continue();
      };
    };
  });
}

async function prepareLegacyPhotos(record) {
  const photos = await Promise.all((record.photos ?? []).map(async (photo) => {
    if (photo.assetId || photo.digest) return photo;
    return { ...photo, digest: await contentDigest(await photo.blob.arrayBuffer()) };
  }));
  return { ...record, photos };
}

async function prepareStorageBatch(lane, entries) {
  if (lane === 'records') return Promise.all(entries.map(prepareLegacyPhotos));
  if (lane === 'legacy-events' || lane === cardFinanceLane) return entries;
  const prepared = [];
  for (const entry of entries) {
    if (lane === 'versions') {
      const records = [];
      for (let offset = 0; offset < entry.records.length; offset += 10) {
        records.push(...await Promise.all(entry.records.slice(offset, offset + 10).map(prepareLegacyPhotos)));
        if (offset % 50 === 0) await yieldStorage();
      }
      prepared.push({ ...entry, records });
    } else {
      const rows = [];
      for (const row of entry.rows ?? []) rows.push(row.candidate ? { ...row, candidate: await prepareLegacyPhotos(row.candidate) } : row);
      prepared.push(entry.rows ? { ...entry, rows } : entry);
    }
  }
  return prepared;
}

function commitStorageBatch(lane, batch, entries) {
  const names = {
    records: ['state', 'records', 'cards', 'assets', 'meta'],
    [cardFinanceLane]: ['state', 'records', 'cards'],
    'legacy-events': ['state', 'transfers', 'transferIndex'],
    transfers: ['state', 'transfers', 'transferIndex', 'assets'],
    versions: ['state', 'versions', 'versionIndex', 'assets'],
  }[lane];
  return useStores(names, 'readwrite', (transaction, result, _fail, guard) => {
    const state = transaction.objectStore('state');
    const marker = state.get(lane);
    marker.onsuccess = guard(() => {
      const latest = marker.result ?? initialFinanceProgress();
      if (latest.complete || latest.last !== batch.progress.last) { result(latest); return; }
      const store = transaction.objectStore({ 'legacy-events': 'transfers', [cardFinanceLane]: 'records' }[lane] ?? lane);
      let eligible = entries;
      if (lane === 'legacy-events') eligible = entries.filter((event) => event.module === 'data' && !event.parentId && ['import', 'export'].includes(event.type));
      if (lane === cardFinanceLane) eligible = entries.filter(needsFinanceRefresh);
      const previous = eligible.map((entry) => lane === 'legacy-events' ? store.index('journal').getKey(entry.id) : store.get(entry.id));
      const financeCards = lane === cardFinanceLane ? transaction.objectStore('cards') : null;
      const currentCards = financeCards ? eligible.map(({ id }) => financeCards.get(id)) : [];
      const business = lane === 'records' ? transaction.objectStore('meta').get('business') : state.get(lane);
      business.onsuccess = guard(() => {
        const updates = [];
        // A transfer may have been resolved while its old photos were being prepared. Retry from the committed checkpoint.
        if (lane === 'transfers' && eligible.some((entry, index) => (entry.storageRevision ?? 0) !== (previous[index].result?.storageRevision ?? 0))) {
          result(latest);
          return;
        }
        for (const [index, entry] of eligible.entries()) {
          const saved = previous[index].result;
          if (lane === 'legacy-events') {
            if (!saved) putTransfer(transaction, legacyTransfer(entry));
          } else if (!saved) continue;
          else if (financeCards) {
            const card = currentCards[index].result;
            if (card && needsFinanceRefresh(card)) {
              const breakdown = profitBreakdown(normalizeRecord(saved), card.actual);
              financeCards.put({ ...card, breakdown, financeVersion: cardFinanceVersion });
            }
          } else if (lane === 'records') {
            if (saved.revision !== entry.revision) continue;
            store.put(packRecord(transaction, entry));
            updates.push([entry.id, entry]);
          } else if (lane === 'versions') {
            store.put({ ...entry, records: entry.records.map((record) => packRecord(transaction, record)) });
            transaction.objectStore('versionIndex').put(archiveVersionInfo(entry));
          } else {
            const rows = entry.rows?.map((row) => row.candidate ? { ...row, candidate: packRecord(transaction, row.candidate) } : row);
            putTransfer(transaction, { ...entry, rows });
          }
        }
        if (lane === 'records') writeOverview(transaction, updates, business.result.revision, batch.complete);
        const progress = { ...latest, complete: batch.complete, last: entries.at(-1)?.id ?? latest.last, scanned: latest.scanned + entries.length };
        state.put(progress);
        result(progress);
      });
    });
  }, { timeout: 30000 });
}

export function migrateStorage(onProgress) {
  if (runningMigration) return runningMigration;
  runningMigration = (async () => {
    while (!await backfillEstimatedOverview()) await yieldStorage();
    onProgress?.({ id: 'estimated-profit', complete: true });
    for (const lane of storageLanes) {
      let done = false;
      while (!done) {
        const batch = await readStorageBatch(lane);
        if (batch.progress.complete) break;
        const entries = await prepareStorageBatch(lane, batch.entries);
        const progress = await commitStorageBatch(lane, batch, entries);
        done = progress.complete;
        onProgress?.(progress);
        await yieldStorage();
      }
    }
  })().finally(() => { runningMigration = undefined; });
  return runningMigration;
}

export function photoToData(photo) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: photo.name, dataUrl: reader.result });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(photo.blob);
  });
}

export async function createBackup({ records, operationLogs, transferHistory = [] }) {
  const exported = [];
  for (const record of records) {
    const photos = await Promise.all(record.photos.map(photoToData));
    exported.push({ ...record, photos });
  }
  return JSON.stringify({ format: 'buyer-tracker', version: 2, exportedAt: new Date().toISOString(), records: exported, operationLogs, transferHistory }, null, 2);
}

export function restorePhoto(photo) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo?.dataUrl ?? '');
  if (!match || match[2].length > Math.ceil(imageBytes / 3) * 4) throw new Error('备份里有无效或过大的小票。');
  const content = Uint8Array.fromBase64(match[2]);
  if (content.length === 0 || content.length > imageBytes) throw new Error('备份里有无效或过大的小票。');
  return { name: cleanText(photo.name, 120) || '小票', blob: new Blob([content], { type: match[1] }) };
}

function validateTransferHistory(rows) {
  if (rows == null) return [];
  if (!Array.isArray(rows)) throw new Error('备份里的导入导出记录格式不正确。');
  const seen = new Map();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !uuid.test(row.id) || !transferKinds.includes(row.kind) || !transferStatuses.includes(row.status)
      || typeof row.occurredAt !== 'string' || !Number.isFinite(Date.parse(row.occurredAt))) throw new Error('备份里有无法识别的导入导出记录。');
    const counts = Object.fromEntries(Object.entries(row.counts ?? {}).filter(([key, value]) => receiptCounts.includes(key) && Number.isSafeInteger(value) && value >= 0));
    const parsed = transferSummary({
      id: row.id, kind: row.kind, status: row.status, occurredAt: new Date(row.occurredAt).toISOString(), counts,
      bytes: Number.isSafeInteger(row.bytes) && row.bytes >= 0 ? row.bytes : null, filename: cleanText(row.filename, 180),
      note: row.note, journalId: typeof row.journalId === 'string' && uuid.test(row.journalId) ? row.journalId : '',
    });
    if (seen.has(row.id) && !equal(seen.get(row.id), parsed)) throw new Error('备份中的传输记录编号重复。');
    seen.set(row.id, parsed);
  }
  return [...seen.values()];
}

export function readBackup(text) {
  const backup = JSON.parse(text);
  if (backup?.format !== 'buyer-tracker' || ![1, 2].includes(backup.version) || !Array.isArray(backup.records)) {
    throw new Error('请选择由买手导出的完整备份。');
  }
  const seen = new Set();
  const records = backup.records.map((value) => {
    if (!value || typeof value.id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value.id) || seen.has(value.id)
      || !Array.isArray(value.photos) || value.photos.length > imageLimit) throw new Error('备份里有重复或不完整的商品记录。');
    seen.add(value.id);
    const record = normalizeRecord({ ...value, photos: value.photos.map(restorePhoto) });
    if (!record.name) throw new Error('备份里有缺少商品名的记录。');
    return record;
  });
  return {
    version: backup.version, records, operationLogs: backup.version === 2 ? validateOperations(backup.operationLogs) : [],
    transferHistory: validateTransferHistory(backup.transferHistory),
  };
}
