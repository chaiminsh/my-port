// store.js — อ่าน/เขียนข้อมูลของแต่ละ user ใน localStorage ของเครื่อง
// ถ้าวันหน้าจะย้ายไป cloud ให้เปลี่ยนเฉพาะไฟล์นี้

const DATA_PREFIX = 'myport:data:';

// แผนงบในแท็บวิเคราะห์: งบ (บาท), ขอบเขต ('all' หรือ id กลุ่ม), วิธีแบ่ง, ไม่ใส่เงินตัว 'ควรพิจารณา'
export const defaultPlan = () => ({ budget: 0, scope: 'all', method: 'equal', excludeReview: false });

export function emptyData() {
  return { version: 1, groups: [], stocks: [], purchases: [], drafts: {}, checks: {}, plan: defaultPlan(), scoreLog: {}, lastExport: null };
}

export function uid(prefix = 'id') {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const isDate = (d) => typeof d === 'string' && !Number.isNaN(Date.parse(d));

// id ต้องเป็นตัวอักษร/ตัวเลข/_/- เท่านั้น — กัน id แปลกปลอมจากไฟล์นำเข้า (XSS / selector พัง)
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const isMonthKey = (m) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);

// ทำความสะอาดข้อมูลทุกครั้งที่โหลด/นำเข้า — กันไฟล์เสียหรือไฟล์แปลกปลอม
export function normalize(d) {
  const out = emptyData();
  if (!d || typeof d !== 'object') return out;

  // กลุ่ม: id ไม่ถูกรูปแบบหรือซ้ำ → ตั้ง id ใหม่ และจำไว้เพื่อโยงหุ้นให้ถูก
  const gmap = new Map();
  const groups = Array.isArray(d.groups) ? d.groups : [];
  for (const [i, g] of groups.entries()) {
    if (!g || typeof g !== 'object' || !g.name) continue;
    const oldId = String(g.id ?? '');
    if (gmap.has(oldId)) continue; // id ซ้ำ → ใช้ตัวแรก
    const id = ID_RE.test(oldId) ? oldId : uid('g');
    gmap.set(oldId, id);
    out.groups.push({
      id,
      name: String(g.name).slice(0, 40),
      color: isColor(g.color) ? g.color : '#9a9aa3',
      target: num(g.target),
      order: Number.isFinite(g.order) ? g.order : i,
    });
  }

  const smap = new Map();
  const stocks = Array.isArray(d.stocks) ? d.stocks : [];
  for (const [i, s] of stocks.entries()) {
    if (!s || typeof s !== 'object') continue;
    const oldId = String(s.id ?? '');
    const groupId = gmap.get(String(s.groupId ?? ''));
    if (!groupId || smap.has(oldId)) continue;
    const id = ID_RE.test(oldId) ? oldId : uid('s');
    smap.set(oldId, id);
    out.stocks.push({
      id,
      groupId,
      symbol: String(s.symbol || '?').toUpperCase().slice(0, 12),
      description: String(s.description || '').slice(0, 80),
      perRound: num(s.perRound),
      opening: num(s.opening),
      order: Number.isFinite(s.order) ? s.order : i,
    });
  }

  const pids = new Set();
  const purchases = Array.isArray(d.purchases) ? d.purchases : [];
  for (const p of purchases) {
    if (!p || typeof p !== 'object') continue;
    const stockId = smap.get(String(p.stockId ?? ''));
    if (!stockId || !(num(p.amount) > 0) || !isDate(p.date)) continue;
    let id = String(p.id ?? '');
    if (!ID_RE.test(id) || pids.has(id)) id = uid('p');
    pids.add(id);
    const roundId = String(p.roundId ?? '');
    out.purchases.push({
      id,
      stockId,
      roundId: ID_RE.test(roundId) ? roundId : null,
      date: new Date(p.date).toISOString(),
      amount: num(p.amount),
    });
  }

  // drafts = { stockId: { v: จำนวนเงิน, mk: 'YYYY-MM' } } — ใช้ได้เฉพาะเดือนที่พิมพ์
  if (d.drafts && typeof d.drafts === 'object') {
    for (const [k, dv] of Object.entries(d.drafts)) {
      const sid = smap.get(k);
      if (!sid || !dv || typeof dv !== 'object') continue;
      const v = Number(dv.v);
      if (Number.isFinite(v) && v >= 0 && isMonthKey(dv.mk)) out.drafts[sid] = { v: Math.round(v * 100) / 100, mk: dv.mk };
    }
  }
  // checks = { stockId: 'YYYY-MM' } — หุ้นที่ผู้ใช้ติ๊กไว้ว่าจะบันทึกซื้อในเดือนนั้น (ยังไม่กดบันทึก)
  if (d.checks && typeof d.checks === 'object') {
    for (const [k, mk] of Object.entries(d.checks)) {
      const sid = smap.get(k);
      if (sid && isMonthKey(mk)) out.checks[sid] = mk;
    }
  }
  if (d.plan && typeof d.plan === 'object') {
    const scope = d.plan.scope === 'all' ? 'all' : gmap.get(String(d.plan.scope ?? '')) || 'all';
    out.plan = { budget: num(d.plan.budget), scope, method: ['score', 'balance'].includes(d.plan.method) ? d.plan.method : 'equal', excludeReview: d.plan.excludeReview === true };
  }
  // scoreLog = { SYMBOL: [[วัน, คะแนน], ...] } — ประวัติคะแนนวิเคราะห์ วันละ 1 ค่า (เก็บ 180 วัน)
  if (d.scoreLog && typeof d.scoreLog === 'object') {
    for (const [k, arr] of Object.entries(d.scoreLog)) {
      if (k.length < 1 || k.length > 16 || !Array.isArray(arr)) continue;
      const clean = arr.filter((e) => Array.isArray(e) && Number.isInteger(e[0]) && Number.isFinite(e[1]) && e[1] >= 0 && e[1] <= 100).slice(-180).map((e) => [e[0], Math.round(e[1])]);
      if (clean.length) out.scoreLog[k] = clean;
    }
  }
  out.lastExport = isDate(d.lastExport) ? d.lastExport : null;
  return out;
}

export function load(userId) {
  try {
    const raw = localStorage.getItem(DATA_PREFIX + userId);
    return raw ? normalize(JSON.parse(raw)) : emptyData();
  } catch (e) {
    console.error('load failed', e);
    return emptyData();
  }
}

export function save(userId, data) {
  localStorage.setItem(DATA_PREFIX + userId, JSON.stringify(data));
}

export function remove(userId) {
  localStorage.removeItem(DATA_PREFIX + userId);
}

// อ่านไฟล์สำรอง — รับได้ทั้งไฟล์ของแอป ({app:'my-port', username, account?, data}) และข้อมูลดิบ
// คืนค่า { username|null, account|null, exportedAt|null, data }
export function parseBackup(obj) {
  const wrapped = obj && obj.app === 'my-port' && obj.data;
  const d = wrapped ? obj.data : obj;
  if (!d || typeof d !== 'object' || !Array.isArray(d.groups) || !Array.isArray(d.stocks)) {
    throw new Error('ไฟล์นี้ไม่ใช่ข้อมูลของ My-Port');
  }
  const username = wrapped && typeof obj.username === 'string' ? obj.username.trim().toLowerCase() : null;
  const a = wrapped ? obj.account : null;
  const account =
    a && typeof a.salt === 'string' && /^[0-9a-f]{32}$/.test(a.salt) && typeof a.hash === 'string' && /^[0-9a-f]{64}$/.test(a.hash)
      ? { salt: a.salt, hash: a.hash, createdAt: isDate(a.createdAt) ? a.createdAt : new Date().toISOString() }
      : null;
  return { username, account, exportedAt: wrapped && isDate(obj.exportedAt) ? obj.exportedAt : null, data: normalize(d) };
}

// ไฟล์สำรอง = user (username + รหัสผ่านแบบ hash) + ข้อมูลทั้งหมด
export function buildExport(user, data) {
  return {
    app: 'my-port',
    format: 2,
    exportedAt: new Date().toISOString(),
    username: user.username,
    account: { salt: user.salt, hash: user.hash, createdAt: user.createdAt },
    data,
  };
}

/* ---------- รหัสสำรอง (ข้อความสั้น คัดลอก/วางได้ ใส่ในไฟล์ .txt ได้) ----------
   MYPORT1:<base64 ของ JSON ที่บีบอัด gzip>  ·  MYPORT0:<base64 ของ JSON> (เครื่องที่ไม่รองรับการบีบอัด) */
const b64encode = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const b64decode = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const streamBytes = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

export async function encodeBackup(obj) {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream !== 'undefined') {
    try {
      return 'MYPORT1:' + b64encode(await streamBytes(raw, new CompressionStream('gzip')));
    } catch { /* ใช้แบบไม่บีบอัด */ }
  }
  return 'MYPORT0:' + b64encode(raw);
}

// รับข้อความอะไรก็ได้ที่มีรหัสสำรองอยู่ข้างใน (มีข้อความอื่นปน/ขึ้นบรรทัดใหม่ก็ได้) หรือ JSON แบบเดิม
export async function decodeBackup(text) {
  const t = String(text || '');
  const m = t.replace(/\s+/g, '').match(/MYPORT([01]):([A-Za-z0-9+/=]+)/);
  if (m) {
    let bytes;
    try {
      bytes = b64decode(m[2]);
    } catch {
      throw new Error('รหัสสำรองไม่ครบหรือถูกแก้ไข');
    }
    if (m[1] === '1') {
      if (typeof DecompressionStream === 'undefined') throw new Error('เครื่องนี้ไม่รองรับรหัสแบบบีบอัด — อัปเดตเบราว์เซอร์ก่อน');
      try {
        bytes = await streamBytes(bytes, new DecompressionStream('gzip'));
      } catch {
        throw new Error('รหัสสำรองไม่ครบหรือถูกแก้ไข');
      }
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i >= 0 && j > i) return JSON.parse(t.slice(i, j + 1));
  throw new Error('ไม่พบข้อมูลสำรองในข้อความนี้');
}

/* ---------- จุดกู้คืนอัตโนมัติ (เก็บในเครื่อง ก่อนการลบ/นำเข้า) ---------- */
const SNAP_PREFIX = 'myport:snap:';
const SNAP_MAX = 10;

export function listSnapshots(userId) {
  try {
    const v = JSON.parse(localStorage.getItem(SNAP_PREFIX + userId));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function snapshot(userId, data, reason) {
  if (!data || (!data.groups.length && !data.stocks.length)) return; // ไม่เก็บข้อมูลว่าง
  const list = listSnapshots(userId);
  list.unshift({ id: uid('snap'), at: new Date().toISOString(), reason: String(reason).slice(0, 80), data });
  try {
    localStorage.setItem(SNAP_PREFIX + userId, JSON.stringify(list.slice(0, SNAP_MAX)));
  } catch (e) {
    // พื้นที่เต็ม → เก็บแค่ 3 จุดล่าสุด
    try { localStorage.setItem(SNAP_PREFIX + userId, JSON.stringify(list.slice(0, 3))); } catch { /* ignore */ }
  }
}

export function removeSnapshots(userId) {
  localStorage.removeItem(SNAP_PREFIX + userId);
}

// ขอให้เบราว์เซอร์เก็บข้อมูลถาวร (ลดโอกาสถูกล้างอัตโนมัติ)
export async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* ignore */ }
  return false;
}
