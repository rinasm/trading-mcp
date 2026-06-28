import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Per-call request logging. Wraps the server's registerTool so EVERY tool —
 * reads included — logs a request line and an outcome line to stderr, which is
 * what Claude Desktop captures into its MCP server log. Enabled by default;
 * set LOG_REQUESTS=false to silence.
 *
 * Lines look like:
 *   [req] get_quote {"symbol":"EUR_USD"}
 *   [res] get_quote ok 2ms
 *   [res] place_market_order blocked(scope_denied) 1ms
 */

const ENABLED = (process.env.LOG_REQUESTS ?? "true").toLowerCase() !== "false";
const MAX_ARG_LEN = 500;

function ts(): string {
  return new Date().toISOString();
}

function summarizeArgs(args: unknown): string {
  if (args === undefined || args === null) return "{}";
  try {
    const s = JSON.stringify(args);
    return s.length > MAX_ARG_LEN ? s.slice(0, MAX_ARG_LEN) + "…" : s;
  } catch {
    return "<unserializable>";
  }
}

function outcome(res: unknown): string {
  const r = res as
    | { isError?: boolean; content?: { text?: string }[]; structuredContent?: Record<string, unknown> }
    | undefined;
  if (!r) return "ok";
  if (r.isError) {
    // fail() text is "Error (code): message" — pull out the code if present.
    const text = r.content?.[0]?.text ?? "";
    const m = /^Error \(([^)]+)\)/.exec(text);
    return `blocked(${m?.[1] ?? "error"})`;
  }
  if (r.structuredContent?.confirmationRequired) return "confirmation_required";
  return "ok";
}

type ToolHandler = (args: Record<string, unknown>, extra: unknown) => Promise<unknown> | unknown;

/** Patch `server.registerTool` so all subsequently registered tools are logged. */
export function installRequestLogging(server: McpServer): void {
  if (!ENABLED) return;
  const original = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    handler: ToolHandler,
  ) => unknown;

  (server as unknown as { registerTool: typeof original }).registerTool = (
    name: string,
    config: unknown,
    handler: ToolHandler,
  ) => {
    const wrapped: ToolHandler = async (args, extra) => {
      const start = Date.now();
      console.error(`${ts()} [req] ${name} ${summarizeArgs(args)}`);
      try {
        const res = await handler(args, extra);
        console.error(`${ts()} [res] ${name} ${outcome(res)} ${Date.now() - start}ms`);
        return res;
      } catch (err) {
        console.error(
          `${ts()} [res] ${name} threw ${Date.now() - start}ms: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        throw err;
      }
    };
    return original(name, config, wrapped);
  };
}
