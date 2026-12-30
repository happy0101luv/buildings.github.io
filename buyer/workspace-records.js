import '../mini%20program/investment-data.js?v=1.3.28';
import '../mini%20program/collection-ledger.js?v=1.4.0';
import '../mini%20program/data-utils.js?v=1.4.37';
import '../mini%20program/workspace-business.js?v=1';
import '../mini%20program/buyer-backup.js?v=1.4.37';
import '../mini%20program/operation-store.js?v=1.4.4';
import { countOrderUnits, indexOrderCards, makeThumbnail, photoToData, restorePhoto, searchOrderCards, statusOf as tradeStatus } from './records.js?v=1.4.37';

const business = globalThis.MiniWorkspaceBusiness;
const data = globalThis.MiniBuyerBackup;
const store = new globalThis.MiniOperation.Store();
export const listReadTimeout = 3000;
const changed = new EventTarget();
const thumbnails = new Map();
let opening;
let firstOrders;
let cached;
let generation = 0;

function invalidate(notify = true) {
  generation++;
  cached = undefined;
  firstOrders = undefined;
  if (notify) changed.dispatchEvent(new Event('change'));
}

business.subscribe(() => invalidate());
addEventListener('pageshow', event => { if (event.persisted) invalidate(); });
export const observeOrders = listener => changed.addEventListener('change', listener);

function ready() {
  const version = generation;
  opening ??= store.open(business.loadLegacy, { adoptSnapshot: false, timeout: listReadTimeout }).then(({ snapshot, revision }) => {
    if (version === generation) firstOrders = { orders: snapshot.buyerOrders ?? [], collections: snapshot.records, revision };
  }).catch(error => {
    store.db?.close();
    opening = undefined;
    throw error;
  });
  return opening;
}

async function readCurrent() {
  await ready();
  return store.getState();
}

export const planReturns = (order, before) => data.planReturns(order, before);
export const receiptDateError = data.receiptDateError;
export function stockTimeline(order) {
  return data.summary(order).restorations.map(({ actualDate, date, units, cents }) =>
    ({ date: actualDate ?? date, postedDate: date, units, cents }));
}

export async function collectionSources(orderId) {
  const { snapshot } = await readCurrent();
  const current = snapshot.buyerOrders?.find(order => order.id === orderId);
  const used = data.collectionOwners((snapshot.buyerOrders ?? []).filter(order => order.id !== orderId));
  const ledger = globalThis.MiniCollectionLedger;
  return snapshot.records.filter(row => row.status === '已入库' && !row.archived)
    .map(row => {
      const owners = used.get(String(row.id));
      const stock = data.orderCapacity(row, owners, current);
      const paid = ledger.paymentRows(row).length > 0 || row.paid === 0;
      if (!paid || stock.available <= 0 || stock.availableCost < 0 || owners?.some(order => !order.collectionId)) return null;
      return { id: String(row.id), name: row.name, series: row.series || '', date: globalThis.MiniInvestment.purchaseDateOf(row),
        quantity: stock.available, cost: stock.availableCost, store: row.preorderShop || '',
        totalUnits: stock.count, soldUnits: stock.sold, returnedUnits: stock.returned, reserved: stock.reserved };
    }).filter(Boolean);
}

export async function readDraftPhotos(id) {
  await ready();
  return (await store.getState(id))?.photos?.map(photo => photo.bytes
    ? { name: photo.name, blob: new Blob([photo.bytes], { type: photo.type }) } : photo);
}

export async function saveDraftPhotos(id, photos) {
  await ready();
  // WebKit may reject Blob/File in IndexedDB. Preserve the compressed bytes and MIME type.
  const serialized = photos && await Promise.all(photos.map(async photo => photo.blob
    ? { name: photo.name, type: photo.blob.type, bytes: await photo.blob.arrayBuffer() } : photo));
  return store.saveBuyerDraftPhotos(id, serialized);
}

export function accounting(order) {
  const facts = data.summary(order);
  const stage = tradeStatus(order);
  return { ...facts, receiptProgress: data.receiptProgress(order, facts), stage: facts.status === '待核对' ? 'review' : facts.posted ? 'settled' : stage === 'settled' ? 'review' : stage };
}

export const statusOf = order => accounting(order).stage;

let suffixes = new Map();
export const orderSuffix = id => suffixes.get(id) ?? id.slice(-6);

async function orderIndex(signal) {
  if (signal?.aborted) throw signal.reason || new DOMException('读取已取消', 'AbortError');
  const version = generation;
  const request = cached ??= ready().then(async () => {
    const initial = firstOrders;
    firstOrders = undefined;
    const latest = initial ? null : await store.getState('current', { timeout: listReadTimeout });
    const index = initial ? indexOrderCards(initial.orders, initial.revision, accounting, initial.collections)
      : indexOrderCards(latest.snapshot.buyerOrders ?? [], latest.revision, accounting, latest.snapshot.records);
    if (version === generation) suffixes = globalThis.MiniProgramData.orderSuffixes(index.cards);
    return index;
  });
  const index = await request.catch(error => {
    if (cached === request) cached = undefined;
    throw error;
  });
  if (signal?.aborted) throw signal.reason || new DOMException('读取已取消', 'AbortError');
  return version === generation ? index : orderIndex(signal);
}

export async function getDashboard({ limit = 30, signal, includeMatchingIds = false, selectionIds, ...filter } = {}) {
  const { overview, cards, byId } = await orderIndex(signal);
  const matches = searchOrderCards(cards, filter);
  const archivedMatches = !matches.length && filter.filter === 'all' && filter.query?.trim() && overview.counts.archived
    ? searchOrderCards(cards, { ...filter, filter: 'archived' }).length : 0;
  return { overview, items: matches.slice(0, limit), total: matches.length, archivedMatches, ...countOrderUnits(matches), more: matches.length > limit,
    missingIds: selectionIds ? [...selectionIds].filter(id => !byId.has(id)) : [],
    matchingIds: includeMatchingIds ? new Set(matches.map(card => card.id)) : undefined };
}

function periodBreakdown(entries, period) {
  // Adjustments may be entered retroactively. The last part determines order recency.
  const parts = entries.filter(item => item.date.startsWith(period)).sort((a, b) => a.date.localeCompare(b.date));
  return { parts, total: parts.reduce((n, item) => n + item.cents, 0) };
}

export async function getPeriodOrders(period) {
  const { bookings, byId } = await orderIndex();
  const rows = [];
  for (const [id, entries] of bookings) {
    const { parts, total } = periodBreakdown(entries, period);
    if (!parts.length) continue;
    const { name, buyer, units, status } = byId.get(id);
    const returnedUnits = parts.reduce((n, part) => n + (part.returnedUnits ?? 0), 0);
    rows.push({ id, name, buyer, units, returnedUnits, archived: status === 'archived', parts, total });
  }
  return rows.sort((a, b) => b.parts.at(-1).date.localeCompare(a.parts.at(-1).date));
}

export async function getMatchingOrderIds({ signal, ...filter } = {}) {
  const { cards } = await orderIndex(signal);
  return searchOrderCards(cards, filter).map(({ id }) => id);
}

export async function getSelectedOrderCards(ids, signal, period = '') {
  const { byId, bookings } = await orderIndex(signal);
  const rows = ids.map(id => byId.get(id)).filter(Boolean);
  if (!period) return rows;
  return rows.map(row => ({ ...row, period: periodBreakdown(bookings.get(row.id) ?? [], period) }));
}

export async function getRecordDetail(id) {
  const { snapshot } = await readCurrent();
  return snapshot.buyerOrders?.find(order => order.id === id) ?? null;
}

export async function readReceiptOriginal(photo) {
  if (photo.blob) return photo.blob;
  await ready();
  const asset = await store.asset(photo.assetId);
  if (!asset || !data.isReceipt(asset) || !data.validPhoto(asset.src)) throw Error('这张小票的原图无法读取。');
  return restorePhoto({ name: photo.name, dataUrl: asset.src }).blob;
}

export function readReceiptThumbnail(photo) {
  if (!photo.assetId) return makeThumbnail(photo.blob);
  if (thumbnails.has(photo.assetId)) return thumbnails.get(photo.assetId);
  const request = readReceiptOriginal(photo).then(makeThumbnail).catch(error => {
    thumbnails.delete(photo.assetId);
    throw error;
  });
  thumbnails.set(photo.assetId, request);
  if (thumbnails.size > 80) thumbnails.delete(thumbnails.keys().next().value);
  return request;
}

export async function saveRecord(record) {
  await ready();
  const assets = new Map();
  const photos = await Promise.all(record.photos.map(async photo => {
    if (photo.assetId) return { name: photo.name, assetId: photo.assetId };
    const { name, dataUrl } = await photoToData(photo);
    const asset = await data.receiptAsset(dataUrl);
    assets.set(asset.id, asset);
    return { name, assetId: asset.id };
  }));
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await store.getState();
    const before = current.snapshot.buyerOrders?.find(order => order.id === record.id);
    if ((before?.revision ?? 0) !== record.revision) throw Error('这件商品已在其他页面更新，请关闭详情后重新打开。');
    if (photos.some(({ assetId }) => !assets.has(assetId) && !before?.photos.some(photo => photo.assetId === assetId))) {
      throw Error('小票来源已变化，请重新打开订单。');
    }
    const next = data.liveOrder({ ...record, updatedAt: Date.now() }, photos, before, current.snapshot);
    if (next === before) return before;
    next.revision = Math.max(current.revision + 1, record.revision + 1);
    store.adopt(current);
    try {
      await store.commit(data.withOrder(current.snapshot, next), { actor: '买手', reason: '保存买手订单', importedAssets: [...assets.values()] });
      invalidate(false);
      business.announce('buyer');
      return next;
    } catch (error) {
      if (error.code !== 'STALE_REVISION' || attempt === 3) throw error;
    }
  }
}
