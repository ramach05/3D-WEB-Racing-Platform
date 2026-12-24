/** Base URL of the Nest API */
export const getApiBaseUrl = (): string => {
  return import.meta.env.VITE_API_URL ?? 'http://localhost:3000';
};

/** Static GitHub Pages build: no backend, the demo store answers from localStorage */
export const isDemoMode = import.meta.env.VITE_DEMO === '1';

export const THEME_STORAGE_KEY = 'racing-theme';
export const LOCALE_STORAGE_KEY = 'racing-locale';
/** v4: suv → pickup, resets the stale stored selection */
export const VEHICLE_STORAGE_KEY = 'racing-vehicle-v4';
