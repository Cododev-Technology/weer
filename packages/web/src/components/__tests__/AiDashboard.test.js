import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import moxios from "moxios";

import AiDashboard from "../AiDashboard";

const metrics = {
  interval: "day",
  totals: {
    calls: 1211,
    errorRate: 0.021,
    changes: 297,
    users: 37,
    p95: 640,
    previousCalls: 1026,
    previousUsers: 32,
    connections: 52,
  },
  timeline: [{ start: "2026-11-27T00:00", calls: 177, errors: 3, errorRate: 0.017 }],
  tools: [
    { tool: "list_links", calls: 512, errorRate: 0.004, p50: 48, p95: 120 },
    { tool: "create_link", calls: 214, errorRate: 0.047, p50: 210, p95: 640 },
  ],
  clients: [{ client: "claude-code 2.1.3", calls: 612, errorRate: 0.016 }],
  topErrors: [
    {
      message: 'The code "…" is already taken, so nothing was created.',
      count: 6,
      tools: ["create_link"],
      lastSeen: "2026-11-27T10:00:00Z",
      example: {
        tool: "create_link",
        arguments: { url: "https://github.com/acme/launch", type: "custom", code: "promo" },
        result: 'The code "promo" is already taken, so nothing was created. Try another code.',
      },
    },
  ],
};

beforeEach(() => {
  moxios.install();
  document.body.innerHTML = '<div id="snackbar"></div>';
  Object.assign(navigator, { clipboard: { writeText: jest.fn().mockResolvedValue(undefined) } });
});

afterEach(() => {
  moxios.uninstall();
});

const respond = async (response) => {
  await waitFor(() => expect(moxios.requests.mostRecent()).toBeTruthy());
  const request = moxios.requests.mostRecent();
  await act(() => request.respondWith({ status: 200, response }));
  return request;
};

describe("the AI dashboard", () => {
  it("shows the totals, the health of each tool and the top errors", async () => {
    render(<AiDashboard />);
    const request = await respond(metrics);

    expect(request.config.params).toMatchObject({ range: "7d", evals: "hide" });
    expect(screen.getByText("1,211")).toBeInTheDocument();
    expect(screen.getByText("+18% vs the previous 7 days")).toBeInTheDocument();
    expect(screen.getByText("2.1%")).toBeInTheDocument();
    expect(screen.getByText("create_link")).toBeInTheDocument();
    expect(screen.getAllByText("Warning").length).toBe(2);
    expect(screen.getByText('The code "…" is already taken, so nothing was created.')).toBeInTheDocument();
  });

  it("loads the range the admin picks", async () => {
    render(<AiDashboard />);
    await respond(metrics);

    fireEvent.click(screen.getByRole("button", { name: "30d" }));
    const request = await respond(metrics);

    expect(request.config.params).toMatchObject({ range: "30d" });
  });

  it("copies a top error as a draft eval case", async () => {
    render(<AiDashboard />);
    await respond(metrics);

    fireEvent.click(screen.getByRole("button", { name: /Copy as eval case/ }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const draft = navigator.clipboard.writeText.mock.calls[0][0];
    expect(draft).toContain('// From production: create_link {"url":"https://github.com/acme/launch","type":"custom","code":"promo"}');
    expect(draft).toContain('category: "create"');
    expect(draft).toContain('prompt: ""');
  });
});
