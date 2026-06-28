#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MockAdapter } from "./adapters/mock/MockAdapter.js";
import { OandaAdapter } from "./adapters/oanda/OandaAdapter.js";
import type { BrokerAdapter } from "./domain/adapter.js";
import { loadPolicyConfig } from "./policy/config.js";
import { PolicyGuard } from "./policy/PolicyGuard.js";
import type { ServerContext } from "./server/context.js";
import { installRequestLogging } from "./server/logger.js";
import { registerExecutionTools } from "./tools/executionTools.js";
import { registerReadTools } from "./tools/readTools.js";

function selectAdapter(): BrokerAdapter {
  const name = (process.env.BROKER ?? "mock").toLowerCase();
  switch (name) {
    case "mock":
      return new MockAdapter();
    case "oanda":
      return new OandaAdapter({
        token: process.env.OANDA_TOKEN ?? "",
        environment:
          (process.env.OANDA_ENV as "practice" | "live" | undefined) ?? "practice",
      });
    default:
      throw new Error(`Unknown BROKER '${name}'. Supported: mock, oanda`);
  }
}

async function main() {
  const adapter = selectAdapter();
  await adapter.init?.();

  const policy = new PolicyGuard(loadPolicyConfig());
  const ctx: ServerContext = { adapter, policy };

  const server = new McpServer({ name: "trading-mcp", version: "0.1.0" });
  installRequestLogging(server);
  registerReadTools(server, ctx);
  registerExecutionTools(server, ctx);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  const scopes = [...policy.config.scopes].join(", ");
  console.error(
    `trading-mcp running on stdio (broker: ${adapter.name}; scopes: ${scopes})`,
  );
}

main().catch((err) => {
  console.error("Fatal error starting trading-mcp:", err);
  process.exit(1);
});
