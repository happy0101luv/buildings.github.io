(function (scope) {
  "use strict";

  const data = scope.MiniImportData;
  const outcomes = { added: "新增", updated: "更新", duplicate: "重复", retained: "保留本机", pending: "待处理", discarded: "已丢弃" };
  const known = Object.keys(data.sections);
  const visibleCount = new Map();
  let run = null;
  let result = null;
  let index = [];
  let openingResult = "";
  let review = null;
  let selected = "";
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
    return `<div class="backup-import-links"><button type="button" data-import-result="${e(latest.id)}">上次导入结果${latest.pending ? ` · ${latest.pending} 项待处理` : ""}</button>
      ${previous.map(item => `<button type="button" data-import-result="${e(item.id)}">${e(item.name)} · ${item.pending} 项待处理</button>`).join("")}</div>`;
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
      reader.readAsText(job.file);
    });
  }

  function checkCancelled(job) {
    if (job.cancelled) throw Error("已取消导入");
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
      let text = await readFile(job);
      checkCancelled(job);
      setStage(job, "checking", "文件已读取，正在校验与比对");
      await pause();
      let archive;
      try { archive = JSON.parse(text); }
      catch { throw Error("无法读取 JSON 备份，请检查文件是否完整"); }
      text = "";
      const local = await operationStore.archive({ includeRecoveredCovers: true });
      if (local.revision !== operationStore.revision) throw Error("其他页面已更新资料，请刷新后再保存；本次导入未提交");
      const planned = await data.plan(archive, local, file, (done, total) => {
        checkCancelled(job);
        setStage(job, "checking", "正在校验历史图片", done, total);
      });
      checkCancelled(job);
      job.pending = planned.receipt.conflicts.map(({ name, section, reason }) => ({ name, section, reason }));
      Object.assign(job, { stage: "preview", text: "校验完成，准备保存无冲突记录", total: 0 });
      repaint();
      await pause();
      checkCancelled(job);
      setStage(job, "saving", "正在保存无冲突记录");
      if (local.revision !== operationStore.revision) throw Error("本机数据已变化，请重新导入");
      await persistBusiness(planned.snapshot, "合并导入", {
        mode: "import", importedEvents: planned.importedEvents, importedAssets: planned.importedAssets, importResult: planned.receipt,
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
      showToast(pending ? `待处理 · ${pending.reason}` : "合并完成");
    } catch (error) {
      if (job.cancelled) job.stage = "cancelled";
      else {
        job.stage = "failed";
        job.error = error.message || "读取或保存失败";
        showToast(`导入失败 · ${job.error}`);
      }
      repaint();
    }
  }

  function start(file) {
    if (!file || usable() || operationSaving) return;
    if (!window.confirm(`确定导入「${file.name}」（${formatSize(file.size)}）？\n\n无冲突的记录会合并到本机，有冲突的记录留待处理。导入前会保留本机版本。`)) return;
    return runImport(file);
  }

  function refreshBusinessViews() {
    state.failedCovers.clear();
    state.coverRetries.clear();
    state.selectedYear = state.records.length ? "all" : businessYear();
    state.lifeYear = state.lifeRecords.length ? "all" : businessYear();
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
    const counts = { added: 0, updated: 0, duplicate: 0, retained: 0, pending: 0, discarded: 0 };
    for (const row of receipt.rows[name]) counts[row.status]++;
    for (const item of receipt.conflicts) if (item.section === name && item.status !== "resolved") counts[item.status]++;
    return counts;
  }

  function resultView() {
    const id = pathId();
    if (!id && run && run.stage !== "done") {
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
    const hasWrites = known.some(section => result.rows[section].some(row => ["added", "updated"].includes(row.status)));
    const blocks = known.map(section => {
      const rows = result.rows[section].filter(row => !["duplicate", "retained"].includes(row.status));
      const skipped = result.rows[section].filter(row => ["duplicate", "retained"].includes(row.status));
      const discarded = result.conflicts.filter(item => item.section === section && item.status === "discarded").map(item => ({ name: item.name, status: "discarded", detail: item.reason }));
      const limit = visibleCount.get(section) || 20;
      const hasSource = result.present[section] || result.rows[section].length || result.conflicts.some(item => item.section === section);
      return `<section class="import-block" id="import-section-${section}"><h3>${data.sections[section]}</h3>
        ${rows.length ? details(rows.slice(0, limit)) : `<p>${hasSource ? "本组暂无已新增或更新的记录" : "文件未包含"}</p>`}
        ${rows.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${rows.length}）</button>` : ""}
        ${skipped.length ? `<details><summary>重复或保留本机（${skipped.length}）</summary>${details(skipped.slice(0, limit))}
          ${skipped.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${skipped.length}）</button>` : ""}</details>` : ""}
        ${discarded.length ? `<details><summary>已丢弃（${discarded.length}）</summary>${details(discarded.slice(0, limit))}
          ${discarded.length > limit ? `<button class="import-link" type="button" data-import-more="${section}">展开更多（${limit} / ${discarded.length}）</button>` : ""}</details>` : ""}</section>`;
    }).join("");
    const title = pending.length ? hasWrites ? "无冲突记录已导入" : "有待处理的冲突" : "导入完成";
    return `<section class="page import-page" id="importPage"><h2>${title}</h2><p>${e(result.name)}${pending.length ? ` · ${pending.length} 项待处理` : hasWrites ? "" : " · 本机数据无变化"}</p>
      ${blocks}
      ${pending.length ? `<section class="import-block"><h3>待处理冲突</h3>${conflictsTable(pending.slice(0, visibleCount.get("conflicts") || 20), true)}
        ${pending.length > (visibleCount.get("conflicts") || 20) ? '<button class="import-link" type="button" data-import-more="conflicts">展开更多冲突</button>' : ""}</section>` : ""}
      <section class="import-block"><h3>本次导入汇总</h3><table class="import-table import-summary"><thead><tr><th scope="col">大类</th><th scope="col">新增</th><th scope="col">更新</th><th scope="col">跳过</th><th scope="col">待处理</th><th scope="col">已丢弃</th></tr></thead><tbody>
        ${known.map(section => {
          const count = summaryFor(result, section);
          return `<tr><th scope="row"><button class="import-link" type="button" data-import-jump="${section}">${data.sections[section]}</button></th><td>${count.added}</td><td>${count.updated}</td><td>${count.duplicate + count.retained}</td><td>${count.pending}</td><td>${count.discarded}</td></tr>`;
        }).join("")}</tbody></table>
        <p>本机储蓄入账 ${result.savingsDelta < 0 ? "-" : "+"}¥${(Math.abs(result.savingsDelta) / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2 })}</p>
      </section><div class="import-actions">${pending.length ? '<button type="button" data-import-review="" class="import-primary">处理冲突</button>' : ""}
        <button type="button" data-go="profile">${pending.length ? "稍后处理" : "返回资料保险箱"}</button></div></section>`;
  }

  const cell = value => e(value == null || value === "" ? "未填写" : value);

  function editCell(item) {
    const label = e(item.label);
    const input = Array.isArray(item.type)
      ? `<select name="${item.key}" aria-label="${label}">${item.type.map(option => `<option ${option === item.value ? "selected" : ""}>${e(option)}</option>`).join("")}</select>`
      : `<input name="${item.key}" aria-label="${label}" ${item.type === "money" ? 'inputmode="decimal"' : item.type === "integer" ? 'inputmode="numeric"' : ""} value="${e(item.value)}">`;
    return `${input}<div class="import-pick">
      ${item.local != null ? `<button type="button" data-import-field="${item.key}" data-source="local">用本机</button>` : ""}
      ${item.incoming != null ? `<button type="button" data-import-field="${item.key}" data-source="incoming">用备份</button>` : ""}</div>`;
  }

  function paymentEditor(item, editing) {
    const prep = item.value;
    const tag = info => info ? `${cell(info.date)} · ¥${cell(info.amount)}` : "无此付款";
    return `<tr><th scope="row">${prep.type === "deposit" ? "定金" : prep.type === "purchase" ? "购买付款" : "补款"}</th><td>${tag(item.local)}</td><td>${tag(item.incoming)}</td><td>${editing
      ? `<label class="import-check"><input type="checkbox" checked name="keep-${item.position}">保留</label>
         <input aria-label="付款日期" name="date-${item.position}" value="${e(prep.date)}"><input aria-label="付款金额" inputmode="decimal" name="amount-${item.position}" value="${e(prep.amount)}">
         ${prep.type === "balance" ? `<details><summary>应补和说明</summary><input aria-label="应补金额" inputmode="decimal" name="expected-${item.position}" value="${e(prep.expectedDueAmount)}">
           <input aria-label="补款说明" name="explanation-${item.position}" maxlength="800" value="${e(prep.explanation)}"></details>` : ""}
         <input type="hidden" name="source-${item.position}" value="${item.local ? "local" : "incoming"}"><div class="import-pick">
           ${item.local ? `<button type="button" data-import-payment="${item.position}" data-source="local">用本机</button>` : ""}
           ${item.incoming ? `<button type="button" data-import-payment="${item.position}" data-source="incoming">用备份</button>` : ""}
         </div>` : tag(prep)}</td></tr>`;
  }

  function activeConflict() {
    return review?.receipt?.conflicts.find(item => item.id === selected && item.status === "pending");
  }

  function conflictsView() {
    const id = pathId();
    if (!id) return '<section class="page import-page" id="importPage"><p>暂无待处理记录。</p><button type="button" data-go="profile">返回资料保险箱</button></section>';
    if (!review || review.receipt?.id !== id) return '<section class="page import-page" id="importPage"><p>正在读取待处理记录…</p><button type="button" data-go="profile">返回资料保险箱</button></section>';
    const remaining = review.receipt.conflicts.filter(item => item.status === "pending");
    const resultButton = '<button type="button" data-import-return>返回导入结果</button>';
    const pending = activeConflict();
    if (!pending) return `<section class="page import-page" id="importPage"><h2>冲突已处理完</h2><div class="import-actions">${resultButton}</div></section>`;
    const draft = data.conflictView(pending, review.snapshot);
    return `<section class="page import-page" id="importPage">
      <label class="import-choice">待处理记录<select data-import-select aria-label="待处理记录">${remaining.map(item => `<option value="${e(item.id)}" ${selected === item.id ? "selected" : ""}>${data.sections[item.section]} · ${e(item.name)}</option>`).join("")}</select></label>
      <h2>${e(pending.name)}</h2><p>${e(pending.reason)}</p>
      <form id="importConflictForm"><p class="import-error" role="alert">${e(reviewError || draft.error || "")}</p>
      ${draft.fields.length ? `<table class="import-table import-compare"><thead><tr><th scope="col">字段</th><th scope="col">本机值</th><th scope="col">备份值</th><th scope="col">合并后</th></tr></thead><tbody>
        ${draft.fields.map(item => `<tr><th scope="row">${e(item.label)}</th><td>${cell(item.local)}</td><td>${cell(item.incoming)}</td><td>${editMode ? editCell(item) : cell(item.value)}</td></tr>`).join("")}
        ${draft.payments.map(item => paymentEditor(item, editMode)).join("")}</tbody></table>
        <p class="import-preview" data-import-preview aria-live="polite"></p>` : '<p>历史日志和图片保留来源内容。此项可丢弃，原有记录会继续保留。</p>'}
      <div class="import-actions">
        ${editMode ? '<button type="submit" class="import-primary">保存并合并</button>' : draft.fields.length ? `<button type="button" class="import-primary" data-import-edit>编辑后合并</button>
          <button type="button" data-import-apply ${draft.auto ? "" : "disabled"}>直接合并</button>` : ""}
        <button type="button" data-import-discard>丢弃这条导入</button>${resultButton}
      </div></form></section>`;
  }

  async function saveResolution(action, form = null) {
    if (processing || operationSaving) return;
    const active = activeConflict();
    if (!active) return;
    const id = review.receipt.id;
    const currentVersion = review.receipt.version;
    const currentRevision = review.revision;
    processing = true;
    try {
      const saved = await operationStore.archive({ importId: id });
      if (!saved.receipt) throw Error("这份导入结果已不可用");
      if (saved.revision !== currentRevision || saved.receipt.version !== currentVersion) {
        review = saved;
        result = saved.receipt;
        selected = saved.receipt.conflicts.find(item => item.id === selected && item.status === "pending")?.id || saved.receipt.conflicts.find(item => item.status === "pending")?.id;
        editMode = false;
        reviewError = "本机数据或处理结果有更新，请核对新值后再保存。";
        repaint();
        return;
      }
      const draft = data.conflictView(active, saved.snapshot);
      if (action === "direct" && !draft.auto) throw Error("请先编辑并核对需要你选择的字段");
      const value = action === "discard" ? null : data.candidate(active, draft, form);
      const planned = data.resolve(saved, active, value, action === "discard");
      // A different tab may have committed unrelated changes before this review was opened.
      if (saved.revision !== operationStore.revision) {
        const latest = await operationStore.getState();
        if (latest.revision !== saved.revision) throw Object.assign(Error("本机数据有更新，请重新核对"), { code: "STALE_REVISION" });
        operationStore.revision = latest.revision;
        operationStore.snapshot = latest.snapshot;
        operationStore.backups = latest.backups || [];
        applyBusinessSnapshot(latest.snapshot);
      }
      await persistBusiness(planned.snapshot, "处理导入冲突", {
        mode: "import", note: `处理备份中的「${active.name}」`, importedEvents: planned.importedEvents, importedAssets: planned.importedAssets, importResult: planned.receipt,
      });
      result = planned.receipt;
      review = { revision: operationStore.revision, snapshot: operationStore.snapshot, receipt: result };
      selected = result.conflicts.find(item => item.status === "pending")?.id || "";
      editMode = false;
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
      const entry = conflicts ? await operationStore.archive({ importId: id }) : await operationStore.getState(`import:${id}`);
      if (pathId() !== id || state.route !== (conflicts ? "import-conflicts" : "import-result")) return;
      if (!entry?.receipt) {
        history.replaceState(history.state, "", "#/import-result");
        repaint();
        return;
      }
      result = entry.receipt;
      if (conflicts) {
        review = entry;
        selected = selected && activeConflict() ? selected : result.conflicts.find(item => item.status === "pending")?.id;
      }
      repaint();
    } catch { showToast("读取导入结果失败，请稍后重试"); }
    finally { if (openingResult === key) openingResult = ""; }
  }

  function goToResult(id = pathId()) {
    navigate("import-result", { id });
  }

  function bind() {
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
    root.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const key = button.dataset;
      if (Object.hasOwn(key, "importCancel")) {
        if (!usable() || run.stage === "saving") return;
        run.cancelled = true;
        run.reader?.abort();
        run.stage = "cancelled";
        run.file = null;
        repaint();
      } else if (Object.hasOwn(key, "importRetry")) runImport(run.file);
      else if (Object.hasOwn(key, "importMore")) {
        const section = button.closest("section");
        const folded = button.closest("details");
        const foldIndex = folded && section ? [...section.querySelectorAll(":scope > details")].indexOf(folded) : -1;
        const top = content.scrollTop;
        visibleCount.set(key.importMore, (visibleCount.get(key.importMore) || 20) + 20);
        repaint();
        content.scrollTop = top;
        if (section?.id && foldIndex >= 0) document.getElementById(section.id)?.querySelectorAll(":scope > details")[foldIndex]?.setAttribute("open", "");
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
      } else if (Object.hasOwn(key, "importApply")) saveResolution("direct");
      else if (Object.hasOwn(key, "importDiscard")) saveResolution("discard");
      else if (key.importField || key.importPayment != null) {
        const form = root.querySelector("form");
        const draft = data.conflictView(activeConflict(), review.snapshot);
        if (key.importField) {
          const item = draft.fields.find(field => field.key === key.importField);
          form.elements[item.key].value = item[key.source] ?? "";
        } else {
          const item = draft.payments[Number(key.importPayment)][key.source];
          for (const field of ["date", "amount"]) form.elements[`${field}-${key.importPayment}`].value = item[field] ?? "";
          const expected = form.elements[`expected-${key.importPayment}`];
          const explanation = form.elements[`explanation-${key.importPayment}`];
          if (expected) expected.value = item.expectedDueAmount ?? "";
          if (explanation) explanation.value = item.explanation ?? "";
          form.elements[`source-${key.importPayment}`].value = key.source;
        }
        preview(form);
      }
    });
    root.querySelector("[data-import-select]")?.addEventListener("change", event => {
      selected = event.target.value;
      editMode = false;
      reviewError = "";
      repaint();
    });
    const form = root.querySelector("#importConflictForm");
    if (form) {
      form.addEventListener("submit", event => { event.preventDefault(); saveResolution("edit", new FormData(form)); });
      form.addEventListener("input", () => preview(form));
      preview(form);
    }
  }

  function preview(form) {
    const label = form.querySelector("[data-import-preview]");
    const item = activeConflict();
    if (!item || !label) return;
    const draft = data.conflictView(item, review.snapshot);
    try {
      const next = data.candidate(item, draft, editMode ? new FormData(form) : null);
      if (item.section === "collection") label.textContent = `合并后累计实付 ¥${(scope.MiniInvestment.paidCents(next) / 100).toLocaleString("zh-CN")}`;
      else if (item.section === "savings" && item.kind !== "flow") {
        const amount = scope.MiniProgramData.savingsActualDelta(draft.local?.confirmed === "已确认" ? draft.local.actual : null, next.confirmed ? next.actual : null);
        label.textContent = `本机入账 ${amount < 0 ? "-" : "+"}¥${Math.abs(amount).toLocaleString("zh-CN")}`;
      } else label.textContent = `合并后金额 ¥${next.amount.toLocaleString("zh-CN")}`;
    } catch (error) { label.textContent = error.message; }
  }

  scope.MiniImportUI = { start, loadIndex, bind, profileLinks, resultView, conflictsView, goToResult };
})(window);
