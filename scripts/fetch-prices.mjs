// ดึงราคาปิดรายสัปดาห์ย้อนหลัง 5 ปี ของหุ้นใน data/symbols.json → data/prices.json
// รันโดย GitHub Actions ทุกวันทำการ (หรือรันเองได้: node scripts/fetch-prices.mjs)
// ไม่ต้องใช้ API key · ถ้าดึงตัวไหนไม่ได้ จะเก็บข้อมูลเดิมของตัวนั้นไว้
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYMBOLS_FILE = path.join(root, 'data', 'symbols.json');
const OUT_FILE = path.join(root, 'data', 'prices.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchSymbol(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=5y&interval=1wk&includePrePost=false`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (my-port price updater)' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r) throw new Error(json?.chart?.error?.description || 'no result');
      const ts = r.timestamp || [];
      const closes = r.indicators?.quote?.[0]?.close || [];
      const t = [];
      const p = [];
      for (let i = 0; i < ts.length; i++) {
        const c = closes[i];
        if (c == null || !Number.isFinite(c)) continue;
        t.push(Math.floor(ts[i] / 86400)); // วัน (epoch days) — ประหยัดขนาดไฟล์
        p.push(Math.round(c * 100) / 100);
      }
      if (p.length < 2) throw new Error('not enough data');
      const m = r.meta || {};
      // จุดสุดท้าย = ราคาล่าสุด
      if (Number.isFinite(m.regularMarketPrice) && Number.isFinite(m.regularMarketTime)) {
        t[t.length - 1] = Math.floor(m.regularMarketTime / 86400);
        p[p.length - 1] = Math.round(m.regularMarketPrice * 100) / 100;
      }
      return { cur: m.currency || 'USD', name: m.shortName || m.longName || '', t, p };
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(1500 * attempt);
    }
  }
}

const symbols = [...new Set(JSON.parse(await readFile(SYMBOLS_FILE, 'utf8')).map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
let previous = {};
try {
  previous = JSON.parse(await readFile(OUT_FILE, 'utf8')).symbols || {};
} catch { /* ไม่มีไฟล์เดิม */ }

const out = {};
const failed = [];
for (const sym of symbols) {
  try {
    out[sym] = await fetchSymbol(sym);
    process.stdout.write('.');
  } catch (e) {
    failed.push(`${sym} (${e.message})`);
    if (previous[sym]) out[sym] = previous[sym];
    process.stdout.write('x');
  }
  await sleep(250);
}
console.log(`\nok ${symbols.length - failed.length}/${symbols.length}`);
if (failed.length) console.log('failed: ' + failed.join(', '));
if (failed.length === symbols.length) {
  console.error('ดึงราคาไม่ได้เลย — ไม่เขียนทับไฟล์เดิม');
  process.exit(1);
}
await writeFile(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), interval: '1wk', symbols: out }));
console.log('wrote', OUT_FILE);
