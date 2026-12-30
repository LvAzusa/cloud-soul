import { DatabaseSync } from "node:sqlite";
import type { OperationPhase, OperationReceipt } from "../types.js";

/**
 * Persistent operational receipt store kept in its own SQLite file (`operations.sqlite`)
 * strictly separate from the rebuildable search projection (`index.sqlite`), so full
 * projection rebuilds never erase in-flight approval / Dreaming execution receipts.
 */
export class OperationReceiptStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS operation_receipts (
        operation_id TEXT PRIMARY KEY,
        persona_id TEXT NOT NULL,
        operation_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        input_hash TEXT NOT NULL,
        phase TEXT NOT NULL,
        result_ref TEXT,
        error_message TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_operation_receipts_persona
        ON operation_receipts (persona_id, updated_at DESC);
    `);
  }

  /** Serialize the synchronous check, Vault mutation and receipt across local processes. */
  withWriteLock<T>(apply: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = apply();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get(operationId: string): OperationReceipt | null {
    const row = this.db
      .prepare(
        `SELECT operation_id, persona_id, operation_type, target_id, input_hash,
                phase, result_ref, error_message, updated_at
           FROM operation_receipts
          WHERE operation_id = ?`
      )
      .get(operationId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return mapRow(row);
  }

  upsert(receipt: OperationReceipt): OperationReceipt {
    const now = receipt.updatedAt || new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO operation_receipts (
           operation_id, persona_id, operation_type, target_id, input_hash,
           phase, result_ref, error_message, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(operation_id) DO UPDATE SET
           phase = excluded.phase,
           result_ref = COALESCE(excluded.result_ref, operation_receipts.result_ref),
           error_message = excluded.error_message,
          updated_at = excluded.updated_at
        WHERE operation_receipts.input_hash = excluded.input_hash
          AND operation_receipts.operation_type = excluded.operation_type
          AND operation_receipts.persona_id = excluded.persona_id
          AND operation_receipts.target_id = excluded.target_id`
      )
      .run(
        receipt.operationId,
        receipt.personaId,
        receipt.operationType,
        receipt.targetId,
        receipt.inputHash,
        receipt.phase,
        receipt.resultRef ?? null,
        receipt.errorMessage ?? null,
        now
      );
    if (!result.changes) throw new Error("审批回执与原操作不匹配");
    return { ...receipt, updatedAt: now };
  }

  updatePhase(
    operationId: string,
    phase: OperationPhase,
    extra?: { resultRef?: string; errorMessage?: string | null; updatedAt?: string }
  ): OperationReceipt | null {
    const existing = this.get(operationId);
    if (!existing) return null;
    const now = extra?.updatedAt || new Date().toISOString();
    const resultRef = extra?.resultRef !== undefined ? extra.resultRef : existing.resultRef;
    const errorMessage =
      extra?.errorMessage === null
        ? undefined
        : extra?.errorMessage !== undefined
          ? extra.errorMessage
          : existing.errorMessage;
    const next = { ...existing, phase, resultRef, errorMessage, updatedAt: now };
    return this.upsert(next);
  }

  listByPersona(personaId: string, limit = 50): OperationReceipt[] {
    const rows = this.db
      .prepare(
        `SELECT operation_id, persona_id, operation_type, target_id, input_hash,
                phase, result_ref, error_message, updated_at
           FROM operation_receipts
          WHERE persona_id = ?
          ORDER BY updated_at DESC
          LIMIT ?`
      )
      .all(personaId, Math.max(1, Math.min(200, Math.floor(limit)))) as Record<string, unknown>[];
    return rows.map(mapRow);
  }

  close(): void {
    this.db.close();
  }
}

function mapRow(row: Record<string, unknown>): OperationReceipt {
  const receipt: OperationReceipt = {
    operationId: String(row.operation_id),
    personaId: String(row.persona_id),
    operationType: String(row.operation_type),
    targetId: String(row.target_id),
    inputHash: String(row.input_hash),
    phase: String(row.phase) as OperationPhase,
    updatedAt: String(row.updated_at)
  };
  if (typeof row.result_ref === "string" && row.result_ref) {
    receipt.resultRef = row.result_ref;
  }
  if (typeof row.error_message === "string" && row.error_message) {
    receipt.errorMessage = row.error_message;
  }
  return receipt;
}
