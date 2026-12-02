// Object Storage Adapter:
// - Uses Cloudflare R2 Bucket binding (env.MEDIA_BUCKET) in Workers / Wrangler dev
// - Falls back to local filesystem (.local-r2) or in-memory store for Node.js local dev & tests

export function sanitizeExtension(fileName, fallback = 'bin') {
  const match = /\.([a-zA-Z0-9]{1,10})$/.exec(fileName || '');
  return match ? match[1].toLowerCase() : fallback;
}

export function buildObjectKey(folder, fileName) {
  const ext = sanitizeExtension(fileName);
  const id = crypto.randomUUID();
  const safeDate = new Date().toISOString().slice(0, 10);
  return `${folder}/${safeDate}/${id}.${ext}`;
}

export class R2StorageAdapter {
  constructor(bucket) {
    this.bucket = bucket;
  }

  async put(key, body, contentType, metadata = {}) {
    await this.bucket.put(key, body, {
      httpMetadata: { contentType },
      customMetadata: metadata
    });
    return { key };
  }

  async get(key, rangeHeader = null) {
    if (rangeHeader) {
      const parsed = parseRangeHeader(rangeHeader);
      if (parsed) {
        const obj = await this.bucket.get(key, {
          range: parsed.length !== undefined
            ? { offset: parsed.offset, length: parsed.length }
            : { offset: parsed.offset }
        });
        if (!obj) return null;
        return {
          body: obj.body,
          size: obj.size,
          contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
          etag: obj.httpEtag,
          range: obj.range
        };
      }
    }
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    return {
      body: obj.body,
      size: obj.size,
      contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
      etag: obj.httpEtag,
      range: null
    };
  }

  async delete(key) {
    if (!key) return;
    await this.bucket.delete(key);
  }
}

export class MemoryStorageAdapter {
  constructor() {
    this.store = new Map();
  }

  async put(key, body, contentType) {
    const buffer = body instanceof ArrayBuffer
      ? new Uint8Array(body)
      : body instanceof Uint8Array
        ? body
        : new Uint8Array(await new Response(body).arrayBuffer());
    this.store.set(key, {
      data: buffer,
      contentType: contentType || 'application/octet-stream',
      size: buffer.byteLength
    });
    return { key };
  }

  async get(key, rangeHeader = null) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (rangeHeader) {
      const parsed = parseRangeHeader(rangeHeader, entry.size);
      if (parsed) {
        const start = parsed.offset;
        const end = parsed.length !== undefined ? Math.min(entry.size, start + parsed.length) : entry.size;
        const slice = entry.data.slice(start, end);
        return {
          body: slice,
          size: entry.size,
          contentType: entry.contentType,
          etag: `"mem-${key}"`,
          range: { offset: start, length: slice.byteLength }
        };
      }
    }
    return {
      body: entry.data,
      size: entry.size,
      contentType: entry.contentType,
      etag: `"mem-${key}"`,
      range: null
    };
  }

  async delete(key) {
    if (!key) return;
    this.store.delete(key);
  }
}

export function parseRangeHeader(rangeHeader, totalSize = null) {
  const match = /^bytes=(\d+)-(\d*)$/i.exec((rangeHeader || '').trim());
  if (!match) return null;
  const start = Number(match[1]);
  const endStr = match[2];
  if (!Number.isFinite(start) || start < 0) return null;
  if (endStr === '') {
    if (totalSize !== null) {
      return { offset: start, length: Math.max(0, totalSize - start) };
    }
    return { offset: start };
  }
  const end = Number(endStr);
  if (!Number.isFinite(end) || end < start) return null;
  return { offset: start, length: end - start + 1 };
}
