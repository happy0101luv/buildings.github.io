(function exposeOperationStore(scope) {
  'use strict';
  const clone = value => structuredClone(value);
  const stable = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
  const equal = (a, b) => stable(a ?? null) === stable(b ?? null);
  const cents = value => Math.round(Number(value || 0) * 100);
  const text = value => String(value ?? '');
  const uuid = () => crypto.randomUUID();
  const I = () => scope.MiniInvestment;
  const MAX_NEW_EXPENSE_CENTS = 1e12;
  const COMPLETED_IMPORT_LIMIT = 10;
  const IMPORT_DELETE_PREFIX = 'import-delete:';
  const modules = { collection: '收藏与预定', life: '生活记账', savings: '储蓄', categories: '分类管理', data: '数据管理', buyer: '买手订单' };
  const types = { create: '新增', edit: '修改', delete: '删除', payment: '补款', arrival: '到货', sale: '售出', category: '分类变更', saving: '储蓄变更', import: '合并导入', export: '导出资料', restore: '恢复上版', clear: '清空数据' };
  const image = value => text(value).replace(/^\.\/assets\//, '../assets/').replace(/^\/assets\//, '../assets/');
  const knownTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';
  const shanghaiTimeOptions = { timeZone: 'Asia/Shanghai', hourCycle: 'h23' };
  const dayFormat = new Intl.DateTimeFormat('sv-SE', { ...shanghaiTimeOptions, year: 'numeric', month: '2-digit', day: '2-digit' });
  const operationTime = new Intl.DateTimeFormat('zh-CN', { ...shanghaiTimeOptions, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const savingsTime = new Intl.DateTimeFormat('zh-CN', { ...shanghaiTimeOptions, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const fullOperationTime = new Intl.DateTimeFormat('zh-CN', { ...shanghaiTimeOptions, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const formatTime = (value, formatter, unknown) => {
    const timestamp = knownTime(value);
    return timestamp ? formatter.format(new Date(timestamp)) : unknown;
  };
  const operationDay = event => {
    const timestamp = knownTime(event.occurredAt);
    return timestamp ? dayFormat.format(new Date(timestamp)) : scope.MiniCollectionLedger?.dateValue(event.businessDate) || I().dateValue(event.businessDate);
  };
  function estimate(snapshot, key, salary) {
    if (salary == null) return null;
    const ledger = scope.MiniCollectionLedger;
    if (ledger) {
      const rows = ledger.project(snapshot.records || [], snapshot.lifeRecords || [], true, scope.MiniBuyerBackup?.paymentRows(snapshot.buyerOrders) ?? []);
      const includeBuyer = scope.MiniBuyerBackup?.ledgerRows(snapshot.buyerOrders || [], rows) ?? rows;
      return (cents(salary) - ledger.totals(includeBuyer, key).lifeExpense) / 100;
    }
    const manual = (snapshot.lifeRecords || []).filter(row => String(row.date || '').startsWith(key)).reduce((sum, row) => sum + cents(row.amount), 0);
    const records = snapshot.records || [];
    const legacy = records.map(I().legacyExpense).filter(entry => entry.date.startsWith(key)).reduce((sum, entry) => sum + entry.cents, 0);
    const collections = I().paidInPeriodCents(records, key) + legacy;
    return (cents(salary) - manual - collections) / 100;
  }
  function collection(record) {
    if (!record) return null;
    const sale = record.sale || {};
    return {
      名称: text(record.name), 分类: text(record.category), 厂牌与系列: text(record.series), 数量: Math.max(1, Number(record.quantity || 1)),
      总价: record.pricePending ? null : Number(record.price ?? record.totalPrice ?? 0), 总价待定: Boolean(record.pricePending),
      实际已付: I().paidCents(record) / 100, 剩余待补: I().dueCents(record) == null ? null : I().dueCents(record) / 100,
      状态: text(record.status), 预定阶段: ({ payment: '待补款', arrival: '待到货' })[I().stage(record)] || '',
      预定渠道: text(record.preorderChannel), 预定店铺: text(record.preorderShop),
      提前出售记录: record.preorderSales || null, 商家取消预定: record.preorderCancellation || null,
      ...(record.saleTransactions?.length ? { 售出到账记录: record.saleTransactions } : {}),
      ...(record.legacyPayment?.parts != null ? { 历史付款核对: record.legacyPayment.parts } : {}),
      ...(record.archived ? { 已归档: true } : {}),
      购买日期: text(record.purchaseDate || (!(record.arrivalCompletedAt || record.arrivalCompletedDate) ? record.date : '')), 预计补款: I().schedule(record, 'payment').label, 预计到货: I().schedule(record, 'arrival').label,
      实际到货日期: text(record.arrivalCompletedDate), 备注: text(record.note), 封面: image(record.imageUrl || record.catalogCoverImage),
      ...(record.coverRemoved === true ? { 已移除封面: true } : {}),
      付款记录: (record.payments || []).map(entry => ({ 编号: entry.id, 类型: entry.type, 金额: entry.amount, 日期: entry.date, 应补: entry.expectedDueAmount ?? null, 超额: entry.excessAmount || 0, ...(entry.settlesOrder ? { 已结清: true, 结算差额: I().settlementDifferenceCents(entry) / 100 } : {}), 说明: entry.explanation || '' })),
      待卖状态: ({ planned: '待上架', listed: '已上架', paused: '暂停出售', sold: '已售出' })[sale.status] || '',
      挂价: sale.targetPrice ?? null, 计划上架日期: text(sale.plannedDate), 实际上架日期: text(sale.listedDate), 商品链接: text(sale.url), 售卖备注: text(sale.note),
      成交价: record.status === '已卖出' ? Number(record.soldPrice || 0) : null, 售出日期: record.status === '已卖出' ? text(record.soldDate || sale.soldDate) : '',
    };
  }
  const life = record => record ? { 名称: text(record.name), 分类: text(record.category), 支出金额: Number(record.amount || 0), 支出日期: text(record.date), 备注: text(record.note), 图片: image(record.imageUrl), ...(record.collectionPaymentRef != null ? { 关联收藏付款: record.collectionPaymentRef } : {}), ...(record.separatePayments?.length ? { 已确认独立付款: record.separatePayments } : {}) } : null;
  const month = record => record ? { 工资收入: record.salary ?? null, 实际储蓄: record.actual ?? null, 备注: text(record.note), 已确认: Boolean(record.confirmed) } : null;
  const categories = rows => (rows || []).map(row => ({ 名称: row.name, 隐藏: Boolean(row.hidden) }));
  function changes(before, after) {
    return [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter(key => !equal(before?.[key], after?.[key])).map(field => ({ field, before: before?.[field] ?? null, after: after?.[field] ?? null }));
  }
  function describe(change) {
    const format = value => value == null ? '未填写' : typeof value === 'boolean' ? (value ? '是' : '否') : typeof value === 'object' ? stable(value) : text(value);
    return `${change.field}：${format(change.before)} → ${format(change.after)}`;
  }
  function buyerRefundChange(before, after) {
    const entries = record => [...(record.saleTransactions || []), ...(record.preorderSales || [])]
      .flatMap(sale => (sale.refunds || []).map(refund => [JSON.stringify([sale.id, refund.id]), refund]));
    const prior = new Map(entries(before));
    const amount = refund => refund && !refund.voided ? refund.amountCents : 0;
    for (const [id, refund] of entries(after)) {
      const previous = prior.get(id);
      if (amount(previous) === amount(refund) && previous?.date === refund.date && previous?.reference === refund.reference) continue;
      const title = refund.voided ? '撤回误记买家退款' : previous ? '更正买家退款' : '登记买家退款';
      return { title, money: amount(previous) - amount(refund) || null, businessDate: refund.date, note: refund.reference || '' };
    }
  }
  function saleReceiptChanges(before, after) {
    const ledger = scope.MiniCollectionLedger;
    if (!ledger) return [];
    const entries = record => new Map(record ? ledger.salesOf(record, { includePending: true }).flatMap(sale =>
      ledger.activeReceipts(sale).filter(receipt => before || receipt.dateSource !== "legacy_default")
        .map(receipt => [JSON.stringify([sale.id, receipt.id]), receipt])) : []);
    const prior = entries(before), next = entries(after);
    return [...new Set([...prior.keys(), ...next.keys()])].flatMap(id => {
      const previous = prior.get(id), receipt = next.get(id);
      if (previous?.amountCents === receipt?.amountCents && previous?.date === receipt?.date && previous?.dateSource === receipt?.dateSource) return [];
      const title = !receipt ? '撤回误记到账' : previous ? '更正实际入账' : '登记售出到账';
      const delta = (receipt?.amountCents ?? 0) - (previous?.amountCents ?? 0);
      return [{ title, businessDate: (receipt || previous).date, amountCents: previous && receipt && !delta ? null : delta }];
    });
  }
  function buyerAction(old, next, meta) {
    if (!next) return ['删除买手订单', ''];
    const facts = scope.MiniBuyerBackup.summary(next);
    if (!old) return ['新增买手订单', next.purchaseDate || next.dealDate || ''];
    if (!equal(old.adjustments ?? [], next.adjustments ?? [])) {
      const changed = (next.adjustments ?? []).find(row => !old.adjustments?.some(item => equal(item, row)));
      const removed = (old.adjustments ?? []).find(row => !next.adjustments?.some(item => item.id === row.id));
      return [!changed ? '移除买手售后款项' : changed.cents < 0 ? '买手售后退款' : '买手售后补收', changed?.date || removed?.date || ''];
    }
    if (facts.receiptDate && (next.receiptReviewed !== old.receiptReviewed || facts.receiptDate !== scope.MiniBuyerBackup.summary(old).receiptDate
      || next.payoutAmount !== old.payoutAmount || next.wechatAmount !== old.wechatAmount)) {
      return [facts.needsReceipt ? '登记买手预计到账' : '核实买手到账', facts.receiptDate];
    }
    if (meta.buyerReview) return [meta.reason || '核对买手账单', next.purchaseDate || ''];
    if (old.confirmedDate !== next.confirmedDate) return [next.confirmedDate ? '买家确认收货' : '撤回买家确认', next.confirmedDate || old.confirmedDate];
    if (old.shippedDate !== next.shippedDate) return [next.shippedDate ? '登记买手发货' : '撤回买手发货', next.shippedDate || old.shippedDate];
    if (old.sellerPostage !== next.sellerPostage || old.sellerPostageDate !== next.sellerPostageDate) return ['修改买手实付运费', facts.freightDate || ''];
    if (old.sold !== next.sold) return [next.sold ? '登记买手成交' : '取消买手成交', next.dealDate || old.dealDate || ''];
    if (old.afterSale !== next.afterSale) return [next.afterSale ? '标记售后待处理' : '结束售后处理', ''];
    if (old.purchaseDate !== next.purchaseDate || old.cost !== next.cost) return ['更正买手购入', next.purchaseDate || ''];
    if (old.overlapPending !== next.overlapPending) return ['重新核对买手收付', next.purchaseDate || ''];
    return ['修改买手订单', ''];
  }

  function derive(before, after, meta = {}) {
    const at = meta.occurredAt || new Date().toISOString(); const actionId = meta.actionId || uuid(); const result = [];
    const emit = event => result.push({ version: 1, id: `op:${actionId}:${result.length}`, actionId, occurredAt: at, sortAt: at, actor: meta.actor || '本地镜像', source: meta.mode || 'manual', parentId: '', amountCents: null, businessDate: '', ...event });
    for (const review of meta.receiptReviews || []) {
      const { local, incoming, selected } = review;
      const both = selected === 'both';
      const retained = (both ? [local, incoming] : [review[selected]]).filter(entry => !entry.voided);
      const dates = [...new Set(retained.map(entry => entry.date).filter(Boolean))].sort();
      const finalAmount = retained.reduce((sum, entry) => sum + entry.amountCents, 0) / 100;
      const resolution = both ? '确认是两笔独立到账'
        : `同一笔到账，${review[selected].voided ? "保留撤回状态" : selected === "local" ? "采用本机资料" : "采用备份资料"}`;
      const facts = { 本机到账金额: local.amountCents == null ? null : local.amountCents / 100, 本机到账日期: local.date || null,
        备份到账金额: incoming.amountCents == null ? null : incoming.amountCents / 100, 备份到账日期: incoming.date || null,
        核对结果: resolution, 最终入账金额: finalAmount, ...(both ? { 最终到账日期: dates } : {}) };
      emit({ module: 'collection', type: 'sale', title: '核对售出到账', entityId: String(review.recordId), entityName: review.recordName,
        businessDate: both ? dates.length === 1 ? dates[0] : '' : review[selected].date,
        before: null, after: facts, changes: changes(null, facts), note: `${resolution}，最终入账 ¥${finalAmount.toFixed(2)}` });
    }
    for (const review of meta.buyerRefundReviews || []) {
      const { local, incoming, selected, retained } = review;
      const total = refunds => refunds.reduce((sum, refund) => sum + (refund.voided ? 0 : refund.amountCents), 0) / 100;
      const dates = refunds => [...new Set(refunds.map(refund => refund.date).filter(Boolean))].sort();
      const finalDates = dates(retained);
      const facts = { 本机退款金额: total(local), 本机退款日期: dates(local), 备份退款金额: total(incoming), 备份退款日期: dates(incoming),
        核对结果: selected === 'both' ? '确认是独立退款' : selected === 'local' ? '采用本机退款资料' : '采用备份退款资料',
        最终退款金额: total(retained), 最终退款日期: finalDates };
      emit({ module: 'collection', type: 'sale', title: '核对买家退款', entityId: String(review.recordId), entityName: review.recordName,
        businessDate: finalDates.length === 1 ? finalDates[0] : '', before: null, after: facts, changes: changes(null, facts),
        note: `${facts.核对结果}，最终退款 ¥${facts.最终退款金额.toFixed(2)}` });
    }
    for (const [module, field, project] of [['collection', 'records', collection], ['life', 'lifeRecords', life]]) {
      const old = new Map((before[field] || []).map(row => [String(row.id), row])); const next = new Map((after[field] || []).map(row => [String(row.id), row]));
      for (const entityId of new Set([...old.keys(), ...next.keys()])) {
        const a = old.get(entityId), b = next.get(entityId); const prev = project(a), current = project(b); const diff = changes(prev, current);
        if (!diff.length) continue;
        let type = !a ? 'create' : !b ? 'delete' : 'edit'; let title = `${types[type]}${module === 'collection' ? (b?.status === '预定中' ? '预定收藏' : '收藏') : '生活支出'}`;
        let money = null; let businessDate = b?.purchaseDate || b?.date || a?.purchaseDate || a?.date || ''; let note = b?.note || a?.note || '';
        const newPayments = (b?.payments || []).filter(entry => !(a?.payments || []).some(previous => previous.id === entry.id));
        const previousRefunds = new Map((a?.payments || []).filter(entry => entry.type === 'refund').map(entry => [entry.id, entry]));
        const editedRefund = (b?.payments || []).find(entry => entry.type === 'refund' && previousRefunds.has(entry.id)
          && !equal(previousRefunds.get(entry.id), entry));
        const buyerRefund = module === 'collection' && a && b && !meta.mode ? buyerRefundChange(a, b) : null;
        const currentSale = I().latestPreorderSale(b);
        const previousSale = I().latestPreorderSale(a);
        const receipts = module === 'collection' && b && !meta.mode ? saleReceiptChanges(a, b) : [];
        const stockReturn = a && !meta.mode && b?.saleTransactions?.find(sale => sale.returned && sale.stockReturnDate
          && !a.saleTransactions?.some(prior => prior.id === sale.id && prior.stockReturnDate === sale.stockReturnDate));
        const confirmingBuyer = currentSale?.status === 'confirmed' && previousSale?.status === 'pending' && previousSale.id === currentSale.id;
        const tracksActualSale = b?.saleTransactions?.some(sale => !sale.closed && !sale.returned && !sale.voided);
        if (a && b && newPayments.length && !meta.correctPurchasePrice && meta.mode !== 'import' && meta.mode !== 'restore') {
          type = 'payment';
          title = newPayments.every(entry => entry.type === 'refund') ? (a.preorderCancellation ? '登记商家退款' : '取消预定并登记退款')
            : newPayments.every(entry => entry.type === 'balance') ? '预定补款' : '记录付款';
          money = newPayments.reduce((sum, entry) => sum + (entry.type === 'refund' ? 1 : -1) * cents(entry.amount), 0);
          businessDate = newPayments.at(-1).date; note = newPayments.map(entry => entry.explanation).filter(Boolean).join('；');
        } else if (editedRefund && !meta.mode) {
          type = 'payment'; title = '更正商家退款'; businessDate = editedRefund.date; note = editedRefund.explanation || '';
          money = cents(editedRefund.amount) - cents(previousRefunds.get(editedRefund.id).amount) || null;
        } else if (buyerRefund) {
          type = 'sale';
          ({ title, money, businessDate, note } = buyerRefund);
        } else if (a && receipts.length) {
          for (const entry of receipts) {
            emit({ module, type: 'sale', entityId, entityName: b.name || entityId, before: prev, after: current, changes: diff,
              ...entry, title: confirmingBuyer ? '买家确认收货并入账' : entry.title });
          }
          continue;
        } else if (stockReturn) {
          const previous = a.saleTransactions?.find(sale => sale.id === stockReturn.id);
          type = 'sale'; title = previous?.returned ? '更正收回日期' : '确认已收回藏品'; businessDate = stockReturn.stockReturnDate;
        } else if (a && b?.preorderCancellation && !a.preorderCancellation) {
          title = '取消商家预定'; businessDate = b.preorderCancellation.date; note = b.preorderCancellation.note;
        } else if (a && currentSale && (currentSale.status !== previousSale?.status || currentSale.id !== previousSale?.id)) {
          type = 'sale';
          if (currentSale.status === 'confirmed') {
            title = '确认买家订单结清'; businessDate = currentSale.confirmedDate;
          } else if (currentSale.status === 'cancelled') {
            title = '取消售出'; businessDate = currentSale.cancelDate; note = currentSale.cancelNote;
          } else {
            title = '登记提前售出'; businessDate = currentSale.date;
          }
        } else if (a && currentSale?.status === 'confirmed' && currentSale.confirmedDate !== previousSale?.confirmedDate) {
          type = 'sale'; title = '更正买家收货日期'; businessDate = currentSale.confirmedDate;
        } else if (a && currentSale?.status === 'pending' && currentSale.buyerConfirmedDate !== previousSale?.buyerConfirmedDate) {
          type = 'sale'; title = '记录买家收货'; businessDate = currentSale.buyerConfirmedDate;
        } else if (a && b && b.arrivalCompletedDate && b.arrivalCompletedDate !== a.arrivalCompletedDate) { type = 'arrival'; title = '确认到货'; businessDate = b.arrivalCompletedDate; }
        else if (a && b && a.status !== '已卖出' && b.status === '已卖出') { type = 'sale'; title = '登记售出'; money = tracksActualSale ? null : cents(b.soldPrice); businessDate = b.soldDate || b.sale?.soldDate || businessDate; }
        else if (a?.status === '已卖出' && b && b.status !== '已卖出') title = '撤销售出登记';
        else if (a?.status === '已卖出' && b?.status === '已卖出') title = '修改售出资料';
        else if (a && b && !equal(a.sale, b.sale) && diff.some(change => ['待卖状态', '挂价', '计划上架日期', '实际上架日期', '商品链接', '售卖备注'].includes(change.field))) title = !a.sale && b.sale ? '加入待卖' : !b.sale ? '取消待卖' : '修改待卖资料';
        if (!a && b) {
          money = (module === 'collection' ? -I().paidCents(b) : -cents(b.amount)) || null;
          if (newPayments.length === 1 && newPayments[0].actualDateRecorded) businessDate = newPayments[0].date;
        }
        if (meta.mode && ['import', 'restore', 'clear', 'fixture'].includes(meta.mode)) money = null;
        const payment = (type === 'payment' || type === 'create') && newPayments.length === 1 && !meta.mode ? newPayments[0] : null;
        emit({ ...(payment ? { id: `payment:${entityId}:${payment.id}` } : {}), module, type, title, entityId, entityName: b?.name || a?.name || entityId, before: prev, after: current, changes: diff, amountCents: money, businessDate, note });
        if (module === 'collection' && !a && b?.status === '已卖出' && !meta.mode) {
          const sale = { 成交价: b.soldPrice, 售出日期: b.soldDate || b.sale?.soldDate || '' };
          emit({ module, type: 'sale', title: '补录售出', entityId, entityName: b.name, before: null, after: sale, changes: changes(null, sale),
            amountCents: tracksActualSale || receipts.length ? null : cents(b.soldPrice), businessDate: sale.售出日期, note });
          for (const entry of receipts) {
            const facts = { 实际到账: entry.amountCents / 100, 实际到账日期: entry.businessDate || null };
            emit({ module, type: 'sale', entityId, entityName: b.name, before: null, after: facts, changes: changes(null, facts), ...entry });
          }
        }
      }
    }
    const oldSavings = before.savings || {}, nextSavings = after.savings || {}; const oldMonths = oldSavings.months || {}, nextMonths = nextSavings.months || {};
    let monthlyChanges = 0;
    for (const key of new Set([...Object.keys(oldMonths), ...Object.keys(nextMonths)])) {
      const prev = month(oldMonths[key]), current = month(nextMonths[key]); let diff = changes(prev, current); if (!diff.length) continue;
      if (prev) prev.预计储蓄 = estimate(before, key, oldMonths[key].salary);
      if (current) current.预计储蓄 = estimate(after, key, nextMonths[key].salary);
      diff = changes(prev, current);
      monthlyChanges++;
      const entry = (nextSavings.logs || []).find(log => log.month === key && !(oldSavings.logs || []).some(old => old.id === log.id));
      const delta = Number.isFinite(entry?.balanceBefore) && Number.isFinite(entry?.balanceAfter)
        ? cents(entry.balanceAfter) - cents(entry.balanceBefore)
        : (nextMonths[key]?.confirmed ? cents(nextMonths[key].actual) : 0) - (oldMonths[key]?.confirmed ? cents(oldMonths[key].actual) : 0);
      emit({ ...(!meta.mode && entry ? { id: `savings:${entry.id}` } : {}), module: 'savings', type: 'saving', title: !oldMonths[key]?.confirmed && nextMonths[key]?.confirmed ? '确认月度储蓄' : '修改月度储蓄', entityId: key, entityName: `${key} 月度记录`, businessDate: '', amountCents: meta.mode ? null : delta || null, before: prev, after: current, changes: [...diff, ...(delta ? [{ field: '当前存款', before: oldSavings.currentBalance, after: nextSavings.currentBalance }] : [])], note: nextMonths[key]?.note || '' });
    }
    if (!monthlyChanges && (!equal(oldSavings.currentBalance || 0, nextSavings.currentBalance || 0) || !equal(oldSavings.transactions || [], nextSavings.transactions || []))) {
      const prev = { 当前存款: oldSavings.currentBalance || 0 }, current = { 当前存款: nextSavings.currentBalance || 0 };
      const diff = changes(prev, current); if (!diff.length) diff.push({ field: '资金流水', before: oldSavings.transactions || [], after: nextSavings.transactions || [] });
      const entry = (nextSavings.logs || []).find(log => !(oldSavings.logs || []).some(old => old.id === log.id));
      emit({ ...(!meta.mode && entry ? { id: `savings:${entry.id}` } : {}), module: 'savings', type: 'saving', title: !(oldSavings.transactions || []).length ? '录入期初存款' : diff[0].field === '当前存款' ? '调整当前存款' : '修改储蓄流水', entityId: 'balance', entityName: '当前存款', before: prev, after: current, changes: diff, amountCents: meta.mode ? null : cents(current.当前存款) - cents(prev.当前存款), note: nextSavings.transactions?.at(-1)?.note || '' });
    }
    const oldBuyerOrders = new Map((before.buyerOrders || []).map(row => [row.id, row]));
    const newBuyerOrders = new Map((after.buyerOrders || []).map(row => [row.id, row]));
    for (const id of new Set([...oldBuyerOrders.keys(), ...newBuyerOrders.keys()])) {
      const old = oldBuyerOrders.get(id), next = newBuyerOrders.get(id);
      if (equal(old, next)) continue;
      const previous = scope.MiniBuyerBackup.logFields(old), current = scope.MiniBuyerBackup.logFields(next);
      const type = !old ? 'create' : !next ? 'delete' : 'edit';
      const [title, businessDate] = buyerAction(old, next, meta);
      emit({ module: 'buyer', type, title, entityId: id, entityName: next?.name || old?.name, businessDate, before: previous, after: current, changes: changes(previous, current) });
    }
    const categoryChange = changes({ 分类设置: categories(before.collectionCategories) }, { 分类设置: categories(after.collectionCategories) });
    if (categoryChange.length) {
      if (result.length === 1 && result[0].module === 'collection' && !meta.mode) result[0].changes.push(...categoryChange);
      else emit({ module: 'categories', type: 'category', title: meta.reason || '修改分类设置', entityId: 'categories', entityName: '收藏分类', before: { 分类设置: categories(before.collectionCategories) }, after: { 分类设置: categories(after.collectionCategories) }, changes: categoryChange });
    }
    if (result.length && meta.mode) {
      const parentId = `op:${actionId}:batch`; const title = ({ import: '合并导入', restore: '恢复上版', clear: '清空收藏与生活记账', fixture: meta.reason || '测试数据变更' })[meta.mode] || meta.reason;
      result.forEach(event => { event.parentId = parentId; event.amountCents = null; });
      const counts = Object.fromEntries(Object.keys(modules).map(module => [modules[module], result.filter(event => event.module === module).length]).filter(([, count]) => count));
      emit({ id: parentId, parentId: '', module: 'data', type: meta.mode === 'fixture' ? 'edit' : meta.mode, title, entityId: '', entityName: `${result.length} 项变更`, before: null, after: counts, changes: Object.entries(counts).map(([field, count]) => ({ field, before: null, after: `${count} 项变更` })), note: meta.note || '', childCount: result.length });
    }
    return result;
  }
  function legacy(snapshot) {
    const events = [];
    for (const record of snapshot.records || []) {
      const represented = new Set();
      for (const entry of record.operationLogs || []) {
        if (!entry?.id || entry.type !== 'collection_payment') continue;
        const paymentId = entry.paymentId || entry.id; represented.add(paymentId);
        const prev = { 实际已付: entry.before?.paid ?? null, 剩余待补: entry.before?.due ?? null, 预定阶段: entry.before?.stage === 'payment' ? '待补款' : '' };
        const next = { 实际已付: entry.after?.paid ?? null, 剩余待补: entry.after?.due ?? null, 预定阶段: entry.after?.stage === 'arrival' ? '待到货' : '待补款' };
        events.push({ version: 1, id: `payment:${record.id}:${paymentId}`, actionId: String(paymentId), module: 'collection', type: 'payment', title: '预定补款', entityId: String(record.id), entityName: record.name || '', occurredAt: entry.occurredAt || '', sortAt: entry.occurredAt || '', businessDate: entry.businessDate || '', actor: entry.operator || '历史记录', source: 'legacy', historical: true, parentId: '', amountCents: -cents(entry.amount), before: prev, after: next, changes: changes(prev, next), note: entry.explanation || '' });
      }
      for (const entry of record.payments || []) {
        if (!entry.id || represented.has(entry.id)) continue;
        const refund = entry.type === 'refund';
        events.push({ version: 1, id: `payment:${record.id}:${entry.id}`, actionId: String(entry.id), module: 'collection', type: refund || entry.type === 'balance' ? 'payment' : 'create', title: refund ? '历史商家退款' : entry.type === 'balance' ? '历史补款' : '历史购买付款', entityId: String(record.id), entityName: record.name || '', occurredAt: entry.createdAt || '', sortAt: entry.createdAt || '', businessDate: entry.date || '', actor: '历史记录', source: 'legacy', historical: true, parentId: '', amountCents: (refund ? 1 : -1) * cents(entry.amount), before: null, after: { 付款金额: entry.amount }, changes: [{ field: '付款金额', before: null, after: entry.amount }], note: entry.explanation || '' });
      }
    }
    for (const entry of snapshot.savings?.logs || []) {
      if (!entry?.id) continue; const prev = { 当前存款: entry.balanceBefore ?? null }, next = { 当前存款: entry.balanceAfter ?? entry.balance ?? null, 实际储蓄: entry.actual ?? null, 预计储蓄: entry.estimated ?? null };
      events.push({ version: 1, id: `savings:${entry.id}`, actionId: String(entry.id), module: 'savings', type: 'saving', title: entry.title || '历史储蓄记录', entityId: entry.type === 'manual' ? 'balance' : entry.month || 'balance', entityName: entry.type !== 'manual' && entry.month ? `${entry.month} 月度记录` : '当前存款', occurredAt: entry.createdAt || '', sortAt: entry.createdAt || '', businessDate: '', actor: '历史记录', source: 'legacy', historical: true, parentId: '', amountCents: entry.balanceBefore != null && next.当前存款 != null ? cents(next.当前存款) - cents(entry.balanceBefore) : null, before: prev, after: next, changes: changes(prev, next), note: entry.note || '' });
    }
    return events.map(event => ({ ...event, occurredAt: knownTime(event.occurredAt), sortAt: knownTime(event.occurredAt) }));
  }
  const validDate = value => !value || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
  function validateEvents(rows) {
    if (!Array.isArray(rows) || rows.length > 100_000) throw Error('日志备份格式无效或超过 100000 条，请拆分导入');
    const ids = new Set();
    return rows.map(row => {
      if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 250 || ids.has(row.id) || !modules[row.module] || !types[row.type] || !validDate(row.occurredAt) || !Array.isArray(row.changes) || row.changes.length > 200 || row.changes.some(change => !change || typeof change.field !== 'string') || JSON.stringify(row).length > 1_000_000 || ['title', 'entityName', 'actor', 'entityId', 'note', 'businessDate', 'parentId'].some(key => row[key] != null && typeof row[key] !== 'string')) throw Error('日志备份包含无效或重复记录');
      if (row.amountCents != null && !Number.isSafeInteger(row.amountCents)) throw Error('日志金额无效');
      if (row.childCount != null && (!Number.isSafeInteger(row.childCount) || row.childCount < 0 || row.childCount > 100_000)) throw Error('日志批量明细数量无效');
      if (row.parentId && row.parentId.length > 250) throw Error('日志所属批次编号无效');
      ids.add(row.id);
      return { ...clone(row), sortAt: row.occurredAt || '', parentId: row.parentId || '' };
    });
  }
  function historyMatches(first, second) {
    return ['module', 'type', 'entityId', 'amountCents'].every(key => equal(first[key], second[key]));
  }
  async function validateAsset(asset) {
    const validSource = asset?.kind === 'buyer-receipt' ? scope.MiniBuyerBackup?.validPhoto(asset.src)
      : typeof asset?.src === 'string' && asset.src.length <= 400_000 && /^(?:data:image\/(?:jpeg|png|webp);base64,|https?:\/\/|\.\.\/assets\/)/i.test(asset.src);
    if (!validSource || !/^[a-f0-9]{64}$/.test(asset.id)) throw Error('图片备份格式无效');
    const source = asset.kind === 'buyer-receipt' ? `buyer-receipt\n${asset.src}` : asset.src;
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)))).map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== asset.id) throw Error('日志图片校验失败');
  }
  async function prepare(events) {
    const assets = new Map();
    async function visit(value, field = '') {
      if ((field === '封面' || field === '图片') && typeof value === 'string' && value) {
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(byte => byte.toString(16).padStart(2, '0')).join('');
        if (/^(?:data:image\/(?:jpeg|png|webp);base64,|https?:\/\/|\.\.\/assets\/)/i.test(value)) assets.set(digest, { id: digest, src: value });
        return { assetId: digest, label: '图片' };
      }
      if (Array.isArray(value)) return Promise.all(value.map(item => visit(item)));
      if (value && typeof value === 'object') {
        if (typeof value.field === 'string' && 'before' in value) return { ...value, before: await visit(value.before, value.field), after: await visit(value.after, value.field) };
        return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await visit(child, key)])));
      }
      return value;
    }
    return { events: await Promise.all(events.map(event => visit(event))), assets: [...assets.values()] };
  }
  class Store {
    constructor(name = 'wanwu-operation-journal-v1') { this.name = name; this.db = null; this.revision = 0; this.restoreEpoch = 0; this.snapshot = null; this.backups = []; this.busy = false; }
    adopt(current) {
      this.snapshot = clone(current.snapshot);
      this.revision = current.revision;
      this.restoreEpoch = current.restoreEpoch || 0;
      this.backups = current.backups || [];
    }
    async open(loadLegacy, { adoptSnapshot = true, timeout = 0 } = {}) {
      this.db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(this.name, 2);
        let abandoned = false;
        const fail = message => {
          abandoned = true;
          clearTimeout(timer);
          reject(Error(message));
        };
        const timer = timeout && setTimeout(() => fail('本机记录读取超时，请重试。'), timeout);
        request.onupgradeneeded = () => {
          if (abandoned) { request.transaction.abort(); return; }
          const db = request.result;
          if (!db.objectStoreNames.contains('state')) db.createObjectStore('state', { keyPath: 'id' });
          const events = db.objectStoreNames.contains('events') ? request.transaction.objectStore('events') : db.createObjectStore('events', { keyPath: 'id' });
          if (events.indexNames.contains('chronology')) events.deleteIndex('chronology');
          events.createIndex('chronology', ['sortAt', 'sequence', 'id']);
          if (!events.indexNames.contains('parent')) events.createIndex('parent', 'parentId');
          if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
          const cursor = events.openCursor(); cursor.onsuccess = () => { if (!cursor.result) return; const row = cursor.result.value; if (!Number.isSafeInteger(row.sequence)) cursor.result.update({ ...row, sequence: 0 }); cursor.result.continue(); };
        };
        request.onsuccess = () => {
          clearTimeout(timer);
          if (abandoned) { request.result.close(); return; }
          request.result.onversionchange = () => request.result.close();
          resolve(request.result);
        };
        request.onerror = () => fail('无法打开本机操作日志存储，请允许浏览器保存站点数据');
        request.onblocked = () => fail('日志存储正在升级，请关闭其他页面后重试');
      });
      let current = await this.getState('current', { timeout });
      let migrated = false;
      if (!current) {
        const { snapshot, original } = loadLegacy();
        const history = await prepare(legacy(original));
        await new Promise((resolve, reject) => {
          const tx = this.db.transaction(['state', 'events', 'assets'], 'readwrite');
          const request = tx.objectStore('state').get('current');
          request.onsuccess = () => {
            current = request.result;
            if (current) return;
            current = { id: 'current', revision: 1, snapshot };
            migrated = true;
            tx.objectStore('state').add(current);
            history.events.forEach(event => tx.objectStore('events').put({ ...event, sequence: 0 }));
            history.assets.forEach(asset => tx.objectStore('assets').put(asset));
          };
          tx.oncomplete = resolve;
          tx.onabort = () => reject(Error('原有数据迁移失败，原存储仍保留，请重试'));
        });
      }
      if (adoptSnapshot) this.adopt(current);
      return { snapshot: current.snapshot, revision: current.revision, migrated };
    }
    getState(id = 'current', { timeout = 0 } = {}) {
      return new Promise((resolve, reject) => {
        const transaction = this.db.transaction('state');
        const request = transaction.objectStore('state').get(id);
        const timer = timeout && setTimeout(() => {
          reject(Error('本机记录读取超时，请重试。'));
          try { transaction.abort(); } catch {}
        }, timeout);
        request.onsuccess = () => { clearTimeout(timer); resolve(request.result); };
        request.onerror = () => { clearTimeout(timer); reject(request.error); };
      });
    }
    readBackupHistory() {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('state');
        const entries = tx.objectStore('state');
        const request = entries.get('current');
        let current;
        const backups = [];
        request.onsuccess = () => {
          current = request.result;
          for (const [index, entry] of (current?.backups || []).entries()) {
            const saved = entries.get(entry.id);
            saved.onsuccess = () => {
              if (saved.result?.snapshot) backups[index] = { ...entry, snapshot: saved.result.snapshot };
            };
          }
        };
        tx.oncomplete = () => current ? resolve({ current, backups: backups.filter(Boolean) }) : reject(Error('本机资料尚未就绪'));
        tx.onabort = () => reject(Error('历史版本读取失败，请重试'));
      });
    }
    readImportSession(id, includeDeletions = false) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(includeDeletions ? ['state', 'events'] : 'state');
        const state = tx.objectStore('state'), result = {};
        let remaining = 2;
        const readDeletions = () => {
          if (--remaining || !includeDeletions || !result.snapshot || !result.receipt) return;
          const present = {
            collection: new Set(result.snapshot.records.map(row => String(row.id))),
            life: new Set(result.snapshot.lifeRecords.map(row => String(row.id))),
          };
          const missing = new Set(result.receipt.conflicts.filter(item => item.status === 'pending' && item.incoming
            && present[item.section] && !present[item.section].has(item.key)).map(item => item.id));
          result.deletedRecordKeys = [];
          if (!missing.size) return;
          const request = tx.objectStore('events').openCursor(null, 'prev');
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            const event = cursor.value;
            const key = `${event.module}:${event.entityId}`;
            if (event.type === 'delete' && event.source === 'manual' && missing.delete(key)) result.deletedRecordKeys.push(key);
            if (missing.size) cursor.continue();
          };
        };
        const current = state.get('current');
        current.onsuccess = () => { Object.assign(result, current.result); readDeletions(); };
        const receipt = state.get(`import:${id}`);
        receipt.onsuccess = () => { result.receipt = receipt.result?.receipt; readDeletions(); };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(Error('读取导入结果失败，请重试'));
      });
    }
    saveAvatar(src) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('state', 'readwrite');
        tx.objectStore('state').put({ id: 'profile-avatar', src });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(Error('头像保存失败，请检查本机存储空间'));
      });
    }
    saveBuyerDraftPhotos(id, photos) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('state', 'readwrite');
        if (photos) tx.objectStore('state').put({ id, photos });
        else tx.objectStore('state').delete(id);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    }
    saveRecoveredCovers(changes) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('state', 'readwrite');
        const store = tx.objectStore('state');
        const current = store.get('current');
        const request = store.get('recovered-collection-covers');
        request.onsuccess = () => {
          const entries = new Map((request.result?.entries || []).map(entry => [entry.id, entry]));
          const records = new Map(current.result.snapshot.records.map(record => [String(record.id), record]));
          for (const change of changes) {
            const record = records.get(change.id);
            if (!record || record.coverRemoved === true || image(text(record.imageUrl).trim()) !== change.original
              || image(text(record.catalogCoverImage).trim()) !== change.alternate) continue;
            if (change.url) entries.set(change.id, change);
            else entries.delete(change.id);
          }
          store.put({ id: 'recovered-collection-covers', entries: [...entries.values()] });
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    }
    async commit(next, meta = {}, mirror = () => {}, undoMirror = () => {}) {
      if (!this.db) throw Error('数据存储尚未就绪，请刷新重试');
      if (this.busy) throw Error('正在保存上一项修改，请稍后重试'); this.busy = true;
      try {
        const prepared = await prepare(meta.mode === 'migration' ? [] : derive(this.snapshot, next, meta)); const incoming = validateEvents(meta.importedEvents || []); const importedAssets = meta.importedAssets || [];
        const snapshotChanged = prepared.events.length > 0 || !equal(this.snapshot, next);
        const importedBackups = meta.importedBackups || [];
        if (!Array.isArray(importedAssets)) throw Error('日志图片备份格式无效');
        for (const asset of importedAssets) await validateAsset(asset);
        let mirrored = false; let failure = null; let backups = this.backups; let restoreEpoch = this.restoreEpoch;
        await new Promise((resolve, reject) => {
          const tx = this.db.transaction(['state', 'events', 'assets'], 'readwrite'); const events = tx.objectStore('events');
          const stateStore = tx.objectStore('state');
          const request = stateStore.get('current');
          request.onsuccess = () => {
            try {
              if (request.result.revision !== this.revision) {
                const error = Error('其他页面已更新资料，请刷新后再保存；本次修改尚未提交');
                error.code = 'STALE_REVISION';
                throw error;
              }
              const lastSequence = request.result.lastSequence || 0;
              const replaceBusinessData = meta.mode === 'restore' || meta.mode === 'clear';
              restoreEpoch = (request.result.restoreEpoch || 0) + (snapshotChanged && replaceBusinessData ? 1 : 0);
              prepared.events.forEach((event, index) => { event.sequence = lastSequence + index + 1; });
              const all = new Map([...incoming.map(event => ({ ...event, sequence: Number.isSafeInteger(event.sequence) ? event.sequence : 0 })), ...prepared.events].map(event => [event.id, event]));
              let remaining = all.size; const write = () => {
                try {
                  if (snapshotChanged) { mirrored = true; mirror(); }
                  const saveRollback = prepared.events.length || meta.mode === 'migration' && snapshotChanged && request.result.snapshot.records.length;
                  if (saveRollback || importedBackups.length) {
                    const id = `backup:${this.revision}`;
                    const previous = request.result.backups || [];
                    const available = previous.filter(entry => entry.imported || entry.id !== meta.restoreBackupId);
                    const local = available.filter(entry => !entry.imported).slice(0, saveRollback ? 4 : 5);
                    if (saveRollback) {
                      local.unshift({ id, createdAt: new Date().toISOString() });
                      stateStore.put({ id, snapshot: request.result.snapshot });
                    }
                    const imported = new Map(available.filter(entry => entry.imported).map(entry => [entry.id, entry]));
                    for (const { snapshot, ...info } of importedBackups) imported.set(info.id, info);
                    const portable = [...imported.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
                    backups = [...local, ...portable];
                    const retainedIds = new Set(backups.map(entry => entry.id));
                    for (const { id, snapshot } of importedBackups) if (retainedIds.has(id)) stateStore.put({ id, snapshot });
                    previous.forEach(entry => { if (!retainedIds.has(entry.id)) stateStore.delete(entry.id); });
                  }
                  if (snapshotChanged || importedBackups.length) stateStore.put({ id: 'current', revision: this.revision + 1, restoreEpoch, lastSequence: lastSequence + prepared.events.length, snapshot: next, backups });
                  if (meta.clearRecoveredCoverId) {
                    const covers = stateStore.get('recovered-collection-covers');
                    covers.onsuccess = () => {
                      if (!covers.result) return;
                      const entries = covers.result.entries.filter(entry => entry.id !== meta.clearRecoveredCoverId);
                      stateStore.put({ ...covers.result, entries });
                    };
                  }
                  [...importedAssets, ...prepared.assets].forEach(asset => tx.objectStore('assets').put(asset));
                  if (meta.importResult) {
                    const receipt = meta.importResult;
                    if ((receipt.restoreEpoch || 0) !== restoreEpoch) {
                      failure = Object.assign(Error('本机资料已整体变更，请重新选择原备份后继续处理'), { code: 'STALE_IMPORT' });
                      tx.abort();
                      return;
                    }
                    const id = `import:${receipt.id}`;
                    const saved = stateStore.get(id);
                    saved.onsuccess = () => {
                      if ((saved.result?.receipt.version || 0) !== receipt.version - 1) {
                        failure = Object.assign(Error('这次导入的处理结果已变化，请核对最新明细'), { code: 'STALE_IMPORT' });
                        tx.abort();
                        return;
                      }
                      const index = stateStore.get('import-results');
                      index.onsuccess = () => {
                        const previous = index.result?.entries || [];
                        const fingerprints = [receipt.fingerprint, receipt.rawFingerprint].filter(Boolean);
                        const duplicate = !saved.result && previous.find(row => row.pending > 0
                          && (fingerprints.includes(row.fingerprint) || fingerprints.includes(row.rawFingerprint))
                          && (row.restoreEpoch || 0) === restoreEpoch);
                        if (duplicate) {
                          failure = Object.assign(Error('这份备份已有待处理的导入'), { code: 'DUPLICATE_PENDING_IMPORT', importId: duplicate.id });
                          tx.abort();
                          return;
                        }
                        const pending = receipt.conflicts.filter(conflict => conflict.status === 'pending').length;
                        const rest = previous.filter(row => row.id !== receipt.id);
                        const activity = (index.result?.activity || 0) + 1;
                        const latest = { id: receipt.id, name: receipt.name, pending, fingerprint: receipt.fingerprint,
                          rawFingerprint: receipt.rawFingerprint, restoreEpoch: receipt.restoreEpoch || 0, activity };
                        const entries = saved.result ? rest : [latest, ...rest];
                        if (saved.result) entries.splice(previous.findIndex(row => row.id === receipt.id), 0, latest);
                        const completed = entries.filter(row => !row.pending).sort((a, b) => (b.activity || 0) - (a.activity || 0));
                        const keep = new Set(completed.slice(0, COMPLETED_IMPORT_LIMIT).map(row => row.id));
                        const retained = entries.filter(row => row.pending > 0 || keep.has(row.id));
                        try {
                          stateStore.put({ id, receipt });
                          stateStore.put({ id: 'import-results', entries: retained, activity });
                          if (meta.importDeletionDecision) {
                            const decision = meta.importDeletionDecision;
                            stateStore.put({ id: IMPORT_DELETE_PREFIX + decision.eventId, ...decision });
                          }
                          for (const row of entries) if (!retained.includes(row)) stateStore.delete(`import:${row.id}`);
                        } catch (error) { failure = error; tx.abort(); }
                      };
                    };
                  }
                } catch (error) { failure = error; tx.abort(); }
              };
              if (!remaining) write();
              for (const event of all.values()) {
                const existing = events.get(event.id);
                existing.onsuccess = () => {
                  if (existing.result && !historyMatches(existing.result, event)) { failure = Error('导入日志编号与本机历史冲突，当前批次未提交'); tx.abort(); return; }
                  if (!existing.result) events.add(event);
                  if (--remaining === 0) write();
                };
              }
            } catch (error) { failure = error; tx.abort(); }
          };
          tx.oncomplete = resolve;
          tx.onabort = () => { if (mirrored) undoMirror(); reject(failure || Error('保存失败，业务数据与日志均未提交，请检查本机存储空间')); };
        });
        if (snapshotChanged || importedBackups.length) {
          this.snapshot = clone(next);
          this.backups = backups;
          this.revision++;
          this.restoreEpoch = restoreEpoch;
        }
        return prepared.events;
      } finally { this.busy = false; }
    }
    get(id) { return new Promise((resolve, reject) => { const request = this.db.transaction('events').objectStore('events').get(id); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
    archive(context = null) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(['state', 'events', 'assets']); const result = {};
        const state = tx.objectStore('state');
        const saved = state.get('current'); saved.onsuccess = () => {
          result.snapshot = saved.result.snapshot;
          if (context) { result.revision = saved.result.revision; result.restoreEpoch = saved.result.restoreEpoch || 0; result.backups = saved.result.backups || []; }
          if (context?.includeBackupHistory) {
            result.backupHistory = [];
            for (const [index, entry] of result.backups.entries()) {
              const request = state.get(entry.id);
              request.onsuccess = () => {
                if (request.result?.snapshot) result.backupHistory[index] = { createdAt: entry.createdAt, snapshot: request.result.snapshot };
              };
            }
          }
        };
        if (context?.importId) {
          const receipt = state.get(`import:${context.importId}`);
          receipt.onsuccess = () => { result.receipt = receipt.result?.receipt; };
        }
        if (context?.includeRecoveredCovers) {
          const covers = state.get('recovered-collection-covers');
          covers.onsuccess = () => { result.recoveredCovers = covers.result?.entries || []; };
        }
        if (context) {
          const decisions = state.getAll(IDBKeyRange.bound(IMPORT_DELETE_PREFIX, IMPORT_DELETE_PREFIX + '\uffff'));
          decisions.onsuccess = () => { result.importDeletionDecisions = decisions.result; };
        }
        const events = tx.objectStore('events').getAll(); events.onsuccess = () => { result.operationLogs = events.result; };
        const assets = tx.objectStore('assets').getAll(); assets.onsuccess = () => { result.operationAssets = assets.result; };
        tx.oncomplete = () => resolve(result); tx.onabort = () => reject(Error('备份读取失败，请重试'));
      });
    }
    async all() {
      const { operationLogs, operationAssets } = await this.archive();
      return { operationLogs, operationAssets: operationAssets.filter(asset => asset.kind !== 'buyer-receipt') };
    }
    asset(id) { return new Promise(resolve => { const request = this.db.transaction('assets').objectStore('assets').get(id); request.onsuccess = () => resolve(request.result); request.onerror = () => resolve(null); }); }
    list(filter = {}) {
      const query = String(filter.query || '').trim().toLocaleLowerCase();
      const includeBatchDetails = Boolean(query || filter.module || filter.type || filter.from || filter.to);
      const limit = filter.limit || 30;
      const matches = (row, day) => {
        if (row.parentId && !includeBatchDetails || filter.module && row.module !== filter.module || filter.type && row.type !== filter.type) return false;
        if ((filter.from || filter.to) && (!day || filter.from && day < filter.from || filter.to && day > filter.to)) return false;
        return !query || `${row.title} ${row.entityName} ${row.note || ''} ${row.changes.map(describe).join(' ')}`.toLocaleLowerCase().includes(query);
      };
      return new Promise((resolve, reject) => {
        const index = this.db.transaction('events').objectStore('events').index('chronology');
        // In the existing index, all unknown timestamps share the empty time prefix and a numeric sequence.
        const timeBoundary = ['', []];
        const unknown = index.getAll(IDBKeyRange.bound([''], timeBoundary));
        const readFailed = () => reject(Error('日志读取失败，请重试'));
        unknown.onerror = readFailed;
        unknown.onsuccess = () => {
          const untimed = unknown.result.map(row => ({ row, day: operationDay(row) }))
            .filter(({ row, day }) => matches(row, day))
            .sort((a, b) => indexedDB.cmp([b.day, b.row.sequence, b.row.id], [a.day, a.row.sequence, a.row.id]));
          const rows = [];
          let position = 0;
          const append = row => {
            if (rows.length >= limit) { resolve({ rows, more: true }); return false; }
            rows.push(row);
            return true;
          };
          const timed = index.openCursor(IDBKeyRange.lowerBound(timeBoundary, true), 'prev');
          timed.onerror = readFailed;
          timed.onsuccess = () => {
            const cursor = timed.result;
            const day = cursor ? operationDay(cursor.value) : '';
            while (position < untimed.length && (!cursor || untimed[position].day > day)) {
              if (!append(untimed[position++].row)) return;
            }
            if (!cursor) return resolve({ rows, more: false });
            if (matches(cursor.value, day) && !append(cursor.value)) return;
            cursor.continue();
          };
        };
      });
    }
    children(parentId, limit = 30) { return new Promise((resolve, reject) => { const rows = []; const request = this.db.transaction('events').objectStore('events').index('parent').openCursor(IDBKeyRange.only(parentId)); request.onsuccess = () => { const cursor = request.result; if (!cursor || rows.length >= limit) return resolve({ rows, more: Boolean(cursor) }); rows.push(cursor.value); cursor.continue(); }; request.onerror = () => reject(request.error); }); }
  }
  scope.MiniOperation = { MAX_NEW_EXPENSE_CENTS, Store, derive, legacy, changes, collection, life, month, stable, equal, modules, types, validateEvents, validateAsset, historyMatches, operationDay, knownTime,
    formatOperationClock: value => formatTime(value, operationTime, '时间未知'),
    formatOperationDate: value => formatTime(value, fullOperationTime, '操作时间未知'),
    formatSavingsTime: value => formatTime(value, savingsTime, '时间未知') };
})(typeof window === 'undefined' ? globalThis : window);
