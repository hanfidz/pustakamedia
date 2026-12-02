import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createMemoryDatabase } from '../src/lib/memory-db.js';
import { MemoryStorageAdapter } from '../src/lib/storage.js';
import { hashPassword } from '../src/lib/crypto.js';

async function setupTestApp() {
  const db = createMemoryDatabase();
  const storage = new MemoryStorageAdapter();
  const authSecret = 'test-secret-key-32-chars-minimum-length';

  const superPasswordHash = await hashPassword('SuperSecret123');
  const superadmin = await db.createUser({
    username: 'superadmin',
    email: 'super@pustaka.local',
    passwordHash: superPasswordHash,
    displayName: 'Super Admin',
    role: 'superadmin'
  });

  const app = createApp(async () => ({
    db,
    storage,
    authSecret,
    appName: 'Pustaka Test'
  }));

  async function req(path, options = {}, cookie = '') {
    const headers = new Headers(options.headers || {});
    if (cookie) headers.set('Cookie', cookie);
    const res = await app.request(`http://localhost${path}`, { ...options, headers });
    const setCookieHeader = res.headers.get('set-cookie');
    const nextCookie = setCookieHeader ? setCookieHeader.split(';')[0] : cookie;
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json() : await res.arrayBuffer();
    return { status: res.status, headers: res.headers, data, cookie: nextCookie };
  }

  return { app, db, storage, superadmin, req };
}

test('User registration cannot escalate role, login/logout & profile update work', async () => {
  const { req } = await setupTestApp();

  // Register regular user (attempting role: 'superadmin' must be ignored)
  const reg = await req('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'ali_pembaca',
      email: 'ali@example.com',
      password: 'password123',
      displayName: 'Ali Pembaca',
      role: 'superadmin'
    })
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.role, 'user');
  assert.ok(reg.cookie.includes('pustaka_session='));

  // Profile update with multipart avatar upload
  const profForm = new FormData();
  profForm.set('displayName', 'Ali Baharu');
  profForm.set('bio', 'Peminat buku dan muzik lo-fi.');
  profForm.set('avatar', new File([new Uint8Array([137, 80, 78, 71])], 'avatar.png', { type: 'image/png' }));

  const updated = await req('/api/profile', { method: 'PUT', body: profForm }, reg.cookie);
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.display_name, 'Ali Baharu');
  assert.equal(updated.data.user.bio, 'Peminat buku dan muzik lo-fi.');
  assert.ok(updated.data.user.avatar_url.startsWith('/api/media/avatars/'));

  // Avatar can be fetched from storage
  const avatarRes = await req(updated.data.user.avatar_url);
  assert.equal(avatarRes.status, 200);
  assert.equal(avatarRes.data.byteLength, 4);

  // Regular user is forbidden from admin endpoints
  const forbidden = await req('/api/admin/stats', {}, reg.cookie);
  assert.equal(forbidden.status, 403);
});

test('Superadmin can create image, soundtrack, and PDF; range-stream media; edit & delete', async () => {
  const { req } = await setupTestApp();

  const login = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'superadmin', password: 'SuperSecret123' })
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.role, 'superadmin');
  const adminCookie = login.cookie;

  // Create soundtrack (WAV)
  const wavBytes = new Uint8Array(128).fill(7);
  const trackForm = new FormData();
  trackForm.set('type', 'soundtrack');
  trackForm.set('title', 'Melodi Malam');
  trackForm.set('artistOrAuthor', 'Studio Super');
  trackForm.set('category', 'Ambient');
  trackForm.set('tags', 'studio,ambient');
  trackForm.set('durationSeconds', '16');
  trackForm.set('file', new File([wavBytes], 'melodi.wav', { type: 'audio/wav' }));

  const createdTrack = await req('/api/admin/items', { method: 'POST', body: trackForm }, adminCookie);
  assert.equal(createdTrack.status, 201);
  const track = createdTrack.data.item;
  assert.equal(track.type, 'soundtrack');
  assert.equal(track.duration_seconds, 16);

  // Verify HTTP 206 Range streaming on soundtrack
  const rangeRes = await req(track.file_url, { headers: { Range: 'bytes=0-31' } });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-31/128');
  assert.equal(rangeRes.data.byteLength, 32);

  // Create PDF
  const pdfForm = new FormData();
  pdfForm.set('type', 'pdf');
  pdfForm.set('title', 'Buku Nota Node.js');
  pdfForm.set('artistOrAuthor', 'Penulis Utama');
  pdfForm.set('pageCount', '42');
  pdfForm.set('file', new File([new TextEncoder().encode('%PDF-1.4\n')], 'nota.pdf', { type: 'application/pdf' }));
  const createdPdf = await req('/api/admin/items', { method: 'POST', body: pdfForm }, adminCookie);
  assert.equal(createdPdf.status, 201);
  assert.equal(createdPdf.data.item.page_count, 42);

  // Edit soundtrack metadata
  const edited = await req(
    `/api/admin/items/${track.id}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Melodi Malam (Edisi Studio)', category: 'Lo-Fi' })
    },
    adminCookie
  );
  assert.equal(edited.status, 200);
  assert.equal(edited.data.item.title, 'Melodi Malam (Edisi Studio)');
  assert.equal(edited.data.item.category, 'Lo-Fi');

  // Delete soundtrack & verify media is removed from R2 storage too
  const deleted = await req(`/api/admin/items/${track.id}`, { method: 'DELETE' }, adminCookie);
  assert.equal(deleted.status, 200);
  const missingMedia = await req(track.file_url);
  assert.equal(missingMedia.status, 404);
});

test('Both user and superadmin can like and comment; superadmin can moderate comments', async () => {
  const { req } = await setupTestApp();

  // Superadmin logs in and uploads an image
  const adminLogin = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'super@pustaka.local', password: 'SuperSecret123' })
  });
  const adminCookie = adminLogin.cookie;

  const imgForm = new FormData();
  imgForm.set('type', 'image');
  imgForm.set('title', 'Pemandangan Gunung');
  imgForm.set('file', new File([new Uint8Array([1, 2, 3, 4])], 'gunung.png', { type: 'image/png' }));
  const imgRes = await req('/api/admin/items', { method: 'POST', body: imgForm }, adminCookie);
  const itemId = imgRes.data.item.id;

  // Register normal user
  const userReg = await req('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'siti',
      email: 'siti@example.com',
      password: 'password123',
      displayName: 'Siti'
    })
  });
  const userCookie = userReg.cookie;

  // User likes and comments
  const userLike = await req(`/api/items/${itemId}/like`, { method: 'POST' }, userCookie);
  assert.equal(userLike.status, 200);
  assert.equal(userLike.data.liked, true);
  assert.equal(userLike.data.likes_count, 1);

  const userComment = await req(
    `/api/items/${itemId}/comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Gambar yang sangat cantik!' })
    },
    userCookie
  );
  assert.equal(userComment.status, 201);
  const userCommentId = userComment.data.comment.id;

  // Superadmin ALSO likes and comments
  const adminLike = await req(`/api/items/${itemId}/like`, { method: 'POST' }, adminCookie);
  assert.equal(adminLike.status, 200);
  assert.equal(adminLike.data.liked, true);
  assert.equal(adminLike.data.likes_count, 2);

  const adminComment = await req(
    `/api/items/${itemId}/comments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Terima kasih kerana menyokong!' })
    },
    adminCookie
  );
  assert.equal(adminComment.status, 201);

  // User cannot delete superadmin's comment
  const userDeleteAdminComment = await req(`/api/comments/${adminComment.data.comment.id}`, { method: 'DELETE' }, userCookie);
  assert.equal(userDeleteAdminComment.status, 403);

  // Superadmin can delete user's comment
  const adminDeleteUserComment = await req(`/api/comments/${userCommentId}`, { method: 'DELETE' }, adminCookie);
  assert.equal(adminDeleteUserComment.status, 200);

  // Toggle unlike by user
  const userUnlike = await req(`/api/items/${itemId}/like`, { method: 'POST' }, userCookie);
  assert.equal(userUnlike.data.liked, false);
  assert.equal(userUnlike.data.likes_count, 1);
});
