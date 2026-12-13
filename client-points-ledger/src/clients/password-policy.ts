import { PasswordPolicyError } from './errors.js';

type Rule = Readonly<{ violation: string; passes: (password: string) => boolean }>;

const MIN_LENGTH = 12;
const MAX_LENGTH = 128;

// Length counts code points (as NIST SP 800-63B does), not UTF-16 units, so an emoji counts once.
// eslint-disable-next-line @typescript-eslint/no-misused-spread -- code points are the intended unit
const length = (password: string) => [...password].length;

// Add a rule here to extend the policy; nothing else changes.
const RULES: readonly Rule[] = [
  {
    violation: `at least ${String(MIN_LENGTH)} characters`,
    passes: (p) => length(p) >= MIN_LENGTH,
  },
  { violation: `at most ${String(MAX_LENGTH)} characters`, passes: (p) => length(p) <= MAX_LENGTH },
  { violation: 'an uppercase letter', passes: (p) => /\p{Lu}/u.test(p) },
  { violation: 'a lowercase letter', passes: (p) => /\p{Ll}/u.test(p) },
  { violation: 'a number', passes: (p) => /\p{Nd}/u.test(p) },
];

/** Throws PasswordPolicyError listing every failed rule. Passwords are never trimmed or altered. */
export function assertPasswordPolicy(password: string): void {
  const violations = RULES.filter((r) => !r.passes(password)).map((r) => r.violation);
  if (violations.length > 0) throw new PasswordPolicyError(violations);
}
