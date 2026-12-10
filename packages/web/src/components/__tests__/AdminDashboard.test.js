import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import moxios from "moxios";

import AdminDashboard from "../admin/AdminDashboard";

const day = (start, count) => ({ start, count });

const overview = {
  interval: "day",
  domain: "https://weer.pro",
  totals: {
    linksEver: 1284903,
    liveLinks: 412330,
    links: 21610,
    previousLinks: 19300,
    anonymousLinks: 7348,
    aiLinks: 1728,
    clicks: 2410000,
    previousClicks: 2310000,
    qrClicks: 430000,
    users: 18442,
    signups: 312,
    previousSignups: 290,
    payingUsers: 534,
    revenue: [{ currency: "USD", amount: 128400 }],
    purchases: 71,
    refunds: 2,
  },
  linksTimeline: [day("2026-12-09T00:00", 3000), day("2026-12-10T00:00", 3148)],
  signupsTimeline: [day("2026-12-09T00:00", 40), day("2026-12-10T00:00", 59)],
  byType: [{ type: "classic", count: 13180 }],
  topLinks: [
    {
      id: 7,
      realUrl: "https://producthunt.com/posts/weer",
      type: "custom",
      path: "launch-week",
      createdAt: "2026-12-03T10:00:00Z",
      expiresAt: null,
      expired: false,
      owner: { userId: 1187, email: "marcus@feldmedia.co" },
      clicks: 84210,
    },
  ],
  destinations: [{ host: "youtube.com", links: 2914, makers: 1200, allowlisted: true }],
  newestUsers: [
    { id: 5, name: "Priya Raman", email: "priya@example.com", google: true, links: 3, credits: 22, createdAt: "2026-12-10T10:00:00Z" },
  ],
};

const users = {
  page: 1,
  pageSize: 50,
  total: 1,
  counts: { all: 18442, paid: 534, out: 1206, username: 4871, ai: 692 },
  users: [
    {
      id: 1187,
      name: "Marcus Feld",
      email: "marcus@feldmedia.co",
      google: true,
      emailLogin: false,
      username: "marcus",
      credits: 4212,
      linksMade: 1904,
      liveLinks: 1377,
      clicks30d: 48930,
      paid: [{ currency: "USD", amount: 6498 }],
      creditsBought: 30000,
      aiConnections: 2,
      createdAt: "2026-03-14T10:00:00Z",
    },
  ],
};

const user = {
  id: 1187,
  name: "Marcus Feld",
  email: "marcus@feldmedia.co",
  google: true,
  emailLogin: false,
  verified: true,
  credits: 4212,
  linksMade: 1904,
  createdAt: "2026-03-14T10:00:00Z",
  lastLinkAt: "2026-12-10T08:00:00Z",
  lastAi: { client: "claude-ai", at: "2026-12-10T08:00:00Z" },
  usernames: [{ username: "marcus", active: true, createdAt: "2026-03-14T10:00:00Z", expiresAt: null }],
  liveLinks: 1377,
  liveByType: [{ type: "classic", count: 902 }],
  clicks: { total: 312000, last30Days: 48930 },
  payments: [{ paddleId: "txn_01", credits: 25000, amount: 4999, currency: "USD", refund: false, createdAt: "2026-11-28T10:00:00Z" }],
  connections: [{ name: "Claude", keyPrefix: "wr_k8f2", oauth: true, scopes: ["links:write"], lastUsedAt: null, createdAt: "2026-11-01T10:00:00Z" }],
  latestLinks: [],
  domain: "https://weer.pro",
};

const stub = (url, response) => moxios.stubRequest(url, { status: 200, response });

beforeEach(() => {
  moxios.install();
  document.body.innerHTML = '<div id="snackbar"></div>';
  window.history.replaceState({}, "", "/admin");
  stub(/^\/admin\/overview/, overview);
  stub(/^\/admin\/users(\?|$)/, users);
  stub(/^\/admin\/users\/1187/, user);
  stub(/^\/admin\/links\/summary/, { linksEver: 5, liveLinks: 4, today: 1, anonymous: 2, ultra: { inUse: 1, total: 1190 }, digit: { inUse: 3, total: 111000 } });
  stub(/^\/admin\/links(\?|$)/, { page: 1, pageSize: 50, total: 0, domain: "https://weer.pro", links: [] });
});

afterEach(() => {
  moxios.uninstall();
});

const lastRequestTo = (url) =>
  moxios.requests.__items.filter((request) => request.url.split("?")[0] === url).at(-1);

describe("the admin dashboard", () => {
  it("shows the overview of the range", async () => {
    render(<AdminDashboard />);

    expect(await screen.findByText("1.3M")).toBeInTheDocument();
    expect(lastRequestTo("/admin/overview").config.params).toMatchObject({ range: "7d" });
    expect(screen.getByText("weer.pro/launch-week")).toBeInTheDocument();
    expect(screen.getByText("youtube.com")).toBeInTheDocument();
    expect(screen.getByText("$1,284.00")).toBeInTheDocument();
  });

  it("opens a user from the overview, with their details", async () => {
    render(<AdminDashboard />);
    fireEvent.click(await screen.findByText("marcus@feldmedia.co"));

    expect(await screen.findByRole("complementary", { name: "User details" })).toBeInTheDocument();
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    expect(screen.getByText("48.9K in 30 days · 312K ever")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=users");
  });

  it("filters the users and links", async () => {
    window.history.replaceState({}, "", "/admin?tab=users");
    render(<AdminDashboard />);

    fireEvent.click(await screen.findByRole("button", { name: /Out of credits/ }));
    await waitFor(() => expect(lastRequestTo("/admin/users").config.params).toMatchObject({ filter: "out", page: 1 }));

    fireEvent.click(screen.getByRole("button", { name: "Links" }));
    fireEvent.click(await screen.findByRole("button", { name: "ultra" }));
    await waitFor(() => expect(lastRequestTo("/admin/links").config.params).toMatchObject({ type: "ultra" }));
    expect(screen.getByText("No links match.")).toBeInTheDocument();
  });
});
