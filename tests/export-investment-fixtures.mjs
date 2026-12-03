import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
await import("../mini program/investment-data.js");
await import("../mini program/investment-fixtures.js");
const args = process.argv.slice(2);
const baseDate = args.includes("--date") ? args[args.indexOf("--date") + 1] : globalThis.MiniInvestment.today();
const suite = args.includes("--suite") ? args[args.indexOf("--suite") + 1] : "complete";
const fixture = globalThis.MiniInvestmentFixtures.create(baseDate, suite);
const records = fixture.records.map(globalThis.MiniInvestment.normalizeRecord);
const I = globalThis.MiniInvestment;
const year = Number(baseDate.slice(0, 4));
const expected = {
  baseDate, records: records.length,
  paymentPending: records.filter((record) => I.stage(record) === "payment").length,
  arrivalPending: records.filter((record) => I.stage(record) === "arrival").length,
  activeSales: I.activeSales(records).length,
  month: I.monthSummary(records, baseDate.slice(0, 7)),
  schedules: Object.fromEntries(["payment", "arrival"].map((type) => { const summary = I.scheduleSummary(records, type, year); return [type, { year, count: summary.count, amountCents: summary.amountCents, months: summary.months, dated: summary.dated, unknown: summary.unknown.length, unknownAmounts: summary.unknownAmounts }]; })),
};
const directory = new URL("./fixtures/", import.meta.url);
await mkdir(directory, { recursive: true });
const destination = new URL(suite === "complete" ? "investment-boundaries-v1.json" : `investment-${suite}-v1.json`, directory);
await writeFile(destination, JSON.stringify({ app: "玩物不丧志", version: 4, records: fixture.records, testManifest: fixture.manifest, expected }, null, 2) + "\n", "utf8");
console.log(`Exported ${records.length} records: ${fileURLToPath(destination)}`);
