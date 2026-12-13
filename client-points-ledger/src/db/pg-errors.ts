const UNIQUE_VIOLATION = '23505';

/** True if err, or any error in its cause chain (Drizzle wraps pg errors), violates the named unique constraint. */
export function isUniqueViolation(err: unknown, constraint: string): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    if (
      'code' in e &&
      e.code === UNIQUE_VIOLATION &&
      'constraint' in e &&
      e.constraint === constraint
    ) {
      return true;
    }
  }
  return false;
}
