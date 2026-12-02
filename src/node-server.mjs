import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.js';
import { createNeonDatabase } from './lib/db.js';
import { createMemoryDatabase } from './lib/memory-db.js';
import { FileSystemStorageAdapter } from './lib/fs-storage.mjs';
import { hashPassword } from './lib/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function bootstrap() {
  const databaseUrl = process.env.DATABASE_URL;
  const authSecret = process.env.AUTH_SECRET || 'local-dev-secret-key-change-me';
  const storage = new FileSystemStorageAdapter(path.join(rootDir, '.local-r2'));

  let db;
  if (databaseUrl) {
    db = createNeonDatabase(databaseUrl);
    console.log('[DB] Connected to Neon PostgreSQL');
  } else {
    db = createMemoryDatabase();
    console.log('[DB] DATABASE_URL not set — running with local in-memory database (seeded demo accounts)');
    const superPw = await hashPassword(process.env.SUPERADMIN_PASSWORD || 'SuperAdmin123!');
    const superUser = await db.createUser({
      username: process.env.SUPERADMIN_USERNAME || 'superadmin',
      email: process.env.SUPERADMIN_EMAIL || 'admin@pustaka.local',
      passwordHash: superPw,
      displayName: 'Super Admin Pustaka',
      role: 'superadmin'
    });
    const userPw = await hashPassword('UserDemo123!');
    await db.createUser({
      username: 'pembaca',
      email: 'pembaca@pustaka.local',
      passwordHash: userPw,
      displayName: 'Pembaca Setia',
      role: 'user'
    });

    // Seed sample PNG image, synthesized WAV soundtrack, and valid minimal PDF for instant preview
    const samplePng = createDemoPng(320, 200);
    await storage.put('images/sample-senja.png', samplePng, 'image/png');
    await db.createItem({
      type: 'image',
      title: 'Senja di Nusantara',
      description: 'Ilustrasi lanskap senja keemasan untuk pembuka galeri Pustaka Digital.',
      category: 'Seni & Ilustrasi',
      tags: ['senja', 'lanskap', 'ilustrasi'],
      fileKey: 'images/sample-senja.png',
      fileName: 'sample-senja.png',
      mimeType: 'image/png',
      fileSize: samplePng.byteLength,
      artistOrAuthor: 'Studio Pustaka',
      createdBy: superUser.id
    });

    const sampleWav = createDemoWav(3);
    await storage.put('soundtracks/demo-ambience.wav', sampleWav, 'audio/wav');
    await db.createItem({
      type: 'soundtrack',
      title: 'Gema Malam (Ambient Demo)',
      description: 'Runut bunyi ambient lembut yang dijana terus daripada Synthesizer Pustaka.',
      category: 'Ambient',
      tags: ['ambient', 'lofi', 'synth'],
      fileKey: 'soundtracks/demo-ambience.wav',
      fileName: 'demo-ambience.wav',
      mimeType: 'audio/wav',
      fileSize: sampleWav.byteLength,
      artistOrAuthor: 'Super Admin Pustaka',
      durationSeconds: 3,
      createdBy: superUser.id
    });

    const samplePdf = createMinimalPdf('Panduan Pustaka Digital', 'Selamat datang ke Pustaka Digital. Dokumen PDF ini dihoskan di Object Storage.');
    await storage.put('documents/panduan-pustaka.pdf', samplePdf, 'application/pdf');
    await db.createItem({
      type: 'pdf',
      title: 'Panduan Rasmi Pustaka Digital',
      description: 'Buku panduan ringkas mengenai cara menggunakan galeri, pemain audio, dan bacaan PDF.',
      category: 'Buku Panduan',
      tags: ['panduan', 'dokumentasi'],
      fileKey: 'documents/panduan-pustaka.pdf',
      fileName: 'panduan-pustaka.pdf',
      mimeType: 'application/pdf',
      fileSize: samplePdf.byteLength,
      artistOrAuthor: 'Sidang Editor Pustaka',
      pageCount: 1,
      createdBy: superUser.id
    });
  }

  const app = createApp(async () => ({
    db,
    storage,
    authSecret,
    appName: process.env.APP_NAME || 'Pustaka Digital'
  }));

  app.use('/*', serveStatic({ root: './public' }));

  const port = Number(process.env.PORT || 8787);
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`Pustaka Digital running at http://localhost:${info.port}`);
  });
}

function createDemoWav(seconds = 3) {
  const sampleRate = 22050;
  const numSamples = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  const notes = [261.63, 329.63, 392.0, 523.25];
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const freq = notes[Math.floor((t * 2) % notes.length)];
    const env = Math.sin(Math.PI * ((t * 2) % 1));
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.25 * env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }
  return new Uint8Array(buffer);
}

function createMinimalPdf(title, bodyText) {
  const safe = (s) => s.replace(/[()\\]/g, '');
  const stream = `BT /F1 20 Tf 60 720 Td (${safe(title)}) Tj 0 -36 Td /F1 12 Tf (${safe(bodyText)}) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(pdf.length);
    pdf += obj + '\n';
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

function createDemoPng(width, height) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 4;
      const t = y / height;
      const s = x / width;
      raw[p] = Math.round(28 + 205 * t * (1 - s * 0.3));
      raw[p + 1] = Math.round(45 + 115 * (1 - Math.abs(t - 0.55)));
      raw[p + 2] = Math.round(90 + 110 * (1 - t));
      raw[p + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
