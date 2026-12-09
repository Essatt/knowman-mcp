import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: '*.pw.ts',
  timeout: 30_000,
  use: {
    headless: true,
    launchOptions: { executablePath: '/Users/esatbalkir/.local/share/chrome-for-testing/chrome/mac_arm-158.0.8127.107/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' },
  },
})
