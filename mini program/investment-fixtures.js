(function exposeInvestmentFixtures(scope) {
  "use strict";
  const I = scope.MiniInvestment;
  const namespace = "investment-boundaries-v1";
  const suites = [
    { id: "complete", name: "完整边界场景", description: "补款、到货、待卖、跨年、季度、金额、历史兼容和长文本" },
    { id: "three", name: "恰好三条", description: "预定与待卖各 3 条，检查预览上限" },
    { id: "four", name: "超过三条", description: "预定与待卖各 4 条，检查更多入口和完整列表" },
    { id: "dates", name: "日期与跨年", description: "月末、年末、次年、闰日、季度和日期待定" },
    { id: "money", name: "金额与分次补款", description: "零元、零定金、尾款一分、大金额和多笔付款" },
    { id: "overpayment", name: "超额补款与说明", description: "待补80补480、说明必填、已超额待到货和一分超额" },
    { id: "legacy", name: "历史数据兼容", description: "缺少付款流水、补款金额待确认、原购买日期丢失" },
    { id: "stress", name: "批量列表 240 条", description: "搜索、分页、滚动恢复和大量日历事件" },
    { id: "empty", name: "空状态", description: "隔离测试时验证空看板、空列表和空日历" },
  ];
  function create(baseDate = I.today(), suite = "complete") {
    if (!I.dateValue(baseDate)) throw new Error("测试基准日期无效");
    if (!suites.some((item) => item.id === suite)) throw new Error("测试场景不存在");
    const date = (offset) => I.shiftDate(baseDate, offset);
    const year = Number(baseDate.slice(0, 4));
    const month = baseDate.slice(0, 7);
    const quarter = `${year}-Q${Math.floor((Number(baseDate.slice(5, 7)) - 1) / 3) + 1}`;
    const cases = [];
    function add(code, title, group, overrides = {}, expected = "") {
      const id = `wanwu-fixture-${code.toLowerCase()}`;
      const initialDate = date(-60);
      const raw = { id, name: `【测试 ${code}】${title}`, category: ["高达模型", "机娘", "兵人/人偶", "变形金刚", "其他"][cases.length % 5], series: "边界验收 / 本地测试", status: "已入库", quantity: 1, price: 300, paid: 300, date: initialDate, purchaseDate: initialDate, note: expected || title, imageUrl: `./assets/products/${["rg-00-seven-sword.webp", "motor-nuclear-lubu.png", "hottoys-mk43.jpg"][cases.length % 3]}`, updatedAt: `${baseDate}T04:00:00.000Z`, ...overrides };
      if (!raw.legacyFixture) {
        raw.paymentLedgerVersion = 1;
        raw.legacyPaid = 0;
        raw.payments = overrides.payments || (Number(raw.paid) > 0 ? [{ id: `${id}-initial`, type: raw.status === "预定中" ? "deposit" : "purchase", amount: raw.paid, date: raw.purchaseDate || initialDate }] : []);
      }
      delete raw.legacyFixture;
      raw.testData = { namespace, code, group, expected: expected || title, baseDate, suite };
      cases.push(raw);
      return raw;
    }
    const payment = (code, title, offset, extras = {}, expected = "") => add(code, title, "payment", { status: "预定中", price: 100, paid: 20, dueDate: offset == null ? "" : date(offset), preorderStage: "payment", ...extras }, expected);
    const arrival = (code, title, offset, extras = {}, expected = "") => add(code, title, "arrival", { status: "预定中", price: 600, paid: 600, arrivalDate: offset == null ? "" : date(offset), preorderStage: "arrival", ...extras }, expected);
    payment("P01", "已过预计日期三天", -3, {}, "待补80元；提示已过预计日期；优先展示");
    payment("P02", "今天需要补款", 0, { price: 1380, paid: 50 }, "待补1330元；日期标记今天");
    payment("P03", "明天补款且一条含两件", 1, { price: 1000, paid: 200, quantity: 2 }, "待补800元；占一条便签、显示2件");
    payment("P04", "三十天后补款", 30);
    payment("P05", "一年后补款", 365, {}, "跨年待办不受总览购买年份筛选影响");
    payment("P06", "预计季度补款", null, { dueQuarter: quarter, expectedMode: "quarter" }, "进入季度分组，不在月历中捏造具体日期");
    payment("P07", "补款日期完全待定", null, {}, "单列日期待定，不进入任意年度已排期统计");
    payment("P08", "总价待定已付定金", 7, { price: null, pricePending: true, paid: 50 }, "金额待定；补款前要求确认总价");
    payment("P09", "零定金预定", 2, { price: 88, paid: 0 }, "待补88元；购买事件金额0元");
    payment("P10", "仅剩一分钱尾款", 3, { price: 10, paid: 9.99 }, "补0.01元后精确付清，不能出现负余额");
    payment("P11", "大金额换行边界", 8, { price: 9999999.99, paid: 0 }, "金额完整显示且不撑破320像素布局");
    payment("P12", "分三次付款且同日两笔", 4, { price: 100, paid: 60, payments: [
      { id: "p12-deposit", type: "deposit", amount: 10, date: date(-60) },
      { id: "p12-balance-a", type: "balance", amount: 20, date: baseDate },
      { id: "p12-balance-b", type: "balance", amount: 30, date: baseDate },
    ] }, "今日实际补款50元，仍待补40元，两笔同日流水都保留");
    arrival("A01", "预计到货已过两天", -2);
    arrival("A02", "今天到货的零元赠品", 0, { price: 0, paid: 0 }, "零元且已付清，允许确认到货");
    arrival("A03", "明天预计到货", 1, { price: 99, paid: 99 });
    arrival("A04", "下一年第一季度到货", null, { arrivalQuarter: `${year + 1}-Q1`, expectedMode: "quarter" });
    arrival("A05", "到货日期待商家通知", null);
    add("C01", "今天现货全款购买", "purchase", { date: baseDate, purchaseDate: baseDate, price: 320, paid: 320 }, "当天购买实付320元");
    add("C02", "多件收藏总价口径", "purchase", { quantity: 3, price: 500, paid: 500 }, "整条总成本500元，不再乘3");
    add("C03", "上月最后一天购买", "dates", { date: I.shiftDate(`${month}-01`, -1), purchaseDate: I.shiftDate(`${month}-01`, -1) });
    add("C04", "闰年二月二十九日购买", "dates", { date: "2024-02-29", purchaseDate: "2024-02-29" });
    add("C05", "上一年十二月三十一日购买", "dates", { date: `${year - 1}-12-31`, purchaseDate: `${year - 1}-12-31` });
    add("C06", "无图片时的默认封面", "display", { imageUrl: "" });
    add("C07", "超长名称《限定典藏套装》第一批次第二配色含可替换装备与展示底座 > & < 😀 中文英文 MIX 0123456789", "display", { note: "安全文本 <img src=x onerror=alert(1)> & 引号 \" '；".repeat(12) }, "长文本正常换行；HTML作为普通文字显示");
    add("C08", "损坏图片地址", "display", { imageUrl: "./fixture-missing-cover.png" }, "图片失败显示占位图，可重试");
    const sale = (code, title, status, extras = {}, recordExtras = {}) => add(code, title, "sale", { price: 500, paid: 500, sale: { status, targetPrice: 650, plannedDate: date(-1), note: "测试售卖备注", ...extras }, ...recordExtras });
    sale("S01", "待上架且计划已过期", "planned", {}, {});
    sale("S02", "今天计划上架", "planned", { plannedDate: baseDate, targetPrice: null });
    sale("S03", "已上架七天且低于成本", "listed", { listedDate: date(-7), plannedDate: "", targetPrice: 480, url: "https://www.goofish.com/" });
    sale("S04", "零元挂价与赠送", "listed", { listedDate: date(-2), plannedDate: "", targetPrice: 0 });
    sale("S05", "暂停出售的藏品", "paused", {}, {});
    sale("S06", "已经盈利售出", "sold", { soldDate: date(-2) }, { status: "已卖出", soldPrice: 650, soldDate: date(-2) });
    sale("S07", "已经亏损售出", "sold", { soldDate: date(-1) }, { status: "已卖出", soldPrice: 300, soldDate: date(-1) });
    sale("S08", "已经零元赠出", "sold", { soldDate: baseDate }, { status: "已卖出", soldPrice: 0, soldDate: baseDate });
    sale("S09", "三件一组整条待卖", "planned", { plannedDate: date(3), targetPrice: 900 }, { quantity: 3 });
    sale("S10", "长备注与完整链接", "planned", { plannedDate: date(4), note: "盒损、补拍照片、需要说明配件情况。".repeat(30), url: "https://www.goofish.com/" });
    add("L01", "历史已付但没有逐笔流水", "legacy", { legacyFixture: true, price: 100, paid: 100 }, "累计实付保留；月度资金不把未知日期硬记到购买日");
    add("L02", "到货覆盖了旧购买日期", "legacy", { legacyFixture: true, price: 500, paid: 500, date: date(-1), purchaseDate: "", arrivalCompletedAt: `${date(-1)}T05:00:00Z` }, "购买日期待核对，不伪造购买日历事件");
    arrival("L03", "旧版有补款日但金额不明", null, { legacyFixture: true, paymentCompletedDate: date(-2) }, "日历保留历史补款日期，金额显示待补充");
    payment("L04", "旧版无效日期待核对", null, { legacyFixture: true, dueDate: `${year}-02-30` }, "无效日期进入日期待定，不滚动到三月");
    payment("B01", "本月最后一天补款", null, { dueDate: I.shiftDate(`${I.shiftMonth(month, 1)}-01`, -1) });
    payment("B02", "上一年年末待补款", null, { dueDate: `${year - 1}-12-31` });
    payment("B03", "下一年元旦待补款", null, { dueDate: `${year + 1}-01-01` });
    payment("B04", "闰日预计补款", null, { dueDate: "2028-02-29" });
    let records;
    if (suite === "overpayment") {
      const sample = (code, sourceCode, title, expected) => {
        const record = structuredClone(cases.find((item) => item.testData.code === sourceCode));
        record.id = `wanwu-fixture-${code.toLowerCase()}`;
        record.name = `【测试 ${code}】${title}`;
        record.payments = record.payments.map((entry) => ({ ...entry, id: `${record.id}-${entry.id}` }));
        record.testData = { ...record.testData, code, group: "overpayment", expected };
        return record;
      };
      const pending = sample("O01", "P01", "待补80，可记录实付480", "填写480并说明原因；应保存实付480、超额400，并转为待到货");
      const approved = sample("O02", "P01", "已超额补款400，等待到货", "详情查看付款480、原待补80、超额400和说明；备份导入与编辑继续保留");
      const overpaid = I.recordPayment(approved, { id: "fixture-o02-overpayment", amount: "480", date: baseDate, explanation: "补付运费和商品差价", operator: "边界测试数据" }, baseDate);
      const penny = sample("O03", "P10", "待补一分，可实付两分", "补0.02并填写说明后，超额精确为0.01，不能出现小数误差");
      records = [pending, overpaid, penny];
    }
    else if (suite === "empty") records = [];
    else if (suite === "three" || suite === "four") {
      const count = suite === "three" ? 3 : 4;
      records = [...cases.filter((record) => ["P01", "P02", "A01", "A03"].includes(record.testData.code)).slice(0, count), ...cases.filter((record) => ["S01", "S02", "S03", "S04"].includes(record.testData.code)).slice(0, count)];
    } else if (suite === "dates") records = cases.filter((record) => ["dates", "legacy"].includes(record.testData.group) || /^(B|P0[4567]|A0[45])/.test(record.testData.code));
    else if (suite === "money") records = cases.filter((record) => /^(P0[289]|P1|A02|C0[12]|S0[34678])/.test(record.testData.code));
    else if (suite === "legacy") records = cases.filter((record) => record.testData.code.startsWith("L"));
    else if (suite === "stress") records = Array.from({ length: 240 }, (_, index) => {
      const sample = structuredClone(cases[index % cases.length]);
      const id = `wanwu-fixture-stress-${String(index + 1).padStart(3, "0")}`;
      return { ...sample, id, name: `【压力 ${String(index + 1).padStart(3, "0")}】${sample.name}`, payments: sample.payments?.map((entry) => ({ ...entry, id: `${id}-${entry.id}` })), testData: { ...sample.testData, suite, code: `ST${index + 1}` } };
    });
    else records = cases;
    records = records.map((record) => ({ ...record, testData: { ...record.testData, suite } }));
    return { namespace, suite, baseDate, records, manifest: records.map((record) => ({ id: record.id, ...record.testData, name: record.name })) };
  }
  function isFixture(record) { return record?.testData?.namespace === namespace; }
  function apply(current, fixture, isolated = false) {
    const preserved = isolated ? [] : current.filter((record) => !isFixture(record));
    const ids = new Set(preserved.map((record) => String(record.id)));
    if (fixture.records.some((record) => ids.has(String(record.id)))) throw new Error("现有记录与测试编号冲突，已取消写入");
    return [...preserved, ...structuredClone(fixture.records)];
  }
  scope.MiniInvestmentFixtures = { namespace, suites, create, isFixture, apply };
})(typeof window === "undefined" ? globalThis : window);
