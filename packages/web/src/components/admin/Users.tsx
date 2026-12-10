import React, { FC, useEffect, useState } from "react";
import axios from "axios";

import { formatNumber, timeZone } from "../../lib/stats";
import lib from "../../lib";
import UserPanel from "./UserPanel";
import { Amount, Chips, Loading, Pager, moneyList, shortDate, useDebounced } from "./shared";

type Filter = "all" | "paid" | "out" | "username" | "ai";
type Sort = "joined" | "links" | "credits" | "bought";

interface UserRow {
  id: number;
  name: string | null;
  email: string;
  google: boolean;
  emailLogin: boolean;
  username: string | null;
  credits: number;
  linksMade: number;
  liveLinks: number;
  clicks30d: number;
  paid: Amount[];
  creditsBought: number;
  aiConnections: number;
  createdAt: string;
}

interface UsersData {
  page: number;
  pageSize: number;
  total: number;
  counts: Record<Filter, number>;
  users: UserRow[];
}

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "out", label: "Out of credits" },
  { value: "username", label: "Has a username" },
  { value: "ai", label: "AI connected" },
];

const SortHeader: FC<{ sort: Sort; current: Sort; onSort: (sort: Sort) => void; children: React.ReactNode }> = ({
  sort,
  current,
  onSort,
  children,
}) => (
  <th className="ai-dashboard__num" aria-sort={sort === current ? "descending" : "none"}>
    <button type="button" className={"button-reset admin__sort" + (sort === current ? " admin__sort--on" : "")} onClick={() => onSort(sort)}>
      {children}
      {sort === current && <i className="fa-solid fa-arrow-down"></i>}
    </button>
  </th>
);

const Users: FC<{
  selectedUser: number | null;
  onSelectUser: (id: number | null) => void;
  onSearchLinks: (search: string) => void;
}> = ({ selectedUser, onSelectUser, onSearchLinks }) => {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("joined");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<UsersData | null>(null);
  const [failed, setFailed] = useState(false);
  const query = useDebounced(search.trim());

  useEffect(() => setPage(1), [query, filter, sort]);

  useEffect(() => {
    let current = true;
    axios
      .get<UsersData>("/admin/users", { params: { search: query || undefined, filter, sort, page } })
      .then((res) => current && setData(res.data))
      .catch((error) => {
        setFailed(true);
        lib.handleErr(error);
      });
    return () => {
      current = false;
    };
  }, [query, filter, sort, page]);

  const exportUrl = `/admin/export/users?${new URLSearchParams({ ...(query ? { search: query } : {}), filter, sort, tz: timeZone() })}`;

  return (
    <>
      <div className="admin__toolbar">
        <label className="admin__search">
          <i className="fa-solid fa-magnifying-glass"></i>
          <input
            type="search"
            placeholder="Search email, name, username or user id"
            aria-label="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Chips
          label="Show"
          options={FILTERS.map((option) => ({ ...option, count: data?.counts[option.value] }))}
          value={filter}
          onChange={setFilter}
        />
        <a className="admin__button" href={exportUrl}>
          <i className="fa-solid fa-download"></i> CSV
        </a>
      </div>

      <div className={selectedUser ? "admin__with-panel" : ""}>
        <section className="ai-dashboard__card admin__table-card">
          {!data ? (
            <Loading failed={failed} />
          ) : (
            <>
              <div className="admin__scroll">
                <table className="ai-dashboard__table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Sign-in</th>
                      <th>Username</th>
                      <SortHeader sort="credits" current={sort} onSort={setSort}>
                        Credits left
                      </SortHeader>
                      <SortHeader sort="links" current={sort} onSort={setSort}>
                        Links made
                      </SortHeader>
                      <th className="ai-dashboard__num">Live</th>
                      <th className="ai-dashboard__num">Clicks 30d</th>
                      <SortHeader sort="bought" current={sort} onSort={setSort}>
                        Paid
                      </SortHeader>
                      <th>AI</th>
                      <SortHeader sort="joined" current={sort} onSort={setSort}>
                        Joined
                      </SortHeader>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((user) => (
                      <tr
                        key={user.id}
                        className={"admin__row-link" + (user.id === selectedUser ? " admin__row--selected" : "")}
                        onClick={() => onSelectUser(user.id)}
                      >
                        <td>
                          <button type="button" className="button-reset admin__name" onClick={() => onSelectUser(user.id)}>
                            {user.name || user.email}
                          </button>
                          <span className="admin__dest">{user.email}</span>
                        </td>
                        <td className="admin__icons">
                          {user.google && <i className="fa-brands fa-google" title="Google"></i>}
                          {user.emailLogin && <i className="fa-regular fa-envelope" title="Email and password"></i>}
                        </td>
                        <td>{user.username ? <span className="admin__code">{user.username}</span> : <span className="admin__muted">—</span>}</td>
                        <td className={`ai-dashboard__num ${user.credits < 1 ? "admin__bad" : user.credits < 25 ? "admin__warn" : ""}`}>
                          <strong>{user.credits.toLocaleString("en")}</strong>
                        </td>
                        <td className="ai-dashboard__num">{user.linksMade.toLocaleString("en")}</td>
                        <td className="ai-dashboard__num">{user.liveLinks.toLocaleString("en")}</td>
                        <td className="ai-dashboard__num">{formatNumber(user.clicks30d)}</td>
                        <td className="ai-dashboard__num">{moneyList(user.paid)}</td>
                        <td>
                          {user.aiConnections ? (
                            <span className="admin__ai">
                              <i className="fa-solid fa-robot"></i> {user.aiConnections}
                            </span>
                          ) : (
                            <span className="admin__muted">—</span>
                          )}
                        </td>
                        <td className="admin__nowrap">{shortDate(user.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.users.length === 0 && <p className="ai-dashboard__note">No users match.</p>}
              <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
            </>
          )}
        </section>

        {selectedUser && <UserPanel userId={selectedUser} onClose={() => onSelectUser(null)} onSearchLinks={onSearchLinks} />}
      </div>
    </>
  );
};

export default Users;
