import type { CpeakRequest as Request } from "cpeak";
import { DB } from "../database/index.js";
import keys from "../config/keys.js";

export async function isAdmin(req: Request): Promise<boolean> {
  if (!req.user || req.apiKey || keys.adminEmails.length === 0) return false;

  const user = await DB.find<{ email: string }>("SELECT email FROM users WHERE id = $1", [req.user.id]);
  return !!user && keys.adminEmails.includes(user.email.toLowerCase());
}
