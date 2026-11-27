import { pool } from "../database/index.js";

export const AUDIT_LOG_DAYS = 90;
const BATCH = 5000;

async function deleteInBatches(sql: string) {
  let deleted = 0;

  for (;;) {
    const result = await pool.query(sql);
    deleted += result.rowCount ?? 0;
    if ((result.rowCount ?? 0) < BATCH) return deleted;
  }
}

export async function cleanUpAiData() {
  const auditEntries = await deleteInBatches(
    `DELETE FROM ai_audit_log WHERE id IN (
       SELECT id FROM ai_audit_log
       WHERE created_at < NOW() - make_interval(days => ${AUDIT_LOG_DAYS})
       LIMIT ${BATCH}
     )`
  );

  const abandonedConsents = await deleteInBatches(
    `DELETE FROM api_keys WHERE id IN (
       SELECT id FROM api_keys
       WHERE key_hash IS NULL AND created_at < NOW() - INTERVAL '1 day'
       LIMIT ${BATCH}
     )`
  );

  return { auditEntries, abandonedConsents };
}
