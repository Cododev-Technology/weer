import type Anthropic from "@anthropic-ai/sdk";
import type { AgentTool } from "../src/ai/agent.js";

interface McpTool {
  name: string;
  description?: string;
  inputSchema: Anthropic.Tool.InputSchema;
}

interface McpToolResult {
  content: { type: string; text?: string }[];
  isError?: boolean;
}

const PROTOCOL_VERSION = "2026-07-28";

async function callMcp(
  baseUrl: string,
  apiKey: string,
  method: string,
  params: Record<string, unknown> = {}
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${apiKey}`,
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    "Mcp-Method": method,
  };
  if (typeof params.name === "string") headers["Mcp-Name"] = params.name;

  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": {
            name: "weer-evals",
            version: "1.0.0",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });

  if (!res.ok)
    throw new Error(
      `${method} failed with HTTP ${res.status}: ${await res.text()}`
    );

  const body = (await res.json()) as {
    result?: unknown;
    error?: { message: string };
  };
  if (body.error) throw new Error(`${method} failed: ${body.error.message}`);
  return body.result;
}

export async function weerTools(
  baseUrl: string,
  apiKey: string
): Promise<AgentTool[]> {
  const { tools } = (await callMcp(baseUrl, apiKey, "tools/list")) as {
    tools: McpTool[];
  };

  return tools.map((tool) => ({
    definition: {
      name: tool.name,
      description: tool.description ?? "",
      input_schema: tool.inputSchema,
    },
    async run(input) {
      const result = (await callMcp(baseUrl, apiKey, "tools/call", {
        name: tool.name,
        arguments: input,
      })) as McpToolResult;

      const text = result.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");

      return { text, isError: result.isError === true };
    },
  }));
}
