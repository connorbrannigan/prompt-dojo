import { z } from 'zod';
import { InvalidEmailError } from './errors.js';

/** A trimmed, lowercased, syntactically valid email. Only parseEmail() can produce one. */
export type Email = string & { readonly __brand: 'Email' };

const emailFormat = z.email();

/** The single place emails are normalized. Repositories only accept the resulting Email type. */
export function parseEmail(raw: string): Email {
  const normalized = raw.trim().toLowerCase();
  if (!emailFormat.safeParse(normalized).success) throw new InvalidEmailError();
  return normalized as Email;
}
