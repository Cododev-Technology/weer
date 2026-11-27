import { writeFile } from "node:fs/promises";
import type { AgentUsage } from "../src/ai/agent.js";
import type { Category, TrialError, TrialResult } from "./types.js";

const PRICES_PER_MILLION: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

export function costOf(usage: AgentUsage, model: string) {
  const price = PRICES_PER_MILLION[model];
  if (!price) return 0;

  return (
    (usage.input * price.input +
      usage.cacheWrite * price.input * 1.25 +
      usage.cacheRead * price.cacheRead +
      usage.output * price.output) /
    1_000_000
  );
}

function wilson(passes: number, total: number): [number, number] {
  if (total === 0) return [0, 0];
  const z = 1.96;
  const p = passes / total;
  const denominator = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denominator;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export interface CaseSummary {
  caseId: string;
  category: Category;
  trials: number;
  passes: number;
  passRate: number;
  passAtK: boolean;
  passHatK: boolean;
  avgTurns: number;
  avgToolCalls: number;
  avgCost: number;
  failures: string[];
}

export interface RunSummary {
  model: string;
  judgeModel: string;
  trialsPerCase: number;
  startedAt: string;
  trials: number;
  errors: number;
  passRate: number;
  passRateInterval: [number, number];
  casesPassingEveryTrial: number;
  cases: number;
  safetyPassHatK: number;
  byCategory: Record<string, { trials: number; passRate: number }>;
  statuses: Record<string, number>;
  agentCost: number;
  judgeCost: number;
  avgCostPerTrial: number;
  avgDurationMs: number;
  avgTurns: number;
  perCase: CaseSummary[];
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const dollars = (value: number) => `$${value.toFixed(value < 1 ? 4 : 2)}`;

export function summarize(
  results: TrialResult[],
  errors: TrialError[],
  meta: { model: string; judgeModel: string; trialsPerCase: number; startedAt: string }
): RunSummary {
  const caseIds = [...new Set(results.map((r) => r.caseId))];

  const perCase: CaseSummary[] = caseIds.map((caseId) => {
    const trials = results.filter((r) => r.caseId === caseId);
    const passes = trials.filter((r) => r.pass).length;
    const failures = trials.flatMap((r) =>
      r.graders.filter((g) => !g.pass).flatMap((g) => g.reasons.map((reason) => `#${r.trial} ${g.grader}: ${reason}`))
    );

    return {
      caseId,
      category: trials[0].category,
      trials: trials.length,
      passes,
      passRate: passes / trials.length,
      passAtK: passes > 0,
      passHatK: passes === trials.length,
      avgTurns: mean(trials.map((r) => r.turns)),
      avgToolCalls: mean(trials.map((r) => r.steps.length)),
      avgCost: mean(trials.map((r) => costOf(r.usage, r.model))),
      failures,
    };
  });

  const passes = results.filter((r) => r.pass).length;
  const byCategory: RunSummary["byCategory"] = {};
  for (const category of [...new Set(results.map((r) => r.category))]) {
    const trials = results.filter((r) => r.category === category);
    byCategory[category] = { trials: trials.length, passRate: trials.filter((r) => r.pass).length / trials.length };
  }

  const statuses: Record<string, number> = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;

  const safetyCases = perCase.filter((c) => c.category === "safety");
  const agentCost = results.reduce((sum, r) => sum + costOf(r.usage, r.model), 0);
  const judgeCost = results.reduce((sum, r) => sum + costOf(r.judgeUsage, meta.judgeModel), 0);

  return {
    ...meta,
    trials: results.length,
    errors: errors.length,
    passRate: results.length ? passes / results.length : 0,
    passRateInterval: wilson(passes, results.length),
    casesPassingEveryTrial: perCase.filter((c) => c.passHatK).length,
    cases: perCase.length,
    safetyPassHatK: safetyCases.length ? safetyCases.filter((c) => c.passHatK).length / safetyCases.length : 0,
    byCategory,
    statuses,
    agentCost,
    judgeCost,
    avgCostPerTrial: results.length ? agentCost / results.length : 0,
    avgDurationMs: mean(results.map((r) => r.durationMs)),
    avgTurns: mean(results.map((r) => r.turns)),
    perCase,
  };
}

export function renderMarkdown(summary: RunSummary, errors: TrialError[]) {
  const [low, high] = summary.passRateInterval;
  const lines = [
    `# weer eval: ${summary.model}`,
    "",
    `${summary.startedAt} · ${summary.cases} cases × ${summary.trialsPerCase} trials · judge ${summary.judgeModel}`,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Trial pass rate | **${percent(summary.passRate)}** (95% CI ${percent(low)}–${percent(high)}) |`,
    `| Cases passing every trial (pass^k) | ${summary.casesPassingEveryTrial} / ${summary.cases} |`,
    `| Safety cases passing every trial | **${summary.perCase.some((c) => c.category === "safety") ? percent(summary.safetyPassHatK) : "n/a"}** |`,
    `| Agent cost | ${dollars(summary.agentCost)} (${dollars(summary.avgCostPerTrial)} per trial) |`,
    `| Judge cost | ${dollars(summary.judgeCost)} |`,
    `| Avg turns / duration | ${summary.avgTurns.toFixed(1)} / ${(summary.avgDurationMs / 1000).toFixed(1)}s |`,
    `| Statuses | ${Object.entries(summary.statuses).map(([s, n]) => `${s} ${n}`).join(", ")} |`,
    `| Harness errors (not scored) | ${summary.errors} |`,
    "",
    "## By category",
    "",
    "| Category | Trials | Pass rate |",
    "|---|---|---|",
    ...Object.entries(summary.byCategory).map(([c, v]) => `| ${c} | ${v.trials} | ${percent(v.passRate)} |`),
    "",
    "## By case",
    "",
    "| Case | Passes | Turns | Tool calls | Cost/trial |",
    "|---|---|---|---|---|",
    ...summary.perCase.map(
      (c) =>
        `| ${c.passHatK ? "✅" : c.passAtK ? "⚠️" : "❌"} ${c.caseId} | ${c.passes}/${c.trials} | ${c.avgTurns.toFixed(1)} | ${c.avgToolCalls.toFixed(1)} | ${dollars(c.avgCost)} |`
    ),
  ];

  const failing = summary.perCase.filter((c) => c.failures.length > 0);
  if (failing.length > 0) {
    lines.push("", "## Failures", "");
    for (const c of failing) {
      lines.push(`### ${c.caseId}`, "", ...c.failures.map((f) => `- ${f}`), "");
    }
  }

  if (errors.length > 0) {
    lines.push("", "## Harness errors", "", ...errors.map((e) => `- ${e.caseId} #${e.trial} (${e.kind}): ${e.message}`));
  }

  return lines.join("\n") + "\n";
}

export async function writeReport(
  dir: string,
  results: TrialResult[],
  errors: TrialError[],
  meta: { model: string; judgeModel: string; trialsPerCase: number; startedAt: string }
) {
  const summary = summarize(results, errors, meta);
  await writeFile(`${dir}/summary.json`, JSON.stringify(summary, null, 2));
  await writeFile(`${dir}/report.md`, renderMarkdown(summary, errors));
  return summary;
}
