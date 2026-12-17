import { describe, expect, it } from 'vitest';

import { issueToken, verifyToken, type PublicUser } from '../src/services/authService';

const USER: PublicUser = {
  id: '11111111-2222-4333-8444-555555555555',
  email: 'preetham@example.com',
  displayName: 'Preetham',
  locale: 'en',
  createdAt: new Date().toISOString(),
  lastLoginAt: null,
};

describe('session tokens', () => {
  it('round-trips a user through a signed token', () => {
    const { token } = issueToken(USER);
    const payload = verifyToken(token);
    expect(payload?.sub).toBe(USER.id);
    expect(payload?.email).toBe(USER.email);
  });

  it('rejects a tampered token', () => {
    const { token } = issueToken(USER);
    const [header, body, signature] = token.split('.');

    // Re-sign the claims with a different id and keep the old signature.
    const forgedBody = Buffer.from(
      JSON.stringify({ sub: 'someone-else', email: 'attacker@example.com' }),
    ).toString('base64url');

    expect(verifyToken(`${header}.${forgedBody}.${signature}`)).toBeNull();
  });

  it('rejects garbage and empty input rather than throwing', () => {
    expect(verifyToken('not-a-token')).toBeNull();
    expect(verifyToken('')).toBeNull();
    expect(verifyToken('a.b.c')).toBeNull();
  });

  it('rejects a token signed with a different secret', () => {
    // A token minted elsewhere must not be accepted here.
    const foreign =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1MSIsImVtYWlsIjoiYUBiLmNvbSJ9.' +
      'wrongsignaturewrongsignaturewrongsignature';
    expect(verifyToken(foreign)).toBeNull();
  });
});

describe('signing secrets and passwords', () => {
  it('does not accept a token signed with the secret once written in the source', async () => {
    const { default: jwt } = await import('jsonwebtoken');
    const forged = jwt.sign(
      { sub: USER.id, email: USER.email, jti: USER.id },
      'saagardrishti-development-only-secret-do-not-use-in-production',
      { expiresIn: '1h' },
    );
    expect(verifyToken(forged)).toBeNull();
  });
});
