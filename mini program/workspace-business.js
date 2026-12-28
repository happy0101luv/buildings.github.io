(function (scope) {
  "use strict";

  const categories = ["高达模型", "机娘", "兵人/人偶", "变形金刚", "其他"];
  const channel = new BroadcastChannel("wanwu-workspace-business");
  const subscribe = listener => channel.addEventListener("message", ({ data }) => listener(data));
  const announce = source => channel.postMessage(source);

  function read(payload, fallback) {
    try { return JSON.parse(payload) ?? fallback; }
    catch { return fallback; }
  }

  function loadLegacy() {
    const legacyKey = "hangar07-collection-v1";
    const rawRecords = read(localStorage.getItem(`${legacyKey}:本地镜像`) ?? localStorage.getItem(legacyKey), []);
    const records = Array.isArray(rawRecords) ? rawRecords : [];
    const normalizedRecords = records.map(scope.MiniInvestment.normalizeRecord);
    const lifeRecords = read(localStorage.getItem("wanwu-life-expenses-v1"), []);
    const savings = read(localStorage.getItem("wanwu-savings-v1"), {});
    const savedCategories = read(localStorage.getItem("wanwu-collection-categories-v1"), []);
    return {
      snapshot: {
        records: normalizedRecords,
        lifeRecords: Array.isArray(lifeRecords) ? lifeRecords : [],
        collectionCategories: scope.MiniProgramData.normalizeCategoryConfig(savedCategories, normalizedRecords, categories),
        savings: scope.MiniProgramData.normalizeSavingsData(savings),
      },
      original: { records, savings },
    };
  }

  scope.MiniWorkspaceBusiness = { loadLegacy, categories, announce, subscribe };
})(globalThis);
