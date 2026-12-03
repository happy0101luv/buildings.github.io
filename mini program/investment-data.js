(function exposeInvestmentData(scope) {
  "use strict";
  const MAX_CENTS = 999999999999;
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
    const generic = type === stage(record);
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
    record.purchaseDate = dateValue(record.purchaseDate) || (!overwritten ? dateValue(record.date) : "");
    if (record.status === "预定中") {
      const currentStage = stage(record);
      const plan = schedule(record, currentStage);
      record.preorderStage = currentStage;
      if (currentStage === "payment") { record.dueDate = plan.date; record.dueQuarter = plan.quarter; }
      else { record.arrivalDate = plan.date; record.arrivalQuarter = plan.quarter; }
    }
    if (record.sale && SALE_STATES.includes(record.sale.status)) record.sale = { ...record.sale };
    if (record.status === "已卖出" && record.sale) record.sale.status = "sold";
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
  function prepareRecord(next, previous = null, currentDate = today()) {
    const unknownPurchase = previous && !previous.purchaseDate && (previous.arrivalCompletedAt || previous.arrivalCompletedDate) && next.date === previous.date;
    const result = normalizeRecord({ ...next, purchaseDate: unknownPurchase ? "" : dateValue(next.date) || next.purchaseDate, wasPreorder: next.status === "预定中" || previous?.wasPreorder || previous?.status === "预定中" });
    if (!previous) {
      const paid = paidCents(next);
      result.paymentLedgerVersion = 1;
      result.legacyPaid = 0;
      result.payments = paid > 0 ? [{ id: `initial-${next.id}`, type: next.status === "预定中" ? "deposit" : "purchase", amount: paid / 100, date: result.purchaseDate, createdAt: new Date().toISOString() }] : [];
    } else {
      const original = ensureLedger(previous);
      result.paymentLedgerVersion = 1;
      result.legacyPaid = original.legacyPaid;
      result.payments = original.payments;
      result.paid = paidCents(original) / 100;
      if (excessCents(result) > explainedExcessCents(result)) throw new Error("总价不能低于已有实付金额，请先核对付款记录");
      if (["已入库", "已卖出"].includes(result.status) && dueCents(result) > 0) throw new Error("请先在藏品详情补齐付款，再确认到货或售出");
      if (result.status === "预定中" && next.preorderStage === "arrival" && stage(result) !== "arrival") throw new Error("尚未付清，请先在详情中记录补款");
      if (previous.status === "预定中" && result.status === "已入库") result.arrivalCompletedDate = currentDate;
    }
    result.paid = paidCents(result) / 100;
    if (result.status === "已卖出") result.sale = { ...result.sale, status: "sold", soldDate: dateValue(result.soldDate) || result.sale?.soldDate || currentDate };
    return normalizeRecord(result);
  }
  function recordPayment(source, input, currentDate = today()) {
    const record = ensureLedger(source);
    if (record.payments.some((entry) => entry.id === input.id)) return record;
    if (stage(record) !== "payment") throw new Error("该藏品当前不需要补款");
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
    if (record.preorderStage === "arrival") {
      record.preorderPreviewPriority = { date: beforePlan.date, quarter: beforePlan.quarter };
      record.paymentCompletedDate = date;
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
    if (stage(record) !== "arrival") throw new Error("请先付清，再确认到货");
    const actual = dateValue(date);
    if (!actual || actual > currentDate) throw new Error("请选择今天或之前的实际到货日期");
    const earliest = [record.purchaseDate, ...record.payments.map((entry) => entry.date)].filter(Boolean).sort().at(-1);
    if (earliest && actual < earliest) throw new Error("到货日期不能早于购买或已记录的付款日期");
    return { ...record, status: "已入库", preorderStage: "", arrivalCompletedDate: actual, arrivalCompletedAt: new Date().toISOString(), wasPreorder: true, updatedAt: new Date().toISOString() };
  }
  function updateSale(source, input, currentDate = today()) {
    const record = normalizeRecord(source);
    if (record.status !== "已入库" && !(record.status === "已卖出" && input.status === "sold")) throw new Error("仅已入库藏品可以加入待卖");
    if (!SALE_STATES.includes(input.status) && input.status !== "cancelled") throw new Error("售卖状态无效");
    if (input.status === "cancelled") return { ...record, sale: null, updatedAt: new Date().toISOString() };
    const targetPrice = String(input.targetPrice ?? "").trim() === "" ? null : moneyInput(input.targetPrice, "挂价", true) / 100;
    const listedDate = dateValue(input.listedDate);
    const plannedDate = dateValue(input.plannedDate);
    if (input.status === "listed" && (!listedDate || listedDate > currentDate)) throw new Error("已上架项目请填写今天或之前的上架日期");
    const url = String(input.url || "").trim();
    if (url && !/^https?:\/\//i.test(url)) throw new Error("商品链接请使用 http 或 https 地址");
    record.sale = { ...record.sale, status: input.status, targetPrice, listedDate, plannedDate, url, note: String(input.note || "").trim().slice(0, 800), updatedAt: new Date().toISOString() };
    if (input.status === "sold") {
      const soldDate = dateValue(input.soldDate);
      if (!soldDate || soldDate > currentDate || (record.purchaseDate && soldDate < record.purchaseDate)) throw new Error("售出日期应在购买日期之后，且不能晚于今天");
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
    return records.filter((record) => record.status === "已入库" && ["planned", "listed"].includes(record.sale?.status)).sort((a, b) => {
      const aDate = a.sale.plannedDate || a.sale.listedDate || "9999-12-31";
      const bDate = b.sale.plannedDate || b.sale.listedDate || "9999-12-31";
      return aDate.localeCompare(bDate) || String(a.id).localeCompare(String(b.id));
    });
  }
  function cashEvents(records) {
    return records.flatMap((record) => paymentEntries(record).map((entry) => ({ ...entry, recordId: record.id, name: record.name, category: record.category, eventType: entry.type === "balance" ? "balance" : "purchase", cents: cents(entry.amount) })));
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
    return { paidCents: cashEvents(records).filter((entry) => entry.date.startsWith(month)).reduce((sum, entry) => sum + entry.cents, 0), dueCents: events.filter((entry) => entry.eventType === "due").reduce((sum, entry) => sum + (entry.cents || 0), 0), unknownAmounts: events.filter((entry) => entry.cents == null).length };
  }
  function scheduleSummary(records, type, year) {
    const active = activePreorders(records).filter((record) => stage(record) === type);
    const rows = active.filter((record) => schedule(record, type).year === Number(year));
    const unknown = active.filter((record) => schedule(record, type).year == null);
    const amounts = rows.map((record) => type === "payment" ? dueCents(record) : paidCents(record));
    return { rows, unknown, count: rows.length, amountCents: amounts.reduce((sum, amount) => sum + (amount || 0), 0), unknownAmounts: amounts.filter((amount) => amount == null).length, months: new Set(rows.map((record) => schedule(record, type).date.slice(0, 7)).filter(Boolean)).size, dated: rows.filter((record) => schedule(record, type).date).length };
  }
  function mergeRecordDetails(primary, secondary) {
    if (primary?.paymentLedgerVersion !== 1 && secondary?.paymentLedgerVersion !== 1) return primary;
    const newer = ensureLedger(primary);
    const older = ensureLedger(secondary);
    const entries = new Map(older.payments.map((entry) => [entry.id, entry]));
    newer.payments.forEach((entry) => entries.set(entry.id, entry));
    const merged = { ...newer, payments: [...entries.values()] };
    const logs = new Map(operationEntries(older).map((entry) => [entry.id, entry]));
    operationEntries(newer).forEach((entry) => logs.set(entry.id, entry));
    if (logs.size) merged.operationLogs = [...logs.values()];
    merged.paid = paidCents(merged) / 100;
    if (excessCents(merged) > explainedExcessCents(merged)) throw new Error("合并后的实付超过总价，且缺少对应的超额说明，请核对两份备份中的流水");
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
      if (!record || !String(record.id || "").trim() || !record.name || !record.category || !["预定中", "已入库", "已卖出"].includes(record.status) || !dateValue(record.date)) return false;
      const quantity = Number(record.quantity ?? 1);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) return false;
      if (!record.pricePending) moneyInput(record.price ?? record.totalPrice ?? 0, "总价", true);
      if (record.paid != null) moneyInput(record.paid, "已付金额", true);
      if (record.status === "已卖出") moneyInput(record.soldPrice, "成交价", true);
      if (record.paymentLedgerVersion === 1 || Array.isArray(record.payments)) {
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
  scope.MiniInvestment = { today, dateValue, shiftDate, shiftMonth, cents, moneyInput, totalCents, paidCents, dueCents, excessCents, costCents, explainedExcessCents, stage, schedule, quarterValue, normalizeRecord, ensureLedger, prepareRecord, recordPayment, completeArrival, updateSale, activePreorders, previewPreorders, activeSales, cashEvents, calendarEvents, monthEvents, monthSummary, scheduleSummary, mergeRecordDetails, calendarCells, validImportedRecord };
})(typeof window === "undefined" ? globalThis : window);
