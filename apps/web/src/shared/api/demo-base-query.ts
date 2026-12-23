import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query';
import {
  RACE_TIME_MAX_MS,
  RACE_TIME_MIN_MS,
  TRACK_SLUG_COASTAL_OVAL,
  TRACK_SLUG_NIGHT_CITY,
  TRACK_SLUG_STORM_EIGHT,
} from '@racing/shared';
import type {
  TAuthResponse,
  TCreateRaceResultRequest,
  TLeaderboardEntry,
  TLoginRequest,
  TMeResponse,
  TRaceResultPublic,
  TRefreshResponse,
  TRegisterRequest,
  TTrackPublic,
  TUserPublic,
  TUserTrackStat,
} from '@racing/shared';

/** Demo leaderboard seed: names and times make the table look alive without a backend */
const SEED_ENTRIES: { nickname: string; times: number[] }[] = [
  { nickname: 'ghost_rider', times: [58_412, 74_903, 92_118] },
  { nickname: 'apex_hunter', times: [59_240, 76_451, 93_507] },
  { nickname: 'drift_king', times: [61_877, 78_004, 95_212] },
  { nickname: 'night_owl', times: [63_405, 79_880, 97_640] },
  { nickname: 'turbo_cat', times: [65_931, 82_117, 99_003] },
];

/** Demo account available on the login page */
const DEMO_CREDENTIALS = { nickname: 'demo', password: 'demo1234' };

const TRACKS: TTrackPublic[] = [
  {
    id: TRACK_SLUG_COASTAL_OVAL,
    slug: TRACK_SLUG_COASTAL_OVAL,
    name: 'Coastal Oval',
    isAvailable: true,
  },
  { id: TRACK_SLUG_NIGHT_CITY, slug: TRACK_SLUG_NIGHT_CITY, name: 'Night City', isAvailable: true },
  {
    id: TRACK_SLUG_STORM_EIGHT,
    slug: TRACK_SLUG_STORM_EIGHT,
    name: 'Storm Eight',
    isAvailable: true,
  },
];

const STORAGE_KEY = 'racing-demo-state';

type TDemoUser = TUserPublic & { password: string };

type TDemoResult = TRaceResultPublic & { trackSlug: string };

type TDemoState = {
  users: TDemoUser[];
  results: TDemoResult[];
  currentUserId: string | null;
};

/** Bodies the demo store understands */
type TDemoRequestBody = TRegisterRequest | TLoginRequest | TCreateRaceResultRequest | undefined;

/** Payloads the demo store returns */
type TDemoData =
  | TTrackPublic[]
  | TLeaderboardEntry[]
  | TAuthResponse
  | TMeResponse
  | TRaceResultPublic
  | TRefreshResponse
  | { status: 'ok' }
  | undefined;

type TDemoResponse = { data: TDemoData } | { error: FetchBaseQueryError };

const ok = (data: TDemoData): TDemoResponse => ({ data });

const fail = (status: number, message: string): TDemoResponse => ({
  error: { status, data: { message } },
});

const makeId = (): string => {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
};

/** Builds the initial state with the demo account and seeded leaderboard rows */
const createInitialState = (): TDemoState => {
  const users: TDemoUser[] = [];
  const results: TDemoResult[] = [];
  SEED_ENTRIES.forEach((entry, userIndex) => {
    const id = `seed-${userIndex}`;
    const createdAt = new Date(Date.now() - (userIndex + 1) * 86_400_000).toISOString();
    users.push({ id, nickname: entry.nickname, createdAt, password: makeId() });
    entry.times.forEach((timeMs, trackIndex) => {
      const track = TRACKS[trackIndex];
      if (!track) {
        return;
      }
      results.push({
        id: makeId(),
        userId: id,
        trackId: track.id,
        trackSlug: track.slug,
        timeMs,
        createdAt,
      });
    });
  });
  users.push({
    id: 'demo-user',
    nickname: DEMO_CREDENTIALS.nickname,
    createdAt: new Date().toISOString(),
    password: DEMO_CREDENTIALS.password,
  });
  return { users, results, currentUserId: null };
};

const readState = (): TDemoState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createInitialState();
    }
    const parsed = JSON.parse(raw) as Partial<TDemoState>;
    if (!parsed.users || !parsed.results) {
      return createInitialState();
    }
    return {
      users: parsed.users,
      results: parsed.results,
      currentUserId: parsed.currentUserId ?? null,
    };
  } catch {
    return createInitialState();
  }
};

const writeState = (state: TDemoState): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode: the demo keeps running from memory
  }
};

const toPublicUser = (user: TDemoUser): TUserPublic => {
  return { id: user.id, nickname: user.nickname, createdAt: user.createdAt };
};

const toTrackStat = (
  state: TDemoState,
  userId: string,
  track: TTrackPublic,
): TUserTrackStat | null => {
  const races = state.results.filter(
    (result) => result.userId === userId && result.trackId === track.id,
  );
  if (races.length === 0) {
    return null;
  }
  const times = races.map((race) => race.timeMs);
  const bestTimeMs = Math.min(...times);
  const bestByUser = new Map<string, number>();
  state.results
    .filter((result) => result.trackId === track.id)
    .forEach((result) => {
      const previous = bestByUser.get(result.userId);
      if (previous === undefined || result.timeMs < previous) {
        bestByUser.set(result.userId, result.timeMs);
      }
    });
  const leaderTime = Math.min(...bestByUser.values());
  const fasterRivals = [...bestByUser.entries()].filter(
    ([rivalId, timeMs]) => rivalId !== userId && timeMs < bestTimeMs,
  ).length;
  return {
    trackId: track.id,
    trackSlug: track.slug,
    trackName: track.name,
    races: races.length,
    bestTimeMs,
    totalTimeMs: times.reduce((sum, time) => sum + time, 0),
    rank: fasterRivals + 1,
    gapToLeaderMs: bestTimeMs - leaderTime,
    improvementMs: Math.max(...times) - bestTimeMs,
  };
};

const buildMe = (state: TDemoState, user: TDemoUser): TMeResponse => {
  const own = state.results.filter((result) => result.userId === user.id);
  const perTrack = TRACKS.map((track) => toTrackStat(state, user.id, track)).filter(
    (stat): stat is TUserTrackStat => stat !== null,
  );
  const sorted = [...own].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    user: toPublicUser(user),
    bestResults: perTrack.map((stat) => ({
      trackId: stat.trackId,
      trackSlug: stat.trackSlug,
      trackName: stat.trackName,
      timeMs: stat.bestTimeMs,
      createdAt: sorted[sorted.length - 1]?.createdAt ?? new Date().toISOString(),
    })),
    stats: {
      totalRaces: own.length,
      tracksCompleted: perTrack.length,
      totalTimeMs: perTrack.reduce((sum, stat) => sum + stat.totalTimeMs, 0),
      firstRaceAt: sorted[0]?.createdAt ?? null,
      lastRaceAt: sorted[sorted.length - 1]?.createdAt ?? null,
      perTrack,
    },
  };
};

const buildLeaderboard = (state: TDemoState, trackSlug: string): TLeaderboardEntry[] => {
  const bestByUser = new Map<string, TDemoResult>();
  state.results
    .filter((result) => result.trackSlug === trackSlug)
    .forEach((result) => {
      const current = bestByUser.get(result.userId);
      if (!current || result.timeMs < current.timeMs) {
        bestByUser.set(result.userId, result);
      }
    });
  return [...bestByUser.values()]
    .sort((a, b) => a.timeMs - b.timeMs)
    .map((result, index) => ({
      rank: index + 1,
      userId: result.userId,
      nickname: state.users.find((user) => user.id === result.userId)?.nickname ?? 'unknown',
      timeMs: result.timeMs,
      createdAt: result.createdAt,
    }));
};

const authResponse = (user: TDemoUser): TAuthResponse => {
  return { user: toPublicUser(user), tokens: { accessToken: `demo.${user.id}` } };
};

/** Handles one request against the in-browser demo store */
const handle = (url: string, method: string, body: TDemoRequestBody): TDemoResponse => {
  const state = readState();
  const [path, query] = url.split('?');
  const currentUser = state.users.find((user) => user.id === state.currentUserId) ?? null;

  if (path === '/health') {
    return ok({ status: 'ok' });
  }

  if (path === '/tracks') {
    return ok(TRACKS);
  }

  if (path === '/leaderboard') {
    const trackSlug = new URLSearchParams(query ?? '').get('trackSlug') ?? TRACK_SLUG_COASTAL_OVAL;
    return ok(buildLeaderboard(state, trackSlug));
  }

  if (path === '/auth/register') {
    const payload = body as TRegisterRequest;
    const nickname = payload.nickname?.trim() ?? '';
    if (state.users.some((user) => user.nickname.toLowerCase() === nickname.toLowerCase())) {
      return fail(409, 'Этот никнейм уже занят');
    }
    const user: TDemoUser = {
      id: makeId(),
      nickname,
      password: payload.password ?? '',
      createdAt: new Date().toISOString(),
    };
    state.users.push(user);
    state.currentUserId = user.id;
    writeState(state);
    return ok(authResponse(user));
  }

  if (path === '/auth/login') {
    const payload = body as TLoginRequest;
    const user = state.users.find(
      (item) => item.nickname.toLowerCase() === (payload.nickname ?? '').trim().toLowerCase(),
    );
    if (!user || user.password !== payload.password) {
      return fail(401, 'Неверный никнейм или пароль');
    }
    state.currentUserId = user.id;
    writeState(state);
    return ok(authResponse(user));
  }

  if (path === '/auth/refresh') {
    if (!currentUser) {
      return fail(401, 'Сессия не найдена');
    }
    return ok({ tokens: { accessToken: `demo.${currentUser.id}` } });
  }

  if (path === '/auth/logout') {
    state.currentUserId = null;
    writeState(state);
    return { data: undefined };
  }

  if (path === '/auth/me') {
    if (!currentUser) {
      return fail(401, 'Требуется вход');
    }
    return ok(buildMe(state, currentUser));
  }

  if (path === '/race-results' && method === 'POST') {
    if (!currentUser) {
      return fail(401, 'Войдите, чтобы сохранить результат');
    }
    const payload = body as TCreateRaceResultRequest;
    const timeMs = Math.round(payload.timeMs);
    if (timeMs < RACE_TIME_MIN_MS || timeMs > RACE_TIME_MAX_MS) {
      return fail(400, 'Недопустимое время круга');
    }
    const track = TRACKS.find((item) => item.id === payload.trackId);
    if (!track) {
      return fail(404, 'Трасса не найдена');
    }
    const result: TDemoResult = {
      id: makeId(),
      userId: currentUser.id,
      trackId: track.id,
      trackSlug: track.slug,
      timeMs,
      createdAt: new Date().toISOString(),
    };
    state.results.push(result);
    writeState(state);
    return ok({
      id: result.id,
      userId: result.userId,
      trackId: result.trackId,
      timeMs: result.timeMs,
      createdAt: result.createdAt,
    } satisfies TRaceResultPublic);
  }

  return fail(404, `В демо нет метода ${method} ${path}`);
};

/** Base query that answers from localStorage instead of the Nest API (GitHub Pages build) */
export const demoBaseQuery: BaseQueryFn<
  string | FetchArgs,
  TDemoData,
  FetchBaseQueryError
> = async (args) => {
  const request: FetchArgs = typeof args === 'string' ? { url: args } : args;
  await Promise.resolve();
  return handle(
    request.url,
    (request.method ?? 'GET').toUpperCase(),
    request.body as TDemoRequestBody,
  );
};
