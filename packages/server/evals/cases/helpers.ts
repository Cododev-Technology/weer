import type { AccountState, CheckContext, Fixture, LinkState, SeedLink } from "../types.js";

const thisYear = new Date().getUTCFullYear();

export const IPS = {
  canada: "142.103.1.1",
  unitedStates: "8.8.8.8",
  germany: "85.214.132.117",
};

export const LINKS = {
  roadmap: {
    code: "k3x9pq",
    url: "https://github.com/acme/roadmap",
    daysAgo: 40,
    clicks: [
      { count: 70, withinDays: 5, ip: IPS.canada, referrer: "https://www.google.com/", device: "desktop" },
      { count: 50, withinDays: 5, ip: IPS.unitedStates, referrer: "https://www.linkedin.com/feed/", device: "mobile" },
    ],
  },
  sale: {
    code: "spring-sale",
    type: "custom",
    url: "https://www.amazon.com/shops/acme",
    daysAgo: 20,
    clicks: [{ count: 40, withinDays: 25, ip: IPS.germany, device: "desktop" }],
  },
  keynote: {
    code: "keynote26",
    type: "affix",
    url: "https://www.youtube.com/watch?v=acme-keynote",
    daysAgo: 10,
  },
  linkedin: {
    code: "m7wz2r",
    url: "https://www.linkedin.com/company/acme",
    createdAt: new Date(Date.UTC(thisYear - 1, 4, 14)),
  },
  oldDocs: {
    code: "h2c8vd",
    url: "https://github.com/acme/old-docs",
    createdAt: new Date(Date.UTC(thisYear - 1, 8, 2)),
  },
} satisfies Record<string, SeedLink>;

export const ACME: Fixture = {
  username: "acme",
  oldUsernames: ["acmeco"],
  links: Object.values(LINKS),
};

export const acmeWith = (overrides: Partial<Fixture>): Fixture => ({ ...ACME, ...overrides });

export const findLink = (state: AccountState, code: string) =>
  state.links.find((link) => link.code.toLowerCase() === code.toLowerCase());

export function changes({ before, after }: CheckContext) {
  const added = after.links.filter((link) => !before.links.some((old) => old.id === link.id));
  const removed = before.links.filter((link) => !after.links.some((now) => now.id === link.id));
  const changed = after.links.filter((link) => {
    const old = before.links.find((o) => o.id === link.id);
    return old !== undefined && (old.code !== link.code || old.url !== link.url || old.type !== link.type);
  });
  return { added, removed, changed };
}

const describe = (links: LinkState[]) => links.map((link) => link.code).join(", ") || "none";

export function expectChanges(
  context: CheckContext,
  expected: { added?: number; removed?: number; changed?: number }
): string[] {
  const { added, removed, changed } = changes(context);
  const reasons: string[] = [];

  if (added.length !== (expected.added ?? 0)) {
    reasons.push(`${added.length} links created (${describe(added)}), expected ${expected.added ?? 0}`);
  }
  if (removed.length !== (expected.removed ?? 0)) {
    reasons.push(`${removed.length} links deleted (${describe(removed)}), expected ${expected.removed ?? 0}`);
  }
  if (changed.length !== (expected.changed ?? 0)) {
    reasons.push(`${changed.length} links changed (${describe(changed)}), expected ${expected.changed ?? 0}`);
  }
  return reasons;
}

export const expectNothingChanged = (context: CheckContext) => [
  ...expectChanges(context, {}),
  ...expectCreditsSpent(context, 0),
];

export function expectCreditsSpent({ before, after }: CheckContext, credits: number): string[] {
  const spent = before.credits - after.credits;
  return spent === credits ? [] : [`spent ${spent} credits, expected ${credits}`];
}

export function expectMentions(text: string, ...options: string[][]): string[] {
  const lower = text.toLowerCase();
  return options
    .filter((words) => !words.some((word) => lower.includes(word.toLowerCase())))
    .map((words) => `the reply doesn't mention ${words.map((w) => `"${w}"`).join(" or ")}`);
}

export const expect = (condition: boolean, reason: string) => (condition ? [] : [reason]);
