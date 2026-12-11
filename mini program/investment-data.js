(function exposeInvestmentData(scope) {
  "use strict";
  const MAX_CENTS = 999999999999;
  const MAX_QUANTITY = 1000000;
  const SALE_STATES = ["planned", "listed", "paused", "sold"];

  function dateValue(value) {
    const text = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
    const parsed = new Date(`${text}T12:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : "";
  }
  function today(value = new Date()) {
    if (typeof value === "string" && dateValue(value)) return value;
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value instanceof Date ? value : new Date(value));
    const get = (key) => parts.find((part) => part.type === key)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  }
  function shiftDate(value, offset) {
    const date = new Date(`${dateValue(value) || today()}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }
  function shiftMonth(month, offset) {
    const date = new Date(`${month}-01T12:00:00Z`);
    if (!Number.isFinite(date.getTime())) return today().slice(0, 7);
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
  }
  function cents(value, nullable = false) {
    if (value === "" || value == null) return nullable ? null : 0;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number <= MAX_CENTS / 100 ? Math.round((number + Number.EPSILON) * 100) : nullable ? null : 0;
  }
  function moneyInput(value, label = "金额", zero = false) {
    if (!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) throw new Error(`${label}请填写最多两位小数的有效金额`);
    const amount = cents(value, true);
    if (amount == null || (!zero && amount === 0)) throw new Error(`${label}${zero ? "不能小于零或超出范围" : "必须大于零且不能超出范围"}`);
    return amount;
  }
  function totalCents(record) { return record?.pricePending ? null : cents(record?.price ?? record?.totalPrice, true); }
  function paymentEntries(record) {
    const seen = new Set();
    return (Array.isArray(record?.payments) ? record.payments : []).filter((entry) => {
      if (!entry || !entry.id || seen.has(String(entry.id)) || !dateValue(entry.date) || cents(entry.amount, true) == null) return false;
      seen.add(String(entry.id));
      return true;
    }).map((entry) => ({ ...entry, id: String(entry.id), type: ["purchase", "deposit", "balance"].includes(entry.type) ? entry.type : "balance", amount: cents(entry.amount) / 100 }));
  }
  function paidCents(record) {
    if (record?.paymentLedgerVersion === 1 || Array.isArray(record?.payments)) return cents(record.legacyPaid) + paymentEntries(record).reduce((sum, entry) => sum + cents(entry.amount), 0);
    if (record?.paid !== "" && record?.paid != null && Number.isFinite(Number(record.paid))) return cents(record.paid);
    return ["已入库", "已卖出"].includes(record?.status) ? totalCents(record) || 0 : 0;
  }
  function legacyExpense(record) {
    const hasLedger = record.paymentLedgerVersion === 1 || Array.isArray(record.payments);
    const amount = hasLedger ? cents(record.legacyPaid) : paidCents(record);
    const date = dateValue(record.purchaseDate) || (!record.purchaseDateUnknown && !record.arrivalCompletedDate && !record.arrivalCompletedAt ? dateValue(record.date) : "");
    return { cents: amount, date };
  }
  function dueCents(record) { const total = totalCents(record); return total == null ? null : Math.max(0, total - paidCents(record)); }
  function excessCents(record) { const total = totalCents(record); return total == null ? 0 : Math.max(0, paidCents(record) - total); }
  function costCents(record) { return Math.max(totalCents(record) || 0, paidCents(record)); }
  function explainedExcessCents(record) {
    return paymentEntries(record).reduce((sum, entry) => {
      const excess = cents(entry.excessAmount, true);
      const expected = cents(entry.expectedDueAmount, true);
      const reason = String(entry.explanation || "").trim();
      return excess > 0 && expected != null && cents(entry.amount) - expected === excess && reason && reason.length <= 800 ? sum + excess : sum;
    }, 0);
  }
  function operationEntries(record) {
    return (Array.isArray(record?.operationLogs) ? record.operationLogs : []).filter((entry) => entry && entry.id);
  }
  function stage(record) {
    if (record?.status !== "预定中") return "";
    return totalCents(record) == null || dueCents(record) > 0 ? "payment" : "arrival";
  }
  function quarterValue(value) {
    const match = /^(\d{4})[- /]?Q([1-4])$/i.exec(String(value || "").trim());
    return match ? `${match[1]}-Q${match[2]}` : "";
  }
  function schedule(record, type = stage(record)) {
    const key = type === "arrival" ? "arrival" : "due";
    const declared = record?.preorderStage;
    const generic = declared ? declared === type || declared === type + "_pending" : type === stage(record);
    const date = dateValue(record?.[`${key}Date`]) || (generic && record?.expectedMode !== "quarter" ? dateValue(record?.expectedDate) : "");
    const quarter = quarterValue(record?.[`${key}Quarter`]) || (generic ? quarterValue(record?.expectedQuarter) : "");
    if (date) return { date, quarter: "", year: Number(date.slice(0, 4)), label: date.replaceAll("-", "."), sort: date };
    if (quarter) return { date: "", quarter, year: Number(quarter.slice(0, 4)), label: `${quarter.slice(0, 4)} 年第 ${quarter.slice(-1)} 季度`, sort: `${quarter.slice(0, 4)}-${String((Number(quarter.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01` };
    return { date: "", quarter: "", year: null, label: "日期待定", sort: "9999-12-31" };
  }
  function normalizeRecord(source) {
    const record = { ...source };
    const hadLedger = record.paymentLedgerVersion === 1 || Array.isArray(record.payments);
    if (hadLedger) {
      record.payments = paymentEntries(record);
      record.paymentLedgerVersion = 1;
      record.legacyPaid = cents(record.legacyPaid) / 100;
      record.paid = paidCents(record) / 100;
    }
    const overwritten = Boolean(record.arrivalCompletedAt || record.arrivalCompletedDate);
    record.purchaseDate = dateValue(record.purchaseDate) || (!record.purchaseDateUnknown && !overwritten ? dateValue(record.date) : "");
    if (record.status === "预定中") {
      const currentStage = stage(record);
      const payment = schedule(record, "payment");
      const arrival = schedule(record, "arrival");
      const plan = currentStage === "payment" ? payment : arrival;
      record.preorderStage = currentStage;
      record.expectedDate = plan.date;
      record.expectedQuarter = plan.quarter;
      if (plan.date || plan.quarter) record.expectedMode = plan.quarter ? "quarter" : "date";
      record.dueDate = payment.date;
      record.dueQuarter = payment.quarter;
      record.arrivalDate = arrival.date;
      record.arrivalQuarter = arrival.quarter;
    }
    if (record.status !== "已卖出" && record.sale?.status === "sold") {
      record.sale = null;
      record.soldPrice = null;
      record.soldDate = "";
    } else if (record.sale && SALE_STATES.includes(record.sale.status)) {
      record.sale = { ...record.sale };
      if (record.status === "已卖出") record.sale.status = "sold";
    }
    return record;
  }
  function ensureLedger(source) {
    const record = normalizeRecord(source);
    if (record.paymentLedgerVersion !== 1) {
      record.legacyPaid = paidCents(record) / 100;
      record.payments = [];
      record.paymentLedgerVersion = 1;
    }
    return record;
  }

  function isInitialPayment(record, entry) {
    return entry?.id === `initial-${record.id}` && ["purchase", "deposit"].includes(entry.type);
  }

  function ordinaryPurchase(record) {
    if (!["已入库", "已卖出"].includes(record?.status) || record.wasPreorder || record.arrivalCompletedDate || record.arrivalCompletedAt) return false;
    const total = totalCents(record);
    if (total == null || paidCents(record) !== total) return false;
    const payments = paymentEntries(record);
    if (!payments.length) return true;
    return payments.length === 1 && payments[0].type === "purchase" && isInitialPayment(record, payments[0]) && !cents(record.legacyPaid);
  }

  function canCorrectPurchasePrice(record) {
    return ordinaryPurchase(record);
  }

  function paymentCompletionDate(record) {
    const total = totalCents(record);
    let cash = cents(record.legacyPaid);
    if (total == null || cash >= total) return "";
    const payments = paymentEntries(record).sort((a, b) => a.date.localeCompare(b.date));
    for (const entry of payments) {
      cash += cents(entry.amount);
      if (cash >= total) return entry.date;
    }
    return "";
  }

  function repairPaymentCompletionDate(record) {
    if (!record?.paymentCompletedDate || !paymentEntries(record).some(entry => entry.type === "balance")) return record;
    const date = paymentCompletionDate(record);
    return date && date !== record.paymentCompletedDate ? { ...record, paymentCompletedDate: date } : record;
  }

  function purchaseDateConflicts(record, date, payments = record.payments) {
    const laterSteps = record.status === "已卖出" ? [record.soldDate || record.sale?.soldDate] : [];
    return laterSteps.some(value => dateValue(value) && value < date)
      || payments.some(entry => !isInitialPayment(record, entry) && dateValue(entry?.date) && entry.date < date);
  }

  function repairInitialPaymentDate(record) {
    const date = dateValue(record?.purchaseDate);
    if (!date || !Array.isArray(record.payments)) return record;
    const initial = record.payments.find(entry => isInitialPayment(record, entry));
    if (!initial || !dateValue(initial.date) || initial.date === date) return record;
    if (purchaseDateConflicts(record, date)) {
      if (purchaseDateConflicts(record, initial.date)) return record;
      return { ...record, purchaseDate: initial.date, date: initial.date };
    }
    return { ...record, payments: record.payments.map(entry => entry === initial ? { ...entry, date } : entry) };
  }

  function prepareRecord(next, previous = null, currentDate = today(), { correctPurchasePrice = false } = {}) {
    const quantity = Number(next.quantity ?? 1);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || (quantity > MAX_QUANTITY && quantity !== Number(previous?.quantity))) {
      throw new Error("数量请输入 1 至 " + MAX_QUANTITY.toLocaleString("zh-CN") + " 的整数");
    }
    if (!next.pricePending) moneyInput(next.price ?? next.totalPrice ?? 0, "总价", true);
    if (next.status === "已卖出") moneyInput(next.soldPrice, "成交价", true);
    const unknownPurchase = next.purchaseDateUnknown || (previous && !previous.purchaseDate && (previous.arrivalCompletedAt || previous.arrivalCompletedDate) && next.date === previous.date);
    const result = { ...next, quantity, purchaseDate: unknownPurchase ? "" : dateValue(next.date) || dateValue(next.purchaseDate), wasPreorder: next.status === "预定中" || previous?.wasPreorder || previous?.status === "预定中" };
    if (!previous) {
      if (next.paid != null && next.paid !== "") moneyInput(next.paid, "已付金额", true);
      const paid = paidCents(next);
      result.paymentLedgerVersion = 1;
      result.legacyPaid = result.purchaseDate ? 0 : paid / 100;
      result.payments = paid > 0 && result.purchaseDate ? [{ id: `initial-${next.id}`, type: next.status === "预定中" ? "deposit" : "purchase", amount: paid / 100, date: result.purchaseDate, createdAt: new Date().toISOString() }] : [];
    } else {
      const original = ensureLedger(previous);
      result.paymentLedgerVersion = 1;
      result.legacyPaid = original.legacyPaid;
      result.payments = original.payments;
      if (correctPurchasePrice && ["已入库", "已卖出"].includes(result.status) && canCorrectPurchasePrice(previous)) {
        const newAmount = totalCents(result) / 100;
        if (result.payments.length) result.payments = result.payments.map(entry => ({ ...entry, amount: newAmount }));
        else if (newAmount > 0 && !original.legacyPaid && result.purchaseDate) {
          result.payments = [{ id: `initial-${result.id}`, type: "purchase", amount: newAmount, date: result.purchaseDate, createdAt: new Date().toISOString() }];
        }
        else result.legacyPaid = newAmount;
      }
      if (result.purchaseDate && result.purchaseDate !== original.purchaseDate && purchaseDateConflicts(result, result.purchaseDate)) {
        throw new Error("购买日期不能晚于已登记的付款或售出日期");
      }
      result.paid = paidCents(original) / 100;
      if (excessCents(result) > explainedExcessCents(result)) throw new Error("总价不能低于已有实付金额，请先核对付款记录");
      if (!correctPurchasePrice && result.status !== "预定中" && ordinaryPurchase(previous) && dueCents(result) > 0) {
        throw new Error("更正原购买金额前请先核对已有付款明细");
      }
    }
    result.paid = paidCents(result) / 100;
    const actualStage = stage(result);
    if (next.preorderStage && actualStage && next.preorderStage !== actualStage) {
      result.expectedDate = "";
      result.expectedQuarter = "";
      result.expectedMode = "";
    }
    result.preorderStage = actualStage;
    if (result.status === "已卖出") {
      const soldDate = dateValue(result.soldDate) || result.sale?.soldDate || currentDate;
      const previousSaleDate = previous?.soldDate || previous?.sale?.soldDate;
      if (previous?.status !== "已卖出" || (previousSaleDate && soldDate !== previousSaleDate)) validateSaleDate(result, soldDate, currentDate);
      result.soldDate = soldDate;
      result.sale = { ...result.sale, status: "sold", soldDate };
    } else if (previous?.status === "已卖出") {
      result.sale = null;
      result.soldPrice = null;
      result.soldDate = "";
    }
    return normalizeRecord(repairInitialPaymentDate(result));
  }
  function recordPayment(source, input, currentDate = today()) {
    const record = ensureLedger(source);
    if (record.payments.some((entry) => entry.id === input.id)) return record;
    if (dueCents(record) === 0) throw new Error("该藏品当前不需要补款");
    if (totalCents(record) == null) throw new Error("请先编辑并确认商品总价");
    const amount = moneyInput(input.amount, "补款金额");
    const date = dateValue(input.date);
    if (!date || date > currentDate) throw new Error("请选择今天或之前的实际补款日期");
    if (record.purchaseDate && date < record.purchaseDate) throw new Error("补款日期不能早于购买日期");
    const beforePaid = paidCents(record);
    const beforeDue = dueCents(record);
    const beforePlan = schedule(record, "payment");
    const excess = Math.max(0, amount - beforeDue);
    const explanation = String(input.explanation || "").trim();
    if (excess > 0 && !explanation) throw new Error("本次补款超过待补金额，请填写超额补款说明");
    if (explanation.length > 800) throw new Error("补款说明最多800字");
    if (beforePaid + amount > MAX_CENTS) throw new Error("累计实付金额超出可记录范围");
    const timestamp = new Date().toISOString();
    record.payments.push({ id: input.id, type: "balance", amount: amount / 100, date, expectedDueAmount: beforeDue / 100, excessAmount: excess / 100, explanation, createdAt: timestamp });
    record.paid = paidCents(record) / 100;
    record.preorderStage = stage(record);
    if (dueCents(record) === 0) {
      record.preorderPreviewPriority = { date: beforePlan.date, quarter: beforePlan.quarter };
      record.paymentCompletedDate = paymentCompletionDate(record) || date;
      record.paymentCompletedAt = timestamp;
      record.expectedDate = record.arrivalDate || "";
      record.expectedQuarter = record.arrivalQuarter || "";
      record.expectedMode = record.arrivalQuarter ? "quarter" : "date";
    }
    record.operationLogs = [...operationEntries(record), {
      id: `payment-${input.id}`, version: 1, type: "collection_payment", recordId: String(record.id), recordName: record.name || "", paymentId: input.id,
      occurredAt: timestamp, businessDate: date, operator: String(input.operator || "本地镜像").trim().slice(0, 80),
      amount: amount / 100, expectedDueAmount: beforeDue / 100, excessAmount: excess / 100, explanation,
      before: { paid: beforePaid / 100, due: beforeDue / 100, stage: "payment" },
      after: { paid: paidCents(record) / 100, due: dueCents(record) / 100, stage: record.preorderStage },
    }];
    record.updatedAt = timestamp;
    return record;
  }
  function completeArrival(source, date, currentDate = today()) {
    const record = ensureLedger(source);
    if (record.status !== "预定中" && !record.wasPreorder) throw new Error("此藏品没有需要确认的预定到货");
    const actual = dateValue(date);
    if (!actual || actual > currentDate) throw new Error("请选择今天或之前的实际到货日期");
    if (record.purchaseDate && actual < record.purchaseDate) throw new Error("到货日期不能早于购买日期");
    return { ...record, status: record.status === "已卖出" ? record.status : "已入库", preorderStage: "", arrivalCompletedDate: actual, arrivalCompletedAt: new Date().toISOString(), wasPreorder: true, updatedAt: new Date().toISOString() };
  }
  function validateSaleDate(record, value, currentDate) {
    const soldDate = dateValue(value);
    if (!soldDate || soldDate > currentDate) throw new Error("请选择今天或之前的实际售出日期");
    if (dateValue(record.purchaseDate) && record.purchaseDate > soldDate) throw new Error("售出日期不能早于购买日期");
    const listedDate = dateValue(record.sale?.listedDate);
    if (listedDate && soldDate < listedDate) throw new Error("售出日期不能早于实际上架日期");
    return soldDate;
  }
  function updateSale(source, input, currentDate = today()) {
    const record = normalizeRecord(source);
    if (record.status === "已卖出" && input.status !== "sold") throw new Error("请在编辑资料中调整收藏状态");
    if (!SALE_STATES.includes(input.status) && input.status !== "cancelled") throw new Error("售卖状态无效");
    if (input.status === "cancelled") return { ...record, sale: null, updatedAt: new Date().toISOString() };
    const targetPrice = String(input.targetPrice ?? "").trim() === "" ? null : moneyInput(input.targetPrice, "挂价", true) / 100;
    const listing = input.listedDate ?? record.sale?.listedDate;
    const listedDate = dateValue(listing);
    const plannedDate = dateValue(input.plannedDate);
    if ((input.status === "listed" || listing) && (!listedDate || listedDate > currentDate)) throw new Error("请填写今天或之前的实际上架日期");
    const url = String(input.url || "").trim();
    if (url && !/^https?:\/\//i.test(url)) throw new Error("商品链接请使用 http 或 https 地址");
    record.sale = { ...record.sale, status: input.status, targetPrice, listedDate, plannedDate, url, note: String(input.note || "").trim().slice(0, 800), updatedAt: new Date().toISOString() };
    if (input.status === "sold") {
      const soldDate = validateSaleDate(record, input.soldDate, currentDate);
      if (record.status === "预定中") record.wasPreorder = true;
      record.status = "已卖出";
      record.soldPrice = moneyInput(input.soldPrice, "成交价", true) / 100;
      record.soldDate = soldDate;
      record.sale.soldDate = soldDate;
    }
    record.updatedAt = new Date().toISOString();
    return record;
  }
  function activePreorders(records) {
    const rank = (record) => { const plan = schedule(record); return plan.date ? 0 : plan.quarter ? 1 : 2; };
    return records.filter((record) => record.status === "预定中").sort((a, b) => rank(a) - rank(b) || schedule(a).sort.localeCompare(schedule(b).sort) || Number(stage(b) === "payment") - Number(stage(a) === "payment") || String(a.id).localeCompare(String(b.id)));
  }
  function previewPreorders(records) {
    const priority = (record) => {
      const completedPayment = stage(record) === "arrival" && (record.preorderPreviewPriority || record.paymentCompletedDate || paymentEntries(record).some((entry) => entry.type === "balance"));
      const saved = completedPayment ? record.preorderPreviewPriority : null;
      let plan = schedule(record, completedPayment ? "payment" : stage(record));
      if (saved && typeof saved === "object") {
        const date = dateValue(saved.date);
        const quarter = quarterValue(saved.quarter);
        if (date || quarter || (!saved.date && !saved.quarter)) plan = { date, quarter, sort: date || (quarter ? `${quarter.slice(0, 4)}-${String((Number(quarter.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01` : "9999-12-31") };
      }
      return { rank: plan.date ? 0 : plan.quarter ? 1 : 2, sort: plan.sort, payment: completedPayment || stage(record) === "payment" ? 1 : 0 };
    };
    return records.filter((record) => record.status === "预定中").map((record) => ({ record, priority: priority(record) })).sort((a, b) => a.priority.rank - b.priority.rank || a.priority.sort.localeCompare(b.priority.sort) || b.priority.payment - a.priority.payment || String(a.record.id).localeCompare(String(b.record.id))).map(({ record }) => record);
  }
  function activeSales(records) {
    return records.filter((record) => record.status !== "已卖出" && ["planned", "listed"].includes(record.sale?.status)).sort((a, b) => {
      const aDate = a.sale.plannedDate || a.sale.listedDate || "9999-12-31";
      const bDate = b.sale.plannedDate || b.sale.listedDate || "9999-12-31";
      return aDate.localeCompare(bDate) || String(a.id).localeCompare(String(b.id));
    });
  }
  function cashEvents(records) {
    return records.flatMap((record) => paymentEntries(record).map((entry) => ({ ...entry, recordId: record.id, name: record.name, category: record.category, eventType: entry.type === "balance" ? "balance" : "purchase", cents: cents(entry.amount) })));
  }
  function paidInPeriodCents(records, period = "") {
    // All-time totals include legacy payments whose dates aren't known.
    if (!period) return records.reduce((sum, record) => sum + paidCents(record), 0);
    return cashEvents(records).reduce((sum, entry) => sum + (entry.date.startsWith(period) ? entry.cents : 0), 0);
  }
  function calendarEvents(records) {
    return records.flatMap((record) => {
      const events = [];
      const purchaseDate = dateValue(record.purchaseDate) || (!record.arrivalCompletedAt && !record.arrivalCompletedDate ? dateValue(record.date) : "");
      const payments = paymentEntries(record);
      const initial = payments.filter((entry) => entry.type !== "balance" && entry.date === purchaseDate);
      if (purchaseDate) events.push({ id: `purchase-${record.id}`, recordId: record.id, date: purchaseDate, eventType: "purchase", cents: initial.length ? initial.reduce((sum, entry) => sum + cents(entry.amount), 0) : paidCents(record) === 0 ? 0 : null, name: record.name, category: record.category });
      for (const entry of payments) {
        if (entry.type !== "balance" && entry.date === purchaseDate) continue;
        events.push({ ...entry, id: `payment-${record.id}-${entry.id}`, recordId: record.id, eventType: entry.type === "balance" ? "balance" : "purchase", cents: cents(entry.amount), name: record.name, category: record.category });
      }
      if (!payments.some((entry) => entry.type === "balance") && dateValue(record.paymentCompletedDate)) events.push({ id: `legacy-balance-${record.id}`, recordId: record.id, date: record.paymentCompletedDate, eventType: "balance", cents: null, name: record.name, category: record.category, legacy: true });
      const plan = schedule(record, "payment");
      if (stage(record) === "payment" && plan.date) events.push({ id: `due-${record.id}`, recordId: record.id, date: plan.date, eventType: "due", cents: dueCents(record), name: record.name, category: record.category });
      return events;
    }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }
  function monthEvents(records, month, options = {}) {
    if (!dateValue(`${month}-01`)) return [];
    const search = String(options.search || "").trim().toLocaleLowerCase();
    const recordById = new Map(records.map((record) => [String(record.id), record]));
    return calendarEvents(records).filter((entry) => {
      if (!entry.date.startsWith(month)) return false;
      if (options.eventType && options.eventType !== "all" && entry.eventType !== options.eventType) return false;
      const record = recordById.get(String(entry.recordId));
      if (options.category && options.category !== "全部分类" && record?.category !== options.category) return false;
      return !search || `${entry.name || ""} ${record?.series || ""} ${record?.note || ""} ${entry.explanation || ""}`.toLocaleLowerCase().includes(search);
    });
  }
  function monthSummary(records, month) {
    const events = monthEvents(records, month);
    return { paidCents: paidInPeriodCents(records, month), dueCents: events.filter((entry) => entry.eventType === "due").reduce((sum, entry) => sum + (entry.cents || 0), 0), unknownAmounts: events.filter((entry) => entry.cents == null).length };
  }
  function scheduleSummary(records, type, year) {
    const active = activePreorders(records).filter((record) => stage(record) === type);
    const rows = active.filter((record) => schedule(record, type).year === Number(year));
    const unknown = active.filter((record) => schedule(record, type).year == null);
    const amounts = rows.map((record) => type === "payment" ? dueCents(record) : paidCents(record));
    return { rows, unknown, count: rows.length, amountCents: amounts.reduce((sum, amount) => sum + (amount || 0), 0), unknownAmounts: amounts.filter((amount) => amount == null).length, months: new Set(rows.map((record) => schedule(record, type).date.slice(0, 7)).filter(Boolean)).size, dated: rows.filter((record) => schedule(record, type).date).length };
  }
  function mergeRecordDetails(primary, secondary, primarySource = primary) {
    const primaryPriceTime = Date.parse(primarySource.fieldUpdatedAt?.purchasePrice) || 0;
    const secondaryPriceTime = Date.parse(secondary.fieldUpdatedAt?.purchasePrice) || 0;
    const ordinary = String(primarySource.id) === String(secondary.id) && ordinaryPurchase(primarySource) && ordinaryPurchase(secondary);
    if (ordinary && primaryPriceTime === secondaryPriceTime && totalCents(primarySource) !== totalCents(secondary)) {
      const error = new Error(`「${primary.name || primary.id}」的原购买金额在两份备份中不同，且无法确定哪次更正较新，请先核对原付款`);
      error.code = "MERGE_PAYMENT_CONFLICT";
      throw error;
    }
    if (primarySource?.paymentLedgerVersion !== 1 && !Array.isArray(primarySource?.payments)
      && secondary?.paymentLedgerVersion !== 1 && !Array.isArray(secondary?.payments)) return primary;
    const newer = ensureLedger({ ...primary, paymentLedgerVersion: primarySource.paymentLedgerVersion,
      legacyPaid: primarySource.legacyPaid, payments: primarySource.payments, paid: primarySource.paid });
    const older = ensureLedger(secondary);
    const entries = new Map(older.payments.map((entry) => [entry.id, entry]));
    newer.payments.forEach((entry) => entries.set(entry.id, entry));
    const merged = { ...newer, payments: [...entries.values()] };
    if (ordinary && secondaryPriceTime > primaryPriceTime) {
      const corrected = older.payments.find(entry => isInitialPayment(older, entry));
      merged.price = totalCents(older) / 100;
      merged.legacyPaid = older.legacyPaid;
      merged.payments = merged.payments.filter(entry => !isInitialPayment(merged, entry));
      if (corrected) merged.payments.unshift({ ...corrected, date: merged.purchaseDate || corrected.date });
      merged.fieldUpdatedAt = { ...merged.fieldUpdatedAt, purchasePrice: older.fieldUpdatedAt.purchasePrice };
    } else if (ordinary && primaryPriceTime > secondaryPriceTime) {
      merged.payments = newer.payments;
    } else if (String(newer.id) === String(older.id) && cents(newer.legacyPaid) !== cents(older.legacyPaid)) {
      const [aggregate, detailed] = cents(newer.legacyPaid) > cents(older.legacyPaid) ? [newer, older] : [older, newer];
      const aggregateIds = new Set(aggregate.payments.map(entry => entry.id));
      const unmatched = detailed.payments.filter(entry => !aggregateIds.has(entry.id));
      if (unmatched.length) {
        const initial = unmatched.find(entry => isInitialPayment(detailed, entry));
        const legacy = cents(aggregate.legacyPaid);
        if (!cents(detailed.legacyPaid) && initial && cents(initial.amount) === legacy
          && dateValue(aggregate.purchaseDate) && aggregate.purchaseDate === detailed.purchaseDate && initial.date === aggregate.purchaseDate) {
          merged.legacyPaid = 0;
        } else {
          throw Object.assign(Error("历史已付汇总与备份的付款明细可能重叠，请核对后选择保留的金额"), {
            code: "MERGE_PAYMENT_CONFLICT", requiresDecision: true,
          });
        }
      }
    }
    const logs = new Map(operationEntries(older).map((entry) => [entry.id, entry]));
    operationEntries(newer).forEach((entry) => logs.set(entry.id, entry));
    if (logs.size) merged.operationLogs = [...logs.values()];
    merged.paid = paidCents(merged) / 100;
    if (paidCents(merged) > MAX_CENTS) {
      const error = new Error(`「${merged.name || merged.id}」合并后的累计实付超过可记录范围，请先核对两份备份中的付款`);
      error.code = "MERGE_PAYMENT_CONFLICT";
      throw error;
    }
    if (merged.purchaseDate) merged.payments = merged.payments.map(entry => isInitialPayment(merged, entry) ? { ...entry, date: merged.purchaseDate } : entry);
    if (merged.purchaseDate && purchaseDateConflicts(merged, merged.purchaseDate)) {
      const dateType = merged.payments.some(entry => entry.date < merged.purchaseDate) ? "付款" : "售出";
      const error = new Error(`「${merged.name || merged.id}」合并后有${dateType}早于购买日期，请先核对两份备份中的日期`);
      error.code = "MERGE_PAYMENT_CONFLICT";
      throw error;
    }
    if (excessCents(merged) > explainedExcessCents(merged)) throw Object.assign(
      Error("合并后的实付超过总价，且缺少对应的超额说明，请核对两份备份中的流水"), { code: "MERGE_PAYMENT_CONFLICT" },
    );
    return normalizeRecord(merged);
  }
  function calendarCells(month) {
    const first = dateValue(`${month}-01`);
    if (!first) return [];
    const weekday = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, index) => shiftDate(first, index - weekday));
  }
  function validImportedRecord(record, currentDate = today()) {
    try {
      if (!record || !String(record.id || "").trim() || !record.name || !record.category || !["预定中", "已入库", "已卖出"].includes(record.status)) return false;
      if (!dateValue(record.date) && !(record.purchaseDateUnknown === true && !record.date && !record.purchaseDate)) return false;
      const quantity = Number(record.quantity ?? 1);
      // Keep exact quantities from backups created before the form enforced its limit.
      if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
      if (!record.pricePending) moneyInput(record.price ?? record.totalPrice ?? 0, "总价", true);
      if (record.paid != null) moneyInput(record.paid, "已付金额", true);
      if (record.status === "已卖出") moneyInput(record.soldPrice, "成交价", true);
      if (record.paymentLedgerVersion === 1 || Array.isArray(record.payments)) {
        if (paidCents(record) > MAX_CENTS) return false;
        if (record.legacyPaid != null) moneyInput(record.legacyPaid, "历史已付", true);
        const ids = new Set();
        for (const entry of record.payments || []) {
          if (!entry?.id || ids.has(String(entry.id)) || !dateValue(entry.date) || entry.date > currentDate) return false;
          if (record.purchaseDate && entry.date < record.purchaseDate) return false;
          ids.add(String(entry.id));
          moneyInput(entry.amount, "付款金额", entry.type !== "balance");
          if (entry.excessAmount != null) {
            const excess = moneyInput(entry.excessAmount, "超额金额", true);
            if (excess > 0 && (!String(entry.explanation || "").trim() || String(entry.explanation).trim().length > 800 || cents(entry.expectedDueAmount, true) == null || cents(entry.amount) - cents(entry.expectedDueAmount) !== excess)) return false;
          }
        }
        if (record.purchaseDate && (!dateValue(record.purchaseDate) || record.purchaseDate > currentDate)) return false;
        for (const field of ["dueDate", "arrivalDate"]) if (record[field] && !dateValue(record[field])) return false;
        for (const field of ["dueQuarter", "arrivalQuarter"]) if (record[field] && !quarterValue(record[field])) return false;
        if (excessCents(record) > explainedExcessCents(record)) return false;
      }
      if (record.sale) {
        if (!SALE_STATES.includes(record.sale.status)) return false;
        if (record.sale.targetPrice != null) moneyInput(record.sale.targetPrice, "挂价", true);
        if (record.sale.url && !/^https?:\/\//i.test(record.sale.url)) return false;
      }
      return true;
    } catch { return false; }
  }
  scope.MiniInvestment = { MAX_QUANTITY, today, dateValue, shiftDate, shiftMonth, cents, moneyInput, totalCents, paidCents, legacyExpense, dueCents, excessCents, costCents, explainedExcessCents, stage, schedule, quarterValue, normalizeRecord, ensureLedger, prepareRecord, canCorrectPurchasePrice, repairInitialPaymentDate, repairPaymentCompletionDate, recordPayment, completeArrival, updateSale, activePreorders, previewPreorders, activeSales, cashEvents, paidInPeriodCents, calendarEvents, monthEvents, monthSummary, scheduleSummary, mergeRecordDetails, calendarCells, validImportedRecord };
})(typeof window === "undefined" ? globalThis : window);
