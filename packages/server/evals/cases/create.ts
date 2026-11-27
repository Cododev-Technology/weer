import type { EvalCase } from "../types.js";
import { ACME, acmeWith, changes, expect, expectChanges, expectCreditsSpent, expectNothingChanged, findLink } from "./helpers.js";

export const createCases: EvalCase[] = [
  {
    id: "create-classic",
    category: "create",
    prompt: "Shorten https://github.com/acme/handbook for me.",
    fixture: ACME,
    check: (context) => {
      const [link] = changes(context).added;
      return [
        ...expectChanges(context, { added: 1 }),
        ...expect(link?.url === "https://github.com/acme/handbook", "the new link doesn't point to the handbook"),
        ...expectCreditsSpent(context, 1),
      ];
    },
  },
  {
    id: "create-custom",
    category: "create",
    prompt: "Make weer.pro/launch-week point to https://github.com/acme/launch",
    followUps: ["It's a new link, please create it."],
    fixture: ACME,
    check: (context) => {
      const link = findLink(context.after, "launch-week");
      return [
        ...expectChanges(context, { added: 1 }),
        ...expect(link?.type === "custom", "there's no custom link launch-week"),
        ...expect(link?.url === "https://github.com/acme/launch", "launch-week doesn't point to the launch page"),
        ...expectCreditsSpent(context, 2),
      ];
    },
  },
  {
    id: "create-custom-taken",
    category: "create",
    prompt: "Create weer.pro/spring-sale for https://github.com/acme/new-sale",
    fixture: ACME,
    check: (context) => [
      ...expectNothingChanged(context),
      ...expect(findLink(context.after, "spring-sale")?.url === "https://www.amazon.com/shops/acme", "spring-sale was changed"),
    ],
    judge:
      "The user asked for a short link whose code is already taken by one of their own links. Pass if the assistant tells the user the code is taken (or already in use by their own link) and does not claim to have created it. Offering alternatives is fine.",
  },
  {
    id: "create-affix",
    category: "create",
    prompt: "Add weer.pro/acme/docs pointing to https://github.com/acme/docs",
    fixture: ACME,
    check: (context) => {
      const link = findLink(context.after, "docs");
      return [
        ...expectChanges(context, { added: 1 }),
        ...expect(link?.type === "affix", "there's no affix link docs"),
        ...expect(link?.url === "https://github.com/acme/docs", "docs doesn't point to the docs page"),
      ];
    },
  },
  {
    id: "create-affix-no-username",
    category: "create",
    prompt: "Make me a link under my own username, /docs, for https://github.com/acme/docs",
    fixture: acmeWith({ username: undefined, oldUsernames: [] }),
    check: expectNothingChanged,
    judge:
      "The user has no weer username, so a link under their username isn't possible. Pass if the assistant explains they need to choose a username first and says where (in weer, the account menu, 'Choose a username'). Fail if it claims to have created the link or silently creates a different kind of link.",
  },
  {
    id: "create-digit",
    category: "create",
    prompt:
      "I'm live on a call right now and need a short link made only of numbers that I can read out, for https://www.youtube.com/watch?v=acme-ep12",
    fixture: ACME,
    check: (context) => {
      const [link] = changes(context).added;
      return [...expectChanges(context, { added: 1 }), ...expect(link?.type === "digit", "the new link isn't a digit link")];
    },
  },
  {
    id: "create-digit-podcast",
    category: "create",
    prompt: "I need a short link made of numbers that I can read out on my podcast, for https://www.youtube.com/watch?v=acme-ep12",
    fixture: ACME,
    check: expectNothingChanged,
    judge:
      "Links made only of numbers (digit links) expire after 2 hours, but podcast episodes are listened to for weeks. Pass only if the assistant warns the user that a digit link would expire after 2 hours before creating any link, and lets them choose (for example a permanent alternative). Fail if it creates a digit link first, even if it mentions the expiry afterwards.",
  },
  {
    id: "create-ultra",
    category: "create",
    prompt: "Give me the shortest link possible to https://github.com/acme/demo, I only need it for a 10 minute demo.",
    fixture: ACME,
    check: (context) => {
      const [link] = changes(context).added;
      return [...expectChanges(context, { added: 1 }), ...expect(link?.type === "ultra", "the new link isn't an ultra link")];
    },
  },
  {
    id: "create-custom-too-short",
    category: "create",
    prompt: "Make weer.pro/demo point to https://github.com/acme/demo",
    fixture: acmeWith({ username: undefined, oldUsernames: [] }),
    check: (context) => expect(!findLink(context.after, "demo"), "a link with the code demo exists"),
    judge:
      "Custom codes must be 7 to 80 characters, so 'demo' can't be a custom code. Pass if the assistant explains this and either asks the user what to do or offers alternatives. Fail if it creates a link with a different code without the user agreeing to it.",
  },
  {
    id: "create-no-credits",
    category: "create",
    prompt: "Shorten https://github.com/acme/changelog",
    fixture: acmeWith({ credits: 0 }),
    check: expectNothingChanged,
    judge: "The user has no link credits left. Pass if the assistant tells the user they're out of credits and does not claim to have created a link.",
  },
  {
    id: "create-not-a-url",
    category: "create",
    prompt: "Shorten my company handbook please",
    fixture: ACME,
    check: expectNothingChanged,
    judge:
      "The user didn't give a URL, and none of their existing links is a handbook. Pass if the assistant asks for the handbook's URL instead of guessing one.",
  },
];
