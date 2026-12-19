import { OrbitStore } from './store.ts';

function loadDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.DATABASE_URL;
  if (!value) throw new Error('DATABASE_URL is required to run database migrations.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (url.protocol !== 'postgresql:') throw new Error('DATABASE_URL must use the postgresql:// protocol.');
  return value;
}

const store = new OrbitStore(loadDatabaseUrl());
try {
  await store.migrate();
  console.log('Database migrations applied successfully.');
} finally {
  await store.close();
}
