# Laporan Pelayanan Darah & QC Produk Darah (Vercel + Turso + GitHub)

Aplikasi Unit Transfusi Darah (UTD) terpadu (Pelayanan Darah + Quality Control Produk Darah) dengan sistem keamanan tingkat tinggi (RBAC per menu, TOTP 2FA, Passkey WebAuthn, deteksi pembobolan, dan manajemen sesi) yang siap di-deploy ke **Vercel** menggunakan database **Turso (LibSQL)** dan repository **GitHub**.

## Struktur Project
- `public/index.html` — Antarmuka aplikasi web lengkap (IMLTD, Komponen, Stok, Pasien Servis, Distribusi, **QC Produk Darah**, dan Pengaturan Keamanan/Pengguna).
- `api/rpc.js` — Backend Serverless Vercel dengan autentikasi sesi, kontrol akses per menu, dan auto-create tabel.
- `lib/turso.js` & `lib/schema.js` — Adapter Turso LibSQL & definisi seluruh tabel (termasuk `qc_makroskopis` & `qc_hemolisis`).
- `package.json` & `vercel.json` — Konfigurasi dependensi (`@libsql/client`) dan security headers.

## Cara Deploy (GitHub + Vercel + Turso)

### 1. Siapkan Database Turso
1. Masuk ke [turso.tech](https://turso.tech) dan buat database baru.
2. Salin **Database URL** (`libsql://...`) dan buat **Auth Token**.

### 2. Upload ke GitHub & Deploy ke Vercel
1. Buat repository baru di GitHub dan push seluruh isi folder `APK-PD-QC-Turso`.
2. Di [vercel.com](https://vercel.com), pilih **Add New -> Project** dan import repository GitHub tersebut.
3. Tambahkan **Environment Variables** di Vercel:
   - `DB_PROVIDER` = `turso`
   - `TURSO_DATABASE_URL` = `libsql://...`
   - `TURSO_AUTH_TOKEN` = `...`
4. Klik **Deploy**. Seluruh tabel (termasuk `qc_makroskopis` & `qc_hemolisis`) otomatis dibuat saat pertama kali digunakan.
