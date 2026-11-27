import { log } from "cpeak";
import { DB } from "../database/index.js";
import type { IAiAuditLog } from "../database/types.js";
import { toolContext } from "./api.js";
import type { ToolResult, WeerTool } from "./tools.js";

export async function runAndAudit(
  tool: WeerTool,
  input: Record<string, unknown>
): Promise<ToolResult> {
  const started = Date.now();
  let result: ToolResult;

  try {
    result = await tool.run(input);
  } catch (error) {
    log(error);
    result = {
      text: "Something went wrong on weer's side. Try again in a moment.",
      isError: true,
    };
  }

  const ctx = toolContext.getStore()!;

  try {
    await DB.insert<IAiAuditLog>("ai_audit_log", {
      user_id: ctx.userId,
      api_key_id: ctx.apiKeyId,
      client: ctx.client,
      tool: tool.name,
      arguments: JSON.stringify(input) as any,
      is_error: result.isError === true,
      result: result.text.slice(0, 1000),
      duration_ms: Date.now() - started,
    });
  } catch (error) {
    log(error);
  }

  return result;
}
