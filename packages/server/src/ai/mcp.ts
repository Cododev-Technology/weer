import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { tools } from "./tools.js";
import { toolContext } from "./api.js";
import { runAndAudit } from "./audit.js";
import { hasScope } from "../lib/api-keys.js";

export const INSTRUCTIONS = [
  "weer is a URL shortener. These tools work on the signed-in user's own weer account: their short links, the click stats of those links, and the account.",
  "Creating a link uses 1 credit (custom and affix links use 2), and changing a link's destination or code uses 1. get_account shows how many credits are left.",
  "Link types: classic (6 random characters, permanent), custom (weer.pro/<code>, permanent), affix (weer.pro/<username>/<code>, needs a username, permanent), digit (3 to 5 digits, expires after 2 hours) and ultra (1 or 2 characters, expires after 30 minutes).",
  "Before creating a digit or ultra link for anything people will use later (a podcast, a printed flyer, a post), tell the user it expires and offer a permanent type.",
  "update_link_destination and change_link_type only work on links that already exist; to make a new link, use create_link.",
  "Deleting a link can't be undone and deletes its stats too. Deleting one specific link the user named is fine. Before deleting more than one link, list the links and ask the user to confirm, even when they asked to delete them all.",
  "Stats leave out bots and link previews, and never identify visitors.",
].join(" ");

// A new McpServer for every request, answering both the 2025-11-25 and 2026-07-28 protocols
const mcpHandler = createMcpHandler(
  () => {
    const server = new McpServer(
      { name: "weer", version: "1.0.0" },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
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
            title: tool.title,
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

function clientOf(req: Request): string | null {
  const info = req.body?.params?._meta?.["io.modelcontextprotocol/clientInfo"];
  if (typeof info?.name === "string") {
    return `${info.name} ${typeof info.version === "string" ? info.version : ""}`.trim().slice(0, 200);
  }

  const userAgent = req.headers["user-agent"];
  return userAgent ? userAgent.slice(0, 200) : null;
}

export const handleMcp = (req: Request, res: Response) =>
  toolContext.run(
    {
      apiUrl: `http://127.0.0.1:${req.socket.localPort}`,
      apiKey: req.apiKey.token,
      scopes: req.apiKey.scopes,
      userId: req.user.id,
      apiKeyId: req.apiKey.id,
      client: clientOf(req),
    },
    () => nodeHandler(req, res, req.body)
  );
