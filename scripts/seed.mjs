import { neon } from '@neondatabase/serverless';
import { hashPassword } from '../src/lib/crypto.js';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('Error: DATABASE_URL is not set.');
    process.exit(1);
  }

  const email = (process.env.SUPERADMIN_EMAIL || 'admin@pustaka.local').trim().toLowerCase();
  const username = (process.env.SUPERADMIN_USERNAME || 'superadmin').trim().toLowerCase();
  const password = process.env.SUPERADMIN_PASSWORD || 'SuperAdmin123!';
  const displayName = process.env.SUPERADMIN_NAME || 'Super Admin Pustaka';

  const sql = neon(databaseUrl);
  const passwordHash = await hashPassword(password);

  const existing = await sql`
    SELECT id, username, email, role FROM users
    WHERE LOWER(email) = ${email} OR LOWER(username) = ${username}
    LIMIT 1
  `;

  if (existing.length > 0) {
    await sql`
      UPDATE users
      SET role = 'superadmin', password_hash = ${passwordHash}, updated_at = NOW()
      WHERE id = ${existing[0].id}::uuid
    `;
    console.log(`Updated existing user "${existing[0].username}" (${existing[0].email}) to superadmin.`);
  } else {
    const rows = await sql`
      INSERT INTO users (username, email, password_hash, display_name, bio, role)
      VALUES (${username}, ${email}, ${passwordHash}, ${displayName}, 'Pengurus utama koleksi Pustaka Digital.', 'superadmin')
      RETURNING id, username, email, role
    `;
    console.log('Created superadmin account:', rows[0]);
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
