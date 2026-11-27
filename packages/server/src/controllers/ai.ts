import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { DB } from "../database/index.js";
import type { IApiKey } from "../database/types.js";
import { generateApiKey, SCOPES } from "../lib/api-keys.js";
import { tools } from "../ai/tools.js";

const MAX_KEYS = 10;

const CHANGE_TOOLS = tools.filter((tool) => !tool.readOnly).map((tool) => tool.name);

const listKeys = async (req: Request, res: Response) => {
  const keys = await DB.findMany<IApiKey & { changes: number; reads: number; errors: number }>(
    `SELECT api_keys.id, api_keys.name, api_keys.key_prefix, api_keys.scopes, api_keys.client_id,
            api_keys.last_used_at, api_keys.created_at, activity.changes, activity.reads, activity.errors
     FROM api_keys
     CROSS JOIN LATERAL (
       SELECT COUNT(*) FILTER (WHERE NOT is_error AND tool = ANY($2))::int AS changes,
              COUNT(*) FILTER (WHERE NOT is_error AND tool <> ALL($2))::int AS reads,
              COUNT(*) FILTER (WHERE is_error)::int AS errors
       FROM ai_audit_log
       WHERE ai_audit_log.api_key_id = api_keys.id AND ai_audit_log.created_at > NOW() - INTERVAL '7 days'
     ) AS activity
     WHERE api_keys.user_id = $1 AND api_keys.revoked_at IS NULL AND api_keys.key_hash IS NOT NULL
     ORDER BY api_keys.created_at DESC, api_keys.id DESC`,
    [req.user.id, CHANGE_TOOLS]
  );

  res.json({ keys });
};

const keyActivity = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw { status: 404, message: "No such key." };

  const key = await DB.find<{ id: number }>(
    "SELECT id FROM api_keys WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
    [id, req.user.id]
  );
  if (!key) throw { status: 404, message: "No such key." };

  const activity = await DB.findMany<{ id: string; tool: string; is_error: boolean; summary: string; created_at: Date }>(
    `SELECT id, tool, is_error, split_part(result, E'\\n', 1) AS summary, created_at
     FROM ai_audit_log
     WHERE api_key_id = $1 AND (is_error OR tool = ANY($2))
     ORDER BY created_at DESC, id DESC
     LIMIT 10`,
    [id, CHANGE_TOOLS]
  );

  res.json({ activity });
};

// The only time the key is sent back, only its hash is saved
const createKey = async (
  req: Request<{ name?: string; scopes?: string[] }>,
  res: Response
) => {
  const name = req.body?.name?.trim() ?? "";
  const scopes = req.body?.scopes ?? [];

  if (name.length < 1 || name.length > 100) {
    throw { status: 400, message: "Give the key a name of 1 to 100 characters." };
  }

  if (
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    !scopes.every((scope) => SCOPES.includes(scope))
  ) {
    throw { status: 400, message: `Pick at least one scope: ${SCOPES.join(", ")}.` };
  }

  const active = await DB.find<{ count: string }>(
    "SELECT COUNT(*) FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL AND client_id IS NULL",
    [req.user.id]
  );

  if (Number(active?.count) >= MAX_KEYS) {
    throw { status: 400, message: `You can have up to ${MAX_KEYS} keys. Revoke one first.` };
  }

  const { key, hash, prefix } = generateApiKey();

  const row = await DB.insert<IApiKey>("api_keys", {
    user_id: req.user.id,
    name,
    key_hash: hash,
    key_prefix: prefix,
    scopes: [...new Set(scopes)],
  });

  res.status(201).json({
    key,
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    scopes: row.scopes,
    created_at: row.created_at,
  });
};

const revokeKey = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw { status: 404, message: "No such key." };

  const rows = await DB.query(
    `UPDATE api_keys SET revoked_at = NOW()
     WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id`,
    [id, req.user.id]
  );

  if (rows.length === 0) throw { status: 404, message: "No such key." };

  res.json({ revoked: id });
};

export default { listKeys, keyActivity, createKey, revokeKey };
