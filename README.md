# Pustaka Digital — Online Library

Aplikasi **Online Library** berasaskan Node.js + Cloudflare Workers dengan pangkalan data **Neon PostgreSQL** dan storan objek **Cloudflare R2**.

## Ciri-Ciri Utama
- **Galeri Gambar**: Paparan grid gambar, carian, penapis kategori, serta paparan Lightbox resolusi penuh.
- **Soundtrack Lagu + Create Soundtrack Studio**: Pemain audio berterusan (play, pause, seek, volume, next/prev dengan sokongan HTTP `Range 206`), serta **Soundtrack Studio** terbina dalam (penjujukan 16-langkah Web Audio) untuk menggubah dan menjana fail `.wav` terus ke Cloudflare R2.
- **Buku & Dokumen PDF**: Pembaca PDF terbina dalam pelayar (`iframe`) dan muat turun terus dari R2.
- **Akaun Pengguna & Profil**: Pendaftaran pengguna baharu, log masuk selamat (PBKDF2-SHA256 + cookie sesi HMAC bertandatangan), kemaskini profil (nama, bio, avatar ke R2), serta paparan profil awam dan aktiviti suka/komen.
- **Suka & Komen**: Kedua-dua pengguna biasa dan Superadmin boleh menyukai (*like*) dan meninggalkan komen (*comment*) pada semua kandungan.
- **Panel Superadmin**: Muat naik gambar/audio/PDF, cipta soundtrack, edit metadata atau ganti fail, padam kandungan (membersihkan rekod Neon & objek R2), moderasi komen, dan pengurusan peranan pengguna.

## Keperluan & Tech Stack
- **Backend / Runtime**: Node.js ESM + [Hono](https://hono.dev/) + Cloudflare Workers (`nodejs_compat`)
- **Database**: [Neon PostgreSQL](https://neon.tech/) (`@neondatabase/serverless`)
- **Object Storage**: [Cloudflare R2](https://developers.cloudflare.com/r2/) (`MEDIA_BUCKET` binding)
- **CI/CD**: GitHub Actions + Wrangler CLI

---

## Panduan Pemasangan & Deployment

### 1. Pemasangan Tempatan (Local)
```bash
npm install
cp .env.example .env
```
Jalankan ujian automatik:
```bash
npm test
```
Jalankan pelayan Node.js tempatan (jika `DATABASE_URL` tiada, ia menggunakan pangkalan data demo dalam memori & `.local-r2/`):
```bash
npm run dev:node
```
Akaun demo tempatan (tanpa `DATABASE_URL`):
- Superadmin: `superadmin` / `SuperAdmin123!`
- Pengguna biasa: `pembaca` / `UserDemo123!`

### 2. Sediakan Neon PostgreSQL
1. Cipta projek di [Neon Console](https://console.neon.tech/) dan salin `DATABASE_URL`.
2. Masukkan `DATABASE_URL`, `AUTH_SECRET`, dan maklumat Superadmin ke dalam `.env` dan `.dev.vars`.
3. Jalankan migrasi dan cipta akaun Superadmin:
```bash
npm run db:migrate
npm run db:seed
```

### 3. Sediakan Cloudflare R2 & Deploy ke Cloudflare Workers
1. Log masuk Wrangler:
```bash
npx wrangler login
```
2. Cipta bucket R2 (nama mestilah sepadan dengan `wrangler.jsonc`):
```bash
npx wrangler r2 bucket create pustaka-media-r2
```
3. Tetapkan rahsia (secrets) Worker:
```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put AUTH_SECRET
```
4. Deploy ke Cloudflare:
```bash
npm run deploy
```

### 4. Push ke GitHub & Auto-Deploy
1. Cipta repositori baharu di GitHub.
2. Sambungkan remote dan push:
```bash
git remote add origin https://github.com/USERNAME/REPO.git
git push -u origin main
```
3. Untuk auto-deploy melalui GitHub Actions (`.github/workflows/deploy.yml`), tambah **Repository Secrets** di GitHub:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
