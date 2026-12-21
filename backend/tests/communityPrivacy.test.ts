import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { testDatabaseUrl } from './helpers/testDatabase';

/**
 * What the public activity map gives away, against a real PostGIS. Runs only
 * with TEST_DATABASE_URL. The users are invented and removed afterwards.
 */
const url = testDatabaseUrl('communityPrivacy');
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)('boats that share their position', () => {
  let db: typeof import('../src/db/pool');
  let community: typeof import('../src/services/communityService');
  const users: string[] = [];
  // Two neighbouring cells off Mangaluru.
  const A = { latitude: 12.875, longitude: 74.575 };
  const B = { latitude: 12.875, longitude: 74.625 };
  const near = (p: typeof A, i: number) => ({
    latitude: p.latitude + i * 0.002,
    longitude: p.longitude,
  });
  const share = (user: string, position: typeof A) =>
    community.enableSharing(user, { position, accuracyM: 10, durationMinutes: 60 });

  beforeAll(async () => {
    db = await import('../src/db/pool');
    community = await import('../src/services/communityService');
    for (let i = 0; i < 4; i += 1) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO users (email, display_name, password_hash) VALUES ($1, 'Test', 'x') RETURNING id`,
        [`privacy-${randomUUID()}@example.test`],
      );
      users.push(rows[0]!.id);
    }
  });
  beforeEach(() =>
    db.query('DELETE FROM community_location_shares WHERE user_id = ANY($1::uuid[])', [users]),
  );
  afterAll(async () => {
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await db.closePool();
  });

  it('cannot be followed one at a time', async () => {
    await share(users[0]!, A);
    expect(await community.findActivityNear(A, 50)).toEqual([]);
    await community.updateSharedLocation(users[0]!, { position: B, accuracyM: 10 });
    expect(await community.findActivityNear(A, 50)).toEqual([]);

    const { evidence } = await community.summariseArea(A, 50);
    expect(evidence).toMatchObject({ participatingVessels: 0, crowding: 'unknown' });
    expect(evidence.limitations.join(' ')).toMatch(/unknown — not low/);
    expect(evidence.limitations.join(' ')).not.toMatch(/no one/i);
  });

  it('are published together, without exact times', async () => {
    for (let i = 0; i < 3; i += 1) await share(users[i]!, near(A, i));
    await share(users[3]!, B);
    const cells = await community.findActivityNear(A, 50);
    expect(cells).toHaveLength(1);
    expect(cells[0]!.participatingVessels).toBe(3);
    expect(Date.parse(cells[0]!.latestUpdateAt) % (15 * 60_000)).toBe(0);
  });

  it('give the same answer to every overlapping search', async () => {
    await share(users[0]!, A);
    await share(users[1]!, near(A, 1));
    for (const radius of [1, 3, 5, 10, 50, 100]) {
      for (const centre of [A, B, near(A, -5)]) {
        expect(await community.findActivityNear(centre, radius)).toEqual([]);
      }
    }
  });

  it('disappear at once when one of them stops and too few are left', async () => {
    for (let i = 0; i < 3; i += 1) await share(users[i]!, near(A, i));
    expect(await community.findActivityNear(A, 50)).toHaveLength(1);
    await community.disableSharing(users[0]!);
    expect(await community.findActivityNear(A, 50)).toEqual([]);
    const { rows } = await db.query('SELECT 1 FROM community_location_shares WHERE user_id = $1', [
      users[0],
    ]);
    expect(rows).toEqual([]);
  });
});
