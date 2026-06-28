import { BrokerError } from "../domain/adapter.js";

/**
 * Standard success result. The text block carries BOTH a human-readable summary
 * AND the full serialized data, because not every MCP client surfaces
 * `structuredContent` to the model. Per the MCP spec, a tool returning
 * structured content should also return the equivalent data as text — otherwise
 * clients that only read the text block see a bare summary (e.g. "2 account(s).")
 * with no way to act on it. We keep `structuredContent` too, for clients that
 * do consume it.
 */
export function ok(summary: string, data: unknown) {
  return {
    content: [{ type: "text" as const, text: `${summary}\n${JSON.stringify(data)}` }],
    structuredContent: { data } as Record<string, unknown>,
  };
}

/** Standard error result flagged with isError so the model sees it failed. */
export function fail(message: string, code = "error") {
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error (${code}): ${message}` }],
  };
}

/** Not an error: a prompt asking the caller to re-invoke with a confirm token. */
export function needConfirmation(message: string, token: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    structuredContent: { confirmationRequired: true, token } as Record<string, unknown>,
  };
}

/** Wrap a tool handler so adapter/BrokerError/PolicyError throws become clean
 * tool errors instead of crashing the server. */
export function guard<A, R>(
  handler: (args: A) => Promise<R>,
): (args: A) => Promise<R | ReturnType<typeof fail>> {
  return async (args: A) => {
    try {
      return await handler(args);
    } catch (err) {
      if (err instanceof BrokerError) return fail(err.message, err.code);
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code: unknown }).code)
          : "error";
      return fail(err instanceof Error ? err.message : String(err), code);
    }
  };
}
