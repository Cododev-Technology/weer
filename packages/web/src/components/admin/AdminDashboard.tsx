import React, { FC, useState } from "react";

import Overview from "./Overview";
import Users from "./Users";
import Links from "./Links";
import Payments from "./Payments";
import Health from "./Health";
import { RANGES, Range } from "./shared";

type Tab = "overview" | "users" | "links" | "payments" | "health";

const TABS: { value: Tab; label: string; ranged: boolean }[] = [
  { value: "overview", label: "Overview", ranged: true },
  { value: "users", label: "Users", ranged: false },
  { value: "links", label: "Links", ranged: false },
  { value: "payments", label: "Payments", ranged: true },
  { value: "health", label: "Abuse & health", ranged: true },
];

const tabFromUrl = (): Tab => {
  const tab = new URLSearchParams(window.location.search).get("tab");
  return TABS.find((t) => t.value === tab)?.value ?? "overview";
};

const AdminDashboard: FC = () => {
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  const [range, setRange] = useState<Range>("7d");
  const [selectedUser, setSelectedUser] = useState<number | null>(null);
  const [linkSearch, setLinkSearch] = useState("");

  const show = (next: Tab) => {
    setTab(next);
    window.history.replaceState({}, "", next === "overview" ? "/admin" : `/admin?tab=${next}`);
  };

  const openUser = (id: number) => {
    setSelectedUser(id);
    show("users");
  };

  const searchLinks = (search: string) => {
    setLinkSearch(search);
    show("links");
  };

  const ranged = TABS.find((t) => t.value === tab)!.ranged;

  return (
    <div className="ai-dashboard admin">
      <div className="ai-dashboard__head">
        <div>
          <h1>Admin</h1>
          <p className="ai-dashboard__sub">Read-only · times in {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
        </div>
        {ranged && (
          <div className="ai-dashboard__range" role="group" aria-label="Time range">
            {RANGES.map((option) => (
              <button
                key={option.value}
                type="button"
                className="button-reset"
                aria-pressed={range === option.value}
                onClick={() => setRange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <nav className="admin__tabs" aria-label="Admin sections">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            className="button-reset admin__tab"
            aria-current={tab === t.value ? "page" : undefined}
            onClick={() => show(t.value)}
          >
            {t.label}
          </button>
        ))}
        <a className="admin__tab admin__tab--right" href="/admin/ai">
          AI activity <i className="fa-solid fa-arrow-right"></i>
        </a>
      </nav>

      {tab === "overview" && <Overview range={range} onOpenUser={openUser} />}
      {tab === "users" && <Users selectedUser={selectedUser} onSelectUser={setSelectedUser} onSearchLinks={searchLinks} />}
      {tab === "links" && <Links initialSearch={linkSearch} onOpenUser={openUser} />}
      {tab === "payments" && <Payments range={range} onOpenUser={openUser} />}
      {tab === "health" && <Health range={range} onSearchLinks={searchLinks} />}
    </div>
  );
};

export default AdminDashboard;
