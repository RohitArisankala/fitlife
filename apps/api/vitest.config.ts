import 'dotenv/config';
import { defineConfig } from 'vitest/config';

/**
 * Tests run against PostgreSQL in a throwaway schema created for this run only (test_<timestamp>),
 * so the app's own schema (`app`) is never touched. Uses TEST_DATABASE_URL if set, else DATABASE_URL.
 */
const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
if (!/^postgres(ql)?:\/\//.test(base) || base.includes('YOUR_DB_PASSWORD')) {
  throw new Error('Set DATABASE_URL (or TEST_DATABASE_URL) in apps/api/.env to a PostgreSQL connection string before running tests.');
}
const schema = `test_${Date.now()}`;
const url = new URL(base);
url.searchParams.set('schema', schema);
const testUrl = url.toString();

// Read by test/globalSetup.ts, which runs in this same process.
process.env.GYM_TEST_DATABASE_URL = testUrl;
process.env.GYM_TEST_SCHEMA = schema;

export default defineConfig({
  test: {
    globalSetup: ['./test/globalSetup.ts'],
    env: {
      DATABASE_URL: testUrl,
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret',
      OTP_SECRET: 'test-otp',
      PAYMENT_WEBHOOK_SECRET: 'test-webhook',
    },
    fileParallelism: false,
    // Generous: each query is a network round trip to the hosted database.
    testTimeout: 180000,
    hookTimeout: 120000,
  },
});
