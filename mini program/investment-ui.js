(function exposeInvestmentUI(scope) {
  "use strict";
  const I = scope.MiniInvestment;
  const F = scope.MiniInvestmentFixtures;
  const CHECKPOINT_KEY = "wanwu-investment-test-checkpoint-v1";
  const RUN_KEY = "wanwu-investment-test-run-v1";
  const VIEW_KEY = "wanwu-investment-view-v1";
  const labels = { purchase: "购买 / 预定", balance: "已补款", due: "待补款", planned: "待上架", listed: "已上架", paused: "暂停出售", sold: "已售出" };
  let dialog = null;

  function initialState() {
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "{}"); } catch {}
    const date = I.today();
    return { boardMonth: date.slice(0, 7), boardDate: date, calendarMonth: date.slice(0, 7), calendarDate: date, calendarYear: Number(date.slice(0, 4)), scheduleType: "payment", search: "", category: "全部分类", eventType: "all", monthlyMonth: date.slice(0, 7), monthlySearch: "", monthlyType: "all", monthlyLimit: 20, monthlyMode: "list", monthlyDate: date, monthlyRangeDate: "", monthlyScope: "month", monthlyCategory: "全部分类", monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 }, monthlyChartCollapsed: false, noteSearch: "", noteCategory: "全部分类", preorderFilter: "active", saleFilter: "active", noteLimit: 20, scheduleLimit: 20, ...saved };
  }
  const view = () => state.investment;
  function persistView() { try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(view())); } catch {} }
  function refresh(keepScroll = true) {
    const scroll = content.scrollTop;
    persistView();
    render();
    if (keepScroll) content.scrollTo({ top: scroll, behavior: "instant" });
  }
  const amount = (value) => value == null ? "金额待定" : `¥${formatMoney(value / 100)}`;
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
  function recordCard(record, kind = "preorder") {
    const isSale = kind === "sale";
    const stage = I.stage(record);
    const sale = record.sale || {};
    const status = isSale ? labels[sale.status] || "待上架" : stage === "payment" ? "待补款" : stage === "arrival" ? "待到货" : record.status;
    const value = isSale ? sale.targetPrice == null ? "售价待填写" : amount(I.cents(sale.targetPrice)) : stage === "payment" ? amount(I.dueCents(record)) : stage === "arrival" ? "已付清" : amount(I.paidCents(record));
    const action = isSale ? "sale" : stage === "payment" ? "settle" : stage === "arrival" ? "arrival" : "";
    return `<article class="inv-note ${isSale ? "sale-note" : stage === "arrival" ? "arrival-note" : "payment-note"}" data-inv-detail="${escapeHtml(record.id)}" data-detail-kind="${kind}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(record.name)} 详情，${escapeHtml(status)}，${value}">
      <div class="inv-note-cover">${imageMarkup(record)}</div><div class="inv-note-main"><h3 title="${escapeHtml(record.name || "未命名藏品")}">${escapeHtml(record.name || "未命名藏品")}</h3><div class="inv-note-bottom"><strong>${value}</strong>${action ? `<button type="button" class="inv-small-button" data-inv-action="${action}" data-id="${escapeHtml(record.id)}">${isSale ? "管理待卖" : stage === "payment" ? "补款完成" : "确认到货"}</button>` : ""}</div></div></article>`;
  }
  function recentPrompt() {
    const records = I.previewPreorders(state.records);
    const paymentCount = records.filter((record) => I.stage(record) === "payment").length;
    return `<section class="inv-panel inv-recent"><header class="inv-panel-head"><div><h2>近期要处理</h2><p>${paymentCount} 待补款 · ${records.length - paymentCount} 待到货</p></div><button class="text-action" type="button" data-inv-more="calendar-dashboard">查看全部 ›</button></header>${records.length ? records.slice(0, 3).map((record) => recordCard(record)).join("") : empty("近期没有待处理事项")}</section>`;
  }
  function boardView() {
    const preorders = I.previewPreorders(state.records);
    const sales = I.activeSales(state.records);
    const payments = preorders.filter((record) => I.stage(record) === "payment").length;
    const planned = sales.filter((record) => record.sale.status === "planned").length;
    return `<section class="page inv-page"><div class="inv-intro"><p class="eyebrow">INVESTMENT BOARD</p><h2>每一笔喜欢，都有安排</h2><p>预定、待卖与收藏投入，放在一起看。</p></div>${panel("预定待办", `${payments} 待补款 · ${preorders.length - payments} 待到货`, "preorder", preorders.length ? preorders.slice(0, 3).map((record) => recordCard(record)).join("") : empty("预定待办已全部处理。"))}${panel("闲鱼待卖", `${planned} 待上架 · ${sales.length - planned} 已上架`, "sale", sales.length ? sales.slice(0, 3).map((record) => recordCard(record, "sale")).join("") : empty("还没有待卖藏品，可在藏品详情加入"))}${panel("投资日历", "购买与实际补款按日期记录", "calendar-board", calendarMarkup(false), "inv-calendar-preview")}</section>`;
  }
  function filteredRecords(full = true) {
    if (!full) return state.records;
    const search = view().monthlySearch.trim().toLocaleLowerCase();
    return state.records.filter((record) => (view().monthlyCategory === "全部分类" || record.category === view().monthlyCategory) && (!search || `${record.name} ${record.series || ""} ${record.note || ""} ${(record.payments || []).map((entry) => entry.explanation || "").join(" ")}`.toLocaleLowerCase().includes(search)));
  }
  function eventRow(event) {
    return `<button class="inv-event-row" type="button" data-event-id="${escapeHtml(event.id)}" data-inv-detail="${escapeHtml(event.recordId)}" data-detail-kind="calendar"><span class="inv-event-type ${event.eventType}">${labels[event.eventType]}</span><span>${escapeHtml(event.name)}</span><strong>${event.cents == null ? event.eventType === "due" ? "金额待定" : "金额待补充" : amount(event.cents)}</strong></button>`;
  }
  function calendarMarkup(full) {
    const key = full ? "calendar" : "board";
    const month = full ? view().monthlyMonth : view().boardMonth;
    const selected = full ? view().monthlyDate : view().boardDate;
    const events = full ? I.monthEvents(state.records, month, recordsQuery()) : I.calendarEvents(state.records);
    const map = new Map();
    events.forEach((event) => map.set(event.date, [...(map.get(event.date) || []), event]));
    const selectedEvents = map.get(selected) || [];
    const summary = I.monthSummary(state.records, month);
    return `<div class="inv-calendar" data-calendar="${key}">${full ? `<header class="inv-day-heading"><b>${month.slice(0, 4)} 年 ${month.slice(5, 7)} 月</b><button type="button" class="text-action" data-inv-today>今天</button></header>` : `<div class="inv-month-controls"><button type="button" data-inv-month-step="-1" data-scope="board" aria-label="上个月">‹</button><label><input type="month" value="${month}" data-inv-month="board" aria-label="看板日历月份" /></label><button type="button" data-inv-month-step="1" data-scope="board" aria-label="下个月">›</button></div>`}<div class="inv-calendar-week">${["一", "二", "三", "四", "五", "六", "日"].map((day) => `<span>${day}</span>`).join("")}</div><div class="inv-calendar-grid">${I.calendarCells(month).map((date) => `<button type="button" class="inv-day${date === selected ? " selected" : ""}${date === I.today() ? " today" : ""}${date.startsWith(month) ? "" : " other-month"}" data-inv-date="${date}" data-scope="${key}" aria-label="${date}，${map.get(date)?.length || 0}条记录" aria-pressed="${date === selected}"><span>${Number(date.slice(-2))}</span><i>${[...new Set((map.get(date) || []).map((event) => event.eventType))].map((type) => `<b class="${type}"></b>`).join("")}</i></button>`).join("")}</div><div class="inv-calendar-legend"><span><i class="purchase"></i>购买</span><span><i class="balance"></i>已补款</span><span><i class="due"></i>待补款</span></div><div class="inv-day-heading"><b>${formatDate(selected)}</b><span>${selectedEvents.length} 条记录</span></div><div class="inv-day-events">${selectedEvents.length ? selectedEvents.slice(0, full ? view().monthlyDayLimit : 3).map(eventRow).join("") : empty("这一天没有投资记录")}</div>${full ? `${selectedEvents.length > view().monthlyDayLimit ? `<button type="button" class="inv-load-more" data-records-day-load>加载更多当天记录（${view().monthlyDayLimit}/${selectedEvents.length}）</button>` : ""}<button type="button" class="monthly-calendar-link" data-records-day-details>查看该日明细 ›</button>` : `${selectedEvents.length > 3 ? `<p class="inv-footnote">当天共 ${selectedEvents.length} 条，完整记录请点右上角更多</p>` : ""}<div class="inv-month-summary"><div>本月实付<strong>${amount(summary.paidCents)}</strong></div><div>本月待补款<strong>${amount(summary.dueCents)}</strong></div></div>${summary.unknownAmounts ? `<p class="inv-footnote">本月 ${summary.unknownAmounts} 条记录金额待核对，尚未计入金额汇总。</p>` : ""}`}</div>`;
  }
  function categoryOptions(selected) {
    const categories = [...new Set([...state.records.map((record) => record.category || "其他"), ...(selected && selected !== "全部分类" ? [selected] : [])])];
    return ["全部分类", ...categories].map((category) => `<option ${selected === category ? "selected" : ""}>${escapeHtml(category)}</option>`).join("");
  }
  function scheduleMarkup() {
    const type = view().scheduleType;
    const records = filteredRecords();
    const summary = I.scheduleSummary(records, type, view().calendarYear);
    const years = [...new Set([Number(I.today().slice(0, 4)), Number(view().calendarYear), ...records.flatMap((record) => [I.schedule(record, "payment").year, I.schedule(record, "arrival").year]).filter(Boolean)])].sort((a, b) => a - b);
    const otherType = type === "payment" ? "arrival" : "payment";
    const other = I.scheduleSummary(records, otherType, view().calendarYear);
    const counts = { [type]: summary.count, [otherType]: other.count };
    function grouped(rows, limited = true) {
      const visible = limited ? rows.slice(0, view().scheduleLimit) : rows;
      let previous = "";
      return visible.map((record) => {
        const plan = I.schedule(record, type);
        const group = plan.date ? `${plan.date.slice(0, 4)} 年 ${Number(plan.date.slice(5, 7))} 月` : plan.quarter ? plan.label : "";
        const heading = group && previous !== group ? `<h3 class="inv-month-group"${plan.date ? ` data-schedule-month="${plan.date.slice(0, 7)}"` : ""}>${group}</h3>` : "";
        previous = group;
        return heading + recordCard(record);
      }).join("");
    }
    return `<section class="inv-panel inv-schedule"><header class="inv-panel-head"><div><h2>补款与到货安排</h2><p>按预计时间逐条查看</p></div><select data-inv-year aria-label="安排年份">${years.map((year) => `<option value="${year}" ${Number(view().calendarYear) === year ? "selected" : ""}>${year} 年</option>`).join("")}</select></header><div class="inv-segments" role="tablist" aria-label="安排类型">${["payment", "arrival"].map((item) => `<button type="button" role="tab" aria-selected="${type === item}" class="${type === item ? "active" : ""}" data-inv-schedule="${item}">${item === "payment" ? "补款日历" : "到货日历"} ${counts[item]}</button>`).join("")}</div><div class="inv-schedule-total ${type === "arrival" ? "arrival" : ""}"><div><b>${view().calendarYear} 年${type === "payment" ? "待补款" : "全款预定待到货"}</b><p>${summary.count} 项 · ${type === "payment" ? `分布在 ${summary.months} 个月` : `${summary.dated} 项已排期 · ${summary.count - summary.dated} 项季度待定`}</p></div><div><small>${type === "arrival" ? "已付金额" : "待补金额"}</small><strong>${amount(summary.amountCents)}</strong></div></div>${summary.unknownAmounts ? `<p class="inv-footnote">另有 ${summary.unknownAmounts} 项金额待定，未计入总额。</p>` : ""}${summary.rows.length ? grouped(summary.rows) : empty(`${view().calendarYear} 年没有${type === "payment" ? "待补款" : "待到货"}项目，可切换年份查看`)}${Math.max(summary.rows.length, summary.unknown.length) > view().scheduleLimit ? `<button class="inv-load-more" type="button" data-inv-load="schedule">加载更多（共${summary.rows.length + summary.unknown.length}项）</button>` : ""}${summary.unknown.length ? `<div class="inv-undated"><h3>日期待定 <small>${summary.unknown.length} 项 · 不计入所选年度</small></h3>${grouped(summary.unknown)}</div>` : ""}</section>`;
  }
  function trendChartMarkup(month, { full = false, expanded = false } = {}) {
    const year = Number(month.slice(0, 4));
    const selectedMonth = Number(month.slice(5, 7));
    const months = Array.from({ length: 12 }, (_, index) => I.monthSummary(state.records, `${year}-${String(index + 1).padStart(2, "0")}`));
    const selected = months[selectedMonth - 1];
    const maxValue = Math.max(1, ...months.flatMap((item) => [item.paidCents, item.dueCents]));
    const height = (value) => value > 0 ? Math.max(3, Math.round(value / maxValue * 69)) : 1;
    return `<div class="trend-title"><h2>月度投入趋势</h2><strong ${full ? "data-monthly-month-label" : 'id="trendMonthLabel"'}>${String(selectedMonth).padStart(2, "0")} 月</strong></div>
      ${full ? `<div class="inv-month-controls monthly-trend-controls"><button type="button" data-monthly-step="-1" aria-label="上个月明细">‹</button><label><input type="month" data-monthly-month value="${month}" aria-label="明细月份" /></label><button type="button" data-monthly-step="1" aria-label="下个月明细">›</button></div><p class="trend-sub">点击月份查看明细</p>` : `<button type="button" class="trend-sub" data-trend-toggle aria-expanded="${expanded}" aria-controls="dashboardTrendDetails">${year} 年 · ${expanded ? "点击收起月份明细" : "点击月份查看明细"}</button>`}
      <div class="trend-totals${full ? " monthly-summary" : ""}"><div class="trend-total">已支付<strong>${amount(selected.paidCents)}</strong></div><div class="trend-total">预计补款<strong>${amount(selected.dueCents)}</strong></div></div>
      <div class="bars" role="group" aria-label="${year}年月度投入，点击月份切换">${months.map((item, index) => `<button type="button" class="bar-month ${index + 1 === selectedMonth ? "current" : ""}" ${full ? "data-monthly-chart-month" : "data-trend-month"}="${index + 1}" aria-pressed="${index + 1 === selectedMonth}" aria-label="${year}年${index + 1}月，已支付${amount(item.paidCents)}，预计补款${amount(item.dueCents)}"><span class="bar-columns" aria-hidden="true"><span class="bar-fill" style="height:${height(item.paidCents)}px"></span><span class="bar-due" style="height:${height(item.dueCents)}px"></span></span><b>${String(index + 1).padStart(2, "0")}</b></button>`).join("")}</div>
      <div class="chart-legend"><span>已支付</span><span>预计补款</span></div>
      ${selected.unknownAmounts ? `<p class="trend-unknown${full ? " monthly-unknown" : ""}">本月 ${selected.unknownAmounts} 条记录金额待核对，未计入金额汇总。</p>` : ""}`;
  }
  function trendEventRow(event) {
    const titles = { purchase: "购买 / 预定", balance: "实际补款", due: "预计补款" };
    return `<button type="button" class="trend-detail-row" data-event-id="${escapeHtml(event.id)}" data-inv-detail="${escapeHtml(event.recordId)}" data-detail-kind="calendar"><span class="trend-detail-kind ${event.eventType}">${titles[event.eventType]}</span><span class="trend-detail-main"><b title="${escapeHtml(event.name)}">${escapeHtml(event.name)}</b><small>${formatDate(event.date)}</small></span><strong>${event.cents == null ? event.eventType === "due" ? "金额待定" : "金额待补充" : amount(event.cents)}</strong></button>`;
  }
  function recordsQuery(extra = {}) { return { search: view().monthlySearch, category: view().monthlyCategory, eventType: view().monthlyType, ...extra }; }
  function recordsParams(source = view()) {
    return { month: source.monthlyMonth, view: source.monthlyMode, date: source.monthlyDate, scope: source.monthlyScope, range: source.monthlyScope === "day" ? source.monthlyRangeDate : "", type: source.monthlyType, search: source.monthlySearch, category: source.monthlyCategory };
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
    view().monthlyType = ["all", "purchase", "balance", "due"].includes(requestedType) ? requestedType : "all";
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
    if (["payment", "arrival"].includes(params.get("focus"))) view().scheduleType = params.get("focus");
    if (state.route !== "investment-records") { const focus = params.get("focus"); syncRecordsUrl(); if (focus) history.replaceState(history.state, "", `${location.hash}&focus=${focus}`); }
  }
  function refreshRecords(keepScroll = false) { syncRecordsUrl(); refresh(keepScroll); rememberRouteState(); }
  function setRecordsMonth(month, { date, keepScroll = false, focusSelector } = {}) {
    if (!I.dateValue(`${month}-01`)) { const input = content.querySelector("[data-monthly-month]"); if (input) input.value = view().monthlyMonth; return; }
    const changed = month !== view().monthlyMonth;
    Object.assign(view(), { monthlyMonth: month, monthlyDate: date || (changed ? `${month}-01` : view().monthlyDate), monthlyDayLimit: 20 });
    if (changed || !date) Object.assign(view(), { monthlyLimit: 20, scheduleLimit: 20 });
    if (changed) Object.assign(view(), { monthlyScope: "month", monthlyRangeDate: "", monthlyScroll: { list: 0, calendar: 0 } });
    refreshRecords(keepScroll);
    if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  function switchRecordsMode(mode, { day = false } = {}) {
    if (!["list", "calendar"].includes(mode)) return;
    view().monthlyScroll = { ...view().monthlyScroll, [view().monthlyMode]: content.scrollTop };
    view().monthlyMode = mode;
    if (day) Object.assign(view(), { monthlyScope: "day", monthlyRangeDate: view().monthlyDate, monthlyLimit: 20, monthlyScroll: { ...view().monthlyScroll, list: 0 } });
    else if (mode === "calendar" && view().monthlyScope === "day") view().monthlyDate = view().monthlyRangeDate;
    syncRecordsUrl();
    refresh(false);
    content.scrollTo({ top: view().monthlyScroll?.[mode] || 0, behavior: "instant" });
    content.querySelector(`[data-records-view="${mode}"]`)?.focus({ preventScroll: true });
    rememberRouteState();
  }
  function enterRecords(patch, focus = "") {
    const next = { ...view(), ...patch };
    navigate("investment-records", { ...recordsParams(next), focus, investmentContext: patch });
  }
  function openMonthlyDetails(month) {
    if (!I.dateValue(`${month}-01`)) return showToast("请选择有效月份");
    enterRecords({ monthlyMonth: month, monthlyMode: "list", monthlyDate: I.today().startsWith(month) ? I.today() : `${month}-01`, monthlyScope: "month", monthlyRangeDate: "", monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "all", monthlyLimit: 20, monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 } });
  }
  function focusSchedule(month = view().monthlyMonth) {
    syncRecordsUrl();
    const rows = I.scheduleSummary(filteredRecords(), view().scheduleType, view().calendarYear).rows;
    const first = rows.findIndex((record) => I.schedule(record, view().scheduleType).date.startsWith(month));
    const limit = Math.max(20, Math.ceil((first + 1) / 20) * 20);
    if (view().scheduleLimit < limit) { view().scheduleLimit = limit; refresh(false); }
    (content.querySelector(`[data-schedule-month="${month}"]`) || content.querySelector(".inv-schedule"))?.scrollIntoView({ block: "start", behavior: "instant" });
    rememberRouteState();
  }
  function openMonthlyPaymentSchedule() {
    if (!I.monthEvents(state.records, view().monthlyMonth, { eventType: "due" }).length) return showToast("本月暂无补款安排");
    enterRecords({ monthlyMode: "calendar", scheduleType: "payment", scheduleLimit: 20 }, "payment");
  }
  function recordsView() {
    hydrateRecordsContext();
    const month = view().monthlyMonth;
    const events = I.monthEvents(state.records, month);
    const searched = I.monthEvents(state.records, month, recordsQuery({ eventType: "all" }));
    const matched = searched.filter((event) => view().monthlyType === "all" || event.eventType === view().monthlyType);
    const filtered = view().monthlyScope === "day" ? matched.filter((event) => event.date === view().monthlyRangeDate) : matched;
    const counts = { all: searched.length, purchase: 0, balance: 0, due: 0 };
    searched.forEach((event) => { counts[event.eventType] += 1; });
    const hasDue = events.some((event) => event.eventType === "due");
    const isList = view().monthlyMode === "list";
    const focus = new URLSearchParams(location.hash.split("?")[1] || "").get("focus");
    if (focus) queueMicrotask(() => focusSchedule());
    return `<section class="page inv-page inv-secondary investment-records-page monthly-investment-page"><section class="trend-card monthly-trend-card ${view().monthlyChartCollapsed ? "records-chart-collapsed" : ""}">${trendChartMarkup(month, { full: true })}<button type="button" class="records-chart-toggle" data-records-chart-toggle aria-expanded="${!view().monthlyChartCollapsed}">${view().monthlyChartCollapsed ? "展开全年趋势图" : "收起全年趋势图"}</button><p class="inv-footnote">汇总为所选整月，图表与汇总不受下方筛选影响。</p>${isList ? `<button type="button" class="monthly-calendar-link" data-monthly-calendar ${hasDue ? "" : "disabled"}>${hasDue ? "查看本月补款安排 ›" : "本月暂无补款安排"}</button>` : ""}<div class="records-view-tabs" role="tablist" aria-label="投资记录视图">${[["list", "明细视图"], ["calendar", "日历视图"]].map(([mode, title]) => `<button type="button" role="tab" data-records-view="${mode}" aria-selected="${view().monthlyMode === mode}" class="${view().monthlyMode === mode ? "active" : ""}">${title}</button>`).join("")}</div><form class="inv-filter-form" data-monthly-search><label class="search-box"><i data-lucide="search"></i><input name="search" value="${escapeHtml(view().monthlySearch)}" placeholder="搜索商品、系列或付款说明" aria-label="搜索投资记录" /></label><div class="records-filter-actions"><select name="category" data-records-category aria-label="投资记录分类">${categoryOptions(view().monthlyCategory)}</select><button type="submit" class="inv-small-button">搜索</button><button type="button" data-monthly-reset>重置</button></div></form><div class="monthly-type-tabs" role="group" aria-label="投资事件类型">${[["all", "全部"], ["purchase", "购买"], ["balance", "实际补款"], ["due", "预计补款"]].map(([value, title]) => `<button type="button" class="${view().monthlyType === value ? "active" : ""}" data-monthly-type="${value}" aria-pressed="${view().monthlyType === value}"><span>${title}</span><b>${counts[value]}</b></button>`).join("")}</div>${isList ? `<section class="trend-month-details monthly-list"><header class="monthly-list-heading"><h3>${month.slice(0, 4)} 年 ${month.slice(5, 7)} 月明细</h3><span>${filtered.length} 条</span></header>${view().monthlyScope === "day" ? `<div class="records-range"><span>当前范围：${formatDate(view().monthlyRangeDate)}</span><button type="button" data-records-whole-month>查看整月 ›</button></div>` : ""}${view().monthlySearch || view().monthlyType !== "all" || view().monthlyCategory !== "全部分类" ? '<p class="inv-footnote">以下为当前条件的筛选结果。</p>' : ""}${filtered.length ? filtered.slice(0, view().monthlyLimit).map(trendEventRow).join("") : empty(events.length ? "没有符合条件的记录，可重置筛选查看" : "这个月暂无投资记录")}${filtered.length > view().monthlyLimit ? `<button type="button" class="inv-load-more" data-monthly-load>加载更多明细（${Math.min(view().monthlyLimit, filtered.length)}/${filtered.length}）</button>` : ""}</section>` : `<section class="records-calendar-body">${calendarMarkup(true)}</section>`}</section>${isList ? "" : `<p class="records-schedule-note">下方为全年履约安排，按搜索与分类筛选；购买／补款类型只影响上方资金记录，到货不新增投入。</p>${history.state?.wanwuParent?.startsWith("#/investment-records?") && new URLSearchParams(history.state.wanwuParent.split("?")[1]).get("view") === "list" ? '<button type="button" class="inv-outline-button" data-records-return>返回明细视图</button>' : ""}${scheduleMarkup()}`}</section>`;
  }
  function notesView(kind) {
    const isSale = kind === "sale";
    const filter = isSale ? view().saleFilter : view().preorderFilter;
    const search = view().noteSearch.trim().toLocaleLowerCase();
    let records = state.records.filter((record) => isSale ? record.sale : record.status === "预定中" || record.wasPreorder || record.arrivalCompletedAt);
    records = records.filter((record) => {
      const matches = isSale ? filter === "all" || (filter === "active" ? record.status === "已入库" && ["planned", "listed"].includes(record.sale?.status) : record.sale?.status === filter) : filter === "active" ? record.status === "预定中" : filter === "completed" ? record.status !== "预定中" : I.stage(record) === filter;
      return matches && (view().noteCategory === "全部分类" || record.category === view().noteCategory) && (!search || `${record.name} ${record.series || ""} ${record.sale?.note || ""}`.toLocaleLowerCase().includes(search));
    }).sort((a, b) => (isSale ? a.sale?.plannedDate || a.sale?.listedDate || "9999" : I.schedule(a).sort).localeCompare(isSale ? b.sale?.plannedDate || b.sale?.listedDate || "9999" : I.schedule(b).sort));
    const emptyMessage = !isSale && filter === "active" && !search && view().noteCategory === "全部分类" ? "预定待办已全部处理。" : "没有符合条件的记录，可重置筛选查看";
    const options = isSale ? [["active", "全部待卖"], ["planned", "待上架"], ["listed", "已上架"], ["paused", "暂停出售"], ["sold", "已售出"], ["all", "全部记录"]] : [["active", "全部待办"], ["payment", "待补款"], ["arrival", "待到货"], ["completed", "已完成"]];
    return `<section class="page inv-page inv-secondary"><div class="inv-intro"><p class="eyebrow">${isSale ? "RESALE NOTES" : "PREORDER NOTES"}</p><h2>${isSale ? "闲鱼待卖" : "预定待办"} <small>${records.length} 项</small></h2><p>${isSale ? "为准备出手的藏品记好价格与进度。" : "补款和到货，每一项都有着落。"}</p></div>${isSale ? `<button class="inv-outline-button" type="button" data-inv-add-sale>＋ 添加待卖藏品</button>` : ""}<form class="inv-filter-form" data-inv-filter="${kind}"><label class="search-box"><i data-lucide="search"></i><input name="search" value="${escapeHtml(view().noteSearch)}" placeholder="搜索名称、系列" aria-label="搜索${isSale ? "闲鱼待卖" : "预定待办"}" /></label><div class="inv-filter-row"><select name="status" aria-label="便签状态">${options.map(([value, title]) => `<option value="${value}" ${filter === value ? "selected" : ""}>${title}</option>`).join("")}</select><select name="category" aria-label="便签分类">${categoryOptions(view().noteCategory)}</select><button class="inv-small-button" type="submit">筛选</button><button type="button" data-inv-reset="notes">重置</button></div></form><div class="inv-notes-list">${records.length ? records.slice(0, view().noteLimit).map((record) => recordCard(record, kind)).join("") : empty(emptyMessage)}</div>${records.length > view().noteLimit ? `<button type="button" class="inv-load-more" data-inv-load="notes">加载更多（已显示${view().noteLimit}/${records.length}）</button>` : ""}</section>`;
  }
  function detailView() {
    const id = new URLSearchParams(location.hash.split("?")[1] || "").get("id");
    const record = state.records.find((item) => String(item.id) === id);
    if (!record) return `<section class="page inv-page">${empty("这条藏品已不存在，请返回列表查看")}<button type="button" class="inv-outline-button" data-go="investment">返回投资看板</button></section>`;
    const currentStage = I.stage(record);
    const facts = [
      ["购买 / 预定日期", record.purchaseDate ? formatDate(record.purchaseDate) : "购买日期待核对"], ["总价（整条）", amount(I.totalCents(record))], ["累计实付", amount(I.paidCents(record))], ["剩余待补", record.status === "预定中" ? amount(I.dueCents(record)) : "已付清"],
      ["预计补款", I.schedule(record, "payment").label], ["预计到货", I.schedule(record, "arrival").label], ["实际到货", record.arrivalCompletedDate ? formatDate(record.arrivalCompletedDate) : "未记录"], ["数量", `${quantity(record)} 件`],
    ];
    if (I.excessCents(record) > 0) facts.push(["超出原总价", amount(I.excessCents(record))]);
    const sale = record.sale;
    return `<section class="page inv-page inv-detail"><div class="inv-detail-cover">${imageMarkup(record)}</div><div class="inv-detail-title"><span class="inv-badge ${currentStage}">${currentStage === "payment" ? "待补款" : currentStage === "arrival" ? "待到货" : escapeHtml(record.status)}</span>${F.isFixture(record) ? `<span class="inv-test-tag">测试 ${escapeHtml(record.testData.code)}</span>` : ""}<h2>${escapeHtml(record.name)}</h2><p>${escapeHtml([record.category, record.series].filter(Boolean).join(" · "))}</p></div><section class="inv-panel"><h3>收藏资料</h3><dl class="inv-facts">${facts.map(([title, value]) => `<div><dt>${title}</dt><dd>${value}</dd></div>`).join("")}</dl>${record.note ? `<p class="inv-detail-note">${escapeHtml(record.note)}</p>` : ""}</section><section class="inv-panel"><h3>付款记录</h3>${record.paymentLedgerVersion !== 1 || record.legacyPaid > 0 ? `<div class="inv-payment-history"><span>历史已付 · 日期待补充</span><strong>${amount(record.paymentLedgerVersion === 1 ? I.cents(record.legacyPaid) : I.paidCents(record))}</strong></div>` : ""}${(record.payments || []).map(paymentHistoryMarkup).join("")}${!record.payments?.length && !I.paidCents(record) ? empty("尚无付款记录") : ""}${record.paymentCompletedDate && !record.payments?.some((entry) => entry.type === "balance") ? `<p class="inv-footnote">历史补款日期：${formatDate(record.paymentCompletedDate)}，当次金额待补充。</p>` : ""}</section>${sale ? `<section class="inv-panel"><h3>闲鱼待卖</h3><dl class="inv-facts"><div><dt>当前状态</dt><dd>${labels[sale.status]}</dd></div><div><dt>计划售价 / 挂价</dt><dd>${sale.targetPrice == null ? "售价待填写" : amount(I.cents(sale.targetPrice))}</dd></div><div><dt>计划上架</dt><dd>${formatDate(sale.plannedDate)}</dd></div><div><dt>实际上架</dt><dd>${formatDate(sale.listedDate)}</dd></div>${record.status === "已卖出" ? `<div><dt>成交价</dt><dd>${amount(I.cents(record.soldPrice))}</dd></div><div><dt>售出日期</dt><dd>${formatDate(record.soldDate || sale.soldDate)}</dd></div><div><dt>售出盈亏</dt><dd>${signedMoney((I.cents(record.soldPrice) - I.costCents(record)) / 100)}</dd></div>` : ""}</dl>${sale.url ? `<p class="inv-detail-note">商品链接：${escapeHtml(sale.url)}</p>` : ""}${sale.note ? `<p class="inv-detail-note">${escapeHtml(sale.note)}</p>` : ""}</section>` : ""}<div class="inv-detail-actions"><button type="button" class="inv-outline-button" data-inv-edit="${escapeHtml(record.id)}">编辑资料</button>${currentStage ? `<button type="button" class="inv-primary-button" data-inv-action="${currentStage}" data-id="${escapeHtml(record.id)}">${currentStage === "payment" ? "记录补款" : "确认到货"}</button>` : record.status === "已入库" ? `<button type="button" class="inv-primary-button" data-inv-action="sale" data-id="${escapeHtml(record.id)}">${sale ? "管理待卖" : "加入闲鱼待卖"}</button>` : ""}</div></section>`;
  }
  function paymentHistoryMarkup(entry) {
    const explanation = String(entry.explanation || "").trim();
    const excess = I.cents(entry.excessAmount);
    return `<div class="inv-payment-block"><div class="inv-payment-history"><span>${formatDate(entry.date)} · ${entry.type === "balance" ? "补款" : entry.type === "deposit" ? "定金" : "购买付款"}</span><strong>${amount(I.cents(entry.amount))}</strong></div>${excess > 0 ? `<div class="inv-payment-extra"><b>超出当期待补金额 ${amount(excess)}</b><p>补款前待补 ${amount(I.cents(entry.expectedDueAmount))}</p><p>说明：${escapeHtml(explanation)}</p></div>` : explanation ? `<p class="inv-footnote">说明：${escapeHtml(explanation)}</p>` : ""}</div>`;
  }
  function commitRecord(next, reason) {
    const previous = state.records;
    state.records = state.records.map((record) => String(record.id) === String(next.id) ? I.normalizeRecord(next) : record);
    if (!saveRecords(reason)) { state.records = previous; return false; }
    refresh();
    return true;
  }
  function closeDialog() { if (dialog) { dialog.close(); dialog.remove(); dialog = null; } }
  function showDialog(title, body, onSubmit) {
    closeDialog();
    dialog = document.createElement("dialog");
    dialog.className = "inv-modal";
    dialog.innerHTML = `<form><header><h2>${title}</h2><button type="button" data-dialog-close aria-label="关闭">×</button></header><div class="inv-modal-body">${body}</div><p class="inv-form-error" role="alert"></p><footer><button type="button" data-dialog-close>取消</button><button class="inv-primary-button" type="submit">确认保存</button></footer></form>`;
    shell.append(dialog);
    const current = dialog;
    current.querySelectorAll("[data-dialog-close]").forEach((button) => button.addEventListener("click", closeDialog));
    current.addEventListener("cancel", () => { current.remove(); if (dialog === current) dialog = null; });
    current.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = current.querySelector("button[type=submit]");
      if (submit.disabled) return;
      submit.disabled = true;
      try { if (await onSubmit(new FormData(event.currentTarget), current) !== false) closeDialog(); }
      catch (error) { current.querySelector(".inv-form-error").textContent = error.message || "保存失败，请重试"; }
      finally { submit.disabled = false; }
    });
    current.showModal();
    return current;
  }
  function openAction(id, action) {
    const record = state.records.find((item) => String(item.id) === String(id));
    if (!record) return showToast("藏品不存在，请刷新查看");
    const name = `<p class="inv-modal-product">${escapeHtml(record.name)}</p>`;
    const operationId = crypto.randomUUID?.() || `payment-${Date.now()}`;
    if (action === "payment" || action === "settle") {
      const settle = action === "settle";
      if (I.totalCents(record) == null) return showToast("商品总价待定，请在详情编辑并确认总价");
      const paymentDialog = showDialog(settle ? "确认补款完成" : "记录实际补款", `${name}<p>${settle ? `剩余待补 ${amount(I.dueCents(record))}，本次至少补齐剩余款项，完成后转为待到货。` : `剩余待补 ${amount(I.dueCents(record))}，支持分次记录。`}</p><label>本次补款金额<input name="amount" type="number" min="${settle ? I.dueCents(record) / 100 : "0.01"}" step="0.01" required value="${I.dueCents(record) / 100}" /></label><div class="inv-payment-overage" role="status" aria-live="polite" hidden></div><label>实际补款日期<input name="date" type="date" required max="${I.today()}" min="${record.purchaseDate || "1900-01-01"}" value="${I.today()}" /></label><label>补款说明 <small data-explanation-label>选填，超额时必填</small><textarea name="explanation" maxlength="800" placeholder="例如：运费、商品差价或其他补付原因"></textarea></label><p class="inv-footnote">说明会随付款记录保存，供后续操作日志展示。</p>`, (data) => {
        const latest = state.records.find((item) => item.id === record.id);
        if (settle && I.cents(data.get("amount")) < I.dueCents(latest)) throw new Error("补款完成需要补齐剩余款项，分次补款请到详情记录");
        const next = I.recordPayment(latest, { id: operationId, amount: data.get("amount"), date: data.get("date"), explanation: data.get("explanation"), operator: state.profile.username || "本地镜像" });
        if (!commitRecord(next, "记录实际补款")) throw new Error("保存失败，原数据已保留，请重试");
        const paymentMonth = String(data.get("date")).slice(0, 7);
        const parentMonth = new URLSearchParams(history.state?.wanwuParent?.split("?")[1] || "").get("month");
        const currentMonth = state.route === "investment-records" ? view().monthlyMonth : I.dateValue(`${parentMonth}-01`) ? parentMonth : I.today().slice(0, 7);
        const result = I.stage(next) === "arrival" ? "商品转为待到货" : "剩余待补金额已更新";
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
      const explanationInput = paymentDialog.querySelector('[name="explanation"]');
      const clearPaymentError = () => { paymentDialog.querySelector(".inv-form-error").textContent = ""; };
      const updateOverage = () => {
        clearPaymentError();
        const value = I.cents(amountInput.value, true);
        const excess = value == null ? 0 : Math.max(0, value - I.dueCents(record));
        const warning = paymentDialog.querySelector(".inv-payment-overage");
        warning.hidden = excess === 0;
        warning.textContent = excess > 0 ? `本次补款 ${amount(value)}，超出待补金额 ${amount(excess)}。请填写说明，超额金额和说明将保留供后续操作日志展示。` : "";
        explanationInput.required = excess > 0;
        explanationInput.setAttribute("aria-required", String(excess > 0));
        paymentDialog.querySelector("[data-explanation-label]").textContent = excess > 0 ? "必填" : "选填，超额时必填";
      };
      amountInput.addEventListener("input", updateOverage);
      explanationInput.addEventListener("input", clearPaymentError);
      updateOverage();
      if (settle) paymentDialog.querySelector("button[type=submit]").textContent = "确认补款完成";
    } else if (action === "arrival") {
      showDialog("确认到货", `${name}<p>确认后藏品正式入库，购买与补款日期继续保留。</p><label>实际到货日期<input name="date" type="date" required max="${I.today()}" value="${I.today()}" /></label>`, (data) => {
        if (!commitRecord(I.completeArrival(state.records.find((item) => item.id === record.id), data.get("date")), "确认预定到货")) throw new Error("保存失败，请重试");
        showToast("已确认到货，藏品正式入库");
      });
    } else if (action === "sale") {
      const sale = record.sale || {};
      showDialog(sale.status ? "管理闲鱼待卖" : "加入闲鱼待卖", `${name}<p>本条共 ${quantity(record)} 件，按整条登记出售；部分出售请先拆分收藏记录。</p><label>售卖状态<select name="status">${[["planned", "待上架"], ["listed", "已上架"], ["paused", "暂停出售"], ["sold", "登记售出"], ["cancelled", "取消待卖"]].map(([value, title]) => `<option value="${value}" ${sale.status === value ? "selected" : ""}>${title}</option>`).join("")}</select></label><div class="inv-modal-two"><label>计划售价 / 挂价<input name="targetPrice" type="number" min="0" step="0.01" value="${sale.targetPrice ?? ""}" placeholder="可暂不填写" /></label><label>计划上架日期<input name="plannedDate" type="date" value="${sale.plannedDate || ""}" /></label></div><label>实际上架日期<input name="listedDate" type="date" max="${I.today()}" value="${sale.listedDate || I.today()}" /></label><label>闲鱼商品链接<input name="url" type="url" value="${escapeHtml(sale.url || "")}" placeholder="https://…" /></label><label>售卖备注<textarea name="note" maxlength="800">${escapeHtml(sale.note || "")}</textarea></label><div class="inv-modal-two"><label>实际成交价（售出时必填）<input name="soldPrice" type="number" min="0" step="0.01" value="${record.soldPrice ?? ""}" /></label><label>售出日期<input name="soldDate" type="date" max="${I.today()}" value="${record.soldDate || I.today()}" /></label></div>`, (data) => {
        if (!commitRecord(I.updateSale(state.records.find((item) => item.id === record.id), Object.fromEntries(data)), "更新闲鱼待卖")) throw new Error("保存失败，请重试");
        showToast(data.get("status") === "sold" ? "已登记售出，收藏盈亏已更新" : "待卖资料已更新");
      });
    }
  }
  function checkpoint() {
    const existing = safeParse(localStorage.getItem(CHECKPOINT_KEY), null);
    if (existing) return existing;
    const keys = [STORAGE_KEY, SCOPED_STORAGE_KEY, BACKUP_KEY, PENDING_SYNC_KEY, LIFE_STORAGE_KEY, FULL_BACKUP_KEY, COLLECTION_CATEGORIES_KEY, SAVINGS_STORAGE_KEY, SAVINGS_PRIVACY_KEY, STORAGE_COMPACTED_KEY];
    const snapshot = { createdAt: new Date().toISOString(), raw: Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), archive: buildDataArchive() };
    localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(snapshot));
    return snapshot;
  }
  function persistFixtureRecords(records, categories, reason) {
    const entries = [[SCOPED_STORAGE_KEY, JSON.stringify(records)], [STORAGE_KEY, JSON.stringify(imageLightRecords(records))], [COLLECTION_CATEGORIES_KEY, JSON.stringify(categories)], [PENDING_SYNC_KEY, JSON.stringify({ records: imageLightRecords(records), reason, savedAt: new Date().toISOString() })]];
    const previous = entries.map(([key]) => [key, localStorage.getItem(key)]);
    try { for (const [key, value] of entries) localStorage.setItem(key, value); }
    catch (error) { for (const [key, value] of previous) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {} } throw error; }
  }
  function restoreOriginal() {
    const saved = safeParse(localStorage.getItem(CHECKPOINT_KEY), null);
    if (!saved?.raw) return showToast("没有写入测试数据前的备份");
    if (!confirm("恢复首次写入测试数据前的全部本机数据吗？测试期间的修改将由导出备份保留。")) return;
    const current = Object.fromEntries(Object.keys(saved.raw).map((key) => [key, localStorage.getItem(key)]));
    downloadArchive(buildDataArchive(), `wanwu-before-test-restore-${I.today()}.json`);
    try {
      for (const [key, value] of Object.entries(saved.raw)) value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value);
      localStorage.removeItem(RUN_KEY);
      localStorage.removeItem(CHECKPOINT_KEY);
      state.records = loadRecords().map(I.normalizeRecord);
      state.lifeRecords = loadLifeRecords();
      state.collectionCategories = loadCollectionCategories(state.records);
      state.savings = loadSavingsData();
      refresh();
      showToast("已恢复写入测试数据前的原始资料");
    } catch {
      for (const [key, value] of Object.entries(current)) { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {} }
      showToast("恢复失败，已保留当前数据和独立备份");
    }
  }
  function clearFixtures() {
    const run = safeParse(localStorage.getItem(RUN_KEY), null);
    if (run?.isolated) return restoreOriginal();
    const count = state.records.filter(F.isFixture).length;
    if (!count) return showToast("当前没有带标记的投资测试数据");
    if (!confirm(`仅清理 ${count} 条带标记的投资测试数据吗？其他收藏、生活记账和储蓄继续保留。`)) return;
    if (!backupAllData("清理投资测试数据前备份")) return showToast("备份空间不足，已取消清理");
    const previous = state.records;
    state.records = state.records.filter((record) => !F.isFixture(record));
    if (!saveRecords("清理投资测试数据")) { state.records = previous; return; }
    localStorage.removeItem(RUN_KEY);
    refresh();
    showToast(`已清理 ${count} 条测试数据`);
  }
  function writeTestDialog() {
    const current = showDialog("写入投资测试数据", `<p>测试记录带有“测试”编号。重复写入会替换上次样本，首次写入前保留独立完整备份。</p><label>场景套餐<select name="suite">${F.suites.map((suite) => `<option value="${suite.id}">${suite.name}</option>`).join("")}</select></label><label>测试基准日期<input name="baseDate" type="date" required max="${I.today()}" value="${I.today()}" /></label><label>写入方式<select name="mode"><option value="merge">合并写入，保留已有收藏</option><option value="isolated">隔离测试，暂存原收藏后使用纯测试样本</option></select></label><div class="inv-fixture-preview"></div><p class="inv-footnote">空状态请选择隔离测试。生活记账与储蓄不会被测试样本改写。</p>`, (data) => {
      const fixture = F.create(data.get("baseDate"), data.get("suite"));
      const isolated = data.get("mode") === "isolated";
      if (fixture.suite === "empty" && !isolated) throw new Error("空状态场景请选择隔离测试，以便看到纯空页面");
      let saved;
      try { saved = checkpoint(); } catch { throw new Error("独立备份保存失败，已取消测试数据写入"); }
      const run = safeParse(localStorage.getItem(RUN_KEY), null);
      const source = run?.isolated ? saved.archive.records : state.records;
      const next = F.apply(source, fixture, isolated).map(I.normalizeRecord);
      const previous = state.records;
      const previousCategories = state.collectionCategories;
      state.records = next;
      state.collectionCategories = MiniProgramData.normalizeCategoryConfig(state.collectionCategories, next, DEFAULT_COLLECTION_CATEGORIES);
      try {
        persistFixtureRecords(next, state.collectionCategories, "写入投资测试数据");
        localStorage.setItem(RUN_KEY, JSON.stringify({ namespace: F.namespace, suite: fixture.suite, baseDate: fixture.baseDate, count: fixture.records.length, isolated, createdAt: new Date().toISOString() }));
      } catch {
        state.records = previous;
        state.collectionCategories = previousCategories;
        try { persistFixtureRecords(previous, previousCategories, "测试写入失败还原"); } catch {}
        throw new Error("写入失败，已还原当前数据，独立备份仍保留");
      }
      backupAllData("写入投资测试数据");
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
    return `<div class="inv-test-tools"><p>当前 ${count} 条投资测试记录${hasCheckpoint ? " · 已保留写入前独立备份" : ""}</p><button class="inv-outline-button" type="button" id="clearTestData">清理带标记的测试数据</button><button class="inv-outline-button" type="button" id="restoreInvestmentTestData" ${hasCheckpoint ? "" : "disabled"}>恢复写入测试前数据</button><button class="inv-outline-button" type="button" data-go="test-data-guide">查看测试数据方案</button><button class="inv-outline-button" type="button" id="exportInvestmentFixtures">导出完整测试样本 JSON</button></div>`;
  }
  function guideView() {
    const fixture = F.create(I.today());
    const normal = fixture.records.map(I.normalizeRecord);
    const preorders = I.activePreorders(normal);
    return `<section class="page inv-page inv-secondary"><div class="inv-intro"><p class="eyebrow">TEST DATA PLAN</p><h2>投资看板测试数据方案</h2><p>基准日 ${I.today()} · ${fixture.records.length} 条完整样本</p></div><section class="inv-panel"><h3>使用顺序</h3><ol class="inv-guide-steps"><li>在资料保险箱点击“写入测试数据”。</li><li>选择完整场景与基准日期。精确核对数量时，选择隔离测试。</li><li>依次验证总览提示、看板三块、两个更多列表及共享日历。</li><li>完成部分补款、尾款、到货、待卖和售出操作，再检查日期与金额联动。</li><li>切换空状态、三条、四条、跨年和压力场景。</li><li>结束后清理测试样本，或恢复写入前的原始数据。</li></ol><p>仅写入收藏样本；生活记账和储蓄原数据继续保留。隔离测试可隐藏原收藏，独立备份不会随普通历史版本轮换。</p></section><section class="inv-panel"><h3>初始核对值</h3><p>${preorders.filter((record) => I.stage(record) === "payment").length} 待补款 · ${preorders.filter((record) => I.stage(record) === "arrival").length} 待到货 · ${I.activeSales(normal).length} 活跃待卖</p><p>P02 待补 ¥1,330；P10 补 ¥0.01 后付清；P12 今日两笔补款合计 ¥50，仍待补 ¥40。C01 今日购买实付 ¥320。</p><p>所有便签预览最多3条；完整列表按20条加载。实际付款不能填未来日期，预计日期允许未来或待定。</p></section><section class="inv-panel"><h3>场景套餐</h3>${F.suites.map((suite) => `<div class="inv-guide-case"><b>${suite.name}</b><p>${suite.description}</p></div>`).join("")}</section><section class="inv-panel"><h3>逐条样本与预期</h3>${fixture.manifest.map((item) => `<div class="inv-guide-case"><b>${escapeHtml(item.code)} · ${escapeHtml(item.name.replace(/^【测试 .*?】/, ""))}</b><p>${escapeHtml(item.expected)}</p></div>`).join("")}</section><section class="inv-panel"><h3>手工错误输入与保存失败</h3><p>补款分别输入0、负数、三位小数、非数字、未来日期、早于购买日期；售出遗漏成交价、填未来日期、链接使用非HTTP协议。应给出提示并保留原数据。超过待补金额时必须填写说明，实付全额、超额金额和说明会随付款记录保存，供后续操作日志展示。</p><p>在浏览器测试环境模拟存储空间不足，确认写入失败不会提示成功，也不会丢失原记录。重复提交、重复写入、重复导入都应保持编号唯一。</p></section></section>`;
  }
  function openCalendar(origin) {
    let date = view().boardDate;
    let scheduleType = "payment";
    if (origin === "dashboard") {
      const records = I.activePreorders(state.records);
      const first = records[0];
      date = first && I.schedule(first).date || I.today();
      scheduleType = first ? I.stage(first) : "payment";
    }
    enterRecords({ monthlyMonth: origin === "board" ? view().boardMonth : date.slice(0, 7), monthlyMode: "calendar", monthlyDate: date, monthlyScope: "month", monthlyRangeDate: "", monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "all", monthlyLimit: 20, monthlyDayLimit: 20, monthlyScroll: { list: 0, calendar: 0 }, scheduleType, scheduleLimit: 20 }, origin === "dashboard" ? scheduleType : "");
  }
  function bind() {
    content.querySelector("[data-monthly-month]")?.addEventListener("change", (event) => setRecordsMonth(event.target.value));
    content.querySelectorAll("[data-monthly-step]").forEach((button) => button.addEventListener("click", () => setRecordsMonth(I.shiftMonth(view().monthlyMonth, Number(button.dataset.monthlyStep)))));
    content.querySelectorAll("[data-monthly-chart-month]").forEach((button) => button.addEventListener("click", () => setRecordsMonth(`${view().monthlyMonth.slice(0, 4)}-${String(button.dataset.monthlyChartMonth).padStart(2, "0")}`, { focusSelector: `[data-monthly-chart-month="${button.dataset.monthlyChartMonth}"]` })));
    content.querySelectorAll("[data-monthly-type]").forEach((button) => button.addEventListener("click", () => { Object.assign(view(), { monthlyType: button.dataset.monthlyType, monthlyLimit: 20, monthlyDayLimit: 20 }); refreshRecords(); }));
    content.querySelector("[data-monthly-search]")?.addEventListener("submit", (event) => { event.preventDefault(); const data = new FormData(event.currentTarget); Object.assign(view(), { monthlySearch: String(data.get("search") || "").trim(), monthlyCategory: String(data.get("category") || "全部分类"), monthlyLimit: 20, monthlyDayLimit: 20, scheduleLimit: 20 }); refreshRecords(); });
    content.querySelector("[data-records-category]")?.addEventListener("change", (event) => { Object.assign(view(), { monthlySearch: String(new FormData(event.target.form).get("search") || "").trim(), monthlyCategory: event.target.value, monthlyLimit: 20, monthlyDayLimit: 20, scheduleLimit: 20 }); refreshRecords(); });
    content.querySelector("[data-monthly-reset]")?.addEventListener("click", () => { Object.assign(view(), { monthlySearch: "", monthlyCategory: "全部分类", monthlyType: "all", monthlyScope: "month", monthlyRangeDate: "", monthlyLimit: 20, monthlyDayLimit: 20, scheduleLimit: 20 }); refreshRecords(); });
    content.querySelector("[data-monthly-load]")?.addEventListener("click", () => { view().monthlyLimit += 20; refreshRecords(true); });
    content.querySelector("[data-records-day-load]")?.addEventListener("click", () => { view().monthlyDayLimit += 20; refreshRecords(true); });
    content.querySelector("[data-monthly-calendar]")?.addEventListener("click", openMonthlyPaymentSchedule);
    content.querySelectorAll("[data-records-view]").forEach((button) => button.addEventListener("click", () => switchRecordsMode(button.dataset.recordsView)));
    content.querySelector("[data-records-day-details]")?.addEventListener("click", () => switchRecordsMode("list", { day: true }));
    content.querySelector("[data-records-whole-month]")?.addEventListener("click", () => { Object.assign(view(), { monthlyScope: "month", monthlyRangeDate: "", monthlyLimit: 20 }); refreshRecords(true); });
    content.querySelector("[data-records-chart-toggle]")?.addEventListener("click", () => { view().monthlyChartCollapsed = !view().monthlyChartCollapsed; refreshRecords(true); });
    content.querySelector("[data-records-return]")?.addEventListener("click", () => { if (history.state?.wanwuParent?.startsWith("#/investment-records?") && new URLSearchParams(history.state.wanwuParent.split("?")[1]).get("view") === "list") goBack(); else switchRecordsMode("list"); });
    content.querySelectorAll("[data-inv-detail]").forEach((card) => {
      const open = (event) => { if (event.target.closest("[data-inv-action]")) return; navigate("record-detail", { id: card.dataset.invDetail, kind: card.dataset.detailKind || "preorder" }); };
      card.addEventListener("click", open);
      if (card.tagName !== "BUTTON") card.addEventListener("keydown", (event) => { if (event.target !== card) return; if (["Enter", " "].includes(event.key)) { event.preventDefault(); open(event); } });
    });
    content.querySelectorAll("[data-inv-action]").forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); openAction(button.dataset.id, button.dataset.invAction); }));
    content.querySelectorAll("[data-inv-edit]").forEach((button) => button.addEventListener("click", () => navigate("add", { editingId: button.dataset.invEdit })));
    content.querySelectorAll("[data-inv-more]").forEach((button) => button.addEventListener("click", () => {
      const action = button.dataset.invMore;
      if (action.startsWith("calendar-")) openCalendar(action === "calendar-dashboard" ? "dashboard" : "board");
      else { view().noteLimit = 20; view().noteSearch = ""; view().noteCategory = "全部分类"; view().preorderFilter = "active"; view().saleFilter = "active"; navigate(action === "sale" ? "sale-notes" : "preorder-notes"); }
    }));
    function setMonth(key, month, date = `${month}-01`) { if (!I.dateValue(`${month}-01`)) return; if (key === "calendar") return setRecordsMonth(month, { date, keepScroll: true }); view().boardMonth = month; view().boardDate = date; refresh(); }
    content.querySelectorAll("[data-inv-month-step]").forEach((button) => button.addEventListener("click", () => setMonth(button.dataset.scope, I.shiftMonth(view()[`${button.dataset.scope}Month`], Number(button.dataset.invMonthStep)))));
    content.querySelectorAll("[data-inv-month]").forEach((input) => input.addEventListener("change", () => setMonth(input.dataset.invMonth, input.value)));
    content.querySelectorAll("[data-inv-date]").forEach((button) => button.addEventListener("click", () => setMonth(button.dataset.scope, button.dataset.invDate.slice(0, 7), button.dataset.invDate)));
    content.querySelector("[data-inv-today]")?.addEventListener("click", () => setMonth("calendar", I.today().slice(0, 7), I.today()));
    content.querySelector("[data-inv-year]")?.addEventListener("change", (event) => setRecordsMonth(`${event.target.value}-${view().monthlyMonth.slice(5, 7)}`, { keepScroll: true }));
    content.querySelectorAll("[data-inv-schedule]").forEach((button) => button.addEventListener("click", () => { view().scheduleType = button.dataset.invSchedule; view().scheduleLimit = 20; refreshRecords(true); focusSchedule(); }));
    content.querySelectorAll("[data-inv-filter]").forEach((form) => form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      Object.assign(view(), { noteSearch: String(data.get("search") || ""), noteCategory: data.get("category"), [form.dataset.invFilter === "sale" ? "saleFilter" : "preorderFilter"]: data.get("status"), noteLimit: 20 });
      refresh(false);
    }));
    content.querySelectorAll("[data-inv-reset]").forEach((button) => button.addEventListener("click", () => { Object.assign(view(), { noteSearch: "", noteCategory: "全部分类", preorderFilter: "active", saleFilter: "active", noteLimit: 20 }); refresh(false); }));
    content.querySelectorAll("[data-inv-load]").forEach((button) => button.addEventListener("click", () => { view()[button.dataset.invLoad === "notes" ? "noteLimit" : "scheduleLimit"] += 20; if (button.dataset.invLoad === "notes") refresh(); else refreshRecords(true); }));
    content.querySelector("[data-inv-add-sale]")?.addEventListener("click", () => {
      const records = state.records.filter((record) => record.status === "已入库" && !["planned", "listed"].includes(record.sale?.status));
      if (!records.length) return showToast("暂无可加入待卖的已入库藏品");
      showDialog("选择待卖藏品", `<label>已入库藏品<select name="id">${records.map((record) => `<option value="${escapeHtml(record.id)}">${escapeHtml(record.name)}</option>`).join("")}</select></label>`, (data) => { closeDialog(); openAction(data.get("id"), "sale"); return false; });
    });
    content.querySelector("#writeInvestmentTestData")?.addEventListener("click", writeTestDialog);
    content.querySelector("#clearTestData")?.addEventListener("click", clearFixtures);
    content.querySelector("#restoreInvestmentTestData")?.addEventListener("click", restoreOriginal);
    content.querySelector("#exportInvestmentFixtures")?.addEventListener("click", () => { const fixture = F.create(I.today()); downloadArchive({ app: "玩物不丧志", version: 4, records: fixture.records, testManifest: fixture.manifest }, `wanwu-investment-fixtures-${fixture.baseDate}.json`); showToast(`已导出 ${fixture.records.length} 条完整测试样本`); });
    content.querySelectorAll("[data-inv-cover]").forEach((image) => image.addEventListener("error", () => { const parent = image.parentElement; image.remove(); parent.insertAdjacentHTML("beforeend", '<span class="inv-image-fallback">暂无封面</span>'); }, { once: true }));
    persistView();
  }
  scope.MiniInvestmentUI = { initialState, persistView, recentPrompt, boardView, recordsView, openMonthlyDetails, trendChartMarkup, trendEventRow, notesView, detailView, bind, testToolsMarkup, guideView, closeDialog };
})(window);
