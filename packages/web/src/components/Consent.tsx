import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { Button, Switch } from "@weer/reusable";
import { useAuth } from "../AuthContext";
import { useModal } from "../ModalContext";
import lib from "../lib";

interface ConsentDetails {
  client: { name: string; host: string };
  redirectHost: string;
  scopes: string[];
}

const SCOPES: Record<string, { label: string; description: string }> = {
  "links:read": {
    label: "See your links",
    description: "Where they point, their codes and when you made them",
  },
  "links:write": {
    label: "Create, change and delete links",
    description: "Each new link or change uses your credits",
  },
  "analytics:read": {
    label: "See your analytics",
    description: "Clicks, visitors, countries and devices",
  },
};

const params = () => Object.fromEntries(new URLSearchParams(window.location.search));

const isLocal = (host: string) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);

const Consent: FC = () => {
  const { loading, isSignedIn, email } = useAuth();
  const { openModal } = useModal();

  const [details, setDetails] = useState<ConsentDetails | null>(null);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [answering, setAnswering] = useState<"allow" | "deny" | null>(null);

  useEffect(() => {
    if (loading || !isSignedIn) return;

    axios
      .get<ConsentDetails>("/oauth/consent", { params: params() })
      .then(({ data }) => {
        setDetails(data);
        setAllowed(data.scopes);
      })
      .catch((e) => setError(e.response?.data?.error ?? "Something went wrong. Please try again."));
  }, [loading, isSignedIn]);

  const toggle = (scope: string, on: boolean) => {
    setAllowed((current) => (on ? [...current, scope] : current.filter((s) => s !== scope)));
  };

  const answer = async (allow: boolean) => {
    setAnswering(allow ? "allow" : "deny");
    try {
      const { data } = await axios.post<{ redirect: string }>("/oauth/consent", {
        ...params(),
        scopes: allowed,
        allow,
      });
      window.location.assign(data.redirect);
    } catch (e) {
      lib.handleErr(e);
      setAnswering(null);
    }
  };

  const renderBody = () => {
    if (loading) return null;

    if (!isSignedIn) {
      return (
        <div className="consent__message">
          <h1 className="consent__title">Connect your AI app to weer</h1>
          <p className="consent__subtitle">Log in to weer first. You'll come right back here.</p>
          <Button color="blue" block onClick={() => openModal("login")}>
            Login
          </Button>
        </div>
      );
    }

    if (error) {
      return (
        <div className="consent__message">
          <i className="fa-solid fa-circle-exclamation consent__error-icon"></i>
          <h1 className="consent__title">This app can't connect to weer</h1>
          <p className="consent__subtitle">{error}</p>
          <a href="/">Back to Weer</a>
        </div>
      );
    }

    if (!details) return null;

    const { client, redirectHost } = details;
    const local = isLocal(redirectHost);

    return (
      <>
        <h1 className="consent__title">Connect {client.name} to your account</h1>
        <p className="consent__subtitle">
          {client.name} from {client.host} is asking for access. Choose what it can do:
        </p>

        {details.scopes.map((scope) => (
          <div className="consent__scope" key={scope}>
            <div>
              <strong>{SCOPES[scope]?.label ?? scope}</strong>
              <span>{SCOPES[scope]?.description}</span>
            </div>
            <Switch
              label={SCOPES[scope]?.label ?? scope}
              checked={allowed.includes(scope)}
              disabled={answering !== null}
              onChange={(on) => toggle(scope, on)}
            />
          </div>
        ))}

        <div className="consent__warning">
          <i
            className={local ? "fa-solid fa-laptop" : "fa-solid fa-arrow-up-right-from-square"}
          ></i>
          {local ? (
            <span>
              You'll go back to <strong>{redirectHost}</strong>, an app on your own computer. Only
              allow it if you just started this from {client.name}.
            </span>
          ) : (
            <span>
              After you allow it, you'll go back to <strong>{redirectHost}</strong>. Only allow
              apps you trust.
            </span>
          )}
        </div>

        {!local && (
          <ul className="consent__next">
            <li>{client.name} can then use weer when you ask it about your links.</li>
            <li>It shows up under Connect to AI, where you can disconnect it.</li>
          </ul>
        )}

        <div className="consent__actions">
          <Button
            color="default"
            outlined
            loading={answering === "deny"}
            disabled={answering !== null}
            onClick={() => answer(false)}
          >
            Cancel
          </Button>
          <Button
            color="blue"
            loading={answering === "allow"}
            disabled={answering !== null || allowed.length === 0}
            onClick={() => answer(true)}
          >
            Allow
          </Button>
        </div>
      </>
    );
  };

  return (
    <div className="consent">
      <div className="consent__card">
        <div className="consent__header">
          <span className="consent__label">
            <i className="fa-solid fa-plug"></i>Connect an app
          </span>
          {isSignedIn && <span>{email}</span>}
        </div>
        <div className="consent__body">{renderBody()}</div>
      </div>
    </div>
  );
};

export default Consent;
