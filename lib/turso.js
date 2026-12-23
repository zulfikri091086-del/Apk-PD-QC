/**
 * Adapter Turso (LibSQL / SQLite Edge) — Versi Gratis 5 GB
 */
const { createClient } = require('@libsql/client');
const { DEFAULT_RS, DEFAULT_KASIE, TABLES_COLS } = require('./schema');

const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS imltd (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, sift TEXT, gedung INTEGER DEFAULT 0, mu INTEGER DEFAULT 0, hbsag INTEGER DEFAULT 0, hcv INTEGER DEFAULT 0, hiv INTEGER DEFAULT 0, tpab INTEGER DEFAULT 0, petugas TEXT)`,
  `CREATE TABLE IF NOT EXISTS komponen (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, sift TEXT, komponen TEXT, golda TEXT, rhesus TEXT, jumlah INTEGER DEFAULT 0, petugas TEXT)`,
  `CREATE TABLE IF NOT EXISTS stok (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, sift TEXT, komponen TEXT, golda TEXT, rhesus TEXT, jumlah INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS pasien (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, jam TEXT, sift TEXT, nama TEXT, usia TEXT, satuanUsia TEXT, abo TEXT, rhesus TEXT, rs TEXT, dokter TEXT, alamat TEXT, diagnosa TEXT, nocm TEXT, antiA TEXT, antiB TEXT, antiD TEXT, tsA TEXT, tsB TEXT, noregutd TEXT, komponen TEXT, jumlah INTEGER DEFAULT 0, barcode TEXT, kAbo TEXT, kRhesus TEXT, kAntiA TEXT, kAntiB TEXT, kAntiD TEXT, kTsA TEXT, kTsB TEXT, lot TEXT, mayor TEXT, minor TEXT, autoKontrol TEXT, autoPool TEXT, screeningAntibodi TEXT, hasil TEXT, petugasServis TEXT, kasir TEXT)`,
  `CREATE TABLE IF NOT EXISTS distribusi (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, sift TEXT, rs TEXT, komponen TEXT, golda TEXT, rhesus TEXT, jumlah INTEGER DEFAULT 0, petugas TEXT)`,
  `CREATE TABLE IF NOT EXISTS terima (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, hari TEXT, sift TEXT, rs TEXT, komponen TEXT, golda TEXT, rhesus TEXT, jumlah INTEGER DEFAULT 0, petugas TEXT)`,
  `CREATE TABLE IF NOT EXISTS petugas (id INTEGER PRIMARY KEY AUTOINCREMENT, ruang TEXT NOT NULL, nama TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rs (id INTEGER PRIMARY KEY AUTOINCREMENT, nama TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rs_pasien (id INTEGER PRIMARY KEY AUTOINCREMENT, nama TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kasie (ruang TEXT PRIMARY KEY, nama TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pengguna (username TEXT PRIMARY KEY, nama TEXT NOT NULL, peran TEXT NOT NULL, hash TEXT NOT NULL, salt TEXT NOT NULL, menu TEXT DEFAULT '', aktif INTEGER DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT NOT NULL, salt TEXT NOT NULL, expires_at INTEGER NOT NULL, ip TEXT DEFAULT '', device TEXT DEFAULT '', created_at TEXT DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS login_fails (username TEXT PRIMARY KEY, fails INTEGER DEFAULT 0, until_ms INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, jam TEXT, username TEXT, nama TEXT, form TEXT, aksi TEXT, ruang TEXT, info TEXT, jumlah INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS suhu (id INTEGER PRIMARY KEY AUTOINCREMENT, ruang TEXT, alat TEXT, merk TEXT, bulan TEXT, tahun TEXT, optimum TEXT, data_json TEXT, updated_by TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS intrusion_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT, jam TEXT, username TEXT, ip TEXT, lokasi TEXT, koordinat TEXT, device TEXT, attempt INTEGER DEFAULT 1, status TEXT)`,
  `CREATE TABLE IF NOT EXISTS app_settings (k TEXT PRIMARY KEY, v TEXT DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS qc_makroskopis (id INTEGER PRIMARY KEY AUTOINCREMENT, jenis TEXT, no_urut TEXT, tanggal TEXT, komponen TEXT, no_kantong TEXT, jenis_kantong TEXT, golda TEXT, rhesus TEXT, tgl_buat TEXT, tgl_exp TEXT, penimbangan TEXT, volume_ml TEXT, bj_komponen TEXT, warna_plasma TEXT, bocor_retak TEXT, bekuan_fibrin TEXT, mean_timbang TEXT, keterangan TEXT, ket_tambahan TEXT, hemolisis_mk TEXT, mean_hem TEXT, pemeriksa TEXT, created_by TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS qc_hemolisis (id INTEGER PRIMARY KEY AUTOINCREMENT, jenis TEXT, tanggal TEXT, no_kantong TEXT, komponen TEXT, tgl_buat TEXT, tgl_exp TEXT, hb TEXT, hct TEXT, hb_low TEXT, nilai_hemolisis TEXT, standar TEXT, kesimpulan TEXT, created_by TEXT, updated_at TEXT)`
];

const schemaCache = new Set();
const str = v => (v === undefined || v === null ? '' : String(v).trim());
const rowObj = (r, cols) => { const o = {}; cols.forEach(c => { o[c] = r[c] == null ? '' : r[c]; }); return o; };

function createTursoAdapter(creds) {
  let url = str(creds.url);
  if (!url) throw new Error('DB_NOT_CONFIGURED');
  if (url.startsWith('https://')) url = 'libsql://' + url.slice(8);
  const db = createClient({ url, authToken: str(creds.authToken) || undefined });

  return {
    provider: 'turso',
    urlMasked: url.replace(/(libsql:\/\/[^.]{4})[^@.]*/, '$1***'),

    async ensureSchema(force) {
      if (!force && schemaCache.has(url)) return;
      await db.batch(SCHEMA_SQL, 'write');
      const rsC = await db.execute('SELECT COUNT(*) AS c FROM rs');
      if (Number(rsC.rows[0].c) === 0) {
        await db.batch(DEFAULT_RS.map(n => ({ sql: 'INSERT INTO rs (nama) VALUES (?)', args: [n] })), 'write');
      }
      const rspC = await db.execute('SELECT COUNT(*) AS c FROM rs_pasien');
      if (Number(rspC.rows[0].c) === 0) {
        await db.batch(DEFAULT_RS.map(n => ({ sql: 'INSERT INTO rs_pasien (nama) VALUES (?)', args: [n] })), 'write');
      }
      const kC = await db.execute('SELECT COUNT(*) AS c FROM kasie');
      if (Number(kC.rows[0].c) === 0) {
        await db.batch([
          { sql: 'INSERT INTO kasie (ruang, nama) VALUES (?, ?)', args: ['komponen', DEFAULT_KASIE.komponen] },
          { sql: 'INSERT INTO kasie (ruang, nama) VALUES (?, ?)', args: ['servis', DEFAULT_KASIE.servis] }
        ], 'write');
      }
      try {
        const pInfo = await db.execute('PRAGMA table_info(pasien)');
        const pCols = new Set(pInfo.rows.map(r => r.name));
        if (!pCols.has('jam')) await db.execute("ALTER TABLE pasien ADD COLUMN jam TEXT DEFAULT ''");
        if (!pCols.has('sift')) await db.execute("ALTER TABLE pasien ADD COLUMN sift TEXT DEFAULT ''");
        const kInfo = await db.execute('PRAGMA table_info(komponen)');
        const kCols = new Set(kInfo.rows.map(r => r.name));
        if (!kCols.has('sift')) await db.execute("ALTER TABLE komponen ADD COLUMN sift TEXT DEFAULT ''");
        const qmInfo = await db.execute('PRAGMA table_info(qc_makroskopis)');
        const qmCols = new Set(qmInfo.rows.map(r => r.name));
        for (const col of ['volume_ml', 'bj_komponen', 'warna_plasma', 'bocor_retak', 'bekuan_fibrin']) {
          if (!qmCols.has(col)) await db.execute(`ALTER TABLE qc_makroskopis ADD COLUMN ${col} TEXT DEFAULT ''`);
        }
        const sInfo = await db.execute('PRAGMA table_info(sessions)');
        const sCols = new Set(sInfo.rows.map(r => r.name));
        if (!sCols.has('ip')) await db.execute("ALTER TABLE sessions ADD COLUMN ip TEXT DEFAULT ''");
        if (!sCols.has('device')) await db.execute("ALTER TABLE sessions ADD COLUMN device TEXT DEFAULT ''");
        if (!sCols.has('created_at')) await db.execute("ALTER TABLE sessions ADD COLUMN created_at TEXT DEFAULT ''");
      } catch (e) {}
      schemaCache.add(url);
    },

    async getStatus() {
      await this.ensureSchema(false);
      const res = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      const tables = [];
      for (const r of res.rows) {
        const cnt = await db.execute(`SELECT COUNT(*) AS c FROM "${r.name}"`);
        tables.push({ name: r.name, rows: Number(cnt.rows[0].c) });
      }
      return { connected: true, tables };
    },

    async getStorage() {
      await this.ensureSchema(false);
      const pc = await db.execute('PRAGMA page_count');
      const ps = await db.execute('PRAGMA page_size');
      const pageCount = Number((pc.rows[0] && (pc.rows[0].page_count ?? Object.values(pc.rows[0])[0])) || 0);
      const pageSize = Number((ps.rows[0] && (ps.rows[0].page_size ?? Object.values(ps.rows[0])[0])) || 4096);
      const usedBytes = pageCount * pageSize;
      const quotaBytes = 5 * 1024 * 1024 * 1024; // 5 GB kuota gratis Turso
      const res = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      const tables = [];
      for (const r of res.rows) {
        const cnt = await db.execute(`SELECT COUNT(*) AS c FROM "${r.name}"`);
        tables.push({ name: r.name, rows: Number(cnt.rows[0].c), bytes: null });
      }
      return {
        provider: 'turso',
        unit: 'bytes',
        used: usedBytes,
        quota: quotaBytes,
        free: Math.max(0, quotaBytes - usedBytes),
        note: 'Kuota standar gratis Turso: 5 GB per database.',
        tables
      };
    },

    async readAll(key) {
      const cols = TABLES_COLS[key];
      const res = await db.execute(`SELECT ${cols.join(',')} FROM ${key}`);
      return res.rows.map(r => rowObj(r, cols));
    },

    async insertRows(key, objs) {
      const cols = TABLES_COLS[key].filter(c => c !== 'id');
      const sql = `INSERT INTO ${key} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`;
      const res = await db.batch(objs.map(ob => ({ sql, args: cols.map(c => ob[c] == null ? '' : ob[c]) })), 'write');
      return res.map(r => Number(r.lastInsertRowid || 0));
    },

    async updateById(key, id, patch) {
      const cols = TABLES_COLS[key];
      const ex = await db.execute({ sql: `SELECT ${cols.join(',')} FROM ${key} WHERE id = ?`, args: [Number(id)] });
      if (!ex.rows.length) return false;
      const rec = rowObj(ex.rows[0], cols);
      const upd = cols.filter(c => c !== 'id');
      const args = upd.map(c => (Object.prototype.hasOwnProperty.call(patch, c) ? (patch[c] == null ? '' : patch[c]) : rec[c]));
      args.push(Number(id));
      await db.execute({ sql: `UPDATE ${key} SET ${upd.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, args });
      return true;
    },

    async deleteById(key, id) {
      const res = await db.execute({ sql: `DELETE FROM ${key} WHERE id = ?`, args: [Number(id)] });
      return Number(res.rowsAffected) > 0;
    },

    async getPetugas() {
      const out = { komponen: [], servis: [], kasir: [], qc: [] };
      const res = await db.execute('SELECT ruang, nama FROM petugas ORDER BY id ASC');
      res.rows.forEach(v => { const r = str(v.ruang), n = str(v.nama); if (n && out[r]) out[r].push(n); });
      return out;
    },
    async addPetugas(r, nama) { await db.execute({ sql: 'INSERT INTO petugas (ruang, nama) VALUES (?, ?)', args: [r, nama] }); },
    async deletePetugas(r, nama) { await db.execute({ sql: 'DELETE FROM petugas WHERE ruang = ? AND nama = ?', args: [r, nama] }); },

    async getRS() {
      const res = await db.execute('SELECT nama FROM rs ORDER BY id ASC');
      return res.rows.map(v => str(v.nama)).filter(Boolean);
    },
    async addRS(nama) { await db.execute({ sql: 'INSERT INTO rs (nama) VALUES (?)', args: [nama] }); },
    async deleteRS(nama) { await db.execute({ sql: 'DELETE FROM rs WHERE nama = ?', args: [nama] }); },

    async getRSPasien() {
      const res = await db.execute('SELECT nama FROM rs_pasien ORDER BY id ASC');
      return res.rows.map(v => str(v.nama)).filter(Boolean);
    },
    async addRSPasien(nama) { await db.execute({ sql: 'INSERT INTO rs_pasien (nama) VALUES (?)', args: [nama] }); },
    async deleteRSPasien(nama) { await db.execute({ sql: 'DELETE FROM rs_pasien WHERE nama = ?', args: [nama] }); },

    async getKasie() {
      const out = { komponen: DEFAULT_KASIE.komponen, servis: DEFAULT_KASIE.servis, kabid: DEFAULT_KASIE.kabid, qc: '' };
      const res = await db.execute('SELECT ruang, nama FROM kasie');
      res.rows.forEach(v => { const r = str(v.ruang), n = str(v.nama); if (n && (r === 'komponen' || r === 'servis' || r === 'kabid' || r === 'qc')) out[r] = n; });
      return out;
    },
    async saveKasie(k, sv, kb, qc) {
      const batch = [
        { sql: 'INSERT OR REPLACE INTO kasie (ruang, nama) VALUES (?, ?)', args: ['komponen', k] },
        { sql: 'INSERT OR REPLACE INTO kasie (ruang, nama) VALUES (?, ?)', args: ['servis', sv] }
      ];
      if (kb) batch.push({ sql: 'INSERT OR REPLACE INTO kasie (ruang, nama) VALUES (?, ?)', args: ['kabid', kb] });
      if (qc !== undefined) batch.push({ sql: 'INSERT OR REPLACE INTO kasie (ruang, nama) VALUES (?, ?)', args: ['qc', qc] });
      await db.batch(batch, 'write');
    },

    async readUsers() {
      const res = await db.execute('SELECT username, nama, peran, hash, salt, menu, aktif FROM pengguna');
      return res.rows.map(v => ({
        username: str(v.username).toLowerCase(), nama: str(v.nama),
        peran: str(v.peran).toLowerCase() === 'admin' ? 'admin' : 'user',
        hash: str(v.hash), salt: str(v.salt), menu: str(v.menu), aktif: Number(v.aktif) !== 0
      })).filter(u => u.username);
    },
    async upsertUser(u) {
      await db.execute({
        sql: 'INSERT OR REPLACE INTO pengguna (username, nama, peran, hash, salt, menu, aktif) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [u.username, u.nama, u.peran, u.hash, u.salt, u.menu, u.aktif ? 1 : 0]
      });
    },
    async deleteUser(username) {
      await db.execute({ sql: 'DELETE FROM pengguna WHERE username = ?', args: [username] });
    },

    async createSession(token, username, salt, expiresAt, meta) {
      const m = meta || {};
      await db.execute({
        sql: 'INSERT INTO sessions (token, username, salt, expires_at, ip, device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [token, username, salt, expiresAt, str(m.ip), str(m.device), str(m.createdAt)]
      });
    },
    async getSession(token) {
      const res = await db.execute({ sql: 'SELECT username, salt, expires_at FROM sessions WHERE token = ?', args: [token] });
      return res.rows[0] || null;
    },
    async touchSession(token, expiresAt) {
      await db.execute({ sql: 'UPDATE sessions SET expires_at = ? WHERE token = ?', args: [expiresAt, token] });
    },
    async listSessions(nowSec) {
      await this.ensureSchema(false);
      const res = await db.execute({
        sql: 'SELECT token, username, expires_at, ip, device, created_at FROM sessions WHERE expires_at > ? ORDER BY expires_at DESC',
        args: [nowSec]
      });
      return res.rows.map(r => ({
        token: str(r.token), username: str(r.username), expires_at: Number(r.expires_at),
        ip: str(r.ip), device: str(r.device), created_at: str(r.created_at)
      }));
    },
    async deleteOtherSessions(keepToken) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE token != ?', args: [keepToken] });
    },
    async getSetting(k) {
      await this.ensureSchema(false);
      const res = await db.execute({ sql: 'SELECT v FROM app_settings WHERE k = ?', args: [str(k)] });
      return res.rows[0] ? str(res.rows[0].v) : '';
    },
    async setSetting(k, v) {
      await this.ensureSchema(false);
      await db.execute({ sql: 'INSERT OR REPLACE INTO app_settings (k, v) VALUES (?, ?)', args: [str(k), str(v)] });
    },
    async deleteSession(token) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [token] });
    },

    async getFail(username) {
      const res = await db.execute({ sql: 'SELECT fails, until_ms FROM login_fails WHERE username = ?', args: [username] });
      return res.rows[0] || null;
    },
    async setFail(username, fails, untilMs) {
      await db.execute({ sql: 'INSERT OR REPLACE INTO login_fails (username, fails, until_ms) VALUES (?, ?, ?)', args: [username, fails, untilMs] });
    },
    async clearFail(username) {
      await db.execute({ sql: 'DELETE FROM login_fails WHERE username = ?', args: [username] });
    },
    async addActivity(e) {
      await db.execute({
        sql: 'INSERT INTO activity_log (tanggal, jam, username, nama, form, aksi, ruang, info, jumlah) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        args: [str(e.tanggal), str(e.jam), str(e.username), str(e.nama), str(e.form), str(e.aksi), str(e.ruang), str(e.info), Number(e.jumlah || 0)]
      });
    },
    async getActivities() {
      const res = await db.execute('SELECT id, tanggal, jam, username, nama, form, aksi, ruang, info, jumlah FROM activity_log ORDER BY id DESC LIMIT 2000');
      return res.rows.map(r => ({
        id: Number(r.id),
        tanggal: str(r.tanggal),
        jam: str(r.jam),
        username: str(r.username),
        nama: str(r.nama),
        form: str(r.form),
        aksi: str(r.aksi),
        ruang: str(r.ruang),
        info: str(r.info),
        jumlah: Number(r.jumlah || 0)
      }));
    },
    async getSuhu(ruang, alat, bulan, tahun) {
      const res = await db.execute({
        sql: 'SELECT id, ruang, alat, merk, bulan, tahun, optimum, data_json, updated_by, updated_at FROM suhu WHERE ruang = ? AND alat = ? AND bulan = ? AND tahun = ? LIMIT 1',
        args: [str(ruang), str(alat), str(bulan), str(tahun)]
      });
      if (!res.rows.length) return null;
      const r = res.rows[0];
      let parsed = {};
      try { parsed = JSON.parse(str(r.data_json) || '{}'); } catch (e) {}
      return {
        id: Number(r.id),
        ruang: str(r.ruang),
        alat: str(r.alat),
        merk: str(r.merk),
        bulan: str(r.bulan),
        tahun: str(r.tahun),
        optimum: str(r.optimum),
        data: parsed,
        updated_by: str(r.updated_by),
        updated_at: str(r.updated_at)
      };
    },
    async listSuhu(ruang, bulan, tahun) {
      const res = await db.execute({
        sql: 'SELECT id, ruang, alat, merk, bulan, tahun, optimum, data_json, updated_by, updated_at FROM suhu WHERE ruang = ? AND bulan = ? AND tahun = ? ORDER BY id ASC',
        args: [str(ruang), str(bulan), str(tahun)]
      });
      return res.rows.map(r => {
        let parsed = {};
        try { parsed = JSON.parse(str(r.data_json) || '{}'); } catch (e) {}
        return {
          id: Number(r.id),
          ruang: str(r.ruang),
          alat: str(r.alat),
          merk: str(r.merk),
          bulan: str(r.bulan),
          tahun: str(r.tahun),
          optimum: str(r.optimum),
          data: parsed,
          updated_by: str(r.updated_by),
          updated_at: str(r.updated_at)
        };
      });
    },
    async saveSuhu(p) {
      const cur = await db.execute({
        sql: 'SELECT id FROM suhu WHERE ruang = ? AND alat = ? AND bulan = ? AND tahun = ? LIMIT 1',
        args: [str(p.ruang), str(p.alat), str(p.bulan), str(p.tahun)]
      });
      const jsonStr = JSON.stringify(p.data || {});
      if (cur.rows.length) {
        await db.execute({
          sql: 'UPDATE suhu SET merk = ?, optimum = ?, data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?',
          args: [str(p.merk), str(p.optimum), jsonStr, str(p.updated_by), str(p.updated_at), Number(cur.rows[0].id)]
        });
      } else {
        await db.execute({
          sql: 'INSERT INTO suhu (ruang, alat, merk, bulan, tahun, optimum, data_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: [str(p.ruang), str(p.alat), str(p.merk), str(p.bulan), str(p.tahun), str(p.optimum), jsonStr, str(p.updated_by), str(p.updated_at)]
        });
      }
      return this.getSuhu(p.ruang, p.alat, p.bulan, p.tahun);
    },
    async readAllSuhu() {
      await this.ensureSchema(false);
      const res = await db.execute('SELECT id, ruang, alat, merk, bulan, tahun, optimum, data_json, updated_by, updated_at FROM suhu ORDER BY id ASC');
      return res.rows.map(r => ({
        id: Number(r.id), ruang: str(r.ruang), alat: str(r.alat), merk: str(r.merk),
        bulan: str(r.bulan), tahun: str(r.tahun), optimum: str(r.optimum),
        data_json: str(r.data_json), updated_by: str(r.updated_by), updated_at: str(r.updated_at)
      }));
    },
    async clearTable(key) {
      const allowed = ['imltd', 'komponen', 'stok', 'pasien', 'distribusi', 'terima', 'qc_makroskopis', 'qc_hemolisis', 'suhu', 'activity_log'];
      if (!allowed.includes(key)) throw new Error('Tabel tidak diizinkan untuk dihapus: ' + key);
      await this.ensureSchema(false);
      const cnt = await db.execute(`SELECT COUNT(*) AS c FROM "${key}"`);
      const deleted = Number(cnt.rows[0].c || 0);
      await db.execute(`DELETE FROM "${key}"`);
      return deleted;
    },
    async vacuum() {
      try { await db.execute('VACUUM'); } catch (e) {}
    },
    async logIntrusion(e) {
      await this.ensureSchema(false);
      await db.execute({
        sql: 'INSERT INTO intrusion_logs (tanggal, jam, username, ip, lokasi, koordinat, device, attempt, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        args: [str(e.tanggal), str(e.jam), str(e.username), str(e.ip), str(e.lokasi), str(e.koordinat), str(e.device), Number(e.attempt) || 1, str(e.status)]
      });
    },
    async getIntrusions() {
      await this.ensureSchema(false);
      const res = await db.execute('SELECT id, tanggal, jam, username, ip, lokasi, koordinat, device, attempt, status FROM intrusion_logs ORDER BY id DESC LIMIT 300');
      return res.rows.map(r => ({
        id: Number(r.id), tanggal: str(r.tanggal), jam: str(r.jam), username: str(r.username),
        ip: str(r.ip), lokasi: str(r.lokasi), koordinat: str(r.koordinat),
        device: str(r.device), attempt: Number(r.attempt) || 1, status: str(r.status)
      }));
    },
    async clearIntrusions() {
      await this.ensureSchema(false);
      await db.execute('DELETE FROM intrusion_logs');
    }
  };
}

module.exports = { createTursoAdapter };
