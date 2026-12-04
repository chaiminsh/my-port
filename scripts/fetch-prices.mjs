// ดึงราคาหุ้น / ทอง / ค่าเงิน จาก Yahoo Finance (ไม่ต้องใช้ API key) แล้วเขียนไฟล์ข้อมูลให้แอป
// รันโดย GitHub Actions (หรือรันเอง: node scripts/fetch-prices.mjs)
//
// ไฟล์ที่ได้:
//   data/prices.json   ราคาปิดรายสัปดาห์ 5 ปี + ราคาล่าสุด/ปิดวันก่อน ของทุกตัว (ใช้กับกราฟย่อ/กราฟรายสัปดาห์)
//   data/s/<SYM>.json  รายวัน ~1 ปี + รายเดือนย้อนหลังสูงสุด 30 ปี (โหลดเมื่อเปิดกราฟรายวัน/รายเดือน)
//   data/watch.json    สรุปหุ้นน่าสนใจแยกหมวด (แท็บ "หุ้นน่าสนใจ" — แสดงเฉพาะตอนต่อเน็ต)
// ทองไทย (TH-GOLD) = ทองโลก (USD/ออนซ์) × USD/THB × 0.472954 (บาททองคำ 15.244 กรัม, 96.5%) — เป็นค่าประมาณ
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(root, 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => Math.round(n * 100) / 100;
const GOLD_BAHT_FACTOR = (15.244 / 31.1034768) * 0.965; // ≈ 0.472954
const NAMES = {
  'GC=F': 'ทองคำโลก (USD/ออนซ์)',
  'THB=X': 'ดอลลาร์สหรัฐ (USD/THB)',
  'TH-GOLD': 'ทองคำแท่งไทย 96.5% (ประมาณ)',
  'BTC-USD': 'บิตคอยน์ (BTC/USD)',
  'BTC-THB': 'บิตคอยน์ (BTC/THB · Bitkub)',
};
// ตัวที่คำนวณเป็นเงินบาทเอง: id → [ตัวตั้ง (USD), ตัวคูณ] — × USD/THB × ตัวคูณ
const SYNTH = { 'TH-GOLD': ['GC=F', null], 'BTC-THB': ['BTC-USD', 1] };

// วันที่ของแท่งราคา ตามเวลาของตลาดนั้น (ไม่ใช่ UTC) — เช่น USD/THB เปิดแท่ง 00:00 เวลาลอนดอน
// ซึ่งช่วงหน้าร้อนคือ 23:00 UTC ของวันก่อน → ถ้าใช้ UTC วันที่จะเลื่อนไป 1 วัน
function dayInZone(timeZone) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return (sec) => {
    const [y, m, d] = fmt.format(new Date(sec * 1000)).split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  };
}

async function chart(sym, range, interval) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=${range}&interval=${interval}&includePrePost=false`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (my-port price updater)' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r) throw new Error(json?.chart?.error?.description || 'no result');
      if (interval === '1mo' && r.meta?.dataGranularity && r.meta.dataGranularity !== '1mo') throw new Error('granularity ' + r.meta.dataGranularity);
      const ts = r.timestamp || [];
      const closes = r.indicators?.quote?.[0]?.close || [];
      const toDay = dayInZone(r.meta?.exchangeTimezoneName);
      const pts = [];
      for (let i = 0; i < ts.length; i++) {
        const c = closes[i];
        if (c != null && Number.isFinite(c)) pts.push(interval.endsWith('m') ? [Math.round((ts[i] / 86400) * 1e5) / 1e5, r2(c), toDay(ts[i])] : [toDay(ts[i]), r2(c)]);
      }
      return { meta: r.meta || {}, pts };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(1500 * attempt);
    }
  }
}

// เก็บจุดสุดท้ายของแต่ละกลุ่ม (วัน / สัปดาห์ / เดือน)
function lastPer(pts, keyFn) {
  const out = [];
  for (const p of pts) {
    if (out.length && keyFn(out[out.length - 1][0]) === keyFn(p[0])) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}
const dayKey = (d) => d;
const weekKey = (d) => Math.floor((d + 3) / 7); // สัปดาห์เริ่มวันจันทร์ (epoch day 0 = พฤหัส)
const monthKey = (d) => {
  const dt = new Date(d * 86400000);
  return dt.getUTCFullYear() * 12 + dt.getUTCMonth();
};
const toTP = (pts) => ({ t: pts.map((p) => p[0]), p: pts.map((p) => p[1]) });

// ค่าเมื่อ ~N วันก่อน (จุดล่าสุดที่ไม่ใหม่กว่านั้น)
function valueDaysAgo(daily, days) {
  const target = daily[daily.length - 1][0] - days;
  let v = null;
  for (const [t, p] of daily) {
    if (t <= target) v = p;
    else break;
  }
  return v; // null = ประวัติไม่ถึง (เช่น หุ้นเพิ่งเข้าตลาด)
}
const pct = (a, b) => (b == null ? null : b ? r2(((a - b) / b) * 100) : 0);

function intradayOf(pts) {
  if (!pts || pts.length < 2) return null;
  const lastDay = pts[pts.length - 1][2];
  let s = pts.findIndex((p) => p[2] === lastDay);
  if (s < 0) s = 0;
  return { t: pts.map((p) => p[0]), p: pts.map((p) => p[1]), s };
}

function build(sym, dailyRaw, monthlyRaw, meta) {
  const daily = lastPer(dailyRaw, dayKey);
  if (daily.length < 2) throw new Error('not enough data');
  const weekly = lastPer(daily, weekKey);
  const monthly = lastPer(monthlyRaw, monthKey).slice(-360);
  const last = daily[daily.length - 1][1];
  const prev = daily[daily.length - 2][1];
  return {
    cur: /^[A-Z]{3}$/.test(meta.currency || '') ? meta.currency : 'USD',
    name: NAMES[sym] || meta.shortName || meta.longName || '',
    q: { last, prev, at: Number.isFinite(meta.regularMarketTime) ? meta.regularMarketTime : daily[daily.length - 1][0] * 86400 },
    chg: { d: pct(last, prev), w: pct(last, valueDaysAgo(daily, 7)), m: pct(last, valueDaysAgo(daily, 30)), y: pct(last, valueDaysAgo(daily, 365)), y5: pct(last, valueDaysAgo(daily, 1820)) },
    daily,
    weekly,
    monthly,
  };
}

// ทองไทย: จับคู่ราคาทองโลกกับค่าเงินของวัน/เดือนเดียวกัน (ถ้าไม่มี ใช้ค่าล่าสุดก่อนหน้า)
function combine(a, b, keyFn = null, factor = GOLD_BAHT_FACTOR) {
  const out = [];
  let j = 0;
  let bv = null;
  for (const [t, av] of a) {
    while (j < b.length && (keyFn ? keyFn(b[j][0]) <= keyFn(t) : b[j][0] <= t)) bv = b[j++][1];
    if (bv != null) out.push([t, Math.round(av * bv * factor)]);
  }
  return out;
}

const cfg = JSON.parse(await readFile(path.join(DATA, 'symbols.json'), 'utf8'));
const norm = (s) => String(s).trim().toUpperCase();
const watchSyms = cfg.watch.flatMap((c) => c.symbols);
const symbols = [...new Set([...cfg.owned, ...watchSyms, ...cfg.macro].map(norm).filter(Boolean))];

// ไฟล์ที่ไม่เก็บใน git (s/*.json, watch.json) → ถ้าดึงไม่ได้ ใช้ของเดิมจากเว็บที่ขึ้นอยู่แล้ว
const LIVE = (process.env.PAGES_URL || '').replace(/\/$/, '');
async function fromLive(rel) {
  if (!LIVE) return null;
  try {
    const r = await fetch(LIVE + '/' + rel, { headers: { 'Cache-Control': 'no-cache' } });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}
async function restoreDetail(sym) {
  const t = await fromLive('data/s/' + encodeURIComponent(sym) + '.json');
  if (t) await writeFile(path.join(DATA, 's', sym + '.json'), t);
  return !!t;
}

let previous = {};
try {
  previous = JSON.parse(await readFile(path.join(DATA, 'prices.json'), 'utf8')).symbols || {};
} catch { /* ไม่มีไฟล์เดิม */ }

await mkdir(path.join(DATA, 's'), { recursive: true });
const built = {};
const failed = [];
for (const sym of symbols) {
  try {
    const d = await chart(sym, '5y', '1d');
    await sleep(150);
    const m = await chart(sym, '30y', '1mo'); // range=max จะได้รายไตรมาส จึงขอ 30 ปีแทน
    built[sym] = build(sym, d.pts, m.pts, d.meta);
    await sleep(150);
    try {
      const i = await chart(sym, '5d', '30m');
      built[sym].intraRaw = i.pts;
      built[sym].intraday = intradayOf(i.pts);
    } catch { /* ไม่มีข้อมูลระหว่างวัน → กราฟ 1 วัน/1 สัปดาห์ ใช้รายวันแทน */ }
    process.stdout.write('.');
  } catch (e) {
    failed.push(`${sym} (${e.message})`);
    process.stdout.write('x');
  }
  await sleep(150);
}

// ---------- BTC/THB จาก Bitkub (API สาธารณะ ไม่ต้องใช้ key) ----------
// รายวันตั้งแต่ 2018 + ทุก 30 นาที 5 วันล่าสุด · วันที่ตามเวลาไทย · ราคาล่าสุดจาก ticker
async function bitkubHistory(resolution, fromSec) {
  const url = `https://api.bitkub.com/tradingview/history?symbol=BTC_THB&resolution=${resolution}&from=${fromSec}&to=${Math.floor(Date.now() / 1000)}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (my-port price updater)' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      if (j.s !== 'ok' || !Array.isArray(j.t) || !Array.isArray(j.c) || j.t.length < 2) throw new Error('bitkub: ' + (j.s || 'no data'));
      return j;
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(1500 * attempt);
    }
  }
}
async function fromBitkub() {
  const toDay = dayInZone('Asia/Bangkok');
  const d = await bitkubHistory('1D', 1514764800); // 2018-01-01
  const dailyRaw = [];
  for (let i = 0; i < d.t.length; i++) if (Number.isFinite(d.c[i]) && d.c[i] > 0) dailyRaw.push([toDay(d.t[i]), r2(d.c[i])]);
  // ราคาล่าสุดจาก ticker (ถ้าได้) แทนแท่งวันนี้
  let at = Math.floor(Date.now() / 1000);
  try {
    const tk = await (await fetch('https://api.bitkub.com/api/v3/market/ticker?sym=btc_thb')).json();
    const last = Number(Array.isArray(tk) ? tk[0]?.last : NaN);
    if (Number.isFinite(last) && last > 0) {
      const today = toDay(at);
      if (dailyRaw.length && dailyRaw[dailyRaw.length - 1][0] === today) dailyRaw[dailyRaw.length - 1][1] = r2(last);
      else dailyRaw.push([today, r2(last)]);
    }
  } catch { /* ใช้แท่งล่าสุดแทน */ }
  const daily5y = dailyRaw.filter((p) => p[0] >= dailyRaw[dailyRaw.length - 1][0] - 1830);
  const monthly = lastPer(dailyRaw, monthKey); // รายเดือนจากรายวัน (ตั้งแต่ 2018)
  const t = build('BTC-THB', daily5y, monthly, { currency: 'THB', regularMarketTime: at });
  try {
    const i = await bitkubHistory('30', Math.floor(Date.now() / 1000) - 6 * 86400);
    const pts = [];
    for (let k = 0; k < i.t.length; k++) if (Number.isFinite(i.c[k]) && i.c[k] > 0) pts.push([Math.round((i.t[k] / 86400) * 1e5) / 1e5, r2(i.c[k]), toDay(i.t[k])]);
    t.intraday = intradayOf(pts);
  } catch { /* ไม่มีระหว่างวัน */ }
  return t;
}
let bitkubOk = false;
try {
  built['BTC-THB'] = await fromBitkub();
  bitkubOk = true;
  console.log('\nBTC/THB: Bitkub ok (' + built['BTC-THB'].daily.length + ' วัน)');
} catch (e) {
  console.log('\nBTC/THB: Bitkub ไม่สำเร็จ (' + e.message + ') → ใช้ค่าคำนวณ BTC-USD × USD/THB');
}

// ราคาเป็นเงินบาทที่คำนวณเอง: ทองไทยโดยประมาณ / BTC/THB (สำรองเมื่อ Bitkub ไม่ได้) — จับคู่กับ USD/THB ของวัน/เดือน/เวลาเดียวกัน
for (const [id, [srcSym, f]] of Object.entries(SYNTH)) {
  if (id === 'BTC-THB' && bitkubOk) continue;
  const g = built[srcSym];
  const fx = built['THB=X'];
  if (!g || !fx) continue;
  const factor = f ?? GOLD_BAHT_FACTOR;
  const daily = combine(g.daily, fx.daily, null, factor);
  const monthly = combine(g.monthly, fx.monthly, monthKey, factor);
  const t = build(id, daily, monthly, { currency: 'THB', regularMarketTime: g.q.at });
  if (g.intraRaw && fx.intraRaw) {
    const fxPts = fx.intraRaw.map((p) => [p[0], p[1]]);
    const comb = combine(g.intraRaw.map((p) => [p[0], p[1]]), fxPts, null, factor);
    const dayOf = new Map(g.intraRaw.map((p) => [p[0], p[2]]));
    t.intraday = intradayOf(comb.map(([tt, v]) => [tt, v, dayOf.get(tt)]));
  }
  t.q.last = Math.round(g.q.last * fx.q.last * factor);
  t.q.prev = Math.round(g.q.prev * fx.q.prev * factor);
  t.chg.d = pct(t.q.last, t.q.prev);
  built[id] = t;
}

console.log(`\nok ${symbols.length - failed.length}/${symbols.length}`);
if (failed.length) console.log('failed: ' + failed.join(', '));
if (!Object.keys(built).length) {
  console.error('ดึงราคาไม่ได้เลย — ไม่เขียนทับ prices.json · กู้ s/*.json และ watch.json จากเว็บเดิม');
  for (const sym of [...symbols, ...Object.keys(SYNTH)]) await restoreDetail(sym);
  const w = await fromLive('data/watch.json');
  if (w) await writeFile(path.join(DATA, 'watch.json'), w);
  process.exit(1);
}

const updatedAt = new Date().toISOString();
const out = {};
for (const sym of [...symbols, ...Object.keys(SYNTH)]) {
  const b = built[sym];
  if (b) {
    const w = toTP(b.weekly);
    out[sym] = { cur: b.cur, name: b.name, t: w.t, p: w.p, q: b.q, chg: b.chg };
    const yearAgo = b.daily[b.daily.length - 1][0] - 400;
    await writeFile(path.join(DATA, 's', sym + '.json'), JSON.stringify({ d: toTP(b.daily.filter((p) => p[0] >= yearAgo)), m: toTP(b.monthly), ...(b.intraday ? { i: b.intraday } : {}) }));
  } else {
    if (previous[sym]) out[sym] = previous[sym]; // ดึงไม่ได้รอบนี้ → ใช้ของเดิม
    await restoreDetail(sym);
  }
}
await writeFile(path.join(DATA, 'prices.json'), JSON.stringify({ updatedAt, interval: '1wk', symbols: out }));

let prevWatch = {};
try {
  for (const c of JSON.parse((await fromLive('data/watch.json')) || '{}').cats || []) for (const it of c.items || []) prevWatch[it.s] = it;
} catch { /* ไม่มีของเดิม */ }
const watch = {
  updatedAt,
  cats: cfg.watch.map((c) => ({
    cat: c.cat,
    items: c.symbols.map(norm).filter((s) => built[s] || prevWatch[s]).map((s) => {
      const b = built[s];
      if (!b) return prevWatch[s];
      return { s, name: b.name, cur: b.cur, last: b.q.last, prev: b.q.prev, chg: b.chg, sp: b.weekly.slice(-53).map((p) => p[1]) };
    }),
  })),
};
await writeFile(path.join(DATA, 'watch.json'), JSON.stringify(watch));
console.log('wrote prices.json, watch.json, s/*.json');
