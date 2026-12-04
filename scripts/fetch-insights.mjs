// ดึง "ข้อมูลเชิงลึก" ของหุ้น/ETF ทุกตัวใน owned + watch แล้วเขียน data/insights.json ให้แอป
// + ทอง / ค่าเงินบาท / Bitcoin (รายการ MACRO ด้านล่าง — fund = null, ค้นข่าวด้วยคำค้นที่กำหนดเอง)
// รันโดย GitHub Actions (หรือรันเอง: node scripts/fetch-insights.mjs) — ใช้แค่ของในตัว Node (ไม่มี npm)
//
// ต่อ 1 ตัวได้:
//   name  ชื่อแบรนด์สั้นๆ (ตัด Inc./Corp./Holdings ฯลฯ) ใช้ค้นข่าว
//   fund  ตัวเลขพื้นฐาน + มุมมองนักวิเคราะห์ จาก Yahoo quoteSummary (financialData) — ETF ไม่มี → null
//   news  ข่าวล่าสุด ≤ 8 (ไทย ≤ 4 จาก Google News, อังกฤษ ≤ 4 จาก Yahoo + Google News) ภายใน 30 วัน
//   buzz  จำนวนข่าวอังกฤษใน Google News ช่วง 7 / 30 วัน (ค่าประมาณ — ดูว่าคนพูดถึงมากแค่ไหน)
//   wiki  ยอดเปิดอ่านหน้า Wikipedia เฉลี่ยต่อวัน 7 / 30 วัน (ตัวแทนความสนใจของคนทั่วไป)
//   tone  โทนข่าวรวมจากพาดหัว (นับคำบวก/ลบแบบหยาบๆ)
// ชื่อหน้า Wikipedia ของแต่ละตัวเก็บที่ data/wiki-map.json (commit ใน git, แก้มือได้ — สคริปต์ไม่เขียนทับค่าที่มีอยู่)
// ส่วน MACRO กำหนดชื่อหน้า Wikipedia ไว้ในสคริปต์เลย (ไม่ใช้ wiki-map.json)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(root, 'data');
const OUT_FILE = path.join(DATA, 'insights.json');
const MAP_FILE = path.join(DATA, 'wiki-map.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => Math.round(n * 100) / 100;
const startedAt = Date.now();
const NOW = Math.floor(startedAt / 1000);
const DAY = 86400;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WIKI_UA = 'my-port-app/1.0 (https://github.com/chaiminsh/my-port)';
const GAP = 250; // เว้นระหว่างคำขอไปยังเว็บเดียวกัน (ms)

// ชื่อที่ตัดคำท้ายแล้วยังค้นข่าวไม่ดี → กำหนดเอง
const NAME_OVERRIDE = { SPCX: 'SpaceX', XYZ: 'Block Inc', 'BRK-B': 'Berkshire Hathaway', GOOGL: 'Alphabet', V: 'Visa', MA: 'Mastercard', TSM: 'TSMC', AMD: 'AMD', MSTR: 'MicroStrategy' };

// ทอง / ค่าเงิน / คริปโต: ดึงครั้งเดียวต่อกลุ่ม แล้วเขียนลงทุก key ใน keys (ไม่มี fund, ไม่ใช้ข่าว Yahoo)
const MACRO = [
  { keys: ['TH-GOLD', 'GC=F'], name: 'ทองคำ', th: 'ราคาทองคำ', en: 'gold price', wiki: 'Gold as an investment' },
  { keys: ['THB=X'], name: 'ค่าเงินบาท', th: 'ค่าเงินบาท', en: 'Thai baht dollar', wiki: 'Thai baht' },
  { keys: ['BTC-THB', 'BTC-USD'], name: 'Bitcoin', th: 'บิตคอยน์', en: 'Bitcoin price', wiki: 'Bitcoin' },
];

// ---------- คำบอกโทนพาดหัวข่าว (ค่าประมาณหยาบๆ จากการนับคำ ไม่ใช่การวิเคราะห์ภาษาจริง) ----------
const EN_POS = ['beat', 'beats', 'surge', 'surges', 'soar', 'soars', 'record', 'upgrade', 'upgraded', 'rally', 'rallies', 'jump', 'jumps', 'gain', 'gains', 'growth', 'strong', 'bullish', 'outperform', 'raises', 'raised', 'profit', 'wins', 'approval', 'approved', 'breakthrough', 'buy rating', 'top pick', 'rebound', 'all-time high', 'all time high'];
const EN_NEG = ['miss', 'misses', 'plunge', 'plunges', 'fall', 'falls', 'drop', 'drops', 'slump', 'downgrade', 'downgraded', 'cut', 'cuts', 'lawsuit', 'sued', 'probe', 'investigation', 'recall', 'weak', 'bearish', 'loss', 'losses', 'layoff', 'layoffs', 'warning', 'warns', 'decline', 'declines', 'sell-off', 'selloff', 'crash', 'fraud', 'tumble', 'tumbles', 'slides'];
const TH_POS = ['พุ่ง', 'ทะยาน', 'กำไร', 'เติบโต', 'ทุบสถิติ', 'แนะนำซื้อ', 'ปรับเพิ่ม', 'ฟื้น', 'บวก', 'ขึ้นแรง', 'ดีกว่าคาด', 'นิวไฮ', 'ทำสถิติสูงสุด'];
const TH_NEG = ['ร่วง', 'ดิ่ง', 'ขาดทุน', 'ฟ้อง', 'สอบสวน', 'ลดลง', 'ปลดพนักงาน', 'เตือน', 'ทรุด', 'ถล่ม', 'ต่ำกว่าคาด', 'ติดลบ', 'ดิ่งหนัก'];
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const enRe = (w) => new RegExp('(^|[^a-z0-9])' + escRe(w) + '($|[^a-z0-9])', 'i'); // ทั้งคำ (fall ≠ shortfall)
const POS_RE = EN_POS.map(enRe);
const NEG_RE = EN_NEG.map(enRe);
function toneOf(title) {
  const t = title.toLowerCase();
  const pos = POS_RE.filter((re) => re.test(t)).length + TH_POS.filter((w) => t.includes(w)).length;
  const neg = NEG_RE.filter((re) => re.test(t)).length + TH_NEG.filter((w) => t.includes(w)).length;
  return pos > neg ? 1 : neg > pos ? -1 : 0;
}

// ---------- ตัวช่วยทั่วไป ----------
// คิวต่อเว็บ: ส่งทีละคำขอ เว้น GAP — แต่ละเว็บ (Yahoo / Google / Wikipedia) วิ่งขนานกันได้
function makeQueue(gap) {
  let tail = Promise.resolve();
  return (fn) => {
    const p = tail.then(fn);
    tail = p.catch(() => {}).then(() => sleep(gap));
    return p;
  };
}
const qYahoo = makeQueue(GAP);
const qGoogle = makeQueue(GAP);
const qWiki = makeQueue(GAP);

class HttpError extends Error {
  constructor(status) {
    super('HTTP ' + status);
    this.status = status;
  }
}
// ดึง URL แบบลองซ้ำ (เหมือน chart() ใน fetch-prices.mjs) — 404 ไม่ลองซ้ำ, 429/503 รอนานขึ้น
async function get(url, { headers = {}, type = 'json', tries = 3 } = {}) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new HttpError(res.status);
      return type === 'json' ? await res.json() : await res.text();
    } catch (e) {
      if (attempt === tries || e.status === 404 || e.status === 400 || e.status === 401) throw e;
      await sleep((e.status === 429 || e.status === 503 ? 4000 : 1200) * attempt);
    }
  }
}

const CTRL = /[\u0000-\u001f\u007f]/g;
const str = (s, max) => {
  if (typeof s !== 'string') return null;
  const v = s.replace(CTRL, ' ').replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, max) : null;
};
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const httpsUrl = (u) => {
  const s = str(u, 2000);
  if (!s || !s.startsWith('https://')) return null;
  try {
    return new URL(s).href;
  } catch {
    return null;
  }
};
function decodeEntities(s) {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
function safeChar(cp) {
  try {
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
  } catch {
    return '';
  }
}
const isThai = (s) => /[฀-๿]/.test(s);
const normTitle = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ชื่อแบรนด์: ตัดคำท้ายแบบบริษัท เช่น "Tesla, Inc." → "Tesla", "Coca-Cola Company (The)" → "Coca-Cola"
const SUFFIX_RE = /(?:[\s,]+)(?:\(the\)|inc\.?|incorporated|corporation|corp\.?|holdings?|plc|ltd\.?|limited|company|co\.?|group|n\.?v\.?|s\.?a\.?|ag|se|new|class [abc]|series \d+|trust|common stock|ordinary shares|ads|adr|a\/s|american depositary shares?|&)$/i;
function brandName(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').replace(/\s+-\s.*$/, '').replace(/\s+ETF Shares$/i, ' ETF').trim(); // ตัด " - New York Registry ..." ท้ายชื่อ
  let prev;
  do {
    prev = s;
    s = s.replace(SUFFIX_RE, '').replace(/\s+and$/i, '').replace(/[\s,.-]+$/, '').trim();
  } while (s !== prev && s);
  s = s.replace(/^the\s+/i, '');
  return s || String(raw || '').trim();
}

// ---------- รายชื่อ + ของเดิม ----------
const cfg = JSON.parse(await readFile(path.join(DATA, 'symbols.json'), 'utf8'));
const norm = (s) => String(s).trim().toUpperCase();
const symbols = [...new Set([...cfg.owned, ...cfg.watch.flatMap((c) => c.symbols)].map(norm).filter(Boolean))];

let priceNames = {};
try {
  for (const [s, v] of Object.entries(JSON.parse(await readFile(path.join(DATA, 'prices.json'), 'utf8')).symbols || {})) priceNames[s] = v.name;
} catch { /* ไม่มี prices.json */ }

// insights.json ไม่เก็บใน git → ถ้าดึงไม่ได้ ใช้ของเดิมจากเว็บที่ขึ้นอยู่แล้ว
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
let liveText = null;
let previous = {};
try {
  previous = JSON.parse(await readFile(OUT_FILE, 'utf8')).symbols || {};
} catch {
  liveText = await fromLive('data/insights.json');
  try {
    previous = JSON.parse(liveText || '{}').symbols || {};
  } catch { /* ไม่มีของเดิม */ }
}

let wikiMap = {};
try {
  wikiMap = JSON.parse(await readFile(MAP_FILE, 'utf8'));
} catch { /* ยังไม่มีไฟล์ */ }
let wikiMapChanged = false;

const stat = { fund: 0, fundNull: 0, yahooNews: 0, googleTh: 0, googleEn: 0, wiki: 0, wikiLookup: 0, failed: [], macroFailed: [] };

// ---------- Yahoo quoteSummary (ต้องมี cookie + crumb) ----------
let auth = null; // { cookie, crumb }
async function getCrumb() {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const r = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': BROWSER_UA }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      if (!cookie) throw new Error('no cookie');
      const crumb = (await get('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': BROWSER_UA, Cookie: cookie }, type: 'text', tries: 2 })).trim();
      if (!crumb || crumb.length > 64 || /[<\s]/.test(crumb)) throw new Error('bad crumb');
      return { cookie, crumb };
    } catch (e) {
      if (attempt === 2) {
        console.log('ขอ crumb ของ Yahoo ไม่ได้ (' + e.message + ') — fund = null ทุกตัว');
        return null;
      }
      await sleep(2000);
    }
  }
}
let crumbRefreshed = false;
// คืน { ok, fund, shortName, longName } — ok=false ถ้าคำขอล้มเหลว
async function quoteSummary(sym) {
  if (!auth) return { ok: false };
  const url = () => `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=financialData,price&crumb=${encodeURIComponent(auth.crumb)}`;
  try {
    let j;
    try {
      j = await get(url(), { headers: { 'User-Agent': BROWSER_UA, Cookie: auth.cookie } });
    } catch (e) {
      if (e.status !== 401 || crumbRefreshed) throw e;
      crumbRefreshed = true; // crumb หมดอายุกลางทาง → ขอใหม่ครั้งเดียว
      auth = (await getCrumb()) || auth;
      j = await get(url(), { headers: { 'User-Agent': BROWSER_UA, Cookie: auth.cookie } });
    }
    const r = j?.quoteSummary?.result?.[0] || {};
    const f = r.financialData;
    const raw = (k) => num(f?.[k]?.raw);
    const fund = f && Object.keys(f).length > 1
      ? {
          revGrowth: raw('revenueGrowth'),
          earnGrowth: raw('earningsGrowth'),
          margin: raw('profitMargins'),
          recMean: raw('recommendationMean'),
          recKey: typeof f.recommendationKey === 'string' && /^[a-z_]{1,20}$/.test(f.recommendationKey) && f.recommendationKey !== 'none' ? f.recommendationKey : null,
          analysts: raw('numberOfAnalystOpinions'),
          target: raw('targetMeanPrice'),
          price: raw('currentPrice'),
        }
      : null;
    return { ok: true, fund, shortName: r.price?.shortName, longName: r.price?.longName };
  } catch (e) {
    if (e.status === 404) return { ok: true, fund: null }; // ไม่มีข้อมูลพื้นฐาน
    return { ok: false };
  }
}

// ---------- ข่าว ----------
// Google News RSS → [{ t, title, pub, url }]
function parseRss(xml) {
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const tag = (name) => {
      const mm = it.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>'));
      return mm ? decodeEntities(mm[1]).trim() : '';
    };
    let title = tag('title');
    let pub = tag('source');
    const cut = title.lastIndexOf(' - ');
    if (cut > 0) {
      if (!pub) pub = title.slice(cut + 3);
      if (!pub || title.slice(cut + 3).trim() === pub) title = title.slice(0, cut);
    }
    const t = Math.floor(Date.parse(tag('pubDate')) / 1000);
    out.push({ t, title, pub, url: tag('link') });
  }
  return out;
}
// Google News ถูกจำกัดบ่อย: ถ้าโดน 429/503 ติดกันหลายครั้ง → ข้ามส่วนที่เหลือของรอบนี้
let googleStrikes = 0;
async function googleNews(q, th) {
  if (googleStrikes >= 6) return null;
  const url = th
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=th&gl=TH&ceid=TH:th`
    : `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const xml = await get(url, { headers: { 'User-Agent': BROWSER_UA }, type: 'text' });
    googleStrikes = 0;
    return parseRss(xml);
  } catch (e) {
    if (e.status === 429 || e.status === 503) googleStrikes++;
    return null;
  }
}
async function yahooNews(sym) {
  try {
    const j = await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}&newsCount=10&quotesCount=0`, { headers: { 'User-Agent': BROWSER_UA } });
    return (j?.news || []).map((n) => ({ t: n.providerPublishTime, title: n.title, pub: n.publisher, url: n.link }));
  } catch {
    return null;
  }
}
// ทำให้ข่าวสะอาด: ตัด field ที่ไม่ใช่, ต้องเป็น https, อยู่ใน 30 วัน
function cleanNews(items) {
  const out = [];
  for (const n of items || []) {
    const t = num(n.t) != null ? Math.floor(n.t) : null;
    const title = str(n.title, 200);
    const url = httpsUrl(n.url);
    if (!t || !title || !url || t < NOW - 30 * DAY || t > NOW + DAY) continue;
    out.push({ t, title, pub: str(n.pub, 60) || '', url, lang: isThai(title) ? 'th' : 'en', tone: toneOf(title) });
  }
  return out;
}

// ---------- Wikipedia ----------
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
async function wikiLookup(sym, query, brand) {
  try {
    const j = await get(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=1&format=json`, { headers: { 'User-Agent': WIKI_UA } });
    const title = str(j?.query?.search?.[0]?.title, 200);
    // ชื่อหน้าต้องมีคำแรกของชื่อแบรนด์ ไม่งั้นถือว่าไม่เจอ (null)
    const key = normTitle(brand).split(' ')[0];
    const ok = title && key && normTitle(title).includes(key);
    return { ok: true, title: ok ? title : null };
  } catch {
    return { ok: false };
  }
}
async function wikiViews(title) {
  const end = Date.now() - DAY * 1000; // 30 วันเต็มล่าสุด (ถึงเมื่อวาน)
  const start = end - 29 * DAY * 1000;
  try {
    const j = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/daily/${ymd(start)}/${ymd(end)}`, { headers: { 'User-Agent': WIKI_UA } });
    const v = (j?.items || []).map((it) => num(it.views)).filter((x) => x != null);
    if (!v.length) return null;
    const avg = (a) => Math.round(a.reduce((s, x) => s + x, 0) / a.length);
    return { title, avg7: avg(v.slice(-7)), avg30: avg(v) };
  } catch {
    return null;
  }
}

// ---------- ทีละตัว (แต่ละเว็บมีคิวของตัวเอง จึงวิ่งขนานกันได้) ----------
auth = await qYahoo(getCrumb);

async function doSymbol(sym) {
  let ok = false;
  const qs = await qYahoo(() => quoteSummary(sym));
  if (qs.ok) {
    ok = true;
    if (qs.fund) stat.fund++;
    else stat.fundNull++;
  }
  // longName ครบกว่า (shortName ของ Yahoo มักถูกตัดที่ ~30 ตัวอักษร) · ขอ Yahoo ไม่ได้ → ใช้ชื่อเดิม / ชื่อใน prices.json
  const fromYahoo = qs.longName || qs.shortName;
  const yName = fromYahoo || priceNames[sym] || sym;
  const name = str(NAME_OVERRIDE[sym] || (fromYahoo ? brandName(yName) : previous[sym]?.name || brandName(yName)), 60) || sym;

  const wikiPart = (async () => {
    let title = wikiMap[sym];
    if (title === undefined) {
      const lk = await qWiki(() => wikiLookup(sym, (NAME_OVERRIDE[sym] || brandName(yName)) + ' company', name));
      if (!lk.ok) return { ok: false, wiki: null };
      title = lk.title;
      wikiMap[sym] = title; // บันทึกผลค้น (รวม null) — ครั้งหน้าไม่ต้องค้นอีก
      wikiMapChanged = true;
      stat.wikiLookup++;
    }
    if (!title) return { ok: true, wiki: null };
    const w = await qWiki(() => wikiViews(title));
    if (w) stat.wiki++;
    return { ok: !!w, wiki: w };
  })();
  const [th, en, yn, wk] = await Promise.all([
    qGoogle(() => googleNews('หุ้น ' + name, true)),
    qGoogle(() => googleNews('"' + name + '" stock', false)),
    qYahoo(() => yahooNews(sym)),
    wikiPart,
  ]);
  if (th) stat.googleTh++;
  if (en) stat.googleEn++;
  if (yn) stat.yahooNews++;
  if (th || en || yn || wk.ok) ok = true;

  process.stdout.write(ok ? '.' : 'x');
  if (!ok) return null;
  return {
    name,
    fund: qs.ok ? qs.fund : previous[sym]?.fund ?? null, // ขอ Yahoo ไม่ได้รอบนี้ → ใช้ตัวเลขเดิม
    ...mergeNews([th, yn, en], en),
    wiki: wk.wiki,
  };
}

// รวมข่าวทุกแหล่ง ตัดซ้ำตามพาดหัว → { news, buzz, tone } (buzz นับจาก Google News อังกฤษ)
function mergeNews(lists, en) {
  const seen = new Set();
  const all = [];
  for (const n of lists.flatMap(cleanNews)) {
    const k = normTitle(n.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    all.push(n);
  }
  all.sort((a, b) => b.t - a.t);
  const news = [...all.filter((n) => n.lang === 'th').slice(0, 4), ...all.filter((n) => n.lang === 'en').slice(0, 4)].sort((a, b) => b.t - a.t);
  const pos = all.filter((n) => n.tone === 1).length;
  const neg = all.filter((n) => n.tone === -1).length;

  let buzz = null;
  if (en) {
    const ts = en.map((n) => n.t).filter((t) => Number.isFinite(t));
    buzz = { n7: ts.filter((t) => t >= NOW - 7 * DAY).length, n30: ts.filter((t) => t >= NOW - 30 * DAY).length };
  }
  return { news, buzz, tone: all.length ? { score: r2((pos - neg) / Math.max(1, pos + neg)), pos, neg } : null };
}

// ทอง / ค่าเงิน / คริปโต: Google News ไทย + อังกฤษ ตามคำค้นที่กำหนด + Wikipedia ตามชื่อหน้าที่กำหนด
async function doMacro(m) {
  const [th, en, wiki] = await Promise.all([
    qGoogle(() => googleNews(m.th, true)),
    qGoogle(() => googleNews(m.en, false)),
    qWiki(() => wikiViews(m.wiki)),
  ]);
  if (th) stat.googleTh++;
  if (en) stat.googleEn++;
  if (wiki) stat.wiki++;
  const ok = !!(th || en || wiki);
  process.stdout.write(ok ? '.' : 'x');
  if (!ok) return null;
  return { name: m.name, fund: null, ...mergeNews([th, en], en), wiki };
}

const [results, macroResults] = await Promise.all([
  Promise.all(symbols.map((s) => doSymbol(s).catch(() => null))),
  Promise.all(MACRO.map((m) => doMacro(m).catch(() => null))),
]);

// ---------- ทำความสะอาดของเดิม (กันไฟล์เก่าที่รูปแบบเพี้ยน) ----------
function sanitizeEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const f = e.fund && typeof e.fund === 'object' ? e.fund : null;
  return {
    name: str(e.name, 60) || '',
    fund: f
      ? {
          revGrowth: num(f.revGrowth), earnGrowth: num(f.earnGrowth), margin: num(f.margin), recMean: num(f.recMean),
          recKey: typeof f.recKey === 'string' && /^[a-z_]{1,20}$/.test(f.recKey) ? f.recKey : null,
          analysts: num(f.analysts), target: num(f.target), price: num(f.price),
        }
      : null,
    news: (Array.isArray(e.news) ? e.news : []).slice(0, 8).map((n) => ({
      t: num(n?.t), title: str(n?.title, 200), pub: str(n?.pub, 60) || '', url: httpsUrl(n?.url), lang: n?.lang === 'th' ? 'th' : 'en', tone: [-1, 0, 1].includes(n?.tone) ? n.tone : 0,
    })).filter((n) => n.t && n.title && n.url),
    buzz: e.buzz && num(e.buzz.n7) != null && num(e.buzz.n30) != null ? { n7: e.buzz.n7, n30: e.buzz.n30 } : null,
    wiki: e.wiki && str(e.wiki.title, 200) && num(e.wiki.avg7) != null && num(e.wiki.avg30) != null ? { title: str(e.wiki.title, 200), avg7: e.wiki.avg7, avg30: e.wiki.avg30 } : null,
    tone: e.tone && num(e.tone.score) != null ? { score: e.tone.score, pos: num(e.tone.pos) ?? 0, neg: num(e.tone.neg) ?? 0 } : null,
  };
}

const out = {};
let fresh = 0;
symbols.forEach((sym, i) => {
  if (results[i]) {
    out[sym] = sanitizeEntry(results[i]);
    fresh++;
  } else {
    stat.failed.push(sym);
    const p = sanitizeEntry(previous[sym]); // ดึงไม่ได้เลยรอบนี้ → ใช้ของเดิม
    if (p) out[sym] = p;
  }
});

// macro ไม่นับรวมใน fresh — ดึงไม่ได้ไม่ทำให้ทั้งรอบล้ม (ใช้ของเดิมแทนเหมือนหุ้น)
let macroFresh = 0;
const macroKeys = MACRO.flatMap((m) => m.keys);
MACRO.forEach((m, i) => {
  for (const key of m.keys) {
    if (macroResults[i]) {
      out[key] = sanitizeEntry(macroResults[i]);
      macroFresh++;
    } else {
      stat.macroFailed.push(key);
      const p = sanitizeEntry(previous[key]);
      if (p) out[key] = p;
    }
  }
});

if (wikiMapChanged) {
  const sorted = Object.fromEntries(Object.keys(wikiMap).sort().map((k) => [k, wikiMap[k]]));
  await writeFile(MAP_FILE, JSON.stringify(sorted, null, 2) + '\n');
}

const secs = Math.round((Date.now() - startedAt) / 1000);
console.log(`\nok ${fresh}/${symbols.length} ใน ${secs} วินาที · fund ${stat.fund} (ไม่มีข้อมูล ${stat.fundNull})${auth ? '' : ' [ไม่มี crumb]'} · ข่าว Yahoo ${stat.yahooNews} · Google ไทย ${stat.googleTh} · Google อังกฤษ ${stat.googleEn} · wiki ${stat.wiki} (ค้นชื่อหน้าใหม่ ${stat.wikiLookup}) · macro ${macroFresh}/${macroKeys.length}`);
if (stat.failed.length) console.log('ดึงไม่ได้เลย (ใช้ของเดิม): ' + stat.failed.join(', '));
if (stat.macroFailed.length) console.log('macro ดึงไม่ได้ (ใช้ของเดิม): ' + stat.macroFailed.join(', '));

if (!fresh) {
  console.error('ดึงข้อมูลเชิงลึกไม่ได้เลย — ไม่เขียนทับ insights.json');
  const t = liveText ?? (await fromLive('data/insights.json'));
  if (t) await writeFile(OUT_FILE, t);
  process.exit(1);
}

await writeFile(OUT_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), symbols: out }));
console.log('wrote insights.json' + (wikiMapChanged ? ', wiki-map.json' : ''));
