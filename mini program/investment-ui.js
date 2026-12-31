(function exposeInvestmentUI(scope) {
  "use strict";
  const I = scope.MiniInvestment;
  const F = scope.MiniInvestmentFixtures;
  const CHECKPOINT_KEY = "wanwu-investment-test-checkpoint-v1";
  const RUN_KEY = "wanwu-investment-test-run-v1";
  const VIEW_KEY = "wanwu-investment-view-v1";
  const scheduleDefaults = { scheduleLimit: 20, undatedLimit: 20 };
  const labels = { purchase: "购买 / 预定", balance: "已补款", due: "待补款", refund: "商家退款", planned: "待上架", listed: "已上架", paused: "暂停出售", sold: "已售出" };
  let dialog = null;

  function initialState() {
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "{}"); } catch {}
    const date = I.today();
    return { boardMonth: date.slice(0, 7), boardDate: date, calendarMonth: date.slice(0, 7), calendarDate: date, calendarYear: Number(date.slice(0, 4)), scheduleType: "payment", search: "", category: "全部分类", eventType: "all", monthlyMonth: date.slice(0, 7), monthlySearch: "", monthlyType: "all", monthlyLimit: 20, monthlyMode: "list", monthlyDate: date, monthlyRangeDate: "", monthlyScope: "month", monthlyCategory: "全部分类", monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 }, monthlyChartCollapsed: false, noteSearch: "", noteCategory: "全部分类", preorderFilter: "active", saleFilter: "active", noteLimit: 20, ...scheduleDefaults, ...saved };
  }
  const view = () => state.investment;
  function persistView() {
    // Pending text belongs to its browser history entry, not a new records page.
    const { monthlySearchDraft, noteDraft, ...saved } = view();
    try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(saved)); } catch {}
  }
  function refresh(keepScroll = true) {
    const scroll = content.scrollTop;
    persistView();
    render();
    if (keepScroll) content.scrollTo({ top: scroll, behavior: "instant" });
  }
  const amount = (value) => value == null ? "金额待定" : investmentMoney(value / 100);
  const empty = (message) => `<div class="inv-empty">${escapeHtml(message)}</div>`;
  function panel(title, subtitle, action, body, className = "") {
    const isNotes = action === "preorder" || action === "sale";
    const eyebrow = action === "preorder" ? "PREORDER TASKS" : "RESALE NOTES";
    return `<section class="inv-panel ${isNotes ? "inv-notes-panel" : ""} ${className}"><header class="inv-panel-head"><div>${isNotes ? `<span class="inv-panel-label">${eyebrow}</span>` : ""}<h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ""}</div><button type="button" class="text-action${isNotes ? " inv-note-more" : ""}" data-inv-more="${action}">${isNotes ? '<i data-lucide="list-todo" aria-hidden="true"></i>' : ""}<span>更多 ›</span></button></header>${body}</section>`;
  }
  function imageMarkup(record) {
    const image = getRecordImage(record);
    return image ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" data-inv-cover />` : `<i data-lucide="package-open"></i>`;
  }
  const refundPending = I.pendingPreorderRefund;
  const preorderTask = record => refundPending(record) || Boolean(I.pendingPreorderSale(record) || I.stage(record));
  function preorderCards() {
    const scheduled = I.previewPreorders(state.records);
    const scheduledIds = new Set(scheduled.map(record => record.id));
    return [...scheduled, ...state.records.filter(record => !scheduledIds.has(record.id) && preorderTask(record))];
  }
  function preorderTaskTotal(records) {
    const payments = records.filter(record => I.stage(record) === "payment").length;
    const arrivals = records.filter(record => I.stage(record) === "arrival").length;
    const tasks = { buyer: 0, receipt: 0, settlement: 0 };
    for (const record of records) {
      const { buyerTask } = collectionLedger.salePaymentState(record);
      if (buyerTask) tasks[buyerTask] += 1;
    }
    const refunds = records.filter(refundPending).length;
    const { buyer: buyers, receipt: awaitingReceipt, settlement: awaitingSettlement } = tasks;
    return { payments, arrivals, buyers, awaitingReceipt, awaitingSettlement, refunds, collections: records.filter(preorderTask).length,
      total: payments + arrivals + buyers + awaitingReceipt + awaitingSettlement + refunds };
  }
  function preorderTaskCounts(records) {
    const { payments, arrivals, buyers, awaitingReceipt, awaitingSettlement, refunds } = preorderTaskTotal(records);
    return [`${payments} 待补款`, `${arrivals} 待到货`, buyers && `${buyers} 待买家确认`, awaitingReceipt && `${awaitingReceipt} 待到账`,
      awaitingSettlement && `${awaitingSettlement} 待结清`, refunds && `${refunds} 待退款`].filter(Boolean).join(" · ");
  }
  const paymentAction = record => I.totalCents(record) == null ? "confirm-price" : "payment";
  function recordCard(record, kind = "preorder", showPlan = false) {
    const isSale = kind === "sale";
    const stage = I.stage(record);
    const sale = record.sale || {};
    const payment = isSale ? null : collectionLedger.salePaymentState(record);
    const buyer = payment?.buyer;
    const status = isSale ? labels[sale.status] || "待上架" : preorderStageLabel(record);
    const arrivalLabel = record.status === "已卖出" ? "商家待到货" : "已付清";
    const value = isSale ? sale.targetPrice == null ? "售价待填写" : amount(I.cents(sale.targetPrice))
      : stage === "payment" ? amount(I.dueCents(record))
        : refundPending(record) ? "待商家退款" : stage === "arrival" ? arrivalLabel : amount(I.netPaidCents(record));
    const receiptDetails = buyer ? [
      ["已到账", payment.received],
      ["预计待到账", payment.remaining > 0 || payment.received == null ? payment.remaining : null],
    ].filter(([, cents]) => cents != null) : [];
    const canConfirmBuyer = buyer && !I.preorderBuyerConfirmationProblem(record);
    const buyerAction = canConfirmBuyer ? payment.received != null && !buyer.buyerConfirmedDate ? "buyer-received" : "buyer-confirm" : "";
    const merchantAction = stage === "payment" ? paymentAction(record) : stage === "arrival" ? "arrival" : refundPending(record) ? "refund" : "";
    const actions = (isSale ? [!record.archived && "sale"] : [merchantAction, buyerAction]).filter(Boolean);
    const actionLabel = { sale: "管理待卖", payment: "登记补款", "confirm-price": "确认总价", "buyer-received": "确认买家收货",
      "buyer-confirm": payment?.received != null ? "确认全部结清" : buyer?.buyerConfirmedDate ? "确认实际到账" : "确认买家收货",
      refund: "登记退款", arrival: "确认到货" };
    const actionButtons = actions.map(action => `<button type="button" class="inv-small-button" data-inv-action="${action}" data-id="${escapeHtml(record.id)}">${actionLabel[action]}</button>`).join("");
    const plan = showPlan && stage ? I.schedule(record, stage) : null;
    const timing = plan ? `${stage === "payment" ? "补款" : "到货"} ${plan.label}${plan.date && plan.date < I.today() ? " · 已逾期" : ""}` : "";
    const actionMarkup = actions.length > 1 ? `<div class="inv-note-actions">${actionButtons}</div>` : actionButtons;
    const preorderInfo = [
      record.archived ? "已归档" : "",
      record.preorderChannel || "渠道待补充",
      record.preorderShop || "店铺待补充",
      record.preorderCancellation ? "预定已取消" : stage === "payment" ? "商家待补款" : stage === "arrival" && buyer ? "商家待到货" : "商家已结清",
    ].filter(Boolean).join(" · ");
    const buyerStatus = ({ buyer: "待买家确认", receipt: "待到账", settlement: "待结清" })[payment?.buyerTask];
    const primaryValue = buyer && stage !== "payment" ? "" : `<strong>${value}</strong>`;
    const noteValues = buyer ? `<div class="inv-note-values">${primaryValue}<span class="inv-buyer-status">${buyerStatus}</span>
      ${receiptDetails.map(([label, cents]) => `<span>${label}</span><strong class="inv-receipt-value">${fittedMoney(amount(cents))}</strong>`).join("")}</div>` : primaryValue;
    const description = [timing, buyer ? buyerStatus : status, ...receiptDetails.map(([label, cents]) => `${label} ${amount(cents)}`),
      buyer && stage === "arrival" ? "商家待到货" : !buyer || stage === "payment" ? value : ""].filter(Boolean).join("，");
    return `<article class="inv-note ${isSale ? "sale-note" : stage === "arrival" ? "arrival-note" : "payment-note"}${buyer ? " inv-note-buyer" : ""}" data-inv-detail="${escapeHtml(record.id)}" data-detail-kind="${kind}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(record.name)} 详情，${escapeHtml(description)}">
      <div class="inv-note-cover">${imageMarkup(record)}</div><div class="inv-note-main"><h3 title="${escapeHtml(record.name || "未命名藏品")}">${escapeHtml(record.name || "未命名藏品")}</h3>${isSale ? record.archived ? '<p class="inv-preorder-meta">已归档</p>' : "" : `<p class="inv-preorder-meta" title="${escapeHtml(preorderInfo)}">${escapeHtml(preorderInfo)}</p>`}${timing ? `<p class="inv-preorder-meta">${timing}</p>` : ""}<div class="inv-note-bottom">${noteValues}${actionMarkup}</div></div></article>`;
  }
  function recentPrompt(extra = "") {
    const records = preorderCards();
    const add = '<div class="dashboard-add-slot"></div>';
    if (!records.length && !extra) {
      return `<section class="inv-panel inv-recent inv-recent-empty">
        <button type="button" data-inv-more="preorder" aria-label="近期没有待处理事项，查看全部预定待办">
          <strong>近期要处理</strong><span>暂无待办　›</span>
        </button>${add}
      </section>`;
    }
    return `<section class="inv-panel inv-recent"><header class="inv-panel-head">
      <div><h2>近期要处理</h2>${records.length ? `<p>${preorderTaskCounts(records)}</p>` : ""}</div>
      ${extra ? '<button class="text-action" type="button" data-go="tasks">查看全部 ›</button>'
        : '<button class="text-action" type="button" data-inv-more="preorder" aria-label="查看全部预定待办">查看预定 ›</button>'}${add}
      </header>${extra}${records.slice(0, 3).map((record) => recordCard(record)).join("")}</section>`;
  }
  function boardView() {
    const preorders = preorderCards();
    const sales = I.activeSales(state.records.filter(record => !buyerSale(record)));
    const planned = sales.filter((record) => record.sale.status === "planned").length;
    return `<section class="page inv-page"><div class="inv-intro"><p class="eyebrow">INVESTMENT BOARD</p><h2>每一笔喜欢，都有安排</h2><p>预定、待卖与收藏投入，放在一起看。</p></div>${panel("预定待办", preorderTaskCounts(preorders), "preorder", preorders.length ? preorders.slice(0, 3).map((record) => recordCard(record)).join("") : empty("预定待办已全部处理。"))}${panel("闲鱼待卖", `${planned} 待上架 · ${sales.length - planned} 已上架`, "sale", sales.length ? sales.slice(0, 3).map((record) => recordCard(record, "sale")).join("") : empty("还没有待卖藏品，可在藏品详情加入"))}${panel("投资日历", "购买与实际补款按日期记录", "calendar-board", calendarMarkup(false), "inv-calendar-preview")}</section>`;
  }
  function filteredRecords() {
    const { search, category } = recordsQuery();
    const matches = I.investmentFilter({ search, category, preorder: true });
    return state.records.filter(record => matches(record, search
      ? (record.payments || []).map(entry => entry.explanation).join(" ") : ""));
  }
  function eventAmount(event) {
    const known = event.cents == null ? "" : amount(event.cents);
    if (event.legacyPendingCents) return known
      ? `${known}<small>另有 ${amount(event.legacyPendingCents)} 付款日待核对</small>`
      : `${amount(event.legacyPendingCents)}<small>付款日待核对</small>`;
    return known || (event.eventType === "due" ? "金额待定" : "金额待补充");
  }
  function summaryMoney(summary) {
    return summary.allUnknown ? "金额待定" : fittedMoney(amount(summary.amountCents));
  }
  function dueSummaryMarkup(label, due) {
    return `${label}${due.partial ? "（已知）" : ""}<strong>${summaryMoney(due)}</strong>${due.partial ? `另 ${due.unknownAmounts} 笔待定` : ""}`;
  }
  function dueDescription(due) {
    if (due.allUnknown) return "金额待定";
    const value = amount(due.amountCents);
    return due.partial ? `已知${value}，另${due.unknownAmounts}笔待定` : value;
  }
  function legacyPendingNote(summary, className) {
    return summary.legacyPendingCents
      ? `<p class="${className}">按购买日期暂记 ${amount(summary.legacyPendingCents)}，实际付款日期待核对。</p>` : "";
  }
  function eventRow(event) {
    return `<button class="inv-event-row" type="button" data-event-id="${escapeHtml(event.id)}" data-inv-detail="${escapeHtml(event.recordId)}" data-detail-kind="calendar"><span class="inv-event-type ${event.eventType}">${labels[event.eventType]}</span><span>${escapeHtml(event.name)}</span><strong>${eventAmount(event)}</strong></button>`;
  }
  function calendarMarkup(full, events = I.calendarEvents(state.records)) {
    const key = full ? "calendar" : "board";
    const month = full ? view().monthlyMonth : view().boardMonth;
    const selected = full ? view().monthlyDate : view().boardDate;
    // The detailed calendar and the list share the same filtered events.
    const map = new Map();
    events.forEach((event) => map.set(event.date, [...(map.get(event.date) || []), event]));
    const selectedEvents = map.get(selected) || [];
    const monthOnly = map.get(month) || [];
    // Keep the user's selected day. Offer the first dated match without
    // treating a month-only record as an event on the first of the month.
    const matchedDay = full && !selectedEvents.length && (view().monthlySearch || view().monthlyCategory !== "全部分类")
      ? [...map.keys()].filter(date => date.startsWith(month + "-") && I.dateValue(date)).sort()[0] : "";
    const dayLink = matchedDay
      ? `<button type="button" class="inv-load-more" data-matched-day="${matchedDay}">查看 ${formatDate(matchedDay)} 的 ${map.get(matchedDay).length} 条匹配记录 ›</button>` : "";
    const undated = monthOnly.length ? `<div class="inv-day-heading"><b>已确认月份，日期待补</b><span>${monthOnly.length} 条</span></div><div class="inv-day-events">${monthOnly.map(eventRow).join("")}</div>` : "";
    const summary = I.monthSummary(state.records, month);
    return `<div class="inv-calendar" data-calendar="${key}">${full ? `<header class="inv-day-heading"><b>${month.slice(0, 4)} 年 ${month.slice(5, 7)} 月</b><button type="button" class="text-action" data-inv-today>今天</button></header>` : `<div class="inv-month-controls"><button type="button" data-inv-month-step="-1" data-scope="board" aria-label="上个月">‹</button><label><input type="month" value="${month}" data-inv-month="board" aria-label="看板日历月份" /></label><button type="button" data-inv-month-step="1" data-scope="board" aria-label="下个月">›</button></div>`}<div class="inv-calendar-week">${["一", "二", "三", "四", "五", "六", "日"].map((day) => `<span>${day}</span>`).join("")}</div><div class="inv-calendar-grid">${I.calendarCells(month).map((date) => `<button type="button" class="inv-day${date === selected ? " selected" : ""}${date === I.today() ? " today" : ""}${date.startsWith(month) ? "" : " other-month"}" data-inv-date="${date}" data-scope="${key}" aria-label="${date}，${map.get(date)?.length || 0}条记录" aria-pressed="${date === selected}"><span>${Number(date.slice(-2))}</span><i>${[...new Set((map.get(date) || []).map((event) => event.eventType))].map((type) => `<b class="${type}"></b>`).join("")}</i></button>`).join("")}</div><div class="inv-calendar-legend"><span><i class="purchase"></i>购买</span><span><i class="balance"></i>已补款</span><span><i class="due"></i>待补款</span>${events.some(event => event.eventType === "refund" && event.date.startsWith(month)) ? '<span><i class="refund"></i>商家退款</span>' : ""}</div><div class="inv-day-heading"><b>${formatDate(selected)}</b><span>${selectedEvents.length} 条记录</span></div><div class="inv-day-events">${selectedEvents.length ? selectedEvents.slice(0, full ? view().monthlyDayLimit : 3).map(eventRow).join("") : empty("这一天没有投资记录") + dayLink}</div>${full ? `${selectedEvents.length > view().monthlyDayLimit ? `<button type="button" class="inv-load-more" data-records-day-load>加载更多当天记录（${view().monthlyDayLimit}/${selectedEvents.length}）</button>` : ""}<button type="button" class="monthly-calendar-link" data-records-day-details>查看该日明细 ›</button>${undated}` : `${selectedEvents.length > 3 ? `<p class="inv-footnote">当天共 ${selectedEvents.length} 条，完整记录请点右上角更多</p>` : ""}${undated}<div class="inv-month-summary"><div>本月实付<strong>${fittedMoney(amount(summary.paidCents))}</strong></div><div>${dueSummaryMarkup("本月待补款", summary.due)}</div></div>${archiveNotice(month)}${legacyPendingNote(summary, "inv-footnote")}${summary.unknownAmounts > summary.due.unknownAmounts ? `<p class="inv-footnote">本月 ${summary.unknownAmounts} 条记录金额待核对，尚未计入金额汇总。</p>` : ""}`}</div>`;
  }
  const sameCategory = (first, second) => MiniProgramData.categoryKey(first) === MiniProgramData.categoryKey(second);
  function sameSearch(first, second) {
    const key = value => I.investmentTerms(value).sort().join(" ");
    return key(first) === key(second);
  }
  function categoryOptions(selected) {
    const categories = MiniProgramData.normalizeCategoryConfig([], state.records, []);
    if (selected && selected !== "全部分类" && !categories.some(category => sameCategory(category.name, selected))) categories.push({ name: selected });
    return ["全部分类", ...categories.map(category => category.name)].map((category) => `<option ${sameCategory(selected, category) ? "selected" : ""}>${escapeHtml(category)}</option>`).join("");
  }
  function archiveNotice(period, type = "payment", records = state.records) {
    const archived = records.some(record => {
      if (!record.archived || I.stage(record) !== type) return false;
      const plan = I.schedule(record, type);
      return period.length === 7 ? plan.date.startsWith(period) : !plan.year || plan.year === Number(period);
    });
    if (!archived) return "";
    const task = type === "payment" ? "补款" : "到货";
    return `<div class="inv-panel-head inv-archive-notice"><p>本期${task}不含已归档项目</p><button type="button" class="text-action" data-inv-more="preorder" data-preorder-filter="archived">查看归档待办 ›</button></div>`;
  }
  function scheduleMarkup() {
    const type = view().scheduleType;
    const records = filteredRecords();
    const summary = I.scheduleSummary(records, type, view().calendarYear);
    const years = [...new Set([Number(I.today().slice(0, 4)), Number(view().calendarYear), ...records.flatMap((record) => [I.schedule(record, "payment").year, I.schedule(record, "arrival").year]).filter(Boolean)])].sort((a, b) => a - b);
    const otherType = type === "payment" ? "arrival" : "payment";
    const other = I.scheduleSummary(records, otherType, view().calendarYear);
    const counts = { [type]: summary.count, [otherType]: other.count };
    const undatedCounts = { [type]: summary.unknown.length, [otherType]: other.unknown.length };
    const undatedLinks = ["payment", "arrival"].filter(stage => undatedCounts[stage]).map(stage => {
      const title = stage === "payment" ? "待补款" : "待到货";
      const count = undatedCounts[stage];
      return `<button type="button" class="text-action" data-undated-stage="${stage}" aria-label="查看日期待定的 ${count} 项${title}">${title} ${count} ›</button>`;
    }).join("");
    const undatedNav = undatedLinks ? `<div class="inv-undated-links"><span>日期待定</span>${undatedLinks}</div>` : "";
    const applied = Boolean(view().monthlySearch || view().monthlyCategory !== "全部分类");
    const label = type === "payment" ? "待补款" : "待到货";
    const archive = archiveNotice(String(view().calendarYear), type, records);
    const emptyMessage = applied
      ? `当前筛选下没有 ${view().calendarYear} 年的${label}项目`
      : summary.unknown.length
        ? `${view().calendarYear} 年没有已排期的${label}项目，日期待定的项目见下方`
        : `${view().calendarYear} 年没有${archive ? "未归档的" : ""}${label}项目，可切换年份查看`;
    // Preserve this year's totals. When the tab is empty, offer the nearest
    // matching year for each active stage, including the other tab.
    let yearLinks = "";
    if (applied && !summary.count) {
      const alternatives = { payment: new Map(), arrival: new Map() };
      for (const record of records) {
        const stage = I.stage(record);
        if (record.archived || !stage) continue;
        const { year } = I.schedule(record, stage);
        const matches = alternatives[stage];
        if (year) matches.set(year, (matches.get(year) || 0) + 1);
      }
      const distance = year => Math.abs(year - view().calendarYear);
      yearLinks = [type, otherType].map(stage => {
        const matches = alternatives[stage];
        const [year] = [...matches.keys()].sort((a, b) => distance(a) - distance(b) || a - b);
        if (!year) return "";
        const task = stage === "payment" ? "待补款" : "待到货";
        return `<button type="button" class="inv-load-more" data-matched-year="${year}" data-matched-stage="${stage}">查看 ${year} 年的 ${matches.get(year)} 项${task} ›</button>`;
      }).join("");
    }
    const byQuarter = summary.count - summary.dated;
    const timing = byQuarter
      ? (summary.dated ? `${byQuarter} 项仅确定季度` : "仅确定季度")
      : type === "arrival" ? `${summary.dated} 项已排期` : `分布在 ${summary.months} 个月`;
    const filterNotice = applied
      ? '<div class="inv-panel-head"><p>仅统计符合搜索和分类的安排</p><button type="button" class="text-action" data-schedule-clear>清除筛选</button></div>'
      : "";
    function grouped(rows, undated = false) {
      const limit = undated ? view().undatedLimit : view().scheduleLimit;
      const more = rows.length > limit
        ? `<button class="inv-load-more" type="button" data-inv-load="schedule" data-schedule-group="${undated ? "undated" : "dated"}">加载更多${undated ? "待定项目" : "安排"}（已显示 ${limit} / ${rows.length}）</button>` : "";
      let previous = "";
      return rows.slice(0, limit).map((record) => {
        const plan = I.schedule(record, type);
        const group = plan.date ? `${plan.date.slice(0, 4)} 年 ${Number(plan.date.slice(5, 7))} 月` : plan.quarter ? plan.label : "";
        const heading = group && previous !== group ? `<h3 class="inv-month-group"${plan.date ? ` tabindex="-1" data-schedule-month="${plan.date.slice(0, 7)}"` : ""}>${group}</h3>` : "";
        previous = group;
        return heading + recordCard(record, "preorder", Boolean(plan.date));
      }).join("") + more;
    }
    return `<section class="inv-panel inv-schedule"><header class="inv-panel-head"><div><h2>补款与到货安排</h2><p>按预计时间逐条查看</p></div><select data-inv-year aria-label="安排年份">${years.map((year) => `<option value="${year}" ${Number(view().calendarYear) === year ? "selected" : ""}>${year} 年</option>`).join("")}</select></header>${filterNotice}<div class="inv-segments" role="tablist" aria-label="安排类型">${["payment", "arrival"].map((item) => `<button type="button" role="tab" aria-selected="${type === item}" class="${type === item ? "active" : ""}" data-inv-schedule="${item}">${item === "payment" ? "补款日历" : "到货日历"} ${counts[item]}</button>`).join("")}</div>${undatedNav}<div class="inv-schedule-total ${type === "arrival" ? "arrival" : ""}"><div><b>${view().calendarYear} 年${type === "payment" ? "待补款" : "全款预定待到货"}</b><p>${summary.count} 项${summary.count ? ` · ${timing}` : ""}</p></div><div><small>${type === "arrival" ? "已付金额" : "待补金额"}${summary.partial ? "（已知）" : ""}</small><strong>${summaryMoney(summary)}</strong></div></div>${summary.partial ? `<p class="inv-footnote">其中 ${summary.unknownAmounts} 项金额待定，未计入总额。</p>` : ""}${archive}${summary.rows.length ? grouped(summary.rows) : empty(emptyMessage) + yearLinks}${summary.unknown.length ? `<div class="inv-undated"><h3 tabindex="-1">日期待定 <small>${summary.unknown.length} 项 · 不计入所选年度</small></h3>${grouped(summary.unknown, true)}</div>` : ""}</section>`;
  }
  function trendChartMarkup(month, { full = false, expanded = false } = {}) {
    const year = Number(month.slice(0, 4));
    const selectedMonth = Number(month.slice(5, 7));
    const months = Array.from({ length: 12 }, (_, index) => I.monthSummary(state.records, `${year}-${String(index + 1).padStart(2, "0")}`));
    const selected = months[selectedMonth - 1];
    const maximum = Math.max(0, ...months.flatMap(item => [item.paidCents, item.dueCents]));
    const minimum = Math.min(0, ...months.map(item => item.paidCents));
    const signed = minimum < 0;
    const baseline = signed ? Math.max(1, Math.min(68, Math.round(maximum / (maximum - minimum) * 69))) : 69;
    const height = value => {
      const available = value < 0 ? 69 - baseline : baseline;
      const scale = value < 0 ? -minimum : maximum;
      return value === 0 ? 1 : Math.min(available, Math.max(3, Math.round(Math.abs(value) / scale * available)));
    };
    const paidLabel = months.some(item => item.hasRefund) ? "净支出" : "已支付";
    return `<div class="trend-title"><h2>月度投入趋势</h2><strong ${full ? "data-monthly-month-label" : 'id="trendMonthLabel"'}>${String(selectedMonth).padStart(2, "0")} 月</strong></div>
      ${full ? `<div class="inv-month-controls monthly-trend-controls"><button type="button" data-monthly-step="-1" aria-label="上个月明细">‹</button><label><input type="month" data-monthly-month value="${month}" aria-label="明细月份" /></label><button type="button" data-monthly-step="1" aria-label="下个月明细">›</button></div><p class="trend-sub">点击月份查看明细</p>` : `<button type="button" class="trend-sub" data-trend-toggle aria-expanded="${expanded}" aria-controls="dashboardTrendDetails">${year} 年 · ${expanded ? "点击收起月份明细" : "点击月份查看明细"}</button>`}
      <div class="trend-totals${full ? " monthly-summary" : ""}"><div class="trend-total">${paidLabel}<strong>${fittedMoney(amount(selected.paidCents))}</strong></div><div class="trend-total">${dueSummaryMarkup("预计补款", selected.due)}</div></div>
      <div class="bars${signed ? " signed" : ""}" style="--zero-line:${baseline}px" role="group" aria-label="${year}年月度投入，点击月份切换">${months.map((item, index) => `<button type="button" class="bar-month ${index + 1 === selectedMonth ? "current" : ""}" ${full ? "data-monthly-chart-month" : "data-trend-month"}="${index + 1}" aria-pressed="${index + 1 === selectedMonth}" aria-label="${year}年${index + 1}月，${paidLabel}${amount(item.paidCents)}，预计补款${dueDescription(item.due)}"><span class="bar-columns" aria-hidden="true"><span class="bar-fill${item.paidCents < 0 ? " negative" : ""}" style="height:${height(item.paidCents)}px"></span><span class="bar-due" style="height:${height(item.dueCents)}px"></span></span><b>${String(index + 1).padStart(2, "0")}</b></button>`).join("")}</div>
      <div class="chart-legend"><span>${paidLabel}</span><span>预计补款</span></div>
      ${legacyPendingNote(selected, `trend-unknown${full ? " monthly-unknown" : ""}`)}
      ${selected.unknownAmounts > selected.due.unknownAmounts ? `<p class="trend-unknown${full ? " monthly-unknown" : ""}">本月 ${selected.unknownAmounts} 条记录金额待核对，未计入金额汇总。</p>` : ""}
      ${!full || view().monthlyMode === "list" ? archiveNotice(month) : ""}`;
  }
  function trendEventRow(event) {
    const titles = { purchase: "购买 / 预定", balance: "实际补款", due: "预计补款", refund: "商家退款" };
    return `<button type="button" class="trend-detail-row" data-event-id="${escapeHtml(event.id)}" data-inv-detail="${escapeHtml(event.recordId)}" data-detail-kind="calendar"><span class="trend-detail-kind ${event.eventType}">${titles[event.eventType]}</span><span class="trend-detail-main"><b title="${escapeHtml(event.name)}">${escapeHtml(event.name)}</b><small>${formatDate(event.date)}${event.date.length === 7 ? " · 日期待补" : ""}</small></span><strong>${eventAmount(event)}</strong></button>`;
  }
  function recordsQuery() { return { search: view().monthlySearch, category: view().monthlyCategory }; }
  function recordsParams(source = view()) {
    return { month: source.monthlyMonth, view: source.monthlyMode, date: source.monthlyDate, scope: source.monthlyScope, range: source.monthlyScope === "day" ? source.monthlyRangeDate : "", type: source.monthlyType, schedule: source.scheduleType, search: source.monthlySearch, category: source.monthlyCategory };
  }
  function recordsUrl(source = view()) {
    const params = new URLSearchParams();
    Object.entries(recordsParams(source)).forEach(([key, value]) => { if (value) params.set(key, value); });
    return `#/investment-records?${params}`;
  }
  function syncRecordsUrl() { history.replaceState(history.state, "", recordsUrl()); }
  function hydrateRecordsContext() {
    const params = new URLSearchParams(location.hash.split("?")[1] || "");
    const legacyCalendar = state.route === "investment-calendar";
    const month = params.get("month") || (legacyCalendar ? view().calendarMonth : view().monthlyMonth);
    view().monthlyMonth = I.dateValue(`${month}-01`) ? month : I.today().slice(0, 7);
    const mode = params.get("view") || (legacyCalendar ? "calendar" : state.route === "monthly-investment" ? "list" : view().monthlyMode);
    view().monthlyMode = mode === "calendar" ? "calendar" : "list";
    const date = params.get("date") || (legacyCalendar ? view().calendarDate : view().monthlyDate);
    view().monthlyDate = I.dateValue(date) && date.startsWith(view().monthlyMonth) ? date : I.today().startsWith(view().monthlyMonth) ? I.today() : `${view().monthlyMonth}-01`;
    const requestedType = params.get("type") || (state.route === "investment-records" ? "all" : legacyCalendar ? view().eventType : view().monthlyType);
    view().monthlyType = ["all", "purchase", "balance", "due", "refund"].includes(requestedType) ? requestedType : "all";
    for (const [param, field] of [["search", "monthlySearch"], ["category", "monthlyCategory"]]) if (params.has(param)) view()[field] = params.get(param);
    if (state.route === "investment-records") { view().monthlySearch = params.get("search") || ""; view().monthlyCategory = params.get("category") || "全部分类"; }
    view().monthlySearch = String(view().monthlySearch || "");
    view().monthlyCategory = String(view().monthlyCategory || "全部分类");
    const range = params.get("range") || view().monthlyRangeDate;
    view().monthlyScope = (params.get("scope") || view().monthlyScope) === "day" && I.dateValue(range) && range.startsWith(view().monthlyMonth) ? "day" : "month";
    view().monthlyRangeDate = view().monthlyScope === "day" ? range : "";
    view().calendarMonth = view().monthlyMonth;
    view().calendarDate = view().monthlyDate;
    view().calendarYear = Number(view().monthlyMonth.slice(0, 4));
    // Legacy focus links request a one-time scroll. The schedule parameter
    // survives refresh and copying the link without forcing another scroll.
    const stage = params.get("focus") || params.get("schedule");
    if (stage === "payment" || stage === "arrival") view().scheduleType = stage;
    if (state.route !== "investment-records") { const focus = params.get("focus"); syncRecordsUrl(); if (focus) history.replaceState(history.state, "", `${location.hash}&focus=${focus}`); }
  }
  function refreshRecords(keepScroll = false, focusSelector = "") {
    syncRecordsUrl();
    refresh(keepScroll);
    if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
    rememberRouteState();
  }
  function refreshRecordFilters(focusSelector) {
    const top = content.scrollTop;
    refreshRecords(true, focusSelector);
    // A short result list can clamp the previous scroll position.
    if (top > content.scrollHeight - content.clientHeight) {
      content.querySelector(".investment-records-page").style.minHeight = Math.ceil(content.clientHeight + top) + "px";
      content.scrollTo({ top, behavior: "instant" });
      rememberRouteState();
    }
  }
  function loadRecordPage(event, limitKey, selector) {
    const offset = view()[limitKey];
    view()[limitKey] += 20;
    if (limitKey === "noteLimit") {
      refresh(true);
      rememberRouteState();
    } else refreshRecords(true);
    if (event.detail !== 0) return;
    const rows = content.querySelectorAll(selector);
    const first = rows[offset];
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: "nearest", behavior: "instant" });
    rememberRouteState();
  }
  function setRecordsMonth(month, { date, keepScroll = false, focusSelector } = {}) {
    if (!I.dateValue(`${month}-01`)) { const input = content.querySelector("[data-monthly-month]"); if (input) input.value = view().monthlyMonth; return; }
    const changed = month !== view().monthlyMonth;
    if (!changed && (!date || date === view().monthlyDate)) return;
    Object.assign(view(), { monthlyMonth: month, monthlyDate: date || `${month}-01`, monthlyDayLimit: 20 });
    if (changed) Object.assign(view(), {
      monthlyLimit: 20, ...scheduleDefaults, monthlyScope: "month",
      monthlyRangeDate: "", monthlyScroll: { list: 0, calendar: 0 }
    });
    refreshRecords(keepScroll, focusSelector);
  }
  function revealRecordList() {
    const first = content.querySelector(".monthly-list .trend-detail-row, .monthly-list .inv-empty");
    if (!first) return;
    const bounds = content.getBoundingClientRect();
    const filters = content.querySelector(".monthly-type-tabs").getBoundingClientRect();
    const sticky = content.querySelector(".records-view-tabs").offsetHeight;
    // Keep the scope and first result together, below the sticky view switcher.
    if (first.getBoundingClientRect().bottom > bounds.bottom || filters.top < bounds.top + sticky) {
      content.scrollBy({ top: filters.top - bounds.top - sticky - 8, behavior: "instant" });
    }
  }
  function switchRecordsMode(mode, { day = false, keyboard = false } = {}) {
    if (!["list", "calendar"].includes(mode)) return;
    const current = view();
    if (current.monthlyMode === mode && !day) return;
    current.monthlyScroll = { ...current.monthlyScroll, [current.monthlyMode]: content.scrollTop };
    current.monthlyMode = mode;
    const sameDay = current.monthlyScope === "day" && current.monthlyRangeDate === current.monthlyDate;
    if (day && !sameDay) {
      current.monthlyScope = "day";
      current.monthlyRangeDate = current.monthlyDate;
      current.monthlyLimit = current.monthlyDayLimit;
      current.monthlyScroll.list = 0;
    } else if (mode === "calendar" && current.monthlyScope === "day") {
      current.monthlyDate = current.monthlyRangeDate;
    }
    syncRecordsUrl();
    refresh(false);
    const top = current.monthlyScroll[mode] || 0;
    content.scrollTo({ top, behavior: "instant" });
    if (day && !top) revealRecordList();
    if (keyboard) {
      const selector = day && !top ? "[data-records-whole-month]" : `[data-records-view="${mode}"]`;
      content.querySelector(selector)?.focus({ preventScroll: true });
    }
    rememberRouteState();
  }
  function enterRecords(patch, listFocus = null) {
    if (Object.hasOwn(patch, "monthlySearch")) patch = { ...patch, monthlySearchDraft: null };
    const next = { ...view(), ...patch };
    navigate("investment-records", { ...recordsParams(next), investmentContext: patch, listFocus });
  }
  function openMonthlyDetails(month) {
    if (!I.dateValue(`${month}-01`)) return showToast("请选择有效月份");
    enterRecords({ monthlyMonth: month, monthlyMode: "list", monthlyDate: I.today().startsWith(month) ? I.today() : `${month}-01`, monthlyScope: "month", monthlyRangeDate: "", monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "all", monthlyLimit: 20, monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 } });
  }
  function focusSchedule(keyboard = false) {
    syncRecordsUrl();
    const { monthlyMonth: month, scheduleType: type, calendarYear } = view();
    const rows = I.scheduleSummary(filteredRecords(), type, calendarYear).rows;
    const first = rows.findIndex(record => I.schedule(record, type).date.startsWith(month));
    // Reserve a full page for the target month even when it starts mid-page.
    const limit = Math.max(0, first) + 20;
    if (view().scheduleLimit < limit) { view().scheduleLimit = limit; refresh(false); }
    const heading = content.querySelector(`[data-schedule-month="${month}"]`);
    const target = heading || content.querySelector(".inv-schedule");
    target?.scrollIntoView({ block: "start", behavior: "instant" });
    if (keyboard) (heading || target?.querySelector("[data-inv-schedule].active"))?.focus({ preventScroll: true });
    rememberRouteState();
  }
  function openMonthlyPaymentSchedule(event) {
    const [first] = I.monthEvents(state.records, view().monthlyMonth, { eventType: "due" });
    if (!first) return showToast("本月暂无补款安排");
    // The link belongs to the unfiltered monthly total. Save the source view
    // through navigate() before applying the destination's filters.
    enterRecords({
      monthlyMode: "calendar", monthlyDate: first.date, monthlyScope: "month", monthlyRangeDate: "",
      monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "due",
      monthlyLimit: 20, monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 },
      scheduleType: "payment", ...scheduleDefaults
    }, event.detail === 0 ? { control: "monthly-calendar" } : null);
    focusSchedule(event.detail === 0);
  }
  function recordsView() {
    hydrateRecordsContext();
    const month = view().monthlyMonth;
    const events = I.monthEvents(state.records, month);
    const searched = I.filterInvestmentEvents(state.records, events, recordsQuery());
    const isList = view().monthlyMode === "list";
    const byDay = isList && view().monthlyScope === "day";
    const scoped = byDay ? searched.filter(event => event.date === view().monthlyRangeDate) : searched;
    const counts = { all: scoped.length, purchase: 0, balance: 0, due: 0, refund: 0 };
    for (const event of scoped) counts[event.eventType] += 1;
    const filtered = view().monthlyType === "all" ? scoped : scoped.filter(event => event.eventType === view().monthlyType);
    const hasDue = events.some(event => event.eventType === "due");
    const focus = new URLSearchParams(location.hash.split("?")[1] || "").get("focus");
    if (focus) queueMicrotask(() => focusSchedule());
    return `<section class="page inv-page inv-secondary investment-records-page monthly-investment-page"><section class="trend-card monthly-trend-card ${view().monthlyChartCollapsed ? "records-chart-collapsed" : ""}">${trendChartMarkup(month, { full: true })}<button type="button" class="records-chart-toggle" data-records-chart-toggle aria-expanded="${!view().monthlyChartCollapsed}">${view().monthlyChartCollapsed ? "展开全年趋势图" : "收起全年趋势图"}</button><p class="inv-footnote">汇总为所选整月，图表与汇总不受下方筛选影响。</p>${isList ? `<button type="button" class="monthly-calendar-link" data-monthly-calendar ${hasDue ? "" : "disabled"}>${hasDue ? "查看本月补款安排 ›" : "本月暂无补款安排"}</button>` : ""}<div class="records-view-tabs" role="tablist" aria-label="投资记录视图">${[["list", "明细视图"], ["calendar", "日历视图"]].map(([mode, title]) => `<button type="button" role="tab" data-records-view="${mode}" aria-selected="${view().monthlyMode === mode}" class="${view().monthlyMode === mode ? "active" : ""}">${title}</button>`).join("")}</div><form class="inv-filter-form" data-monthly-search><label class="search-box"><i data-lucide="search"></i><input name="search" value="${escapeHtml(view().monthlySearchDraft ?? view().monthlySearch)}" placeholder="搜索商品、系列、日期或付款说明" aria-label="搜索投资记录" /></label><div class="records-filter-actions"><select name="category" data-records-category aria-label="投资记录分类">${categoryOptions(view().monthlyCategory)}</select><button type="submit" class="inv-small-button">搜索</button><button type="button" data-monthly-reset>重置</button></div><p class="inv-footnote" role="status" data-monthly-draft hidden></p></form><div class="monthly-type-tabs" role="group" aria-label="投资事件类型">${[["all", "全部"], ["purchase", "购买"], ["balance", "实际补款"], ["due", "预计补款"], ...(view().monthlyType === "refund" || events.some(event => event.eventType === "refund") ? [["refund", "商家退款"]] : [])].map(([value, title]) => `<button type="button" class="${view().monthlyType === value ? "active" : ""}" data-monthly-type="${value}" aria-pressed="${view().monthlyType === value}"><span>${title}</span><b>${counts[value]}</b></button>`).join("")}</div>${isList ? `<section class="trend-month-details monthly-list"><header class="monthly-list-heading"><h3 tabindex="-1">${month.slice(0, 4)} 年 ${month.slice(5, 7)} 月明细</h3><span>${filtered.length} 条</span></header>${view().monthlyScope === "day" ? `<div class="records-range"><span>当前范围：${formatDate(view().monthlyRangeDate)}</span><button type="button" data-records-whole-month>查看整月 ›</button></div>` : ""}${view().monthlySearch || view().monthlyType !== "all" || view().monthlyCategory !== "全部分类" ? '<p class="inv-footnote">以下为当前条件的筛选结果。</p>' : ""}${filtered.length ? filtered.slice(0, view().monthlyLimit).map(trendEventRow).join("") : empty(byDay ? "当天没有符合条件的记录，可查看整月" : events.length ? "没有符合条件的记录，可重置筛选查看" : "这个月暂无投资记录")}${filtered.length > view().monthlyLimit ? `<button type="button" class="inv-load-more" data-monthly-load>加载更多明细（${Math.min(view().monthlyLimit, filtered.length)}/${filtered.length}）</button>` : ""}</section>` : `<section class="records-calendar-body">${calendarMarkup(true, filtered)}</section>`}</section>${isList ? "" : `<p class="records-schedule-note">上方按每笔记录的日期搜索，下方按预计补款或到货时间搜索。交易类型只影响上方，确认到货不新增投入。</p>${history.state?.wanwuParent?.startsWith("#/investment-records?") && new URLSearchParams(history.state.wanwuParent.split("?")[1]).get("view") === "list" ? '<button type="button" class="inv-outline-button" data-records-return>返回明细视图</button>' : ""}${scheduleMarkup()}`}</section>`;
  }
  function notesView(kind) {
    const isSale = kind === "sale";
    const filter = isSale ? view().saleFilter : view().preorderFilter;
    const search = view().noteSearch.trim();
    const matchesRecord = I.investmentFilter({ search, category: view().noteCategory, preorder: !isSale });
    const activeSaleFilter = isSale && ["active", "planned", "listed"].includes(filter);
    const outlook = !isSale && (filter === "upcoming" || filter === "unscheduled")
      ? I.upcomingPayments(state.records) : null;
    const scoped = outlook && new Set(filter === "upcoming" ? outlook.rows : outlook.unscheduled);
    const scopeText = isSale ? "" : filter === "upcoming" ? `逾期及未来 30 天的补款，含 ${formatDate(outlook.end)} 当天`
      : filter === "unscheduled" ? "只列出仅确定季度或还没有补款日期的预定"
      : filter === "archived" ? "只列出已归档但仍需处理的预定" : "";
    const activeSales = activeSaleFilter ? new Set(I.activeSales(state.records.filter(record => !buyerSale(record))).map(record => record.id)) : null;
    let records = state.records.filter(record => isSale ? record.sale : I.isPreorder(record));
    records = records.filter((record) => {
      const stage = I.stage(record);
      const matches = isSale ? filter === "all" || (activeSaleFilter ? activeSales.has(record.id) && (filter === "active" || record.sale?.status === filter) : record.sale?.status === filter)
        : scoped ? scoped.has(record)
        : filter === "archived" ? record.archived && preorderTask(record)
        : filter === "active" ? preorderTask(record) : filter === "completed" ? !preorderTask(record) && !record.preorderCancellation
          : filter === "cancelled" ? Boolean(record.preorderCancellation)
            : filter === "refund" ? refundPending(record)
              : ["buyer", "receipt", "settlement"].includes(filter) ? collectionLedger.salePaymentState(record).buyerTask === filter : stage === filter;
      return matches && matchesRecord(record, record.sale?.note);
    }).sort(isSale ? (a, b) => (a.sale?.plannedDate || a.sale?.listedDate || "9999")
      .localeCompare(b.sale?.plannedDate || b.sale?.listedDate || "9999") : I.comparePreorders);
    const emptyMessage = scopeText && !search && view().noteCategory === "全部分类" ? "当前范围暂无待办。" : !isSale && filter === "active" && !search && view().noteCategory === "全部分类" ? "预定待办已全部处理。" : search ? "没有符合条件的记录，可清除搜索后查看" : "没有符合条件的记录，可重置筛选查看";
    const count = !isSale && filter === "active"
      ? `${preorderTaskTotal(records).total} 个待办 · 涉及 ${records.length} 件藏品` : scoped ? `${records.length} 笔补款` : `${records.length} 件藏品`;
    const options = isSale ? [["active", "全部待卖"], ["planned", "待上架"], ["listed", "已上架"], ["paused", "暂停出售"], ["sold", "已售出"], ["all", "全部记录"]] : [["active", "全部待办"], ["upcoming", "30 天及逾期"], ["unscheduled", "日期待定补款"], ["archived", "归档待办"], ["payment", "待补款"], ["arrival", "待到货"], ["buyer", "待买家确认"], ["receipt", "待到账"], ["settlement", "待结清"], ["refund", "待退款"], ["completed", "已完成"], ["cancelled", "预定已取消"]];
    return `<section class="page inv-page inv-secondary"><div class="inv-intro"><p class="eyebrow">${isSale ? "RESALE NOTES" : "PREORDER NOTES"}</p><h2>${isSale ? "闲鱼待卖" : "预定待办"} <small>${count}</small></h2>${scopeText ? `<div class="inv-panel-head"><p>${scopeText}</p><button type="button" class="text-action" data-notes-all>查看全部待办 ›</button></div>` : `<p>${isSale ? "为准备出手的藏品记好价格与进度。" : "补款和到货，每一项都有着落。"}</p>`}</div>${isSale ? `<button class="inv-outline-button" type="button" data-inv-add-sale>＋ 添加待卖藏品</button>` : ""}<form class="inv-filter-form" data-inv-filter="${kind}"><div class="search-box"><i data-lucide="search"></i><input name="search" value="${escapeHtml(view().noteSearch)}" placeholder="${isSale ? "搜索名称、系列" : "搜索名称、系列、店铺、渠道或日期"}" aria-label="搜索${isSale ? "闲鱼待卖" : "预定待办"}" /><button type="button" class="text-action" data-notes-clear hidden>清除搜索</button></div><div class="inv-filter-row"><select name="status" aria-label="便签状态">${options.map(([value, title]) => `<option value="${value}" ${filter === value ? "selected" : ""}>${title}</option>`).join("")}</select><select name="category" aria-label="便签分类">${categoryOptions(view().noteCategory)}</select><button class="inv-small-button" type="submit">筛选</button><button type="button" data-inv-reset="notes">重置</button></div><p class="inv-footnote" role="status" hidden></p></form><div class="inv-notes-list">${records.length ? records.slice(0, view().noteLimit).map((record) => recordCard(record, kind, !isSale)).join("") : empty(emptyMessage)}</div>${records.length > view().noteLimit ? `<button type="button" class="inv-load-more" data-inv-load="notes">加载更多（已显示${view().noteLimit}/${records.length}）</button>` : ""}</section>`;
  }
  function preorderLifecycleMarkup(record) {
    const cancellation = record.preorderCancellation;
    const sales = record.preorderSales || [];
    const refund = I.refundCents(record);
    const refundLabel = { pending: "待商家退款", received: refundPending(record) ? "已部分退款，等待后续退款" : "已登记退款", none: "无退款" };
    return `${cancellation ? `<section class="inv-panel"><h3>商家预定已取消</h3>
      <dl class="inv-facts"><div><dt>取消日期</dt><dd>${formatDate(cancellation.date)}</dd></div><div><dt>退款状态</dt><dd>${refundLabel[cancellation.refundStatus]}</dd></div>
      ${refund ? `<div><dt>累计退款</dt><dd>${amount(refund)}</dd></div><div><dt>实际支出</dt><dd>${amount(I.netPaidCents(record))}</dd></div>` : ""}</dl>
      ${cancellation.note ? `<p class="inv-detail-note">${escapeHtml(cancellation.note)}</p>` : ""}
      ${I.pendingPreorderSale(record) ? '<p class="inv-footnote">商家预定已取消 · 买家订单待处理</p>' : ""}</section>` : ""}
      ${sales.slice().reverse().map(sale => `<section class="inv-panel"><h3>${{ pending: preorderStageLabel(record), confirmed: "已卖出 · 已入账", cancelled: "售出已取消" }[sale.status]}</h3>
      <dl class="inv-facts"><div><dt>售出平台</dt><dd>${escapeHtml(sale.platform)}</dd></div><div><dt>成交日期</dt><dd>${formatDate(sale.date)}</dd></div>
      <div><dt>原预计入账</dt><dd>${amount(I.cents(sale.expectedAmount))}</dd></div>
      ${sale.status === "pending" && sale.buyerConfirmedDate ? `<div><dt>买家确认日期</dt><dd>${formatDate(sale.buyerConfirmedDate)}</dd></div>` : ""}
      ${sale.status === "pending" && sale.actualAmount != null ? `<div><dt>已收款</dt><dd>${amount(I.cents(sale.actualAmount))}</dd></div>` : ""}
      ${sale.status === "confirmed" ? `<div><dt>实际入账</dt><dd>${amount(I.cents(sale.actualAmount))}</dd></div><div><dt>买家确认日期</dt><dd>${formatDate(sale.confirmedDate)}</dd></div><div><dt>售出盈亏</dt><dd>${saleProfitText(record, sale.id)}</dd></div>` : ""}
      ${sale.status === "cancelled" ? `<div><dt>取消日期</dt><dd>${formatDate(sale.cancelDate)}</dd></div>` : ""}</dl>
      ${sale.cancelNote ? `<p class="inv-detail-note">${escapeHtml(sale.cancelNote)}</p>` : ""}</section>`).join("")}`;
  }
  function detailView() {
    const id = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
    const record = state.records.find((item) => String(item.id) === id);
    if (!record) return `<section class="page inv-page">${empty("这条藏品已不存在，请返回列表查看")}<button type="button" class="inv-outline-button" data-go="investment">返回投资看板</button></section>`;
    const currentStage = I.stage(record);
    const facts = [
      ["购买 / 预定日期", record.purchaseDate ? formatDate(record.purchaseDate) : "购买日期待核对"], ["原商品总价", amount(I.totalCents(record))], ["累计实付", amount(I.paidCents(record))], ["剩余待补", amount(I.dueCents(record))],
      ["预计补款", I.schedule(record, "payment").label], ["预计到货", I.schedule(record, "arrival").label], ["实际到货", record.arrivalCompletedDate ? formatDate(record.arrivalCompletedDate) : "未记录"], ["数量", `${quantity(record)} 件`],
    ];
    const difference = I.orderSettlementDifferenceCents(record);
    if (record.archived) facts.unshift(["归档状态", "已归档"]);
    if (I.isPreorder(record)) facts.unshift(["预定渠道", escapeHtml(record.preorderChannel || "待补充")], ["预定店铺", escapeHtml(record.preorderShop || "待补充")]);
    if (difference != null) facts.push(["整单结算差额", signedMoney(difference / 100)]);
    else if (I.excessCents(record) > 0) facts.push(["超出原总价", amount(I.excessCents(record))]);
    const sale = record.sale;
    const buyer = I.pendingPreorderSale(record);
    const buyerIssue = buyer ? I.preorderBuyerConfirmationProblem(record) : "";
    const hasNewSale = I.latestPreorderSale(record)?.status === "confirmed";
    const canPresell = !record.archived && I.isPreorder(record) && !record.arrivalCompletedDate && !record.arrivalCompletedAt
      && !record.preorderCancellation && !buyer && record.status !== "已卖出";
    const action = (key, title, disabled = "") => `<button type="button" class="inv-primary-button" data-inv-action="${key}" data-id="${escapeHtml(record.id)}" ${disabled ? 'disabled aria-describedby="preorderBuyerIssue"' : ""}>${title}</button>`;
    const canRecordArrival = I.canCompleteArrival(record);
    const owner = buyerSale(record);
    const settlement = owner && MiniBuyerBackup.summary(owner);
    const linked = linkedBuyers(record);
    const multiple = linked.length > 1;
    const saleLabel = record.status === "已卖出" ? "更正售出资料" : sale ? "管理待卖" : record.status === "预定中" ? "登记售出" : "加入闲鱼待卖";
    const actions = [
      currentStage === "payment" || I.isPreorder(record) && I.dueCents(record) > 0 ? action(paymentAction(record), I.totalCents(record) == null ? "确认总价" : "登记补款") : "",
      buyer ? action("buyer-confirm", buyer.actualAmount != null ? "确认全部结清" : buyer.buyerConfirmedDate ? "确认实际到账" : "确认买家收货并入账", buyerIssue)
        + (!buyer.buyerConfirmedDate ? action("buyer-received", "买家已收货，等待到账") : "")
        + (buyer.actualAmount == null ? action("buyer-cancel", "取消售出") : "") : "",
      hasNewSale ? action("buyer-correct", "更正实际入账") : "",
      canRecordArrival ? action("arrival", buyer || hasNewSale ? "确认商家到货" : "确认到货") : "",
      canPresell ? action("presell", "登记售出") : "",
      multiple ? '<button type="button" class="inv-primary-button" data-view-batch>查看关联订单</button>' : owner ? `<a class="inv-primary-button" href="${escapeHtml(buyerUrl("edit", owner.id))}">${settlement.posted ? "查看结算" : "查看买手订单"}</a>` : "",
      !linked.length && canPresell && sale ? action("sale", "管理待卖") : "",
      !linked.length && !canPresell && !buyer && !hasNewSale && !record.preorderCancellation && (!record.archived || record.status === "已卖出") ? action("sale", saleLabel) : "",
      I.merchantDeliveryOpen(record) ? action("preorder-cancel", "取消预定") : "",
      I.canRecordPreorderRefund(record) ? action("refund", I.refundCents(record) > 0 ? "继续登记退款" : "登记退款") : "",
    ].join("");
    return `<section class="page inv-page inv-detail"><div class="inv-detail-cover">${imageMarkup(record)}</div><div class="inv-detail-title"><span class="inv-badge ${currentStage}">${escapeHtml(preorderStageLabel(record))}</span>${F.isFixture(record) ? `<span class="inv-test-tag">测试 ${escapeHtml(record.testData.code)}</span>` : ""}<h2>${escapeHtml(record.name)}</h2>${batchDetails(record)}${owner && !multiple ? `<a class="finance-link" href="${escapeHtml(buyerUrl("edit", owner.id))}">买手 · ${settlement.status} · ${settlement.posted ? "查看结算" : "打开订单"} ›</a>` : ""}<p>${escapeHtml([record.category, record.series].filter(Boolean).join(" · "))}</p></div><section class="inv-panel"><h3>收藏资料</h3><dl class="inv-facts">${facts.map(([title, value]) => `<div><dt>${title}</dt><dd>${value}</dd></div>`).join("")}</dl>${record.note ? `<p class="inv-detail-note">${escapeHtml(record.note)}</p>` : ""}</section><section class="inv-panel"><h3>付款记录</h3>${record.paymentLedgerVersion !== 1 || record.legacyPaid > 0 ? `<div class="inv-payment-history"><span>历史已付 · 日期待补充</span><strong>${amount(record.paymentLedgerVersion === 1 ? I.cents(record.legacyPaid) : I.paidCents(record))}</strong></div>` : ""}${(record.payments || []).map(entry => paymentHistoryMarkup(entry, record.id)).join("")}${!record.payments?.length && !I.paidCents(record) ? empty("尚无付款记录") : ""}${record.paymentCompletedDate && !record.payments?.some((entry) => entry.type === "balance") ? `<p class="inv-footnote">历史补款日期：${formatDate(record.paymentCompletedDate)}，当次金额待补充。</p>` : ""}</section>${preorderLifecycleMarkup(record)}${!owner && sale && !hasNewSale && !buyer ? `<section class="inv-panel"><h3>闲鱼待卖</h3><dl class="inv-facts"><div><dt>当前状态</dt><dd>${labels[sale.status]}</dd></div><div><dt>计划售价 / 挂价</dt><dd>${sale.targetPrice == null ? "售价待填写" : amount(I.cents(sale.targetPrice))}</dd></div><div><dt>计划上架</dt><dd>${formatDate(sale.plannedDate)}</dd></div><div><dt>实际上架</dt><dd>${formatDate(sale.listedDate)}</dd></div>${record.status === "已卖出" ? `<div><dt>成交价</dt><dd>${amount(I.cents(record.soldPrice))}</dd></div><div><dt>售出日期</dt><dd>${formatDate(record.soldDate || sale.soldDate)}</dd></div><div><dt>售出盈亏</dt><dd>${saleProfitText(record)}</dd></div>` : ""}</dl>${sale.url ? `<p class="inv-detail-note">商品链接：${escapeHtml(sale.url)}</p>` : ""}${sale.note ? `<p class="inv-detail-note">${escapeHtml(sale.note)}</p>` : ""}</section>` : ""}<div class="inv-detail-actions"><button type="button" class="inv-outline-button" data-inv-edit="${escapeHtml(record.id)}">编辑资料</button>${actions}</div>${buyerIssue ? `<p id="preorderBuyerIssue" class="inv-footnote">${escapeHtml(buyerIssue)}</p>` : ""}</section>`;
  }
  function paymentHistoryMarkup(entry, recordId) {
    const explanation = String(entry.explanation || "").trim();
    const excess = I.cents(entry.excessAmount);
    const type = entry.settlesOrder ? "补款 · 已结清" : entry.type === "refund" ? "商家退款" : entry.type === "balance" ? "补款" : entry.type === "deposit" ? "定金" : entry.actualDateRecorded ? "全款" : "购买付款";
    const adjustment = entry.settlesOrder
      ? `<p class="inv-footnote">结算前待补 ${amount(I.cents(entry.expectedDueAmount))} · 登记时结算差额 ${signedMoney(I.settlementDifferenceCents(entry) / 100)}</p>`
      : excess > 0 ? `<p class="inv-footnote">超出当期待补金额 ${amount(excess)}</p>` : "";
    return `<div class="inv-payment-block"><div class="inv-payment-history"><span>${formatDate(entry.date)} · ${type}</span><strong>${amount(I.cents(entry.amount))}</strong></div>${adjustment}${explanation ? `<p class="inv-footnote">备注 ${escapeHtml(explanation)}</p>` : ""}
      ${entry.type === "refund" ? `<button type="button" class="text-action" data-inv-action="refund-correct" data-id="${escapeHtml(recordId)}" data-payment-id="${escapeHtml(entry.id)}" aria-label="更正退款 ${entry.date} ${amount(I.cents(entry.amount))}">更正退款</button>` : ""}</div>`;
  }
  async function commitRecord(next, reason) {
    const previous = state.records;
    state.records = state.records.map((record) => String(record.id) === String(next.id) ? I.normalizeRecord(next) : record);
    if (!await saveRecords(reason)) { state.records = previous; return false; }
    refresh();
    return true;
  }
  function closeDialog() { if (dialog) { dialog.close(); dialog.remove(); dialog = null; } }
  function showDialog(title, body, onSubmit) {
    closeDialog();
    dialog = document.createElement("dialog");
    dialog.className = "inv-modal";
    dialog.innerHTML = `<form><header><h2 tabindex="-1" autofocus>${title}</h2><button type="button" data-dialog-close aria-label="关闭">×</button></header><div class="inv-modal-body">${body}</div><p class="inv-form-error" role="alert"></p><footer><button type="button" data-dialog-close>取消</button><button class="inv-primary-button" type="submit">确认保存</button></footer></form>`;
    shell.append(dialog);
    const current = dialog;
    current.querySelectorAll("[data-dialog-close]").forEach((button) => button.addEventListener("click", closeDialog));
    current.addEventListener("cancel", event => {
      event.preventDefault();
      if (dialog === current) closeDialog();
    });
    current.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = current.querySelector("button[type=submit]");
      if (submit.disabled) return;
      submit.disabled = true;
      try { if (await onSubmit(new FormData(event.currentTarget), current) !== false && dialog === current) closeDialog(); }
      catch (error) { current.querySelector(".inv-form-error").textContent = error.message || "保存失败，请重试"; }
      finally { submit.disabled = false; }
    });
    current.showModal();
    return current;
  }
  // Saving redraws the list before the dialog closes, detaching its trigger.
  function actionFocusReturn(button) {
    const { id, invAction, paymentId } = button.dataset;
    const origin = location.hash;
    const card = button.closest(".inv-note");
    const cards = () => Array.from(content.querySelectorAll(".inv-note"))
      .filter(row => row.dataset.detailKind === card?.dataset.detailKind);
    const index = card ? cards().indexOf(card) : -1;
    return () => {
      if (dialog || location.hash !== origin || document.activeElement === button) return;
      if (document.activeElement !== document.body && document.activeElement !== document.documentElement) return;
      const rows = card ? cards() : [];
      const same = rows.find(row => row.dataset.invDetail === id);
      const actions = Array.from((same || content).querySelectorAll("[data-inv-action]"))
        .filter(action => action.dataset.id === id && !action.disabled);
      const original = actions.find(action => action.dataset.invAction === invAction && action.dataset.paymentId === paymentId);
      const nextAction = invAction === "confirm-price" ? "payment" : invAction === "payment" ? "arrival" : "";
      const next = actions.find(action => action.dataset.invAction === nextAction);
      const target = original || next || same || rows[Math.min(index, rows.length - 1)]
        || content.querySelector("[data-notes-all], [data-inv-filter] [type=submit], [data-inv-schedule].active, [data-inv-edit], [data-inv-more=preorder]");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", behavior: "instant" });
    };
  }
  function openAction(id, action, paymentId) {
    const currentRecord = () => {
      const current = state.records.find(item => String(item.id) === String(id));
      if (!current) throw new Error("藏品不存在，请刷新查看");
      return current;
    };
    const record = state.records.find(item => String(item.id) === String(id));
    if (!record) return showToast("藏品不存在，请刷新查看");
    if (action === "sale" && buyerSale(record)) return showToast("买手已售出，请在原订单登记补收或售后");
    const name = `<p class="inv-modal-product">${escapeHtml(record.name)}</p>`;
    const operationId = crypto.randomUUID?.() || `payment-${Date.now()}`;
    const dateField = (label, field = "date") => `<label>${label}<input name="${field}" type="date" required max="${I.today()}" value="${I.today()}" /></label>`;
    const amountField = (label, min = 0, max = null) => `<label>${label}<input name="amount" type="number" min="${min}" ${max == null ? "" : `max="${max}"`} step="0.01" required placeholder="请填写实际金额" /></label>`;
    const noteField = (label, field = "note") => `<label>${label} <small>选填</small><textarea name="${field}" maxlength="800"></textarea></label>`;
    const refundFields = (available, dateName, waiting = false) => amountField("实际退款金额", 0.01, available / 100)
      + dateField("实际退款日期", dateName) + noteField("退款备注", "refundNote")
      + `<label class="inv-refund-followup"><input name="awaitingMoreRefund" type="checkbox" ${waiting ? "checked" : ""} />仍在等待后续退款</label>`;
    const apply = async (next, message) => {
      if (!await commitRecord(next, message)) throw new Error("保存失败，原数据已保留，请重试");
      showToast(message);
    };
    if (action === "presell") {
      showDialog("登记售出", `${name}<label>售出平台<input name="platform" required maxlength="40" value="闲鱼" placeholder="例如闲鱼或其他平台" /></label>
        ${dateField("成交日期")}<label>预计入账金额<input name="expectedAmount" type="number" min="0" step="0.01" required placeholder="填写预计可收到的金额" /></label>
        <p class="inv-footnote">买家确认收货后填写实际入账金额。</p>`, async data => {
        await apply(I.beginPreorderSale(currentRecord(), { ...Object.fromEntries(data), id: operationId }), "已登记售出，待买家确认");
      });
    } else if (action === "buyer-received") {
      const sale = I.pendingPreorderSale(record);
      if (!sale) return showToast("这笔出售已处理，请刷新查看");
      showDialog("记录买家收货日期", `${name}${dateField("买家确认收货日期")}`, async data => {
        await apply(I.finishPreorderSale(currentRecord(), { date: data.get("date"), saleId: sale.id, waitForReceipt: true }), "已记录收货日期，等待实际到账");
      });
    } else if (action === "buyer-confirm" || action === "buyer-cancel") {
      const sale = I.pendingPreorderSale(record);
      if (!sale) return showToast("这笔出售已处理，请刷新查看");
      const cancel = action === "buyer-cancel";
      const issue = !cancel && I.preorderBuyerConfirmationProblem(record);
      if (issue) return showToast(issue);
      const recorded = !cancel && sale.actualAmount != null;
      const remaining = recorded ? collectionLedger.salePaymentState(record).remaining : 0;
      const dialog = showDialog(cancel ? "取消售出" : recorded ? "确认全部结清" : "确认买家收货并入账", `${name}
        <p>预计入账 ${amount(I.cents(sale.expectedAmount))}</p>
        ${cancel ? dateField("取消日期") + noteField("取消原因") + "<p>保存后清除这笔待入账，商家付款按原进度保留。</p>"
          : recorded ? `<p>已登记到账 ${amount(I.cents(sale.actualAmount))}${remaining ? `，结清后将清除预计余款 ${amount(remaining)}` : ""}。</p>` + dateField("买家确认收货日期")
            : amountField("实际入账金额") + dateField("买家确认收货日期") + receiptDateField("", "actualDate") + "<small>留空按确认当天入账</small>"}`, async data => {
        await apply(I.finishPreorderSale(currentRecord(), { ...Object.fromEntries(data), saleId: sale.id, cancel, useRecordedReceipt: recorded }),
          cancel ? "已取消售出" : recorded ? "买家订单已结清" : "买家已确认，售出收入已入账");
      });
      if (!cancel && sale.buyerConfirmedDate) dialog.querySelector('[name="date"]').value = sale.buyerConfirmedDate;
      dialog.querySelector('button[type="submit"]').textContent = cancel ? "确认取消售出" : recorded ? "确认结清" : "确认入账";
    } else if (action === "buyer-correct") {
      const sale = I.latestPreorderSale(record);
      if (sale?.status !== "confirmed") return showToast("这笔出售已变更，请刷新查看");
      const previousDate = Object.hasOwn(sale, "actualDate") ? sale.actualDate || "" : sale.confirmedDate;
      const receiptFields = sale.receipts ? "<p>每笔收款的金额和日期可在交易时间线中更正。</p>" : amountField("实际入账金额") + receiptDateField(previousDate, "actualDate");
      const dialog = showDialog("更正实际入账", `${name}${dateField("买家确认收货日期")}${receiptFields}`, async data => {
        await apply(I.correctPreorderSale(currentRecord(), { ...Object.fromEntries(data), saleId: sale.id }), "实际入账已更正");
      });
      if (!sale.receipts) dialog.querySelector('[name="amount"]').value = sale.actualAmount;
      dialog.querySelector('[name="date"]').value = sale.confirmedDate;
    } else if (action === "preorder-cancel") {
      const paid = I.paidCents(record);
      const dialog = showDialog("取消预定", `${name}<p>取消后清除这笔商家待补款。已实付 ${amount(paid)}。</p>
        ${dateField("取消日期")}${noteField("取消原因")}
        ${I.latestPreorderSale(record)?.status === "confirmed" ? "<p>已登记的买家入账会保留。</p>" : ""}
        ${paid ? `<label>退款情况<select name="refundStatus"><option value="pending">待商家退款</option><option value="received">已收到退款</option><option value="none">无退款</option></select></label><div data-cancel-refund hidden>${refundFields(paid, "refundDate")}</div>` : '<input type="hidden" name="refundStatus" value="none" />'}`, async data => {
        await apply(I.cancelPreorder(currentRecord(), { ...Object.fromEntries(data), id: operationId, awaitingMoreRefund: data.has("awaitingMoreRefund") }), "已取消商家预定");
      });
      const refund = dialog.querySelector("[data-cancel-refund]");
      if (refund) {
        const status = dialog.querySelector('[name="refundStatus"]');
        const update = () => {
          refund.hidden = status.value !== "received";
          refund.querySelectorAll("input, textarea").forEach(input => { input.disabled = refund.hidden; });
        };
        status.addEventListener("change", update);
        update();
      }
      dialog.querySelector('button[type="submit"]').textContent = "确认取消预定";
    } else if (action === "refund") {
      const available = I.refundableCents(record);
      if (!I.canRecordPreorderRefund(record)) return showToast("该预定当前没有可登记的退款");
      showDialog("登记商家退款", `${name}<p>累计实付 ${amount(I.paidCents(record))} · 已退款 ${amount(I.refundCents(record))} · 本次最多可记 ${amount(available)}</p>
        ${refundFields(available, "date", refundPending(record))}`, async data => {
        await apply(I.recordPreorderRefund(currentRecord(), { ...Object.fromEntries(data), id: operationId, awaitingMoreRefund: data.has("awaitingMoreRefund") }), "商家退款已登记");
      });
    } else if (action === "refund-correct") {
      const refund = record.payments.find(entry => entry.id === paymentId && entry.type === "refund");
      if (!refund) return showToast("这笔退款已变更，请重新打开详情");
      const available = Math.max(0, I.netPaidCents(record) + I.cents(refund.amount));
      const dialog = showDialog("更正商家退款", `${name}<p>更正后将按实际退款日期更新支出。</p>
        ${refundFields(available, "date", refundPending(record))}`, async data => {
        await apply(I.correctPreorderRefund(currentRecord(), { ...Object.fromEntries(data), id: paymentId, awaitingMoreRefund: data.has("awaitingMoreRefund") }), "商家退款已更正");
      });
      dialog.querySelector('[name="amount"]').value = refund.amount;
      dialog.querySelector('[name="date"]').value = refund.date;
      dialog.querySelector('[name="refundNote"]').value = refund.explanation || "";
    } else if (action === "confirm-price" || action === "payment" && I.totalCents(record) == null) {
      const paid = I.paidCents(record);
      const form = showDialog("确认总价", `${name}
        <p>累计实付 ${amount(paid)}</p>
        <label>商品总价（元）<input name="price" type="number" inputmode="decimal" min="0" step="0.01" required placeholder="请输入含定金的总价" /></label>
        <p class="inv-footnote" role="status"></p>
        <p class="inv-footnote">确认总价不会新增付款记录。</p>`, async data => {
        const latest = currentRecord();
        if (I.paidCents(latest) !== paid) throw new Error("累计实付已变化，请重新打开确认");
        const next = I.confirmPreorderPrice(latest, data.get("price"));
        const due = I.dueCents(next);
        await apply(next, due ? `已确认总价，待补 ${amount(due)}` : "已确认总价，无需补款");
      });
      const input = form.querySelector('[name="price"]');
      input.addEventListener("input", () => {
        form.querySelector(".inv-form-error").textContent = "";
        const total = I.cents(input.value, true);
        form.querySelector('[role="status"]').textContent = total == null ? ""
          : total < paid ? "商品总价不能低于累计实付" : total === paid ? "无需补款" : `预计应补 ${amount(total - paid)}`;
      });
      input.focus();
    } else if (action === "payment") {
      const expected = I.dueCents(record);
      const earliest = [record.purchaseDate, ...(record.payments || []).map(entry => entry.date)].filter(Boolean).sort().at(-1);
      const paymentDialog = showDialog("登记补款", `${name}
        <dl class="inv-facts"><div><dt>原商品总价</dt><dd>${amount(I.totalCents(record))}</dd></div><div><dt>累计实付</dt><dd>${amount(I.paidCents(record))}</dd></div><div><dt>预计应补</dt><dd>${amount(expected)}</dd></div></dl>
        <label>本次实际补款<input name="amount" type="number" min="0" step="0.01" required placeholder="输入实际支付金额" /></label>
        <div class="inv-payment-overage" role="status" hidden></div>
        <label>实际补款日期<input name="date" type="date" required max="${I.today()}" min="${earliest || "1900-01-01"}" value="${I.today()}" /></label>
        <label>结算备注 <small>选填</small><textarea name="explanation" maxlength="800" placeholder="例如：补运费 ¥8，省钱卡抵扣 ¥20"></textarea></label>
        <p class="inv-footnote">保存后该预定结清，剩余待补款为 ¥0。</p>`, async (data) => {
        const latest = state.records.find(item => String(item.id) === String(record.id));
        if (!latest || I.dueCents(latest) !== expected) throw new Error("待补金额已变化，请重新打开确认");
        const next = I.recordPayment(latest, { id: operationId, amount: data.get("amount"), date: data.get("date"), explanation: data.get("explanation"), operator: state.profile.username || "本地镜像" }, I.today(), { settle: true });
        if (!await commitRecord(next, "登记补款并结清")) throw new Error("保存失败，原数据已保留，请重试");
        const paymentMonth = String(data.get("date")).slice(0, 7);
        const parentMonth = new URLSearchParams(history.state?.wanwuParent?.split("?")[1] || "").get("month");
        const currentMonth = state.route === "investment-records" ? view().monthlyMonth : I.dateValue(`${parentMonth}-01`) ? parentMonth : I.today().slice(0, 7);
        const result = I.stage(next) === "arrival" ? "已结清，待到货" : "款项已结清";
        showToast(paymentMonth === currentMonth ? `补款已记录，${result}` : `已记录${paymentMonth.slice(0, 4)}年${Number(paymentMonth.slice(5))}月补款，${result}`);
        if (paymentMonth !== currentMonth) {
          const link = document.createElement("button");
          link.type = "button";
          link.className = "payment-month-link";
          link.textContent = "查看该月记录";
          link.addEventListener("click", () => openMonthlyDetails(paymentMonth));
          document.querySelector("#toast").append(link);
          clearTimeout(showToast.timer);
          showToast.timer = setTimeout(() => document.querySelector("#toast").classList.remove("show"), 6000);
        }
      });
      const amountInput = paymentDialog.querySelector('[name="amount"]');
      const summary = paymentDialog.querySelector(".inv-payment-overage");
      amountInput.addEventListener("input", () => {
        paymentDialog.querySelector(".inv-form-error").textContent = "";
        const value = I.cents(amountInput.value, true);
        summary.hidden = value == null;
        if (value != null) summary.textContent = `投入 ${signedMoney(value / 100)} · 扣除待补 ${amount(expected)} · 结算差额 ${signedMoney((value - expected) / 100)}`;
      });
      paymentDialog.querySelector("button[type=submit]").textContent = "保存并结清";
    } else if (action === "arrival") {
      showDialog("确认到货", `${name}<p>填写实际到货日期，已登记的付款和售出资料会保留。</p><label>实际到货日期<input name="date" type="date" required max="${I.today()}" value="${I.today()}" /></label>`, async (data) => {
        const arrived = I.completeArrival(state.records.find(item => String(item.id) === String(record.id)), data.get("date"));
        if (!await commitRecord(arrived, "确认预定到货")) throw new Error("保存失败，请重试");
        showToast(I.stage(arrived) === "payment" ? "已确认到货，款项待结清" : arrived.status === "已卖出" ? "已补记实际到货日期"
          : I.pendingPreorderSale(arrived) ? "已确认商家到货，买家待办仍可处理" : "已确认到货，藏品正式入库");
      });
    } else if (action === "sale") {
      const sale = record.sale || {};
      const sold = record.status === "已卖出";
      const preferredStatus = sale.status || (record.status === "预定中" ? "sold" : "planned");
      const canFinishDirectly = !I.isPreorder(record) || record.arrivalCompletedDate || record.arrivalCompletedAt;
      const statuses = sold ? [["sold", "已卖出"]] : [["planned", "待上架"], ["listed", "已上架"], ["paused", "暂停出售"], ...(canFinishDirectly ? [["sold", "登记售出"]] : []), ["cancelled", "取消待卖"]];
      showDialog(sold ? "更正售出资料" : sale.status ? "管理闲鱼待卖" : "加入闲鱼待卖", `${name}<p>本条共 ${quantity(record)} 件，按整条登记出售；部分出售请先拆分收藏记录。</p><label>售卖状态<select name="status">${statuses.map(([value, title]) => `<option value="${value}" ${preferredStatus === value ? "selected" : ""}>${title}</option>`).join("")}</select></label><div class="inv-modal-two"><label>计划售价 / 挂价<input name="targetPrice" type="number" min="0" step="0.01" value="${sale.targetPrice ?? ""}" placeholder="可暂不填写" /></label><label>计划上架日期<input name="plannedDate" type="date" value="${sale.plannedDate || ""}" /></label></div><label>实际上架日期<input name="listedDate" type="date" max="${I.today()}" value="${sale.listedDate || ""}" /></label><label>闲鱼商品链接<input name="url" type="url" value="${escapeHtml(sale.url || "")}" placeholder="https://…" /></label><label>售卖备注<textarea name="note" maxlength="800">${escapeHtml(sale.note || "")}</textarea></label><div class="inv-modal-two"><label>实际成交价（售出时必填）<input name="soldPrice" type="number" min="0" step="0.01" value="${record.soldPrice ?? ""}" /></label><label>售出日期<input name="soldDate" type="date" max="${I.today()}" value="${record.soldDate || I.today()}" /></label></div>`, async (data) => {
        if (!await commitRecord(I.updateSale(state.records.find((item) => item.id === record.id), Object.fromEntries(data)), "更新闲鱼待卖")) throw new Error("保存失败，请重试");
        showToast(sold ? "售出资料已更正" : data.get("status") === "sold" ? "已登记成交，到账后会更新盈亏" : "待卖资料已更新");
      });
    }
  }
  async function checkpoint() {
    const existing = safeParse(localStorage.getItem(CHECKPOINT_KEY), null);
    if (existing) return existing;
    const keys = [STORAGE_KEY, SCOPED_STORAGE_KEY, BACKUP_KEY, PENDING_SYNC_KEY, LIFE_STORAGE_KEY, FULL_BACKUP_KEY, COLLECTION_CATEGORIES_KEY, SAVINGS_STORAGE_KEY, SAVINGS_PRIVACY_KEY, STORAGE_COMPACTED_KEY];
    const snapshot = { createdAt: new Date().toISOString(), raw: Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), archive: await buildDataArchive() };
    localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(snapshot));
    return snapshot;
  }
  async function persistFixtureRecords(records, categories, reason) {
    return persistAllData(records, state.lifeRecords, reason, categories, state.savings, { mode: 'fixture' });
  }
  async function restoreOriginal() {
    const saved = safeParse(localStorage.getItem(CHECKPOINT_KEY), null);
    if (!saved?.archive) return showToast('没有写入测试数据前的备份');
    if (!await WorkspaceDialog.confirm({
      title: '恢复测试前资料',
      message: '将恢复首次写入测试数据前的本机资料，并导出测试期间的数据备份。',
      confirmText: '恢复资料', danger: true,
    })) return;
    downloadArchive(await buildDataArchive(), `wanwu-before-test-restore-${I.today()}.json`);
    try {
      const archive = saved.archive;
      await persistAllData(archive.records.map(I.normalizeRecord), archive.lifeRecords, '恢复测试前资料', archive.collectionCategories, MiniProgramData.normalizeSavingsData(archive.savings), { mode: 'fixture' });
      localStorage.removeItem(RUN_KEY); localStorage.removeItem(CHECKPOINT_KEY);
      refresh(); showToast('已恢复写入测试数据前的原始资料');
    } catch (error) { showToast(error.message || '恢复失败，已保留当前数据和独立备份'); }
  }
  async function clearFixtures() {
    const run = safeParse(localStorage.getItem(RUN_KEY), null);
    if (run?.isolated) return restoreOriginal();
    const count = state.records.filter(F.isFixture).length;
    if (!count) return showToast("当前没有带标记的投资测试数据");
    if (!await WorkspaceDialog.confirm({
      title: '清理投资测试数据',
      message: `将清理 ${count} 条带标记的投资测试数据。`,
      confirmText: '清理测试数据', danger: true,
    })) return;
    const previous = state.records;
    state.records = state.records.filter((record) => !F.isFixture(record));
    if (!await saveRecords("清理投资测试数据")) { state.records = previous; return; }
    localStorage.removeItem(RUN_KEY);
    refresh();
    showToast(`已清理 ${count} 条测试数据`);
  }
  function writeTestDialog() {
    const current = showDialog("写入投资测试数据", `<p>测试记录带有“测试”编号。重复写入会替换上次样本，首次写入前保留独立完整备份。</p><label>场景套餐<select name="suite">${F.suites.map((suite) => `<option value="${suite.id}">${suite.name}</option>`).join("")}</select></label><label>测试基准日期<input name="baseDate" type="date" required max="${I.today()}" value="${I.today()}" /></label><label>写入方式<select name="mode"><option value="merge">合并写入，保留已有收藏</option><option value="isolated">隔离测试，暂存原收藏后使用纯测试样本</option></select></label><div class="inv-fixture-preview"></div><p class="inv-footnote">空状态请选择隔离测试。生活记账与储蓄不会被测试样本改写。</p>`, async (data) => {
      const fixture = F.create(data.get("baseDate"), data.get("suite"));
      const isolated = data.get("mode") === "isolated";
      if (fixture.suite === "empty" && !isolated) throw new Error("空状态场景请选择隔离测试，以便看到纯空页面");
      let saved;
      try { saved = await checkpoint(); } catch { throw new Error("独立备份保存失败，已取消测试数据写入"); }
      const run = safeParse(localStorage.getItem(RUN_KEY), null);
      const source = run?.isolated ? saved.archive.records : state.records;
      const next = F.apply(source, fixture, isolated).map(I.normalizeRecord);
      const previous = state.records;
      const previousCategories = state.collectionCategories;
      state.records = next;
      state.collectionCategories = MiniProgramData.normalizeCategoryConfig(state.collectionCategories, next, DEFAULT_COLLECTION_CATEGORIES);
      try {
        await persistFixtureRecords(next, state.collectionCategories, "写入投资测试数据");
        localStorage.setItem(RUN_KEY, JSON.stringify({ namespace: F.namespace, suite: fixture.suite, baseDate: fixture.baseDate, count: fixture.records.length, isolated, createdAt: new Date().toISOString() }));
      } catch {
        state.records = previous;
        state.collectionCategories = previousCategories;
        applyBusinessSnapshot(operationStore.snapshot);
        throw new Error("写入失败，已还原当前数据，独立备份仍保留");
      }
      state.investment = { ...initialState(), boardMonth: fixture.baseDate.slice(0, 7), boardDate: fixture.baseDate, calendarMonth: fixture.baseDate.slice(0, 7), calendarDate: fixture.baseDate, calendarYear: Number(fixture.baseDate.slice(0, 4)), search: "", category: "全部分类", noteSearch: "", noteCategory: "全部分类", preorderFilter: "active", saleFilter: "active" };
      refresh();
      showToast(`已写入 ${fixture.records.length} 条${isolated ? "隔离" : "合并"}测试样本`);
    });
    current.querySelector("button[type=submit]").textContent = "备份并写入";
    const update = () => {
      try {
        const fixture = F.create(current.querySelector("[name=baseDate]").value, current.querySelector("[name=suite]").value);
        const normal = fixture.records.map(I.normalizeRecord);
        const preorders = I.activePreorders(normal);
        current.querySelector(".inv-fixture-preview").textContent = `${F.suites.find((suite) => suite.id === fixture.suite).description}。共 ${fixture.records.length} 条：${preorders.filter((record) => I.stage(record) === "payment").length} 待补款、${preorders.filter((record) => I.stage(record) === "arrival").length} 待到货、${I.activeSales(normal).length} 活跃待卖。`;
      } catch (error) { current.querySelector(".inv-fixture-preview").textContent = error.message; }
    };
    current.querySelectorAll("select,input").forEach((input) => input.addEventListener("change", update));
    update();
  }
  function testToolsMarkup() {
    const count = state.records.filter(F.isFixture).length;
    const hasCheckpoint = localStorage.getItem(CHECKPOINT_KEY) != null;
    return `<div class="inv-test-tools"><p>当前 ${count} 条投资测试记录${hasCheckpoint ? " · 已保留写入前独立备份" : ""}</p><button class="inv-outline-button" type="button" id="clearInvestmentTestData">清理带标记的测试数据</button><button class="inv-outline-button" type="button" id="restoreInvestmentTestData" ${hasCheckpoint ? "" : "disabled"}>恢复写入测试前数据</button><button class="inv-outline-button" type="button" data-go="test-data-guide">查看测试数据方案</button><button class="inv-outline-button" type="button" id="exportInvestmentFixtures">导出完整测试样本 JSON</button></div>`;
  }
  function guideView() {
    const fixture = F.create(I.today());
    const normal = fixture.records.map(I.normalizeRecord);
    const preorders = I.activePreorders(normal);
    return `<section class="page inv-page inv-secondary"><div class="inv-intro"><p class="eyebrow">TEST DATA PLAN</p><h2>投资看板测试数据方案</h2><p>基准日 ${I.today()} · ${fixture.records.length} 条完整样本</p></div><section class="inv-panel"><h3>使用顺序</h3><ol class="inv-guide-steps"><li>在资料保险箱点击“写入测试数据”。</li><li>选择完整场景与基准日期。精确核对数量时，选择隔离测试。</li><li>依次验证总览提示、看板三块、两个更多列表及共享日历。</li><li>登记补款并结清，再检查到货、待卖和售出时的日期与金额。</li><li>切换空状态、三条、四条、跨年和压力场景。</li><li>结束后清理测试样本，或恢复写入前的原始数据。</li></ol><p>仅写入收藏样本；生活记账和储蓄原数据继续保留。隔离测试可隐藏原收藏，独立备份不会随普通历史版本轮换。</p></section><section class="inv-panel"><h3>初始核对值</h3><p>${preorders.filter((record) => I.stage(record) === "payment").length} 待补款 · ${preorders.filter((record) => I.stage(record) === "arrival").length} 待到货 · ${I.activeSales(normal).length} 活跃待卖</p><p>P02 待补 ¥1,330；P10 补 ¥0.01 后付清；P12 包含两笔历史补款，合计 ¥50，预计还需结算 ¥40。C01 今日购买实付 ¥320。</p><p>所有便签预览最多3条；完整列表按20条加载。实际付款不能填未来日期，预计日期允许未来或待定。</p></section><section class="inv-panel"><h3>场景套餐</h3>${F.suites.map((suite) => `<div class="inv-guide-case"><b>${suite.name}</b><p>${suite.description}</p></div>`).join("")}</section><section class="inv-panel"><h3>逐条样本与预期</h3>${fixture.manifest.map((item) => `<div class="inv-guide-case"><b>${escapeHtml(item.code)} · ${escapeHtml(item.name.replace(/^【测试 .*?】/, ""))}</b><p>${escapeHtml(item.expected)}</p></div>`).join("")}</section><section class="inv-panel"><h3>手工错误输入与保存失败</h3><p>补款分别输入负数、三位小数、非数字、未来日期、早于购买日期；售出遗漏成交价、填未来日期、链接使用非HTTP协议。应给出提示并保留原数据。分别按高于和低于预计待补的金额结清，确认实际付款计入投入、原待补款归零，结算差额和选填备注进入付款记录。</p><p>在浏览器测试环境模拟存储空间不足，确认写入失败不会提示成功，也不会丢失原记录。重复提交、重复写入、重复导入都应保持编号唯一。</p></section></section>`;
  }
  function openCalendar() {
    enterRecords({ monthlyMonth: view().boardMonth, monthlyMode: "calendar", monthlyDate: view().boardDate, monthlyScope: "month", monthlyRangeDate: "", monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "all", monthlyLimit: 20, monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 }, scheduleType: "payment", ...scheduleDefaults });
  }
  function openNotes(kind, preorderFilter = "active", listFocus = null) {
    navigate(kind === "sale" ? "sale-notes" : "preorder-notes", {
      listFocus,
      investmentContext: { noteLimit: 20, noteDraft: null, noteSearch: "", noteCategory: "全部分类", preorderFilter, saleFilter: "active" }
    });
  }
  function bindFilterDraft(form, save, message) {
    const hint = form.querySelector("[role=status]");
    const updateHint = () => {
      const text = message();
      hint.hidden = !text;
      if (hint.textContent !== text) hint.textContent = text;
    };
    let timer;
    const changed = event => {
      if (!form.isConnected) return;
      save();
      updateHint();
      clearTimeout(timer);
      if (!event.isComposing) timer = setTimeout(() => {
        if (form.isConnected) rememberRouteState();
      }, 160);
    };
    updateHint();
    const input = form.elements.namedItem("search");
    input.addEventListener("input", changed);
    input.addEventListener("compositionend", changed);
    if (form.hasAttribute("data-inv-filter")) form.addEventListener("change", changed);
  }
  function bindNoteFilters(form) {
    const kind = form.dataset.invFilter;
    const filter = kind === "sale" ? "saleFilter" : "preorderFilter";
    const { search, status, category } = form.elements;
    const draft = view().noteDraft;
    if (draft?.kind === kind) {
      search.value = draft.search;
      for (const select of [status, category]) {
        const value = draft[select.name];
        if (Array.from(select.options).some(item => item.value === value)) select.value = value;
      }
    }
    const clear = form.querySelector("[data-notes-clear]");
    const updateClear = () => { clear.hidden = !search.value && !view().noteSearch; };
    updateClear();
    const changed = () => !sameSearch(search.value, view().noteSearch)
      || status.value !== view()[filter] || !sameCategory(category.value, view().noteCategory);
    bindFilterDraft(form, () => {
      updateClear();
      view().noteDraft = { kind, search: search.value, status: status.value, category: category.value };
    }, () => changed() ? "点筛选应用新条件，当前结果保持不变" : "");
    form.addEventListener("submit", event => {
      event.preventDefault();
      const resetPage = changed();
      if (resetPage) view().noteLimit = 20;
      Object.assign(view(), { noteSearch: search.value.trim(), noteCategory: category.value,
        [filter]: status.value, noteDraft: null });
      refresh(!resetPage);
      content.querySelector("[data-inv-filter] [type=submit]")?.focus({ preventScroll: true });
      rememberRouteState();
    });
    const redraw = (event, keepScroll = false) => {
      refresh(keepScroll);
      if (!event.detail) content.querySelector("[data-inv-filter] [name=search]")?.focus({ preventScroll: true });
      rememberRouteState();
    };
    clear.addEventListener("click", event => {
      const applied = Boolean(view().noteSearch);
      // A status or category selected but not submitted stays a draft.
      const draft = status.value !== view()[filter] || !sameCategory(category.value, view().noteCategory);
      view().noteDraft = draft ? { kind, search: "", status: status.value, category: category.value } : null;
      view().noteSearch = "";
      if (applied) view().noteLimit = 20;
      redraw(event, !applied);
    });
    const all = content.querySelector("[data-notes-all]");
    const resetNotes = (event, leaveScope) => {
      Object.assign(view(), { noteSearch: "", noteCategory: "全部分类", noteLimit: 20, noteDraft: null });
      if (leaveScope || !all) view()[filter] = "active";
      redraw(event);
    };
    form.querySelector("[data-inv-reset]").addEventListener("click", event => resetNotes(event, false));
    all?.addEventListener("click", event => resetNotes(event, true));
  }
  function bind() {
    content.querySelector("[data-monthly-month]")?.addEventListener("change", event => {
      setRecordsMonth(event.target.value, { focusSelector: "[data-monthly-month]" });
    });
    content.querySelectorAll("[data-monthly-step]").forEach(button => button.addEventListener("click", event => {
      const step = Number(button.dataset.monthlyStep);
      setRecordsMonth(I.shiftMonth(view().monthlyMonth, step), {
        keepScroll: true, focusSelector: event.detail === 0 ? `[data-monthly-step="${step}"]` : ""
      });
    }));
    content.querySelectorAll("[data-monthly-chart-month]").forEach((button) => button.addEventListener("click", () => setRecordsMonth(`${view().monthlyMonth.slice(0, 4)}-${String(button.dataset.monthlyChartMonth).padStart(2, "0")}`, { focusSelector: `[data-monthly-chart-month="${button.dataset.monthlyChartMonth}"]` })));
    content.querySelectorAll("[data-monthly-type]").forEach(button => button.addEventListener("click", event => {
      if (view().monthlyType === button.dataset.monthlyType) return;
      Object.assign(view(), { monthlyType: button.dataset.monthlyType, monthlyLimit: 20, monthlyDayLimit: 20 });
      refreshRecordFilters(event.detail === 0 ? "[data-monthly-type].active" : "");
    }));
    const form = content.querySelector("[data-monthly-search]");
    if (form) {
      const input = form.elements.namedItem("search");
      bindFilterDraft(form, () => {
        view().monthlySearchDraft = input.value;
      }, () => {
        const current = view().monthlySearch;
        if (sameSearch(input.value, current)) return "";
        return current ? "点搜索更新结果，当前搜索为「" + current + "」" : "点搜索应用关键词";
      });
      const apply = (focusSelector, search = view().monthlySearch) => {
        const category = form.elements.namedItem("category").value;
        if (!sameSearch(search, view().monthlySearch) || !sameCategory(category, view().monthlyCategory)) {
          Object.assign(view(), { monthlyLimit: 20, monthlyDayLimit: 20, ...scheduleDefaults, monthlyScroll: { list: 0, calendar: 0 } });
        }
        Object.assign(view(), { monthlyCategory: category, monthlySearch: search });
        refreshRecordFilters(focusSelector);
      };
      form.addEventListener("submit", event => {
        event.preventDefault();
        view().monthlySearchDraft = null;
        apply("[data-monthly-search] [type=submit]", input.value.trim());
      });
      form.querySelector("[data-records-category]").addEventListener("change", () => apply("[data-records-category]"));
      form.querySelector("[data-monthly-reset]").addEventListener("click", event => {
        Object.assign(view(), {
          monthlySearch: "", monthlySearchDraft: null, monthlyCategory: "全部分类", monthlyType: "all",
          monthlyScope: "month", monthlyRangeDate: "", monthlyLimit: 20, monthlyDayLimit: 20, ...scheduleDefaults
        });
        refreshRecordFilters(event.detail === 0 ? "[data-monthly-search] [name=search]" : "");
      });
    }
    content.querySelector("[data-monthly-load]")?.addEventListener("click", event =>
      loadRecordPage(event, "monthlyLimit", ".monthly-list .trend-detail-row"));
    content.querySelector("[data-records-day-load]")?.addEventListener("click", event =>
      loadRecordPage(event, "monthlyDayLimit", ".inv-day-events .inv-event-row"));
    content.querySelector("[data-monthly-calendar]")?.addEventListener("click", openMonthlyPaymentSchedule);
    content.querySelector("[data-schedule-clear]")?.addEventListener("click", event => {
      Object.assign(view(), {
        monthlySearch: "", monthlySearchDraft: null, monthlyCategory: "全部分类",
        monthlyLimit: 20, monthlyDayLimit: 20, ...scheduleDefaults, monthlyScroll: { list: 0, calendar: 0 }
      });
      refreshRecords(true, event.detail === 0 ? "[data-inv-schedule].active" : "");
      content.querySelector(".inv-schedule")?.scrollIntoView({ block: "start", behavior: "instant" });
      rememberRouteState();
    });
    content.querySelectorAll("[data-records-view]").forEach(button => button.addEventListener("click", event =>
      switchRecordsMode(button.dataset.recordsView, { keyboard: event.detail === 0 })));
    content.querySelector("[data-records-day-details]")?.addEventListener("click", event =>
      switchRecordsMode("list", { day: true, keyboard: event.detail === 0 }));
    content.querySelector("[data-records-whole-month]")?.addEventListener("click", event => {
      Object.assign(view(), { monthlyScope: "month", monthlyRangeDate: "", monthlyLimit: 20 });
      refreshRecords(true, event.detail === 0 ? ".monthly-list-heading h3" : "");
      revealRecordList();
      rememberRouteState();
    });
    content.querySelector("[data-records-chart-toggle]")?.addEventListener("click", event => {
      view().monthlyChartCollapsed = !view().monthlyChartCollapsed;
      refreshRecords(true, event.detail === 0 ? "[data-records-chart-toggle]" : "");
    });
    content.querySelector("[data-records-return]")?.addEventListener("click", () => { if (history.state?.wanwuParent?.startsWith("#/investment-records?") && new URLSearchParams(history.state.wanwuParent.split("?")[1]).get("view") === "list") goBack(); else switchRecordsMode("list"); });
    content.querySelectorAll("[data-inv-detail]").forEach((card) => {
      const open = event => {
        if (event.target.closest("[data-inv-action]")) return;
        navigate("record-detail", {
          id: card.dataset.invDetail, kind: card.dataset.detailKind || "preorder",
          listFocus: listRowFocus(card, event)
        });
      };
      card.addEventListener("click", open);
      if (card.tagName !== "BUTTON") card.addEventListener("keydown", (event) => { if (event.target !== card) return; if (["Enter", " "].includes(event.key)) { event.preventDefault(); open(event); } });
    });
    content.querySelectorAll("[data-inv-action]").forEach(button => button.addEventListener("click", event => {
      event.stopPropagation();
      const restore = event.detail === 0 ? actionFocusReturn(button) : null;
      openAction(button.dataset.id, button.dataset.invAction, button.dataset.paymentId);
      if (restore && dialog) dialog.addEventListener("close", restore, { once: true });
    }));
    content.querySelectorAll("[data-inv-edit]").forEach((button) => button.addEventListener("click", () => navigate("add", { editingId: button.dataset.invEdit })));
    content.querySelectorAll("[data-inv-more]").forEach((button) => button.addEventListener("click", () => {
      const action = button.dataset.invMore;
      if (action === "calendar-board") openCalendar();
      else openNotes(action, button.dataset.preorderFilter);
    }));
    function setMonth(key, month, { date = `${month}-01`, focusSelector } = {}) {
      if (!I.dateValue(`${month}-01`)) return;
      if (key === "calendar") return setRecordsMonth(month, { date, keepScroll: true, focusSelector });
      if (view().boardMonth === month && view().boardDate === date) return;
      view().boardMonth = month;
      view().boardDate = date;
      refresh();
      if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
      rememberRouteState();
    }
    content.querySelectorAll("[data-inv-month-step]").forEach(button => button.addEventListener("click", event => {
      const step = Number(button.dataset.invMonthStep);
      const key = button.dataset.scope;
      setMonth(key, I.shiftMonth(view()[`${key}Month`], step), {
        focusSelector: event.detail === 0 ? `[data-inv-month-step="${step}"]` : ""
      });
    }));
    content.querySelectorAll("[data-inv-month]").forEach(input => input.addEventListener("change", () =>
      setMonth(input.dataset.invMonth, input.value, { focusSelector: "[data-inv-month]" })));
    content.querySelectorAll("[data-inv-date]").forEach(button => button.addEventListener("click", event => {
      const date = button.dataset.invDate;
      setMonth(button.dataset.scope, date.slice(0, 7), {
        date, focusSelector: event.detail === 0 ? `[data-inv-date="${date}"]` : ""
      });
    }));
    content.querySelector("[data-inv-today]")?.addEventListener("click", event => {
      const date = I.today();
      setMonth("calendar", date.slice(0, 7), { date, focusSelector: event.detail === 0 ? "[data-inv-today]" : "" });
    });
    content.querySelector("[data-matched-day]")?.addEventListener("click", event => {
      const date = event.currentTarget.dataset.matchedDay;
      setRecordsMonth(date.slice(0, 7), { date, keepScroll: true,
        focusSelector: event.detail === 0 ? `[data-inv-date="${date}"]` : "" });
      if (event.detail === 0) content.querySelector(".inv-day.selected")?.scrollIntoView({ block: "nearest" });
      rememberRouteState();
    });
    content.querySelectorAll("[data-matched-year]").forEach(button => button.addEventListener("click", event => {
      const year = Number(button.dataset.matchedYear);
      const type = button.dataset.matchedStage;
      const [first] = I.scheduleSummary(filteredRecords(), type, year).rows;
      if (!first) return;
      const date = I.schedule(first, type).date;
      const month = date ? date.slice(0, 7) : `${year}-${view().monthlyMonth.slice(5, 7)}`;
      Object.assign(view(), scheduleDefaults, { scheduleType: type });
      // Switching tabs may leave the selected day unchanged.
      if (month === view().monthlyMonth && (!date || date === view().monthlyDate)) refreshRecords(true);
      else setRecordsMonth(month, { date });
      focusSchedule(event.detail === 0);
    }));
    content.querySelector("[data-inv-year]")?.addEventListener("change", event => {
      setRecordsMonth(`${event.target.value}-${view().monthlyMonth.slice(5, 7)}`, { keepScroll: true, focusSelector: "[data-inv-year]" });
    });
    content.querySelectorAll("[data-undated-stage]").forEach(button => button.addEventListener("click", event => {
      const type = button.dataset.undatedStage;
      if (view().scheduleType !== type) {
        Object.assign(view(), scheduleDefaults, { scheduleType: type });
        refreshRecords(true);
      }
      const heading = content.querySelector(".inv-undated > h3");
      heading?.scrollIntoView({ block: "start", behavior: "instant" });
      if (event.detail === 0) heading?.focus({ preventScroll: true });
      rememberRouteState();
    }));
    content.querySelectorAll("[data-inv-schedule]").forEach(button => button.addEventListener("click", event => {
      if (view().scheduleType === button.dataset.invSchedule) return;
      view().scheduleType = button.dataset.invSchedule;
      Object.assign(view(), scheduleDefaults);
      refreshRecords(true, event.detail === 0 ? "[data-inv-schedule].active" : "");
      if (event.detail !== 0) focusSchedule();
    }));
    const notes = content.querySelector("[data-inv-filter]");
    if (notes) bindNoteFilters(notes);
    content.querySelectorAll("[data-inv-load]").forEach(button => button.addEventListener("click", event => {
      if (button.dataset.invLoad === "notes") loadRecordPage(event, "noteLimit", ".inv-notes-list .inv-note");
      else if (button.dataset.scheduleGroup === "undated") loadRecordPage(event, "undatedLimit", ".inv-undated .inv-note");
      else loadRecordPage(event, "scheduleLimit", ".inv-schedule > .inv-note");
    }));
    content.querySelector("[data-inv-add-sale]")?.addEventListener("click", () => {
      const records = state.records.filter((record) => !record.archived && !record.preorderCancellation && !I.latestPreorderSale(record)?.confirmedDate
        && !buyerSale(record) && !I.pendingPreorderSale(record) && record.status !== "已卖出" && !["planned", "listed"].includes(record.sale?.status));
      if (!records.length) return showToast("暂无可加入待卖的藏品");
      showDialog("选择待卖藏品", `<label>藏品<select name="id">${records.map((record) => `<option value="${escapeHtml(record.id)}">${escapeHtml(record.name)}</option>`).join("")}</select></label>`, async (data) => { closeDialog(); openAction(data.get("id"), "sale"); return false; });
    });
    content.querySelector("#writeInvestmentTestData")?.addEventListener("click", writeTestDialog);
    content.querySelector("#clearInvestmentTestData")?.addEventListener("click", clearFixtures);
    content.querySelector("#restoreInvestmentTestData")?.addEventListener("click", restoreOriginal);
    content.querySelector("#exportInvestmentFixtures")?.addEventListener("click", () => { const fixture = F.create(I.today()); downloadArchive({ app: "玩物不丧志", version: 4, records: fixture.records, testManifest: fixture.manifest }, `wanwu-investment-fixtures-${fixture.baseDate}.json`); showToast(`已导出 ${fixture.records.length} 条完整测试样本`); });
    content.querySelectorAll("[data-inv-cover]").forEach((image) => image.addEventListener("error", () => { const parent = image.parentElement; image.remove(); parent.insertAdjacentHTML("beforeend", '<span class="inv-image-fallback">暂无封面</span>'); }, { once: true }));
    persistView();
  }
  scope.MiniInvestmentUI = { initialState, persistView, preorderTaskTotal, recentPrompt, boardView, recordsView, openMonthlyDetails, openNotes, trendChartMarkup, trendEventRow, notesView, detailView, bind, testToolsMarkup, guideView, showDialog, closeDialog, clearFixtures };
})(window);
