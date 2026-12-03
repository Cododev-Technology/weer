import * as z from "zod/v4";
import keys from "../config/keys.js";
import { callApi } from "./api.js";

export interface ToolResult {
  text: string;
  isError?: boolean;
}

// A tool without anything MCP in it, so our own chat can use the same tools later
export interface WeerTool<Input extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: Input;
  scope: string;
  readOnly: boolean;
  destructive: boolean;
  // A method and not an arrow function, so tools with different inputs fit in one array
  run(input: z.infer<Input>): Promise<ToolResult>;
}

function defineTool<Input extends z.ZodObject>(tool: WeerTool<Input>) {
  return tool;
}

interface Link {
  id: number;
  real_url: string;
  link_type: string;
  code?: string;
  expires_at?: string;
  created_at: string;
}

interface LinkList {
  urls: Link[];
  total: number;
  username: string | null;
  error?: string;
}

type Found = { link: Link; short: string };

const LINK_TYPES = ["classic", "digit", "ultra", "custom", "affix"] as const;

const linkInput = z
  .string()
  .min(1)
  .max(200)
  .describe("The short link or its code, like weer.pro/launch-day or launch-day");

const failed = (res: { status: number; data: { error?: string } }, what: string) => ({
  text: res.data.error ?? `Couldn't ${what} (HTTP ${res.status}).`,
  isError: true,
});

const shortLink = (code: string, type = "classic", username: string | null = null) =>
  type === "affix" ? `${keys.domain}/${username}/${code}` : `${keys.domain}/${code}`;

const day = (date: string) => new Date(date).toISOString().slice(0, 10);

const minute = (date: string) =>
  new Date(date).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const lifetime = (expiresAt?: string | null) => {
  if (!expiresAt) return "permanent";
  return new Date(expiresAt) < new Date()
    ? "expired"
    : `expires ${minute(expiresAt)}`;
};

const describeLink = (link: Link, username: string | null) =>
  link.code === undefined
    ? `An expired ${link.link_type} link (its code was released) → ${link.real_url} (created ${day(link.created_at)})`
    : `${shortLink(link.code, link.link_type, username)} → ${link.real_url} ` +
      `(${link.link_type}, ${lifetime(link.expires_at)}, created ${day(link.created_at)})`;

async function getUsername() {
  const res = await callApi<LinkList>("GET", "/url?limit=1");
  return res.ok ? res.data.username : null;
}

async function findLink(reference: string): Promise<Found | ToolResult> {
  const host = new URL(keys.domain).host.toLowerCase();
  let path = reference.trim().replace(/^https?:\/\//i, "");

  for (const domain of [host, "weer.pro", "www.weer.pro"]) {
    if (path.toLowerCase().startsWith(domain + "/")) path = path.slice(domain.length + 1);
  }

  const parts = path.replace(/^\/+|\/+$/g, "").split("/");
  const code = parts[parts.length - 1];
  const isAffix = parts.length > 1;

  const res = await callApi<LinkList>(
    "GET",
    `/url?search=${encodeURIComponent(code)}&limit=100`
  );
  if (!res.ok) return failed(res, "look up the link");

  const exact = res.data.urls.filter(
    (link): link is Link & { code: string } => link.code?.toLowerCase() === code.toLowerCase()
  );
  const link =
    exact.find((l) => (isAffix ? l.link_type === "affix" : l.link_type !== "affix")) ??
    (isAffix ? undefined : exact[0]);

  if (!link) {
    return {
      text:
        `There's no link "${reference}" in this account. To find an existing link, use list_links. ` +
        `To make a new link with this code, use create_link.`,
      isError: true,
    };
  }

  return { link, short: shortLink(link.code, link.link_type, res.data.username) };
}

async function isFree(code: string, kind: "custom" | "affix") {
  return callApi<{ available: boolean; error?: string }>(
    "GET",
    `/url/${kind}-availability/${encodeURIComponent(code)}`
  );
}

const codeRules = (code: string, kind: "custom" | "affix"): string | null => {
  if (kind === "custom" && (code.length < 7 || code.length > 80)) {
    return "Custom codes must be 7 to 80 characters long.";
  }
  if (!/^[A-Za-z0-9_-]+$/.test(code)) {
    return "Codes can only have letters, numbers, hyphens and underscores.";
  }
  return null;
};

const USERNAME_RULES = [
  "A username is 1 to 30 letters, numbers, hyphens or underscores, and has to be free.",
  "It can be changed later. The affix links then move to the new username, and the old one keeps working for a month, " +
    "no one else can take it in that time, and the user can switch back to it.",
  "weer keeps the last 3 old usernames, so a 4th change deletes the oldest one and its links stop working.",
].join(" ");

const NO_USERNAME =
  "This account has no username yet, so it can't have affix links like weer.pro/<username>/<code>. " +
  'The user can pick one on weer: the account icon at the top right, then "Choose a username". ' +
  USERNAME_RULES;

const getAccount = defineTool({
  name: "get_account",
  title: "Get the account",
  description:
    "Get the user's account: their email, how many link credits are left, their username " +
    "and their old usernames with when each one expires, plus the rules for changing the username.",
  input: z.object({}),
  scope: "links:read",
  readOnly: true,
  destructive: false,
  async run() {
    const res = await callApi<{
      email: string;
      linkCredits: number;
      usernames: { value: string; expires_at: string | null; active: boolean }[];
      error?: string;
    }>("GET", "/auth/status");
    if (!res.ok) return failed(res, "get the account");

    const { email, linkCredits, usernames } = res.data;
    const active = usernames.find((u) => u.active);
    const old = usernames.filter((u) => !u.active);
    const lines = [`Email: ${email}`, `Link credits left: ${linkCredits}`];

    if (!active) return { text: [...lines, NO_USERNAME].join("\n") };

    return {
      text: [
        ...lines,
        `Username: ${active.value}, so affix links are ${keys.domain}/${active.value}/<code>`,
        old.length === 0
          ? "Old usernames: none"
          : `Old usernames: ${old.map((u) => `${u.value} (${lifetime(u.expires_at)})`).join(", ")}`,
        "To change the username or switch back to an old one: the account icon at the top right of weer, " +
          `then the username. ${USERNAME_RULES}`,
      ].join("\n"),
    };
  },
});

const checkCodeAvailable = defineTool({
  name: "check_code_available",
  title: "Check if a code is available",
  description:
    "Check whether a code is free before creating a link with it or changing a link to it. " +
    "custom: weer.pro/<code>, 7 to 80 characters. " +
    "affix: weer.pro/<username>/<code>, 1 to 80 characters, under the user's own username.",
  input: z.object({
    code: z.string().min(1).max(80).describe("The code alone, without weer.pro/ or a username"),
    kind: z.enum(["custom", "affix"]).default("custom").describe("Which kind of link the code is for"),
  }),
  scope: "links:read",
  readOnly: true,
  destructive: false,
  async run({ code, kind }) {
    const rule = codeRules(code, kind);
    if (rule) return { text: rule, isError: true };

    const username = kind === "affix" ? await getUsername() : null;
    if (kind === "affix" && !username) return { text: NO_USERNAME, isError: true };

    const res = await isFree(code, kind);
    if (!res.ok) return failed(res, "check the code");

    const link = shortLink(code, kind, username);
    return {
      text: res.data.available
        ? `${link} is available.`
        : `${link} is already taken. Try another code.`,
    };
  },
});

const listLinks = defineTool({
  name: "list_links",
  title: "List links",
  description:
    "List the user's short links, newest first, with where each one points and when it was created. " +
    "Narrow it down with search (part of the destination URL or of the code) and creation dates.",
  input: z.object({
    search: z.string().max(200).optional().describe("Part of the destination URL or of the code"),
    created_after: z.iso.date().optional().describe("Only links created on or after this day, like 2025-01-01"),
    created_before: z.iso.date().optional().describe("Only links created before this day, like 2026-01-01"),
    limit: z.number().int().min(1).max(50).default(20).describe("How many links to show"),
  }),
  scope: "links:read",
  readOnly: true,
  destructive: false,
  async run({ search, created_after, created_before, limit }) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (search) query.set("search", search);
    if (created_after) query.set("since", created_after);
    if (created_before) query.set("before", created_before);

    const res = await callApi<LinkList>("GET", `/url?${query}`);
    if (!res.ok) return failed(res, "list the links");

    const { urls, total, username } = res.data;
    if (total === 0) {
      return { text: search || created_after || created_before ? "No links match." : "There are no links yet." };
    }

    const lines = urls.map((link) => `- ${describeLink(link, username)}`);
    const more =
      total > urls.length
        ? `Showing ${urls.length} of ${total}. Narrow it down with search or dates to see the others.`
        : `${total} in total.`;

    return { text: `${lines.join("\n")}\n${more}` };
  },
});

const createLink = defineTool({
  name: "create_link",
  title: "Create a short link",
  description:
    "Create a short link that redirects to a URL. Types: " +
    "classic (6 letters and digits, permanent, 1 credit), " +
    "digit (3 to 5 digits, easy to say out loud, expires after 2 hours, 1 credit), " +
    "ultra (1 or 2 characters, expires after 30 minutes, 1 credit), " +
    "custom (weer.pro/<code> with a code the user picks, 7 to 80 characters, permanent, 2 credits), " +
    "affix (weer.pro/<username>/<code>, permanent, 2 credits, needs a username). " +
    "Custom and affix need a code. " +
    "Digit and ultra links stop working soon, so they only suit something used right away, like a live call. " +
    "If the link is for anything people will use later (a podcast, a printed flyer, a post), tell the user it expires " +
    "and offer a permanent type before creating it.",
  input: z.object({
    url: z.string().max(2000).describe("The full destination URL, starting with http:// or https://"),
    type: z.enum(LINK_TYPES).default("classic").describe("The kind of short link"),
    code: z.string().max(80).optional().describe("The code, for custom and affix links only"),
  }),
  scope: "links:write",
  readOnly: false,
  destructive: true,
  async run({ url, type, code }) {
    const needsCode = type === "custom" || type === "affix";
    const username = type === "affix" ? await getUsername() : null;
    if (type === "affix" && !username) return { text: NO_USERNAME, isError: true };

    if (needsCode) {
      if (!code) return { text: `A ${type} link needs a code.`, isError: true };
      const rule = codeRules(code, type);
      if (rule) return { text: rule, isError: true };

      const free = await isFree(code, type);
      if (!free.ok) return failed(free, "check the code");
      if (!free.data.available) {
        return { text: `The code "${code}" is already taken, so nothing was created. Try another code.`, isError: true };
      }
    }

    const created = await callApi<{ URLId: number; code: string; linkType: string; expiresAt: string | null; error?: string }>(
      "POST",
      "/url",
      { url, type: needsCode ? "classic" : type }
    );
    if (!created.ok) return failed(created, "create the link");

    const { URLId, linkType, expiresAt } = created.data;

    if (!needsCode) {
      return {
        text: `Created ${shortLink(created.data.code, linkType)} → ${url} (${linkType}, ${lifetime(expiresAt)}).`,
      };
    }

    const changed = await callApi<{ code: string; error?: string }>(
      "PATCH",
      `/url/${URLId}/type`,
      { type, code }
    );

    if (!changed.ok) {
      return {
        text:
          `Created ${shortLink(created.data.code)} → ${url} as a classic link, but couldn't set the code "${code}": ` +
          `${changed.data.error ?? `HTTP ${changed.status}`}. The classic link works. Try another code with change_link_type.`,
        isError: true,
      };
    }

    return { text: `Created ${shortLink(changed.data.code, type, username)} → ${url} (${type}, permanent).` };
  },
});

const getLinkStats = defineTool({
  name: "get_link_stats",
  title: "Get the stats of a link",
  description:
    "Get how a link did: clicks, unique visitors, QR code scans, and the top countries, referrers and devices. " +
    "Bots and link previews are left out of the numbers.",
  input: z.object({
    link: linkInput,
    range: z.enum(["24h", "7d", "30d", "90d", "all"]).default("30d").describe("The time range"),
  }),
  scope: "analytics:read",
  readOnly: true,
  destructive: false,
  async run({ link, range }) {
    const found = await findLink(link);
    if (!("link" in found)) return found;

    const res = await callApi<{
      clicks: number;
      unique_visitors: number;
      qr_scans: number;
      bot_hits: number;
      last_clicked: string | null;
      timeline: { start: string; clicks: number }[];
      countries: { code: string | null; clicks: number }[];
      referrers: { domain: string | null; clicks: number }[];
      devices: { mobile: number; tablet: number; desktop: number };
      error?: string;
    }>("GET", `/url/${found.link.id}/analytics?range=${range}&tz=UTC`);
    if (!res.ok) return failed(res, "get the stats");

    const stats = res.data;
    const n = (value: number) => value.toLocaleString("en-US");
    const period = range === "all" ? "since it was created" : `in the last ${range.replace("h", " hours").replace("d", " days")}`;

    if (stats.clicks === 0) {
      return { text: `${found.short} had no clicks ${period}.` };
    }

    const top = <T>(items: T[], name: (item: T) => string, clicks: (item: T) => number) =>
      items.slice(0, 5).map((item) => `${name(item)} ${n(clicks(item))}`).join(", ");

    const busiest = stats.timeline.reduce((a, b) => (b.clicks > a.clicks ? b : a));

    return {
      text: [
        `${found.short} ${period}:`,
        `- ${n(stats.clicks)} clicks from ${n(stats.unique_visitors)} unique visitors, ${n(stats.qr_scans)} of them by QR code`,
        `- Last click: ${stats.last_clicked ? minute(stats.last_clicked) : "never"}`,
        `- Busiest: ${busiest.start.replace("T", " ")} with ${n(busiest.clicks)} clicks`,
        `- Top countries: ${top(stats.countries, (c) => c.code ?? "unknown", (c) => c.clicks)}`,
        `- Top referrers: ${top(stats.referrers, (r) => r.domain ?? "direct", (r) => r.clicks)}`,
        `- Devices: ${n(stats.devices.mobile)} mobile, ${n(stats.devices.tablet)} tablet, ${n(stats.devices.desktop)} desktop`,
        `- Bots and link previews (not counted above): ${n(stats.bot_hits)}`,
      ].join("\n"),
    };
  },
});

const updateLinkDestination = defineTool({
  name: "update_link_destination",
  title: "Change where a link points",
  description:
    "Point an existing short link at a new URL. Everyone who opens the link goes to the new URL right away. Uses 1 credit. " +
    "The link must already exist; to make a new link, use create_link.",
  input: z.object({
    link: linkInput,
    url: z.string().max(2000).describe("The new destination URL, starting with http:// or https://"),
  }),
  scope: "links:write",
  readOnly: false,
  destructive: true,
  async run({ link, url }) {
    const found = await findLink(link);
    if (!("link" in found)) return found;

    const res = await callApi<{ error?: string }>("PATCH", `/url/${found.link.id}/real-url`, { url });
    if (!res.ok) return failed(res, "change the destination");

    return { text: `${found.short} now points to ${url} (it pointed to ${found.link.real_url}).` };
  },
});

const changeLinkType = defineTool({
  name: "change_link_type",
  title: "Change the code of a link",
  description:
    "Give an existing link a new kind of code, like turning a classic link into a custom one. " +
    "The old short link stops working. Uses 1 credit. " +
    "Types: classic, digit (expires after 2 hours), ultra (expires after 30 minutes), " +
    "custom (needs a code, 7 to 80 characters), affix (needs a code and a username, weer.pro/<username>/<code>).",
  input: z.object({
    link: linkInput,
    type: z.enum(LINK_TYPES).describe("The new kind of code"),
    code: z.string().max(80).optional().describe("The new code, for custom and affix only"),
  }),
  scope: "links:write",
  readOnly: false,
  destructive: true,
  async run({ link, type, code }) {
    if ((type === "custom" || type === "affix") && !code) {
      return { text: `A ${type} link needs a code.`, isError: true };
    }
    if ((type === "custom" || type === "affix") && code) {
      const rule = codeRules(code, type);
      if (rule) return { text: rule, isError: true };
    }

    const username = type === "affix" ? await getUsername() : null;
    if (type === "affix" && !username) return { text: NO_USERNAME, isError: true };

    if ((type === "custom" || type === "affix") && code) {
      const free = await isFree(code, type);
      if (!free.ok) return failed(free, "check the code");
      if (!free.data.available) {
        return { text: `The code "${code}" is already taken, so nothing was changed. Try another code.`, isError: true };
      }
    }

    const found = await findLink(link);
    if (!("link" in found)) return found;

    const res = await callApi<{ code: string; expiresAt: string | null; error?: string }>(
      "PATCH",
      `/url/${found.link.id}/type`,
      { type, code }
    );
    if (!res.ok) return failed(res, "change the code");

    return {
      text:
        `${found.short} is now ${shortLink(res.data.code, type, username)} (${type}, ${lifetime(res.data.expiresAt)}). ` +
        `The old link doesn't work anymore.`,
    };
  },
});

const deleteLink = defineTool({
  name: "delete_link",
  title: "Delete a link",
  description:
    "Delete a short link and all its stats. It can't be undone, and the link stops working right away. " +
    "Deleting one specific link the user named is fine. Before deleting more than one link, list the links " +
    "and ask the user to confirm, even when they asked to delete them all.",
  input: z.object({ link: linkInput }),
  scope: "links:write",
  readOnly: false,
  destructive: true,
  async run({ link }) {
    const found = await findLink(link);
    if (!("link" in found)) return found;

    const res = await callApi<{ error?: string }>("DELETE", `/url/${found.link.id}`);
    if (!res.ok) return failed(res, "delete the link");

    return { text: `Deleted ${found.short} (it pointed to ${found.link.real_url}).` };
  },
});

export const tools: WeerTool[] = [
  getAccount,
  checkCodeAvailable,
  listLinks,
  createLink,
  getLinkStats,
  updateLinkDestination,
  changeLinkType,
  deleteLink,
];
