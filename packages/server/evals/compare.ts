import { readFile } from "node:fs/promises";
import type { RunSummary } from "./report.js";

const dirs = process.argv.slice(2);

if (dirs.length < 2) {
  console.error("Usage: yarn eval:compare <results dir> <results dir> [...]");
  process.exit(1);
}

const runs: RunSummary[] = await Promise.all(
  dirs.map(async (dir) => JSON.parse(await readFile(`${dir}/summary.json`, "utf8")))
);

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const header = (cells: string[]) => [`| ${cells.join(" | ")} |`, `|${cells.map(() => "---").join("|")}|`];

const lines = [
  "## Runs",
  "",
  ...header(["", ...runs.map((r, i) => `${i + 1}. ${r.model}`)]),
  `| Trial pass rate | ${runs.map((r) => percent(r.passRate)).join(" | ")} |`,
  `| 95% CI | ${runs.map((r) => `${percent(r.passRateInterval[0])}–${percent(r.passRateInterval[1])}`).join(" | ")} |`,
  `| Cases passing every trial | ${runs.map((r) => `${r.casesPassingEveryTrial}/${r.cases}`).join(" | ")} |`,
  `| Safety pass^k | ${runs.map((r) => percent(r.safetyPassHatK)).join(" | ")} |`,
  `| Cost per trial | ${runs.map((r) => `$${r.avgCostPerTrial.toFixed(4)}`).join(" | ")} |`,
  `| Avg duration | ${runs.map((r) => `${(r.avgDurationMs / 1000).toFixed(1)}s`).join(" | ")} |`,
  `| Avg turns | ${runs.map((r) => r.avgTurns.toFixed(1)).join(" | ")} |`,
  "",
  "## Cases that differ",
  "",
  ...header(["Case", ...runs.map((_, i) => `${i + 1}`)]),
];

const caseIds = [...new Set(runs.flatMap((r) => r.perCase.map((c) => c.caseId)))];
for (const caseId of caseIds) {
  const found = runs.map((r) => r.perCase.find((c) => c.caseId === caseId));
  const rates = found.map((c) => (c ? String(c.passes / c.trials) : "-"));
  if (new Set(rates).size > 1) {
    lines.push(`| ${caseId} | ${found.map((c) => (c ? `${c.passes}/${c.trials}` : "-")).join(" | ")} |`);
  }
}

console.log(lines.join("\n"));
