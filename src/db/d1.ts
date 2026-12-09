// SPDX-License-Identifier: AGPL-3.0-or-later
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { SqlRow, SqlStatement, SqlValue, StoragePort } from "./port.js";

// Driver: Cloudflare D1 binding. Type-only platform imports; the binding itself
// is injected by deploy/cloudflare (DESIGN.md §16: no platform imports in domain code).

/**
 * One column's value as the port promises it. D1 hands a BLOB back as an array of byte
 * values (or an ArrayBuffer); the port's is a Uint8Array on both drivers (rc68's pictures
 * are the first blobs).
 */
function toSqlValue(v: unknown): SqlValue {
  if (v === null || typeof v === "string" || typeof v === "number") return v;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v) && v.every((b) => typeof b === "number")) return Uint8Array.from(v);
  throw new TypeError(`D1 returned a value the storage port does not carry: ${typeof v}`);
}

function toSqlRow(row: Record<string, unknown>): SqlRow {
  const out: Record<string, SqlValue> = {};
  for (const [column, value] of Object.entries(row)) out[column] = toSqlValue(value);
  return out;
}

export function d1StoragePort(db: D1Database): StoragePort {
  const prepare = (s: SqlStatement): D1PreparedStatement => db.prepare(s.sql).bind(...s.params);

  return {
    async query(s: SqlStatement): Promise<SqlRow[]> {
      const { results } = await prepare(s).all<Record<string, unknown>>();
      return results.map(toSqlRow);
    },

    async batch(stmts: readonly SqlStatement[]): Promise<void> {
      if (stmts.length === 0) return;
      // D1 batch() is sequential and transactional: any failure rolls back all.
      await db.batch(stmts.map(prepare));
    },
  };
}
