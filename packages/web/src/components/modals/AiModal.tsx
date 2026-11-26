import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { Modal, Input, Button, ButtonIcon } from "@weer/reusable";
import dom from "../../lib/dom";
import lib from "../../lib";

interface AiModalProps {
  open: boolean;
  onClose: () => void;
}

interface ApiKey {
  id: number;
  name: string;
  key_prefix: string;
  scopes: string[];
  client_id: string | null;
  last_used_at: string | null;
  created_at: string;
}

type SetupTab = "claudeCode" | "cursor" | "key";

const SCOPES = [
  { value: "links:read", label: "See your links", pill: "links", color: "read" },
  {
    value: "links:write",
    label: "Create, change and delete links",
    note: "uses credits",
    pill: "change links",
    color: "write",
  },
  {
    value: "analytics:read",
    label: "See your links' analytics",
    pill: "analytics",
    color: "analytics",
  },
];

const EXAMPLES = ["Is weer.pro/launch-day free?", "How did my links do this week?"];

const SETUP_TABS: { value: SetupTab; label: string }[] = [
  { value: "claudeCode", label: "Claude Code" },
  { value: "cursor", label: "Cursor" },
  { value: "key", label: "Key only" },
];

const WEEK = 7 * 24 * 60 * 60 * 1000;

const timeAgo = (date: string) => {
  const minutes = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
};

const CopyButton: FC<{ text: string }> = ({ text }) => {
  const [tooltip, setTooltip] = useState("Copy");

  return (
    <ButtonIcon
      color="default"
      outlined
      size="small"
      icon="fa-regular fa-copy"
      tooltipText={tooltip}
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setTooltip("Copied!");
      }}
      onMouseLeave={() => setTooltip("Copy")}
    />
  );
};

const AiModal: FC<AiModalProps> = (props) => {
  const mcpUrl = `${window.location.origin}/mcp`;

  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState(SCOPES.map((scope) => scope.value));
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<{ name: string; key: string } | null>(null);
  const [setupTab, setSetupTab] = useState<SetupTab>("claudeCode");
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null);

  const loadKeys = async () => {
    try {
      const { data } = await axios.get<{ keys: ApiKey[] }>("/ai/keys");
      setKeys(data.keys);
    } catch (error: any) {
      lib.handleErr(error);
    }
  };

  useEffect(() => {
    if (props.open) loadKeys();
  }, [props.open]);

  const toggleScope = (value: string) => {
    setScopes((current) =>
      current.includes(value)
        ? current.filter((scope) => scope !== value)
        : [...current, value]
    );
  };

  const onCreate = async () => {
    setCreating(true);
    try {
      const { data } = await axios.post<{ key: string }>("/ai/keys", {
        name,
        scopes,
      });
      setNewKey({ name: name.trim(), key: data.key });
      setSetupTab("claudeCode");
      setName("");
      await loadKeys();
    } catch (error: any) {
      lib.handleErr(error);
    }
    setCreating(false);
  };

  const onRevoke = async (key: ApiKey) => {
    try {
      await axios.delete(`/ai/keys/${key.id}`);
      setConfirmRevoke(null);
      dom.message(
        key.client_id ? `${key.name} has been disconnected.` : "The key has been revoked.",
        "success"
      );
      await loadKeys();
    } catch (error: any) {
      lib.handleErr(error);
    }
  };

  const setupText = (key: string) => {
    if (setupTab === "key") return key;
    if (setupTab === "cursor") {
      return JSON.stringify(
        {
          mcpServers: {
            weer: { url: mcpUrl, headers: { Authorization: `Bearer ${key}` } },
          },
        },
        null,
        2
      );
    }
    return `claude mcp add --transport http weer ${mcpUrl} --header "Authorization: Bearer ${key}"`;
  };

  const steps = [
    "Create a key on the right",
    "Paste the command into Claude Code or Cursor",
    "Ask about your links in plain words",
  ];

  return (
    <Modal open={props.open} onClose={props.onClose} header="Connect to AI" type="wide">
      <div className="ai-modal">
        <div className="ai-modal__info">
          <h4 className="ai-modal__heading">How it works</h4>
          <ol className="ai-modal__steps">
            {steps.map((step, index) => {
              const done = index === 0 && newKey !== null;
              const current = index === 1 && newKey !== null;
              return (
                <li
                  key={step}
                  className={
                    (done ? "ai-modal__step--done" : "") +
                    (current ? "ai-modal__step--current" : "")
                  }
                >
                  <span className="ai-modal__step-number">
                    {done ? <i className="fa-solid fa-check"></i> : index + 1}
                  </span>
                  {step}
                </li>
              );
            })}
          </ol>

          <h4 className="ai-modal__heading">Connector URL</h4>
          <div className="ai-modal__code">
            <code>{mcpUrl}</code>
            <CopyButton text={mcpUrl} />
          </div>
          <p className="ai-modal__hint">
            For Claude on the web, desktop or phone, add this URL as a custom connector under
            Connectors and sign in to weer. No key needed.
          </p>

          <h4 className="ai-modal__heading">Try asking</h4>
          {EXAMPLES.map((example) => (
            <div className="ai-modal__example" key={example}>
              <i className="fa-regular fa-comment"></i>
              {example}
            </div>
          ))}
        </div>

        <div className="ai-modal__main">
          {newKey ? (
            <>
              <div className="ai-modal__ready">
                <i className="fa-solid fa-circle-check"></i>"{newKey.name}" is ready. Copy
                it now, it won't be shown again.
              </div>

              <div className="ai-modal__tabs">
                {SETUP_TABS.map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    className={
                      "button-reset ai-modal__tab" +
                      (setupTab === tab.value ? " ai-modal__tab--active" : "")
                    }
                    onClick={() => setSetupTab(tab.value)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="ai-modal__code ai-modal__code--dark">
                <pre>{setupText(newKey.key)}</pre>
                <CopyButton text={setupText(newKey.key)} />
              </div>

              <div className="ai-modal__actions">
                <Button color="default" outlined size="small" onClick={() => setNewKey(null)}>
                  Done
                </Button>
              </div>
            </>
          ) : (
            <>
              <h4 className="ai-modal__heading">Your keys and apps</h4>
              {keys && keys.length === 0 && (
                <p className="ai-modal__empty">You don't have any keys or connected apps yet.</p>
              )}
              {keys?.map((key) => (
                <div className="ai-modal__key" key={key.id}>
                  <span
                    className={
                      "ai-modal__dot" +
                      (key.last_used_at &&
                      Date.now() - new Date(key.last_used_at).getTime() < WEEK
                        ? " ai-modal__dot--active"
                        : "")
                    }
                  ></span>
                  <div>
                    <strong>{key.name}</strong>
                    <span className="ai-modal__prefix">
                      {key.client_id
                        ? `connected app · ${new URL(key.client_id).host}`
                        : `${key.key_prefix}…`}
                    </span>
                    <div className="ai-modal__meta">
                      {SCOPES.filter((scope) => key.scopes.includes(scope.value)).map(
                        (scope) => (
                          <span
                            key={scope.value}
                            className={`ai-modal__pill ai-modal__pill--${scope.color}`}
                          >
                            {scope.pill}
                          </span>
                        )
                      )}
                      <span>
                        ·{" "}
                        {key.last_used_at
                          ? `used ${timeAgo(key.last_used_at)}`
                          : "never used"}
                      </span>
                    </div>
                  </div>
                  {confirmRevoke === key.id ? (
                    <button
                      type="button"
                      className="button-reset ai-modal__revoke ai-modal__revoke--confirm"
                      onClick={() => onRevoke(key)}
                    >
                      Yes, revoke
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="button-reset ai-modal__revoke"
                      onClick={() => setConfirmRevoke(key.id)}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}

              <h4 className="ai-modal__heading">New key</h4>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onCreate();
                }}
              >
                <div className="form-group u-margin-top-0">
                  <Input label="Key name" id="ai-key-name" value={name} onChange={setName} />
                </div>

                <div className="ai-modal__scopes">
                  {SCOPES.map((scope) => (
                    <label className="ai-modal__scope" key={scope.value}>
                      <input
                        type="checkbox"
                        checked={scopes.includes(scope.value)}
                        onChange={() => toggleScope(scope.value)}
                      />
                      {scope.label}
                      {scope.note && <span className="ai-modal__note">({scope.note})</span>}
                    </label>
                  ))}
                </div>

                <div className="ai-modal__actions">
                  <Button type="submit" color="blue" size="small" loading={creating}>
                    Create key
                  </Button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default AiModal;
