/** Optimistic-concurrency primitive for D1 batches.
 *
 * D1 batches are atomic (all statements commit or none), but statements cannot branch on the result of an
 * earlier one. We get a conditional abort by following a guarded write with
 *   INSERT INTO write_guard(v) SELECT CASE WHEN changes()=1 THEN 1 END
 * A zero-row write makes the SELECT yield NULL, violating NOT NULL, which aborts and rolls back the whole batch. */
export class ConflictError extends Error {
  constructor(msg = "write conflict: row changed or missing") { super(msg); }
}

export function guard(db: D1Database): D1PreparedStatement {
  return db.prepare("INSERT INTO write_guard (v) SELECT CASE WHEN changes() = 1 THEN 1 END");
}
export function cleanupGuard(db: D1Database): D1PreparedStatement {
  return db.prepare("DELETE FROM write_guard");
}

/** Run `[guardedWrite, ...followUps]` atomically. `guardedWrite` must affect exactly one row or the whole batch rolls back. */
export async function guardedBatch(db: D1Database, guardedWrite: D1PreparedStatement, followUps: D1PreparedStatement[] = []) {
  try {
    return await db.batch([guardedWrite, guard(db), ...followUps, cleanupGuard(db)]);
  } catch (e) {
    const m = String((e as Error)?.message ?? e);
    if (/NOT NULL constraint failed: write_guard/i.test(m)) throw new ConflictError();
    throw e;
  }
}
