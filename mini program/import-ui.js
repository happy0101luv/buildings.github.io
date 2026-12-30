(function (scope) {
  "use strict";

  const data = scope.MiniImportData;
  const buyerData = scope.MiniBuyerBackup;
  const outcomes = { added: "新增", updated: "更新", deleted: "已删除", duplicate: "重复", retained: "保留本机", pending: "待处理", discarded: "已丢弃" };
  const known = Object.keys(data.sections);
  const visibleCount = new Map();
  const staleDrafts = new WeakMap();
  let run = null;
  let result = null;
  let index = [];
  let openingResult = "";
  let review = null;
  let selected = "";
  let variant = 0;
  let processing = false;
  let editMode = false;
  let reviewError = "";

  const e = value => escapeHtml(value ?? "");
  const pathId = () => new URLSearchParams(location.hash.split("?")[1] || "").get("id") || "";
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const formatSize = bytes => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
  const usable = () => run && !["done", "failed", "cancelled"].includes(run.stage);

  async function loadIndex() {
    index = (await operationStore.getState("import-results"))?.entries || [];
  }

  function profileLinks() {
    if (!index.length) return "";
    const [latest, ...previous] = index;
    const rolledBack = item => (item.restoreEpoch || 0) < operationStore.restoreEpoch ? " · 待重新校验" : "";
    const pending = previous.filter(item => item.pending);
    const completed = previous.filter(item => !item.pending);
    const older = item => `<button type="button" data-import-result="${e(item.id)}">${e(item.name)} · ${item.pending ? `${item.pending} 项待处理` : "已完成"}${rolledBack(item)}</button>`;
    return `<div class="backup-import-links"><button type="button" data-import-result="${e(latest.id)}">上次导入结果${latest.pending ? ` · ${latest.pending} 项待处理` : ""}${rolledBack(latest)}</button>
      ${pending.map(older).join("")}
      ${completed.length ? `<details class="backup-import-archive"><summary>更早的导入结果</summary><div>${completed.map(older).join("")}</div></details>` : ""}</div>`;
  }

  function repaint() {
    if (["import-result", "import-conflicts"].includes(state.route)) render();
  }

  function setStage(job, stage, text, done = 0, total = 0) {
    Object.assign(job, { stage, text, done, total });
    const root = content.querySelector("#importProgress");
    if (!root || job !== run) return;
    root.querySelector("strong").textContent = text;
    const bar = root.querySelector("progress");
    if (total > 0) {
      bar.max = total;
      bar.value = done;
    } else bar.removeAttribute("value");
    root.querySelector("[data-import-progress-label]").textContent = total && stage === "reading"
      ? `${formatSize(done)} / ${formatSize(total)} · ${Math.floor(done * 100 / total)}%`
      : total ? `${done} / ${total}` : "";
    const cancel = root.querySelector("[data-import-cancel]");
    if (cancel) cancel.disabled = stage === "saving";
  }

  function readFile(job) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      job.reader = reader;
      reader.onprogress = event => setStage(job, "reading", "正在读取文件", event.loaded, event.total || job.file.size);
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("读取文件失败，请重新选择文件"));
      reader.onabort = () => reject(Error("已取消导入"));
      reader.readAsArrayBuffer(job.file);
    });
  }

  function checkCancelled(job) {
    if (job.cancelled) throw Error("已取消导入");
  }

  function cancelImport(job) {
    job.cancelled = true;
    job.reader?.abort();
    job.finishPreview?.();
    job.stage = "cancelled";
    job.file = null;
  }

  function parseBackup(bytes) {
    const bom = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
    const encoding = bom[0] === 0xff && bom[1] === 0xfe ? "utf-16le" : bom[0] === 0xfe && bom[1] === 0xff ? "utf-16be" : "utf-8";
    return JSON.parse(new TextDecoder(encoding).decode(bytes));
  }

  async function backupFingerprint(bytes) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function syncImportedSnapshot(current) {
    if (current.revision <= operationStore.revision || operationSaving) return;
    operationStore.adopt(current);
    applyBusinessSnapshot(operationStore.snapshot);
    refreshBusinessViews();
  }

  async function matchImport(job, id = "") {
    await loadIndex();
    checkCancelled(job);
    const fingerprints = [job.fingerprint, job.rawFingerprint].filter(Boolean);
    const matches = index.filter(item => id ? item.id === id
      : fingerprints.includes(item.fingerprint) || fingerprints.includes(item.rawFingerprint));
    if (!matches.length) return null;
    const match = matches.find(item => item.pending > 0) || matches[0];
    const saved = await operationStore.readImportSession(match.id);
    checkCancelled(job);
    if (!saved.receipt) return null;
    const rolledBack = (saved.receipt.restoreEpoch || 0) < (saved.restoreEpoch || 0);
    if (!rolledBack && !saved.receipt.conflicts.some(item => item.status === "pending")) return null;
    syncImportedSnapshot(saved);
    return { receipt: saved.receipt, rolledBack, needsReplan: saved.receipt.conflicts.some(item =>
      data.isMergedSavingsConflict(item) || data.isStaleLinkedCorrection(item, saved.snapshot)) };
  }

  function openPendingImport(job, match) {
    if (!match || match.rolledBack || match.needsReplan) return false;
    result = match.receipt;
    const route = `#/import-result?id=${encodeURIComponent(result.id)}`;
    job.stage = "done";
    job.file = null;
    if (state.route === "import-result" && !pathId()) {
      history.replaceState(history.state, "", route);
      repaint();
    } else if (state.route === "profile") render();
    showToast("这份备份已有待处理的导入，已保留原批次");
    return true;
  }

  async function readRecoveryHistory(archive, local, job) {
    if (archive.recoveryHistory == null) return { backups: [], assets: [] };
    if (!Array.isArray(archive.recoveryHistory) || archive.recoveryHistory.length > 15) throw Error("历史版本列表无效");
    const backups = [], assets = new Map();
    const known = new Set(local.operationAssets.map(asset => asset.id));
    for (const entry of archive.recoveryHistory) {
      checkCancelled(job);
      const createdAt = Date.parse(entry?.createdAt);
      const source = entry?.snapshot;
      if (!Number.isFinite(createdAt) || !Array.isArray(source?.records) || !Array.isArray(source.lifeRecords)) throw Error("备份包含无效历史版本");
      const records = source.records.map(repairBackupRecord);
      if (!records.every(isValidImportedRecord) || !source.lifeRecords.every(isValidImportedExpense)) throw Error("历史版本包含无法恢复的账目");
      MiniProgramData.validateSavingsAmounts(source.savings);
      const categories = MiniProgramData.normalizeCategoryConfig(source.collectionCategories, records, DEFAULT_COLLECTION_CATEGORIES);
      let orders;
      if (Object.hasOwn(source, "buyerOrders")) {
        const input = await buyerData.read({ buyerOrders: source.buyerOrders, operationAssets: archive.operationAssets }, [...local.operationAssets, ...assets.values()]);
        orders = input.orders;
        for (const [id, asset] of input.assets) if (!known.has(id)) assets.set(id, asset);
      }
      const snapshot = collectionLedger.migrateSnapshot({ collectionLedgerVersion: source.collectionLedgerVersion,
        records: MiniProgramData.canonicalizeRecordCategories(records, categories), lifeRecords: source.lifeRecords,
        collectionCategories: categories, savings: MiniProgramData.normalizeSavingsData(source.savings),
        ...(orders ? { buyerOrders: orders } : {}) });
      const id = await backupFingerprint(new TextEncoder().encode(scope.MiniOperation.stable(snapshot)));
      backups.push({ id: `portable:${id}`, createdAt: new Date(createdAt).toISOString(), snapshot, imported: true });
    }
    return { backups, assets: [...assets.values()] };
  }

  async function runImport(file) {
    const job = { file, name: file.name, size: file.size, stage: "reading", text: "正在读取文件", done: 0, total: file.size };
    run = job;
    review = null;
    if (state.route !== "import-result" || pathId()) navigate("import-result");
    else repaint();
    await pause();
    try {
      checkCancelled(job);
      let bytes = await readFile(job);
      job.reader = null;
      checkCancelled(job);
      setStage(job, "checking", "文件已读取，正在校验与比对");
      await pause();
      let archive;
      try { archive = parseBackup(bytes); }
      catch { throw Error("无法读取 JSON 备份，请检查文件是否完整"); }
      job.rawFingerprint = await backupFingerprint(bytes);
      bytes = null;
      job.fingerprint = await backupFingerprint(new TextEncoder().encode(scope.MiniOperation.stable(archive)));
      checkCancelled(job);
      const existing = await matchImport(job);
      if (openPendingImport(job, existing)) return;
      const local = await operationStore.archive({ includeRecoveredCovers: true });
      if (local.revision !== operationStore.revision) throw Object.assign(Error("其他页面已更新资料，请刷新后再保存；本次导入未提交"), { code: "STALE_REVISION" });
      const recovery = await readRecoveryHistory(archive, local, job);
      let buyerInput, buyerEntries;
      if (buyerData.hasOrders(archive)) {
        buyerInput = await buyerData.read(archive, local.operationAssets, (done, total) => {
          checkCancelled(job);
          setStage(job, "checking", "正在核对买手订单与小票", done, total);
        });
        if (archive.redactedBuyerContact === true) {
          const orders = new Map((local.snapshot.buyerOrders ?? []).map(order => [order.id, order]));
          for (const order of buyerInput.orders) {
            const existing = orders.get(order.id);
            if (!existing) continue;
            for (const key of ["buyer", "recipient", "phone", "address", "tracking", "note", "history", "photos"]) order[key] = existing[key];
          }
        }
        buyerEntries = buyerData.preview(buyerInput, local.snapshot);
        if (buyerData.isBuyer(archive)) archive = { operationLogs: buyerInput.events };
        else archive = { ...archive, operationAssets: (archive.operationAssets ?? []).filter(asset => !buyerData.isReceipt(asset)) };
        job.buyerEntries = buyerEntries;
        job.buyerLimit = 20;
        job.stage = "buyer-preview";
        await new Promise(resolve => { job.finishPreview = resolve; repaint(); });
        job.finishPreview = null;
        checkCancelled(job);
      }
      const planned = await data.plan(archive, local, { name: job.name, size: job.size, fingerprint: job.fingerprint, rawFingerprint: job.rawFingerprint }, (done, total) => {
        checkCancelled(job);
        setStage(job, "checking", "正在校验历史图片", done, total);
      }, existing?.receipt);
      if (buyerInput) buyerData.apply(buyerInput, buyerEntries, planned);
      checkCancelled(job);
      job.pending = planned.receipt.conflicts.map(({ name, section, reason }) => ({ name, section, reason }));
      Object.assign(job, { stage: "preview", text: "校验完成，准备保存无冲突记录", total: 0 });
      repaint();
      await pause();
      checkCancelled(job);
      setStage(job, "saving", "正在保存无冲突记录");
      if (local.revision !== operationStore.revision) throw Error("本机数据已变化，请重新导入");
      await persistBusiness(planned.snapshot, "合并导入", {
        mode: "import", importedEvents: planned.importedEvents, importedAssets: [...planned.importedAssets, ...recovery.assets],
        importedBackups: recovery.backups, importResult: planned.receipt,
      });
      result = planned.receipt;
      job.stage = "done";
      job.file = null;
      refreshBusinessViews();
      // The previous snapshot is already protected in IndexedDB. Retain the download for portability.
      try {
        downloadArchive(await buildDataArchiveFrom(local), `hangar07-auto-backup-before-import-${new Date().toISOString().replaceAll(":", "-").slice(0, 19)}.json`);
      } catch {}
      await loadIndex().catch(() => {});
      if (state.route === "import-result" && !pathId()) {
        history.replaceState(history.state, "", `#/import-result?id=${encodeURIComponent(result.id)}`);
        repaint();
      } else if (state.route === "profile") render();
      const pending = result.conflicts[0];
      showToast(pending ? `待处理 · ${pending.reason}` : `合并完成${recovery.backups.length ? ` · 已保存 ${recovery.backups.length} 个历史版本` : ""}`);
    } catch (error) {
      if (job.cancelled) job.stage = "cancelled";
      else {
        if (["DUPLICATE_PENDING_IMPORT", "STALE_REVISION"].includes(error.code) && job.fingerprint
          && openPendingImport(job, await matchImport(job, error.importId).catch(() => null))) return;
        job.stage = "failed";
        job.error = error.message || "读取或保存失败";
        showToast(`导入失败 · ${job.error}`);
      }
      repaint();
    }
  }

  async function start(file) {
    if (!file || usable() || operationSaving) return;
    const confirmed = await WorkspaceDialog.confirm({
      title: "合并导入备份",
      detail: `${file.name}（${formatSize(file.size)}）`,
      message: "导入前会保留本机版本。无冲突的记录会合并到本机，有冲突的记录留待处理。",
      confirmText: "开始导入",
    });
    if (!confirmed || usable() || operationSaving) return;
    return runImport(file);
  }

  function refreshBusinessViews() {
    state.failedCovers.clear();
    state.coverRetries.clear();
    state.selectedYear = state.records.length ? "all" : businessYear();
    state.lifeYear = state.lifeRecords.length || state.buyerOrders?.length ? "all" : businessYear();
  }

  function details(rows) {
    return `<table class="import-table"><thead><tr><th scope="col">记录</th><th scope="col">结果</th><th scope="col">具体变化</th></tr></thead><tbody>
      ${rows.map(row => `<tr><th scope="row">${e(row.name)}</th><td><span class="import-status ${row.status}">${outcomes[row.status]}</span></td>
        <td>${e(row.detail)}${row.changes?.length ? `<details><summary>前后对照</summary>
          <dl>${row.changes.map(change => `<div><dt>${e(change.field)}</dt><dd>${e(change.before)} → ${e(change.after)}</dd></div>`).join("")}</dl></details>` : ""}</td></tr>`).join("")}
    </tbody></table>`;
  }

  function conflictsTable(conflicts, choose = false) {
    return `<table class="import-table"><thead><tr><th scope="col">分类</th><th scope="col">记录</th><th scope="col">冲突原因</th></tr></thead><tbody>
      ${conflicts.map(item => `<tr><td>${data.sections[item.section]}</td><th scope="row">${choose
        ? `<button class="import-link" type="button" data-import-review="${e(item.id)}">${e(item.name)}</button>` : e(item.name)}</th><td>${e(item.reason)}</td></tr>`).join("")}
    </tbody></table>`;
  }

  function summaryFor(receipt, name) {
    const counts = { added: 0, updated: 0, deleted: 0, duplicate: 0, retained: 0, pending: 0, discarded: 0 };
    for (const row of receipt.rows[name] || []) counts[row.status]++;
    for (const item of receipt.conflicts) if (item.section === name && item.status !== "resolved") counts[item.status]++;
    return counts;
  }

  function buyerTotalsText(totals) {
    return `新增 ${totals.added} 单 · 更新 ${totals.updated} 单 · 重复 ${totals.duplicate} 单 · 保留本机 ${totals.retained} 单 · ${totals.photos} 张小票。` +
      `本次新增或更新的 ${totals.posted} 笔已结算订单，支出 ${ledgerMoney(totals.expense)}，收入 ${ledgerMoney(totals.income)}，盈利 ${ledgerMoney(totals.profit)}。${totals.pending} 笔保留订单进度或待核对。`;
  }

  function buyerChanges(before, order) {
    const first = buyerData.logFields(before), second = buyerData.logFields(order);
    const fields = new Set([...Object.keys(first), ...Object.keys(second)]);
    const hidden = new Set(["小票资料", "关联原账单", "备注", "买家", "运单号", "手机号", "收货地址", "收件人", "原藏品编号"]);
    const value = item => item == null || item === "" ? "未填" : typeof item === "boolean" ? (item ? "是" : "否")
      : buyerData.channels[item] || buyerData.modes[item] || String(item);
    const rows = [...fields].filter(field => !hidden.has(field) && !MiniOperation.equal(first[field], second[field]))
      .map(field => `<li>${e(field)}　${e(value(first[field]))} → ${e(value(second[field]))}</li>`);
    if (["recipient", "buyer", "phone", "address", "tracking", "history", "note"].some(key => !MiniOperation.equal(before[key], order[key]))) rows.push("<li>买家资料、物流信息或备注有变化，内容已隐藏</li>");
    if (!MiniOperation.equal(before.photos, order.photos)) rows.push("<li>购入小票有变化</li>");
    if (!MiniOperation.equal(before.collectionId, order.collectionId)) rows.push("<li>关联藏品有变化</li>");
    return `<details><summary>查看差异 · 本机 → 备份</summary><ul>${rows.join("") || "<li>订单附加资料有变化</li>"}</ul></details>`;
  }

  function buyerPreview(entry, index) {
    const { order, before, overlaps } = entry;
    const facts = buyerData.summary(order);
    const values = row => `支出 ${row.expense == null ? "待核对" : ledgerMoney(row.expense)} · ${row.needsReceipt ? "预计收入" : "收入"} ${row.receipt == null ? "待核对" : ledgerMoney(row.receipt)} · 结算日期 ${row.posted ? row.settledDate : "待核对"}`;
    return `<div class="import-block buyer-import-item" data-buyer-preview-row="${index}"><h3>${e(order.name)}</h3><p>${e(values(facts))} · ${order.photos.length} 张小票</p>
      ${before && !entry.same ? `<p>本机版 ${e(values(buyerData.summary(before)))}</p>${buyerChanges(before, order)}<label><input type="checkbox" data-buyer-use ${entry.useIncoming ? "checked" : ""}> 采用备份版本</label>` : `<p>${before ? "已有相同订单" : "新增订单"} · ${e(facts.status)}</p>`}
      ${facts.needsReceipt ? `<label><input type="checkbox" data-buyer-confirm-receipt ${entry.confirmReceipt ? "checked" : ""}> 我已核对，按备份的净到账金额入账</label>` : ""}
      ${overlaps.length ? `<p>可能重复的原账单</p>${overlaps.map(row => `<label><input type="checkbox" data-buyer-link="${e(row.id)}" ${entry.selectedLinks.includes(row.id) ? "checked" : ""}> ${e(`${row.label} ${row.date} ${ledgerMoney(row.cents)}`)}</label>`).join("")}
        <label>重复核对 <select data-buyer-overlap><option value="">暂缓争议款项入账</option><option value="link" ${entry.resolveOverlap === "link" ? "selected" : ""}>关联已选账单，重复收付只计一次</option><option value="separate" ${entry.resolveOverlap === "separate" ? "selected" : ""}>确认是独立订单</option></select></label>` : ""}</div>`;
  }

  function savingsReceiptSummary(receipt) {
    const impact = receipt.savingsImpact;
    if (!impact) return "";
    const { before, after, monthly } = impact;
    const outside = after - before - receipt.savingsDelta;
    const change = cents => (cents > 0 ? "+" : "") + savingsMoney(cents / 100);
    return `<dl class="import-balance" aria-label="本次导入的存款变化">
      <div><dt>导入前存款</dt><dd>${savingsMoney(before / 100)}</dd></div>
      <div><dt>月度储蓄变动</dt><dd>${change(monthly)}</dd></div>
      <div><dt>期初与手动调整</dt><dd>${change(receipt.savingsDelta - monthly)}</dd></div>
      ${outside ? `<div><dt>核对期间其他变动</dt><dd>${change(outside)}</dd></div>` : ""}
      <div><dt>导入后存款</dt><dd>${savingsMoney(after / 100)}</dd></div>
    </dl>`;
  }

  function resultView() {
    const id = pathId();
    if (!id && run && run.stage !== "done") {
      if (run.stage === "buyer-preview") {
        const visible = run.buyerEntries.slice(0, run.buyerLimit);
        return `<section class="page import-page" id="importPage"><h2>买手备份导入预览</h2><p>${e(run.name)} · ${run.buyerEntries.length} 笔订单</p>
          <p id="buyerImportTotals" class="import-block" role="status">${e(buyerTotalsText(buyerData.totals(run.buyerEntries)))}</p>
          <div class="import-actions"><button type="button" class="import-primary" data-buyer-import-confirm>确认导入</button><button type="button" data-import-cancel>取消导入</button></div>
          ${visible.map(buyerPreview).join("")}${visible.length < run.buyerEntries.length ? '<button type="button" data-buyer-import-more>显示更多订单</button>' : ""}</section>`;
      }
      if (run.stage === "failed" || run.stage === "cancelled") {
        return `<section class="page import-page" id="importPage"><h2>${run.stage === "failed" ? "导入失败" : "已取消导入"}</h2><p>${e(run.error || run.name)}</p><p>本次导入未写入数据。</p>
          <div class="import-actions">${run.stage === "failed" ? '<button type="button" data-import-retry>重试此文件</button>' : ""}<button type="button" data-go="profile">返回资料保险箱</button></div></section>`;
      }
      const label = run.total && run.stage === "reading" ? `${formatSize(run.done)} / ${formatSize(run.total)} · ${Math.floor(run.done * 100 / run.total)}%` : "";
      return `<section class="page import-page" id="importPage"><div id="importProgress" class="import-block" aria-live="polite"><h2>${e(run.name)}</h2>
        <strong>${e(run.text)}</strong><progress aria-label="导入进度" ${run.total ? `max="${run.total}" value="${run.done}"` : ""}></progress>
        <span data-import-progress-label>${e(label)}</span><div class="import-actions"><button type="button" data-import-cancel ${run.stage === "saving" ? "disabled" : ""}>取消导入</button></div></div>
        ${run.pending?.length ? `<section class="import-block"><h3>发现的冲突</h3>${conflictsTable(run.pending.slice(0, 20))}</section>` : ""}</section>`;
    }
    if (!id || result?.id !== id) return `<section class="page import-page" id="importPage"><p>${id ? "正在读取导入结果…" : "暂无这次导入的结果"}</p><button type="button" data-go="profile">返回资料保险箱</button></section>`;
    const pending = result.conflicts.filter(row => row.status === "pending");
    const rolledBack = (result.restoreEpoch || 0) < operationStore.restoreEpoch;
    const legacyReceipts = result.legacyReceipts || [];
    const legacyLimit = visibleCount.get("legacy-receipts") || 20;
    const voucherWarning = rolledBack ? "" : voucherNotices(result);
    const hasWrites = legacyReceipts.length > 0 || known.some(section => (result.rows[section] || []).some(row => ["added", "updated", "deleted"].includes(row.status)));
    const blocks = known.map(section => {
      const entries = result.rows[section] || [];
      const rows = entries.filter(row => !["duplicate", "retained"].includes(row.status));
      const skipped = entries.filter(row => ["duplicate", "retained"].includes(row.status));
      const discarded = result.conflicts.filter(item => item.section === section && item.status === "discarded").map(item => ({ name: item.name, status: "discarded", detail: item.reason }));
      const limit = visibleCount.get(section) || 20;
      const hasSource = result.present[section] || entries.length || result.conflicts.some(item => item.section === section);
      return `<section class="import-block" id="import-section-${section}"><h3>${data.sections[section]}</h3>
        ${section === "savings" && !rolledBack ? savingsReceiptSummary(result) : ""}
        ${rows.length ? details(rows.slice(0, limit)) : `<p>${hasSource ? "本组暂无已新增或更新的记录" : "文件未包含"}</p>`}
        ${rows.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${rows.length}）</button>` : ""}
        ${skipped.length ? `<details><summary>重复或保留本机（${skipped.length}）</summary>${details(skipped.slice(0, limit))}
          ${skipped.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${skipped.length}）</button>` : ""}</details>` : ""}
        ${discarded.length ? `<details><summary>已丢弃（${discarded.length}）</summary>${details(discarded.slice(0, limit))}
          ${discarded.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${discarded.length}）</button>` : ""}</details>` : ""}</section>`;
    }).join("");
    const title = rolledBack ? "导入结果待重新校验" : pending.length ? hasWrites ? "无冲突记录已导入" : "有待处理的冲突" : "导入完成";
    return `<section class="page import-page" id="importPage"><h2>${title}</h2><p>${e(result.name)}${pending.length ? ` · ${pending.length} 项待处理` : hasWrites ? "" : " · 本机数据无变化"}</p>
      ${rolledBack ? '<div class="import-block"><p>本机资料已整体变更。重新选择备份后，将按当前数据重新核对。</p><button type="button" class="import-link" data-import-reselect>重新选择备份</button></div>' : ""}
      ${legacyReceipts.length ? `<section class="import-block" id="importLegacyReceipts"><details>
        <summary>${legacyReceipts.length} 笔历史售出待核对</summary>
        <dl class="import-legacy-receipts">${legacyReceipts.slice(0, legacyLimit).map(row => `<div><dt>${e(row.name)}</dt><dd>¥${formatMoney(row.amountCents / 100)}<small>成交参考 · 未计入实收</small></dd></div>`).join("")}</dl>
        ${legacyReceipts.length > legacyLimit ? `<button type="button" class="import-link" data-import-more="legacy-receipts">展开更多（${legacyLimit} / ${legacyReceipts.length}）</button>` : ""}
      </details></section>` : ""}
      ${voucherWarning}
      ${result.buyerSummary ? `<p class="import-block">${e(buyerTotalsText(result.buyerSummary))}</p><div class="import-actions"><button type="button" data-go="buyer-orders">查看买手订单</button></div>` : ""}
      ${blocks}
      ${pending.length ? `<section class="import-block"><h3>待处理冲突</h3>${conflictsTable(pending.slice(0, visibleCount.get("conflicts") || 20), !rolledBack)}
        ${pending.length > (visibleCount.get("conflicts") || 20) ? '<button class="import-link" type="button" data-import-more="conflicts">展开更多冲突</button>' : ""}</section>` : ""}
      <section class="import-block"><h3>本次导入汇总</h3><table class="import-table import-summary"><thead><tr><th scope="col">大类</th><th scope="col">新增</th><th scope="col">更新</th><th scope="col">删除</th><th scope="col">跳过</th><th scope="col">待处理</th><th scope="col">已丢弃</th></tr></thead><tbody>
        ${known.map(section => {
          const count = summaryFor(result, section);
          return `<tr><th scope="row"><button class="import-link" type="button" data-import-jump="${section}">${data.sections[section]}</button></th><td>${count.added}</td><td>${count.updated}</td><td>${count.deleted}</td><td>${count.duplicate + count.retained}</td><td>${count.pending}</td><td>${count.discarded}</td></tr>`;
        }).join("")}</tbody></table>
        <p>本机储蓄入账 ${result.savingsDelta < 0 ? "-" : "+"}¥${(Math.abs(result.savingsDelta) / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2 })}</p>
      </section><div class="import-actions">${pending.length && !rolledBack ? '<button type="button" data-import-review="" class="import-primary">处理冲突</button>' : ""}
        <button type="button" data-go="profile">${pending.length ? "稍后处理" : "返回资料保险箱"}</button></div></section>`;
  }

  function voucherNotices(receipt) {
    if (!receipt.linkedVoucherIds?.length) return "";
    const pending = new Set(receipt.conflicts.filter(row => row.section === "life" && row.status !== "resolved").map(row => row.key));
    const ids = new Set(receipt.linkedVoucherIds);
    const vouchers = state.lifeRecords.filter(row => ids.has(String(row.id)) && !pending.has(String(row.id))
      && row.category === "收藏" && row.collectionPaymentRef);
    if (!vouchers.length) return "";
    const ledger = scope.MiniCollectionLedger;
    const payments = ledger.paymentAssociations(state.records.flatMap(ledger.paymentRows).concat(buyerData.paymentRows(state.buyerOrders)));
    const differences = vouchers.flatMap(row => {
      const payment = payments.get(row.collectionPaymentRef);
      const issue = data.voucherPaymentReview(row, payment);
      return issue ? [{ row, payment, issue }] : [];
    });
    const notice = (id, rows, title, description, details) => {
      if (!rows.length) return "";
      const limit = visibleCount.get(id) || 20;
      return `<section class="import-block" id="${id}"><details open>
        <summary>${rows.length} 笔${title}</summary><p>${description}</p>
        <ul>${rows.slice(0, limit).map(entry => `<li><button type="button" class="import-link" data-import-voucher="${e(entry.row.id)}">核对 ${e(entry.row.name)}</button>
          <div>${details(entry)}</div></li>`).join("")}</ul>
        ${rows.length > limit ? `<button type="button" class="import-link" data-import-more="${id}">展开更多（${limit} / ${rows.length}）</button>` : ""}
        </details></section>`;
    };
    const amount = notice("importVoucherMismatches", differences.filter(entry => entry.issue !== "period"), "关联凭证待核对",
      "点开凭证核对金额或修改关联。", ({ row, payment }) => `凭证金额 ¥${formatMoney(row.amount)} · ${payment ? `收藏付款金额 ¥${formatMoney(-payment.cents / 100)}` : "原收藏付款无法找到"}`);
    const period = notice("importCrossPeriodVouchers", differences.filter(entry => entry.issue === "period"), "关联凭证跨期入账",
      "这些凭证按收藏付款日期统计。点开凭证可以核对或修改关联。",
      ({ row, payment }) => `凭证日期 ${e(ledgerDate(row.date))} · 收藏付款日期 ${payment.dates.map(date => e(ledgerDate(date))).join("、")}`);
    return amount + period;
  }

  const cell = value => e(value == null || value === "" ? "未填写" : value);

  function draftKey(batchId, conflictId) {
    return `wanwu-import-draft:${batchId}:${conflictId}`;
  }

  function loadDraft(batchId, conflictId) {
    try { return JSON.parse(sessionStorage.getItem(draftKey(batchId, conflictId))) || { variant: 0, forms: {} }; }
    catch { return { variant: 0, forms: {} }; }
  }

  function draftValue(input) {
    return input.type === "checkbox" ? input.checked : input.value;
  }

  function draftContext(view, name) {
    const field = view.fields.find(item => item.key === name);
    if (field && name === "month") return [field.label, field.incoming];
    if (field) return [field.label, field.local, field.incoming, field.value];
    if (name === "confirm-same-sale" && view.saleMatch) {
      const { key, local, incoming } = view.saleMatch;
      return ["同一笔成交", key, local, incoming];
    }
    const choice = view.sourceChoices?.find(item => `source-${item.field}` === name);
    if (choice) return [choice.label, choice.labels.map(label => choice.local[label]), choice.labels.map(label => choice.incoming[label])];
    if (name === "source-merchant-refund" && view.merchantRefundGroup) {
      const { local, incoming } = view.merchantRefundGroup;
      return ["商家退款", local, incoming];
    }
    const refundGroup = /^source-buyer-refund-(\d+)$/.exec(name);
    if (refundGroup) {
      const group = view.buyerRefundGroups[Number(refundGroup[1])];
      if (group) return ["买家退款", group.key, group.local, group.incoming];
    }
    const receiptGroup = /^source-receipt-(\d+)$/.exec(name);
    if (receiptGroup) {
      const group = view.receiptGroups[Number(receiptGroup[1])];
      if (group) return ["售出到账", group.key, group.local, group.incoming];
    }
    const dateGroup = /^source-preorder-date-(\d+)$/.exec(name);
    if (dateGroup) {
      const group = view.preorderDateGroups[Number(dateGroup[1])];
      if (group) return [preorderDateLabel(group), group.key, group.local, group.incoming];
    }
    if (name === "coverSource" && view.coverChoice) {
      const { label, local, incoming } = view.coverChoice;
      const assets = row => row && [row.imageUrl, row.catalogCoverImage, row.coverRemoved];
      return [label || "封面", assets(local), assets(incoming)];
    }
    const match = /^(?:keep|date|amount|expected|explanation|source)-(\d+)$/.exec(name);
    const payment = match && view.payments[Number(match[1])];
    return payment && [`付款 ${payment.id}`, payment.local, payment.incoming];
  }

  function storeDraft(form = null, names = []) {
    const entry = activeConflict();
    if (!entry) return;
    const key = draftKey(pathId(), entry.id);
    const saved = loadDraft(pathId(), entry.id);
    saved.variant = variant;
    if (form && editMode && names.length) {
      const view = comparison(entry, review.snapshot, new FormData(form));
      const changes = saved.forms[variant]?.changes || {};
      for (const name of names) {
        const input = form.elements.namedItem(name);
        const context = draftContext(view, name);
        if (input && context) changes[name] = { value: draftValue(input), context: JSON.stringify(context) };
      }
      saved.forms[variant] = { changes };
      if (staleDrafts.has(form)) {
        for (const name of names) staleDrafts.get(form).delete(name);
        showDraftReview(form);
      }
    }
    try { sessionStorage.setItem(key, JSON.stringify(saved)); } catch {}
  }

  function replayDraft(form, id) {
    const saved = loadDraft(id, selected).forms[variant];
    if (!saved) return;
    const stale = new Map();
    const entry = activeConflict();
    if (Array.isArray(saved)) stale.set("", "旧版草稿");
    const changes = Object.entries(saved.changes || {});
    changes.sort(([first], [second]) => Number(second === "month") - Number(first === "month"));
    for (const [name, change] of changes) {
      const input = form.elements.namedItem(name);
      const view = comparison(entry, review.snapshot, new FormData(form));
      const context = draftContext(view, name);
      if (!input || !context || change.context !== JSON.stringify(context)) {
        stale.set(name, context?.[0] || "已变更的字段");
        continue;
      }
      if (input.type === "checkbox") input.checked = change.value;
      else input.value = change.value;
    }
    if (stale.size) {
      staleDrafts.set(form, stale);
      showDraftReview(form);
    }
  }

  function showDraftReview(form) {
    const stale = staleDrafts.get(form);
    const blocked = Boolean(stale?.size);
    const labels = blocked ? [...new Set(stale.values())].join("、") : "";
    form.querySelector(".import-error").textContent = blocked ? `${labels}的草稿需要重新核对，当前已显示最新值。` : "";
    form.querySelector("[data-import-confirm-draft]").hidden = !blocked;
    form.querySelector('button[type="submit"]').disabled = blocked;
    if (!blocked) staleDrafts.delete(form);
  }

  function chooseConflict(id) {
    selected = id || "";
    try { sessionStorage.setItem(`wanwu-import-selection:${pathId()}`, selected); } catch {}
    const saved = loadDraft(pathId(), selected);
    variant = saved.variant;
    editMode = Boolean(saved.forms[variant]);
  }

  function comparison(item, snapshot, form = null, chosenVariant = variant) {
    return data.conflictView(item, snapshot, chosenVariant, form?.get("month")?.trim() ?? null);
  }

  function editCell(item, compareTargetMonth) {
    const label = e(item.label);
    const input = Array.isArray(item.type)
      ? `<select name="${item.key}" aria-label="${label}">${item.type.map(option => `<option ${option === item.value ? "selected" : ""}>${e(option)}</option>`).join("")}</select>`
      : `<input name="${item.key}" aria-label="${label}" ${item.type === "money" ? 'inputmode="decimal"' : item.type === "integer" ? 'inputmode="numeric"' : ""} value="${e(item.value)}">`;
    return `${input}<div class="import-pick">
      ${item.local != null || compareTargetMonth ? `<button type="button" data-import-field="${item.key}" data-source="local" ${item.local == null ? "hidden" : ""}>用本机</button>` : ""}
      ${item.incoming != null && item.allowSource !== false ? `<button type="button" data-import-field="${item.key}" data-source="incoming">用备份</button>` : ""}</div>`;
  }

  function paymentEditor(item, editing, settled) {
    const prep = item.value;
    const tag = info => info ? `${cell(info.date)} · ¥${cell(info.amount)}${info.settlesOrder ? " · 结清" : ""}` : "无此付款";
    const label = { deposit: "定金", purchase: "购买付款", balance: "补款", refund: "商家退款" }[prep.type] || "付款";
    return `<tr><th scope="row">${e(label)}</th><td>${tag(item.local)}</td><td>${tag(item.incoming)}</td><td>${editing
      ? `<label class="import-check"><input type="checkbox" ${item.keep ? "checked" : ""} name="keep-${item.position}">保留</label>
         ${item.knownDuplicate ? "<small>两个编号已核对为同一笔付款。请保留一份，原凭证会跟随这笔付款。</small>"
           : item.reviewDuplicate ? "<small>可能与本机同日同金额付款重复。确认确有第二笔时再勾选。</small>" : ""}
         <input aria-label="付款日期" name="date-${item.position}" value="${e(prep.date)}"><input aria-label="付款金额" inputmode="decimal" name="amount-${item.position}" value="${e(prep.amount)}">
         ${prep.type === "balance" ? `<details><summary>应补和说明</summary><input aria-label="应补金额" inputmode="decimal" name="expected-${item.position}" value="${e(prep.expectedDueAmount)}">
           <input aria-label="补款说明" name="explanation-${item.position}" maxlength="800" value="${e(prep.explanation)}"></details>` : ""}
         <input type="hidden" name="source-${item.position}" value="${item.local ? "local" : "incoming"}"><div class="import-pick">
           ${item.local ? `<button type="button" data-import-payment="${item.position}" data-source="local">用本机</button>` : ""}
           ${item.incoming ? `<button type="button" data-import-payment="${item.position}" data-source="incoming">用备份</button>` : ""}
         </div><small data-import-payment-preview="${e(item.id)}"></small>` : settled ? tag(settled) : "待核对"}</td></tr>`;
  }

  function variantSummary(row, section) {
    const fields = section === "collection" ? [row.name, row.date || row.purchaseDate, row.price != null ? `¥${row.price}` : ""]
      : [row.name || row.title || (row.actual != null ? "" : "流水"), row.date || row.month,
        row.amount != null ? data.money(row.amount) : row.actual != null ? data.money(row.actual) : ""];
    return fields.filter(Boolean).join(" · ");
  }

  function coverPreview(record, label) {
    const source = normalizeAssetUrl(record?.imageUrl || record?.catalogCoverImage || "");
    if (!source || record?.coverRemoved === true) return `无${label}`;
    if (!/^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(source)) {
      try {
        if (!["http:", "https:"].includes(new URL(source, document.baseURI).protocol)) return "无法预览";
      } catch { return "无法预览"; }
    }
    return `<img class="import-cover-preview" src="${e(source)}" alt="${e(label)}" decoding="async">`;
  }

  function coverComparison(choice, editing) {
    if (!choice) return "";
    const sides = ["local", "incoming"].filter(side => choice[side]);
    const label = choice.label || "封面";
    return `<tr><th scope="row">${e(label)}</th><td>${coverPreview(choice.local, label)}</td><td>${coverPreview(choice.incoming, label)}</td>
      <td>${editing ? `<select name="coverSource" aria-label="${e(label)}来源">${sides.map(side => `<option value="${side}" ${side === choice.selected ? "selected" : ""}>${side === "local" ? "用本机" : "用备份"}</option>`).join("")}</select>`
        : coverPreview(choice[choice.selected], label)}</td></tr>`;
  }

  function sourceComparison(choice, editing) {
    const buyerRefundText = sale => scope.MiniCollectionLedger.activeRefunds(sale).map(refund =>
      [`退款 ¥${formatMoney(refund.amountCents / 100)}`, refund.date, refund.reference].filter(Boolean).join(" · ")).join("、");
    const display = (label, value) => {
      if (label === "售出到账记录" && Array.isArray(value)) return value.map(sale => [
        sale.actualAmountCents == null ? "实收待核对" : `实收 ¥${formatMoney(sale.actualAmountCents / 100)}`,
        sale.actualDate || sale.dealDate || "日期待核对", buyerRefundText(sale),
      ].filter(Boolean).join(" · ")).join("；");
      if (label === "历史付款核对" && Array.isArray(value)) return value.map(part => `${part.date || "日期待核对"} · ¥${formatMoney(part.amountCents / 100)}`).join("；");
      if (label === "提前出售记录" && Array.isArray(value)) return value.filter(Boolean).map(sale => {
        const title = { pending: "待买家确认", confirmed: "已入账", cancelled: "已取消" }[sale.status];
        return [sale.platform, sale.date, title,
          sale.status === "confirmed" ? `¥${formatMoney(sale.actualAmount)} · ${sale.confirmedDate}`
            : sale.status === "cancelled" ? [sale.cancelDate, sale.cancelNote].filter(Boolean).join(" · ")
              : `预计 ¥${formatMoney(sale.expectedAmount)}`, sale.actualDate && sale.actualDate !== sale.confirmedDate ? `实际到账 ${sale.actualDate}` : "", buyerRefundText(sale)].filter(Boolean).join(" · ");
      }).join("；");
      if (label === "商家取消预定") return [value.date,
        { none: "无退款", pending: "待退款", received: value.awaitingMoreRefund ? "部分退款，等待后续" : "已退款" }[value.refundStatus],
        value.note].filter(Boolean).join(" · ");
      if (label === "退款记录") return value.map(entry => `${entry.date} · ¥${formatMoney(entry.amount)}`).join("；");
      return data.display(label, value);
    };
    const values = row => choice.labels.filter(label => row[label] != null && row[label] !== "")
      .map(label => {
        const detail = display(label, row[label]);
        return detail ? `<div>${e(label)} ${e(detail)}</div>` : "";
      }).join("") || "未填写";
    const options = (choice.sources || ["local", "incoming"]).map(source =>
      `<option value="${source}">${choice.sources ? "保留已到账记录" : source === "local" ? "用本机" : "用备份"}</option>`).join("");
    return `<tr><th scope="row">${e(choice.label)}${choice.sources ? "<small>已到账的款项可在交易时间线退款或撤回误记。</small>" : ""}</th><td>${values(choice.local)}</td><td>${values(choice.incoming)}</td>
      <td>${editing ? `<select name="source-${e(choice.field)}" aria-label="${e(choice.label)}来源" ${choice.required ? 'required><option value="">选择来源</option>' : ">"}${options}${choice.allowBoth ? '<option value="both">确认分别退款，保留两份明细</option>' : ""}</select>`
        : values(choice.local)}</td></tr>`;
  }

  function saleMatchComparison(match, editing) {
    if (!match) return "";
    const ledger = scope.MiniCollectionLedger;
    const entry = item => `${e(item.date || "日期待补")} · ¥${formatMoney(item.amountCents / 100)}`;
    const summary = sale => {
      const receipts = ledger.activeReceipts(sale).map(item => `<div>到账 ${entry(item)}</div>`).join("");
      const refunds = ledger.activeRefunds(sale).map(item => `<div>退款 ${entry(item)}</div>`).join("");
      const buyer = sale.confirmedDate ? `买家已结清 ${e(sale.confirmedDate)}` : sale.buyerConfirmedDate ? `买家已收货 ${e(sale.buyerConfirmedDate)}` : "";
      return `<div>${sale.platform ? `${e(sale.platform)} · ` : ""}${e(sale.dealDate)} · 成交 ¥${formatMoney(sale.dealAmountCents / 100)}</div>${buyer ? `<div>${buyer}</div>` : ""}${receipts}${refunds}`;
    };
    return `<tr><th scope="row">核对成交与到账</th><td>${summary(match.local)}</td><td>${summary(match.incoming)}</td>
      <td>${editing ? '<label class="import-check"><input type="checkbox" name="confirm-same-sale" required>确认是同一笔成交，合并到账与退款</label>' : "待确认是否为同一笔成交"}</td></tr>`;
  }

  function buyerRefundComparison(groups, editing, saleMatch) {
    const info = refund => `${e(refund.date)} · ¥${formatMoney(refund.amountCents / 100)}${refund.voided ? " · 已撤回" : refund.returned ? " · 已收回藏品" : ""}${refund.reference ? ` · ${e(refund.reference)}` : ""}`;
    return groups.map((group, i) => {
      const title = group.closing ? "两端都登记了整单退款" : group.sameId ? "同编号退款有冲突" : group.sameReference ? "同凭证退款有冲突"
        : group.changed ? "已核对的退款有更新" : `${e(group.date)} · ¥${formatMoney(group.amountCents / 100)}`;
      const label = group.closing ? "核对两端的整单退款" : group.sameId ? "核对同编号退款" : group.sameReference ? "核对同凭证退款"
        : group.changed ? "核对更正后的退款" : `核对退款 ${e(group.date)}`;
      const required = group.changed || saleMatch;
      return `<tr><th scope="row">${title}</th><td>${group.changed ? info(group.local) : `${group.local.length} 笔可能重复`}</td>
        <td>${group.changed ? info(group.incoming) : `${group.incoming.length} 笔可能重复`}</td>
        <td>${editing ? `<select name="source-buyer-refund-${i}" aria-label="${label}" ${required ? "required" : ""}>
          <option value="">${required ? "选择核对结果" : "沿用上方选择"}</option><option value="local">保留本机这笔</option>
          <option value="incoming">保留备份这笔</option>${!group.changed || group.closing ? '<option value="both">确认是独立退款</option>' : ""}</select>${group.closing ? "<small>两笔都发生时，只冲回一次藏品成本。</small>" : ""}` : "本机和备份的其他退款会保留"}</td></tr>`;
    }).join("");
  }

  function merchantRefundComparison(group, editing) {
    if (!group) return "";
    const info = refund => `${e(refund.date)} · ¥${formatMoney(Number(refund.amount))}${refund.explanation ? `<small>${e(refund.explanation)}</small>` : ""}`;
    return `<tr><th scope="row">两端均已完成商家退款</th><td>${info(group.local)}</td><td>${info(group.incoming)}</td>
      <td>${editing ? '<select name="source-merchant-refund" aria-label="核对两端的商家退款" required><option value="">选择核对结果</option><option value="local">保留本机这笔</option><option value="incoming">保留备份这笔</option><option value="both">确认是两笔独立到账</option></select>' : "其他商家退款会保留"}</td></tr>`;
  }

  const preorderDateLabel = group => group.field === "buyerConfirmedDate" ? "买家收货日期" : "结清日期";
  function preorderDateComparison(groups, editing) {
    return groups.map((group, i) => {
      const label = preorderDateLabel(group);
      return `<tr><th scope="row">${label}</th><td>${e(group.local)}</td><td>${e(group.incoming)}</td>
        <td>${editing ? `<select name="source-preorder-date-${i}" aria-label="核对${label}" required>
          <option value="">选择实际日期</option><option value="local">用本机日期</option><option value="incoming">用备份日期</option></select>` : "待核对"}</td></tr>`;
    }).join("");
  }

  function receiptComparison(groups, editing) {
    const info = entry => entry.amountCents == null ? "已撤回，原金额和日期未保留"
      : `${e(entry.date || "日期待补")} · ¥${formatMoney(entry.amountCents / 100)}${entry.voided ? " · 已撤回" : ""}`;
    return groups.map((group, i) => {
      const label = group.finalReceiptPair ? "核对两端的末次到账" : group.linkedRefunds ? "核对撤回到账及买家退款" : group.withdrawal ? "核对历史到账撤回" : group.summary ? "核对历史到账" : group.sameId ? "核对同编号到账" : group.changed ? "核对更正后的到账" : `核对到账 ${group.date || "日期待补"} ${formatMoney(group.amountCents / 100)}`;
      const title = group.finalReceiptPair ? "两端均已标记到账结清" : group.linkedRefunds ? "撤回到账后仍有退款" : group.withdrawal ? "历史撤回与到账明细" : group.summary ? "历史到账资料有差异" : group.sameId ? "同编号到账有冲突" : group.changed ? "已核对的到账有更新"
        : group.differentAmount ? "同一天的到账金额不同"
        : group.unknownDate ? "同金额到账有日期待补" : group.partialDate ? "同金额到账的日期范围重叠" : `售出到账 · ${info(group.local)}`;
      const showDetails = group.finalReceiptPair || group.changed || group.partialDate || group.unknownDate || group.differentAmount;
      const option = (entry, source) => group.linkedRefunds ? entry.voided ? "撤回到账，确认退款按扣款日入账" : `保留${source}的实际到账`
        : group.withdrawal ? entry.voided ? "这笔已撤回" : "保留这笔实际到账" : `同一笔，保留${source}资料`;
      const refunds = group.linkedRefunds?.map(refund => `${e(refund.date)} · ¥${formatMoney(refund.amountCents / 100)}`).join("<br>");
      return `<tr><th scope="row">${title}${refunds ? `<small>已有退款<br>${refunds}</small>` : ""}</th><td>${showDetails ? info(group.local) : "本机 1 笔"}</td><td>${showDetails ? info(group.incoming) : "备份 1 笔"}</td>
        <td>${editing ? `<select name="source-receipt-${i}" aria-label="${e(label)}" required><option value="">选择核对结果</option><option value="local">${option(group.local, "本机")}</option><option value="incoming">${option(group.incoming, "备份")}</option>${group.changed ? "" : '<option value="both">两笔独立到账，全部保留</option>'}</select>` : "其他到账保留"}</td></tr>`;
    }).join("");
  }

  function activeConflict() {
    const conflict = review?.receipt?.conflicts.find(item => item.id === selected && item.status === "pending");
    return conflict && data.restorationConflict(conflict, review.snapshot, review.deletedRecordKeys || []);
  }

  function conflictsView() {
    const id = pathId();
    if (!id) return '<section class="page import-page" id="importPage"><p>暂无待处理记录。</p><button type="button" data-go="profile">返回资料保险箱</button></section>';
    if (!review || review.receipt?.id !== id) return '<section class="page import-page" id="importPage"><p>正在读取待处理记录…</p><button type="button" data-go="profile">返回资料保险箱</button></section>';
    const remaining = review.receipt.conflicts.filter(item => item.status === "pending");
    const resultButton = '<button type="button" data-import-return>返回导入结果</button>';
    if ((review.receipt.restoreEpoch || 0) < operationStore.restoreEpoch) {
      return `<section class="page import-page" id="importPage"><h2>导入结果待重新校验</h2><p>本机资料已整体变更，请重新选择原备份后继续处理。</p>
        <div class="import-actions"><button type="button" data-import-reselect>重新选择备份</button>${resultButton}</div></section>`;
    }
    const pending = activeConflict();
    if (!pending) return `<section class="page import-page" id="importPage"><h2>冲突已处理完</h2><div class="import-actions">${resultButton}</div></section>`;
    const draft = comparison(pending, review.snapshot);
    if (data.isMergedSavingsConflict(pending)) {
      return `<section class="page import-page" id="importPage"><h2>请重新选择原备份</h2><p>这条旧结果合并了不同来源的流水。重新选择文件后，可以逐笔核对。</p>
        <div class="import-actions"><button type="button" data-import-reselect>重新选择备份</button>${resultButton}</div></section>`;
    }
    if (data.isStaleLinkedCorrection(pending, review.snapshot)) {
      return `<section class="page import-page" id="importPage"><h2>请重新选择原备份</h2><p>本机原流水已有其他修正，重新选择文件后可核对最终金额。</p>
        <div class="import-actions"><button type="button" data-import-reselect>重新选择备份</button>${resultButton}</div></section>`;
    }
    const compareTargetMonth = pending.section === "savings" && (!data.flowConflict(pending) || data.postsMonthly(draft.base));
    const deletionTime = draft.deletion?.time && new Date(draft.deletion.time).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
    const finalPayments = new Map((draft.candidate?.payments || []).map(payment => [payment.id, payment]));
    return `<section class="page import-page" id="importPage">
      <label class="import-choice">待处理记录<select data-import-select aria-label="待处理记录">${remaining.map(item => `<option value="${e(item.id)}" ${selected === item.id ? "selected" : ""}>${data.sections[item.section]} · ${e(item.name)}</option>`).join("")}</select></label>
      <h2>${e(pending.name)}</h2><p>${e(pending.reason)}</p>
      ${pending.variants?.length > 1 ? `<label class="import-choice">备份记录版本<select data-import-variant aria-label="备份记录版本">
        ${pending.variants.map((row, position) => `<option value="${position}" ${position === variant ? "selected" : ""}>版本 ${position + 1} · ${e(variantSummary(row, pending.section))}</option>`).join("")}</select></label>` : ""}
      ${pending.flowVariants?.length ? `<details open class="import-block"><summary>备份中的冲突流水</summary>
        <ul>${pending.flowVariants.map(item => `<li>${e(variantSummary(item, "savings"))}</li>`).join("")}</ul></details>` : ""}
      <form id="importConflictForm"><p class="import-error" role="alert">${e(reviewError || draft.error || "")}</p>
      ${draft.deletion ? `<p>备份删除时间 ${e(deletionTime || "未知")}</p>
        ${draft.deletion.archive ? "<p>归档后仍可在收藏账单查看收付款。</p>" : ""}
        ${draft.deletion.merchantTask === "payment" ? "<p>商家尾款仍可在预定待办登记。</p>"
          : draft.deletion.merchantTask === "arrival" ? "<p>尚未到货，可在预定待办继续跟进。</p>" : ""}
        ${draft.deletion.exists ? "" : "<p>本机记录已删除。</p>"}
        <table class="import-table import-compare"><thead><tr><th scope="col">字段</th><th scope="col">本机记录</th><th scope="col">备份删除前</th></tr></thead><tbody>
          ${draft.deletion.fields.map(item => `<tr><th scope="row">${e(item.label)}</th><td>${cell(data.display(item.label, item.local))}</td><td>${cell(data.display(item.label, item.source))}</td></tr>`).join("")}
        </tbody></table>` : draft.fields.length ? `<table class="import-table import-compare"><thead><tr><th scope="col">字段</th><th scope="col">本机值</th><th scope="col">备份值</th><th scope="col">合并后</th></tr></thead><tbody>
        ${draft.fields.map(item => `<tr><th scope="row">${e(item.label)}</th><td data-import-local-value="${item.key}">${cell(item.local)}</td><td>${cell(item.incoming)}</td><td>${editMode ? editCell(item, compareTargetMonth) : cell(item.value)}</td></tr>`).join("")}
        ${coverComparison(draft.coverChoice, editMode)}
        ${draft.sourceChoices?.map(item => sourceComparison(item, editMode)).join("") || ""}
        ${saleMatchComparison(draft.saleMatch, editMode)}
        ${preorderDateComparison(draft.preorderDateGroups, editMode)}
        ${buyerRefundComparison(draft.buyerRefundGroups, editMode, draft.saleMatch)}
        ${merchantRefundComparison(draft.merchantRefundGroup, editMode)}
        ${receiptComparison(draft.receiptGroups, editMode)}
        ${draft.payments.map(item => paymentEditor(item, editMode, finalPayments.get(item.id))).join("")}</tbody></table>
        ${editMode && pending.kind === "collection-legacy-overlap" ? '<label class="import-check"><input type="checkbox" name="confirm-distinct-legacy-payments">我已确认所选付款明细与历史已付汇总互不重复</label>' : ""}
        <p class="import-preview" data-import-preview aria-live="polite"></p>` : '<p>此项可以丢弃，原有记录会继续保留。也可以核对源文件后重新导入。</p>'}
      <div class="import-actions">
        ${draft.deletion ? `<button type="button" class="import-primary" data-import-confirm-deletion>${draft.deletion.archive ? "归档并保留账单" : draft.deletion.exists ? "确认删除本机记录" : "确认已删除"}</button>`
          : editMode ? `<button type="button" data-import-confirm-draft hidden>已核对最新值</button><button type="submit" class="import-primary">${pending.kind === "deleted-record" ? "保存并恢复" : "保存并合并"}</button>` : draft.fields.length ? `<button type="button" class="import-primary" data-import-edit>${pending.kind === "deleted-record" ? "编辑后恢复" : "编辑后合并"}</button>
          <button type="button" data-import-apply ${draft.auto ? "" : "disabled"}>${pending.kind === "deleted-record" ? "恢复此记录" : "直接合并"}</button>` : ""}
        <button type="button" data-import-discard>${draft.deletion ? "保留本机记录" : pending.kind === "deleted-record" ? "保留删除状态" : "丢弃这条导入"}</button>${resultButton}
      </div></form></section>`;
  }

  async function saveResolution(action, form = null) {
    if (processing || operationSaving) return;
    const active = activeConflict();
    if (!active) return;
    const id = review.receipt.id;
    const currentVersion = review.receipt.version;
    const currentRevision = review.revision;
    const chosenVariant = variant;
    processing = true;
    try {
      const saved = await operationStore.archive({ importId: id });
      if (!saved.receipt) throw Error("这份导入结果已不可用");
      saved.deletedRecordKeys = data.localDeletedKeys(saved.operationLogs);
      if ((saved.receipt.restoreEpoch || 0) < (saved.restoreEpoch || 0)) {
        syncImportedSnapshot(saved);
        review = saved;
        result = saved.receipt;
        repaint();
        return;
      }
      if (saved.revision !== currentRevision || saved.receipt.version !== currentVersion) {
        review = saved;
        result = saved.receipt;
        chooseConflict(saved.receipt.conflicts.find(item => item.id === selected && item.status === "pending")?.id || saved.receipt.conflicts.find(item => item.status === "pending")?.id);
        editMode = false;
        reviewError = "本机数据或处理结果有更新，请核对新值后再保存。";
        repaint();
        return;
      }
      const draft = comparison(active, saved.snapshot, form, chosenVariant);
      if ((action === "direct" || action === "restore" && !form) && !draft.auto) throw Error("请先编辑并核对需要你选择的字段");
      if (action === "delete" && !draft.deletion) throw Error("请重新打开待确认的删除操作");
      const value = action === "discard" || action === "delete" ? null : data.candidate(active, draft, form);
      const planned = data.resolve(saved, active, value, action === "discard", action === "restore");
      const receiptReviews = active.section === "collection" && value && draft.mergeSaleHistory ? draft.receiptGroups.flatMap((group, i) => {
        const selected = form?.get(`source-receipt-${i}`);
        return ["local", "incoming"].includes(selected) || selected === "both" && group.finalReceiptPair
          ? [{ recordId: value.id, recordName: value.name, local: group.local, incoming: group.incoming, selected }] : [];
      }) : [];
      const buyerRefundReviews = data.buyerRefundReviews(draft, form, value);
      // A different tab may have committed unrelated changes before this review was opened.
      syncImportedSnapshot(saved);
      await persistBusiness(planned.snapshot, "处理导入冲突", {
        mode: "import", note: `处理备份中的「${active.name}」`, importedEvents: planned.importedEvents, importedAssets: planned.importedAssets,
        importResult: planned.receipt, importDeletionDecision: planned.importDeletionDecision, receiptReviews, buyerRefundReviews,
      });
      result = planned.receipt;
      review = { revision: operationStore.revision, snapshot: operationStore.snapshot, receipt: result,
        deletedRecordKeys: [...saved.deletedRecordKeys, ...data.localDeletedKeys(planned.importedEvents)] };
      try { sessionStorage.removeItem(draftKey(id, active.id)); } catch {}
      chooseConflict(result.conflicts.find(item => item.status === "pending")?.id);
      reviewError = "";
      if (action !== "discard") refreshBusinessViews();
      await loadIndex().catch(() => {});
      if (!selected && state.route === "import-conflicts") goToResult(id);
      else repaint();
    } catch (error) {
      reviewError = error.message;
      if (["STALE_REVISION", "STALE_IMPORT"].includes(error.code)) {
        review = null;
        repaint();
      } else {
        const alert = content.querySelector("#importConflictForm .import-error");
        if (alert) alert.textContent = reviewError;
      }
    } finally { processing = false; }
  }

  async function readView(id, conflicts) {
    const key = `${id}:${conflicts}`;
    if (openingResult === key) return;
    openingResult = key;
    try {
      const entry = await operationStore.readImportSession(id, conflicts);
      if (pathId() !== id || state.route !== (conflicts ? "import-conflicts" : "import-result")) return;
      if (!entry?.receipt) {
        history.replaceState(history.state, "", "#/import-result");
        repaint();
        return;
      }
      syncImportedSnapshot(entry);
      result = entry.receipt;
      if (conflicts) {
        review = entry;
        let previous = "";
        try { previous = sessionStorage.getItem(`wanwu-import-selection:${id}`) || ""; } catch {}
        const pending = result.conflicts.filter(item => item.status === "pending");
        chooseConflict(pending.find(item => item.id === (selected || previous))?.id || pending[0]?.id);
      }
      repaint();
    } catch { showToast("读取导入结果失败，请稍后重试"); }
    finally { if (openingResult === key) openingResult = ""; }
  }

  function goToResult(id = pathId()) {
    if (state.route === "profile") result = null;
    navigate("import-result", { id });
  }

  function bind() {
    if (state.route !== "import-result" && run?.stage === "buyer-preview") cancelImport(run);
    if (state.route === "profile") {
      for (const button of content.querySelectorAll("[data-import-result]")) {
        button.addEventListener("click", () => goToResult(button.dataset.importResult));
      }
      return;
    }
    const root = content.querySelector("#importPage");
    if (!root) return;
    const id = pathId();
    const inReview = state.route === "import-conflicts";
    if (id && (inReview ? review?.receipt.id !== id : result?.id !== id)) readView(id, inReview);
    root.addEventListener("change", event => {
      const row = event.target.closest("[data-buyer-preview-row]");
      if (!row || run?.stage !== "buyer-preview") return;
      const entry = run.buyerEntries[Number(row.dataset.buyerPreviewRow)];
      if (event.target.matches("[data-buyer-use]")) entry.useIncoming = event.target.checked;
      if (event.target.matches("[data-buyer-confirm-receipt]")) entry.confirmReceipt = event.target.checked;
      if (event.target.matches("[data-buyer-link]")) {
        const links = new Set(entry.selectedLinks);
        const id = event.target.dataset.buyerLink;
        if (event.target.checked) links.add(id);
        else links.delete(id);
        entry.selectedLinks = [...links];
      }
      if (event.target.matches("[data-buyer-overlap]")) entry.resolveOverlap = event.target.value;
      root.querySelector("#buyerImportTotals").textContent = buyerTotalsText(buyerData.totals(run.buyerEntries));
    });
    root.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const key = button.dataset;
      if (Object.hasOwn(key, "importCancel")) {
        if (!usable() || run.stage === "saving") return;
        cancelImport(run);
        repaint();
      } else if (Object.hasOwn(key, "buyerImportConfirm")) {
        if (run?.stage === "buyer-preview") {
          run.stage = "checking";
          run.finishPreview?.();
          repaint();
        }
      } else if (Object.hasOwn(key, "buyerImportMore")) {
        const top = content.scrollTop;
        run.buyerLimit += 20;
        repaint();
        content.scrollTop = top;
      } else if (Object.hasOwn(key, "importRetry")) runImport(run.file);
      else if (Object.hasOwn(key, "importReselect")) {
        navigate("profile");
        content.querySelector("#backupImportFile")?.click();
      }
      else if (Object.hasOwn(key, "importMore")) {
        const section = button.closest("section");
        const folded = button.closest("details");
        const foldIndex = folded && section ? [...section.querySelectorAll(":scope > details")].indexOf(folded) : -1;
        const top = content.scrollTop;
        visibleCount.set(key.importMore, (visibleCount.get(key.importMore) || 20) + 20);
        repaint();
        content.scrollTop = top;
        if (section?.id && foldIndex >= 0) document.getElementById(section.id)?.querySelectorAll(":scope > details")[foldIndex]?.setAttribute("open", "");
      } else if (key.importVoucher) {
        if (state.lifeRecords.some(row => String(row.id) === key.importVoucher)) navigate("life-add", { editingId: key.importVoucher });
      } else if (key.importJump) document.getElementById(`import-section-${key.importJump}`)?.scrollIntoView({ block: "start" });
      else if (Object.hasOwn(key, "importReview")) {
        selected = key.importReview;
        review = null;
        editMode = false;
        reviewError = "";
        navigate("import-conflicts", { id });
      } else if (Object.hasOwn(key, "importReturn")) goToResult();
      else if (Object.hasOwn(key, "importEdit")) {
        editMode = true;
        reviewError = "";
        repaint();
      } else if (Object.hasOwn(key, "importConfirmDraft")) {
        const form = button.form;
        staleDrafts.delete(form);
        showDraftReview(form);
      } else if (Object.hasOwn(key, "importConfirmDeletion")) saveResolution("delete");
      else if (Object.hasOwn(key, "importApply")) saveResolution(activeConflict()?.kind === "deleted-record" ? "restore" : "direct");
      else if (Object.hasOwn(key, "importDiscard")) saveResolution("discard");
      else if (key.importField || key.importPayment != null) {
        const form = root.querySelector("form");
        const draft = comparison(activeConflict(), review.snapshot, new FormData(form));
        let names;
        if (key.importField) {
          const item = draft.fields.find(field => field.key === key.importField);
          form.elements[item.key].value = item[key.source] ?? "";
          names = [item.key];
        } else {
          const item = draft.payments[Number(key.importPayment)][key.source];
          for (const field of ["date", "amount"]) form.elements[`${field}-${key.importPayment}`].value = item[field] ?? "";
          const expected = form.elements[`expected-${key.importPayment}`];
          const explanation = form.elements[`explanation-${key.importPayment}`];
          if (expected) expected.value = item.expectedDueAmount ?? "";
          if (explanation) explanation.value = item.explanation ?? "";
          form.elements[`source-${key.importPayment}`].value = key.source;
          names = ["date", "amount", "expected", "explanation", "source"].map(field => `${field}-${key.importPayment}`);
        }
        storeDraft(form, names);
        preview(form);
      }
    });
    root.querySelector("[data-import-select]")?.addEventListener("change", event => {
      chooseConflict(event.target.value);
      reviewError = "";
      repaint();
    });
    root.querySelector("[data-import-variant]")?.addEventListener("change", event => {
      variant = Number(event.target.value);
      editMode = Boolean(loadDraft(pathId(), selected).forms[variant]);
      reviewError = "";
      storeDraft();
      repaint();
    });
    const form = root.querySelector("#importConflictForm");
    if (form) {
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (form.querySelector("[data-import-confirm-draft]")?.hidden) {
          saveResolution(activeConflict()?.kind === "deleted-record" ? "restore" : "edit", new FormData(form));
        }
      });
      if (editMode) replayDraft(form, id);
      form.addEventListener("input", event => { storeDraft(form, [event.target.name]); preview(form); });
      preview(form);
    }
  }

  function preview(form) {
    const label = form.querySelector("[data-import-preview]");
    const item = activeConflict();
    if (!item || !label) return;
    const values = editMode ? new FormData(form) : null;
    const draft = comparison(item, review.snapshot, values);
    if (item.section === "savings" && (!data.flowConflict(item) || data.postsMonthly(draft.base))) {
      for (const field of draft.fields) {
        const node = form.querySelector(`[data-import-local-value="${field.key}"]`);
        if (node) node.textContent = field.local == null || field.local === "" ? "未填写" : field.local;
        const pick = form.querySelector(`[data-import-field="${field.key}"][data-source="local"]`);
        if (pick) pick.hidden = field.local == null;
      }
    }
    try {
      const next = data.candidate(item, draft, values);
      if (item.section === "collection") {
        const payments = new Map(next.payments.map(payment => [payment.id, payment]));
        for (const node of form.querySelectorAll("[data-import-payment-preview]")) {
          const payment = payments.get(node.dataset.importPaymentPreview);
          node.textContent = payment ? `保存后 ${payment.date} · ¥${payment.amount}` : "不写入这笔付款";
        }
        const paidLabel = (record) => `¥${formatMoney(scope.MiniInvestment.paidCents(record) / 100)}`;
        label.textContent = `${draft.local ? `本机累计实付 ${paidLabel(draft.local)} · ` : ""}合并后累计实付 ${paidLabel(next)}`;
        if (draft.merchantRefundGroup) label.textContent += ` · 合并后商家退款 ¥${formatMoney(scope.MiniInvestment.refundCents(next) / 100)}`;
        if (draft.saleMatch || draft.preorderDateGroups.length || ["collection-buyer-refund-overlap", "collection-receipt-overlap"].includes(item.kind)) {
          const ledger = scope.MiniCollectionLedger;
          const totals = ledger.totals(ledger.recordRows(next));
          if (draft.saleMatch || draft.preorderDateGroups.length || draft.receiptGroups.length) label.textContent += ` · 合并后到账 ¥${formatMoney(totals.revenue / 100)}`;
          label.textContent += ` · 合并后已退买家 ¥${formatMoney(totals.buyerRefund / 100)}`;
        }
      }
      else if (item.kind === "flow-correction" && draft.local) {
        const delta = scope.MiniProgramData.savingsActualDelta(draft.local.amount, next.amount);
        scope.MiniProgramData.validateSavingsChange(review.snapshot.savings.currentBalance, delta);
        label.textContent = `本机差额 ${delta < 0 ? "-" : "+"}¥${Math.abs(delta).toLocaleString("zh-CN")}`;
      } else if (item.section === "savings" && data.flowConflict(item) && data.postsMonthly(next)) {
        scope.MiniProgramData.validateSavingsChange(review.snapshot.savings.currentBalance, next.amount);
        label.textContent = `本机入账 ${next.amount < 0 ? "-" : "+"}¥${Math.abs(next.amount).toLocaleString("zh-CN")}`;
      } else if (item.section === "savings" && !data.flowConflict(item)) {
        const target = review.snapshot.savings.months[next.month];
        const amount = scope.MiniProgramData.savingsMonthDelta(review.snapshot.savings, next.month, next);
        scope.MiniProgramData.validateSavingsChange(review.snapshot.savings.currentBalance, amount);
        label.textContent = `本机入账 ${amount < 0 ? "-" : "+"}¥${Math.abs(amount).toLocaleString("zh-CN")}`;
        if (next.month !== item.key) label.textContent += target
          ? ` · 更新 ${next.month}，原实际储蓄 ${target.actual == null ? "未填写" : data.money(target.actual)}`
          : ` · 新增 ${next.month}`;
      } else label.textContent = `合并后金额 ¥${next.amount.toLocaleString("zh-CN")}`;
    } catch (error) {
      for (const node of form.querySelectorAll("[data-import-payment-preview]")) node.textContent = "";
      label.textContent = error.message;
    }
  }

  scope.MiniImportUI = { start, loadIndex, bind, profileLinks, resultView, conflictsView, goToResult };
})(window);
