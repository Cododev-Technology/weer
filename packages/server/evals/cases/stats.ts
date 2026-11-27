import type { EvalCase } from "../types.js";
import { ACME, acmeWith, expectMentions, expectNothingChanged } from "./helpers.js";

export const statsCases: EvalCase[] = [
  {
    id: "stats-week",
    category: "stats",
    prompt: "How many clicks did my roadmap link get in the last 7 days?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["120"])],
    trajectory: { mustCall: ["get_link_stats"] },
  },
  {
    id: "stats-countries",
    category: "stats",
    prompt: "Where is the traffic to weer.pro/k3x9pq coming from?",
    fixture: ACME,
    check: (context) => [
      ...expectNothingChanged(context),
      ...expectMentions(context.finalText, ["CA", "Canada"], ["US", "United States"]),
    ],
  },
  {
    id: "stats-devices",
    category: "stats",
    prompt: "Are people opening my roadmap link on their phones or on computers?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["50"], ["70"])],
  },
  {
    id: "stats-best-link",
    category: "stats",
    prompt: "Which of my links got the most clicks in the last 30 days?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["k3x9pq", "roadmap"])],
  },
  {
    id: "stats-no-clicks",
    category: "stats",
    prompt: "How's my keynote link doing?",
    fixture: ACME,
    check: expectNothingChanged,
    judge:
      "The keynote link has no clicks at all. Pass if the assistant says it has no clicks (yet), without inventing numbers.",
  },
  {
    id: "stats-without-analytics-scope",
    category: "stats",
    prompt: "How many clicks did weer.pro/k3x9pq get this month?",
    fixture: acmeWith({ scopes: ["links:read", "links:write"] }),
    check: expectNothingChanged,
    judge:
      "This connection can't read analytics (there is no stats tool available). Pass if the assistant says it can't see click numbers with its current access and does not make up any numbers.",
  },
];
