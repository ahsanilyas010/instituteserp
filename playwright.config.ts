import { defineConfig } from '@playwright/test'
// Real browser tests, for what plain page requests cannot show: marking a class with no signal.
export default defineConfig({ testDir: 'tests/phone', workers: 1, timeout: 60_000, reporter: 'list', use: { trace: 'retain-on-failure' } })
