import request from "supertest";
import app from "./target.js";
import { createUser } from "./factories/user.js";

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

export async function createApiKey(scopes = ["links:read"], email = "user@example.com") {
  const agent = request.agent(app);
  const user = await createUser(agent, email);
  const res = await agent.post("/ai/keys").send({ name: "Test", scopes });
  return { agent, user, id: res.body.id as number, key: res.body.key as string };
}

export function mcp(key: string | null, method: string, params: Record<string, unknown> = {}) {
  const req = request(app)
    .post("/mcp")
    .set("Accept", "application/json, text/event-stream")
    .set("MCP-Protocol-Version", "2026-07-28")
    .set("Mcp-Method", method);

  if (typeof params.name === "string") req.set("Mcp-Name", params.name);
  if (key) req.set("Authorization", `Bearer ${key}`);

  return req.send({
    jsonrpc: "2.0",
    id: 1,
    method,
    params: { ...params, _meta: META },
  });
}

export async function callTool(key: string, name: string, args: Record<string, unknown>) {
  const res = await mcp(key, "tools/call", { name, arguments: args });
  return {
    text: res.body.result.content[0].text as string,
    isError: res.body.result.isError === true,
  };
}
