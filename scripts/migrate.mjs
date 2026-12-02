import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('Error: DATABASE_URL is not set. Add it to .env or environment variables.');
    process.exit(1);
  }

  const schemaSql = await fs.readFile(path.join(rootDir, 'db', 'schema.sql'), 'utf8');
  const sql = neon(databaseUrl);

  // Split by semicolon at line ends while keeping valid SQL statements
  const statements = schemaSql
    .split(/;\s*\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('--'));

  console.log(`Running ${statements.length} schema statements against Neon...`);
  for (const stmt of statements) {
    await sql(stmt);
  }
  console.log('Migration completed successfully.');
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
