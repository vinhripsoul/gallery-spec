import { defineConfig } from 'vitest/config';
export default defineConfig({
  // One file at a time: all files share one server, and "log out on all devices" in one would log the others out.
  test: { globalSetup: './test/global-setup.js', testTimeout: 30000, hookTimeout: 120000, fileParallelism: false },
});
