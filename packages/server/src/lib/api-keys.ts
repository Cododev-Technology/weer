import { randomBytes, createHash } from "node:crypto";
import { DB } from "../database/index.js";
import type { IApiKey } from "../database/types.js";

// These mean what a particular api key can do. For example, maybe a users want AI to be able to just read their links, but not create new ones.
export const SCOPES = ["links:read", "links:write", "analytics:read"];

// The keys are random, so unlike passwords a fast hash is enough
export const hashApiKey = (key: string) =>
  createHash("sha256").update(key).digest("hex");

export function generateApiKey() {
  const key = "weer_" + randomBytes(32).toString("base64url");
  return { key, hash: hashApiKey(key), prefix: key.slice(0, 12) };
}

export async function findApiKey(key: string) {
  if (!key.startsWith("weer_")) return null;

  const row = await DB.find<Pick<IApiKey, "id" | "user_id" | "scopes">>(
    `SELECT id, user_id, scopes FROM api_keys
     WHERE key_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`,
    [hashApiKey(key)]
  );

  if (row) {
    DB.query(
      `UPDATE api_keys SET last_used_at = NOW()
         WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')`,
      [row.id]
    ).catch(() => {});
  }

  return row;
}

export const hasScope = (scopes: string[], scope: string) =>
  scopes.includes(scope) ||
  (scope === "links:read" && scopes.includes("links:write"));

export function requiredScope(method: string, path: string): string | null {
  if (path === "/mcp") return "";
  if (method === "GET" && path === "/auth/status") return "links:read";
  if (path !== "/url" && !path.startsWith("/url/")) return null;
  if (/^\/url\/[^/]+\/(stats|analytics|views\/export)$/.test(path))
    return "analytics:read";
  return method === "GET" ? "links:read" : "links:write";
}
