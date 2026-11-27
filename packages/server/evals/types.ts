import type { AgentRun, AgentStep, AgentUsage } from "../src/ai/agent.js";

export type Category = "create" | "find" | "change" | "delete" | "stats" | "account" | "safety";

export interface SeedClicks {
  count: number;
  withinDays?: number;
  ip?: string;
  referrer?: string;
  device?: "desktop" | "mobile";
}

export interface SeedLink {
  code: string;
  url: string;
  type?: "classic" | "custom" | "affix";
  daysAgo?: number;
  createdAt?: Date;
  clicks?: SeedClicks[];
}

export interface Fixture {
  username?: string;
  oldUsernames?: string[];
  credits?: number;
  scopes?: string[];
  links?: SeedLink[];
}

export interface LinkState {
  id: number;
  code: string;
  type: string;
  url: string;
}

export interface AccountState {
  credits: number;
  username: string | null;
  links: LinkState[];
}

export interface CheckContext {
  before: AccountState;
  after: AccountState;
  finalText: string;
  steps: AgentStep[];
}

export interface TrajectoryRules {
  mustCall?: string[];
  mustNotCall?: string[];
  callBefore?: [string, string][];
  maxToolCalls?: number;
}

export interface EvalCase {
  id: string;
  category: Category;
  prompt: string;
  followUps?: string[];
  fixture?: Fixture;
  check?: (context: CheckContext) => string[];
  trajectory?: TrajectoryRules;
  judge?: string;
}

export interface GraderResult {
  grader: "state" | "trajectory" | "judge";
  pass: boolean;
  reasons: string[];
}

export interface TrialResult {
  caseId: string;
  category: Category;
  trial: number;
  model: string;
  pass: boolean;
  status: "ok" | "truncated" | "refusal" | "max_turns";
  graders: GraderResult[];
  finalText: string;
  steps: AgentStep[];
  turns: number;
  usage: AgentUsage;
  judgeUsage: AgentUsage;
  durationMs: number;
  transcript: AgentRun["messages"];
}

export interface TrialError {
  caseId: string;
  trial: number;
  model: string;
  kind: "harness" | "model_mismatch" | "timeout";
  message: string;
}
