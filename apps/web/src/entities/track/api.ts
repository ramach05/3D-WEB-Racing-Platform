import type { TTrackPublic } from '@racing/shared';
import { API_ROUTES, racingApi } from '@/shared/api';

/** RTK endpoint for the track list */
export const trackApi = racingApi.injectEndpoints({
  endpoints: (build) => ({
    getTracks: build.query<TTrackPublic[], void>({
      query: () => API_ROUTES.tracks,
      providesTags: ['Track'],
    }),
  }),
});

export const { useGetTracksQuery } = trackApi;
