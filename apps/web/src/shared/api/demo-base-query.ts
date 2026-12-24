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
  TUserBestResult,
  TUserPublic,
  TUserTrackStat,
} from '@racing/shared';
import { API_ROUTES, LEADERBOARD_PATH } from './routes';

/** Best time per track, aligned with TRACKS order; null means the racer has no finish there */
type TSeedEntry = {
  nickname: string;
  timesMs: (number | null)[];
};

/** Demo leaderboard seed: names and times mirror prisma/seed.ts so the table looks like a live one */
const SEED_ENTRIES: TSeedEntry[] = [
  { nickname: 'rival_racer', timesMs: [27_450, 45_120, 35_020] },
  { nickname: 'neon_fox', timesMs: [27_980, 44_840, 34_150] },
  { nickname: 'drift_king', timesMs: [28_400, null, 33_200] },
  { nickname: 'turbo_mia', timesMs: [28_900, 46_480, 36_400] },
  { nickname: 'apex_wolf', timesMs: [29_350, 47_350, null] },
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

/** localStorage key holding the whole demo database */
export const DEMO_STORAGE_KEY = 'racing-demo-state';

/** Demo state schema version, bump to drop stale localStorage after a shape change */
const DEMO_STATE_VERSION = 1;

/** Leaderboard cap, mirrors LEADERBOARD_LIMIT in the API service */
const LEADERBOARD_LIMIT = 20;

/** Nickname rule, mirrors RegisterDto */
const NICKNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

/** Password bounds, mirror RegisterDto */
const PASSWORD_MIN_LENGTH = 4;
const PASSWORD_MAX_LENGTH = 128;

/** Answer latency so skeletons and disabled buttons behave like a live API; zero under tests */
const DEMO_LATENCY_MS = import.meta.env.MODE === 'test' ? 0 : 160;

/** Stored password form when WebCrypto is unavailable (insecure origin) */
const PLAIN_PREFIX = 'plain:';

const DAY_MS = 86_400_000;

type TDemoUser = TUserPublic & {
  /** SHA-256 of salt:password, never the password itself */
  passwordHash: string;
  /** Per-user salt of the demo hash */
  salt: string;
};

type TDemoResult = TRaceResultPublic & { trackSlug: string };

type TDemoState = {
  version: number;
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

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const randomHex = (length: number): string => {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
};

/** Demo-only local hash: SHA-256 with a per-user salt, not real security */
const hashPassword = async (password: string, salt: string): Promise<string> => {
  if (!crypto.subtle) {
    return `${PLAIN_PREFIX}${password}`;
  }
  const encoded = new TextEncoder().encode(`${salt}:${password}`);
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)));
};

const verifyPassword = async (user: TDemoUser, password: string): Promise<boolean> => {
  if (user.passwordHash.startsWith(PLAIN_PREFIX)) {
    return user.passwordHash === `${PLAIN_PREFIX}${password}`;
  }
  return (await hashPassword(password, user.salt)) === user.passwordHash;
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Builds the initial state with the demo account and seeded leaderboard rows */
const createInitialState = async (): Promise<TDemoState> => {
  const users: TDemoUser[] = [];
  const results: TDemoResult[] = [];
  SEED_ENTRIES.forEach((entry, userIndex) => {
    const id = `seed-${userIndex}`;
    const createdAt = new Date(Date.now() - (userIndex + 1) * DAY_MS).toISOString();
    users.push({
      id,
      nickname: entry.nickname,
      createdAt,
      salt: randomHex(8),
      // Seeded racers are not meant to log in: an arbitrary hash never matches a password
      passwordHash: randomHex(16),
    });
    entry.timesMs.forEach((timeMs, trackIndex) => {
      const track = TRACKS[trackIndex];
      if (timeMs === null || !track) {
        return;
      }
      results.push({
        id: randomHex(8),
        userId: id,
        trackId: track.id,
        trackSlug: track.slug,
        timeMs,
        createdAt,
      });
    });
  });
  const salt = randomHex(8);
  users.push({
    id: 'demo-user',
    nickname: DEMO_CREDENTIALS.nickname,
    createdAt: new Date().toISOString(),
    salt,
    passwordHash: await hashPassword(DEMO_CREDENTIALS.password, salt),
  });
  return { version: DEMO_STATE_VERSION, users, results, currentUserId: null };
};

/** Fallback database when localStorage is unavailable (private mode) */
let memoryState: TDemoState | null = null;

let storageAvailable = true;

/** Parses the stored state; anything stale or malformed counts as absent */
const readStoredState = (): TDemoState | null => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(DEMO_STORAGE_KEY);
  } catch {
    storageAvailable = false;
    return null;
  }
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<TDemoState>;
    if (
      parsed.version !== DEMO_STATE_VERSION ||
      !Array.isArray(parsed.users) ||
      !Array.isArray(parsed.results)
    ) {
      return null;
    }
    return {
      version: DEMO_STATE_VERSION,
      users: parsed.users,
      results: parsed.results,
      currentUserId: parsed.currentUserId ?? null,
    };
  } catch {
    return null;
  }
};

const readState = async (): Promise<TDemoState> => {
  if (storageAvailable) {
    return readStoredState() ?? (await createInitialState());
  }
  memoryState ??= await createInitialState();
  return memoryState;
};

const writeState = (state: TDemoState): void => {
  memoryState = state;
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode: the demo keeps running from memory
    storageAvailable = false;
  }
};

const toPublicUser = (user: TDemoUser): TUserPublic => {
  return { id: user.id, nickname: user.nickname, createdAt: user.createdAt };
};

/** Best result of one user on one track: earliest createdAt wins ties, like ordering by timeMs */
const bestOwnResult = (results: TDemoResult[]): TDemoResult => {
  return results.reduce((best, result) => (result.timeMs < best.timeMs ? result : best));
};

const firstOwnResult = (results: TDemoResult[]): TDemoResult => {
  return results.reduce((first, result) => (result.createdAt < first.createdAt ? result : first));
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
  const best = bestOwnResult(races);
  const first = firstOwnResult(races);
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
    ([rivalId, timeMs]) => rivalId !== userId && timeMs < best.timeMs,
  ).length;
  return {
    trackId: track.id,
    trackSlug: track.slug,
    trackName: track.name,
    races: races.length,
    bestTimeMs: best.timeMs,
    totalTimeMs: races.reduce((sum, race) => sum + race.timeMs, 0),
    rank: fasterRivals + 1,
    gapToLeaderMs: Math.max(0, best.timeMs - leaderTime),
    improvementMs: Math.max(0, first.timeMs - best.timeMs),
  };
};

const buildMe = (state: TDemoState, user: TDemoUser): TMeResponse => {
  const own = state.results.filter((result) => result.userId === user.id);
  const perTrack = TRACKS.map((track) => toTrackStat(state, user.id, track)).filter(
    (stat): stat is TUserTrackStat => stat !== null,
  );
  const bestResults: TUserBestResult[] = perTrack.map((stat) => {
    const best = bestOwnResult(own.filter((result) => result.trackId === stat.trackId));
    return {
      trackId: stat.trackId,
      trackSlug: stat.trackSlug,
      trackName: stat.trackName,
      timeMs: stat.bestTimeMs,
      createdAt: best.createdAt,
    };
  });
  const dates = own.map((result) => result.createdAt).sort();
  return {
    user: toPublicUser(user),
    bestResults,
    stats: {
      totalRaces: own.length,
      tracksCompleted: perTrack.length,
      totalTimeMs: perTrack.reduce((sum, stat) => sum + stat.totalTimeMs, 0),
      firstRaceAt: dates[0] ?? null,
      lastRaceAt: dates[dates.length - 1] ?? null,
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
    .slice(0, LEADERBOARD_LIMIT)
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
const handle = async (
  url: string,
  method: string,
  body: TDemoRequestBody,
): Promise<TDemoResponse> => {
  const state = await readState();
  const [path, query] = url.split('?');
  const currentUser = state.users.find((user) => user.id === state.currentUserId) ?? null;

  if (path === API_ROUTES.health) {
    return ok({ status: 'ok' });
  }

  if (path === API_ROUTES.tracks) {
    return ok(TRACKS);
  }

  if (path === LEADERBOARD_PATH) {
    const trackSlug = new URLSearchParams(query ?? '').get('trackSlug') ?? TRACK_SLUG_COASTAL_OVAL;
    if (!TRACKS.some((track) => track.slug === trackSlug)) {
      return fail(404, 'Трасса не найдена');
    }
    return ok(buildLeaderboard(state, trackSlug));
  }

  if (path === API_ROUTES.register) {
    const payload = body as TRegisterRequest;
    const nickname = payload.nickname?.trim() ?? '';
    const password = payload.password ?? '';
    if (!NICKNAME_RE.test(nickname)) {
      return fail(400, 'Ник: от 3 до 20 символов, латиница, цифры и знак подчеркивания');
    }
    if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
      return fail(400, 'Пароль не короче 4 символов');
    }
    if (state.users.some((user) => user.nickname.toLowerCase() === nickname.toLowerCase())) {
      return fail(409, 'Этот никнейм уже занят');
    }
    const salt = randomHex(8);
    const user: TDemoUser = {
      id: randomHex(8),
      nickname,
      passwordHash: await hashPassword(password, salt),
      salt,
      createdAt: new Date().toISOString(),
    };
    state.users.push(user);
    state.currentUserId = user.id;
    writeState(state);
    return ok(authResponse(user));
  }

  if (path === API_ROUTES.login) {
    const payload = body as TLoginRequest;
    const user = state.users.find(
      (item) => item.nickname.toLowerCase() === (payload.nickname ?? '').trim().toLowerCase(),
    );
    if (!user || !(await verifyPassword(user, payload.password ?? ''))) {
      return fail(401, 'Неверный никнейм или пароль');
    }
    state.currentUserId = user.id;
    writeState(state);
    return ok(authResponse(user));
  }

  if (path === API_ROUTES.refresh) {
    if (!currentUser) {
      return fail(401, 'Сессия не найдена');
    }
    return ok({ tokens: { accessToken: `demo.${currentUser.id}` } });
  }

  if (path === API_ROUTES.logout) {
    state.currentUserId = null;
    writeState(state);
    return { data: undefined };
  }

  if (path === API_ROUTES.me) {
    if (!currentUser) {
      return fail(401, 'Требуется вход');
    }
    return ok(buildMe(state, currentUser));
  }

  if (path === API_ROUTES.raceResults && method === 'POST') {
    if (!currentUser) {
      return fail(401, 'Войдите, чтобы сохранить результат');
    }
    const payload = body as TCreateRaceResultRequest;
    const timeMs = Math.round(payload.timeMs);
    if (!Number.isInteger(timeMs) || timeMs < RACE_TIME_MIN_MS || timeMs > RACE_TIME_MAX_MS) {
      return fail(400, 'Недопустимое время круга');
    }
    const track = TRACKS.find((item) => item.id === payload.trackId);
    if (!track) {
      return fail(404, 'Трасса не найдена');
    }
    const result: TDemoResult = {
      id: randomHex(8),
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
  await delay(DEMO_LATENCY_MS);
  return handle(
    request.url,
    (request.method ?? 'GET').toUpperCase(),
    request.body as TDemoRequestBody,
  );
};
