import { jwtVerify, SignJWT } from 'jose';

export type IssuedToken = Readonly<{ accessToken: string; expiresIn: number }>;
export type TokenClaims = Readonly<{ clientId: string }>;

export interface TokenService {
  issue(clientId: string): Promise<IssuedToken>;
  /** Returns the claims for a valid, unexpired token; null for anything else. Never throws for bad input. */
  verify(token: string): Promise<TokenClaims | null>;
}

const ALGORITHM = 'HS256';
const ISSUER = 'client-points-ledger';
const AUDIENCE = 'client-points-ledger-api';
const CLOCK_TOLERANCE_SECONDS = 5;

export class JwtTokenService implements TokenService {
  readonly #key: Uint8Array;
  readonly #ttlSeconds: number;

  constructor({ secret, ttlSeconds }: { secret: string; ttlSeconds: number }) {
    this.#key = new TextEncoder().encode(secret);
    this.#ttlSeconds = ttlSeconds;
  }

  async issue(clientId: string): Promise<IssuedToken> {
    const now = Math.floor(Date.now() / 1000);
    const accessToken = await new SignJWT()
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(clientId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + this.#ttlSeconds)
      .sign(this.#key);
    return { accessToken, expiresIn: this.#ttlSeconds };
  }

  async verify(token: string): Promise<TokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.#key, {
        algorithms: [ALGORITHM], // pinned: rejects alg "none" and algorithm-swap tokens
        issuer: ISSUER,
        audience: AUDIENCE,
        requiredClaims: ['sub', 'exp', 'iat'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
      return payload.sub ? { clientId: payload.sub } : null;
    } catch {
      return null;
    }
  }
}
