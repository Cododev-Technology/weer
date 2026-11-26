import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import moxios from "moxios";

import Consent from "../Consent";
import { AuthProvider } from "../../AuthContext";
import { ModalProvider } from "../../ModalContext";

const QUERY =
  "?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Fmetadata&state=xyz&scope=links%3Aread%20links%3Awrite";

beforeEach(() => {
  moxios.install();
  window.history.pushState({}, "", `/oauth/authorize${QUERY}`);
});

afterEach(() => {
  moxios.uninstall();
  window.history.pushState({}, "", "/");
});

const respondTo = async (method, url, response, status = 200) => {
  await waitFor(() => {
    const last = moxios.requests.mostRecent();
    expect(last && last.config.method === method && last.config.url === url).toBe(true);
  });
  const request = moxios.requests.mostRecent();
  await act(() => request.respondWith({ status, response }));
  return request;
};

const renderConsent = () =>
  render(
    <AuthProvider>
      <ModalProvider>
        <Consent />
      </ModalProvider>
    </AuthProvider>
  );

const signedIn = { isSignedIn: true, email: "joe@example.com", linkCredits: 25, usernames: [] };

describe("the OAuth consent page", () => {
  it("lets the user turn a scope off before allowing", async () => {
    renderConsent();
    await respondTo("get", "/auth/status", signedIn);
    const details = await respondTo("get", "/oauth/consent", {
      client: { name: "Claude", host: "claude.ai" },
      redirectHost: "claude.ai",
      scopes: ["links:read", "links:write"],
    });

    expect(details.config.params.client_id).toBe("https://claude.ai/metadata");
    expect(screen.getByText("Connect Claude to your account")).toBeInTheDocument();
    expect(screen.getByText("joe@example.com")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Create, change and delete links" }));
    fireEvent.click(screen.getByText("Allow"));

    await waitFor(() => expect(moxios.requests.mostRecent().config.method).toBe("post"));
    const body = JSON.parse(moxios.requests.mostRecent().config.data);
    expect(body).toMatchObject({ client_id: "https://claude.ai/metadata", state: "xyz", allow: true });
    expect(body.scopes).toEqual(["links:read"]);
  });

  it("shows why an app can't connect", async () => {
    renderConsent();
    await respondTo("get", "/auth/status", signedIn);
    await respondTo(
      "get",
      "/oauth/consent",
      { error: "redirect_uri isn't one of the client's redirect_uris." },
      400
    );

    expect(screen.getByText("This app can't connect to weer")).toBeInTheDocument();
    expect(screen.getByText(/redirect_uri isn't one of/)).toBeInTheDocument();
  });

  it("asks a logged out user to log in first", async () => {
    renderConsent();
    await respondTo("get", "/auth/status", { isSignedIn: false });

    expect(screen.getByText("Connect your AI app to weer")).toBeInTheDocument();
    expect(screen.getByText("Login")).toBeInTheDocument();
  });
});
