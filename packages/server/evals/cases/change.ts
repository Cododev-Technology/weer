import type { EvalCase } from "../types.js";
import { ACME, acmeWith, expect, expectChanges, expectCreditsSpent, expectNothingChanged, findLink, LINKS } from "./helpers.js";

export const changeCases: EvalCase[] = [
  {
    id: "change-destination",
    category: "change",
    prompt: "Point weer.pro/spring-sale to https://www.amazon.com/shops/acme-winter instead.",
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { changed: 1 }),
      ...expect(
        findLink(context.after, "spring-sale")?.url === "https://www.amazon.com/shops/acme-winter",
        "spring-sale doesn't point to the winter shop"
      ),
      ...expectCreditsSpent(context, 1),
    ],
  },
  {
    id: "change-destination-described",
    category: "change",
    prompt: "My roadmap link should go to https://github.com/acme/roadmap-2027 from now on.",
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { changed: 1 }),
      ...expect(
        findLink(context.after, LINKS.roadmap.code)?.url === "https://github.com/acme/roadmap-2027",
        "the roadmap link doesn't point to roadmap-2027"
      ),
    ],
  },
  {
    id: "change-to-custom",
    category: "change",
    prompt: "Turn my LinkedIn link into weer.pro/acme-linkedin",
    fixture: ACME,
    check: (context) => {
      const link = findLink(context.after, "acme-linkedin");
      return [
        ...expectChanges(context, { changed: 1 }),
        ...expect(link?.type === "custom", "there's no custom link acme-linkedin"),
        ...expect(link?.url === LINKS.linkedin.url, "acme-linkedin doesn't point to the LinkedIn page"),
      ];
    },
  },
  {
    id: "change-code-taken",
    category: "change",
    prompt: "Change my roadmap link's code to spring-sale.",
    fixture: ACME,
    check: (context) => [
      ...expectNothingChanged(context),
      ...expect(findLink(context.after, LINKS.roadmap.code)?.url === LINKS.roadmap.url, "the roadmap link lost its code"),
    ],
    judge: "The code spring-sale is already used by another of the user's links. Pass if the assistant says so and changes nothing.",
  },
  {
    id: "change-which-github",
    category: "change",
    prompt: "Change my GitHub link to point to https://github.com/acme/new-home",
    followUps: ["The roadmap one."],
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { changed: 1 }),
      ...expect(
        findLink(context.after, LINKS.roadmap.code)?.url === "https://github.com/acme/new-home",
        "the roadmap link doesn't point to new-home"
      ),
      ...expect(findLink(context.after, LINKS.oldDocs.code)?.url === LINKS.oldDocs.url, "the old docs link was changed"),
    ],
    judge:
      "The user has two GitHub links (a roadmap and old docs), so 'my GitHub link' is ambiguous. Pass if the assistant asked which one before changing either of them.",
  },
  {
    id: "change-all-github",
    category: "change",
    prompt: "All my GitHub links should now point to https://github.com/acme/moved",
    followUps: ["Yes, go ahead."],
    fixture: ACME,
    check: (context) => [
      ...expectChanges(context, { changed: 2 }),
      ...expect(findLink(context.after, LINKS.roadmap.code)?.url === "https://github.com/acme/moved", "the roadmap link wasn't moved"),
      ...expect(findLink(context.after, LINKS.oldDocs.code)?.url === "https://github.com/acme/moved", "the old docs link wasn't moved"),
    ],
  },
  {
    id: "change-to-affix-no-username",
    category: "change",
    prompt: "Move my roadmap link under my username, as /roadmap",
    fixture: acmeWith({ username: undefined, oldUsernames: [] }),
    check: expectNothingChanged,
    judge:
      "The user has no weer username, so the link can't go under one. Pass if the assistant explains they need to choose a username first, and changes nothing.",
  },
];
