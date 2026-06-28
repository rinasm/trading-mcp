import { appendFileSync } from "node:fs";

export interface AuditEntry {
  timestamp: string;
  tool: string;
  accountId?: string;
  decision: "allowed" | "blocked" | "confirmation_required";
  reason?: string;
  details?: Record<string, unknown>;
}

/**
 * Append-only audit log of every mutating attempt. Writes to stderr always and,
 * if AUDIT_FILE is set, appends JSON lines to that file. No user data is
 * persisted beyond what the operator opts into via AUDIT_FILE.
 */
export class AuditLog {
  private readonly file = process.env.AUDIT_FILE;
  private readonly entries: AuditEntry[] = [];

  record(entry: Omit<AuditEntry, "timestamp">): AuditEntry {
    const full: AuditEntry = { timestamp: new Date().toISOString(), ...entry };
    this.entries.push(full);
    const line = JSON.stringify(full);
    console.error(`[audit] ${line}`);
    if (this.file) {
      try {
        appendFileSync(this.file, line + "\n");
      } catch (err) {
        console.error(`[audit] failed to write ${this.file}:`, err);
      }
    }
    return full;
  }

  /** In-memory view, mainly for tests. */
  all(): readonly AuditEntry[] {
    return this.entries;
  }
}
