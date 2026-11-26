import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { tools } from "./tools.js";
import { toolContext } from "./api.js";
import { runAndAudit } from "./audit.js";
import { hasScope } from "../lib/api-keys.js";

// A new McpServer for every request, answering both the 2025-11-25 and 2026-07-28 protocols
const mcpHandler = createMcpHandler(
  () => {
    const server = new McpServer(
      { name: "weer", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );

    const { scopes } = toolContext.getStore()!;

    for (const tool of tools.filter((tool) => hasScope(scopes, tool.scope))) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          annotations: {
            readOnlyHint: tool.readOnly,
            destructiveHint: tool.destructive,
          },
        },
        async (input) => {
          const result = await runAndAudit(tool, input);
          return {
            content: [{ type: "text", text: result.text }],
            isError: result.isError,
          };
        }
      );
    }

    return server;
  },
  { responseMode: "json" }
);

const nodeHandler = toNodeHandler(mcpHandler);

export const handleMcp = (req: Request, res: Response) =>
  toolContext.run(
    {
      apiUrl: `http://127.0.0.1:${req.socket.localPort}`,
      apiKey: req.apiKey.token,
      scopes: req.apiKey.scopes,
      userId: req.user.id,
      apiKeyId: req.apiKey.id,
    },
    () => nodeHandler(req, res, req.body)
  );
