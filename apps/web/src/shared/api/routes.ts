/** Leaderboard path without the query string: the demo store matches it before splitting the query */
export const LEADERBOARD_PATH = '/leaderboard';

/** API paths shared by the real base query and the demo store, so a rename cannot desync them */
export const API_ROUTES = {
  health: '/health',
  tracks: '/tracks',
  leaderboard: (trackSlug: string): string =>
    `${LEADERBOARD_PATH}?trackSlug=${encodeURIComponent(trackSlug)}`,
  register: '/auth/register',
  login: '/auth/login',
  refresh: '/auth/refresh',
  logout: '/auth/logout',
  me: '/auth/me',
  raceResults: '/race-results',
} as const;
