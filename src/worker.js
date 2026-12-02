import { createApp } from './app.js';
import { createNeonDatabase } from './lib/db.js';
import { R2StorageAdapter } from './lib/storage.js';

const dbCache = new Map();

function getNeonDb(databaseUrl) {
  if (!dbCache.has(databaseUrl)) {
    dbCache.set(databaseUrl, createNeonDatabase(databaseUrl));
  }
  return dbCache.get(databaseUrl);
}

const app = createApp(async (c) => {
  const env = c.env;
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL secret/binding is missing on Cloudflare Worker');
  }
  if (!env.MEDIA_BUCKET) {
    throw new Error('MEDIA_BUCKET R2 binding is missing on Cloudflare Worker');
  }
  return {
    db: getNeonDb(env.DATABASE_URL),
    storage: new R2StorageAdapter(env.MEDIA_BUCKET),
    authSecret: env.AUTH_SECRET,
    appName: env.APP_NAME || 'Pustaka Digital'
  };
});

// Fallback non-API requests to Cloudflare Workers Static Assets
app.all('*', async (c) => {
  if (c.env?.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not Found', 404);
});

export default app;
