import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import moxios from "moxios";

import AiModal from "../modals/AiModal";

const key = {
  id: 1,
  name: "Claude Code",
  key_prefix: "weer_Ab3xK9q",
  scopes: ["links:read", "links:write"],
  last_used_at: null,
  created_at: "2026-11-24T10:00:00Z",
};

beforeEach(() => {
  const root = document.createElement("div");
  root.id = "modal-root";
  document.body.appendChild(root);
  moxios.install();
});

afterEach(() => {
  moxios.uninstall();
  document.body.innerHTML = "";
});

const respondTo = async (method, url, response) => {
  await waitFor(() => {
    const last = moxios.requests.mostRecent();
    expect(last && last.config.method === method && last.config.url === url).toBe(true);
  });
  const request = moxios.requests.mostRecent();
  await act(() => request.respondWith({ status: 200, response }));
  return request;
};

describe("connecting to AI", () => {
  it("lists the keys of the user", async () => {
    render(<AiModal open onClose={() => {}} />);

    await respondTo("get", "/ai/keys", { keys: [key] });

    expect(screen.getByText("Claude Code", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("weer_Ab3xK9q…")).toBeInTheDocument();
    expect(screen.getByText(/never used/)).toBeInTheDocument();
  });

  it("shows the apps connected with OAuth next to the keys", async () => {
    render(<AiModal open onClose={() => {}} />);

    await respondTo("get", "/ai/keys", {
      keys: [{ ...key, id: 2, name: "Claude", key_prefix: "", client_id: "https://claude.ai/metadata" }],
    });

    expect(screen.getByText("Claude", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("connected app · claude.ai")).toBeInTheDocument();
  });

  it("shows how to connect each kind of app, without a key for Claude", async () => {
    render(<AiModal open onClose={() => {}} />);
    await respondTo("get", "/ai/keys", { keys: [] });

    expect(screen.getByText(/add a custom connector/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Claude Code" }));
    expect(screen.getByText(/^claude mcp add --transport http weer .*\/mcp$/)).toBeInTheDocument();
    expect(screen.getByText(/No key needed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cursor & others" }));
    expect(screen.getByText("Create a key on the right")).toBeInTheDocument();
    expect(screen.queryByText(/No key needed/)).not.toBeInTheDocument();
  });

  it("keeps each key's activity hidden until it's opened", async () => {
    render(<AiModal open onClose={() => {}} />);
    await respondTo("get", "/ai/keys", { keys: [{ ...key, changes: 2, reads: 4, errors: 1 }] });

    const toggle = screen.getByRole("button", { name: /2 changes, 1 error in the last 7 days/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    await respondTo("get", "/ai/keys/1/activity", {
      activity: [
        {
          id: "7",
          tool: "create_link",
          is_error: false,
          summary: "Created https://weer.pro/launch-week → https://github.com/acme/launch (custom, permanent).",
          created_at: new Date().toISOString(),
        },
      ],
    });

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Created weer\.pro\/launch-week → github\.com\/acme\/launch/)).toBeInTheDocument();
  });

  it("creates a key and shows it once with the setup command", async () => {
    render(<AiModal open onClose={() => {}} />);
    await respondTo("get", "/ai/keys", { keys: [] });

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Cursor" } });
    fireEvent.click(screen.getByText("Create key"));

    const created = await respondTo("post", "/ai/keys", { key: "weer_full-secret-key" });
    expect(JSON.parse(created.config.data)).toEqual({
      name: "Cursor",
      scopes: ["links:read", "links:write", "analytics:read"],
    });

    await respondTo("get", "/ai/keys", { keys: [key] });

    expect(screen.getByText(/"Cursor" is ready/)).toBeInTheDocument();
    expect(
      screen.getByText(/claude mcp add --transport http weer .*\/mcp --header "Authorization: Bearer weer_full-secret-key"/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("Key only"));
    expect(screen.getByText("weer_full-secret-key")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Done"));
    expect(screen.queryByText(/weer_full-secret-key/)).not.toBeInTheDocument();
  });

  it("asks before revoking a key", async () => {
    render(<AiModal open onClose={() => {}} />);
    await respondTo("get", "/ai/keys", { keys: [key] });

    fireEvent.click(screen.getByText("Revoke"));
    expect(moxios.requests.mostRecent().config.method).toBe("get");

    fireEvent.click(screen.getByText("Yes, revoke"));
    await respondTo("delete", "/ai/keys/1", { revoked: 1 });
    await respondTo("get", "/ai/keys", { keys: [] });

    expect(
      screen.getByText("You don't have any keys or connected apps yet.")
    ).toBeInTheDocument();
  });
});
