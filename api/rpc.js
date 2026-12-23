/**
 * Backend Serverless Vercel Multi-Database (Gratis) + Keamanan Ketat:
 * 1. Turso (LibSQL)
 * 2. PostgreSQL (Neon / Supabase / Aiven)
 * 3. Google Sheets (API v4 via Spreadsheet ID)
 */
const crypto = require('crypto');
const { TABLES_COLS } = require('../lib/schema');
const { createTursoAdapter } = require('../lib/turso');

const TZ = 'Asia/Jakarta';
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const SIFT_ORDER = { Pagi: 1, Siang: 2, Malam: 3 };
const PARAM_KEY = { HBsAg: 'hbsag', HCV: 'hcv', HIV: 'hiv', 'Tp/Ab': 'tpab' };

const SESSION_SEC = 21600;
const MAX_FAIL = 3;
const DENY = 'Anda tidak memiliki akses ke fitur ini.';
const MENU_IDS = [
  'dashboard', 'imltd', 'komponen', 'stok', 'suhu:komponen', 'data:komponen',
  'pasien', 'cari', 'distribusi', 'terima', 'suhu:servis', 'rekap_ps_dist', 'data:servis',
  'qc:mk_pertama', 'qc:mk_akhir', 'qc:qc_pertama', 'qc:qc_akhir', 'suhu:qc', 'qc:data', 'qc:laporan', 'qc:pengaturan',
  'qc:dashboard', 'qc:makroskopis', 'qc:hemolisis',
  'petugas', 'rs', 'rs_pasien', 'kasie', 'rekap', 'kinerja', 'pengguna', 'storage', 'dbsetting', 'backup', 'pembobolan'
];
const QC_MENUS = ['qc:mk_pertama', 'qc:mk_akhir', 'qc:qc_pertama', 'qc:qc_akhir', 'suhu:qc', 'qc:data', 'qc:laporan', 'qc:pengaturan', 'qc:dashboard', 'qc:makroskopis', 'qc:hemolisis'];
const ROOM_OF = { imltd: 'komponen', komponen: 'komponen', stok: 'komponen', pasien: 'servis', distribusi: 'servis', terima: 'servis' };

const n_ = v => { const x = Number(v); return isNaN(x) ? 0 : x; };
const str_ = v => (v === undefined || v === null ? '' : String(v).trim());
function hariOf_(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return HARI[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
}
function todayISO_() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function cmpAsc_(a, b) { return String(a.tanggal || '').localeCompare(String(b.tanggal || '')) || (Number(a.id) - Number(b.id)); }
function inRange_(r, from, to) {
  if (!from && !to) return true;
  const t = r.tanggal;
  if (!t) return false;
  return (!from || t >= from) && (!to || t <= to);
}
function countRx_(rx) {
  const c = { hbsag: 0, hcv: 0, hiv: 0, tpab: 0 };
  (rx || []).forEach(x => { const k = PARAM_KEY[x.param]; if (k) c[k]++; });
  return c;
}

/* ===================== Pemilihan Adapter & Keamanan ===================== */
function parseHeaderCfg_(req) {
  const rawH = req.headers['x-db-config'];
  if (rawH) {
    try { return JSON.parse(Buffer.from(String(rawH), 'base64').toString('utf8')); } catch (e) {}
  }
  return null;
}

function getEnvCfg_() {
  const tursoUrl = str_(process.env.TURSO_DATABASE_URL);
  const tursoToken = str_(process.env.TURSO_AUTH_TOKEN);
  if (tursoUrl) {
    return {
      provider: 'turso',
      url: tursoUrl,
      authToken: tursoToken,
      fromEnv: true
    };
  }
  return null;
}

function buildAdapter_(cfg) {
  if (!cfg || !cfg.provider) throw new Error('DB_NOT_CONFIGURED');
  if (cfg.provider === 'turso') return createTursoAdapter(cfg);
  throw new Error('Versi ini hanya mendukung database Turso (LibSQL).');
}

/**
 * Keamanan: Jika server sudah memiliki Environment Variables (hasEnv),
 * request biasa TIDAK BOLEH meng-override koneksi lewat header client.
 * Override hanya diizinkan sebelum server dikonfigurasi atau oleh Admin terotentikasi.
 */
function resolveAdapter_(req, allowOverride) {
  const envCfg = getEnvCfg_();
  const hCfg = parseHeaderCfg_(req);
  const useOverride = Boolean(hCfg && hCfg.provider && (!envCfg || allowOverride));
  const cfg = useOverride ? Object.assign({}, hCfg, { fromEnv: false }) : envCfg;
  if (!cfg) throw new Error('DB_NOT_CONFIGURED');
  return { adapter: buildAdapter_(cfg), fromEnv: Boolean(cfg.fromEnv), hasEnv: Boolean(envCfg) };
}

async function dbStatus_(req, allowOverride) {
  const envCfg = getEnvCfg_();
  try {
    const { adapter, fromEnv, hasEnv } = resolveAdapter_(req, allowOverride);
    const st = await adapter.getStatus();
    return {
      configured: true,
      provider: adapter.provider,
      fromEnv,
      hasEnv,
      connected: st.connected,
      urlMasked: adapter.urlMasked,
      tables: st.tables
    };
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return {
      configured: msg !== 'DB_NOT_CONFIGURED',
      hasEnv: Boolean(envCfg),
      connected: false,
      tables: [],
      error: msg === 'DB_NOT_CONFIGURED' ? '' : msg
    };
  }
}

async function setupDb_(req, allowOverride) {
  const { adapter } = resolveAdapter_(req, allowOverride);
  await adapter.ensureSchema(true);
  const st = await adapter.getStatus();
  return { ok: true, provider: adapter.provider, urlMasked: adapter.urlMasked, tables: st.tables };
}

/** Simpan konfigurasi DB secara permanen & terenkripsi ke Vercel Environment Variables
 *  agar seluruh perangkat otomatis terhubung tanpa perlu setting ulang. */
async function saveVercelEnv_(payload) {
  payload = payload || {};
  const vercelToken = str_(payload.vercelToken);
  const projectId = str_(payload.projectId);
  const teamId = str_(payload.teamId);
  const dbCfg = payload.dbCfg;
  if (!vercelToken || !projectId) throw new Error('Vercel API Token dan Project ID / Nama Project wajib diisi.');

  // 1. Uji koneksi & generate tabel/sheet terlebih dahulu
  const adapter = buildAdapter_(dbCfg);
  await adapter.ensureSchema(true);

  // 2. Siapkan Environment Variables terenkripsi
  const envs = [{ key: 'DB_PROVIDER', value: dbCfg.provider }];
  if (dbCfg.provider === 'turso') {
    envs.push({ key: 'TURSO_DATABASE_URL', value: str_(dbCfg.url) });
    envs.push({ key: 'TURSO_AUTH_TOKEN', value: str_(dbCfg.authToken) });
  } else if (dbCfg.provider === 'postgres') {
    envs.push({ key: 'DATABASE_URL', value: str_(dbCfg.url) });
  } else if (dbCfg.provider === 'gsheets') {
    envs.push({ key: 'GSHEET_ID', value: str_(dbCfg.sheetId) });
    envs.push({ key: 'GSHEET_CLIENT_EMAIL', value: str_(dbCfg.clientEmail) });
    envs.push({ key: 'GSHEET_PRIVATE_KEY', value: str_(dbCfg.privateKey) });
  }

  const tq = teamId ? `&teamId=${encodeURIComponent(teamId)}` : '';
  const body = envs.map(e => ({
    key: e.key,
    value: e.value,
    type: 'encrypted',
    target: ['production', 'preview', 'development']
  }));

  const envRes = await fetch(`https://api.vercel.com/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true${tq}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${vercelToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const envJson = await envRes.json();
  if (!envRes.ok) throw new Error((envJson.error && envJson.error.message) || 'Gagal menyimpan Environment Variables ke Vercel');

  // 3. Trigger redeploy otomatis agar Env Var langsung aktif untuk semua perangkat
  let redeployed = false;
  try {
    const depListRes = await fetch(`https://api.vercel.com/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=1${tq}`, {
      headers: { Authorization: `Bearer ${vercelToken}` }
    });
    const depList = await depListRes.json();
    const lastDep = depList.deployments && depList.deployments[0];
    if (lastDep && lastDep.uid) {
      const rdRes = await fetch(`https://api.vercel.com/v13/deployments?forceNew=1${tq}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${vercelToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: lastDep.name || projectId, deploymentId: lastDep.uid, target: 'production' })
      });
      redeployed = rdRes.ok;
    }
  } catch (e) { /* redeploy opsional */ }

  return { ok: true, redeployed, provider: adapter.provider };
}

/* ===================== Operasi Data ===================== */
async function saveLines_(db, key, d, lines) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  if (!lines || !lines.length) throw new Error('Minimal satu baris');
  d = d || {};
  if (key === 'pasien') {
    const inBarcodes = new Set();
    for (const ln of lines) {
      const bc = str_(ln.barcode).toLowerCase();
      if (!bc) continue;
      if (inBarcodes.has(bc)) throw new Error('Data no selang / barcode sudah ada: ' + str_(ln.barcode));
      inBarcodes.add(bc);
    }
    if (inBarcodes.size > 0) {
      const existing = await db.readAll('pasien');
      for (const r of existing) {
        const bc = str_(r.barcode).toLowerCase();
        if (bc && inBarcodes.has(bc)) {
          throw new Error('Data no selang / barcode sudah ada (' + str_(r.barcode) + ' - ' + str_(r.nama) + ')');
        }
      }
    }
  }
  const hari = hariOf_(d.tanggal);
  const ids = await db.insertRows(key, lines.map(ln => Object.assign({}, d, ln, { hari })));
  return { count: lines.length, firstId: ids[0] || 0 };
}

async function saveEntry_(db, key, d) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  d = d || {};
  const ids = await db.insertRows(key, [Object.assign({}, d, { hari: hariOf_(d.tanggal) })]);
  return { id: ids[0] || 0 };
}

async function saveImltd_(db, d, rx) {
  d = d || {}; rx = rx || [];
  const ids = await db.insertRows('imltd', [Object.assign({}, d, countRx_(rx), { hari: hariOf_(d.tanggal) })]);
  return { id: ids[0] || 0 };
}

async function listData_(db, key, from, to) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  const rows = (await db.readAll(key)).filter(r => inRange_(r, from, to)).sort(cmpAsc_);
  return { rows, rx: [] };
}

async function updateRow_(db, key, id, data, rx) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  id = Number(id);
  data = Object.assign({}, data || {});
  if (key === 'imltd' && Array.isArray(rx)) Object.assign(data, countRx_(rx));
  if (Object.prototype.hasOwnProperty.call(data, 'tanggal')) data.hari = hariOf_(data.tanggal);
  const ok = await db.updateById(key, id, data);
  if (!ok) throw new Error('Data dengan Id ' + id + ' tidak ditemukan (mungkin sudah dihapus).');
  return { ok: true, id };
}

async function deleteRow_(db, key, id) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  id = Number(id);
  const ok = await db.deleteById(key, id);
  if (!ok) throw new Error('Data dengan Id ' + id + ' tidak ditemukan (mungkin sudah dihapus).');
  return { ok: true, id };
}

async function getRows_(db, key, from, to) {
  if (!TABLES_COLS[key]) throw new Error('Tabel tidak dikenal');
  return (await db.readAll(key)).filter(r => inRange_(r, from, to)).sort(cmpAsc_);
}

function attachNoPemeriksaan_(allRows) {
  const sorted = allRows.slice().sort(cmpAsc_);
  const seqByDate = {};
  const assigned = {};
  sorted.forEach(r => {
    const tgl = str_(r.tanggal);
    const pKey = tgl + '|' + (str_(r.noregutd) || ('ID_' + r.id));
    if (!assigned[pKey]) {
      seqByDate[tgl] = (seqByDate[tgl] || 0) + 1;
      const seq = ('0' + seqByDate[tgl]).slice(-2);
      const sft = str_(r.sift).toLowerCase();
      const sCode = sft.startsWith('m') ? 'M' : (sft.startsWith('s') ? 'S' : 'P');
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tgl);
      const ddmmyyyy = m ? (m[3] + m[2] + m[1]) : '';
      assigned[pKey] = seq + sCode + ddmmyyyy;
    }
    r.noPemeriksaan = assigned[pKey];
  });
  return allRows;
}

async function searchPasien_(db, q, opt) {
  let params = {};
  if (typeof q === 'object' && q !== null) {
    params = q;
  } else if (typeof opt === 'object' && opt !== null) {
    params = Object.assign({}, opt, { q: q });
  } else {
    params = { q: q };
  }

  const nq = String(params.q || '').toLowerCase().replace(/\s+/g, '');
  const tgl = params.tanggal ? String(params.tanggal).trim() : '';
  const sft = params.sift ? String(params.sift).trim().toLowerCase() : '';
  const jam = params.jam ? String(params.jam).trim().replace(/\s+/g, '') : '';

  const all = attachNoPemeriksaan_(await db.readAll('pasien'));
  return all
    .filter(r => {
      if (tgl && String(r.tanggal || '').trim() !== tgl) return false;
      if (sft && String(r.sift || '').trim().toLowerCase() !== sft) return false;
      if (jam && !String(r.jam || '').replace(/\s+/g, '').includes(jam)) return false;
      if (nq) {
        const matchReg = String(r.noregutd || '').toLowerCase().replace(/\s+/g, '').indexOf(nq) >= 0;
        const matchNama = String(r.nama || '').toLowerCase().replace(/\s+/g, '').indexOf(nq) >= 0;
        if (!matchReg && !matchNama) return false;
      }
      return true;
    })
    .sort((a, b) => -cmpAsc_(a, b))
    .slice(0, 100);
}

async function checkPasienKonflik_(db, nama, usiaStr, noregs, barcodes, rs) {
  const targetNama = str_(nama).toLowerCase();
  const inUsia = str_(usiaStr).toLowerCase();
  const inRs = str_(rs).toLowerCase();
  const regList = Array.isArray(noregs) ? noregs.map(x => str_(x).toLowerCase()).filter(Boolean) : [];
  const bcList = Array.isArray(barcodes) ? barcodes.map(x => str_(x).toLowerCase()).filter(Boolean) : [];

  const all = await db.readAll('pasien');
  const barcodeDup = [];
  const bcSeen = new Set();
  const regKonflik = [];
  const regSeen = new Set();
  const pindahRsKonflik = [];
  const pindahSeen = new Set();
  const namaKonflik = [];
  const namaSeen = new Set();

  for (let i = all.length - 1; i >= 0; i--) {
    const r = all[i];
    const rBc = str_(r.barcode).toLowerCase();
    if (rBc && bcList.includes(rBc) && !bcSeen.has(rBc)) {
      bcSeen.add(rBc);
      barcodeDup.push({
        barcode: r.barcode,
        nama: r.nama || '—',
        noregutd: r.noregutd || '—',
        tanggal: r.tanggal || ''
      });
    }
    const rNama = str_(r.nama).toLowerCase();
    const rReg = str_(r.noregutd).toLowerCase();
    const rRs = str_(r.rs).toLowerCase();
    const rUsia = r.usia !== '' && r.usia != null ? (str_(r.usia) + ' ' + str_(r.satuanUsia || 'Tahun')).trim() : '';

    if (rReg && regList.includes(rReg) && targetNama && rNama !== targetNama) {
      const rk = r.id + '|' + rReg;
      if (!regSeen.has(rk)) {
        regSeen.add(rk);
        regKonflik.push({
          id: r.id,
          nama: r.nama || '—',
          usia: rUsia || '—',
          noregutd: r.noregutd || '—',
          tanggal: r.tanggal || '',
          rs: r.rs || ''
        });
      }
    }

    if (targetNama && rNama === targetNama) {
      const sameUsia = rUsia.toLowerCase() === inUsia;
      const diffReg = regList.length > 0 && regList.some(nr => nr !== rReg);
      const diffRs = rRs !== inRs;
      if (sameUsia && diffRs && diffReg) {
        const pk = r.nama + '|' + rUsia + '|' + r.rs + '|' + r.noregutd;
        if (!pindahSeen.has(pk)) {
          pindahSeen.add(pk);
          pindahRsKonflik.push({
            nama: r.nama,
            usia: rUsia || '—',
            noregutd: r.noregutd || '—',
            tanggal: r.tanggal || '',
            rs: r.rs || '—'
          });
        }
      } else if (!sameUsia || diffReg) {
        const k = r.nama + '|' + rUsia + '|' + r.noregutd;
        if (!namaSeen.has(k)) {
          namaSeen.add(k);
          namaKonflik.push({
            nama: r.nama,
            usia: rUsia || '—',
            noregutd: r.noregutd || '—',
            tanggal: r.tanggal || '',
            rs: r.rs || ''
          });
        }
      }
    }
  }
  return {
    barcodeDup,
    regKonflik: regKonflik.slice(0, 6),
    pindahRsKonflik: pindahRsKonflik.slice(0, 6),
    namaKonflik: namaKonflik.slice(0, 6)
  };
}

async function getRekapPSDist_(db, tahun, bulan) {
  const yr = str_(tahun) || todayISO_().slice(0, 4);
  const mo = str_(bulan) || todayISO_().slice(5, 7);
  const ym = yr + '-' + mo;

  const [rsDropList, rsNonDropList, distRows, pasienRows] = await Promise.all([
    db.getRS().catch(() => []),
    db.getRSPasien().catch(() => []),
    db.readAll('distribusi').catch(() => []),
    db.readAll('pasien').catch(() => [])
  ]);

  const KOMPS = ['WB', 'PRC', 'TC', 'FFP', 'FP', 'AHF', 'LP'];
  const emptyStats = () => ({
    WB: 0, PRC: 0, TC: 0, FFP: 0, FP: 0, AHF: 0, LP: 0,
    A: 0, B: 0, AB: 0, O: 0, POS: 0, NEG: 0, JML: 0
  });
  const addToStats = (st, komp, golda, rhesus, jml) => {
    const n = n_(jml) || 0;
    const k = str_(komp).toUpperCase();
    if (KOMPS.includes(k)) st[k] += n;
    const g = str_(golda).toUpperCase();
    if (g === 'A' || g === 'B' || g === 'AB' || g === 'O') st[g] += n;
    const rh = str_(rhesus).toLowerCase();
    if (rh === 'negatif' || rh === 'neg' || rh === '-') st.NEG += n;
    else if (rh === 'positif' || rh === 'pos' || rh === '+' || rh !== '') st.POS += n;
    else st.POS += n;
    st.JML += n;
  };

  // Annual & Monthly map for Droping (from distribusi) and Non Droping (from pasien)
  const makeGroup = (names) => {
    const map = {};
    const order = [];
    const ensure = (nm) => {
      const clean = str_(nm) || 'Lainnya';
      const key = clean.toLowerCase();
      if (!map[key]) {
        map[key] = {
          nama: clean,
          yrReq: Array(12).fill(0),
          yrFul: Array(12).fill(0),
          moReq: emptyStats(),
          moFul: emptyStats()
        };
        order.push(map[key]);
      }
      return map[key];
    };
    (names || []).forEach(n => ensure(n));
    return { ensure, order };
  };

  const dropG = makeGroup(rsDropList);
  const nonDropG = makeGroup(rsNonDropList);

  distRows.forEach(r => {
    const t = str_(r.tanggal);
    if (!t.startsWith(yr + '-')) return;
    const mIdx = Number(t.slice(5, 7)) - 1;
    if (mIdx < 0 || mIdx > 11) return;
    const row = dropG.ensure(r.rs);
    const jml = n_(r.jumlah) || 0;
    row.yrReq[mIdx] += jml;
    row.yrFul[mIdx] += jml;
    if (t.startsWith(ym)) {
      addToStats(row.moReq, r.komponen, r.golda, r.rhesus, jml);
      addToStats(row.moFul, r.komponen, r.golda, r.rhesus, jml);
    }
  });

  pasienRows.forEach(r => {
    const t = str_(r.tanggal);
    if (!t.startsWith(yr + '-')) return;
    const mIdx = Number(t.slice(5, 7)) - 1;
    if (mIdx < 0 || mIdx > 11) return;
    const row = nonDropG.ensure(r.rs);
    const jml = n_(r.jumlah) || 1;
    const hasil = str_(r.hasil).toLowerCase();
    const isFulfilled = !hasil || hasil === 'compatibel' || hasil === 'incompatibel dikeluarkan';
    row.yrReq[mIdx] += jml;
    if (isFulfilled) row.yrFul[mIdx] += jml;
    if (t.startsWith(ym)) {
      addToStats(row.moReq, r.komponen, r.kAbo || r.abo, r.kRhesus || r.rhesus, jml);
      if (isFulfilled) addToStats(row.moFul, r.komponen, r.kAbo || r.abo, r.kRhesus || r.rhesus, jml);
    }
  });

  return {
    tahun: yr,
    bulan: mo,
    droping: dropG.order,
    nonDroping: nonDropG.order
  };
}

async function checkSiftDuplikat_(db, key, tanggal, sift) {
  const ALLOWED = ['stok', 'imltd', 'komponen', 'distribusi'];
  if (!ALLOWED.includes(key)) return null;
  const tgl = str_(tanggal);
  const sft = str_(sift).toLowerCase();
  if (!tgl || !sft) return null;
  const rows = await db.readAll(key);
  const found = rows.find(r => str_(r.tanggal) === tgl && str_(r.sift).toLowerCase() === sft);
  if (!found) return null;
  return { id: found.id, tanggal: found.tanggal, sift: found.sift, info: info_(key, found) };
}

function info_(key, r) {
  const gol = (r.golda || '') + (r.rhesus === 'Positif' ? '+' : r.rhesus === 'Negatif' ? '-' : '');
  if (key === 'imltd') return 'Sift ' + (r.sift || '-') + ' - masuk ' + (n_(r.gedung) + n_(r.mu));
  if (key === 'pasien') return (r.nama || '-') + ' - ' + (r.noregutd || '-');
  return [r.komponen, gol, 'x' + n_(r.jumlah), r.rs].filter(Boolean).join(' ');
}

async function getDashboard_(db, allowed) {
  const today = todayISO_(), ym = today.slice(0, 7);
  const ALL = ['imltd', 'komponen', 'stok', 'pasien', 'distribusi', 'terima'];
  const keys = ALL.filter(k => !allowed || allowed.indexOf(k) >= 0);
  const data = {};
  for (const k of ALL) data[k] = keys.indexOf(k) >= 0 ? await db.readAll(k) : [];

  const inMonth = r => String(r.tanggal).indexOf(ym) === 0;
  const cards = keys.map(k => ({
    key: k,
    month: data[k].filter(inMonth).length,
    today: data[k].filter(r => r.tanggal === today).length
  }));

  let masuk = 0, reaktif = 0;
  data.imltd.filter(inMonth).forEach(r => {
    masuk += n_(r.gedung) + n_(r.mu);
    reaktif += n_(r.hbsag) + n_(r.hcv) + n_(r.hiv) + n_(r.tpab);
  });

  const sumBy = (rows, field) => {
    const o = {};
    rows.forEach(r => { const k = r[field]; if (k) o[k] = (o[k] || 0) + n_(r.jumlah); });
    return o;
  };

  let stok = { date: '', byKomp: {}, byGolda: {} };
  if (data.stok.length) {
    const date = data.stok.map(r => r.tanggal).sort().pop();
    const onDate = data.stok.filter(r => r.tanggal === date);
    const lastSift = onDate.map(r => SIFT_ORDER[r.sift] || 0).reduce((a, b) => Math.max(a, b), 0);
    const cur = onDate.filter(r => (SIFT_ORDER[r.sift] || 0) === lastSift);
    const byGolda = {};
    cur.forEach(r => {
      const g = (r.golda || '?') + (r.rhesus === 'Negatif' ? '-' : '+');
      byGolda[g] = (byGolda[g] || 0) + n_(r.jumlah);
    });
    stok = { date, byKomp: sumBy(cur, 'komponen'), byGolda };
  }

  let recent = [];
  keys.forEach(k => {
    data[k].slice(-8).forEach(r => {
      recent.push({ key: k, tanggal: r.tanggal, id: r.id, info: info_(k, r), petugas: r.petugas || r.petugasServis || '' });
    });
  });
  recent.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)) || (Number(b.id) - Number(a.id)));
  recent = recent.slice(0, 8);

  const countBags_ = rows => rows.reduce((s, r) => s + (n_(r.jumlah) || 1), 0);
  const stats = {
    imltd: {
      todayEntries: data.imltd.filter(r => r.tanggal === today).length,
      monthEntries: data.imltd.filter(inMonth).length,
      todayBags: data.imltd.filter(r => r.tanggal === today).reduce((s, r) => s + n_(r.gedung) + n_(r.mu), 0),
      monthBags: masuk,
      reaktif
    },
    komponen: {
      todayEntries: data.komponen.filter(r => r.tanggal === today).length,
      monthEntries: data.komponen.filter(inMonth).length,
      todayBags: countBags_(data.komponen.filter(r => r.tanggal === today)),
      monthBags: countBags_(data.komponen.filter(inMonth))
    },
    stok: {
      todayEntries: data.stok.filter(r => r.tanggal === today).length,
      monthEntries: data.stok.filter(inMonth).length,
      totalBags: Object.values(stok.byKomp).reduce((a, b) => a + b, 0),
      date: stok.date
    },
    pasien: {
      todayEntries: data.pasien.filter(r => r.tanggal === today).length,
      monthEntries: data.pasien.filter(inMonth).length,
      todayBags: countBags_(data.pasien.filter(r => r.tanggal === today)),
      monthBags: countBags_(data.pasien.filter(inMonth))
    },
    distribusi: {
      todayEntries: data.distribusi.filter(r => r.tanggal === today).length,
      monthEntries: data.distribusi.filter(inMonth).length,
      todayBags: countBags_(data.distribusi.filter(r => r.tanggal === today)),
      monthBags: countBags_(data.distribusi.filter(inMonth))
    },
    terima: {
      todayEntries: data.terima.filter(r => r.tanggal === today).length,
      monthEntries: data.terima.filter(inMonth).length,
      todayBags: countBags_(data.terima.filter(r => r.tanggal === today)),
      monthBags: countBags_(data.terima.filter(inMonth))
    }
  };

  const sumImltd_ = rows => {
    const o = { gedung: 0, mu: 0, reaktif: 0, hbsag: 0, hcv: 0, hiv: 0, tpab: 0 };
    rows.forEach(r => {
      o.gedung += n_(r.gedung);
      o.mu += n_(r.mu);
      o.hbsag += n_(r.hbsag);
      o.hcv += n_(r.hcv);
      o.hiv += n_(r.hiv);
      o.tpab += n_(r.tpab);
    });
    o.reaktif = o.hbsag + o.hcv + o.hiv + o.tpab;
    return o;
  };
  const sumPasienHasil_ = rows => {
    const o = { compatibel: 0, incompTdk: 0, incompKel: 0 };
    rows.forEach(r => {
      const h = String(r.hasil || '').toLowerCase();
      const j = n_(r.jumlah) || 1;
      if (h.includes('incompatibel') && h.includes('dikeluarkan') && !h.includes('tidak')) o.incompKel += j;
      else if (h.includes('incompatibel')) o.incompTdk += j;
      else if (h.includes('compatibel')) o.compatibel += j;
    });
    return o;
  };
  const detail = {
    imltd: {
      month: sumImltd_(data.imltd.filter(inMonth)),
      today: sumImltd_(data.imltd.filter(r => r.tanggal === today))
    },
    komponen: {
      month: sumBy(data.komponen.filter(inMonth), 'komponen'),
      today: sumBy(data.komponen.filter(r => r.tanggal === today), 'komponen')
    },
    stok: { byKomp: stok.byKomp, byGolda: stok.byGolda },
    pasien: {
      monthHasil: sumPasienHasil_(data.pasien.filter(inMonth)),
      todayHasil: sumPasienHasil_(data.pasien.filter(r => r.tanggal === today)),
      monthKomp: sumBy(data.pasien.filter(inMonth), 'komponen'),
      todayKomp: sumBy(data.pasien.filter(r => r.tanggal === today), 'komponen')
    },
    distribusi: {
      month: sumBy(data.distribusi.filter(inMonth), 'komponen'),
      today: sumBy(data.distribusi.filter(r => r.tanggal === today), 'komponen')
    },
    terima: {
      month: sumBy(data.terima.filter(inMonth), 'komponen'),
      today: sumBy(data.terima.filter(r => r.tanggal === today), 'komponen')
    }
  };

  return {
    today, cards, stats, allowed: keys, detail,
    imltd: { masuk, reaktif },
    komponenMonth: sumBy(data.komponen.filter(inMonth), 'komponen'),
    stok,
    distMonth: sumBy(data.distribusi.filter(inMonth), 'komponen'),
    recent
  };
}

/* ===================== Auth, Pengguna & Sesi ===================== */
function checkRuang_(r) { if (!['komponen', 'servis', 'kasir', 'qc'].includes(r)) throw new Error('Ruangan tidak valid'); }
function newSalt_() { return crypto.randomBytes(16).toString('hex'); }
function hash_(pw, salt) {
  return 'scrypt$' + crypto.scryptSync(String(pw), String(salt), 32).toString('hex');
}
function legacySha256_(pw, salt) {
  let h = salt + '|' + pw;
  for (let i = 0; i < 300; i++) h = crypto.createHash('sha256').update(salt + h).digest('hex');
  return h;
}
function verifyPass_(pw, salt, storedHash) {
  const s = String(storedHash || '');
  const calc = s.startsWith('scrypt$') ? hash_(pw, salt) : legacySha256_(pw, salt);
  const a = Buffer.from(calc, 'utf8'), b = Buffer.from(s, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function normUser_(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function checkUsername_(s) {
  if (!/^[a-z0-9._-]{2,30}$/.test(s)) throw new Error('Username 2-30 karakter: huruf kecil, angka, titik, strip atau garis bawah (tanpa spasi).');
}
function checkPass_(p) { if (String(p || '').length < 6) throw new Error('Sandi minimal 6 karakter.'); }
function parseMenu_(m) { return String(m || '').split(',').map(x => x.trim()).filter(x => MENU_IDS.indexOf(x) >= 0); }
function pub_(u) {
  const menu = Array.isArray(u.menu) ? u.menu : parseMenu_(u.menu);
  return { username: u.username, nama: u.nama || u.username, peran: u.peran, aktif: u.aktif, menu: u.peran === 'admin' ? MENU_IDS.slice() : menu };
}

async function readUsers_(db) {
  const list = await db.readUsers();
  return list.map(u => Object.assign({}, u, { menu: parseMenu_(u.menu) }));
}

async function newSession_(db, u, req) {
  const token = crypto.randomBytes(32).toString('hex');
  const ci = req ? reqClientInfo_(req) : { ip: '', device: '', tanggal: todayISO_(), jam: '' };
  await db.createSession(token, u.username, u.salt, Math.floor(Date.now() / 1000) + SESSION_SEC, {
    ip: ci.ip,
    device: ci.device,
    createdAt: (ci.tanggal + ' ' + ci.jam).trim()
  });
  return token;
}

async function auth_(db, token) {
  token = String(token || '');
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('SESI_HABIS');
  const now = Math.floor(Date.now() / 1000);
  const sess = await db.getSession(token);
  if (!sess) throw new Error('SESI_HABIS');
  if (Number(sess.expires_at) < now) {
    await db.deleteSession(token);
    throw new Error('SESI_HABIS');
  }
  const users = await readUsers_(db);
  const u = users.find(x => x.username === str_(sess.username).toLowerCase());
  if (!u || !u.aktif || u.salt !== str_(sess.salt)) {
    await db.deleteSession(token);
    throw new Error('SESI_HABIS');
  }
  await db.touchSession(token, now + SESSION_SEC);
  return u;
}

function can_(u, menu) { return u.peran === 'admin' || u.menu.indexOf(menu) >= 0; }
function need_(u, menu) { if (!can_(u, menu)) throw new Error(DENY); }
function needAdmin_(u) { if (u.peran !== 'admin') throw new Error('Hanya admin yang boleh melakukan ini.'); }
function formKey_(k) { if (!ROOM_OF[k]) throw new Error('Form tidak dikenal: ' + k); return k; }
function needData_(u, key) { need_(u, 'data:' + ROOM_OF[formKey_(key)]); }
function roomAccess_(u, room) {
  if (room === 'qc') return canAnyQc_(u);
  return can_(u, 'data:' + room) || Object.keys(ROOM_OF).some(k => ROOM_OF[k] === room && can_(u, k));
}
function allowedForms_(u) {
  return Object.keys(ROOM_OF).filter(k => can_(u, k) || can_(u, 'data:' + ROOM_OF[k]));
}
function needRekap_(u, key) {
  need_(u, 'rekap');
  const k = formKey_(key);
  if (!roomAccess_(u, ROOM_OF[k])) throw new Error(DENY);
}
function canAnyQc_(u) {
  return u.peran === 'admin' || QC_MENUS.some(m => can_(u, m));
}
const DEFAULT_KOMP_BJ = {
  'WB': 1.055, 'PRC': 1.080, 'PRC-B': 1.080, 'WE': 1.080,
  'TC': 1.030, 'FFP': 1.030, 'AHF / Cryo': 1.030, 'LP': 1.030
};
function normKompBj_(rawBj, rawList) {
  const out = {};
  if (rawBj && typeof rawBj === 'object') {
    Object.keys(rawBj).forEach(k => {
      const nm = str_(k);
      const v = Number(rawBj[k]);
      if (nm && v > 0) out[nm] = Math.round(v * 1000) / 1000;
    });
  }
  if (!Object.keys(out).length && Array.isArray(rawList) && rawList.length) {
    rawList.forEach(k => { const nm = str_(k); if (nm) out[nm] = DEFAULT_KOMP_BJ[nm] || 1.055; });
  }
  if (!Object.keys(out).length) Object.assign(out, DEFAULT_KOMP_BJ);
  return out;
}
const DEFAULT_QC_CFG = {
  standarHemolisis: 0.8,
  pemeriksa: [],
  jenisKantong: ['Single', 'Double', 'Triple', 'Quadruple'],
  penanggungJawab: '',
  komponenBj: Object.assign({}, DEFAULT_KOMP_BJ),
  komponenList: Object.keys(DEFAULT_KOMP_BJ),
  intervalSec: 60
};
async function getQcCfg_(db) {
  if (!db.getSetting) return Object.assign({}, DEFAULT_QC_CFG, { komponenBj: Object.assign({}, DEFAULT_KOMP_BJ), komponenList: Object.keys(DEFAULT_KOMP_BJ) });
  const raw = await db.getSetting('qc_settings');
  if (!raw) return Object.assign({}, DEFAULT_QC_CFG, { komponenBj: Object.assign({}, DEFAULT_KOMP_BJ), komponenList: Object.keys(DEFAULT_KOMP_BJ) });
  try {
    const p = JSON.parse(raw);
    const kbj = normKompBj_(p.komponenBj, p.komponenList);
    return {
      standarHemolisis: Number(p.standarHemolisis) > 0 ? Number(p.standarHemolisis) : 0.8,
      pemeriksa: Array.isArray(p.pemeriksa) ? p.pemeriksa.map(str_).filter(Boolean) : [],
      jenisKantong: Array.isArray(p.jenisKantong) && p.jenisKantong.length ? p.jenisKantong.map(str_).filter(Boolean) : DEFAULT_QC_CFG.jenisKantong.slice(),
      penanggungJawab: str_(p.penanggungJawab),
      komponenBj: kbj,
      komponenList: Object.keys(kbj),
      intervalSec: Math.max(10, Math.min(3600, Number(p.intervalSec) || 60))
    };
  } catch (e) {
    return Object.assign({}, DEFAULT_QC_CFG, { komponenBj: Object.assign({}, DEFAULT_KOMP_BJ), komponenList: Object.keys(DEFAULT_KOMP_BJ) });
  }
}
async function saveQcCfg_(db, cfg) {
  if (!db.setSetting) throw new Error('Pengaturan QC tidak didukung pada adapter ini');
  const kbj = normKompBj_(cfg && cfg.komponenBj, cfg && cfg.komponenList);
  const clean = {
    standarHemolisis: Number(cfg && cfg.standarHemolisis) > 0 ? Number(cfg.standarHemolisis) : 0.8,
    pemeriksa: Array.isArray(cfg && cfg.pemeriksa) ? cfg.pemeriksa.map(str_).filter(Boolean) : [],
    jenisKantong: Array.isArray(cfg && cfg.jenisKantong) && cfg.jenisKantong.length ? cfg.jenisKantong.map(str_).filter(Boolean) : DEFAULT_QC_CFG.jenisKantong.slice(),
    penanggungJawab: str_(cfg && cfg.penanggungJawab),
    komponenBj: kbj,
    komponenList: Object.keys(kbj),
    intervalSec: Math.max(10, Math.min(3600, Number(cfg && cfg.intervalSec) || 60))
  };
  await db.setSetting('qc_settings', JSON.stringify(clean));
  return clean;
}
function calcHemolisis_(hb, hct, hbLow, standar) {
  const nHb = Number(hb), nHct = Number(hct), nLow = Number(hbLow), nStd = Number(standar) > 0 ? Number(standar) : 0.8;
  if (!nHb || nHb <= 0 || isNaN(nHct) || isNaN(nLow)) return { nilai: '', kesimpulan: '-' };
  const val = ((100 - nHct) * nLow) / nHb;
  const rounded = Math.round(val * 10000) / 10000;
  return {
    nilai: String(rounded),
    kesimpulan: rounded < nStd ? 'Memenuhi Syarat' : 'Tidak Memenuhi Syarat'
  };
}

async function setupAdmin_(db, username, nama, password) {
  if ((await readUsers_(db)).length) throw new Error('Admin sudah dibuat. Silakan masuk.');
  username = normUser_(username); checkUsername_(username); checkPass_(password);
  const salt = newSalt_();
  const u = { username, nama: str_(nama) || username, peran: 'admin', hash: hash_(String(password), salt), salt, menu: '', aktif: true };
  await db.upsertUser(u);
  return { token: await newSession_(db, u), me: pub_(u) };
}

function reqClientInfo_(req) {
  const h = (req && req.headers) || {};
  const fwd = str_(h['x-forwarded-for'] || h['x-real-ip'] || '');
  const sockIp = req && req.socket && req.socket.remoteAddress ? String(req.socket.remoteAddress) : '';
  const ip = (fwd ? fwd.split(',')[0].trim() : '') || sockIp || '-';
  const city = h['x-vercel-ip-city'] ? (() => { try { return decodeURIComponent(String(h['x-vercel-ip-city'])); } catch (e) { return String(h['x-vercel-ip-city']); } })() : '';
  const reg = str_(h['x-vercel-ip-country-region']);
  const ctry = str_(h['x-vercel-ip-country']);
  const lat = str_(h['x-vercel-ip-latitude']);
  const lon = str_(h['x-vercel-ip-longitude']);
  const lokasi = [city, reg, ctry].filter(Boolean).join(', ') || '-';
  const koordinat = (lat && lon) ? `${lat}, ${lon}` : '-';
  const device = str_(h['user-agent']).slice(0, 180) || '-';
  const now = new Date();
  const jam = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now);
  return { tanggal: todayISO_(), jam, ip, lokasi, koordinat, device };
}

async function enrichClientGeo_(ci) {
  if (!ci || !ci.ip || ci.ip === '-') return ci;
  const hasGps = ci.koordinat && ci.koordinat !== '-' && String(ci.lokasi || '').includes('GPS Perangkat');
  const cleanIp = ci.ip.replace(/^::ffff:/, '');
  if (cleanIp === '127.0.0.1' || cleanIp === '::1' || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(cleanIp)) {
    if (ci.lokasi === '-') ci.lokasi = 'Jaringan Lokal (Localhost)';
    return ci;
  }
  if (ci.lokasi !== '-' && ci.koordinat !== '-' && !hasGps) return ci;
  try {
    const r1 = await fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, { signal: AbortSignal.timeout(2500) });
    if (r1.ok) {
      const j = await r1.json();
      if (j && j.success !== false && (j.city || j.country)) {
        const loc = [j.city, j.region, j.country].filter(Boolean).join(', ');
        const isp = j.connection && j.connection.isp ? ` (${j.connection.isp})` : '';
        if (loc) ci.lokasi = hasGps ? `${ci.lokasi} · IP: ${loc}${isp}` : (loc + isp);
        if (!hasGps && j.latitude != null && j.longitude != null) ci.koordinat = `${j.latitude}, ${j.longitude}`;
        return ci;
      }
    }
  } catch (e) {}
  try {
    const r2 = await fetch(`https://ipapi.co/${encodeURIComponent(cleanIp)}/json/`, { signal: AbortSignal.timeout(2500) });
    if (r2.ok) {
      const j = await r2.json();
      if (j && !j.error && (j.city || j.country_name)) {
        const loc = [j.city, j.region, j.country_name].filter(Boolean).join(', ');
        const isp = j.org ? ` (${j.org})` : '';
        if (loc) ci.lokasi = hasGps ? `${ci.lokasi} · IP: ${loc}${isp}` : (loc + isp);
        if (!hasGps && j.latitude != null && j.longitude != null) ci.koordinat = `${j.latitude}, ${j.longitude}`;
      }
    }
  } catch (e) {}
  return ci;
}

const B32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function genBase32Secret_(len = 20) {
  const buf = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < buf.length; i++) out += B32_ALPHA[buf[i] % 32];
  return out;
}
function decodeBase32_(s) {
  const clean = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    val = (val << 5) | B32_ALPHA.indexOf(clean[i]);
    bits += 5;
    if (bits >= 8) { bytes.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function totpCode_(secret, counter) {
  const key = decodeBase32_(secret);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
  return String(bin % 1000000).padStart(6, '0');
}
function verifyTotp_(secret, code) {
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const step = Math.floor(Date.now() / 30000);
  for (let w = -1; w <= 1; w++) {
    if (totpCode_(secret, step + w) === c) return true;
  }
  return false;
}

async function getSecCfg_(db) {
  const raw = db.getSetting ? await db.getSetting('security_cfg') : '';
  let cfg = {};
  try { cfg = raw ? JSON.parse(raw) : {}; } catch (e) {}
  return {
    tgToken: str_(cfg.tgToken),
    tgChatId: str_(cfg.tgChatId),
    notifyFail: cfg.notifyFail !== false,
    notifyNewIp: cfg.notifyNewIp !== false,
    idleMinutes: Math.max(5, Math.min(240, Number(cfg.idleMinutes) || 30))
  };
}
async function sendTelegramAlert_(db, text) {
  try {
    const cfg = await getSecCfg_(db);
    if (!cfg.tgToken || !cfg.tgChatId) return { sent: false, reason: 'Token / Chat ID Telegram belum diisi' };
    const res = await fetch(`https://api.telegram.org/bot${cfg.tgToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.tgChatId, text, parse_mode: 'HTML' })
    });
    const j = await res.json();
    if (!res.ok || !j.ok) return { sent: false, reason: j.description || 'Telegram API error' };
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e.message || String(e) };
  }
}

async function getTotpInfo_(db, username) {
  if (!db.getSetting) return { enabled: false, secret: '' };
  const raw = await db.getSetting('totp:' + username);
  try {
    const o = raw ? JSON.parse(raw) : {};
    return { enabled: Boolean(o.enabled && o.secret), secret: str_(o.secret) };
  } catch (e) { return { enabled: false, secret: '' }; }
}
async function getPasskeys_(db, username) {
  if (!db.getSetting) return [];
  const raw = await db.getSetting('passkeys:' + username);
  try { const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

const IP_MAX_FAIL = 10;
function applyDeviceGeo_(ci, geo) {
  const lat = geo && Number(geo.lat), lon = geo && Number(geo.lon);
  if (!geo || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new Error('Izin lokasi perangkat wajib diaktifkan untuk login.');
  }
  ci.koordinat = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  const acc = Number(geo.acc || 0);
  ci.lokasi = acc > 0 ? `GPS Perangkat (±${Math.round(acc)}m)` : 'GPS Perangkat';
  return ci;
}

async function login_(db, username, password, req, totpCode, geo) {
  username = normUser_(username).slice(0, 30);
  const nowMs = Date.now();
  const ci = applyDeviceGeo_(reqClientInfo_(req), geo);

  const ipKey = 'ip:' + ci.ip;
  const ipRow = ci.ip && ci.ip !== '-' ? await db.getFail(ipKey) : null;
  const ipFails = (ipRow && Number(ipRow.until_ms) > nowMs) ? Number(ipRow.fails || 0) : 0;
  if (ipFails >= IP_MAX_FAIL) {
    try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: ipFails + 1, status: 'IP Diblokir (Rate Limit)' }); } catch (e) {}
    throw new Error('Terlalu banyak percobaan gagal dari IP Anda. Coba lagi 15 menit lagi.');
  }

  const failRow = await db.getFail(username);
  const fails = failRow ? Number(failRow.fails || 0) : 0;

  const users = await readUsers_(db);
  const u = users.find(x => x.username === username);
  const cfg = await getSecCfg_(db);

  const bumpIpFail_ = async () => {
    if (ci.ip && ci.ip !== '-') await db.setFail(ipKey, ipFails + 1, nowMs + 900000);
  };

  if (u && !u.aktif) {
    await bumpIpFail_();
    await enrichClientGeo_(ci);
    try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: fails || MAX_FAIL, status: 'Akun Terkunci' }); } catch (e) {}
    throw new Error('Akun Anda dikunci / dinonaktifkan. Silakan hubungi Admin untuk mengaktifkan kembali.');
  }

  if (u && fails >= MAX_FAIL && Number(failRow && failRow.until_ms) > nowMs) {
    await bumpIpFail_();
    await enrichClientGeo_(ci);
    try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: fails + 1, status: 'Akun Terkunci' }); } catch (e) {}
    throw new Error('Akun dikunci karena 3 kali salah kata sandi. Silakan hubungi Admin untuk mengaktifkan kembali.');
  }

  if (!u || !u.hash || !verifyPass_(String(password || ''), u.salt, u.hash)) {
    const nextFails = fails + 1;
    await bumpIpFail_();
    await enrichClientGeo_(ci);
    if (u && nextFails >= MAX_FAIL) {
      const otherActiveAdmins = users.filter(x => x.aktif && x.peran === 'admin' && x.username !== u.username);
      if (u.peran !== 'admin' || otherActiveAdmins.length > 0) {
        await db.upsertUser({
          username: u.username, nama: u.nama, peran: u.peran,
          hash: u.hash, salt: u.salt, menu: u.menu.join(','), aktif: false
        });
      }
      await db.setFail(username, nextFails, nowMs + 86400000);
      try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: nextFails, status: 'Dikunci (3x Salah)' }); } catch (e) {}
      if (cfg.notifyFail) {
        await sendTelegramAlert_(db, `🚨 <b>AKUN DIKUNCI (3x Salah Sandi)</b>\nUser: <code>@${username}</code>\nIP: <code>${ci.ip}</code>\nLokasi: ${ci.lokasi}\nWaktu: ${ci.tanggal} ${ci.jam} WIB`);
      }
      throw new Error('Akun dikunci karena 3 kali salah kata sandi. Silakan hubungi Admin untuk mengaktifkan kembali.');
    }
    await db.setFail(username, nextFails, nowMs + 86400000);
    const status = u ? `Sandi Salah (${nextFails}/${MAX_FAIL})` : 'Username Tidak Dikenal';
    try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: nextFails, status }); } catch (e) {}
    if (cfg.notifyFail) {
      await sendTelegramAlert_(db, `⚠️ <b>Gagal Login (${status})</b>\nUser: <code>@${username}</code>\nIP: <code>${ci.ip}</code>\nLokasi: ${ci.lokasi}\nWaktu: ${ci.tanggal} ${ci.jam} WIB`);
    }
    if (u) throw new Error(`Username atau sandi salah. Percobaan ${nextFails} dari ${MAX_FAIL}.`);
    throw new Error('Username atau sandi salah.');
  }

  const totp = await getTotpInfo_(db, u.username);
  if (totp.enabled) {
    if (!str_(totpCode)) return { need2fa: true, username: u.username };
    if (!verifyTotp_(totp.secret, totpCode)) {
      try { if (db.logIntrusion) await db.logIntrusion({ ...ci, username, attempt: 1, status: 'Kode 2FA Salah' }); } catch (e) {}
      throw new Error('Kode 2FA (Authenticator) tidak sesuai.');
    }
  }

  await db.clearFail(username);
  if (ci.ip && ci.ip !== '-') await db.clearFail(ipKey);
  if (!u.hash.startsWith('scrypt$')) {
    await db.upsertUser({
      username: u.username, nama: u.nama, peran: u.peran,
      hash: hash_(String(password), u.salt), salt: u.salt, menu: u.menu.join(','), aktif: u.aktif
    });
  }

  if (db.getSetting && db.setSetting && ci.ip && ci.ip !== '-') {
    const prevIp = await db.getSetting('last_ip:' + u.username);
    if (prevIp && prevIp !== ci.ip && cfg.notifyNewIp) {
      await sendTelegramAlert_(db, `🔔 <b>Login dari IP Baru</b>\nUser: <code>@${u.username}</code>\nIP Baru: <code>${ci.ip}</code> (sebelumnya: <code>${prevIp}</code>)\nLokasi: ${ci.lokasi}\nWaktu: ${ci.tanggal} ${ci.jam} WIB`);
    }
    if (prevIp !== ci.ip) await db.setSetting('last_ip:' + u.username, ci.ip);
  }

  return { token: await newSession_(db, u, req), me: pub_(u), idleMinutes: cfg.idleMinutes };
}

async function changePassword_(db, u, oldPw, newPw) {
  const cur = (await readUsers_(db)).find(x => x.username === u.username);
  if (!cur || !verifyPass_(String(oldPw || ''), cur.salt, cur.hash)) throw new Error('Sandi lama tidak sesuai.');
  checkPass_(newPw);
  cur.salt = newSalt_();
  cur.hash = hash_(String(newPw), cur.salt);
  await db.upsertUser({ username: cur.username, nama: cur.nama, peran: cur.peran, hash: cur.hash, salt: cur.salt, menu: cur.menu.join(','), aktif: cur.aktif });
  return { token: await newSession_(db, cur) };
}

async function saveUser_(db, d, me) {
  d = d || {};
  const username = normUser_(d.username); checkUsername_(username);
  const users = await readUsers_(db);
  let cur = users.find(x => x.username === username);
  const peran = d.peran === 'admin' ? 'admin' : 'user';
  const menu = (Array.isArray(d.menu) ? d.menu : []).filter(x => MENU_IDS.indexOf(x) >= 0);
  const nama = str_(d.nama) || username;
  const aktif = d.aktif !== false;

  if (d.isNew) {
    if (cur) throw new Error('Username "' + username + '" sudah dipakai.');
    checkPass_(d.sandi);
    const salt = newSalt_();
    cur = { username, nama, peran, hash: hash_(String(d.sandi), salt), salt, menu, aktif };
    users.push(cur);
  } else {
    if (!cur) throw new Error('Pengguna tidak ditemukan.');
    cur.nama = nama; cur.peran = peran; cur.menu = menu; cur.aktif = aktif;
    if (d.sandi) { checkPass_(d.sandi); cur.salt = newSalt_(); cur.hash = hash_(String(d.sandi), cur.salt); }
  }
  if (!users.some(x => x.peran === 'admin' && x.aktif)) throw new Error('Harus ada minimal satu admin yang aktif.');
  if (cur.username === me.username && !cur.aktif) throw new Error('Anda tidak bisa menonaktifkan akun sendiri.');

  await db.upsertUser({ username: cur.username, nama: cur.nama, peran: cur.peran, hash: cur.hash, salt: cur.salt, menu: cur.menu.join(','), aktif: cur.aktif });
  const token = (cur.username === me.username && d.sandi) ? await newSession_(db, cur) : null;
  return { users: (await readUsers_(db)).map(pub_), token };
}

async function deleteUser_(db, username, me) {
  username = normUser_(username);
  if (username === me.username) throw new Error('Anda tidak bisa menghapus akun sendiri.');
  const users = await readUsers_(db);
  const rest = users.filter(x => x.username !== username);
  if (rest.length === users.length) throw new Error('Pengguna tidak ditemukan.');
  if (!rest.some(x => x.peran === 'admin' && x.aktif)) throw new Error('Harus ada minimal satu admin yang aktif.');
  await db.deleteUser(username);
  return rest.map(pub_);
}

async function dispatchApi_(req, db, token, fn, args) {
  const u = await auth_(db, token);
  args = Array.isArray(args) ? args : [];
  switch (fn) {
    case 'whoami': return pub_(u);
    case 'logout': await db.deleteSession(String(token || '')); return true;
    case 'changePassword': return changePassword_(db, u, args[0], args[1]);

    case 'getKinerja': return await getKinerja_(db, args[0], args[1]);
    case 'getDashboard': need_(u, 'dashboard'); return getDashboard_(db, allowedForms_(u));

    case 'saveImltd': {
      need_(u, 'imltd');
      const r = await saveImltd_(db, args[0], args[1]);
      const bags = (n_(args[0] && args[0].gedung) + n_(args[0] && args[0].mu)) || 0;
      await logAct_(db, u, 'imltd', 'Tambah Data', 'Masuk ' + bags + ' ktg (Sif ' + str_(args[0] && args[0].sift) + ')', bags);
      return r;
    }
    case 'saveLines': {
      const fk = formKey_(args[0]);
      need_(u, fk);
      const r = await saveLines_(db, args[0], args[1], args[2]);
      const lines = Array.isArray(args[2]) ? args[2] : [];
      const jml = lines.reduce((s, l) => s + (n_(l.jumlah) || 1), 0);
      await logAct_(db, u, fk, 'Tambah Data', lines.length + ' baris (' + jml + ' unit/ktg)', jml);
      return r;
    }
    case 'saveEntry': {
      const fk = formKey_(args[0]);
      need_(u, fk);
      const r = await saveEntry_(db, args[0], args[1]);
      const d = args[1] || {};
      const info = fk === 'pasien' ? (str_(d.nama) + ' (' + str_(d.noregutd) + ')') : (str_(d.komponen || d.rs || '') + ' x ' + (n_(d.jumlah) || 1));
      await logAct_(db, u, fk, 'Tambah Data', info, n_(d.jumlah) || 1);
      return r;
    }

    case 'listData': needData_(u, args[0]); return listData_(db, args[0], args[1], args[2]);
    case 'updateRow': {
      needData_(u, args[0]);
      const r = await updateRow_(db, args[0], args[1], args[2], args[3]);
      await logAct_(db, u, formKey_(args[0]), 'Ubah Data', 'ID #' + args[1] + (args[2] && args[2].nama ? ' (' + str_(args[2].nama) + ')' : ''), n_(args[2] && args[2].jumlah));
      return r;
    }
    case 'deleteRow': {
      needData_(u, args[0]);
      const r = await deleteRow_(db, args[0], args[1]);
      await logAct_(db, u, formKey_(args[0]), 'Hapus Data', 'ID #' + args[1], 0);
      return r;
    }

    case 'getRows': needRekap_(u, args[0]); return getRows_(db, args[0], args[1], args[2]);
    case 'searchPasien': need_(u, 'cari'); return searchPasien_(db, args[0]);
    case 'getRekapPSDist': {
      if (!roomAccess_(u, 'servis') && !can_(u, 'rekap') && u.peran !== 'admin') throw new Error(DENY);
      return getRekapPSDist_(db, args[0], args[1]);
    }
    case 'checkPasienKonflik': need_(u, 'pasien'); return checkPasienKonflik_(db, args[0], args[1], args[2], args[3], args[4]);
    case 'checkSiftDuplikat': need_(u, formKey_(args[0])); return checkSiftDuplikat_(db, args[0], args[1], args[2]);
    case 'getSuhu': {
      const r = str_(args[0]); checkRuang_(r);
      if (!roomAccess_(u, r) && !can_(u, 'suhu:' + r)) throw new Error(DENY);
      return db.getSuhu ? db.getSuhu(r, str_(args[1]), str_(args[2]), str_(args[3])) : null;
    }
    case 'listSuhu': {
      const r = str_(args[0]); checkRuang_(r);
      if (!roomAccess_(u, r) && !can_(u, 'suhu:' + r) && !can_(u, 'rekap')) throw new Error(DENY);
      return db.listSuhu ? db.listSuhu(r, str_(args[1]), str_(args[2])) : [];
    }
    case 'saveSuhu': {
      const p = args[0] || {};
      const r = str_(p.ruang); checkRuang_(r);
      if (!roomAccess_(u, r) && !can_(u, 'suhu:' + r)) throw new Error(DENY);
      if (!db.saveSuhu) throw new Error('Tabel suhu belum didukung pada adapter ini');
      const res = await db.saveSuhu(Object.assign({}, p, { updated_by: u.username, updated_at: new Date().toISOString() }));
      await logAct_(db, u, 'suhu:' + r, 'Simpan Suhu', str_(p.alat) + ' (' + str_(p.bulan) + '/' + str_(p.tahun) + ')', 0);
      return res;
    }
    case 'getAlatList': if (!(can_(u, 'imltd') || can_(u, 'data:komponen'))) throw new Error(DENY); return [];

    case 'getPetugas': return db.getPetugas();
    case 'addPetugas': {
      need_(u, 'petugas');
      const r = str_(args[0]);
      if (!['komponen', 'servis', 'kasir', 'qc'].includes(r)) throw new Error('Ruangan tidak valid');
      const nama = str_(args[1]); if (!nama) throw new Error('Nama petugas kosong');
      const cur = await db.getPetugas();
      if ((cur[r] || []).some(x => x.toLowerCase() === nama.toLowerCase())) throw new Error('Petugas sudah ada');
      await db.addPetugas(r, nama);
      return db.getPetugas();
    }
    case 'deletePetugas': {
      need_(u, 'petugas');
      const r = str_(args[0]);
      if (!['komponen', 'servis', 'kasir', 'qc'].includes(r)) throw new Error('Ruangan tidak valid');
      await db.deletePetugas(r, str_(args[1]));
      return db.getPetugas();
    }

    case 'getRS': return db.getRS();
    case 'addRS': {
      need_(u, 'rs'); const nama = str_(args[0]); if (!nama) throw new Error('Nama kosong');
      const cur = await db.getRS();
      if (cur.some(x => x.toLowerCase() === nama.toLowerCase())) throw new Error('Sudah ada di daftar');
      await db.addRS(nama);
      return db.getRS();
    }
    case 'deleteRS': need_(u, 'rs'); await db.deleteRS(str_(args[0])); return db.getRS();

    case 'getRSPasien': return db.getRSPasien();
    case 'addRSPasien': {
      need_(u, 'rs_pasien'); const nama = str_(args[0]); if (!nama) throw new Error('Nama kosong');
      const cur = await db.getRSPasien();
      if (cur.some(x => x.toLowerCase() === nama.toLowerCase())) throw new Error('Sudah ada di daftar');
      await db.addRSPasien(nama);
      return db.getRSPasien();
    }
    case 'deleteRSPasien': need_(u, 'rs_pasien'); await db.deleteRSPasien(str_(args[0])); return db.getRSPasien();

    case 'getKasie': return db.getKasie();
    case 'saveKasie': {
      need_(u, 'kasie');
      const k = str_(args[0] && args[0].komponen), sv = str_(args[0] && args[0].servis), kb = str_(args[0] && args[0].kabid), qc = str_(args[0] && args[0].qc);
      if (!k || !sv) throw new Error('Nama kedua Kasie wajib diisi');
      await db.saveKasie(k, sv, kb, qc);
      return { komponen: k, servis: sv, kabid: kb || 'Zulfikri, A.Md.AK., SKM', qc };
    }

    case 'listUsers': needAdmin_(u); return (await readUsers_(db)).map(pub_);
    case 'saveUser': needAdmin_(u); return saveUser_(db, args[0], u);
    case 'deleteUser': needAdmin_(u); return deleteUser_(db, args[0], u);

    case 'dbStatus': needAdmin_(u); return dbStatus_(req, true);
    case 'getStorage': need_(u, 'storage'); return db.getStorage();
    case 'setupDb': needAdmin_(u); return setupDb_(req, true);
    case 'saveVercelEnv': needAdmin_(u); return saveVercelEnv_(args[0]);
    case 'exportAllBackup': needAdmin_(u); return exportAllBackup_(db);
    case 'purgeBackupData': needAdmin_(u); return purgeBackupData_(db, args[0], args[1]);
    case 'listIntrusions': needAdmin_(u); return {
      logs: db.getIntrusions ? await db.getIntrusions() : [],
      lockedUsers: (await readUsers_(db)).filter(x => !x.aktif).map(pub_)
    };
    case 'unlockUser': {
      needAdmin_(u);
      const targetUser = normUser_(args[0]);
      const cur = (await readUsers_(db)).find(x => x.username === targetUser);
      if (!cur) throw new Error('Pengguna tidak ditemukan');
      await db.upsertUser({
        username: cur.username, nama: cur.nama, peran: cur.peran,
        hash: cur.hash, salt: cur.salt, menu: cur.menu.join(','), aktif: true
      });
      await db.clearFail(targetUser);
      return {
        logs: db.getIntrusions ? await db.getIntrusions() : [],
        lockedUsers: (await readUsers_(db)).filter(x => !x.aktif).map(pub_)
      };
    }
    case 'clearIntrusions': needAdmin_(u); if (db.clearIntrusions) await db.clearIntrusions(); return { ok: true };

    case 'getMySecurity': {
      const totp = await getTotpInfo_(db, u.username);
      const pks = await getPasskeys_(db, u.username);
      const cfg = await getSecCfg_(db);
      return {
        totpEnabled: totp.enabled,
        passkeys: pks.map(k => ({ id: k.id, label: k.label, createdAt: k.createdAt })),
        idleMinutes: cfg.idleMinutes
      };
    }
    case 'setupTotpStart': {
      const secret = genBase32Secret_(20);
      if (db.setSetting) await db.setSetting('totp:' + u.username, JSON.stringify({ secret, enabled: false }));
      const issuer = encodeURIComponent('UTD PMI Banda Aceh');
      const acct = encodeURIComponent(u.username);
      const otpauth = `otpauth://totp/${issuer}:${acct}?secret=${secret}&issuer=${issuer}`;
      return { secret, otpauth };
    }
    case 'setupTotpVerify': {
      const raw = db.getSetting ? await db.getSetting('totp:' + u.username) : '';
      let o = {};
      try { o = raw ? JSON.parse(raw) : {}; } catch (e) {}
      if (!o.secret) throw new Error('Silakan mulai setup 2FA terlebih dahulu.');
      if (!verifyTotp_(o.secret, args[0])) throw new Error('Kode 6 digit tidak sesuai. Pastikan jam HP Anda sinkron.');
      await db.setSetting('totp:' + u.username, JSON.stringify({ secret: o.secret, enabled: true }));
      return { ok: true };
    }
    case 'disableTotp': {
      if (db.setSetting) await db.setSetting('totp:' + u.username, JSON.stringify({ secret: '', enabled: false }));
      return { ok: true };
    }
    case 'webauthnRegOptions': {
      const chalId = crypto.randomBytes(16).toString('hex');
      const challenge = crypto.randomBytes(32).toString('base64url');
      const rawHost = str_(req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host));
      const host = (rawHost.split(',')[0].trim().split(':')[0]) || 'localhost';
      if (db.setSetting) {
        await db.setSetting('wa_chal:' + chalId, JSON.stringify({ challenge, username: u.username, rpId: host, exp: Date.now() + 300000 }));
      }
      const pks = await getPasskeys_(db, u.username);
      return {
        chalId,
        challenge,
        rp: { name: 'UTD PMI Banda Aceh', id: host },
        user: { id: Buffer.from(u.username, 'utf8').toString('base64url'), name: u.username, displayName: u.nama || u.username },
        excludeIds: pks.map(k => k.id)
      };
    }
    case 'webauthnRegVerify': {
      const p = args[0] || {};
      const chalRaw = db.getSetting ? await db.getSetting('wa_chal:' + str_(p.chalId)) : '';
      if (!chalRaw) throw new Error('Tantangan Passkey kedaluwarsa, silakan coba lagi.');
      let ch = {};
      try { ch = JSON.parse(chalRaw); } catch (e) {}
      if (!ch.challenge || ch.exp < Date.now() || ch.username !== u.username) throw new Error('Tantangan Passkey tidak valid.');
      await db.setSetting('wa_chal:' + str_(p.chalId), '');
      const cd = JSON.parse(Buffer.from(str_(p.clientDataJSON), 'base64url').toString('utf8'));
      if (cd.type !== 'webauthn.create' || cd.challenge !== ch.challenge) throw new Error('Verifikasi Passkey gagal.');
      const spkiB64 = str_(p.publicKeySpki);
      if (!spkiB64) throw new Error('Browser tidak mengirim public key Passkey.');
      const pks = await getPasskeys_(db, u.username);
      const id = str_(p.id);
      if (!pks.some(k => k.id === id)) {
        pks.push({ id, publicKeySpki: spkiB64, alg: Number(p.alg) || -7, label: str_(p.label) || 'Perangkat Ini', createdAt: todayISO_() });
        await db.setSetting('passkeys:' + u.username, JSON.stringify(pks));
      }
      return pks.map(k => ({ id: k.id, label: k.label, createdAt: k.createdAt }));
    }
    case 'deletePasskey': {
      const pks = (await getPasskeys_(db, u.username)).filter(k => k.id !== str_(args[0]));
      if (db.setSetting) await db.setSetting('passkeys:' + u.username, JSON.stringify(pks));
      return pks.map(k => ({ id: k.id, label: k.label, createdAt: k.createdAt }));
    }

    case 'listSessions': {
      needAdmin_(u);
      const nowSec = Math.floor(Date.now() / 1000);
      const rows = db.listSessions ? await db.listSessions(nowSec) : [];
      return rows.map(s => ({
        id: s.token,
        prefix: s.token.slice(0, 8) + '...',
        username: s.username,
        ip: s.ip || '-',
        device: s.device || '-',
        created_at: s.created_at || '-',
        expires_at: s.expires_at,
        isCurrent: s.token === token
      }));
    }
    case 'revokeSession': {
      needAdmin_(u);
      const targetTok = str_(args[0]);
      if (targetTok === token) throw new Error('Tidak bisa memutus sesi Anda sendiri di sini. Gunakan tombol Keluar.');
      await db.deleteSession(targetTok);
      return { ok: true };
    }
    case 'revokeAllOtherSessions': {
      needAdmin_(u);
      if (db.deleteOtherSessions) await db.deleteOtherSessions(token);
      return { ok: true };
    }
    case 'getSecurityCfg': {
      needAdmin_(u);
      return getSecCfg_(db);
    }
    case 'saveSecurityCfg': {
      needAdmin_(u);
      const p = args[0] || {};
      const next = {
        tgToken: str_(p.tgToken),
        tgChatId: str_(p.tgChatId),
        notifyFail: Boolean(p.notifyFail),
        notifyNewIp: Boolean(p.notifyNewIp),
        idleMinutes: Math.max(5, Math.min(240, Number(p.idleMinutes) || 30))
      };
      if (db.setSetting) await db.setSetting('security_cfg', JSON.stringify(next));
      return next;
    }
    case 'testTelegramAlert': {
      needAdmin_(u);
      const res = await sendTelegramAlert_(db, `✅ <b>Tes Notifikasi Keamanan</b>\nAplikasi Laporan Pelayanan Darah UTD PMI terhubung ke Telegram Admin (${todayISO_()}).`);
      if (!res.sent) throw new Error(res.reason || 'Gagal mengirim pesan Telegram');
      return { ok: true };
    }

    /* ===================== QC Produk Darah (High Security) ===================== */
    case 'qcGetSettings': {
      if (!canAnyQc_(u)) throw new Error(DENY);
      return getQcCfg_(db);
    }
    case 'qcSaveSettings': {
      need_(u, 'qc:pengaturan');
      const saved = await saveQcCfg_(db, args[0] || {});
      await logAct_(db, u, 'qc:pengaturan', 'Simpan Pengaturan QC', 'Standar ' + saved.standarHemolisis + '%', 0);
      return saved;
    }
    case 'qcGetAll': {
      if (!canAnyQc_(u)) throw new Error(DENY);
      const [mk, qc, cfg] = await Promise.all([
        db.readAll('qc_makroskopis').catch(() => []),
        db.readAll('qc_hemolisis').catch(() => []),
        getQcCfg_(db)
      ]);
      return { mk, qc, cfg };
    }
    case 'qcSaveMk': {
      const d = args[0] || {};
      const jenis = str_(d.jenis) || 'Utama';
      if (u.peran !== 'admin' && !can_(u, 'qc:makroskopis') && !can_(u, 'qc:mk_pertama') && !can_(u, 'qc:mk_akhir')) {
        throw new Error(DENY);
      }
      if (!str_(d.tanggal) || !str_(d.no_kantong) || !str_(d.komponen)) {
        throw new Error('Tanggal, No. Kantong, dan Komponen wajib diisi');
      }
      const cfg = await getQcCfg_(db);
      const komp = str_(d.komponen);
      const bj = Number(d.bj_komponen) > 0 ? Number(d.bj_komponen) : (cfg.komponenBj[komp] || 1.055);
      const berat = Number(d.penimbangan);
      const volMl = str_(d.volume_ml) !== '' ? str_(d.volume_ml) : ((!isNaN(berat) && berat > 0 && bj > 0) ? String(Math.round((berat / bj) * 10) / 10) : '');
      const existing = await db.readAll('qc_makroskopis').catch(() => []);
      const nkLow = str_(d.no_kantong).toLowerCase();
      if (existing.some(x => str_(x.no_kantong).toLowerCase() === nkLow)) {
        throw new Error(`No. Kantong "${str_(d.no_kantong)}" sudah terdata pada Makroskopis. Ubah melalui menu Data Pemeriksaan QC.`);
      }
      const noUrut = str_(d.no_urut) && str_(d.no_urut) !== 'Otomatis' ? str_(d.no_urut) : String(existing.length + 1);
      const row = {
        jenis,
        no_urut: noUrut,
        tanggal: str_(d.tanggal),
        komponen: komp,
        no_kantong: str_(d.no_kantong),
        jenis_kantong: str_(d.jenis_kantong),
        golda: str_(d.golda),
        rhesus: str_(d.rhesus),
        tgl_buat: str_(d.tgl_buat),
        tgl_exp: str_(d.tgl_exp),
        penimbangan: str_(d.penimbangan),
        volume_ml: volMl,
        bj_komponen: String(bj),
        warna_plasma: str_(d.warna_plasma),
        bocor_retak: str_(d.bocor_retak) || 'OK',
        bekuan_fibrin: str_(d.bekuan_fibrin) || 'OK',
        mean_timbang: '',
        keterangan: str_(d.keterangan),
        ket_tambahan: str_(d.ket_tambahan),
        hemolisis_mk: str_(d.hemolisis_mk) || 'Tidak Ada',
        mean_hem: '',
        pemeriksa: str_(d.pemeriksa),
        created_by: u.username,
        updated_at: new Date().toISOString()
      };
      const ids = await db.insertRows('qc_makroskopis', [row]);
      await logAct_(db, u, 'qc:makroskopis', 'Tambah Makroskopis', row.no_kantong + ' · ' + row.komponen, 1);
      return { id: ids[0], row };
    }
    case 'qcSaveHemolisis': {
      const d = args[0] || {};
      const jenis = str_(d.jenis) || 'Utama';
      if (u.peran !== 'admin' && !can_(u, 'qc:hemolisis') && !can_(u, 'qc:qc_pertama') && !can_(u, 'qc:qc_akhir')) {
        throw new Error(DENY);
      }
      if (!str_(d.tanggal) || !str_(d.no_kantong) || !str_(d.komponen)) {
        throw new Error('Tanggal, No. Kantong, dan Komponen wajib diisi');
      }
      const cfg = await getQcCfg_(db);
      const calc = calcHemolisis_(d.hb, d.hct, d.hb_low, cfg.standarHemolisis);
      if (!calc.nilai) throw new Error('Nilai Hb, Hct, dan Hb Low wajib diisi dengan angka valid (Hb > 0)');
      const existingHem = await db.readAll('qc_hemolisis').catch(() => []);
      const nkLow = str_(d.no_kantong).toLowerCase();
      if (existingHem.some(x => str_(x.no_kantong).toLowerCase() === nkLow)) {
        throw new Error(`No. Kantong "${str_(d.no_kantong)}" sudah terdata pada QC Hemolisis. Ubah melalui menu Data Pemeriksaan QC.`);
      }
      const row = {
        jenis,
        tanggal: str_(d.tanggal),
        no_kantong: str_(d.no_kantong),
        komponen: str_(d.komponen),
        tgl_buat: str_(d.tgl_buat),
        tgl_exp: str_(d.tgl_exp),
        hb: str_(d.hb),
        hct: str_(d.hct),
        hb_low: str_(d.hb_low),
        nilai_hemolisis: calc.nilai,
        standar: String(cfg.standarHemolisis),
        kesimpulan: calc.kesimpulan,
        created_by: u.username,
        updated_at: new Date().toISOString()
      };
      const ids = await db.insertRows('qc_hemolisis', [row]);
      await logAct_(db, u, 'qc:hemolisis', 'Tambah QC Hemolisis', row.no_kantong + ' · ' + calc.kesimpulan, 1);
      return { id: ids[0], row };
    }
    case 'qcUpdateMk': {
      need_(u, 'qc:data');
      const id = Number(args[0]);
      const d = args[1] || {};
      if (!id) throw new Error('ID tidak valid');
      const cfg = await getQcCfg_(db);
      const komp = str_(d.komponen);
      const bj = Number(d.bj_komponen) > 0 ? Number(d.bj_komponen) : (cfg.komponenBj[komp] || 1.055);
      const berat = Number(d.penimbangan);
      const volMl = str_(d.volume_ml) !== '' ? str_(d.volume_ml) : ((!isNaN(berat) && berat > 0 && bj > 0) ? String(Math.round((berat / bj) * 10) / 10) : '');
      const patch = {
        jenis: str_(d.jenis) || 'Utama',
        tanggal: str_(d.tanggal),
        komponen: komp,
        no_kantong: str_(d.no_kantong),
        jenis_kantong: str_(d.jenis_kantong),
        golda: str_(d.golda),
        rhesus: str_(d.rhesus),
        tgl_buat: str_(d.tgl_buat),
        tgl_exp: str_(d.tgl_exp),
        penimbangan: str_(d.penimbangan),
        volume_ml: volMl,
        bj_komponen: String(bj),
        warna_plasma: str_(d.warna_plasma),
        bocor_retak: str_(d.bocor_retak) || 'OK',
        bekuan_fibrin: str_(d.bekuan_fibrin) || 'OK',
        mean_timbang: '',
        keterangan: str_(d.keterangan),
        ket_tambahan: str_(d.ket_tambahan),
        hemolisis_mk: str_(d.hemolisis_mk),
        mean_hem: '',
        pemeriksa: str_(d.pemeriksa),
        updated_at: new Date().toISOString()
      };
      const ok = await db.updateById('qc_makroskopis', id, patch);
      if (!ok) throw new Error('Data makroskopis tidak ditemukan');
      await logAct_(db, u, 'qc:data', 'Ubah Makroskopis', 'ID #' + id + ' (' + patch.no_kantong + ')', 1);
      return true;
    }
    case 'qcUpdateHemolisis': {
      need_(u, 'qc:data');
      const id = Number(args[0]);
      const d = args[1] || {};
      if (!id) throw new Error('ID tidak valid');
      const cfg = await getQcCfg_(db);
      const calc = calcHemolisis_(d.hb, d.hct, d.hb_low, cfg.standarHemolisis);
      if (!calc.nilai) throw new Error('Nilai Hb, Hct, dan Hb Low wajib diisi dengan angka valid');
      const patch = {
        jenis: str_(d.jenis) === 'Akhir' ? 'Akhir' : 'Pertama',
        tanggal: str_(d.tanggal),
        no_kantong: str_(d.no_kantong),
        komponen: str_(d.komponen),
        tgl_buat: str_(d.tgl_buat),
        tgl_exp: str_(d.tgl_exp),
        hb: str_(d.hb),
        hct: str_(d.hct),
        hb_low: str_(d.hb_low),
        nilai_hemolisis: calc.nilai,
        standar: String(cfg.standarHemolisis),
        kesimpulan: calc.kesimpulan,
        updated_at: new Date().toISOString()
      };
      const ok = await db.updateById('qc_hemolisis', id, patch);
      if (!ok) throw new Error('Data QC hemolisis tidak ditemukan');
      await logAct_(db, u, 'qc:data', 'Ubah QC Hemolisis', 'ID #' + id + ' (' + patch.no_kantong + ')', 1);
      return true;
    }
    case 'qcDeleteMk': {
      need_(u, 'qc:data');
      const id = Number(args[0]);
      const ok = await db.deleteById('qc_makroskopis', id);
      if (!ok) throw new Error('Data makroskopis tidak ditemukan');
      await logAct_(db, u, 'qc:data', 'Hapus Makroskopis', 'ID #' + id, 0);
      return true;
    }
    case 'qcDeleteHemolisis': {
      need_(u, 'qc:data');
      const id = Number(args[0]);
      const ok = await db.deleteById('qc_hemolisis', id);
      if (!ok) throw new Error('Data QC hemolisis tidak ditemukan');
      await logAct_(db, u, 'qc:data', 'Hapus QC Hemolisis', 'ID #' + id, 0);
      return true;
    }
  }
  throw new Error('Fungsi tidak dikenal: ' + fn);
}

const BACKUP_TX_TABLES = [
  { key: 'imltd', label: 'IMLTD' },
  { key: 'komponen', label: 'Pengolahan Komponen' },
  { key: 'stok', label: 'Stok Darah' },
  { key: 'pasien', label: 'Pasien Servis' },
  { key: 'distribusi', label: 'Distribusi' },
  { key: 'terima', label: 'Terima UTD UDD' },
  { key: 'qc_makroskopis', label: 'QC Makroskopis' },
  { key: 'qc_hemolisis', label: 'QC Hemolisis' },
  { key: 'suhu', label: 'Pencatatan Suhu' },
  { key: 'activity_log', label: 'Log Aktivitas' }
];

async function exportAllBackup_(db) {
  const sheets = [];
  for (const k of ['imltd', 'komponen', 'stok', 'pasien', 'distribusi', 'terima', 'qc_makroskopis', 'qc_hemolisis']) {
    const cols = TABLES_COLS[k] || [];
    let rows = [];
    try { rows = await db.readAll(k); } catch (e) { rows = []; }
    const label = (BACKUP_TX_TABLES.find(x => x.key === k) || {}).label || k;
    sheets.push({
      key: k,
      label,
      headers: cols,
      rows: rows.map(r => cols.map(c => r[c] == null ? '' : String(r[c])))
    });
  }
  if (db.readAllSuhu) {
    try {
      const suhuRows = await db.readAllSuhu();
      const suhuCols = ['id', 'ruang', 'alat', 'merk', 'bulan', 'tahun', 'optimum', 'data_json', 'updated_by', 'updated_at'];
      sheets.push({
        key: 'suhu',
        label: 'Pencatatan Suhu',
        headers: suhuCols,
        rows: suhuRows.map(r => suhuCols.map(c => r[c] == null ? '' : String(r[c])))
      });
    } catch (e) {}
  }
  if (db.getActivities) {
    try {
      const actRows = await db.getActivities();
      const actCols = ['id', 'tanggal', 'jam', 'username', 'nama', 'form', 'aksi', 'ruang', 'info', 'jumlah'];
      sheets.push({
        key: 'activity_log',
        label: 'Log Aktivitas',
        headers: actCols,
        rows: (actRows || []).map(r => actCols.map(c => r[c] == null ? '' : String(r[c])))
      });
    } catch (e) {}
  }
  try {
    const pt = await db.getPetugas();
    const ptRows = [];
    ['komponen', 'servis', 'kasir'].forEach(r => (pt[r] || []).forEach(n => ptRows.push([r, n])));
    sheets.push({ key: 'petugas', label: 'Master Petugas', headers: ['ruang', 'nama'], rows: ptRows });
  } catch (e) {}
  try {
    const rs = await db.getRS();
    sheets.push({ key: 'rs', label: 'Master RS Distribusi', headers: ['nama'], rows: (rs || []).map(n => [n]) });
  } catch (e) {}
  try {
    if (db.getRSPasien) {
      const rsp = await db.getRSPasien();
      sheets.push({ key: 'rs_pasien', label: 'Master RS Non Droping', headers: ['nama'], rows: (rsp || []).map(n => [n]) });
    }
  } catch (e) {}
  try {
    const ks = await db.getKasie();
    sheets.push({
      key: 'kasie',
      label: 'Master Kasie & Kabid',
      headers: ['ruang', 'nama'],
      rows: Object.keys(ks || {}).map(k => [k, ks[k] || ''])
    });
  } catch (e) {}
  return {
    provider: db.provider || 'database',
    exportedAt: new Date().toISOString(),
    sheets
  };
}

async function purgeBackupData_(db, tableKeys, confirmText) {
  if (str_(confirmText).toUpperCase() !== 'HAPUS DATA') {
    throw new Error('Konfirmasi tidak sesuai. Ketik HAPUS DATA untuk melanjutkan.');
  }
  const allowed = BACKUP_TX_TABLES.map(x => x.key);
  const targets = (Array.isArray(tableKeys) ? tableKeys : []).filter(k => allowed.includes(k));
  if (!targets.length) throw new Error('Pilih minimal 1 tabel data untuk dihapus.');
  const purged = [];
  let totalDeleted = 0;
  for (const k of targets) {
    let deleted = 0;
    try {
      if (db.clearTable) deleted = await db.clearTable(k);
    } catch (e) {}
    const label = (BACKUP_TX_TABLES.find(x => x.key === k) || {}).label || k;
    purged.push({ key: k, label, deleted });
    totalDeleted += Number(deleted || 0);
  }
  if (db.vacuum) {
    try { await db.vacuum(); } catch (e) {}
  }
  return { purged, totalDeleted };
}

/* ===================== HTTP Handler Vercel ===================== */
module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body || {};

  try {
    const { action, token, fn, args } = body;
    const hasEnv = Boolean(getEnvCfg_());

    if (action === 'authState') {
      try {
        const { adapter, fromEnv } = resolveAdapter_(req, false);
        await adapter.ensureSchema(false);
        const users = await readUsers_(adapter);
        return res.status(200).json({ ok: true, data: { needsDb: false, needsSetup: users.length === 0, fromEnv } });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        return res.status(200).json({ ok: true, data: { needsDb: true, needsSetup: false, fromEnv: hasEnv, dbError: msg === 'DB_NOT_CONFIGURED' ? '' : msg } });
      }
    }

    // Endpoint setupDb / saveVercelEnv tanpa token HANYA diizinkan saat server belum punya Env Var
    if (action === 'setupDb') {
      if (hasEnv) throw new Error('Server sudah dikonfigurasi. Silakan masuk sebagai admin.');
      return res.status(200).json({ ok: true, data: await setupDb_(req, false) });
    }
    if (action === 'saveVercelEnv') {
      if (hasEnv) throw new Error('Server sudah dikonfigurasi. Silakan masuk sebagai admin untuk mengubah.');
      return res.status(200).json({ ok: true, data: await saveVercelEnv_(args && args[0]) });
    }

    const { adapter } = resolveAdapter_(req, false);
    await adapter.ensureSchema(false);

    if (action === 'setupAdmin') return res.status(200).json({ ok: true, data: await setupAdmin_(adapter, args[0], args[1], args[2]) });
    if (action === 'login') return res.status(200).json({ ok: true, data: await login_(adapter, args[0], args[1], req, args[2], args[3]) });
    if (action === 'webauthnAuthOptions') return res.status(200).json({ ok: true, data: await webauthnAuthOptions_(adapter, args && args[0], req) });
    if (action === 'webauthnAuthVerify') return res.status(200).json({ ok: true, data: await webauthnAuthVerify_(adapter, args && args[0], req) });
    if (action === 'api') return res.status(200).json({ ok: true, data: await dispatchApi_(req, adapter, token, fn, args) });

    throw new Error('Action tidak dikenal');
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return res.status(200).json({ ok: false, error: msg });
  }
};



async function webauthnAuthOptions_(db, username, req) {
  const uname = normUser_(username);
  let allowIds = [];
  if (uname) {
    const u = (await readUsers_(db)).find(x => x.username === uname);
    if (!u || !u.aktif) throw new Error('Akun tidak ditemukan atau sedang dikunci.');
    const pks = await getPasskeys_(db, uname);
    if (!pks.length) throw new Error('Akun ini belum mendaftarkan Passkey (Sidik Jari / Face ID).');
    allowIds = pks.map(k => k.id);
  } else {
    const activeUsers = (await readUsers_(db)).filter(x => x.aktif);
    for (const u of activeUsers) {
      const pks = await getPasskeys_(db, u.username);
      pks.forEach(k => { if (k && k.id) allowIds.push(k.id); });
    }
    if (!allowIds.length) throw new Error('Belum ada akun yang mendaftarkan Passkey (Sidik Jari / Face ID). Masuk dengan sandi dulu lalu daftar di menu Keamanan Akun.');
  }
  const chalId = crypto.randomBytes(16).toString('hex');
  const challenge = crypto.randomBytes(32).toString('base64url');
  const rawHost = str_(req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host));
  const host = (rawHost.split(',')[0].trim().split(':')[0]) || 'localhost';
  if (db.setSetting) {
    await db.setSetting('wa_chal:' + chalId, JSON.stringify({ challenge, username: uname || '', rpId: host, exp: Date.now() + 300000 }));
  }
  return { chalId, challenge, rpId: host, allowIds };
}

async function webauthnAuthVerify_(db, p, req) {
  p = p || {};
  applyDeviceGeo_(reqClientInfo_(req), p.geo);
  const chalRaw = db.getSetting ? await db.getSetting('wa_chal:' + str_(p.chalId)) : '';
  if (!chalRaw) throw new Error('Tantangan Passkey kedaluwarsa, silakan coba lagi.');
  let ch = {};
  try { ch = JSON.parse(chalRaw); } catch (e) {}
  if (!ch.challenge || ch.exp < Date.now()) throw new Error('Tantangan Passkey tidak valid.');
  await db.setSetting('wa_chal:' + str_(p.chalId), '');

  const users = await readUsers_(db);
  const normId = s => str_(s).replace(/=+$/g, '');
  const credId = normId(p.id);
  let u = null, cred = null;
  if (ch.username) {
    u = users.find(x => x.username === ch.username);
    if (u) cred = (await getPasskeys_(db, u.username)).find(k => normId(k.id) === credId);
  } else {
    const uh = str_(p.userHandle) ? Buffer.from(str_(p.userHandle), 'base64url').toString('utf8') : '';
    if (uh) {
      const cand = users.find(x => x.username === uh);
      if (cand) {
        const hit = (await getPasskeys_(db, cand.username)).find(k => normId(k.id) === credId);
        if (hit) { u = cand; cred = hit; }
      }
    }
    if (!u) {
      for (const cand of users) {
        const hit = (await getPasskeys_(db, cand.username)).find(k => normId(k.id) === credId);
        if (hit) { u = cand; cred = hit; break; }
      }
    }
  }
  if (!u || !u.aktif) throw new Error('Akun tidak aktif atau terkunci.');
  if (!cred) throw new Error('Passkey tidak terdaftar di sistem.');

  const cdBuf = Buffer.from(str_(p.clientDataJSON), 'base64url');
  const cd = JSON.parse(cdBuf.toString('utf8'));
  if (cd.type !== 'webauthn.get' || cd.challenge !== ch.challenge) throw new Error('Verifikasi Passkey gagal.');

  const authDataBuf = Buffer.from(str_(p.authenticatorData), 'base64url');
  const sigBuf = Buffer.from(str_(p.signature), 'base64url');
  const spkiBuf = Buffer.from(cred.publicKeySpki, 'base64url');
  const pubKey = crypto.createPublicKey({ key: spkiBuf, format: 'der', type: 'spki' });
  const signedData = Buffer.concat([authDataBuf, crypto.createHash('sha256').update(cdBuf).digest()]);
  const ok = crypto.verify('sha256', signedData, pubKey, sigBuf);
  if (!ok) throw new Error('Tanda tangan biometrik Passkey tidak valid.');

  await db.clearFail(u.username);
  const cfg = await getSecCfg_(db);
  return { token: await newSession_(db, u, req), me: pub_(u), idleMinutes: cfg.idleMinutes };
}

async function logAct_(db, u, formKey, aksi, info, jumlah) {
  if (!db.addActivity || !u) return;
  try {
    const now = new Date();
    const jam = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now);
    const FORM_NAME = {
      imltd: 'Uji Saring IMLTD',
      komponen: 'Pengolahan Komponen',
      stok: 'Stok Darah',
      pasien: 'Pasien Servis',
      distribusi: 'Distribusi Darah',
      terima: 'Terima Droping'
    };
    await db.addActivity({
      tanggal: todayISO_(),
      jam,
      username: u.username,
      nama: u.nama || u.username,
      form: FORM_NAME[formKey] || formKey,
      aksi,
      ruang: ROOM_OF[formKey] || '',
      info: str_(info),
      jumlah: n_(jumlah)
    });
  } catch (e) {}
}

async function getKinerja_(db, from, to) {
  const today = todayISO_();
  const ym = today.slice(0, 7);
  const fDate = from !== undefined ? String(from).trim() : ym + '-01';
  const tDate = to !== undefined ? String(to).trim() : today;

  let userList = [];
  try {
    userList = await readUsers_(db);
  } catch (e) { userList = []; }

  let petugasObj = { komponen: [], servis: [] };
  try {
    petugasObj = await db.getPetugas();
  } catch (e) {}

  let actRows = [];
  try {
    const allAct = db.getActivities ? await db.getActivities() : [];
    actRows = (allAct || []).filter(r => {
      const t = String(r.tanggal || '');
      return (!fDate || t >= fDate) && (!tDate || t <= tDate);
    });
  } catch (e) { actRows = []; }

  const TABLES = ['pasien', 'imltd', 'komponen', 'stok', 'distribusi', 'terima'];
  const data = {};
  for (const k of TABLES) {
    try {
      const allRows = await db.readAll(k);
      data[k] = (allRows || []).filter(r => {
        const t = String(r.tanggal || '');
        return (!fDate || t >= fDate) && (!tDate || t <= tDate);
      });
    } catch (e) { data[k] = []; }
  }

  /* 1. Petugas Ruang Pasien Servis & Distribusi */
  const servisMap = {};
  const initServis = (nama, terdaftar) => {
    const clean = str_(nama);
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (!servisMap[key]) {
      servisMap[key] = {
        nama: clean,
        terdaftar: Boolean(terdaftar),
        pasienCount: 0, pasienBags: 0,
        distribusiCount: 0, distribusiBags: 0,
        terimaCount: 0, terimaBags: 0,
        totalForms: 0, totalBags: 0,
        lastActivityDate: '', lastActivityDesc: ''
      };
    }
    return servisMap[key];
  };
  (petugasObj.servis || []).forEach(n => initServis(n, true));
  (petugasObj.kasir || []).forEach(n => initServis(n, true));

  const pasienGrouped = {};
  (data.pasien || []).forEach(r => {
    const p = initServis(r.petugasServis || r.kasir || r.petugas, false);
    if (!p) return;
    const regKey = (r.noregutd || ('ID_' + r.id)) + '_' + (r.tanggal || '');
    if (!pasienGrouped[regKey]) {
      pasienGrouped[regKey] = true;
      p.pasienCount++;
      p.totalForms++;
    }
    const b = n_(r.jumlah) || 1;
    p.pasienBags += b;
    p.totalBags += b;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Pasien: ' + (r.nama || r.noregutd || '-');
    }
  });
  (data.distribusi || []).forEach(r => {
    const p = initServis(r.petugas, false);
    if (!p) return;
    p.distribusiCount++;
    p.totalForms++;
    const b = n_(r.jumlah) || 1;
    p.distribusiBags += b;
    p.totalBags += b;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Distribusi ke ' + (r.rs || '-');
    }
  });
  (data.terima || []).forEach(r => {
    const p = initServis(r.petugas, false);
    if (!p) return;
    p.terimaCount++;
    p.totalForms++;
    const b = n_(r.jumlah) || 1;
    p.terimaBags += b;
    p.totalBags += b;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Terima dari ' + (r.rs || '-');
    }
  });
  const petugasServis = Object.values(servisMap).sort((a, b) => (b.totalForms - a.totalForms) || (b.totalBags - a.totalBags) || a.nama.localeCompare(b.nama));

  /* 2. Petugas Ruang IMLTD & Komponen */
  const kompMap = {};
  const initKomp = (nama, terdaftar) => {
    const clean = str_(nama);
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (!kompMap[key]) {
      kompMap[key] = {
        nama: clean,
        terdaftar: Boolean(terdaftar),
        imltdCount: 0, imltdBags: 0,
        komponenCount: 0, komponenBags: 0,
        stokCount: 0,
        totalForms: 0, totalBags: 0,
        lastActivityDate: '', lastActivityDesc: ''
      };
    }
    return kompMap[key];
  };
  (petugasObj.komponen || []).forEach(n => initKomp(n, true));

  (data.imltd || []).forEach(r => {
    const p = initKomp(r.petugas, false);
    if (!p) return;
    p.imltdCount++;
    p.totalForms++;
    const b = (n_(r.gedung) + n_(r.mu)) || 0;
    p.imltdBags += b;
    p.totalBags += b;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Uji saring IMLTD (' + b + ' ktg)';
    }
  });
  (data.komponen || []).forEach(r => {
    const p = initKomp(r.petugas, false);
    if (!p) return;
    p.komponenCount++;
    p.totalForms++;
    const b = n_(r.jumlah) || 1;
    p.komponenBags += b;
    p.totalBags += b;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Olah ' + (r.komponen || 'komponen') + ' (' + b + ' unit)';
    }
  });
  (data.stok || []).forEach(r => {
    const p = initKomp(r.petugas, false);
    if (!p) return;
    p.stokCount++;
    p.totalForms++;
    if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) {
      p.lastActivityDate = r.tanggal;
      p.lastActivityDesc = 'Catat Stok Sif ' + (r.sift || '-');
    }
  });
  const petugasKomponen = Object.values(kompMap).sort((a, b) => (b.totalForms - a.totalForms) || (b.totalBags - a.totalBags) || a.nama.localeCompare(b.nama));

  /* 3. Pengguna (Pemegang Akun Login) & Aktivitas Saat Login */
  const akunMap = {};
  userList.forEach(u => {
    const uname = str_(u.username).toLowerCase();
    akunMap[uname] = {
      username: u.username,
      nama: u.nama || u.username,
      peran: u.peran,
      aktif: u.aktif,
      tambahCount: 0,
      ubahCount: 0,
      hapusCount: 0,
      totalAksi: 0,
      totalJumlah: 0,
      lastActivityDate: '',
      lastActivityTime: '',
      lastActivityDesc: '',
      logs: []
    };
  });

  actRows.forEach(a => {
    const uname = str_(a.username).toLowerCase();
    if (!akunMap[uname]) {
      akunMap[uname] = {
        username: a.username,
        nama: a.nama || a.username,
        peran: 'user',
        aktif: true,
        tambahCount: 0,
        ubahCount: 0,
        hapusCount: 0,
        totalAksi: 0,
        totalJumlah: 0,
        lastActivityDate: '',
        lastActivityTime: '',
        lastActivityDesc: '',
        logs: []
      };
    }
    const entry = akunMap[uname];
    if (a.aksi === 'Tambah Data') entry.tambahCount++;
    else if (a.aksi === 'Ubah Data') entry.ubahCount++;
    else if (a.aksi === 'Hapus Data') entry.hapusCount++;
    entry.totalAksi++;
    entry.totalJumlah += n_(a.jumlah);
    if (!entry.lastActivityDate || a.tanggal > entry.lastActivityDate) {
      entry.lastActivityDate = a.tanggal;
      entry.lastActivityTime = a.jam || '';
      entry.lastActivityDesc = a.aksi + ' ' + a.form + (a.info ? ' - ' + a.info : '');
    }
    if (entry.logs.length < 50) {
      entry.logs.push(a);
    }
  });

  const pengguna = Object.values(akunMap).sort((a, b) => (b.totalAksi - a.totalAksi) || a.nama.localeCompare(b.nama));

  /* 4. Petugas Ruang QC Produk Darah */
  const qcMap = {};
  (petugasObj.qc || []).forEach(n => {
    qcMap[n.toLowerCase()] = { nama: n, mkPertamaCount: 0, mkAkhirCount: 0, hemCount: 0, totalForms: 0, lastActivityDate: '' };
  });
  const pickQc = nm => {
    const clean = str_(nm) || 'Petugas QC';
    const k = clean.toLowerCase();
    if (!qcMap[k]) qcMap[k] = { nama: clean, mkPertamaCount: 0, mkAkhirCount: 0, hemCount: 0, totalForms: 0, lastActivityDate: '' };
    return qcMap[k];
  };
  try {
    const mkRows = (await db.readAll('qc_makroskopis')).filter(r => (!fDate || str_(r.tanggal) >= fDate) && (!tDate || str_(r.tanggal) <= tDate));
    mkRows.forEach(r => {
      const p = pickQc(r.pemeriksa || r.created_by);
      if (r.jenis === 'Akhir') p.mkAkhirCount++; else p.mkPertamaCount++;
      p.totalForms++;
      if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) p.lastActivityDate = r.tanggal;
    });
  } catch (e) {}
  try {
    const hemRows = (await db.readAll('qc_hemolisis')).filter(r => (!fDate || str_(r.tanggal) >= fDate) && (!tDate || str_(r.tanggal) <= tDate));
    hemRows.forEach(r => {
      const p = pickQc(r.created_by);
      p.hemCount++;
      p.totalForms++;
      if (!p.lastActivityDate || r.tanggal > p.lastActivityDate) p.lastActivityDate = r.tanggal;
    });
  } catch (e) {}
  const petugasQc = Object.values(qcMap).sort((a, b) => (b.totalForms - a.totalForms) || a.nama.localeCompare(b.nama));

  return {
    from: fDate,
    to: tDate,
    petugasServis,
    petugasKomponen,
    petugasQc,
    pengguna
  };
}
