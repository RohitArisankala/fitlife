import { execSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Creates this run's private schema (test_<timestamp>) with `prisma db push`, seeds it, and drops it
 * when the run ends. It only ever drops the schema this run created; no other schema is touched.
 */
export default function setup() {
  const cwd = path.resolve(import.meta.dirname, '..');
  const url = process.env.GYM_TEST_DATABASE_URL;
  const schema = process.env.GYM_TEST_SCHEMA;
  if (!url || !schema || !/^test_\d+$/.test(schema)) throw new Error('Test database URL was not prepared by vitest.config.ts');

  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test' };
  execSync('npx prisma db push --skip-generate', { cwd, env, stdio: 'inherit' });
  execSync('npx tsx prisma/seed.ts', { cwd, env, stdio: 'inherit' });

  return async function teardown() {
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    try {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await prisma.$disconnect();
    }
  };
}
