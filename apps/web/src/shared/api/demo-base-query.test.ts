import { describe, expect, it } from 'vitest';
import {
  RACE_TIME_MIN_MS,
  TRACK_SLUG_COASTAL_OVAL,
  TRACK_SLUG_NIGHT_CITY,
  TRACK_SLUG_STORM_EIGHT,
} from '@racing/shared';
import type {
  TAuthResponse,
  TLeaderboardEntry,
  TMeResponse,
  TRaceResultPublic,
  TTrackPublic,
} from '@racing/shared';
import { DEMO_STORAGE_KEY, demoBaseQuery } from './demo-base-query';
import { API_ROUTES } from './routes';

type TDemoArgs = Parameters<typeof demoBaseQuery>[0];
type TDemoApi = Parameters<typeof demoBaseQuery>[1];
type TDemoExtra = Parameters<typeof demoBaseQuery>[2];
type TDemoResult = Awaited<ReturnType<typeof demoBaseQuery>>;

const call = async (args: TDemoArgs): Promise<TDemoResult> =>
  demoBaseQuery(args, {} as TDemoApi, {} as TDemoExtra);

const register = (nickname: string, password = '1234'): Promise<TDemoResult> =>
  call({ url: API_ROUTES.register, method: 'POST', body: { nickname, password } });

const login = (nickname: string, password = '1234'): Promise<TDemoResult> =>
  call({ url: API_ROUTES.login, method: 'POST', body: { nickname, password } });

const postResult = (
  timeMs: number,
  trackId: string = TRACK_SLUG_COASTAL_OVAL,
): Promise<TDemoResult> =>
  call({ url: API_ROUTES.raceResults, method: 'POST', body: { trackId, timeMs } });

const getLeaderboard = async (trackSlug: string): Promise<TLeaderboardEntry[]> =>
  (await call(API_ROUTES.leaderboard(trackSlug))).data as TLeaderboardEntry[];

const getMe = async (): Promise<TMeResponse> => (await call(API_ROUTES.me)).data as TMeResponse;

describe('demoBaseQuery', () => {
  it('serves tracks and a seeded leaderboard sorted by best time', async () => {
    const tracks = (await call(API_ROUTES.tracks)).data as TTrackPublic[];
    expect(tracks.map((track) => track.slug)).toEqual([
      TRACK_SLUG_COASTAL_OVAL,
      TRACK_SLUG_NIGHT_CITY,
      TRACK_SLUG_STORM_EIGHT,
    ]);

    const entries = await getLeaderboard(TRACK_SLUG_COASTAL_OVAL);
    expect(entries.map((entry) => entry.nickname)).toEqual([
      'rival_racer',
      'neon_fox',
      'drift_king',
      'turbo_mia',
      'apex_wolf',
    ]);
    expect(entries.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(entries[0]?.timeMs).toBe(27_450);
  });

  it('registers, saves a result and puts the racer on top of the leaderboard', async () => {
    const registered = await register('new_racer');
    const auth = registered.data as TAuthResponse;
    expect(auth.user.nickname).toBe('new_racer');
    expect(auth.tokens.accessToken).toBe(`demo.${auth.user.id}`);

    const created = await postResult(26_000);
    expect((created.data as TRaceResultPublic).timeMs).toBe(26_000);

    const me = await getMe();
    expect(me.stats.totalRaces).toBe(1);
    expect(me.stats.perTrack[0]).toMatchObject({ races: 1, bestTimeMs: 26_000, rank: 1 });
    expect(me.bestResults[0]).toMatchObject({ timeMs: 26_000, trackSlug: TRACK_SLUG_COASTAL_OVAL });

    const entries = await getLeaderboard(TRACK_SLUG_COASTAL_OVAL);
    expect(entries[0]).toMatchObject({ nickname: 'new_racer', rank: 1, timeMs: 26_000 });
  });

  it('rejects a nickname or password the register DTO would reject', async () => {
    expect((await register('ab')).error?.status).toBe(400);
    expect((await register('bad nick')).error?.status).toBe(400);
    expect((await register('valid_nick', '123')).error?.status).toBe(400);
    expect((await register('valid_nick')).error).toBeUndefined();
    expect((await register('VALID_NICK')).error?.status).toBe(409);
  });

  it('logs in only with the stored password hash', async () => {
    await register('hash_racer', 'secret-pass');

    const stored = localStorage.getItem(DEMO_STORAGE_KEY) ?? '';
    expect(stored).not.toContain('secret-pass');

    expect((await login('hash_racer', 'wrong-pass')).error?.status).toBe(401);
    const signedIn = await login('HASH_RACER', 'secret-pass');
    expect((signedIn.data as TAuthResponse).user.nickname).toBe('hash_racer');
  });

  it('restores the demo account session through refresh and me', async () => {
    expect((await call(API_ROUTES.me)).error?.status).toBe(401);
    expect((await call({ url: API_ROUTES.refresh, method: 'POST' })).error?.status).toBe(401);

    await login('demo', 'demo1234');
    const refreshed = await call({ url: API_ROUTES.refresh, method: 'POST' });
    expect(refreshed.error).toBeUndefined();
    expect((await getMe()).user.nickname).toBe('demo');

    await call({ url: API_ROUTES.logout, method: 'POST' });
    expect((await call(API_ROUTES.me)).error?.status).toBe(401);
  });

  it('guards race results like the API does', async () => {
    expect((await postResult(26_000)).error?.status).toBe(401);
    await register('guard_racer');

    expect((await postResult(Number.NaN)).error?.status).toBe(400);
    expect((await postResult(RACE_TIME_MIN_MS - 1)).error?.status).toBe(400);
    expect((await postResult(26_000, 'missing-track')).error?.status).toBe(404);
    expect((await postResult(RACE_TIME_MIN_MS)).error).toBeUndefined();
  });

  it('answers 404 for an unknown track in the leaderboard', async () => {
    expect((await call(API_ROUTES.leaderboard('missing-track'))).error?.status).toBe(404);
  });

  it('caps the leaderboard at one page of racers', async () => {
    for (let index = 0; index < 21; index += 1) {
      await register(`racer_${index}`);
      await postResult(RACE_TIME_MIN_MS + index);
    }

    const entries = await getLeaderboard(TRACK_SLUG_COASTAL_OVAL);
    expect(entries).toHaveLength(20);
  });

  it('drops a state written by an older schema version', async () => {
    localStorage.setItem(
      DEMO_STORAGE_KEY,
      JSON.stringify({ version: 0, users: [], results: [], currentUserId: null }),
    );

    const entries = await getLeaderboard(TRACK_SLUG_COASTAL_OVAL);
    expect(entries).toHaveLength(5);
    expect(entries[0]?.nickname).toBe('rival_racer');
  });

  it('answers 404 for a route it does not implement', async () => {
    expect((await call('/unknown-route')).error?.status).toBe(404);
  });
});
