/// <reference types="vite/client" />

type ImportMetaEnv = {
  readonly VITE_API_URL: string;
  /** '1' turns on the in-browser demo store instead of the Nest API */
  readonly VITE_DEMO?: string;
  /** Vite mode: 'development', 'production' or 'test' under Vitest */
  readonly MODE: string;
};

type ImportMeta = {
  readonly env: ImportMetaEnv;
};

declare module '*.ttf' {
  const src: string;
  export default src;
}
