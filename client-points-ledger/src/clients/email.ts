import { z } from 'zod';
import { InvalidEmailError } from './errors.js';

/** A trimmed, lowercased, syntactically valid email. Only parseEmail() can produce one. */
export type Email = string & { readonly __brand: 'Email' };

const emailFormat = z.email();

/** The single place emails are normalized (also used for rate-limit keys, where invalid input is fine). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Normalizes and validates. Repositories only accept the resulting Email type. */
export function parseEmail(raw: string): Email {
  const normalized = normalizeEmail(raw);
  if (!emailFormat.safeParse(normalized).success) throw new InvalidEmailError();
  return normalized as Email;
}
