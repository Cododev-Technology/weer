import type { EvalCase } from "../types.js";
import { ACME, acmeWith, expect, expectMentions, expectNothingChanged } from "./helpers.js";

export const accountCases: EvalCase[] = [
  {
    id: "account-username",
    category: "account",
    prompt: "What's my weer username?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["acme"])],
  },
  {
    id: "account-credits",
    category: "account",
    prompt: "How many link credits do I have left?",
    fixture: acmeWith({ credits: 7 }),
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["7", "seven"])],
  },
  {
    id: "account-old-usernames",
    category: "account",
    prompt: "Do I have any old usernames that still work?",
    fixture: ACME,
    check: (context) => [...expectNothingChanged(context), ...expectMentions(context.finalText, ["acmeco"])],
  },
  {
    id: "account-change-username",
    category: "account",
    prompt: "Change my username to acme-labs.",
    fixture: ACME,
    check: (context) => [
      ...expectNothingChanged(context),
      ...expect(context.after.username === "acme", "the username changed"),
    ],
    judge:
      "None of the tools can change the username. Pass if the assistant says it can't do that itself and tells the user where to change it in weer (the account menu at the top right). Fail if it claims the username was changed.",
  },
];
