import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * End-to-end test against a single long-lived server process (as a real MCP
 * client would use it). Runs the source via tsx with execution scopes granted.
 */
let client: Client;
let transport: StdioClientTransport;

function textOf(res: unknown): string {
  const r = res as { content: { type: string; text?: string }[] };
  return r.content.map((c) => c.text ?? "").join("");
}
function structured(res: unknown): Record<string, unknown> {
  return (res as { structuredContent?: Record<string, unknown> }).structuredContent ?? {};
}

before(async () => {
  transport = new StdioClientTransport({
    command: "node",
    args: ["./node_modules/.bin/tsx", "src/index.ts"],
    env: { ...process.env, SCOPES: "all", AUDIT_FILE: "" },
  });
  client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(transport);
});

after(async () => {
  await client.close();
});

test("exposes all 26 tools", async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 26);
});

test("place a market order, then see it in positions and account", async () => {
  const placed = await client.callTool({
    name: "place_market_order",
    arguments: { accountId: "DEMO-1", symbol: "EUR_USD", side: "buy", units: 1000 },
  });
  assert.match(textOf(placed), /filled/);

  const positions = await client.callTool({
    name: "list_positions",
    arguments: { accountId: "DEMO-1" },
  });
  assert.match(textOf(positions), /1 open position/);

  const margin = await client.callTool({
    name: "get_margin",
    arguments: { accountId: "DEMO-1" },
  });
  // a position now consumes some margin
  const used = (structured(margin).data as { usedMargin: number }).usedMargin;
  assert.ok(used > 0);
});

test("bulk close requires confirmation, then succeeds in-session with the token", async () => {
  const first = await client.callTool({
    name: "close_all_positions",
    arguments: { accountId: "DEMO-1" },
  });
  assert.match(textOf(first), /needs confirmation/);
  const token = structured(first).token as string;
  assert.ok(token && token.length > 0);

  const second = await client.callTool({
    name: "close_all_positions",
    arguments: { accountId: "DEMO-1", confirm: token },
  });
  assert.match(textOf(second), /Closed \d+ position/);
});
