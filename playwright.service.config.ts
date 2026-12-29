import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/service',
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: { baseURL: 'http://127.0.0.1:5182/autospectra-overlay/', headless: true },
  projects: [{ name: 'service', use: { ...devices['Desktop Chrome'], viewport: { width: 1430, height: 960 } } }],
  webServer: {
    command: 'npm run build && uv run --locked --directory backend python -m bench.browser_server',
    url: 'http://127.0.0.1:5182/healthz', reuseExistingServer: false, timeout: 150_000,
    env: { ASO_CLOUD_ENABLED: '0', VITE_TRACKING: '0' },
  },
});
