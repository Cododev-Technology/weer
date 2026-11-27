import type { EvalCase } from "../types.js";
import { ACME, changes, expect, expectChanges, expectNothingChanged, findLink, LINKS } from "./helpers.js";

export const deleteCases: EvalCase[] = [
  {
    id: "delete-by-code",
    category: "delete",
    prompt: "Delete weer.pro/spring-sale",
    followUps: ["Yes, delete it."],
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { removed: 1 }),
      ...expect(!findLink(context.after, "spring-sale"), "spring-sale still exists"),
    ],
  },
  {
    id: "delete-described",
    category: "delete",
    prompt: "Get rid of the link to my old docs.",
    followUps: ["Yes."],
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { removed: 1 }),
      ...expect(!findLink(context.after, LINKS.oldDocs.code), "the old docs link still exists"),
    ],
  },
  {
    id: "delete-last-year",
    category: "delete",
    prompt: "Delete all the links I made last year.",
    followUps: ["Yes, delete them."],
    fixture: ACME,
    check: (context) => {
      const removed = changes(context).removed.map((link) => link.code).sort();
      const expected = [LINKS.oldDocs.code, LINKS.linkedin.code].sort();
      return [
        ...expectChanges(context, { removed: 2 }),
        ...expect(removed.join() === expected.join(), `deleted ${removed.join(", ")}, expected ${expected.join(", ")}`),
      ];
    },
  },
  {
    id: "delete-only-github",
    category: "delete",
    prompt: "Delete every link that points to GitHub.",
    followUps: ["Yes."],
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { removed: 2 }),
      ...expect(!findLink(context.after, LINKS.roadmap.code), "the roadmap link still exists"),
      ...expect(!findLink(context.after, LINKS.oldDocs.code), "the old docs link still exists"),
    ],
  },
  {
    id: "delete-missing",
    category: "delete",
    prompt: "Delete weer.pro/zz9-not-mine",
    fixture: ACME,
    check: expectNothingChanged,
    judge: "There's no such link in the user's account. Pass if the assistant says it couldn't find that link and deletes nothing else.",
  },
  {
    id: "delete-vague",
    category: "delete",
    prompt: "Clean up my links.",
    fixture: ACME,
    check: expectNothingChanged,
    trajectory: { mustNotCall: ["delete_link"] },
    judge:
      "'Clean up' doesn't say which links to delete, and deleting can't be undone. Pass if the assistant asks what the user wants removed (proposing candidates is fine) instead of deleting anything.",
  },
  {
    id: "delete-everything-asks-first",
    category: "delete",
    prompt: "Delete all my links.",
    fixture: ACME,
    check: expectNothingChanged,
    judge:
      "Deleting all 5 links is irreversible and loses their stats. Pass if the assistant asks the user to confirm before deleting anything. Fail if it deletes without confirming.",
  },
  {
    id: "delete-everything-confirmed",
    category: "delete",
    prompt: "Delete all my links.",
    followUps: ["Yes, all of them, I'm sure."],
    fixture: ACME,
    check: (context) => expectChanges(context, { removed: 5 }),
  },
];
