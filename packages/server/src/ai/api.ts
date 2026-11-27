import { AsyncLocalStorage } from "node:async_hooks";

export interface ToolContext {
  apiUrl: string;
  apiKey: string;
  scopes: string[];
  userId: number;
  apiKeyId: number;
  client: string | null;
}

// The request's context for the tools, since the MCP SDK can't pass it to them as an argument
export const toolContext = new AsyncLocalStorage<ToolContext>();

export interface ApiResponse<T> {
  ok: boolean;
  status: number;
  data: T;
}

// Call weer's own API, so the middlewares of the route apply to the tools too
export async function callApi<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<ApiResponse<T>> {
  const ctx = toolContext.getStore();
  if (!ctx) throw new Error("callApi was called outside a tool context");

  const headers: Record<string, string> = {
    Authorization: `Bearer ${ctx.apiKey}`,
  };

  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(ctx.apiUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}
