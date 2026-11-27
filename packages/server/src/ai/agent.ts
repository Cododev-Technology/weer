import Anthropic from "@anthropic-ai/sdk";

export interface AgentTool {
  definition: Anthropic.Tool;
  run(input: unknown): Promise<{ text: string; isError: boolean }>;
}

export interface AgentStep {
  tool: string;
  input: unknown;
  result: string;
  isError: boolean;
  durationMs: number;
}

export interface AgentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AgentRun {
  finalText: string;
  stopReason: string;
  servedModel: string;
  turns: number;
  steps: AgentStep[];
  usage: AgentUsage;
  messages: Anthropic.MessageParam[];
}

export interface AgentOptions {
  model: string;
  system: string;
  tools: AgentTool[];
  maxTurns?: number;
}

async function runTool(tools: AgentTool[], toolUse: Anthropic.ToolUseBlock) {
  const tool = tools.find((t) => t.definition.name === toolUse.name);
  if (!tool)
    return { text: `There's no tool called ${toolUse.name}.`, isError: true };

  try {
    return await tool.run(toolUse.input);
  } catch (error) {
    return {
      text: `The tool failed: ${(error as Error).message}`,
      isError: true,
    };
  }
}

async function timeTool(tools: AgentTool[], toolUse: Anthropic.ToolUseBlock) {
  const start = performance.now();
  const outcome = await runTool(tools, toolUse);
  return { ...outcome, durationMs: Math.round(performance.now() - start) };
}

export async function runAgent(
  prompt: string | Anthropic.MessageParam[],
  options: AgentOptions
): Promise<AgentRun> {
  const { model, system, tools, maxTurns = 10 } = options;
  const client = new Anthropic();

  const messages: Anthropic.MessageParam[] =
    typeof prompt === "string" ? [{ role: "user", content: prompt }] : [...prompt];
  const steps: AgentStep[] = [];
  const usage: AgentUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let servedModel = "";

  for (let turn = 1; turn <= maxTurns; turn++) {
    const response = await client.messages.create({
      model,
      max_tokens: 16000,
      system,
      tools: tools.map((tool) => tool.definition),
      messages,
    });

    usage.input += response.usage.input_tokens;
    usage.output += response.usage.output_tokens;
    usage.cacheRead += response.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += response.usage.cache_creation_input_tokens ?? 0;
    servedModel = response.model;

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      const finalText = response.content
        .filter((block): block is Anthropic.TextBlock => block.type === "text")
        .map((block) => block.text)
        .join("\n");

      return {
        finalText,
        stopReason: response.stop_reason ?? "unknown",
        servedModel,
        turns: turn,
        steps,
        usage,
        messages,
      };
    }

    const toolUses = response.content.filter(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
    );

    const outcomes = await Promise.all(
      toolUses.map((toolUse) => timeTool(tools, toolUse))
    );

    const results: Anthropic.ToolResultBlockParam[] = toolUses.map(
      (toolUse, i) => {
        steps.push({
          tool: toolUse.name,
          input: toolUse.input,
          result: outcomes[i].text,
          isError: outcomes[i].isError,
          durationMs: outcomes[i].durationMs,
        });
        return {
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: outcomes[i].text,
          is_error: outcomes[i].isError,
        };
      }
    );

    messages.push({ role: "user", content: results });
  }

  return {
    finalText: "",
    stopReason: "max_turns",
    servedModel,
    turns: maxTurns,
    steps,
    usage,
    messages,
  };
}
