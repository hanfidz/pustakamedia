import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { hashPassword, verifyPassword, signSessionToken, verifySessionToken } from './lib/crypto.js';
import { buildObjectKey } from './lib/storage.js';

const SESSION_COOKIE = 'pustaka_session';

const ALLOWED_MIME = {
  image: new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']),
  soundtrack: new Set([
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/ogg',
    'audio/mp4',
    'audio/m4a',
    'audio/x-m4a',
    'audio/aac',
    'audio/webm',
    'audio/flac'
  ]),
  pdf: new Set(['application/pdf'])
};

const EXT_FALLBACK_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  webm: 'audio/webm',
  flac: 'audio/flac',
  pdf: 'application/pdf'
};

function resolveMimeType(file) {
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type.toLowerCase();
  }
  const match = /\.([a-zA-Z0-9]+)$/.exec(file.name || '');
  if (match) {
    return EXT_FALLBACK_MIME[match[1].toLowerCase()] || 'application/octet-stream';
  }
  return 'application/octet-stream';
}

function parseTags(raw) {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 12);
  }
  return [];
}

function isSecureRequest(c) {
  const proto = c.req.header('x-forwarded-proto') || new URL(c.req.url).protocol.replace(':', '');
  return proto === 'https';
}

function encodeMediaKey(key) {
  return key.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function serializeItem(item) {
  if (!item) return null;
  return {
    ...item,
    file_url: `/api/media/${encodeMediaKey(item.file_key)}`,
    cover_url: item.cover_key ? `/api/media/${encodeMediaKey(item.cover_key)}` : null,
    author_avatar_url: item.author_avatar_key ? `/api/media/${encodeMediaKey(item.author_avatar_key)}` : null
  };
}

function serializeUser(user) {
  if (!user) return null;
  return {
    ...user,
    avatar_url: user.avatar_key ? `/api/media/${encodeMediaKey(user.avatar_key)}` : null
  };
}

export function createApp(resolveDeps) {
  const app = new Hono();

  // Attach db, storage, secret, and current user on every /api/* request
  app.use('/api/*', async (c, next) => {
    const deps = await resolveDeps(c);
    c.set('db', deps.db);
    c.set('storage', deps.storage);
    c.set('authSecret', deps.authSecret || 'dev-insecure-secret-change-in-prod');
    c.set('appName', deps.appName || 'Pustaka Digital');

    let user = null;
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      const payload = await verifySessionToken(token, c.get('authSecret'));
      if (payload?.sub) {
        user = await deps.db.findUserById(payload.sub);
      }
    }
    c.set('user', user);
    await next();
  });

  function requireAuth(c) {
    const user = c.get('user');
    if (!user) {
      return { error: c.json({ error: 'Sila log masuk terlebih dahulu.' }, 401) };
    }
    return { user };
  }

  function requireSuperadmin(c) {
    const auth = requireAuth(c);
    if (auth.error) return auth;
    if (auth.user.role !== 'superadmin') {
      return { error: c.json({ error: 'Akses terhad kepada Superadmin sahaja.' }, 403) };
    }
    return auth;
  }

  // Health check
  app.get('/api/health', (c) => {
    const db = c.get('db');
    return c.json({
      ok: true,
      db: db.kind,
      appName: c.get('appName'),
      timestamp: new Date().toISOString()
    });
  });

  // --- AUTH ROUTES ---
  app.post('/api/auth/register', async (c) => {
    const db = c.get('db');
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Format JSON tidak sah.' }, 400);
    }

    const username = String(body.username || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const displayName = String(body.displayName || username).trim();

    if (!/^[a-z0-9_-]{3,24}$/.test(username)) {
      return c.json({ error: 'Username mestilah 3-24 aksara (huruf kecil, nombor, _ atau -).' }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: 'Alamat emel tidak sah.' }, 400);
    }
    if (password.length < 6) {
      return c.json({ error: 'Kata laluan mestilah sekurang-kurangnya 6 aksara.' }, 400);
    }
    if (!displayName || displayName.length > 60) {
      return c.json({ error: 'Nama paparan diperlukan (maksimum 60 aksara).' }, 400);
    }

    try {
      const passwordHash = await hashPassword(password);
      const user = await db.createUser({
        username,
        email,
        passwordHash,
        displayName,
        role: 'user'
      });

      const token = await signSessionToken({ sub: user.id, role: user.role }, c.get('authSecret'));
      setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: isSecureRequest(c),
        path: '/',
        maxAge: 60 * 60 * 24 * 7
      });

      return c.json({ user: serializeUser(user) }, 201);
    } catch (err) {
      if (err?.code === '23505' || String(err?.message).includes('exists')) {
        return c.json({ error: 'Username atau emel sudah didaftarkan.' }, 409);
      }
      throw err;
    }
  });

  app.post('/api/auth/login', async (c) => {
    const db = c.get('db');
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Format JSON tidak sah.' }, 400);
    }

    const identifier = String(body.identifier || body.email || body.username || '').trim();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return c.json({ error: 'Username/emel dan kata laluan diperlukan.' }, 400);
    }

    const userWithPw = await db.findUserWithPasswordByIdentifier(identifier);
    if (!userWithPw || !(await verifyPassword(password, userWithPw.password_hash))) {
      return c.json({ error: 'Username/emel atau kata laluan tidak tepat.' }, 401);
    }

    const { password_hash: _pw, ...user } = userWithPw;
    const token = await signSessionToken({ sub: user.id, role: user.role }, c.get('authSecret'));
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isSecureRequest(c),
      path: '/',
      maxAge: 60 * 60 * 24 * 7
    });

    return c.json({ user: serializeUser(user) });
  });

  app.post('/api/auth/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/auth/me', (c) => {
    const user = c.get('user');
    return c.json({ user: serializeUser(user) });
  });

  // --- PROFILE ROUTES ---
  app.get('/api/profile', async (c) => {
    const auth = requireAuth(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const profile = await db.getPublicProfile(auth.user.username, auth.user.id);
    return c.json({
      user: serializeUser(auth.user),
      likedItems: (profile?.likedItems || []).map(serializeItem),
      recentComments: profile?.recentComments || []
    });
  });

  app.put('/api/profile', async (c) => {
    const auth = requireAuth(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const storage = c.get('storage');
    const contentType = c.req.header('content-type') || '';

    let displayName;
    let bio;
    let avatarKey;

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      if (form.has('displayName')) displayName = String(form.get('displayName') || '').trim();
      if (form.has('bio')) bio = String(form.get('bio') || '').trim();
      const avatarFile = form.get('avatar');
      if (avatarFile && typeof avatarFile === 'object' && avatarFile.size > 0) {
        const mime = resolveMimeType(avatarFile);
        if (!ALLOWED_MIME.image.has(mime)) {
          return c.json({ error: 'Avatar mestilah fail gambar (JPEG, PNG, WEBP, GIF).' }, 400);
        }
        if (avatarFile.size > 5 * 1024 * 1024) {
          return c.json({ error: 'Saiz avatar maksimum ialah 5MB.' }, 400);
        }
        const key = buildObjectKey('avatars', avatarFile.name || 'avatar.png');
        await storage.put(key, await avatarFile.arrayBuffer(), mime, { userId: auth.user.id });
        if (auth.user.avatar_key) {
          await storage.delete(auth.user.avatar_key);
        }
        avatarKey = key;
      }
    } else {
      let body;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: 'Format permintaan tidak sah.' }, 400);
      }
      if (body.displayName !== undefined) displayName = String(body.displayName).trim();
      if (body.bio !== undefined) bio = String(body.bio).trim();
    }

    if (displayName !== undefined && (!displayName || displayName.length > 60)) {
      return c.json({ error: 'Nama paparan mestilah 1-60 aksara.' }, 400);
    }
    if (bio !== undefined && bio.length > 400) {
      return c.json({ error: 'Bio maksimum 400 aksara.' }, 400);
    }

    const updated = await db.updateUserProfile(auth.user.id, { displayName, bio, avatarKey });
    return c.json({ user: serializeUser(updated) });
  });

  app.get('/api/users/:username', async (c) => {
    const db = c.get('db');
    const viewer = c.get('user');
    const username = c.req.param('username');
    const profile = await db.getPublicProfile(username, viewer?.id || null);
    if (!profile) {
      return c.json({ error: 'Profil pengguna tidak dijumpai.' }, 404);
    }
    return c.json({
      user: serializeUser(profile.user),
      likedItems: profile.likedItems.map(serializeItem),
      recentComments: profile.recentComments
    });
  });

  // --- MEDIA STREAMING FROM R2 ---
  app.get('/api/media/:key{.+}', async (c) => {
    const storage = c.get('storage');
    const rawKey = c.req.param('key');
    if (!rawKey || rawKey.includes('..')) {
      return c.json({ error: 'Kunci media tidak sah.' }, 400);
    }
    const key = decodeURIComponent(rawKey);
    const rangeHeader = c.req.header('range') || null;
    const obj = await storage.get(key, rangeHeader);
    if (!obj) {
      return c.json({ error: 'Fail media tidak dijumpai.' }, 404);
    }

    const headers = new Headers();
    headers.set('Content-Type', obj.contentType || 'application/octet-stream');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    if (obj.etag) headers.set('ETag', obj.etag);

    if (obj.range && typeof obj.range.offset === 'number') {
      const start = obj.range.offset;
      const length = obj.range.length ?? Math.max(0, obj.size - start);
      const end = start + length - 1;
      headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
      headers.set('Content-Length', String(length));
      return new Response(obj.body, { status: 206, headers });
    }

    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { status: 200, headers });
  });

  // --- PUBLIC LIBRARY ITEMS + LIKE & COMMENT ---
  app.get('/api/items', async (c) => {
    const db = c.get('db');
    const viewer = c.get('user');
    const type = c.req.query('type') || 'all';
    const category = c.req.query('category') || '';
    const search = c.req.query('search') || '';
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 60)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));

    const items = await db.listItems({
      type,
      category,
      search,
      viewerId: viewer?.id || null,
      limit,
      offset
    });
    return c.json({ items: items.map(serializeItem) });
  });

  app.get('/api/items/:id', async (c) => {
    const db = c.get('db');
    const viewer = c.get('user');
    const id = c.req.param('id');
    const item = await db.getItemById(id, viewer?.id || null);
    if (!item) {
      return c.json({ error: 'Kandungan tidak dijumpai.' }, 404);
    }
    const comments = await db.listComments(id);
    return c.json({
      item: serializeItem(item),
      comments: comments.map((cm) => ({
        ...cm,
        avatar_url: cm.avatar_key ? `/api/media/${encodeMediaKey(cm.avatar_key)}` : null
      }))
    });
  });

  app.post('/api/items/:id/like', async (c) => {
    const auth = requireAuth(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const itemId = c.req.param('id');
    const item = await db.getItemById(itemId, auth.user.id);
    if (!item) {
      return c.json({ error: 'Kandungan tidak dijumpai.' }, 404);
    }
    const result = await db.toggleLike(auth.user.id, itemId);
    return c.json(result);
  });

  app.get('/api/items/:id/comments', async (c) => {
    const db = c.get('db');
    const itemId = c.req.param('id');
    const comments = await db.listComments(itemId);
    return c.json({
      comments: comments.map((cm) => ({
        ...cm,
        avatar_url: cm.avatar_key ? `/api/media/${encodeMediaKey(cm.avatar_key)}` : null
      }))
    });
  });

  app.post('/api/items/:id/comments', async (c) => {
    const auth = requireAuth(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const itemId = c.req.param('id');
    const item = await db.getItemById(itemId, auth.user.id);
    if (!item) {
      return c.json({ error: 'Kandungan tidak dijumpai.' }, 404);
    }

    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Format JSON tidak sah.' }, 400);
    }
    const text = String(body.body || '').trim();
    if (!text || text.length > 1000) {
      return c.json({ error: 'Komen mestilah 1-1000 aksara.' }, 400);
    }

    const comment = await db.createComment(auth.user.id, itemId, text);
    return c.json(
      {
        comment: {
          ...comment,
          avatar_url: comment.avatar_key ? `/api/media/${encodeMediaKey(comment.avatar_key)}` : null
        }
      },
      201
    );
  });

  app.delete('/api/comments/:commentId', async (c) => {
    const auth = requireAuth(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const commentId = c.req.param('commentId');
    const comment = await db.findCommentById(commentId);
    if (!comment) {
      return c.json({ error: 'Komen tidak dijumpai.' }, 404);
    }
    if (auth.user.role !== 'superadmin' && comment.user_id !== auth.user.id) {
      return c.json({ error: 'Anda tidak dibenarkan memadam komen ini.' }, 403);
    }
    await db.deleteComment(commentId);
    return c.json({ ok: true });
  });

  // --- SUPERADMIN MANAGEMENT ROUTES ---
  app.get('/api/admin/stats', async (c) => {
    const auth = requireSuperadmin(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const [stats, users] = await Promise.all([db.getStats(), db.listUsers()]);
    return c.json({
      stats,
      users: users.map(serializeUser)
    });
  });

  app.post('/api/admin/items', async (c) => {
    const auth = requireSuperadmin(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const storage = c.get('storage');

    const form = await c.req.formData();
    const type = String(form.get('type') || '').trim();
    const title = String(form.get('title') || '').trim();
    const description = String(form.get('description') || '').trim();
    const category = String(form.get('category') || 'Umum').trim() || 'Umum';
    const tags = parseTags(String(form.get('tags') || ''));
    const artistOrAuthor = String(form.get('artistOrAuthor') || '').trim();
    const durationSeconds = Math.max(0, Math.round(Number(form.get('durationSeconds') || 0)));
    const pageCount = Math.max(0, Math.round(Number(form.get('pageCount') || 0)));

    let metadata = {};
    const rawMeta = form.get('metadata');
    if (typeof rawMeta === 'string' && rawMeta.trim()) {
      try {
        metadata = JSON.parse(rawMeta);
      } catch {
        metadata = {};
      }
    }

    if (!['image', 'soundtrack', 'pdf'].includes(type)) {
      return c.json({ error: 'Jenis kandungan tidak sah (image, soundtrack, pdf).' }, 400);
    }
    if (!title || title.length > 140) {
      return c.json({ error: 'Tajuk diperlukan (maksimum 140 aksara).' }, 400);
    }

    const file = form.get('file');
    if (!file || typeof file !== 'object' || file.size === 0) {
      return c.json({ error: 'Fail utama diperlukan.' }, 400);
    }
    const maxBytes = type === 'image' ? 15 * 1024 * 1024 : 50 * 1024 * 1024;
    if (file.size > maxBytes) {
      return c.json({ error: `Saiz fail melebihi had (${Math.round(maxBytes / 1024 / 1024)}MB).` }, 400);
    }

    const mimeType = resolveMimeType(file);
    if (!ALLOWED_MIME[type].has(mimeType)) {
      return c.json({ error: `Format fail (${mimeType}) tidak disokong untuk jenis ${type}.` }, 400);
    }

    const fileKey = buildObjectKey(type === 'pdf' ? 'documents' : `${type}s`, file.name || `${type}.bin`);
    await storage.put(fileKey, await file.arrayBuffer(), mimeType, {
      type,
      uploadedBy: auth.user.id
    });

    let coverKey = null;
    const cover = form.get('cover');
    if (cover && typeof cover === 'object' && cover.size > 0) {
      const coverMime = resolveMimeType(cover);
      if (!ALLOWED_MIME.image.has(coverMime)) {
        await storage.delete(fileKey);
        return c.json({ error: 'Gambar kulit (cover) mestilah fail imej yang sah.' }, 400);
      }
      coverKey = buildObjectKey('covers', cover.name || 'cover.png');
      await storage.put(coverKey, await cover.arrayBuffer(), coverMime, {
        uploadedBy: auth.user.id
      });
    }

    const created = await db.createItem({
      type,
      title,
      description,
      category,
      tags,
      fileKey,
      fileName: file.name || `${type}`,
      mimeType,
      fileSize: file.size,
      coverKey,
      artistOrAuthor,
      durationSeconds,
      pageCount,
      metadata,
      createdBy: auth.user.id
    });

    const fullItem = await db.getItemById(created.id, auth.user.id);
    return c.json({ item: serializeItem(fullItem) }, 201);
  });

  app.put('/api/admin/items/:id', async (c) => {
    const auth = requireSuperadmin(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const storage = c.get('storage');
    const id = c.req.param('id');

    const existing = await db.getItemById(id, auth.user.id);
    if (!existing) {
      return c.json({ error: 'Kandungan tidak dijumpai.' }, 404);
    }

    const contentType = c.req.header('content-type') || '';
    const updates = {};

    if (contentType.includes('multipart/form-data')) {
      const form = await c.req.formData();
      if (form.has('title')) updates.title = String(form.get('title') || '').trim();
      if (form.has('description')) updates.description = String(form.get('description') || '').trim();
      if (form.has('category')) updates.category = String(form.get('category') || '').trim() || 'Umum';
      if (form.has('tags')) updates.tags = parseTags(String(form.get('tags') || ''));
      if (form.has('artistOrAuthor')) updates.artistOrAuthor = String(form.get('artistOrAuthor') || '').trim();
      if (form.has('durationSeconds')) updates.durationSeconds = Math.max(0, Math.round(Number(form.get('durationSeconds') || 0)));
      if (form.has('pageCount')) updates.pageCount = Math.max(0, Math.round(Number(form.get('pageCount') || 0)));

      const file = form.get('file');
      if (file && typeof file === 'object' && file.size > 0) {
        const mimeType = resolveMimeType(file);
        if (!ALLOWED_MIME[existing.type].has(mimeType)) {
          return c.json({ error: `Format fail (${mimeType}) tidak disokong untuk jenis ${existing.type}.` }, 400);
        }
        const newKey = buildObjectKey(
          existing.type === 'pdf' ? 'documents' : `${existing.type}s`,
          file.name || existing.file_name
        );
        await storage.put(newKey, await file.arrayBuffer(), mimeType, { uploadedBy: auth.user.id });
        await storage.delete(existing.file_key);
        updates.fileKey = newKey;
        updates.fileName = file.name || existing.file_name;
        updates.mimeType = mimeType;
        updates.fileSize = file.size;
      }

      const cover = form.get('cover');
      if (cover && typeof cover === 'object' && cover.size > 0) {
        const coverMime = resolveMimeType(cover);
        if (!ALLOWED_MIME.image.has(coverMime)) {
          return c.json({ error: 'Gambar kulit mestilah fail imej yang sah.' }, 400);
        }
        const newCoverKey = buildObjectKey('covers', cover.name || 'cover.png');
        await storage.put(newCoverKey, await cover.arrayBuffer(), coverMime, { uploadedBy: auth.user.id });
        if (existing.cover_key) await storage.delete(existing.cover_key);
        updates.coverKey = newCoverKey;
      }
    } else {
      let body;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: 'Format JSON tidak sah.' }, 400);
      }
      if (body.title !== undefined) updates.title = String(body.title).trim();
      if (body.description !== undefined) updates.description = String(body.description).trim();
      if (body.category !== undefined) updates.category = String(body.category).trim() || 'Umum';
      if (body.tags !== undefined) updates.tags = parseTags(body.tags);
      if (body.artistOrAuthor !== undefined) updates.artistOrAuthor = String(body.artistOrAuthor).trim();
      if (body.durationSeconds !== undefined) updates.durationSeconds = Math.max(0, Math.round(Number(body.durationSeconds || 0)));
      if (body.pageCount !== undefined) updates.pageCount = Math.max(0, Math.round(Number(body.pageCount || 0)));
    }

    if (updates.title !== undefined && (!updates.title || updates.title.length > 140)) {
      return c.json({ error: 'Tajuk diperlukan (maksimum 140 aksara).' }, 400);
    }

    await db.updateItem(id, updates);
    const updated = await db.getItemById(id, auth.user.id);
    return c.json({ item: serializeItem(updated) });
  });

  app.delete('/api/admin/items/:id', async (c) => {
    const auth = requireSuperadmin(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const storage = c.get('storage');
    const id = c.req.param('id');

    const deleted = await db.deleteItem(id);
    if (!deleted) {
      return c.json({ error: 'Kandungan tidak dijumpai.' }, 404);
    }
    await storage.delete(deleted.file_key);
    if (deleted.cover_key) {
      await storage.delete(deleted.cover_key);
    }
    return c.json({ ok: true, id: deleted.id });
  });

  app.patch('/api/admin/users/:id/role', async (c) => {
    const auth = requireSuperadmin(c);
    if (auth.error) return auth.error;
    const db = c.get('db');
    const targetId = c.req.param('id');

    if (targetId === auth.user.id) {
      return c.json({ error: 'Anda tidak boleh menukar peranan akaun sendiri.' }, 400);
    }
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Format JSON tidak sah.' }, 400);
    }
    const role = body.role;
    if (!['user', 'superadmin'].includes(role)) {
      return c.json({ error: 'Peranan tidak sah.' }, 400);
    }
    const updated = await db.updateUserRole(targetId, role);
    if (!updated) {
      return c.json({ error: 'Pengguna tidak dijumpai.' }, 404);
    }
    return c.json({ user: serializeUser(updated) });
  });

  app.onError((err, c) => {
    console.error('Unhandled API error:', err);
    return c.json({ error: 'Ralat pelayan dalaman berlaku.' }, 500);
  });

  return app;
}
