import type { TLeaderboardEntry } from '@racing/shared';
import { API_ROUTES, racingApi } from '@/shared/api';

/** RTK endpoint for the leaderboard by trackSlug */
export const leaderboardApi = racingApi.injectEndpoints({
  endpoints: (build) => ({
    getLeaderboard: build.query<TLeaderboardEntry[], string>({
      query: (trackSlug) => API_ROUTES.leaderboard(trackSlug),
      providesTags: (_result, _error, trackSlug) => [{ type: 'Leaderboard', id: trackSlug }],
    }),
  }),
});

export const { useGetLeaderboardQuery } = leaderboardApi;
