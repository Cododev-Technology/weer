import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { DB } from "../database/index.js";
import type { IApiKey } from "../database/types.js";
import { generateApiKey, SCOPES } from "../lib/api-keys.js";

const MAX_KEYS = 10;

const listKeys = async (req: Request, res: Response) => {
  const keys = await DB.findMany<IApiKey>(
    `SELECT id, name, key_prefix, scopes, client_id, last_used_at, created_at FROM api_keys
     WHERE user_id = $1 AND revoked_at IS NULL AND key_hash IS NOT NULL
     ORDER BY created_at DESC, id DESC`,
    [req.user.id]
  );

  res.json({ keys });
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

export default { listKeys, createKey, revokeKey };
