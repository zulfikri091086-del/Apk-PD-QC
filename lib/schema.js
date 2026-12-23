/**
 * Skema tabel & konstanta bersama untuk semua adapter database
 * (Turso, PostgreSQL / Neon / Supabase, Google Sheets).
 */
const DEFAULT_RS = [
  'ITD ZA', 'MEURAXA', 'RSIA', 'RS Teuku Umar Calang',
  'UDD Kota Langsa', 'UDD Kab. Pidie', 'UDD Kab. Aceh Utara'
];
const DEFAULT_KASIE = {
  komponen: 'Evanulia, A.Md.AK',
  servis: 'Nurmala Sari, A.Md.AK',
  kabid: 'Zulfikri, A.Md.AK., SKM'
};

const TABLES_COLS = {
  imltd: ['id', 'tanggal', 'hari', 'sift', 'gedung', 'mu', 'hbsag', 'hcv', 'hiv', 'tpab', 'petugas'],
  komponen: ['id', 'tanggal', 'hari', 'sift', 'komponen', 'golda', 'rhesus', 'jumlah', 'petugas'],
  stok: ['id', 'tanggal', 'hari', 'sift', 'komponen', 'golda', 'rhesus', 'jumlah'],
  pasien: [
    'id', 'tanggal', 'hari', 'jam', 'sift', 'nama', 'usia', 'satuanUsia', 'abo', 'rhesus', 'rs', 'dokter',
    'alamat', 'diagnosa', 'nocm', 'antiA', 'antiB', 'antiD', 'tsA', 'tsB', 'noregutd',
    'komponen', 'jumlah', 'barcode', 'kAbo', 'kRhesus', 'kAntiA', 'kAntiB', 'kAntiD',
    'kTsA', 'kTsB', 'lot', 'mayor', 'minor', 'autoKontrol', 'autoPool',
    'screeningAntibodi', 'hasil', 'petugasServis', 'kasir'
  ],
  distribusi: ['id', 'tanggal', 'hari', 'sift', 'rs', 'komponen', 'golda', 'rhesus', 'jumlah', 'petugas'],
  terima: ['id', 'tanggal', 'hari', 'sift', 'rs', 'komponen', 'golda', 'rhesus', 'jumlah', 'petugas'],
  qc_makroskopis: [
    'id', 'jenis', 'no_urut', 'tanggal', 'komponen', 'no_kantong', 'jenis_kantong',
    'golda', 'rhesus', 'tgl_buat', 'tgl_exp', 'penimbangan', 'volume_ml', 'bj_komponen',
    'warna_plasma', 'bocor_retak', 'bekuan_fibrin', 'mean_timbang',
    'keterangan', 'ket_tambahan', 'hemolisis_mk', 'mean_hem', 'pemeriksa', 'created_by', 'updated_at'
  ],
  qc_hemolisis: [
    'id', 'jenis', 'tanggal', 'no_kantong', 'komponen', 'tgl_buat', 'tgl_exp',
    'hb', 'hct', 'hb_low', 'nilai_hemolisis', 'standar', 'kesimpulan', 'created_by', 'updated_at'
  ]
};

const ALL_TABLES = [
  'imltd', 'komponen', 'stok', 'pasien', 'distribusi', 'terima',
  'qc_makroskopis', 'qc_hemolisis',
  'petugas', 'rs', 'rs_pasien', 'kasie', 'pengguna', 'sessions', 'login_fails', 'intrusion_logs', 'app_settings'
];

const GSHEET_SPEC = {
  imltd: { name: 'IMLTD', headers: ['Id', 'Hari', 'Tanggal', 'Sift', 'Gedung', 'MU', 'HBsAg', 'HCV', 'HIV', 'Tp/Ab', 'Petugas'], keys: ['id', 'hari', 'tanggal', 'sift', 'gedung', 'mu', 'hbsag', 'hcv', 'hiv', 'tpab', 'petugas'], doubleHead: true },
  komponen: { name: 'Pengolahan Komponen', headers: ['Id', 'Tanggal', 'Hari', 'Sift', 'Komponen', 'Golongan Darah', 'Rhesus', 'Jumlah', 'Petugas'], keys: TABLES_COLS.komponen },
  stok: { name: 'Stok Darah', headers: ['Id', 'Tanggal', 'Hari', 'Sift', 'Komponen', 'Golongan Darah', 'Rhesus', 'Jumlah'], keys: TABLES_COLS.stok },
  pasien: {
    name: 'Pasien Servis',
    headers: ['Id', 'Tanggal', 'Hari', 'Nama Pasien', 'Usia', 'Satuan Usia', 'ABO Pasien', 'Rhesus Pasien', 'Rumah Sakit / Klinik', 'Dokter Yang Meminta', 'Alamat', 'Diagnosa', 'No. CM / RS', 'Anti-A Pasien', 'Anti-B Pasien', 'Anti-D Pasien', 'Test Sel A Pasien', 'Test Sel B Pasien', 'No. Registrasi UTD', 'Komponen', 'Jumlah', 'No. Barcode / Selang', 'ABO Kantong', 'Rhesus Kantong', 'Anti-A Kantong', 'Anti-B Kantong', 'Anti-D Kantong', 'Test Sel A Kantong', 'Test Sel B Kantong', 'Nomor Lot (ID Card)', 'Mayor', 'Minor', 'Auto Kontrol', 'Auto Pool', 'Screening Antibodi', 'Hasil', 'Pasien Servis', 'Kasir'],
    keys: TABLES_COLS.pasien
  },
  distribusi: { name: 'Distribusi', headers: ['Id', 'Tanggal', 'Hari', 'Sift', 'Rumah Sakit / UTD/UDD', 'Komponen', 'Golongan Darah', 'Rhesus', 'Jumlah', 'Petugas'], keys: TABLES_COLS.distribusi },
  terima: { name: 'Terima UTD UDD', headers: ['Id', 'Tanggal', 'Hari', 'Sift', 'Asal UTD / UDD', 'Komponen', 'Golongan Darah', 'Rhesus', 'Jumlah', 'Petugas Penerima'], keys: TABLES_COLS.terima },
  qc_makroskopis: {
    name: 'QC Makroskopis',
    headers: ['Id', 'Jenis', 'No Urut', 'Tanggal', 'Komponen', 'No Kantong', 'Jenis Kantong', 'Golongan Darah', 'Rhesus', 'Tgl Penyadapan', 'Tgl Kedaluwarsa', 'Berat (Gram)', 'Volume (mL)', 'BJ Komponen', 'Warna Plasma', 'Bocor / Retak', 'Bekuan / Fibrin', 'Mean Timbang (g)', 'Keterangan', 'Ket Tambahan', 'Hemolisis MK', 'Mean Hemolisis', 'Pemeriksa', 'Dibuat Oleh', 'Diperbarui'],
    keys: TABLES_COLS.qc_makroskopis
  },
  qc_hemolisis: {
    name: 'QC Hemolisis',
    headers: ['Id', 'Jenis', 'Tanggal', 'No Kantong', 'Komponen', 'Tgl Penyadapan', 'Tgl Kedaluwarsa', 'Nilai Hb (g/dL)', 'Hct (%)', 'Hb Low (g/dL)', 'Nilai Hemolisis (%)', 'Standar (%)', 'Kesimpulan', 'Dibuat Oleh', 'Diperbarui'],
    keys: TABLES_COLS.qc_hemolisis
  },
  petugas: { name: 'Petugas', headers: ['Id', 'Ruang', 'Nama'], keys: ['id', 'ruang', 'nama'] },
  rs: { name: 'RS', headers: ['Id', 'Nama'], keys: ['id', 'nama'] },
  rs_pasien: { name: 'RS Non Droping', headers: ['Id', 'Nama'], keys: ['id', 'nama'] },
  kasie: { name: 'Kasie', headers: ['Ruang', 'Nama'], keys: ['ruang', 'nama'] },
  pengguna: { name: 'Pengguna', headers: ['Username', 'Nama', 'Peran', 'Sandi (hash)', 'Salt', 'Menu', 'Aktif'], keys: ['username', 'nama', 'peran', 'hash', 'salt', 'menu', 'aktif'] },
  sessions: { name: 'Sessions', headers: ['Token', 'Username', 'Salt', 'Expires At', 'IP', 'Device', 'Created At'], keys: ['token', 'username', 'salt', 'expires_at', 'ip', 'device', 'created_at'] },
  login_fails: { name: 'Login Fails', headers: ['Username', 'Fails', 'Until Ms'], keys: ['username', 'fails', 'until_ms'] },
  intrusion_logs: { name: 'Log Pembobolan', headers: ['Id', 'Tanggal', 'Jam', 'Username', 'IP', 'Lokasi', 'Koordinat', 'Perangkat', 'Percobaan Ke', 'Status'], keys: ['id', 'tanggal', 'jam', 'username', 'ip', 'lokasi', 'koordinat', 'device', 'attempt', 'status'] },
  app_settings: { name: 'Pengaturan Sistem', headers: ['Key', 'Value'], keys: ['k', 'v'] }
};

module.exports = { DEFAULT_RS, DEFAULT_KASIE, TABLES_COLS, ALL_TABLES, GSHEET_SPEC };
