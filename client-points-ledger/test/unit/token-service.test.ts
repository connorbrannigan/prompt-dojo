import { SignJWT, UnsecuredJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JwtTokenService } from '../../src/auth/token-service.js';
import { TEST_JWT_SECRET, testTokens } from '../support/app.js';

const CLIENT_ID = '7f2c1a5e-1b9d-4c3e-8f6a-2d4b6c8e0a1f';
const key = new TextEncoder().encode(TEST_JWT_SECRET);

function forge(alg: string) {
  return new SignJWT()
    .setProtectedHeader({ alg })
    .setSubject(CLIENT_ID)
    .setIssuer('client-points-ledger')
    .setAudience('client-points-ledger-api')
    .setIssuedAt()
    .setExpirationTime('5m');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('JwtTokenService', () => {
  it('issues an HS256 token that verifies back to the client id', async () => {
    const tokens = testTokens(600);
    const { accessToken, expiresIn } = await tokens.issue(CLIENT_ID);

    expect(expiresIn).toBe(600);
    const [header, payload] = accessToken
      .split('.')
      .slice(0, 2)
      .map((p) => JSON.parse(Buffer.from(p, 'base64url').toString()) as Record<string, unknown>);
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(payload).toMatchObject({ sub: CLIENT_ID });
    expect(Number(payload?.exp) - Number(payload?.iat)).toBe(600);
    await expect(tokens.verify(accessToken)).resolves.toEqual({ clientId: CLIENT_ID });
  });

  it('rejects an expired token', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const tokens = testTokens(60);
    const { accessToken } = await tokens.issue(CLIENT_ID);

    vi.setSystemTime(Date.now() + 66_000); // past 60s TTL + 5s clock tolerance
    await expect(tokens.verify(accessToken)).resolves.toBeNull();
  });

  it('rejects a token signed with a different secret', async () => {
    const other = new JwtTokenService({
      secret: 'another-secret-also-32-characters!',
      ttlSeconds: 60,
    });
    const { accessToken } = await other.issue(CLIENT_ID);
    await expect(testTokens().verify(accessToken)).resolves.toBeNull();
  });

  it('rejects a tampered payload', async () => {
    const { accessToken } = await testTokens().issue(CLIENT_ID);
    const [h, , s] = accessToken.split('.');
    const payload = Buffer.from(JSON.stringify({ sub: crypto.randomUUID() })).toString('base64url');
    await expect(testTokens().verify(`${h ?? ''}.${payload}.${s ?? ''}`)).resolves.toBeNull();
  });

  it('rejects alg "none" and other algorithms, even with the right secret', async () => {
    const none = new UnsecuredJWT({ sub: CLIENT_ID }).setExpirationTime('5m').encode();
    await expect(testTokens().verify(none)).resolves.toBeNull();
    await expect(testTokens().verify(await forge('HS512').sign(key))).resolves.toBeNull();
    // Sanity check: the same forged claims with HS256 do verify.
    await expect(testTokens().verify(await forge('HS256').sign(key))).resolves.toEqual({
      clientId: CLIENT_ID,
    });
  });

  it('rejects the wrong issuer or audience', async () => {
    const wrongAud = await forge('HS256').setAudience('someone-else').sign(key);
    const wrongIss = await forge('HS256').setIssuer('someone-else').sign(key);
    await expect(testTokens().verify(wrongAud)).resolves.toBeNull();
    await expect(testTokens().verify(wrongIss)).resolves.toBeNull();
  });

  it.each(['', 'garbage', 'a.b.c'])('returns null for malformed input %j', async (token) => {
    await expect(testTokens().verify(token)).resolves.toBeNull();
  });
});
