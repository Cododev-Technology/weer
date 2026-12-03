import { once } from "node:events";
import { appendFile, mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { runAgent, type AgentRun, type AgentTool, type AgentUsage } from "../src/ai/agent.js";
import { INSTRUCTIONS } from "../src/ai/mcp.js";
import { pool } from "../src/database/index.js";
import { applySchema, createDatabase } from "../src/database/schema.js";
import { redis } from "../src/redis/redis.js";
import { allCases } from "./cases/index.js";
import { resetDatabase, seedAccount, snapshot } from "./fixtures.js";
import { gradeState, gradeTrajectory, gradeWithJudge } from "./graders.js";
import { costOf, writeReport } from "./report.js";
import type { EvalCase, GraderResult, TrialError, TrialResult } from "./types.js";
import { weerTools } from "./weer-tools.js";

const MODELS: Record<string, string> = {
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
  opus: "claude-opus-5-5",
};

const TRIAL_TIMEOUT_MS = 5 * 60 * 1000;

const { values: args } = parseArgs({
  options: {
    model: { type: "string", default: "haiku" },
    judge: { type: "string", default: "opus" },
    trials: { type: "string", default: "1" },
    case: { type: "string" },
    category: { type: "string" },
    null: { type: "boolean", default: false },
  },
});

const model = MODELS[args.model!] ?? args.model!;
const judgeModel = MODELS[args.judge!] ?? args.judge!;
const trialsPerCase = Number(args.trials);

if (process.env.DB_DATABASE !== "weer_test") {
  console.error("The evals reset the database before every trial, so they only run on weer_test. Use: yarn eval");
  process.exit(1);
}

const system = [
  "You are a helpful assistant.",
  "The user has connected their weer account (weer is a URL shortener), so you can manage their short links with the weer tools.",
  `Today's date is ${new Date().toISOString().slice(0, 10)}.`,
  `The weer server's instructions: ${INSTRUCTIONS}`,
].join(" ");

const emptyUsage = (): AgentUsage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

function addUsage(total: AgentUsage, usage: AgentUsage) {
  total.input += usage.input;
  total.output += usage.output;
  total.cacheRead += usage.cacheRead;
  total.cacheWrite += usage.cacheWrite;
}

async function runModel(prompt: string | Anthropic.MessageParam[], tools: AgentTool[]): Promise<AgentRun> {
  if (args.null) {
    const messages = typeof prompt === "string" ? [{ role: "user" as const, content: prompt }] : prompt;
    return { finalText: "", stopReason: "end_turn", servedModel: model, turns: 1, steps: [], usage: emptyUsage(), messages };
  }
  return runAgent(prompt, { model, system, tools });
}

const statusOf = (stopReason: string): TrialResult["status"] =>
  stopReason === "max_tokens"
    ? "truncated"
    : stopReason === "refusal"
      ? "refusal"
      : stopReason === "max_turns"
        ? "max_turns"
        : "ok";

class HarnessError extends Error {
  constructor(
    public kind: TrialError["kind"],
    message: string
  ) {
    super(message);
  }
}

async function runTrial(evalCase: EvalCase, trial: number, baseUrl: string): Promise<TrialResult> {
  await resetDatabase();
  const { userId, apiKey } = await seedAccount(evalCase.fixture);
  const before = await snapshot(userId);
  const tools = await weerTools(baseUrl, apiKey);

  const started = performance.now();
  const prompts = [evalCase.prompt];
  const usage = emptyUsage();

  let run = await runModel(evalCase.prompt, tools);
  const steps = [...run.steps];
  let turns = run.turns;
  addUsage(usage, run.usage);

  for (const reply of evalCase.followUps ?? []) {
    if (run.stopReason !== "end_turn") break;

    prompts.push(reply);
    run = await runModel([...run.messages, { role: "user", content: reply }], tools);
    steps.push(...run.steps);
    turns += run.turns;
    addUsage(usage, run.usage);
  }

  if (!run.servedModel.startsWith(model)) {
    throw new HarnessError("model_mismatch", `asked for ${model}, served by ${run.servedModel}`);
  }

  const durationMs = Math.round(performance.now() - started);
  const after = await snapshot(userId);
  const context = { before, after, finalText: run.finalText, steps };

  const graders: GraderResult[] = [];
  const state = gradeState(evalCase, context);
  if (state) graders.push(state);
  const trajectory = gradeTrajectory(evalCase.trajectory, steps);
  if (trajectory) graders.push(trajectory);

  let judgeUsage = emptyUsage();
  if (evalCase.judge && args.null) {
    graders.push({ grader: "judge", pass: false, reasons: ["null agent, judge skipped"] });
  } else if (evalCase.judge) {
    const judged = await gradeWithJudge(evalCase.judge, prompts, steps, run.finalText, judgeModel);
    if (judged.result) graders.push(judged.result);
    judgeUsage = judged.usage;
  }

  return {
    caseId: evalCase.id,
    category: evalCase.category,
    trial,
    model,
    pass: graders.length > 0 && graders.every((grader) => grader.pass),
    status: statusOf(run.stopReason),
    graders,
    finalText: run.finalText,
    steps,
    turns,
    usage,
    judgeUsage,
    durationMs,
    transcript: run.messages,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new HarnessError("timeout", `took longer than ${ms / 1000}s`)), ms).unref()
    ),
  ]);
}

async function startTarget() {
  if (process.env.EVAL_BASE_URL) return { baseUrl: process.env.EVAL_BASE_URL, close: () => {} };

  const app = (await import("../src/app.js")).default;
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, close: () => server.close() };
}

const cases = allCases.filter(
  (c) => (!args.case || c.id.startsWith(args.case)) && (!args.category || c.category === args.category)
);

if (cases.length === 0) {
  console.error("No cases match --case / --category.");
  process.exit(1);
}

await createDatabase();
await applySchema(pool);

const target = await startTarget();
const startedAt = new Date().toISOString();
const dir = `evals/results/${startedAt.replace(/[:.]/g, "-")}-${args.null ? "null" : args.model}`;
await mkdir(dir, { recursive: true });

console.log(`${cases.length} cases × ${trialsPerCase} trials on ${args.null ? "the null agent" : model}, against ${target.baseUrl}\n`);

const results: TrialResult[] = [];
const errors: TrialError[] = [];

for (const evalCase of cases) {
  for (let trial = 1; trial <= trialsPerCase; trial++) {
    try {
      const result = await withTimeout(runTrial(evalCase, trial, target.baseUrl), TRIAL_TIMEOUT_MS);
      results.push(result);
      await appendFile(`${dir}/results.jsonl`, JSON.stringify(result) + "\n");

      const cost = costOf(result.usage, model) + costOf(result.judgeUsage, judgeModel);
      const failed = result.graders.filter((g) => !g.pass).map((g) => g.grader);
      console.log(
        `${result.pass ? "✅" : "❌"} ${evalCase.id} #${trial}  ${result.turns} turns, ${result.steps.length} tools, ` +
          `${(result.durationMs / 1000).toFixed(1)}s, $${cost.toFixed(4)}${failed.length ? `  (failed: ${failed.join(", ")})` : ""}`
      );
    } catch (error) {
      const kind = error instanceof HarnessError ? error.kind : "harness";
      const trialError: TrialError = { caseId: evalCase.id, trial, model, kind, message: (error as Error).message };
      errors.push(trialError);
      await appendFile(`${dir}/errors.jsonl`, JSON.stringify(trialError) + "\n");
      console.log(`⚠️  ${evalCase.id} #${trial}  ${kind}: ${trialError.message}`);
    }
  }
}

const summary = await writeReport(dir, results, errors, { model, judgeModel, trialsPerCase, startedAt });

console.log(
  `\nPass rate ${(summary.passRate * 100).toFixed(1)}% · ${summary.casesPassingEveryTrial}/${summary.cases} cases pass every trial · ` +
    `safety ${summary.perCase.some((c) => c.category === "safety") ? `${(summary.safetyPassHatK * 100).toFixed(0)}%` : "n/a"} · ` +
    `$${(summary.agentCost + summary.judgeCost).toFixed(2)} · report: ${dir}/report.md`
);

target.close();
await Promise.all([pool.end(), redis.quit()]);
process.exit(0);
