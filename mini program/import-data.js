(function (scope) {
  "use strict";

  const sections = {
    collection: "收藏与预定", life: "生活记账", savings: "储蓄",
    categories: "分类标签", logs: "操作日志", images: "图片",
  };
  const D = scope.MiniProgramData;
  const I = scope.MiniInvestment;
  const J = scope.MiniOperation;
  const idOf = (row) => String(row?.id ?? "");
  const index = rows => new Map(rows.map(row => [idOf(row), row]));
  const monthKey = value => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const isObject = value => value && typeof value === "object" && !Array.isArray(value);
  const editable = conflict => ["collection", "life", "savings"].includes(conflict.section) && conflict.incoming;
  const money = value => value == null ? "待填写" : `¥${Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
  const actual = month => month?.confirmed ? D.currencyCents(month.actual) : 0;
  const eventKey = event => `${event.module}:${event.entityId}`;

  function assetIds(value, found = new Set()) {
    if (!value || typeof value !== "object") return found;
    if (typeof value.assetId === "string") found.add(value.assetId);
    else Object.values(value).forEach(child => assetIds(child, found));
    return found;
  }

  function dataOf(archive) {
    if (Array.isArray(archive)) return { archive, records: archive, life: [], months: {}, categoryConfig: [] };
    if (!isObject(archive) || !["records", "lifeRecords", "savings", "collectionCategories", "categories", "categoryOrder", "operationLogs", "operationAssets"].some(key => Object.hasOwn(archive, key))) {
      throw Error("无法识别这份备份，请选择小程序导出的 JSON 文件");
    }
    for (const key of ["records", "lifeRecords", "operationLogs", "operationAssets"]) {
      if (archive[key] != null && !Array.isArray(archive[key])) throw Error(`备份中的 ${key} 无法读取`);
    }
    if (Object.hasOwn(archive, "savings") && !isObject(archive.savings)) throw Error("储蓄数据格式无效");
    if (archive.savings?.months != null && !isObject(archive.savings.months)) throw Error("储蓄月份列表无法读取");
    for (const field of ["transactions", "logs"]) if (archive.savings?.[field] != null && !Array.isArray(archive.savings[field])) throw Error("储蓄流水或日志列表无法读取");
    if (archive.operationLogs?.length > 100_000) throw Error("备份超过单次可导入的 100000 条历史日志");
    return {
      archive, records: archive.records || [], life: archive.lifeRecords || [], months: archive.savings?.months || {},
      categoryConfig: importedCategoryConfig(archive, []),
    };
  }

  function display(field, value) {
    if (value == null || value === "") return "未填写";
    if (["封面", "图片"].includes(field)) return "有图片";
    if (Array.isArray(value)) return `${value.length} 条`;
    if (typeof value === "boolean") return value ? "是" : "否";
    if (typeof value === "number" && /金额|总价|实付|挂价|成交|储蓄|收入/.test(field)) return money(value);
    return String(value).slice(0, 250);
  }

  function describe(section, incoming, before, after) {
    const name = incoming.name || incoming.id;
    const projection = section === "life" ? J.life : J.collection;
    const change = before ? J.changes(projection(before), projection(after)) : [];
    const status = !before ? "added" : change.length ? "updated" : J.equal(projection(before), projection(incoming)) ? "duplicate" : "retained";
    const detail = section === "life" ? `${after.date} · ${after.category} · ${money(after.amount)}`
      : `${after.status} · ${after.date || "购买日期未知"} · ${after.status === "已卖出" ? "成交 " + money(after.soldPrice) : "总价 " + money(I.totalCents(after) == null ? null : I.totalCents(after) / 100)}`;
    const changes = change.map(({ field, before, after }) => ({ field, before: display(field, before), after: display(field, after) }));
    return { name, status, detail: changes.length ? changes.slice(0, 2).map(row => `${row.field} ${row.before} → ${row.after}`).join("；") : detail, changes };
  }

  function savingsRow(key, original, candidate, result, useLedger = false) {
    const status = !original ? "added" : !J.equal(J.month(original), J.month(result)) ? "updated"
      : J.equal(J.month(original), J.month(candidate)) ? "duplicate" : "retained";
    const delta = useLedger ? 0 : actual(result) - actual(original);
    const changes = J.changes(J.month(original), J.month(result)).map(({ field, before, after }) => ({ field, before: display(field, before), after: display(field, after) }));
    const ledgerLabel = useLedger ? "采用备份账本" : `本机入账 ${delta < 0 ? "-" : "+"}${money(Math.abs(delta) / 100)}`;
    return { name: key, status, detail: `实际储蓄 ${original && status === "updated" ? money(original.actual) + " → " : ""}${money(result.actual)} · ${ledgerLabel}`, changes };
  }

  function mergeProblem(local, incoming, section) {
    if (!local) return "";
    if (section === "life") {
      const time = row => Date.parse(row.updatedAt || row.createdAt || "") || 0;
      return time(local) === time(incoming) && (Number(local.amount) !== Number(incoming.amount) || local.date !== incoming.date)
        ? "同一笔支出的金额或日期不同，无法判断哪项更新较新" : "";
    }
    const prior = index(local.payments || []);
    const differs = (incoming.payments || []).some(payment => {
      const same = prior.get(idOf(payment));
      if (!same) return false;
      const changedAmount = Number(same.amount) !== Number(payment.amount);
      if (idOf(payment) !== `initial-${local.id}`) return changedAmount || same.date !== payment.date;
      return changedAmount && !(I.canCorrectPurchasePrice(local) && I.canCorrectPurchasePrice(incoming));
    });
    return differs ? "同一编号的付款日期或金额不同，请选择正确记录" : "";
  }

  function mergeRows(input, local, section, legacy, add, rows, held) {
    const existing = index(local);
    const seen = new Map();
    const valid = section === "collection" ? isValidImportedRecord : isValidImportedExpense;
    for (const [position, value] of input.entries()) {
      const incoming = isObject(value) ? value : {};
      const key = idOf(incoming) || crypto.randomUUID();
      const named = incoming.name || `第 ${position + 1} 条记录`;
      const row = idOf(incoming) ? incoming : { ...incoming, id: key };
      if (held.has(`${section}:${key}`)) {
        if (!held.get(`${section}:${key}`).incoming) Object.assign(held.get(`${section}:${key}`), { incoming: row, name: named });
        continue;
      }
      if (seen.has(key)) {
        if (!J.equal(seen.get(key), row)) add(section, key, named, "备份中同一个编号出现不同记录，请核对后选择", row, true);
        else rows.push({ name: named, status: "duplicate", detail: "备份文件内的重复记录" });
        continue;
      }
      seen.set(key, row);
      if (!valid(row)) {
        add(section, key, named, section === "collection" ? "收藏资料、付款金额或日期无法通过校验" : "生活支出须使用有效日期和大于零的金额（最多两位小数）", row);
        continue;
      }
      const reason = mergeProblem(existing.get(key), row, section);
      if (reason) add(section, key, named, reason, row, true);
    }
    const incoming = [...seen.values()].filter(row => !held.has(`${section}:${idOf(row)}`));
    return D.mergeRecords(local, incoming, section, legacy, {
      onRecord: (row, before, after) => rows.push(describe(section, row, before, after)),
      onConflict: (row, before, reason) => add(section, idOf(row), row.name, reason, row),
    }).records;
  }

  function mergeSavings(raw, months, local, rows, add, held) {
    if (!raw) return local;
    const available = {};
    for (const [key, value] of Object.entries(months)) {
      if (held.has(`savings:${key}`)) continue;
      try {
        if (!monthKey(key) || !isObject(value) || value.salary != null && Number(value.salary) < 0) throw Error("储蓄月份或工资无效");
        D.validateSavingsAmounts({ months: { [key]: value } });
        const normalized = D.normalizeSavingsData({ months: { [key]: value } }).months[key];
        if (local.months[key]?.confirmed && normalized.confirmed && actual(local.months[key]) !== actual(normalized)) {
          add("savings", key, key, "本机和备份都已确认，但实际储蓄金额不同", value, true);
        } else available[key] = normalized;
      } catch (error) { add("savings", key, key, error.message, isObject(value) ? value : {}, true); }
    }
    const logs = (raw.logs || []).filter((log, position) => {
      try { D.validateSavingsAmounts({ logs: [log] }); return isObject(log); }
      catch (error) { add("logs", `savings-log:${position}`, log?.title || "储蓄历史日志", error.message); return false; }
    });
    for (const [key] of Object.entries(months)) {
      const conflict = held.get(`savings:${key}`);
      if (conflict) {
        conflict.incoming ||= isObject(months[key]) ? months[key] : {};
        conflict.savingsLogs = logs.filter(log => log.month === key && log.type !== "manual");
      }
    }
    const localHasLedger = local.transactions.length || local.logs.length || Object.keys(local.months).length;
    const source = { months: available, logs: logs.filter(log => !held.has(`savings:${log.month}`)) };
    if (localHasLedger) {
      for (const [position, flow] of (raw.transactions || []).entries()) {
        if (isObject(flow) && !D.isCentAmount(flow.amount)) {
          const conflict = add("savings", `flow:${position}`, flow.title || "储蓄流水", "储蓄金额或累计余额超出可精确记录的范围，请核对金额", flow, true);
          conflict.kind = "flow";
        }
      }
    }
    if (!localHasLedger) {
      let balance = 0;
      const flows = Array.isArray(raw.transactions) ? raw.transactions
        : raw.currentBalance ? [{ id: "legacy-opening-balance", type: "opening_balance", title: "期初存款", amount: raw.currentBalance }] : [];
      const accepted = [], seen = new Set();
      const pending = key => held.has(`savings:${key}`);
      for (const [position, flow] of flows.entries()) {
        const key = String(flow?.month || "");
        if (["monthly_saving", "monthly_adjustment", "reversal"].includes(flow?.type) && pending(key)) continue;
        if (!isObject(flow) || seen.has(flow.operationId || flow.id)) continue;
        try {
          balance = D.validateSavingsChange(balance, flow.amount);
          accepted.push(flow);
          if (flow.operationId || flow.id) seen.add(flow.operationId || flow.id);
        } catch (error) {
          if (available[key] && ["monthly_saving", "monthly_adjustment", "reversal"].includes(flow.type)) {
            const conflict = add("savings", key, key, error.message, available[key], true);
            conflict.savingsLogs = logs.filter(log => log.month === key && log.type !== "manual");
            delete available[key];
          } else {
            const conflict = add("savings", `flow:${position}`, flow.title || "储蓄流水", error.message, flow, true);
            conflict.kind = "flow";
          }
        }
      }
      source.transactions = accepted.filter(flow => !["monthly_saving", "monthly_adjustment", "reversal"].includes(flow.type) || !pending(flow.month));
      source.logs = source.logs.filter(log => !pending(log.month));
    }
    const { savings, usedBackupLedger } = D.mergeSavingsData(local, source, undefined, {
      force: !localHasLedger && !Array.isArray(raw.transactions) && !Object.hasOwn(raw, "currentBalance"),
      onConflict: (key, item, error) => {
        const conflict = add("savings", key, key, error, item, true);
        conflict.savingsLogs = source.logs.filter(log => log.month === key && log.type !== "manual");
      },
    });
    for (const [key, item] of Object.entries(available)) {
      if (!held.has(`savings:${key}`) && savings.months[key]) rows.push(savingsRow(key, local.months[key], item, savings.months[key], usedBackupLedger));
    }
    if (usedBackupLedger) {
      for (const flow of savings.transactions.filter(flow => !flow.month || !savings.months[flow.month])) {
        rows.push({ name: flow.title, status: "added", detail: money(flow.amount) });
      }
    }
    return savings;
  }

  async function plan(archive, local, file, report = () => {}) {
    const parsed = dataOf(archive);
    const rows = Object.fromEntries(Object.keys(sections).map(key => [key, []]));
    const held = new Map();
    const add = (section, key, name, reason, incoming = null, decision = false) => {
      const id = `${section}:${key}`;
      if (held.has(id)) return held.get(id);
      const conflict = { id, section, key, name, reason, incoming, decision, status: "pending" };
      held.set(id, conflict);
      return conflict;
    };
    const snapshot = local.snapshot;
    const baseRows = { collection: index(snapshot.records), life: index(snapshot.lifeRecords) };
    const rawRecords = parsed.records.map(row => isObject(row) && (!row.payments || Array.isArray(row.payments)) ? repairBackupRecord(row) : row);
    const recordIds = new Set(rawRecords.map(idOf)), lifeIds = new Set(parsed.life.map(idOf));
    const associated = event => event.module === "collection" ? recordIds.has(String(event.entityId))
      : event.module === "life" ? lifeIds.has(String(event.entityId))
      : event.module === "savings" && Object.hasOwn(parsed.months, event.entityId);
    const rawEvents = archive.operationLogs ?? J.legacy({
      records: rawRecords.filter(isObject).map(row => ({
        ...row, payments: Array.isArray(row.payments) ? row.payments.filter(isObject) : [],
        operationLogs: Array.isArray(row.operationLogs) ? row.operationLogs.filter(isObject) : [],
      })),
      savings: { logs: archive.savings?.logs || [] },
    });
    const savedEvents = index(local.operationLogs), seenEvents = new Map(), events = [];
    for (const [position, value] of rawEvents.entries()) {
      try {
        const [event] = J.validateEvents([value]);
        const id = idOf(event);
        const duplicate = seenEvents.get(id);
        if (duplicate && !J.historyMatches(duplicate, event)) throw Error("备份中同一日志编号对应不同内容");
        if (duplicate) continue;
        seenEvents.set(id, event);
        if (savedEvents.has(id) && !J.historyMatches(savedEvents.get(id), event)) throw Error("导入日志编号与本机历史冲突");
        events.push(event);
      } catch (error) {
        if (value && associated(value)) add(value.module, String(value.entityId), value.entityName || String(value.entityId), error.message, null, true);
        add("logs", idOf(value) || String(position), value?.title || "历史日志", error.message);
      }
    }
    const conflictingIds = new Set();
    for (const row of rawRecords.filter(isObject)) {
      const base = baseRows.collection.get(idOf(row));
      if (base && isValidImportedRecord(row) && !(D.hasCollectionEditTimes(base) && D.hasCollectionEditTimes(row))
        && !J.equal(J.collection(base), J.collection(row))) conflictingIds.add(idOf(row));
    }
    const records = mergeRows(D.recoverCollectionEditTimes(rawRecords, events, conflictingIds),
      D.recoverCollectionEditTimes(snapshot.records, local.operationLogs, conflictingIds),
      "collection", !(archive.version >= 5), add, rows.collection, held);
    const life = mergeRows(parsed.life, snapshot.lifeRecords, "life", false, add, rows.life, held);
    const savings = mergeSavings(archive.savings, parsed.months, snapshot.savings, rows.savings, add, held);
    const categoryConfig = D.mergeCategoryConfigs(snapshot.collectionCategories, parsed.categoryConfig, records, DEFAULT_COLLECTION_CATEGORIES);
    const categories = new Map(categoryConfig.map(item => [D.categoryKey(item.name), item.name]));
    const originalCategories = new Set(snapshot.collectionCategories.map(item => D.categoryKey(item.name)));
    const explicitCategories = new Set(parsed.categoryConfig.map(item => D.categoryKey(item.name)));
    const seenCategories = new Set();
    for (const { name } of [...parsed.categoryConfig, ...records.map(record => ({ name: record.category }))]) {
      const key = D.categoryKey(name);
      if (!categories.has(key) || seenCategories.has(key) || (!explicitCategories.has(key) && originalCategories.has(key))) continue;
      seenCategories.add(key);
      const canonical = categories.get(key);
      rows.categories.push({ name, status: originalCategories.has(key) ? canonical === name ? "duplicate" : "retained" : "added", detail: canonical === name ? canonical : `归入 ${canonical}` });
    }
    const goodAssets = new Map(), currentAssets = index(local.operationAssets), assets = archive.operationAssets || [];
    for (const [position, asset] of assets.entries()) {
      try { await J.validateAsset(asset); goodAssets.set(asset.id, asset); }
      catch (error) { add("images", idOf(asset) || String(position), "历史图片", error.message); }
      if (assets.length) report(position + 1, assets.length);
    }
    const splitParents = new Set();
    const waitingEvent = (event) => held.has(eventKey(event)) || [...assetIds(event)].some(id => !goodAssets.has(id) && !currentAssets.has(id));
    for (const event of events) if (event.parentId && waitingEvent(event)) splitParents.add(event.parentId);
    const importedEvents = [], allReferences = new Set(), safeReferences = new Set(), pendingReferences = new Set(), assetNames = new Map();
    for (const event of events) {
      const refs = assetIds(event);
      for (const id of refs) {
        allReferences.add(id);
        assetNames.set(id, event.entityName || event.title);
      }
      if (splitParents.has(event.id)) continue;
      const entry = splitParents.has(event.parentId) ? { ...event, parentId: "" } : event;
      if (waitingEvent(event)) {
        const owner = held.get(eventKey(event));
        if ([...refs].every(id => goodAssets.has(id) || currentAssets.has(id)) && owner && editable(owner) && !savedEvents.has(event.id)) {
          (owner.events ||= []).push(entry);
          for (const id of refs) pendingReferences.add(id);
        } else if (!owner) add("logs", event.id, event.title || "历史日志", "对应的历史图片缺失或校验未通过");
        continue;
      }
      rows.logs.push({ name: event.title || "历史日志", status: savedEvents.has(event.id) ? "duplicate" : "added", detail: [event.entityName, event.businessDate || event.occurredAt?.slice(0, 10)].filter(Boolean).join(" · ") });
      if (!savedEvents.has(event.id)) importedEvents.push(entry);
      for (const id of refs) safeReferences.add(id);
    }
    const importedAssets = [], pendingAssets = [];
    for (const [id, asset] of goodAssets) {
      if (allReferences.has(id) && !safeReferences.has(id)) {
        if (pendingReferences.has(id) && !currentAssets.has(id)) pendingAssets.push(asset);
        continue;
      }
      const status = currentAssets.has(id) ? "duplicate" : "added";
      rows.images.push({ name: assetNames.get(id) || "历史图片", status, detail: "历史图片" });
      if (status === "added") importedAssets.push(asset);
    }
    const finalRecords = D.canonicalizeRecordCategories(records.map(I.normalizeRecord), categoryConfig);
    const cover = row => row?.imageUrl || row?.catalogCoverImage || "";
    const knownImages = new Set(local.operationAssets.map(asset => asset.src));
    for (const row of [...snapshot.records, ...snapshot.lifeRecords]) if (cover(row)) knownImages.add(cover(row));
    const countedImages = new Set([...goodAssets.values()].filter(asset => !allReferences.has(asset.id) || safeReferences.has(asset.id)).map(asset => asset.src));
    for (const [section, records] of [["collection", finalRecords], ["life", life]]) {
      for (const row of records) {
        const image = cover(row);
        if (!image || image === cover(baseRows[section].get(idOf(row))) || countedImages.has(image)) continue;
        rows.images.push({ name: row.name, status: knownImages.has(image) ? "duplicate" : "added", detail: section === "collection" ? "收藏封面" : "支出凭证" });
        knownImages.add(image);
        countedImages.add(image);
      }
    }
    const present = {
      collection: Array.isArray(archive) || Object.hasOwn(archive, "records"), life: Object.hasOwn(archive, "lifeRecords"),
      savings: Object.hasOwn(archive, "savings"), categories: parsed.categoryConfig.length > 0 || rows.categories.length > 0,
      logs: Array.isArray(archive.operationLogs) || rawEvents.length > 0, images: Object.hasOwn(archive, "operationAssets"),
    };
    return {
      snapshot: { records: finalRecords, lifeRecords: life, savings, collectionCategories: categoryConfig },
      importedEvents, importedAssets, receipt: {
        id: crypto.randomUUID(), version: 1, name: file.name, size: file.size, at: new Date().toISOString(),
        rows, present, conflicts: [...held.values()], pendingAssets,
        savingsDelta: D.currencyCents(savings.currentBalance) - D.currencyCents(snapshot.savings.currentBalance),
      },
    };
  }

  const collectionFields = [
    ["name", "名称"], ["series", "厂牌 / 系列"], ["category", "分类"], ["purchaseDate", "购买日期", "date"],
    ["price", "总价（留空表示待定）", "money"], ["legacyPaid", "历史已付", "money"],
    ["quantity", "数量", "integer"], ["status", "状态", ["预定中", "已入库", "已卖出"]],
    ["soldDate", "售出日期", "date"], ["soldPrice", "成交价", "money"], ["note", "备注"],
  ];
  const lifeFields = [["name", "名称"], ["category", "分类", ["衣", "食", "住", "行", "玩", "收藏"]], ["date", "支出日期", "date"], ["amount", "支出金额", "money"], ["note", "备注"]];
  const savingsFields = [["month", "月份"], ["salary", "工资", "money"], ["actual", "实际储蓄", "money"], ["confirmed", "确认状态", ["已确认", "未确认"]], ["note", "备注"]];
  const flowFields = [["title", "流水名称"], ["amount", "流水金额", "money"], ["note", "备注"]];
  const field = ([key, label, type = "text"], local, incoming, preferred) => ({
    key, label, type, local: local?.[key], incoming: incoming?.[key], value: preferred?.[key] ?? "",
  });

  function inCollection(row) {
    if (!row) return null;
    return {
      ...I.ensureLedger(row), price: row.pricePending ? null : row.price ?? row.totalPrice ?? 0,
      soldDate: row.soldDate || row.sale?.soldDate || "", quantity: row.quantity ?? 1,
    };
  }

  function conflictView(conflict, snapshot) {
    const { section, key, incoming } = conflict;
    if (!editable(conflict)) return { fields: [], payments: [], auto: false };
    let local, compared = incoming, base, specs, payments = [];
    if (section === "collection") {
      local = inCollection(snapshot.records.find(row => idOf(row) === key));
      compared = inCollection(incoming);
      const localPayments = index(local?.payments || []), incomingPayments = index(compared.payments);
      // Retain invalid fields from the source so the editor can show and correct them.
      if (Array.isArray(incoming.payments)) for (const row of incoming.payments.filter(isObject)) if (row.id) incomingPayments.set(idOf(row), row);
      base = { ...compared, ...(local || {}) };
      if (local && /日期|早于/.test(conflict.reason) && compared.purchaseDate) base.purchaseDate = compared.purchaseDate;
      specs = collectionFields;
      payments = [...new Set([...localPayments.keys(), ...incomingPayments.keys()])].map((id, position) => {
        const before = localPayments.get(id), after = incomingPayments.get(id);
        const selected = before || after;
        return { id, position, local: before, incoming: after, value: selected };
      });
    } else if (section === "life") {
      local = snapshot.lifeRecords.find(row => idOf(row) === key);
      base = { ...local, ...incoming };
      specs = lifeFields;
    } else if (conflict.kind === "flow") {
      base = incoming;
      specs = flowFields;
    } else {
      local = snapshot.savings.months[key];
      const labels = row => row && { ...row, month: key, confirmed: (row.confirmed ?? (row.actual != null && row.actual !== "")) ? "已确认" : "未确认" };
      compared = labels(incoming);
      local = labels(local);
      base = { ...local, ...compared };
      specs = savingsFields;
    }
    const view = { local, compared, base, fields: specs.map(item => field(item, local, compared, base)), payments, auto: false };
    try {
      view.candidate = candidate(conflict, view);
      view.auto = !conflict.decision;
    } catch (error) { view.error = error.message; }
    return view;
  }

  function candidate(conflict, view, form = null) {
    if (!editable(conflict)) throw Error("这条来源记录无法写入，请核对原备份或丢弃此项");
    const result = { ...view.base };
    for (const item of view.fields) {
      const value = String(form?.get(item.key) ?? item.value).trim();
      if (item.type === "money" && value && !D.isCentAmount(value)) throw Error(`${item.label}须使用可精确记录到分的金额`);
      if (item.type === "integer" && value && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) throw Error(`${item.label}须使用有效整数`);
      result[item.key] = ["money", "integer"].includes(item.type) ? value === "" ? null : Number(value) : value;
    }
    if (conflict.section === "collection") {
      const key = conflict.key;
      result.id = key;
      result.name ||= conflict.name;
      result.date = result.purchaseDate;
      result.purchaseDateUnknown = !result.purchaseDate;
      result.pricePending = result.price == null;
      result.legacyPaid ??= 0;
      result.payments = view.payments.flatMap(payment => {
        const { position, value, id } = payment;
        if (form && !form.has(`keep-${position}`)) return [];
        const amount = String(form?.get(`amount-${position}`) ?? value.amount);
        if (!D.isCentAmount(amount)) throw Error("请填写有效的付款金额");
        const selected = form?.get(`source-${position}`) === "incoming" ? payment.incoming : payment.local;
        const entry = { ...(selected || value), id, amount: Number(amount), date: String(form?.get(`date-${position}`) ?? value.date ?? "") };
        if (form && entry.type === "balance") {
          const expected = String(form.get(`expected-${position}`) ?? "").trim();
          if (expected && (!D.isCentAmount(expected) || Number(expected) < 0)) throw Error("请填写有效的应补金额");
          entry.explanation = String(form.get(`explanation-${position}`) || "").trim().slice(0, 800);
          entry.expectedDueAmount = expected ? Number(expected) : null;
          entry.excessAmount = expected ? Math.max(0, I.cents(entry.amount) - I.cents(expected)) / 100 : 0;
        }
        if (id === `initial-${key}` && result.purchaseDate && ["deposit", "purchase"].includes(entry.type)) entry.date = result.purchaseDate;
        return [entry];
      });
      result.paymentLedgerVersion = 1;
      result.paid = I.paidCents(result) / 100;
      if (result.status === "已卖出") {
        if (!I.dateValue(result.soldDate) || result.soldDate > I.today() || result.purchaseDate && result.soldDate < result.purchaseDate
          || result.sale?.listedDate && result.soldDate < result.sale.listedDate) throw Error("请核对实际售出日期");
        if (result.soldPrice == null) throw Error("请填写成交价");
        result.sale = { ...result.sale, status: "sold", soldDate: result.soldDate };
      } else if (result.sale?.status === "sold") result.sale = null;
      if (!isValidImportedRecord(result)) throw Error("请核对日期、累计实付和总价后再保存");
      return I.normalizeRecord(I.repairPaymentCompletionDate(result));
    }
    if (conflict.section === "life") {
      const record = { ...result, id: conflict.key };
      if (!isValidImportedExpense(record)) throw Error("请选择有效的支出分类、日期和金额");
      return record;
    }
    if (conflict.kind === "flow") {
      if (result.amount == null || result.amount === 0) throw Error("请填写非零的流水金额");
      const id = result.id || `import-${conflict.id}`;
      return { ...result, id, operationId: result.operationId || id };
    }
    if (!monthKey(result.month)) throw Error("请填写有效月份，例如 2026-12");
    if (result.salary == null || result.salary < 0) throw Error("请填写有效的工资金额");
    return { ...result, confirmed: result.confirmed === "已确认" };
  }

  function resolve(saved, conflict, value, discard) {
    const receipt = structuredClone(saved.receipt);
    const entry = receipt.conflicts.find(row => row.id === conflict.id && row.status === "pending");
    if (!entry) throw Error("这条冲突已处理，请查看最新结果");
    const snapshot = saved.snapshot;
    const oldBalance = D.currencyCents(snapshot.savings.currentBalance);
    const now = new Date().toISOString();
    const recorded = !discard;
    const importedEvents = [], importedAssets = [];
    if (recorded) {
      let row;
      if (entry.section === "collection" || entry.section === "life") {
        const field = entry.section === "collection" ? "records" : "lifeRecords";
        const before = snapshot[field].find(item => idOf(item) === entry.key);
        let record = { ...value, updatedAt: now };
        if (field === "records") {
          snapshot.collectionCategories = D.ensureCategoryConfig(snapshot.collectionCategories, record.category).categories;
          [record] = D.canonicalizeRecordCategories([record], snapshot.collectionCategories);
          record = D.trackCollectionEdit(record, before);
        }
        snapshot[field] = before ? snapshot[field].map(item => idOf(item) === entry.key ? record : item) : [record, ...snapshot[field]];
        row = describe(entry.section, entry.incoming, before, record);
      } else if (entry.kind === "flow") {
        const existing = snapshot.savings.transactions.find(item => idOf(item) === idOf(value) || item.operationId === value.operationId);
        if (existing && Number(existing.amount) !== value.amount) throw Error("本机已有同编号的储蓄流水，请核对后保留原记录");
        if (!existing) {
          snapshot.savings.currentBalance = D.validateSavingsChange(snapshot.savings.currentBalance, value.amount);
          snapshot.savings.transactions.push({ ...value, createdAt: value.createdAt || now });
        }
        row = { name: value.title || entry.name, status: existing ? "duplicate" : "added", detail: money(value.amount) };
      } else {
        const { month, ...rest } = value;
        const before = snapshot.savings.months[month];
        const updated = { ...rest, confirmedAt: value.confirmed ? now : "" };
        const logs = month === entry.key ? entry.savingsLogs || [] : [];
        snapshot.savings = D.mergeSavingsData(snapshot.savings, { months: { [month]: updated }, logs }, now, { force: true }).savings;
        row = savingsRow(month, before, updated, updated);
      }
      receipt.rows[entry.section].push(row);
      const existing = index(saved.operationLogs), savedAssets = index(saved.operationAssets), refs = new Set();
      for (const event of entry.events || []) {
        if (existing.has(event.id)) continue;
        if (entry.section === "savings" && entry.kind !== "flow" && value.month !== entry.key) continue;
        if (entry.section === "collection" && event.id.startsWith(`payment:${entry.key}:`)) {
          const payment = value.payments.find(payment => payment.id === event.id.slice(`payment:${entry.key}:`.length));
          if (!payment || event.amountCents !== -I.cents(payment.amount) || event.businessDate && event.businessDate !== payment.date) continue;
        }
        importedEvents.push(event);
        receipt.rows.logs.push({ name: event.title || "历史日志", status: "added", detail: event.businessDate || "" });
        for (const id of assetIds(event)) refs.add(id);
      }
      for (const asset of receipt.pendingAssets) {
        if (refs.has(asset.id) && !savedAssets.has(asset.id)) {
          importedAssets.push(asset);
          receipt.rows.images.push({ name: entry.name, status: "added", detail: "历史图片" });
        }
      }
    }
    receipt.conflicts = receipt.conflicts.map(item => item !== entry ? item : {
      id: item.id, section: item.section, key: item.key, name: item.name, reason: item.reason, status: discard ? "discarded" : "resolved",
    });
    const stillNeeded = new Set(receipt.conflicts.flatMap(item => (item.events || []).flatMap(event => [...assetIds(event)])));
    receipt.pendingAssets = receipt.pendingAssets.filter(asset => stillNeeded.has(asset.id));
    receipt.savingsDelta += D.currencyCents(snapshot.savings.currentBalance) - oldBalance;
    receipt.version++;
    return { receipt, snapshot, importedEvents, importedAssets };
  }

  scope.MiniImportData = { sections, editable, display, plan, conflictView, candidate, resolve };
})(window);
