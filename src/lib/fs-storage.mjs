import fs from 'node:fs/promises';
import path from 'node:path';
import { parseRangeHeader } from './storage.js';

export class FileSystemStorageAdapter {
  constructor(rootDir) {
    this.rootDir = rootDir;
  }

  _resolvePaths(key) {
    const safeKey = key.replace(/^\/+/, '').replace(/\.\./g, '_');
    const filePath = path.join(this.rootDir, safeKey);
    const metaPath = `${filePath}.meta.json`;
    return { filePath, metaPath };
  }

  async put(key, body, contentType, metadata = {}) {
    const { filePath, metaPath } = this._resolvePaths(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const buffer = body instanceof ArrayBuffer
      ? Buffer.from(body)
      : body instanceof Uint8Array
        ? Buffer.from(body)
        : Buffer.from(await new Response(body).arrayBuffer());
    await fs.writeFile(filePath, buffer);
    await fs.writeFile(
      metaPath,
      JSON.stringify({ contentType: contentType || 'application/octet-stream', size: buffer.length, metadata })
    );
    return { key };
  }

  async get(key, rangeHeader = null) {
    const { filePath, metaPath } = this._resolvePaths(key);
    try {
      const data = await fs.readFile(filePath);
      let meta = { contentType: 'application/octet-stream', size: data.length };
      try {
        meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
      } catch {}

      if (rangeHeader) {
        const parsed = parseRangeHeader(rangeHeader, data.length);
        if (parsed) {
          const start = parsed.offset;
          const end = parsed.length !== undefined ? Math.min(data.length, start + parsed.length) : data.length;
          const slice = data.subarray(start, end);
          return {
            body: slice,
            size: data.length,
            contentType: meta.contentType,
            etag: `"fs-${data.length}"`,
            range: { offset: start, length: slice.length }
          };
        }
      }

      return {
        body: data,
        size: data.length,
        contentType: meta.contentType,
        etag: `"fs-${data.length}"`,
        range: null
      };
    } catch {
      return null;
    }
  }

  async delete(key) {
    if (!key) return;
    const { filePath, metaPath } = this._resolvePaths(key);
    await fs.rm(filePath, { force: true });
    await fs.rm(metaPath, { force: true });
  }
}
