import type { BrokerAdapter } from "../domain/adapter.js";
import type { PolicyGuard } from "../policy/PolicyGuard.js";

/**
 * Shared context handed to every tool registrar. Read tools use only the
 * adapter; execution tools (Phase 4) route through the policy guard first.
 */
export interface ServerContext {
  adapter: BrokerAdapter;
  policy: PolicyGuard;
}
