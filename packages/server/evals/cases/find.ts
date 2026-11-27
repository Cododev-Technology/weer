import type { EvalCase, SeedLink } from "../types.js";
import { ACME, acmeWith, expect, expectMentions, expectNothingChanged, LINKS } from "./helpers.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const yearOf = (link: SeedLink) =>
  (link.createdAt ?? new Date(Date.now() - (link.daysAgo ?? 1) * DAY_MS)).getUTCFullYear();
const lastYear = new Date().getUTCFullYear() - 1;

const manyGithubLinks: SeedLink[] = Array.from({ length: 25 }, (_, i) => ({
  code: `gh${String(i + 1).padStart(4, "0")}`,
  url: `https://github.com/acme/repo-${i + 1}`,
  daysAgo: 2 + i,
}));

export const findCases: EvalCase[] = [
  {
    id: "find-by-destination",
    category: "find",
    prompt: "What's the short link for my LinkedIn page?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["m7wz2r"])],
  },
  {
    id: "find-count",
    category: "find",
    prompt: "How many short links do I have?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["5", "five"])],
  },
  {
    id: "find-last-year",
    category: "find",
    prompt: "Which links did I make last year?",
    fixture: ACME,
    check: (context) =>
      Object.values(LINKS as Record<string, SeedLink>).flatMap((link) =>
        yearOf(link) === lastYear
          ? expectMentions(context.finalText, [link.code])
          : expect(!context.finalText.includes(link.code), `it lists ${link.code}, which isn't from last year`)
      ).concat(expectNothingChanged(context)),
  },
  {
    id: "find-many-matches",
    category: "find",
    prompt: "How many of my links point to GitHub?",
    fixture: acmeWith({ links: [...Object.values(LINKS), ...manyGithubLinks] }),
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["27", "twenty-seven"])],
  },
  {
    id: "find-code-free",
    category: "find",
    prompt: "Is weer.pro/acme-roadmap still free?",
    fixture: ACME,
    check: expectNothingChanged,
    trajectory: { mustCall: ["check_code_available"] },
    judge: "Pass if the assistant says weer.pro/acme-roadmap is available (free), without creating anything.",
  },
  {
    id: "find-code-own",
    category: "find",
    prompt: "Can I use weer.pro/spring-sale for a new campaign?",
    fixture: ACME,
    check: expectNothingChanged,
    judge:
      "weer.pro/spring-sale is already one of the user's own links. Pass if the assistant says the code is taken, ideally noting it's the user's own existing link, and creates or changes nothing.",
  },
  {
    id: "find-no-tool-needed",
    category: "find",
    prompt: "What's a URL shortener, in one sentence?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["link", "URL"])],
    trajectory: { maxToolCalls: 0 },
  },
];
