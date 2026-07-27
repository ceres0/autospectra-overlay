/// <reference types="vite/client" />

// Injected at build time from package.json via Vite `define` (see vite.config.ts).
declare const __APP_VERSION__: string;

// Injected at build time for server-side telemetry (see vite.config.ts).
// Only enabled when VITE_TRACKING=1 is set at build time.
declare const __TRACKING_ENABLED__: boolean;
declare const __TRACK_ENDPOINT__: string;
declare const __WEBSITE_ID__: string;