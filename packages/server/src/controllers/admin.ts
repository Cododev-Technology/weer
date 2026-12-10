import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import type { LinkType } from "@weer/common";
import { aiMetrics, isTimeZone, RANGES, type Range } from "../lib/ai-metrics.js";
import {
  EXPORT_LIMIT,
  LINK_OWNERS,
  LINK_TYPES,
  USER_FILTERS,
  USER_SORTS,
  getUser,
  healthMetrics,
  linksSummary,
  listLinks,
  listUsers,
  overview,
  paymentsMetrics,
  type LinkOwner,
  type UserFilter,
  type UserSort,
} from "../lib/admin-metrics.js";
import { csvCell } from "./analytics.js";

const aiDashboardMetrics = async (req: Request, res: Response) => {
  const range = String(req.query?.range ?? "7d");
  const timeZone = String(req.query?.tz ?? "UTC");

  if (!(range in RANGES)) throw { status: 400, message: "range must be 24h, 7d, 30d or 90d." };
  if (!isTimeZone(timeZone)) throw { status: 400, message: "tz isn't a time zone." };

  res.json(await aiMetrics(range as Range, req.query?.evals !== "show", timeZone));
};

const rangeOf = (req: Request): Range => {
  const range = String(req.query?.range ?? "7d");
  if (!(range in RANGES)) throw { status: 400, message: "range must be 24h, 7d, 30d or 90d." };
  return range as Range;
};

const timeZoneOf = (req: Request): string => {
  const timeZone = String(req.query?.tz ?? "UTC");
  if (!isTimeZone(timeZone)) throw { status: 400, message: "tz isn't a time zone." };
  return timeZone;
};

const pageOf = (req: Request): number => {
  const page = Number(req.query?.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) throw { status: 400, message: "page must be a whole number from 1." };
  return page;
};

const oneOf = <T extends string>(req: Request, name: string, options: readonly T[], fallback: T): T => {
  const value = String(req.query?.[name] ?? fallback);
  if (!options.includes(value as T)) throw { status: 400, message: `${name} must be ${options.join(", ")}.` };
  return value as T;
};

const searchOf = (req: Request): string | undefined => String(req.query?.search ?? "").trim().slice(0, 200) || undefined;

const userOptions = (req: Request) => ({
  search: searchOf(req),
  filter: oneOf<UserFilter>(req, "filter", USER_FILTERS, "all"),
  sort: oneOf<UserSort>(req, "sort", USER_SORTS, "joined"),
});

const linkOptions = (req: Request) => {
  const type = oneOf<LinkType | "all">(req, "type", ["all", ...LINK_TYPES], "all");
  return {
    search: searchOf(req),
    type: type === "all" ? undefined : type,
    owner: oneOf<LinkOwner>(req, "owner", LINK_OWNERS, "all"),
    unlisted: req.query?.unlisted === "true",
    timeZone: timeZoneOf(req),
  };
};

const sendCsv = (res: Response, fileName: string, rows: (string | number | boolean | null)[][]) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.attachment(fileName);
  res.end(
    rows
      .map((row) => row.map((value) => csvCell(typeof value === "number" ? String(value) : value)).join(","))
      .join("\r\n") + "\r\n"
  );
};

const money = (amounts: { currency: string; amount: number }[]) =>
  amounts.map(({ currency, amount }) => `${(amount / 100).toFixed(2)} ${currency}`).join("; ");

const getOverview = async (req: Request, res: Response) => {
  res.json(await overview(rangeOf(req), timeZoneOf(req)));
};

const getUsers = async (req: Request, res: Response) => {
  res.json(await listUsers({ ...userOptions(req), page: pageOf(req) }));
};

const getUserDetails = async (req: Request, res: Response) => {
  const id = Number(req.params?.id);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw { status: 404, message: "There's no such user." };

  const user = await getUser(id, timeZoneOf(req));
  if (!user) throw { status: 404, message: "There's no such user." };

  res.json(user);
};

const getLinks = async (req: Request, res: Response) => {
  res.json(await listLinks({ ...linkOptions(req), page: pageOf(req) }));
};

const getLinksSummary = async (req: Request, res: Response) => {
  res.json(await linksSummary(timeZoneOf(req)));
};

const getPayments = async (req: Request, res: Response) => {
  res.json(await paymentsMetrics(rangeOf(req), timeZoneOf(req), pageOf(req)));
};

const getHealth = async (req: Request, res: Response) => {
  res.json(await healthMetrics(rangeOf(req)));
};

const exportUsers = async (req: Request, res: Response) => {
  const { users } = await listUsers({ ...userOptions(req), page: 1, limit: EXPORT_LIMIT });

  sendCsv(res, "weer-users.csv", [
    ["id", "name", "email", "sign_in", "username", "credits_left", "links_made", "live_links", "clicks_30_days", "paid", "credits_bought", "ai_connections", "joined"],
    ...users.map((user) => [
      user.id,
      user.name,
      user.email,
      [user.google && "google", user.emailLogin && "email"].filter(Boolean).join("+"),
      user.username,
      user.credits,
      user.linksMade,
      user.liveLinks,
      user.clicks30d,
      money(user.paid),
      user.creditsBought,
      user.aiConnections,
      new Date(user.createdAt).toISOString(),
    ]),
  ]);
};

const exportLinks = async (req: Request, res: Response) => {
  const { links, domain } = await listLinks({ ...linkOptions(req), page: 1, limit: EXPORT_LIMIT, withDays: false });

  sendCsv(res, "weer-links.csv", [
    ["id", "short_link", "destination", "type", "owner", "clicks", "qr_clicks", "created", "expires", "expired"],
    ...links.map((link) => [
      link.id,
      link.path ? `${domain}/${link.path}` : null,
      link.realUrl,
      link.type,
      "email" in link.owner ? link.owner.email ?? null : `anonymous ${link.owner.ip ?? ""}`.trim(),
      link.clicks,
      link.qrClicks,
      new Date(link.createdAt).toISOString(),
      link.expiresAt ? new Date(link.expiresAt).toISOString() : null,
      link.expired,
    ]),
  ]);
};

export default {
  aiDashboardMetrics,
  getOverview,
  getUsers,
  getUserDetails,
  getLinks,
  getLinksSummary,
  getPayments,
  getHealth,
  exportUsers,
  exportLinks,
};
