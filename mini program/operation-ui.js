(function exposeOperationUI(scope) {
  'use strict';
  const ui = { query: '', module: '', type: '', from: '', to: '', limit: 30, childLimit: 30 };
  try { Object.assign(ui, JSON.parse(sessionStorage.getItem('wanwu-operation-view-v1') || '{}')); } catch {}
  let generation = 0;
  const persist = () => { try { sessionStorage.setItem('wanwu-operation-view-v1', JSON.stringify(ui)); } catch {} };
  const esc = value => escapeHtml(value ?? '');
  const date = MiniOperation.formatOperationDate;
  const money = value => value == null ? '' : `${value > 0 ? '+' : value < 0 ? '−' : ''}¥${(Math.abs(value) / 100).toFixed(2)}`;
  const moneyFields = new Set(['总价', '实际已付', '剩余待补', '挂价', '成交价', '支出金额', '工资收入', '实际储蓄', '预计储蓄', '当前存款', '付款金额',
    '本机到账金额', '备份到账金额', '最终入账金额', '本机退款金额', '备份退款金额', '最终退款金额',
    '购入费用', '另收邮费', '预计自付运费', '平台手续费', '快递总价', '卖家实付运费', '买家承担运费', '微信实收', '实际净到账', '买手支出', '净到账', '盈亏']);
  const fieldValue = (value, field) => typeof value === 'number' && moneyFields.has(field) ? `¥${value.toFixed(2)}` : jsonValue(value);
  const jsonValue = value => value == null || value === '' ? '未填写' : typeof value === 'boolean' ? value ? '是' : '否' : Array.isArray(value) ? value.map(item => typeof item === 'object' ? Object.entries(item).map(([key, child]) => `${key}：${jsonValue(child)}`).join(' · ') : jsonValue(item)).join('\n') : typeof value === 'object' ? Object.entries(value).map(([key, child]) => `${key}：${jsonValue(child)}`).join('\n') : String(value);
  const source = value => ({ manual: '手动操作', legacy: '历史迁入', import: '合并导入', restore: '恢复上版', clear: '清空数据', fixture: '开发测试' })[value] || '手动操作';
  const icon = type => ({ create: 'plus', edit: 'pencil', delete: 'trash-2', payment: 'wallet', arrival: 'package-check', sale: 'badge-check', saving: 'piggy-bank', category: 'tags', import: 'upload', restore: 'history', clear: 'trash-2' })[type] || 'clipboard-list';
  function row(event) {
    const snapshot = event.after || event.before || {};
    const summary = event.childCount ? event.changes.map(change => `${change.field} ${change.after}`).join(' · ') : ['create', 'delete'].includes(event.type) ? [snapshot.分类, snapshot.数量 && `${snapshot.数量} 件`, snapshot.支出日期 || snapshot.购买日期].filter(Boolean).join(' · ') : event.changes.filter(change => change.field !== '付款记录' && !['封面', '图片'].includes(change.field)).slice(0, 2).map(change => `${change.field}：${fieldValue(change.before, change.field)} → ${fieldValue(change.after, change.field)}`).join('；');
    return `<button class="op-row" type="button" data-op-open="${esc(event.id)}"><span class="op-row-icon ${event.type === 'delete' || event.type === 'clear' ? 'op-danger' : ''}"><i data-lucide="${icon(event.type)}"></i></span><span class="op-row-main"><span class="op-row-title"><b>${esc(event.title)}</b>${event.amountCents != null ? `<strong class="${event.amountCents > 0 ? 'op-positive' : 'op-negative'}">${money(event.amountCents)}</strong>` : ''}</span><span class="op-row-name">${esc(event.entityName)}</span><span class="op-row-summary" title="${esc(summary)}">${esc(summary)}</span><span class="op-row-meta">${esc(MiniOperation.modules[event.module])} · ${esc(MiniOperation.formatOperationClock(event.occurredAt))}${event.historical ? ' · 历史迁入' : event.parentId ? ' · 批量明细' : ''}</span></span><i class="op-chevron" data-lucide="chevron-right"></i></button>`;
  }
  function listView() {
    const filtered = ui.module || ui.type || ui.from || ui.to;
    return `<section class="page op-page"><div class="op-intro"><p class="eyebrow">CHANGE HISTORY</p><h2>全部操作记录</h2><p>收藏、补款、记账与储蓄，查看已保存的变更。</p></div><form id="operationSearchForm" class="op-search"><label><i data-lucide="search"></i><input id="operationSearch" aria-label="搜索操作日志" maxlength="200" placeholder="搜索名称、操作或备注" value="${esc(ui.query)}"></label><button type="submit">搜索</button></form><div class="op-toolbar"><span>${filtered ? '已应用筛选' : '全部变更'}${ui.query ? ` · “${esc(ui.query)}”` : ''}</span><button type="button" data-op-filter><i data-lucide="sliders-horizontal"></i>筛选${filtered ? '<b class="op-filter-dot"></b>' : ''}</button><button type="button" data-op-export>导出日志</button></div>${filtered ? `<div class="op-active-filters"><span>${esc([MiniOperation.modules[ui.module], MiniOperation.types[ui.type], ui.from && `${ui.from} 起`, ui.to && `至 ${ui.to}`].filter(Boolean).join(' · '))}</span><button type="button" data-op-reset>重置</button></div>` : ''}<div id="operationList" aria-live="polite"><div class="op-empty">正在读取日志…</div></div></section>`;
  }
  const detailView = () => '<section class="page op-page"><div id="operationDetail" aria-live="polite"><div class="op-empty">正在读取变更详情…</div></div></section>';
  async function loadList() {
    const token = ++generation; const scroll = history.state?.scrollTop || 0;
    try {
      const result = await operationStore.list(ui); if (token !== generation || state.route !== 'operation-logs') return;
      let previousDay = '';
      const rows = result.rows.map(event => {
        const loggedDay = MiniOperation.operationDay(event);
        const day = loggedDay ? loggedDay.split('-').map(Number).join('/') : '操作时间未知';
        const heading = day !== previousDay ? `<h3 class="op-day">${esc(day)}</h3>` : ''; previousDay = day;
        return heading + row(event);
      }).join('');
      const target = content.querySelector('#operationList'); if (!target) return;
      target.innerHTML = rows ? `${rows}<footer class="op-list-footer"><span>已显示 ${result.rows.length} 条</span>${result.more ? '<button type="button" data-op-more>加载更早记录</button>' : '<span>已显示全部匹配记录</span>'}</footer>` : `<div class="op-empty"><i data-lucide="clipboard-list"></i><h3>${ui.query || ui.module || ui.type || ui.from || ui.to ? '没有匹配的操作' : '还没有操作日志'}</h3><p>${ui.query || ui.module || ui.type || ui.from || ui.to ? '可以调整搜索或筛选条件。' : '保存资料变更后，会在这里留下记录。已有补款和储蓄历史会按可确认的内容迁入。'}</p></div>`;
      window.lucide?.createIcons?.();
      if (scroll) content.scrollTo({ top: scroll, behavior: 'instant' });
    } catch (error) { if (token === generation && content.querySelector('#operationList')) content.querySelector('#operationList').innerHTML = `<div class="op-empty">${esc(error.message)}<button type="button" data-op-retry>重新读取</button></div>`; }
  }
  function valueMarkup(value, assets, field) {
    if (value && typeof value === 'object' && value.assetId) {
      const asset = assets.get(value.assetId);
      return asset ? `<img class="op-image" src="${esc(normalizeAssetUrl(asset.src))}" alt="当时保存的图片" loading="lazy">` : '<span class="op-no-value">图片已变更，未保留可预览的图像</span>';
    }
    return `<span>${esc(fieldValue(value, field))}</span>`;
  }
  async function loadDetail() {
    const token = ++generation; const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
    try {
      const event = await operationStore.get(id); if (token !== generation || state.route !== 'operation-detail') return;
      const target = content.querySelector('#operationDetail'); if (!target) return;
      if (!event) { target.innerHTML = '<div class="op-empty"><h3>没有找到这条日志</h3><p>记录可能尚未导入当前设备。</p><button type="button" data-go="operation-logs">返回操作日志</button></div>'; bindCommonButtons(); return; }
      const assetIds = new Set(); for (const change of event.changes) for (const value of [change.before, change.after]) if (value?.assetId) assetIds.add(value.assetId);
      const assets = new Map(await Promise.all([...assetIds].map(async id => [id, await operationStore.asset(id)])));
      const children = event.childCount ? await operationStore.children(event.id, ui.childLimit) : { rows: [], more: false };
      if (token !== generation || state.route !== 'operation-detail') return;
      const exists = event.module === 'collection' ? state.records.some(record => String(record.id) === event.entityId) : event.module === 'life' ? state.lifeRecords.some(record => String(record.id) === event.entityId) : event.module === 'savings';
      target.innerHTML = `<div class="op-detail-head"><span class="op-detail-icon"><i data-lucide="${icon(event.type)}"></i></span><p>${esc(MiniOperation.modules[event.module])} · ${esc(MiniOperation.types[event.type])}</p><h2>${esc(event.title)}</h2>${event.amountCents != null ? `<strong class="op-detail-money ${event.amountCents > 0 ? 'op-positive' : 'op-negative'}">${money(event.amountCents)}</strong>` : ''}<h3>${esc(event.entityName)}</h3></div><section class="op-panel"><h3>操作信息</h3><dl class="op-info"><div><dt>操作时间</dt><dd>${esc(date(event.occurredAt))}</dd></div>${event.businessDate ? `<div><dt>业务日期</dt><dd>${esc(event.businessDate)}</dd></div>` : ''}<div><dt>操作人</dt><dd>${esc(event.actor)}</dd></div><div><dt>来源</dt><dd>${esc(source(event.source))}</dd></div>${event.note ? `<div><dt>说明</dt><dd>${esc(event.note)}</dd></div>` : ''}</dl>${event.historical ? '<p class="op-hint">这条记录由已有历史迁入；缺少的历史信息保持为空。</p>' : ''}</section><section class="op-panel"><h3>${event.childCount ? '变更汇总' : event.type === 'create' ? '新增时的资料' : event.type === 'delete' ? '删除前的资料' : '变更明细'}</h3>${event.changes.map(change => `<article class="op-change"><h4>${esc(change.field)}</h4><div class="op-change-values"><div><small>变更前</small>${valueMarkup(change.before, assets, change.field)}</div><i data-lucide="arrow-right"></i><div><small>变更后</small>${valueMarkup(change.after, assets, change.field)}</div></div></article>`).join('')}</section>${event.childCount ? `<section class="op-panel op-batch"><h3>逐项变更 · ${event.childCount} 项</h3>${children.rows.map(row).join('')}${children.more ? '<button type="button" class="op-load" data-op-children>加载更多明细</button>' : ''}</section>` : ''}<p class="op-hint">这里保留操作当时的内容，后续资料修改不会改写这条日志。</p>${['collection', 'life', 'savings'].includes(event.module) ? exists ? `<button class="op-related" type="button" data-op-related="${esc(event.id)}">查看当前${event.module === 'collection' ? '藏品' : event.module === 'life' ? '支出' : '储蓄'}<i data-lucide="arrow-up-right"></i></button>` : '<div class="op-deleted">关联资料已删除，历史变更仍保留。</div>' : ''}${event.parentId ? `<button class="op-related" type="button" data-op-open="${esc(event.parentId)}">查看所属批量操作</button>` : ''}`;
      window.lucide?.createIcons?.();
      if (event.module === 'buyer' && state.buyerOrders?.some(order => order.id === event.entityId)) {
        target.insertAdjacentHTML('beforeend', `<button class="op-related" type="button" data-op-related="${esc(event.id)}">查看买手订单</button>`);
      }
      if (history.state?.scrollTop) content.scrollTo({ top: history.state.scrollTop, behavior: 'instant' });
    } catch (error) { if (token === generation && content.querySelector('#operationDetail')) content.querySelector('#operationDetail').innerHTML = `<div class="op-empty">${esc(error.message)}<button type="button" data-op-retry>重新读取</button></div>`; }
  }
  function filters() {
    document.querySelector('#operationFilterDialog')?.remove(); const dialog = document.createElement('dialog'); dialog.id = 'operationFilterDialog'; dialog.className = 'op-filter-dialog';
    const options = (values, selected) => '<option value="">全部</option>' + Object.entries(values).map(([value, title]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${esc(title)}</option>`).join('');
    dialog.innerHTML = `<form id="operationFilterForm"><header><h2 tabindex="-1" autofocus>筛选操作日志</h2><button type="button" data-op-close-filter aria-label="关闭筛选">×</button></header><label>所属模块<select name="module">${options(MiniOperation.modules, ui.module)}</select></label><label>操作类型<select name="type">${options(MiniOperation.types, ui.type)}</select></label><div class="op-filter-dates"><label>开始日期<input name="from" type="date" value="${esc(ui.from)}"></label><label>结束日期<input name="to" type="date" value="${esc(ui.to)}"></label></div><p class="op-hint">按北京时间筛选操作日期。历史操作时间未知时，使用可确认的业务日期。</p><p class="op-filter-error" role="alert"></p><footer><button type="button" data-op-clear-filter>清除筛选</button><button type="submit">应用筛选</button></footer></form>`;
    shell.append(dialog); dialog.showModal();
    dialog.querySelector('[data-op-close-filter]').onclick = () => dialog.close();
    dialog.querySelector('[data-op-clear-filter]').onclick = () => { dialog.querySelector('form').reset(); for (const field of ['module', 'type', 'from', 'to']) dialog.querySelector(`[name=${field}]`).value = ''; };
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
      if (data.from && data.to && data.from > data.to) { dialog.querySelector('.op-filter-error').textContent = '开始日期不能晚于结束日期'; return; }
      Object.assign(ui, data, { limit: 30 }); persist(); dialog.close(); history.replaceState({ ...history.state, scrollTop: 0 }, '', location.href); render();
    };
    dialog.addEventListener('click', event => { if (event.target === dialog) { const box = dialog.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close(); } });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
  }
  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-op-open],[data-op-filter],[data-op-reset],[data-op-more],[data-op-children],[data-op-export],[data-op-related],[data-op-retry]'); if (!button || button.disabled) return;
    try {
      if (button.dataset.opOpen) { ui.childLimit = 30; return navigate('operation-detail', { id: button.dataset.opOpen }); }
      if (button.hasAttribute('data-op-filter')) return filters();
      if (button.hasAttribute('data-op-reset')) { Object.assign(ui, { query: '', module: '', type: '', from: '', to: '', limit: 30 }); persist(); history.replaceState({ ...history.state, scrollTop: 0 }, '', location.href); return render(); }
      if (button.hasAttribute('data-op-more')) { ui.limit += 30; persist(); rememberRouteState(); return loadList(); }
      if (button.hasAttribute('data-op-children')) { ui.childLimit += 30; rememberRouteState(); return loadDetail(); }
      if (button.hasAttribute('data-op-retry')) return state.route === 'operation-detail' ? loadDetail() : loadList();
      if (button.hasAttribute('data-op-export')) { button.disabled = true; const archive = await operationStore.all(); downloadArchive({ app: '玩物不丧志', version: 5, exportedAt: new Date().toISOString(), ...archive }, `wanwu-operation-logs-${todayValue()}.json`); showToast('已导出全部操作日志'); }
      if (button.dataset.opRelated) {
        const entry = await operationStore.get(button.dataset.opRelated);
        if (entry.module === 'collection') return navigate('record-detail', { id: entry.entityId, kind: 'collection' });
        if (entry.module === 'life') return navigate('life-add', { editingId: entry.entityId });
        if (entry.module === 'buyer') return navigate('buyer-order-detail', { id: entry.entityId });
        if (entry.module === 'savings') { if (/^\d{4}-\d{2}$/.test(entry.entityId)) state.savingsMonth = entry.entityId; return navigate('savings'); }
      }
    } catch (error) { showToast(error.message || '日志操作失败，请重试'); }
    finally { if (button.isConnected) button.disabled = false; }
  });
  function bind() {
    document.querySelector('#operationFilterDialog')?.remove();
    if (state.route === 'operation-logs') {
      content.querySelector('#operationSearchForm').onsubmit = event => { event.preventDefault(); ui.query = content.querySelector('#operationSearch').value.trim(); ui.limit = 30; persist(); history.replaceState({ ...history.state, scrollTop: 0 }, '', location.href); render(); };
      loadList();
    } else if (state.route === 'operation-detail') loadDetail();
    else generation++;
  }
  scope.MiniOperationUI = { listView, detailView, bind };
})(window);
