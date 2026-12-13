/** Base for expected, typed failures. Messages must never include PII or secrets: callers may log them. */
export abstract class DomainError extends Error {
  override name = this.constructor.name;
}
