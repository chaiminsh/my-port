// app.js — หน้าจอและการทำงานของ My-Port
import * as store from './store.js';
import * as auth from './auth.js';
import * as prices from './prices.js';
import * as analysis from './analysis.js';
import { sparkline, lineChart, attachCharts, pctText, dirClass, money } from './chart.js';

const APP_VERSION = '1.15.0';
const COLORS = ['#ff5a5f', '#ffb020', '#6c4bff', '#3ddc84', '#29b6f6', '#ff7ac6', '#a0e75a', '#9a9aa3'];

const state = {
  user: null,
  data: null,
  tab: 'port',
  filter: 'all',
  loginMode: 'login',
  gran: 'w', // ความถี่กราฟ: d รายวัน / w รายสัปดาห์ / m รายเดือน
  ranges: { ...prices.DEFAULT_RANGE },
  chartTab: 'mine',
  watch: { status: 'idle', data: null, at: 0 },
  watchBasis: 'd',
  watchQ: '', // คำค้นในแท็บหุ้นน่าสนใจ
  period: '1D',
  mineSort: 'order', // เรียงในหุ้นของฉัน
  mineDir: 'desc',
  mineFlat: false,
  watchDir: 'desc', // ทิศการเรียงในหุ้นน่าสนใจ // ช่วงในแท็บหุ้นของฉัน / ทอง & ค่าเงิน (ค่าเริ่มต้น = วันนี้)
  persisted: false,
  installPrompt: null,
};

/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => round2(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtShort = (n) => {
  n = round2(n);
  return Number.isInteger(n) ? n.toLocaleString('th-TH') : fmt(n);
};
const parseNum = (v) => {
  const n = parseFloat(String(v ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
};
const monthKey = (d) => {
  d = new Date(d);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
};
const thMonth = (d) => new Date(d).toLocaleDateString('th-TH', { month: 'short', year: '2-digit' });
const thMonthLong = (d) => new Date(d).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
const thDate = (d) => new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const thDateTime = (d) => new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const todayInput = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isMobile = () => isIOS() || /Android/.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/* ---------- data access ---------- */
const D = () => state.data;
const groupsSorted = () => [...D().groups].sort((a, b) => a.order - b.order);
const groupById = (id) => D().groups.find((g) => g.id === id);
const stockById = (id) => D().stocks.find((s) => s.id === id);
const stocksOf = (gid) => D().stocks.filter((s) => s.groupId === gid).sort((a, b) => a.order - b.order);
const purchasesOf = (sid) => D().purchases.filter((p) => p.stockId === sid);
const stockTotal = (s) => round2((s.opening || 0) + purchasesOf(s.id).reduce((a, p) => a + p.amount, 0));
const groupTotal = (gid) => round2(stocksOf(gid).reduce((a, s) => a + stockTotal(s), 0));
const boughtThisMonth = (s) => {
  const mk = monthKey(new Date());
  return D().purchases.some((p) => p.stockId === s.id && monthKey(p.date) === mk);
};
// ยอดซื้อครั้งล่าสุดของหุ้น (0 ถ้ายังไม่เคยซื้อในแอป)
const lastPurchase = (s) => {
  let best = null;
  for (const p of D().purchases) if (p.stockId === s.id && (!best || p.date > best.date)) best = p;
  return best ? best.amount : 0;
};
// ช่อง "รอบล่าสุด (บาท)": ค่าที่ผู้ใช้แก้ไว้ในเดือนนี้ / ถ้ายังไม่แก้ = ยอดซื้อครั้งล่าสุด (ไม่มีประวัติ = 0)
// ค่าที่แก้ไว้เดือนก่อนไม่ถูกใช้ — ขึ้นเดือนใหม่กลับไปแสดงยอดครั้งล่าสุดเสมอ
const hasDraft = (s) => {
  const d = D().drafts[s.id];
  return !!(d && d.mk === monthKey(new Date()));
};
const draftOf = (s) => (hasDraft(s) ? D().drafts[s.id].v : lastPurchase(s));
// นับเข้าการบันทึกรอบนี้ไหม: ตัวที่ซื้อแล้วเดือนนี้จะไม่ถูกนับซ้ำ เว้นแต่ผู้ใช้แก้ตัวเลขเอง (ซื้อเพิ่มอีกรอบ)
// ติ๊กเอง: ผู้ใช้ติ๊กหุ้นที่ซื้อรอบนี้ (เก็บไว้ในเดือนนั้น) — ตัวที่บันทึกแล้วเดือนนี้ติ๊กอีกครั้ง = ซื้อเพิ่ม
const isTicked = (s) => (D().checks || {})[s.id] === monthKey(new Date());
const boughtCountThisMonth = (s) => {
  const mk = monthKey(new Date());
  return D().purchases.filter((p) => p.stockId === s.id && monthKey(p.date) === mk).length;
};
// นับเข้าการบันทึกรอบนี้ = ติ๊กไว้ + มีจำนวนเงิน
const inRound = (s) => isTicked(s) && round2(draftOf(s)) > 0;
const setDraft = (sid, v) => {
  D().drafts[sid] = { v: round2(v), mk: monthKey(new Date()) };
};
const draftSum = (gid) => {
  let sum = 0;
  let count = 0;
  for (const s of stocksOf(gid)) {
    const a = round2(draftOf(s));
    if (inRound(s)) {
      sum += a;
      count++;
    }
  }
  return { sum: round2(sum), count };
};
const nextOrder = (list) => (list.length ? Math.max(...list.map((x) => x.order)) + 1 : 0);

let saveTimer = null;
function commit() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    store.save(state.user.id, state.data);
  } catch (e) {
    toast('บันทึกข้อมูลไม่สำเร็จ: ' + e.message, { ms: 6000 });
  }
}
function commitSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(commit, 400);
}

/* ---------- icons ---------- */
const ICON = {
  port: '<svg viewBox="0 0 24 24"><path d="M12 3v9h9A9 9 0 1 1 12 3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15V3.5Z" fill="currentColor"/></svg>',
  analysis: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 8.5l-2 5-5 2 2-5z" fill="currentColor"/></svg>',
  history: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M3 20h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4 16l5-5 4 3 7-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

/* ---------- render: login ---------- */
function renderLogin(msg = '', username = '') {
  const signup = state.loginMode === 'signup';
  const users = auth.listUsers();
  $('#app').innerHTML = `
  <div class="login">
    <div class="logo">
      <img src="icons/icon-192.png" alt="">
      <h1>My-Port</h1>
      <p>บันทึกการซื้อหุ้นรายรอบ</p>
    </div>
    <form id="login-form" class="card form" novalidate>
      <h2>${signup ? 'สร้างผู้ใช้ใหม่' : 'เข้าสู่ระบบ'}</h2>
      <label>ชื่อผู้ใช้ (username)
        <input name="username" value="${esc(username)}" autocapitalize="none" autocorrect="off" autocomplete="username" spellcheck="false" required>
      </label>
      <label>รหัสผ่าน
        <input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required>
      </label>
      ${signup ? `<label>ยืนยันรหัสผ่าน<input name="password2" type="password" autocomplete="new-password" required></label>` : ''}
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <button class="btn primary wide" type="submit">${signup ? 'สร้างผู้ใช้และเข้าสู่ระบบ' : 'เข้าสู่ระบบ'}</button>
      <button type="button" class="btn link wide" data-act="login-mode">${signup ? 'มีผู้ใช้แล้ว? เข้าสู่ระบบ' : 'ยังไม่มีผู้ใช้? สร้างผู้ใช้ใหม่'}</button>
    </form>
    <div class="card restore-card">
      <b>มีข้อมูลสำรองอยู่แล้ว?</b>
      <p class="muted small">ใช้กู้คืนหรือย้ายมาเครื่องใหม่ — นำเข้าแล้วได้ทั้งผู้ใช้และข้อมูลล่าสุด</p>
      <button type="button" class="btn ghost wide" data-act="import">⤒ นำเข้าข้อมูลสำรอง (ไฟล์ หรือ วางรหัส)</button>
    </div>
    ${!signup && users.length ? `
    <div class="known">
      <span>ผู้ใช้ในเครื่องนี้</span>
      <div>${users.map((u) => `<button class="chip" data-act="pick-user" data-name="${esc(u.username)}">${esc(u.username)}</button>`).join('')}</div>
    </div>` : ''}
    <p class="hint">ข้อมูลทั้งหมดเก็บไว้ในเครื่องนี้เท่านั้น ไม่มีการส่งออกไปที่ใด</p>
  </div>`;
  const focusEl = username ? $('#login-form [name=password]') : $('#login-form [name=username]');
  if (focusEl && !isMobile()) focusEl.focus();
}

/* ---------- render: main ---------- */
function render() {
  if (!state.user) return renderLogin();
  if (state.filter !== 'all' && !groupById(state.filter)) state.filter = 'all';
  const body =
    state.tab === 'history' ? renderHistory() : state.tab === 'settings' ? renderSettings() : state.tab === 'chart' ? renderCharts() : state.tab === 'analysis' ? renderAnalysis() : renderPort();
  $('#app').innerHTML = `
  <div class="shell">
    <header class="top">
      <div class="brand"><img src="icons/icon-192.png" alt=""><span>My-Port</span></div>
      <div class="top-actions">
        <button class="backup-btn" data-act="export" aria-label="สำรองข้อมูล">⤓ สำรอง</button>
        <button class="user-chip" data-act="user-menu">${esc(state.user.username)} <span aria-hidden="true">▾</span></button>
      </div>
    </header>
    <main class="main">${body}</main>
    <nav class="tabbar">
      ${[['port', 'พอร์ต'], ['chart', 'กราฟ'], ['analysis', 'วิเคราะห์'], ['history', 'ประวัติ'], ['settings', 'ตั้งค่า']]
        .map(([k, label]) => `<button class="${state.tab === k ? 'on' : ''}" data-act="tab" data-id="${k}">${ICON[k]}<span>${label}</span></button>`)
        .join('')}
    </nav>
  </div>`;
  attachCharts($('#app'));
}

/* ---------- กราฟ ---------- */
const MACRO = ['TH-GOLD', 'GC=F', 'THB=X', 'BTC-THB'];
const curRange = () => state.ranges[state.gran] || prices.DEFAULT_RANGE[state.gran];

const granChips = () => `
  <div class="seg" role="group" aria-label="ความถี่">
    ${Object.entries(prices.GRANS).map(([k, g]) => `<button class="${state.gran === k ? 'on' : ''}" data-act="gran" data-id="${k}">${g.label}</button>`).join('')}
  </div>`;
const rangeChips = () => `
  <div class="range-chips" role="group" aria-label="ช่วงเวลา">
    ${prices.GRANS[state.gran].ranges.map(([id, label]) => `<button class="chip ${curRange() === id ? 'on' : ''}" data-act="range" data-id="${id}">${label}</button>`).join('')}
  </div>`;
const chartControls = () => granChips() + rangeChips();

// ข้อมูลเก่าเกินไป → เตือน (ระบบดึงข้อมูลอาจหยุด หรือเครื่องยังไม่ได้ต่อเน็ต)
const ageDays = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 86400000 : null);
function staleWarn() {
  const out = [];
  const p = ageDays(prices.updatedAt());
  if (p != null && p > 1.5) out.push(`ราคาไม่ได้อัปเดตมา ${Math.floor(p)} วัน`);
  const i = ageDays(prices.insightsUpdatedAt());
  if (i != null && i > 3) out.push(`ข่าว/ข้อมูลพื้นฐานไม่ได้อัปเดตมา ${Math.floor(i)} วัน`);
  if (!out.length) return '';
  return `<div class="banner stale-banner"><span>⚠ ${out.join(' · ')} — ลองเปิดแอปตอนต่อเน็ต ถ้ายังเป็นอยู่ ระบบดึงข้อมูลอาจมีปัญหา แจ้งผู้ดูแล</span></div>`;
}
const priceNote = () =>
  prices.updatedAt()
    ? `${staleWarn()}<p class="muted small">ราคาอัปเดต ${esc(thDateTime(prices.updatedAt()))} · ที่มา Yahoo Finance · ราคาเป็นสกุลเงินของตลาด (ส่วนใหญ่ USD)</p>`
    : '<p class="muted small">กำลังโหลดราคา… (ต้องมีเน็ตครั้งแรก)</p>';

const purchaseDaysOf = (sid) => purchasesOf(sid).map((p) => Math.floor(Date.parse(p.date) / 86400000));

// รายวัน/รายเดือนต้องโหลดไฟล์ของหุ้นแต่ละตัวเพิ่ม → โหลดเสร็จแล้ววาดใหม่
function ensureDetail(symbols) {
  if (!prices.ready() || !prices.needsDetail(state.gran)) return;
  const need = [...new Set(symbols)].filter((sym) => prices.info(sym) && prices.detailState(sym) === 'loading');
  if (need.length) Promise.all(need.map((sym) => prices.loadDetail(sym))).then(refreshPrices);
}

// เนื้อหากล่องกราฟ (หน้าหุ้น / หน้าดูหุ้นอื่น) — แทนที่เฉพาะกล่องนี้เมื่อเปลี่ยนความถี่/ช่วง
function chartBoxInner(sym, sid = null) {
  if (!prices.ready()) return `${chartControls()}<p class="muted small center chart-empty">กำลังโหลดราคา…</p>`;
  if (!prices.info(sym)) {
    return `<p class="muted small chart-empty">ยังไม่มีข้อมูลราคาของ <b>${esc(sym)}</b> — ตรวจชื่อหุ้นให้ตรงกับตลาด (เช่น BRK-B) หรือแจ้งผู้ดูแลให้เพิ่มหุ้นนี้ในรายการดึงราคา</p>`;
  }
  const ser = prices.series(sym, state.gran, curRange());
  if (!ser) {
    if (prices.needsDetail(state.gran) && prices.detailState(sym) === 'loading') {
      ensureDetail([sym]);
      return `${chartControls()}<p class="muted small center chart-empty">กำลังโหลดกราฟ${prices.GRANS[state.gran].label}… (ต้องต่อเน็ตครั้งแรก)</p>`;
    }
    if (prices.needsDetail(state.gran) && prices.detailState(sym) === 'error') {
      return `${chartControls()}<p class="muted small center chart-empty">โหลดกราฟ${prices.GRANS[state.gran].label}ไม่ได้ — ต้องต่อเน็ต (จะโหลดใหม่เองเมื่อเน็ตกลับมา) หรือเลือก "รายสัปดาห์" ซึ่งดูได้แม้ไม่มีเน็ต</p>`;
    }
    return `${chartControls()}<p class="muted small center chart-empty">ไม่มีข้อมูล${prices.GRANS[state.gran].label}ของ ${esc(sym)} — ลองเลือก "รายสัปดาห์"</p>`;
  }
  return `${chartControls()}${ser.name ? `<p class="muted small chart-name">${esc(ser.name)}</p>` : ''}${lineChart(ser, { purchaseDays: sid ? purchaseDaysOf(sid) : [], unit: ser.intraday ? 'ราคาระหว่างวัน ทุก 30 นาที' : prices.GRANS[state.gran].unit })}${priceNote()}`;
}
const chartBox = (sym, sid = null) => `<div class="chart-box" data-sym="${esc(sym)}" data-sid="${sid || ''}">${chartBoxInner(sym, sid)}</div>`;

function renderCharts() {
  const tabs = [['mine', 'หุ้นของฉัน'], ['watch', 'หุ้นน่าสนใจ'], ['macro', 'ทอง & ค่าเงิน']];
  const head = `<div class="ctabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" class="${state.chartTab === k ? 'on' : ''}" data-act="ctab" data-id="${k}">${l}</button>`).join('')}</div>`;
  const body = state.chartTab === 'watch' ? renderWatch() : state.chartTab === 'macro' ? renderMacro() : renderMine();
  return head + body;
}

// ปุ่มช่วงเวลาแถวเดียว (หุ้นของฉัน / ทอง & ค่าเงิน): id, ป้าย, ความถี่, ช่วง, คีย์ % สำเร็จรูปใน prices.json (ใช้ตอนยังไม่มีกราฟ/ออฟไลน์)
const PERIODS = [
  ['1D', 'วันนี้', 'd', '1D', 'd'],
  ['1W', '1 สัปดาห์', 'd', '1W', 'w'],
  ['1M', '1 เดือน', 'd', '1M', 'm'],
  ['3M', '3 เดือน', 'd', '3M', null],
  ['1Y', '1 ปี', 'w', '1Y', 'y'],
  ['5Y', '5 ปี', 'w', '5Y', 'y5'],
];
const curPeriod = () => PERIODS.find((p) => p[0] === state.period) || PERIODS[0];
const periodChips = () => `
  <div class="range-chips" role="group" aria-label="ช่วงเวลา">
    ${PERIODS.map((p) => `<button class="chip ${state.period === p[0] ? 'on' : ''}" data-act="period" data-id="${p[0]}">${p[1]}</button>`).join('')}
  </div>`;
// กราฟของช่วงที่เลือก (null = ยังไม่โหลด/ไม่มี)
function periodSeries(sym) {
  if (!prices.ready()) return null;
  const [, , gran, range] = curPeriod();
  return prices.series(sym, gran, range);
}
// โหลดไฟล์รายวันของทุกตัวพร้อมกัน แล้ววาดใหม่ครั้งเดียว
function loadForPeriod(symbols) {
  const gran = curPeriod()[2];
  if (!prices.ready() || !prices.needsDetail(gran)) return;
  const need = [...new Set(symbols)].filter((sym) => prices.info(sym) && prices.detailState(sym) === 'loading');
  if (need.length) Promise.all(need.map((sym) => prices.loadDetail(sym))).then(refreshPrices);
}
// % ของช่วงที่เลือก: ใช้ค่าสำเร็จรูปจากราคาปิดรายวันก่อน (ตรงกับ "วันนี้" ทุกที่ในแอป และดูได้แม้ออฟไลน์)
// ช่วงที่ไม่มีค่าสำเร็จรูป (3 เดือน) → คำนวณจากกราฟ
function periodChange(sym, ser) {
  const k = curPeriod()[4];
  const v = k ? prices.info(sym)?.chg?.[k] : undefined;
  if (v != null) return v;
  return ser ? prices.change(ser).pct : null;
}
// เปิดกราฟเต็มจากแท็บนี้ → ใช้ความถี่/ช่วงเดียวกับที่เลือกไว้
function syncChartToPeriod() {
  const [, , gran, range] = curPeriod();
  state.gran = gran;
  state.ranges[gran] = range;
}

// เรียงลำดับในแท็บหุ้นของฉัน: ลำดับเดิม / คะแนน / % เปลี่ยนแปลง (ช่วงที่เลือก) / ชื่อ — แตะซ้ำ = สลับทิศ · "รวมทุกกลุ่ม" = ตารางเดียว
const MINE_SORTS = [['order', 'เดิม'], ['score', 'คะแนน'], ['chg', '% ขึ้น/ลง'], ['name', 'ชื่อ']];
const sortArrow = (dir) => (dir === 'asc' ? ' ↑' : ' ↓');
function mineSortChips() {
  return `
  <div class="sort-row" role="group" aria-label="เรียงลำดับ">
    <span class="muted small">เรียง</span>
    ${MINE_SORTS.map(([k, l]) => `<button class="chip ${state.mineSort === k ? 'on' : ''}" data-act="mine-sort" data-id="${k}">${l}${state.mineSort === k && k !== 'order' ? sortArrow(state.mineDir) : ''}</button>`).join('')}
    <button class="chip ${state.mineFlat ? 'on' : ''}" data-act="mine-flat">${state.mineFlat ? '✓ ' : ''}รวมกลุ่ม</button>
  </div>`;
}
// เปรียบเทียบตามที่เลือก (ค่าว่างอยู่ท้ายเสมอ)
function mineCompare(a, b) {
  const k = state.mineSort;
  if (k === 'order') return a.gi - b.gi || a.s.order - b.s.order;
  const dir = state.mineDir === 'asc' ? 1 : -1;
  const va = k === 'score' ? a.score : k === 'chg' ? a.v : a.s.symbol.toUpperCase();
  const vb = k === 'score' ? b.score : k === 'chg' ? b.v : b.s.symbol.toUpperCase();
  if (va == null && vb == null) return 0;
  if (va == null) return 1;
  if (vb == null) return -1;
  if (k === 'name') return dir * (va < vb ? -1 : va > vb ? 1 : 0); // ชื่อ: ↑ = A→Z
  return dir * (va - vb);
}

function renderMine() {
  const groups = groupsSorted();
  if (!groups.length) return `<div class="card empty"><div class="empty-ic">📊</div><h3>ยังไม่มีหุ้น</h3><p>เพิ่มกลุ่มและหุ้นในหน้าพอร์ตก่อน หรือดูแท็บ "หุ้นน่าสนใจ"</p></div>`;
  const label = curPeriod()[1];
  loadForPeriod(D().stocks.map((s) => s.symbol));
  // เตรียมข้อมูลทุกแถวก่อน แล้วค่อยเรียง
  const rows = groups.flatMap((g, gi) =>
    stocksOf(g.id).map((s) => {
      const info = prices.info(s.symbol);
      const ser = periodSeries(s.symbol);
      return { s, g, gi, info, ser, v: info ? periodChange(s.symbol, ser) : null, score: analysisFor(s.symbol)?.score ?? null };
    })
  );
  const rowHtml = ({ s, g, info, ser, v }) => {
    const last = ser ? ser.p[ser.p.length - 1] : info?.q?.last;
    const loading = !ser && info && prices.needsDetail(curPeriod()[2]) && prices.detailState(s.symbol) === 'loading';
    return `
        <button class="cg-row" data-act="stock-open" data-id="${s.id}">
          <span class="cg-name"><b>${state.mineFlat ? `<i class="dot" style="--gc:${esc(g.color)}"></i>` : ''}${esc(s.symbol)} ${scoreChip(s.symbol)}</b><small>${esc(s.description || info?.name || '')}</small></span>
          <span class="cg-spark">${ser ? sparkline(ser, 96, 30) : `<small class="muted">${!info ? 'ไม่มีข้อมูล' : loading ? 'กำลังโหลด…' : ''}</small>`}</span>
          <span class="cg-val">${info ? `<b class="${dirClass(v)}">${pctText(v)}</b><small>${last != null ? money(last, info.cur) : ''}</small>` : ''}</span>
        </button>`;
  };
  let html = `${periodChips()}${mineSortChips()}${priceNote()}`;
  if (state.mineFlat) {
    const list = [...rows].sort(mineCompare);
    html += `
    <section class="card chart-group">
      <div class="cg-head"><b>ทุกกลุ่ม</b><span class="muted small">${list.length} ตัว · เปลี่ยนแปลง ${esc(label)}</span></div>
      ${list.map(rowHtml).join('')}
    </section>`;
  } else {
    for (const g of groups) {
      const list = rows.filter((r) => r.g.id === g.id).sort(mineCompare);
      if (!list.length) continue;
      html += `
    <section class="card chart-group" style="--gc:${esc(g.color)}">
      <div class="cg-head"><i class="dot"></i><b>${esc(g.name)}</b><span class="muted small">เปลี่ยนแปลง ${esc(label)}</span></div>
      ${list.map(rowHtml).join('')}
    </section>`;
    }
  }
  return html + '<p class="muted small center">ป้าย 🟢/⚪/🟡/🔴 = คะแนนวิเคราะห์ (⚖ = สัญญาณขัดกัน) · แตะปุ่มเรียงที่เลือกอยู่ซ้ำเพื่อสลับ ↓/↑ · แตะที่หุ้นเพื่อดูกราฟ ข่าว และผลวิเคราะห์ละเอียด</p>';
}

// หุ้นน่าสนใจ — โหลดจากเน็ตทุกครั้งที่เปิด (เก็บไว้ 10 นาที) ไม่มีเน็ต = ไม่แสดง
const WATCH_BASIS = [['score', 'คะแนน'], ['name', 'ชื่อ A–Z'], ['d', 'วันนี้'], ['w', '1 สัปดาห์'], ['m', '1 เดือน'], ['y', '1 ปี'], ['y5', '5 ปี']];
// ป้ายคะแนนวิเคราะห์ข้างรหัสหุ้น เช่น 🟢 79 · ⚖ = สัญญาณขัดกัน · – = ข้อมูลน้อยเกินจะวิเคราะห์
function scoreChip(sym) {
  const a = analysisFor(sym);
  if (!a) return '<i class="sc-chip none" title="ข้อมูลน้อยเกินจะวิเคราะห์">–</i>';
  const L = analysis.LEVELS[a.level];
  return `<i class="sc-chip lv-${a.level}" title="${a.levelLabel || L.label} · คะแนน ${a.score}/100${a.mixed ? ' · สัญญาณขัดกัน' : ''}">${L.icon} ${a.score}${a.mixed ? ' ⚖' : ''}</i>`;
}
const watchScore = (it) => analysisFor(it.s)?.score ?? -Infinity;
const watchOffline = (why) =>
  `<div class="card empty"><div class="empty-ic">📡</div><h3>${why === 'offline' ? 'ต้องต่ออินเทอร์เน็ต' : 'โหลดข้อมูลไม่สำเร็จ'}</h3><p>หน้านี้แสดงเฉพาะตอนต่อเน็ต เพื่อให้เห็นราคาล่าสุดเสมอ</p><button class="btn ghost wide" data-act="watch-reload">ลองอีกครั้ง</button></div>`;
// เน็ตหลุด/กลับมา ขณะเปิดแท็บหุ้นน่าสนใจ → วาดใหม่
['online', 'offline'].forEach((ev) =>
  window.addEventListener(ev, () => {
    if (ev === 'online') {
      if (state.watch.status !== 'ok') state.watch = { status: 'idle', data: null, at: 0 };
      prices.clearDetailErrors();
      refreshChartBox();
    }
    if (state.user && state.tab === 'chart' && state.chartTab === 'watch' && !document.activeElement?.matches('input, select, textarea')) render();
  })
);

function renderWatch() {
  if (!navigator.onLine) return watchOffline('offline'); // ไม่มีเน็ต → ไม่แสดง แม้เคยโหลดไว้
  const w = state.watch;
  const stale = w.status === 'ok' && Date.now() - w.at > 10 * 60 * 1000;
  if (w.status === 'idle' || stale) {
    if (!stale) state.watch = { status: 'loading', data: null, at: 0 };
    else state.watch = { ...w, at: Date.now() }; // แสดงของเดิมระหว่างโหลดใหม่
    prices.loadWatch().then((res) => {
      if (res.data) state.watch = { status: 'ok', data: res.data, at: Date.now() };
      else if (state.watch.data) state.watch = { ...state.watch, at: Date.now() }; // โหลดใหม่ไม่ได้ → แสดงของเดิมต่อ (ยังต่อเน็ตอยู่)
      else state.watch = { status: res.offline ? 'offline' : 'error', data: null, at: Date.now() };
      if (state.user && state.tab === 'chart' && state.chartTab === 'watch' && !document.activeElement?.matches('input, select, textarea')) render();
    });
  }
  if (state.watch.status === 'loading') return '<div class="card empty"><div class="empty-ic">⏳</div><p>กำลังโหลดหุ้นน่าสนใจ…</p></div>';
  if (state.watch.status === 'offline' || state.watch.status === 'error') return watchOffline(state.watch.status);
  const data = state.watch.data;
  const basis = state.watchBasis;
  return `
    <div class="watch-search"><input type="search" class="watch-q" value="${esc(state.watchQ)}" placeholder="ค้นหารหัสหรือชื่อ เช่น ANT, Apple" aria-label="ค้นหาหุ้น" autocomplete="off" enterkeyhint="search"></div>
    <div class="range-chips" role="group" aria-label="เทียบการเปลี่ยนแปลง">${WATCH_BASIS.map(([k, l]) => `<button class="chip ${basis === k ? 'on' : ''}" data-act="wbasis" data-id="${k}">${l}${basis === k ? sortArrow(state.watchDir) : ''}</button>`).join('')}</div>
    <div id="watch-list">${watchListHtml(data)}</div>
    <p class="muted small center">กราฟย่อ = 1 ปีล่าสุด · แตะเพื่อดูกราฟเต็ม และเพิ่มเข้าพอร์ตได้</p>`;
}

const normQ = (q) => String(q || '').trim().toLowerCase();
function watchRow(it, basis, mine) {
  const v = it.chg?.[basis === 'score' || basis === 'name' ? 'd' : basis] ?? null; // เรียงตามคะแนน/ชื่อ → แสดง % วันนี้
  const sp = Array.isArray(it.sp) && it.sp.length > 1 ? { t: it.sp.map((_, i) => i), p: it.sp.map(Number) } : null;
  return `
        <button class="cg-row" data-act="sym-open" data-sym="${esc(it.s)}">
          <span class="cg-name"><b>${esc(it.s)} ${scoreChip(it.s)}${mine ? ' <i class="tag-mine">มีในพอร์ต</i>' : ''}</b><small>${esc(it.name || '')}</small></span>
          <span class="cg-spark">${sp ? sparkline(sp, 96, 30, { neutral: true }) : ''}</span>
          <span class="cg-val"><b class="${dirClass(v)}">${pctText(v)}</b><small>${money(Number(it.last) || 0, it.cur)}</small></span>
        </button>`;
}

function watchListHtml(data) {
  const owned = new Set(D().stocks.map((s) => s.symbol.toUpperCase()));
  const basis = state.watchBasis;
  const basisLabel = WATCH_BASIS.find((b) => b[0] === basis)[1];
  const dirText = basis === 'name' ? (state.watchDir === 'asc' ? 'A→Z' : 'Z→A') : state.watchDir === 'asc' ? 'น้อยไปมาก' : 'มากไปน้อย';
  const sortText = (basis === 'score' ? 'เรียงตามคะแนนวิเคราะห์' : basis === 'name' ? 'เรียงตามชื่อ' : `เรียงตามการเปลี่ยนแปลง${basisLabel}`) + ` ${dirText}` + (basis === 'score' || basis === 'name' ? ' (ตัวเลขขวา = % วันนี้)' : '');
  // แตะปุ่มที่เลือกอยู่ซ้ำ = สลับทิศ (ค่าว่างอยู่ท้ายเสมอ)
  const dirW = state.watchDir === 'asc' ? 1 : -1;
  const valOf = (it) => (basis === 'score' ? (analysisFor(it.s)?.score ?? null) : basis === 'name' ? String(it.s).toUpperCase() : it.chg?.[basis] ?? null);
  const byChg = (a, b) => {
    const va = valOf(a);
    const vb = valOf(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (basis === 'name') return (va < vb ? -1 : va > vb ? 1 : 0) * dirW; // ↑ = A→Z
    return dirW * (va - vb);
  };
  const q = normQ(state.watchQ);
  // ค้นหา: รวมทุกหมวด รวมหุ้นที่มีในพอร์ต (ติดป้าย) — ตัวที่รหัสตรงเป๊ะขึ้นก่อน
  if (q) {
    const seen = new Set();
    const hits = [];
    for (const c of data.cats || [])
      for (const it of c.items || []) {
        const sym = String(it.s).toUpperCase();
        if (seen.has(sym)) continue;
        if (sym.toLowerCase().includes(q) || String(it.name || '').toLowerCase().includes(q)) {
          seen.add(sym);
          hits.push({ ...it, cat: c.cat });
        }
      }
    hits.sort((a, b) => (String(b.s).toLowerCase() === q) - (String(a.s).toLowerCase() === q) || byChg(a, b));
    if (!hits.length)
      return `<div class="card empty"><div class="empty-ic">🔍</div><h3>ไม่พบ "${esc(state.watchQ.trim())}"</h3><p>ค้นได้เฉพาะหุ้นในรายการที่ระบบดึงราคาไว้ (${(data.cats || []).reduce((n, c) => n + (c.items || []).length, 0)} ตัว) · อยากได้ตัวไหนเพิ่ม แจ้งคนดูแลแอปให้เพิ่มรหัสหุ้น</p></div>`;
    return `
    <p class="muted small">ผลการค้นหา ${hits.length} ตัว · ${esc(sortText)} · ข้อมูล ${esc(thDateTime(data.updatedAt))}</p>
    <section class="card chart-group watch">
      <div class="cg-head"><b>ผลการค้นหา</b><span class="muted small">${hits.length} ตัว</span></div>
      ${hits.map((it) => watchRow(it, basis, owned.has(String(it.s).toUpperCase()))).join('')}
    </section>`;
  }
  let html = `<p class="muted small">ไม่รวมหุ้นที่มีในพอร์ตแล้ว (ค้นหาเพื่อดูได้) · ${esc(sortText)} · ป้าย 🟢/⚪/🟡/🔴 = คะแนนวิเคราะห์ · ข้อมูล ${esc(thDateTime(data.updatedAt))}</p>`;
  for (const c of data.cats || []) {
    const items = (c.items || []).filter((it) => !owned.has(String(it.s).toUpperCase())).sort(byChg);
    if (!items.length) continue;
    html += `
    <section class="card chart-group watch">
      <div class="cg-head"><b>${esc(c.cat)}</b><span class="muted small">${items.length} ตัว</span></div>
      ${items.map((it) => watchRow(it, basis, false)).join('')}
    </section>`;
  }
  return html;
}

// ทอง & ค่าเงิน — ใช้ราคาที่เก็บในเครื่องได้ (บอกเวลาข้อมูลเสมอ)
function renderMacro() {
  if (!prices.ready()) return '<div class="card empty"><div class="empty-ic">⏳</div><p>กำลังโหลดราคา… (ต้องมีเน็ตครั้งแรก)</p></div>';
  const [pid, plabel] = curPeriod();
  loadForPeriod(MACRO);
  let html = periodChips();
  for (const sym of MACRO) {
    const x = prices.info(sym);
    if (!x || !x.q) continue;
    const diff = x.q.last - x.q.prev;
    const d = x.chg?.d ?? null;
    const ser = periodSeries(sym);
    const pv = periodChange(sym, ser);
    const big = sym === 'THB=X' ? `1 USD = ${x.q.last.toFixed(2)} บาท` : money(x.q.last, x.cur);
    const diffText = sym === 'THB=X' ? Math.abs(diff).toFixed(2) + ' บาท' : money(Math.abs(diff), x.cur);
    // แถวล่าง: วันนี้ / 1 สัปดาห์ / 1 เดือน / 1 ปี / 5 ปี — ช่วงที่เลือกอยู่จะถูกเน้น
    const chgRow = PERIODS.filter((p) => p[4] || p[0] === pid)
      .map((p) => {
        const v = p[0] === pid ? pv : x.chg?.[p[4]] ?? null;
        return `<span class="${p[0] === pid ? 'sel' : ''}">${p[1]} <b class="${dirClass(v)}">${pctText(v)}</b></span>`;
      })
      .join('');
    html += `
    <button class="card macro" data-act="sym-open" data-sym="${esc(sym)}">
      <div class="m-head"><b>${esc(x.name || sym)} ${scoreChip(sym)}</b><span class="muted small">${esc(thDateTime(x.q.at * 1000))}</span></div>
      <div class="m-body">
        <div>
          <div class="m-big">${big}</div>
          <div class="m-today ${dirClass(d)}">${d == null ? '' : d >= 0 ? '▲ +' : '▼ −'}${diffText} (${d == null ? '—' : Math.abs(d).toFixed(2) + '%'}) <span class="muted">วันนี้</span></div>
        </div>
        <div class="m-spark">${ser ? sparkline(ser, 110, 40) : ''}<small class="muted">${esc(plabel)}</small></div>
      </div>
      <div class="m-chg">${chgRow}</div>
      ${sym === 'BTC-THB' ? '<p class="muted small m-note">คำนวณจาก BTC/USD × ค่าเงินบาท — อาจต่างจากราคาในกระดานเทรดไทย (เช่น Bitkub) เล็กน้อย · คริปโตซื้อขาย 24 ชม. "วันนี้" นับตั้งแต่ 07:00 น.</p>' : ''}
      ${sym === 'TH-GOLD' ? '<p class="muted small m-note">ประมาณจาก ราคาทองโลก × ค่าเงินบาท (บาททองคำ 15.244 กรัม, 96.5%) — อาจต่างจากราคาประกาศของสมาคมค้าทองคำเล็กน้อย</p>' : ''}
    </button>`;
  }
  return html + '<p class="muted small center">แตะการ์ดเพื่อดูกราฟเต็ม (รายวัน / รายสัปดาห์ / รายเดือน) · อัปเดตทุก ~3 ชั่วโมง</p>';
}

// หน้าดูหุ้น/ทอง/ค่าเงินที่ไม่ได้อยู่ในพอร์ต
function openSymbolSheet(sym) {
  const own = D().stocks.find((s) => s.symbol.toUpperCase() === sym.toUpperCase());
  if (own) return stockSheet(own);
  const canAdd = !MACRO.includes(sym);
  openSheet(`
    <h3>${esc(sym === 'THB=X' ? 'USD/THB' : sym === 'BTC-THB' ? 'BTC/THB' : sym)}</h3>
    ${chartBox(sym)}
    ${sheetNewsHtml(sym)}
    ${canAdd ? `<button class="btn primary wide" data-act="sym-add" data-sym="${esc(sym)}">＋ เพิ่ม ${esc(sym)} เข้าพอร์ต</button>` : ''}
    <div class="sheet-actions one"><button class="btn ghost" data-act="sheet-cancel">ปิด</button></div>`);
  attachCharts($('#sheet-root'));
}

// ราคาโหลดเสร็จ → วาดกราฟที่แสดงอยู่ใหม่ (ไม่รบกวนตอนกำลังพิมพ์)
function refreshPrices() {
  if (!state.user) return;
  refreshChartBox();
  if (!document.activeElement?.matches('input, select, textarea') && (state.tab === 'port' || state.tab === 'chart' || state.tab === 'analysis')) render();
}
function refreshChartBox() {
  const box = $('#sheet-root .chart-box');
  if (!box) return;
  box.innerHTML = chartBoxInner(box.dataset.sym, box.dataset.sid || null);
  attachCharts(box);
}

/* ---------- วิเคราะห์ ---------- */
const DIR_TEXT = { up: '↗ ขาขึ้น', down: '↘ ขาลง', side: '→ ไซด์เวย์' };
const FX_DIR_TEXT = { up: '↗ ดอลลาร์แข็งขึ้น', down: '↘ ดอลลาร์อ่อนลง', side: '→ ทรงตัว' };
const dirText = (a) => (a.kind === 'fx' ? FX_DIR_TEXT : DIR_TEXT)[a.direction];
const CONF_TEXT = { high: 'ความมั่นใจสูง', mid: 'ความมั่นใจกลาง', low: 'ความมั่นใจต่ำ' };
const analysisStamp = () => (prices.updatedAt() || '') + '|' + (prices.insightsUpdatedAt() || '');
const analysisFor = (sym) => {
  if (!prices.ready()) return null;
  const k = String(sym).toUpperCase();
  if (!prices.info(k)) return null;
  if (analysis.ASSET_KIND[k]) return analysis.analyzeAsset(k, prices.info(k), analysisStamp(), prices.insight(k), { info: prices.info });
  return analysis.analyze(k, prices.info(k), analysisStamp(), prices.insight(k));
};
const analysisOf = (s) => analysisFor(s.symbol);
const newsDate = (t) => (t ? new Date(t * 1000).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '');
const lvLabel = (a) => a.levelLabel || analysis.LEVELS[a.level].label;
const levelBadge = (a) => (a ? `<span class="lv lv-${a.level}">${analysis.LEVELS[a.level].icon} ${lvLabel(a)}</span>` : '<span class="lv">ไม่มีข้อมูล</span>');
const ASSET_TITLE = { 'TH-GOLD': 'ทองไทย 96.5%', 'GC=F': 'ทองโลก', 'THB=X': 'USD/THB', 'BTC-THB': 'BTC/THB (Bitkub)' };
const symTitle = (sym) => ASSET_TITLE[String(sym).toUpperCase()] || sym;

// ---------- ประวัติคะแนน (เก็บวันละ 1 ค่าต่อหุ้น ในข้อมูลของผู้ใช้) ----------
const dayKey = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
function recordScores(list) {
  if (!prices.insightsUpdatedAt()) return; // รอข้อมูลพื้นฐานก่อน — ไม่ให้ประวัติปนคะแนนคนละแบบ
  if (!D().scoreLog) D().scoreLog = {};
  const today = dayKey();
  let changed = false;
  for (const { s, a } of list) {
    if (!a) continue;
    const k = s.symbol.toUpperCase();
    const log = D().scoreLog[k] || (D().scoreLog[k] = []);
    const lastE = log[log.length - 1];
    if (lastE && lastE[0] === today) {
      if (lastE[1] !== a.score) { lastE[1] = a.score; changed = true; }
    } else {
      log.push([today, a.score]);
      if (log.length > 180) log.splice(0, log.length - 180);
      changed = true;
    }
  }
  if (changed) commitSoon();
}
// คะแนนเมื่อ ~N วันก่อน (ค่าที่ใกล้ที่สุดที่ไม่ใหม่กว่านั้น)
function scoreAgo(sym, days) {
  const log = (D().scoreLog || {})[String(sym).toUpperCase()];
  if (!log || !log.length) return null;
  const target = dayKey() - days;
  const tol = days <= 7 ? 3 : 10;
  let v = null;
  for (const [d, sc] of log) if (d <= target && d >= target - tol) v = sc;
  return v;
}
function scoreChangeHtml(sym, score) {
  const ago = scoreAgo(sym, 7);
  if (ago == null) return '';
  const d = score - ago;
  if (d === 0) return '<span class="sc-chg flat">= 7 วัน</span>';
  return `<span class="sc-chg ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'}${Math.abs(d)} จาก 7 วันก่อน</span>`;
}

// ข่าวล่าสุด (ไทย + อังกฤษ) — แตะเปิดอ่านที่เว็บต้นทาง
function newsListHtml(news, max = 6) {
  if (!news || !news.length) return '<p class="muted small">ยังไม่มีข่าวในช่วง 30 วัน</p>';
  return `<ul class="news-list">${news
    .slice(0, max)
    .map((n) => `<li class="tone-${n.tone > 0 ? 'pos' : n.tone < 0 ? 'neg' : 'neu'}"><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><small>${n.lang === 'th' ? '🇹🇭' : '🌐'} ${esc(n.pub)}${n.t ? ' · ' + esc(newsDate(n.t)) : ''}</small></li>`)
    .join('')}</ul>`;
}

// ความสนใจ: ข่าว 7 วันเทียบช่วงก่อน · คนเข้าดู Wikipedia เทียบค่าเฉลี่ย 30 วัน
function interestHtml(it) {
  if (!it) return '<p class="muted small">ยังไม่มีข้อมูลความสนใจ</p>';
  const rows = [];
  if (it.news) {
    const r = it.news.ratio;
    const trend = r == null ? '' : r >= 2 ? ' — <b class="hot">มากกว่าปกติ</b>' : r <= 0.5 ? ' — น้อยกว่าปกติ' : ' — ใกล้เคียงปกติ';
    if (it.news.capped) rows.push(`<li>📰 ข่าวเยอะมาก — 7 วันล่าสุด ~${it.news.n7} ชิ้น (30 วันเกิน ${it.news.n30} ชิ้น)</li>`);
    else rows.push(`<li>📰 ข่าว 7 วันล่าสุด ~${it.news.n7} ชิ้น${it.news.ratio != null ? ` (ช่วงก่อนหน้า ~${it.news.perWeek}/สัปดาห์)` : ''}${trend}</li>`);
  }
  if (it.wiki) {
    const c = it.wiki.change;
    const trend = c >= 0.3 ? ' — <b class="hot">คนสนใจเพิ่มขึ้น</b>' : c <= -0.3 ? ' — คนสนใจลดลง' : '';
    rows.push(`<li>👥 คนเข้าดูหน้า Wikipedia ~${it.wiki.avg7.toLocaleString('en-US')}/วัน (${c >= 0 ? '+' : ''}${Math.round(c * 100)}% จากค่าเฉลี่ย 30 วัน)${trend}</li>`);
  }
  return `<ul class="interest-list">${rows.join('')}</ul>`;
}

// ตารางแยกคะแนน
function partsTableHtml(parts) {
  return `<table class="ad-parts"><tbody>${parts
    .map((x) => `
      <tr class="pt-${x.tone}">
        <td class="pt-label"><b>${esc(x.label)}</b><small>${esc(x.note)}</small></td>
        <td class="pt-score">${x.pts == null ? '<small class="muted">ไม่นับ</small>' : `<b>${x.pts}</b><small>/${x.max}</small>`}<i class="pt-bar"><i style="width:${x.pts == null ? 0 : Math.round((100 * x.pts) / x.max)}%"></i></i></td>
      </tr>`)
    .join('')}</tbody></table>`;
}

// ส่วนสรุปผลวิเคราะห์ในหน้าหุ้น/หน้าดูหุ้นอื่น + ข่าว
function sheetNewsHtml(sym, sid = null) {
  const a = analysisFor(sym);
  if (!a) return '';
  return `
    <div class="sheet-news">
      <button class="an-mini" data-act="an-open" data-sym="${esc(sym)}" data-sid="${sid || ''}">
        <span><b>ผลวิเคราะห์</b> ${levelBadge(a)} <span class="an-dir dir-${a.direction}">${DIR_TEXT[a.direction]}</span></span>
        <span class="an-mini-score"><b>${a.score}</b>/100 · ดูรายละเอียด ›</span>
      </button>
      <h4>ข่าวล่าสุด</h4>
      ${newsListHtml(a.news, 5)}
    </div>`;
}

// หน้าต่างรายละเอียดผลวิเคราะห์
function openAnalysisSheet(sym, sid = null) {
  const a = analysisFor(sym);
  if (!a) return toast('ยังไม่มีข้อมูลราคาของหุ้นนี้');
  const info = prices.info(sym);
  const s = sid ? stockById(sid) : null;
  const ago7 = scoreAgo(sym, 7);
  const ago30 = scoreAgo(sym, 30);
  const owned = D().stocks.some((x) => x.symbol.toUpperCase() === String(sym).toUpperCase());
  const canAdd = !owned && !MACRO.includes(sym);
  openSheet(`
    <h3>${esc(symTitle(sym))} <small class="muted">${esc(s?.description || info?.name || '')}</small></h3>
    <div class="ad-top lvb-${a.level}">
      <div class="ad-score"><b>${a.score}</b><small>/100</small>${a.rawScore !== a.score ? `<em class="ad-raw">ก่อนปรับ ${a.rawScore}</em>` : ''}</div>
      <div class="ad-meta">
        <div>${levelBadge(a)} <span class="an-dir dir-${a.direction}">${dirText(a)}</span></div>
        <div class="ad-split">
          <span>${a.kind === 'fx' ? 'ดัชนีจังหวะแลกเงิน' : 'ราคา'} <b>${a.priceScore}</b><small> (${a.weights.price}%)</small></span>
          ${a.fundScore != null ? `<span>พื้นฐาน &amp; ข่าว <b>${a.fundScore}</b><small> (${a.weights.fund}%)</small></span>` : a.kind === 'fx' ? '' : a.kind ? '<span class="muted">ไม่มีงบการเงิน — ใช้ราคาอย่างเดียว</span>' : '<span class="muted">ไม่มีข้อมูลพื้นฐาน — ใช้คะแนนราคา</span>'}
        </div>
        <div class="muted small">${esc(a.confidence.text)}${ago7 != null || ago30 != null ? ` · คะแนนเมื่อ ${[ago7 != null ? `7 วันก่อน ${ago7}` : null, ago30 != null ? `30 วันก่อน ${ago30}` : null].filter(Boolean).join(', ')}` : ''}</div>
      </div>
    </div>
    <div class="an-bar"><i style="width:${a.score}%"></i></div>

    ${a.levelNote ? `<div class="ad-override">🔴 ${esc(a.levelNote)}</div>` : ''}
    ${a.mixed ? `<div class="ad-mixed">⚖ ${esc(a.mixed.text)}</div>` : ''}

    <section class="ad-guide">
      <h4>แนวทาง</h4>
      <p class="ad-title">${esc(a.guidance.title)}</p>
      ${a.guidance.steps.length ? `<ul>${a.guidance.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    </section>

    <section>
      <h4>ราคาสำคัญ</h4>
      <table class="ad-levels"><tbody>${a.guidance.levels.map((x) => `<tr><td>${esc(x.label)}</td><td class="r"><b>${esc(x.text)}</b></td><td class="r muted">${x.diff ? esc(x.diff) : ''}</td></tr>`).join('')}</tbody></table>
    </section>

    <section>
      <h4>${a.kind === 'fx' ? 'คะแนนจังหวะแลกดอลลาร์' : 'คะแนนราคา'} <b>${a.priceScore}</b>/100</h4>
      ${partsTableHtml(a.priceParts)}
    </section>

    <section>
      ${a.kind ? '' : `<h4>คะแนนพื้นฐาน &amp; ข่าว ${a.fundScore != null ? `<b>${a.fundScore}</b>/100` : '<span class="muted">— ไม่นับ</span>'}</h4>
      ${a.fundScore != null && a.fundCoverage < 100 ? `<p class="muted small">คิดจากส่วนที่มีข้อมูล ${a.fundCoverage} จาก 100 แล้วเทียบเป็น 100</p>` : ''}
      ${partsTableHtml(a.fundParts)}`}
    </section>

    ${a.notes.length ? `<section><h4>ข้อสังเกตเพิ่มเติม</h4><ul class="an-reasons">${a.notes.map((r) => `<li class="r-${r.tone}">${esc(r.text)}</li>`).join('')}</ul></section>` : ''}

    <section><h4>ความสนใจ</h4>${interestHtml(a.interest)}<p class="muted small">ความสนใจแสดงเป็นข้อมูลประกอบ ไม่ได้นำมาคิดคะแนน</p></section>
    <section><h4>ข่าวล่าสุด</h4>${newsListHtml(a.news, 8)}</section>

    <p class="muted small">ราคาอัปเดต ${prices.updatedAt() ? esc(thDateTime(prices.updatedAt())) : '—'} · ข่าว/พื้นฐาน ${prices.insightsUpdatedAt() ? esc(thDateTime(prices.insightsUpdatedAt())) : '—'} · สูตรอัตโนมัติ <b>ไม่ใช่คำแนะนำการลงทุน</b></p>
    ${canAdd ? `<button class="btn primary wide" data-act="sym-add" data-sym="${esc(sym)}">＋ เพิ่ม ${esc(sym)} เข้าพอร์ต</button>` : ''}
    <div class="sheet-actions ${sid ? '' : 'one'}">${sid && stockById(sid) ? `<button class="btn ghost" data-act="stock-open" data-id="${sid}">‹ กลับหน้าหุ้น</button>` : ''}<button class="btn ghost" data-act="sheet-cancel">ปิด</button></div>`);
}

// ---------- แผนงบ ----------
// หุ้นที่อยู่ในขอบเขตของแผน (ทั้งพอร์ต / กลุ่มเดียว)
function planStocks() {
  const plan = D().plan || store.defaultPlan();
  const scope = plan.scope !== 'all' && groupById(plan.scope) ? plan.scope : 'all'; // กลุ่มถูกลบ → ทั้งพอร์ต
  const list = scope === 'all' ? groupsSorted().flatMap((g) => stocksOf(g.id)) : stocksOf(scope);
  return list.map((s) => ({ id: s.id, s, a: analysisOf(s), total: stockTotal(s) }));
}

const PLAN_METHODS = [
  ['equal', 'เท่ากันทุกตัว'],
  ['balance', 'เติมตัวที่ซื้อน้อย'],
  ['score', 'ตามผลวิเคราะห์'],
];
const PLAN_HINT = {
  equal: 'แบ่งงบเท่ากันทุกตัว',
  balance: 'เติมเงินให้ตัวที่ยอดซื้อรวมน้อยที่สุดก่อน จนเท่าตัวถัดไป แล้วไล่ขึ้นไป — ให้แต่ละตัวมียอดใกล้เคียงกัน (พอร์ตสมดุลขึ้น)',
  score: 'แบ่งตามสถานะ: 🟢 ได้มากสุด → ⚪ → 🟡 → 🔴 น้อยสุดเสมอ (ภายในสถานะเดียวกัน คะแนนสูงได้มากกว่า)',
};

function planResultsHtml() {
  const plan = D().plan || store.defaultPlan();
  const items = planStocks();
  if (!items.length) return '<p class="muted small">ยังไม่มีหุ้นในขอบเขตนี้</p>';
  if (!(plan.budget > 0)) return `<p class="muted small">${esc(PLAN_HINT[plan.method] || '')} — ใส่งบลงทุนด้านบน แล้วระบบจะแบ่งให้</p>`;
  const alloc = analysis.allocate(items, plan.budget, { method: plan.method, excludeReview: plan.excludeReview });
  const rows = items
    .map(({ id, s, a, total }) => {
      const amt = alloc.get(id) || 0;
      const skipped = plan.excludeReview && a && a.level === 'review';
      return `
      <li class="${a && a.level === 'review' ? 'flagged' : ''}">
        <span class="pl-sym"><b>${esc(s.symbol)}</b>${levelBadge(a)}${plan.method === 'balance' ? `<small class="muted">ซื้อแล้ว ${fmtShort(Math.round(total))}</small>` : ''}</span>
        <span class="pl-amt">${skipped ? '<small class="muted">ไม่ใส่เงิน</small>' : `${fmtShort(amt)} <small>บาท</small>`}</span>
        ${a && a.level === 'review' ? `<span class="pl-note">⚠ ${esc(a.guidance.title)}</span>` : ''}
      </li>`;
    })
    .join('');
  const sum = [...alloc.values()].reduce((x, y) => x + y, 0);
  const nReview = items.filter((x) => x.a && x.a.level === 'review').length;
  // แผนที่ไม่ได้แบ่งตามสถานะ แต่ยังใส่เงินให้ตัว 🔴/🟡 → เตือนว่าขัดกับแนวทาง
  const fundedReview = items.filter((x) => x.a && x.a.level === 'review' && (alloc.get(x.id) || 0) > 0);
  const fundedWatch = items.filter((x) => x.a && x.a.level === 'watch' && (alloc.get(x.id) || 0) > 0);
  const conflict = plan.method !== 'score' && (fundedReview.length || fundedWatch.length)
    ? `<div class="plan-warn">⚠ แผนนี้ไม่ได้ปรับตามผลวิเคราะห์: ${fundedReview.length ? `ตัว 🔴 ${fundedReview.map((x) => esc(x.s.symbol)).join(', ')} ยังได้เงิน (แนวทาง: หยุดเพิ่มเงิน)` : ''}${fundedReview.length && fundedWatch.length ? ' · ' : ''}${fundedWatch.length ? `ตัว 🟡 ${fundedWatch.map((x) => esc(x.s.symbol)).join(', ')} ได้เท่าตัวอื่น (แนวทาง: ชะลอ)` : ''} — ถ้าจะทำตามแนวทาง เลือก "ตามผลวิเคราะห์"${fundedReview.length ? ' หรือติ๊ก "ไม่ใส่เงินในตัว 🔴"' : ''}</div>`
    : '';
  return `
    <p class="muted small">${esc(PLAN_HINT[plan.method] || '')}</p>
    ${conflict}
    <ul class="plan-list">${rows}</ul>
    <div class="confirm-total"><span>รวม ${items.length} ตัว${nReview ? ` · ⚠ ควรพิจารณา ${nReview} ตัว` : ''}</span><b>${fmtShort(sum)} บาท</b></div>
    <button class="btn primary wide" data-act="plan-apply">ใส่ยอดลงช่อง "รอบล่าสุด" ในหน้าพอร์ต</button>
    <p class="muted small">ปุ่มนี้แค่ใส่ตัวเลขให้ — ยังต้องติ๊ก ☐ และกดบันทึกในหน้าพอร์ตเองเหมือนเดิม</p>`;
}

function renderAnalysis() {
  const groups = groupsSorted();
  if (!D().stocks.length) return `<div class="card empty"><div class="empty-ic">🧭</div><h3>ยังไม่มีหุ้น</h3><p>เพิ่มกลุ่มและหุ้นในหน้าพอร์ตก่อน แล้วระบบจะวิเคราะห์ให้</p></div>`;
  if (!prices.ready()) return '<div class="card empty"><div class="empty-ic">⏳</div><p>กำลังโหลดราคา… (ต้องมีเน็ตครั้งแรก)</p></div>';
  const plan = D().plan || store.defaultPlan();
  const all = groups.flatMap((g) => stocksOf(g.id).map((s) => ({ s, g, a: analysisOf(s) })));
  const assets = MACRO.map((sym) => ({ sym, a: analysisFor(sym) })).filter((x) => x.a);
  recordScores([...all, ...assets.map((x) => ({ s: { symbol: x.sym }, a: x.a }))]);
  const flagged = all.filter((x) => x.a && x.a.level === 'review');
  const mixedList = all.filter((x) => x.a && x.a.mixed && x.a.level !== 'review');

  // กระจุกตัว: หุ้นตัวไหนเกิน 25% ของยอดซื้อรวมทั้งพอร์ต
  const totalAll = all.reduce((a, x) => a + stockTotal(x.s), 0);
  const heavy = all.length >= 4 && totalAll > 0 ? all.filter((x) => stockTotal(x.s) / totalAll > 0.25) : [];

  const card = ({ s, g, a }) => {
    if (!a) return `<div class="an-card"><div class="an-head"><b>${esc(s.symbol)}</b><span class="muted small">ไม่มีข้อมูลราคา</span></div></div>`;
    return `
    <button class="an-card lvb-${a.level}" data-act="an-open" data-sym="${esc(s.symbol.toUpperCase())}" data-sid="${s.id}" style="--gc:${esc(g.color)}">
      <div class="an-head">
        <span class="an-sym"><i class="dot"></i><b>${esc(s.symbol)}</b><small>${esc(s.description || '')}</small></span>
        <span class="an-score"><span><b>${a.score}</b><small>/100</small></span>${scoreChangeHtml(s.symbol, a.score)}</span>
      </div>
      <div class="an-bar"><i style="width:${a.score}%"></i></div>
      <div class="an-sub">${levelBadge(a)}<span class="an-dir dir-${a.direction}">${DIR_TEXT[a.direction]}</span>${a.mixed ? '<span class="an-mixed">⚖ สัญญาณขัดกัน</span>' : ''}${a.confidence.level === 'low' ? '<span class="muted small">ข้อมูลน้อย</span>' : ''}</div>
      ${a.levelNote ? `<div class="an-override">ปรับเป็น 🔴: ราคาอ่อนแอมาก — คะแนนลดจาก ${a.rawScore} เป็น ${a.score} · แตะดูเหตุผล</div>` : ''}
      <div class="an-guide-line">${esc(a.guidance.title)}</div>
      <div class="an-foot muted small"><span>ราคา ${a.priceScore}${a.fundScore != null ? ` · พื้นฐาน ${a.fundScore}` : ' · ใช้คะแนนราคา'}</span><span>รายละเอียด ›</span></div>
    </button>`;
  };

  return `
  ${staleWarn()}
  <div class="banner info-banner">
    <span>วิเคราะห์ด้วยสูตรอัตโนมัติจาก<b>ราคาย้อนหลัง</b> + <b>การเติบโต/นักวิเคราะห์/โทนข่าว</b> — โทนข่าวประเมินจากหัวข่าวคร่าวๆ ใช้ประกอบการตัดสินใจ <b>ไม่ใช่คำแนะนำการลงทุน</b> · แตะหุ้นเพื่อดูคะแนนแยกส่วนและแนวทาง</span>
  </div>

  ${heavy.length ? `<div class="banner heavy-banner"><span>⚖ พอร์ตกระจุกตัว: ${heavy.map((x) => `<b>${esc(x.s.symbol)}</b> ${Math.round((100 * stockTotal(x.s)) / totalAll)}%`).join(', ')} ของยอดซื้อรวม — ถ้าตัวนี้ร่วงจะกระทบทั้งพอร์ต ลองใช้แผน "เติมตัวที่ซื้อน้อย"</span></div>` : ''}

  <section class="card plan-card">
    <h3>วางแผนงบลงทุน</h3>
    <form data-form="plan" class="form" novalidate>
      <div class="row2">
        <label>งบลงทุน (บาท)<input name="budget" inputmode="decimal" value="${plan.budget || ''}" placeholder="เช่น 5000"></label>
        <label>ขอบเขต
          <select name="scope">
            <option value="all" ${plan.scope === 'all' ? 'selected' : ''}>ทั้งพอร์ต</option>
            ${groups.map((g) => `<option value="${g.id}" ${plan.scope === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="seg seg3" role="group" aria-label="วิธีแบ่งงบ">
        ${PLAN_METHODS.map(([k, l]) => `<button type="button" class="${plan.method === k ? 'on' : ''}" data-act="plan-method" data-id="${k}">${l}</button>`).join('')}
      </div>
      <label class="check-line"><input type="checkbox" name="excludeReview" ${plan.excludeReview ? 'checked' : ''}> ไม่ใส่เงินในตัว 🔴 ควรพิจารณา</label>
    </form>
    <div id="plan-results">${planResultsHtml()}</div>
  </section>

  ${flagged.length ? `
  <section class="card review-card">
    <h3>⚠ ควรพิจารณา (${flagged.length})</h3>
    <p class="muted small">แนวโน้มอ่อนแอชัดเจน — ทบทวนว่ายังเชื่อในหุ้นตัวนี้ไหม ถือต่อ ลด หรือขาย แล้วอ่านข่าวประกอบก่อนตัดสินใจ</p>
    ${flagged.map(card).join('')}
  </section>` : ''}

  ${mixedList.length ? `
  <section class="card mixed-card">
    <h3>⚖ สัญญาณขัดกัน (${mixedList.length})</h3>
    <p class="muted small">ราคากับพื้นฐาน/นักวิเคราะห์ไปคนละทาง — เป็นได้ทั้งโอกาสและความเสี่ยง ควรอ่านข่าวประกอบ</p>
    ${mixedList.map(card).join('')}
  </section>` : ''}

  ${groups.map((g) => {
    const list = all.filter((x) => x.g.id === g.id);
    if (!list.length) return '';
    return `
    <section class="card an-group" style="--gc:${esc(g.color)}">
      <div class="cg-head"><i class="dot"></i><b>${esc(g.name)}</b><span class="muted small">คะแนน 0–100</span></div>
      ${list.map(card).join('')}
    </section>`;
  }).join('')}

  ${assets.length ? `
  <section class="card an-group asset-group">
    <div class="cg-head"><b>ทอง · ค่าเงิน · BTC</b><span class="muted small">ไม่อยู่ในแผนงบ</span></div>
    <p class="muted small">ใช้ราคาอย่างเดียว (ไม่มีงบการเงิน/นักวิเคราะห์) · USD/THB = จังหวะแลกดอลลาร์ไปซื้อหุ้นสหรัฐ (100 = ดอลลาร์ถูกสุดเทียบอดีต)</p>
    ${assets
      .map(({ sym, a }) => `
      <button class="an-card lvb-${a.level}" data-act="an-open" data-sym="${esc(sym)}" data-sid="">
        <div class="an-head">
          <span class="an-sym"><b>${esc(symTitle(sym))}</b><small>${esc(prices.info(sym)?.name || '')}</small></span>
          <span class="an-score"><span><b>${a.score}</b><small>/100</small></span>${scoreChangeHtml(sym, a.score)}</span>
        </div>
        <div class="an-bar"><i style="width:${a.score}%"></i></div>
        <div class="an-sub">${levelBadge(a)}<span class="an-dir dir-${a.direction}">${dirText(a)}</span></div>
        <div class="an-guide-line">${esc(a.guidance.title)}</div>
        <div class="an-foot muted small"><span>${a.kind === 'fx' ? 'จังหวะแลกเงิน' : 'คะแนนราคา'}</span><span>รายละเอียด ›</span></div>
      </button>`)
      .join('')}
  </section>` : ''}

  <details class="card an-help">
    <summary><b>คะแนนคิดยังไง</b> <span class="muted small">▾</span></summary>
    <ul class="muted small">
      <li><b>คะแนนราคา</b> (100) = แนวโน้ม 30 · โมเมนตัม 25 · เติบโตระยะยาว 20 · การย่อตัวจากจุดสูงสุด 15 · ความผันผวน 10</li>
      <li><b>คะแนนพื้นฐาน &amp; ข่าว</b> (100) = การเติบโตของรายได้/กำไร 35 · นักวิเคราะห์ 35 · ราคาเป้าหมาย 15 · โทนหัวข่าว 15 — คิดจากส่วนที่มีข้อมูล แล้วเทียบเป็น 100</li>
      <li><b>คะแนนรวม</b> = ราคา 50% + พื้นฐาน &amp; ข่าว 50% · ETF/ไม่มีข้อมูลงบ = ใช้คะแนนราคาอย่างเดียว</li>
      <li>เกณฑ์นักวิเคราะห์/ราคาเป้าหมายตั้งไว้เข้ม เพราะนักวิเคราะห์มักแนะนำ "ซื้อ" และตั้งเป้าสูงกว่าราคาจริงเกือบทุกตัว</li>
      <li>🟢 ≥ 70 น่าสะสมต่อ · ⚪ 50–69 สะสมตามปกติ · 🟡 28–49 เฝ้าระวัง · 🔴 ควรพิจารณา = คะแนนรวม &lt; 28 · หรือคะแนนราคา &lt; 25 · หรือขาลงที่ย่อตัวเกิน 35% (และพื้นฐานไม่แข็งแรงมาก) — 2 กรณีหลัง<b>สถานะสำคัญกว่าคะแนนรวม</b> คะแนนจะถูกลดลงมาอยู่ในช่วง 🔴 (&lt; 28) ให้ตัวเลขตรงกับสีเสมอ — คะแนนก่อนปรับดูได้ในหน้าต่างรายละเอียด</li>
      <li><b>แผนงบ "ตามผลวิเคราะห์"</b> แบ่งตามสถานะก่อนเสมอ: 🟢 &gt; ⚪ &gt; 🟡 &gt; 🔴 แล้วค่อยดูคะแนนภายในสถานะเดียวกัน</li>
      <li>⚖ สัญญาณขัดกัน = ราคาอ่อน (&lt; 40 หรือขาลงที่ย่อตัวลึก) แต่พื้นฐานดี (≥ 70) · หรือราคาแรง (≥ 60) แต่พื้นฐานอ่อน (≤ 35)</li>
      <li><b>ความสนใจ</b> (จำนวนข่าว, คนเข้าดู Wikipedia) แสดงเป็นข้อมูลประกอบ ไม่ได้นำมาคิดคะแนน</li>
      <li><b>ทอง / BTC</b> = คะแนนราคาอย่างเดียว (BTC ใช้เกณฑ์ความผันผวน/การย่อตัวที่หลวมกว่า เพราะคริปโตแกว่งแรงกว่าหุ้นมาก) · ราคา BTC จาก Bitkub</li>
      <li><b>USD/THB</b> = จังหวะแลกดอลลาร์: เทียบเรทกับช่วง 1 ปี (60) และ 5 ปี (40) — ยิ่งดอลลาร์ถูกเทียบอดีต คะแนนยิ่งสูง ไม่ใช่การพยากรณ์ค่าเงิน</li>
      <li>ระบบจำคะแนนวันละครั้ง เพื่อแสดงว่าดีขึ้น/แย่ลงจาก 7 และ 30 วันก่อน</li>
      <li>ราคาอัปเดตทุก ~3 ชั่วโมง · ข่าว/พื้นฐานวันละครั้ง${prices.insightsUpdatedAt() ? ` (ล่าสุด ${esc(thDateTime(prices.insightsUpdatedAt()))})` : ''} · ที่มา Yahoo Finance, Google News, Wikipedia</li>
      <li>ข้อจำกัด: ไม่รู้ราคาที่คุณซื้อจริง/จำนวนหุ้น จึงไม่ได้ดูกำไร-ขาดทุนของคุณ · โทนข่าวดูจากคำในหัวข่าว ไม่ได้อ่านเนื้อหา</li>
    </ul>
  </details>`;
}

function updatePlanResults() {
  const box = $('#plan-results');
  if (box) box.innerHTML = planResultsHtml();
}

function renderPort() {
  const groups = groupsSorted();
  if (!groups.length) {
    return `
    <div class="card empty">
      <div class="empty-ic">📈</div>
      <h3>ยังไม่มีข้อมูล</h3>
      <p>เริ่มจากสร้างกลุ่มแรก หรือนำเข้าไฟล์ข้อมูลที่มีอยู่แล้ว</p>
      <button class="btn primary wide" data-act="group-add">＋ สร้างกลุ่มแรก</button>
      <button class="btn ghost wide" data-act="import">นำเข้าไฟล์ข้อมูล (.json)</button>
    </div>`;
  }
  const total = groups.reduce((a, g) => a + groupTotal(g.id), 0);
  const shown = state.filter === 'all' ? groups : groups.filter((g) => g.id === state.filter);
  return `
  <div class="summary">
    <div class="lbl">ทุนสะสมทั้งพอร์ต · รอบ ${esc(thMonth(new Date()))}</div>
    <div class="big">${fmt(total)} <span>บาท</span></div>
  </div>
  ${backupReminder()}
  <div class="chips">
    <button class="chip ${state.filter === 'all' ? 'on' : ''}" data-act="filter" data-id="all">ทั้งหมด</button>
    ${groups.map((g) => `<button class="chip ${state.filter === g.id ? 'on' : ''}" style="--gc:${esc(g.color)}" data-act="filter" data-id="${g.id}">${esc(g.name)}</button>`).join('')}
  </div>
  ${shown.map(renderGroup).join('')}
  <button class="btn ghost wide" data-act="group-add">＋ เพิ่มกลุ่มใหม่</button>`;
}

function backupReminder() {
  const d = D();
  if (!d.stocks.length) return '';
  const last = d.lastExport ? new Date(d.lastExport) : null;
  const days = last ? (Date.now() - last.getTime()) / 86400000 : Infinity;
  if (days < 30) return '';
  return `
  <div class="banner">
    <span>${last ? `ไม่ได้สำรองข้อมูลมา ${Math.floor(days)} วัน` : 'ยังไม่เคยสำรองข้อมูล'} — ถ้าลบแอปหรือเปลี่ยนเครื่อง ข้อมูลจะหาย</span>
    <button class="btn small" data-act="export">สำรองเลย</button>
  </div>`;
}

const saveLabel = (sum, count) => (count ? `บันทึกการซื้อรอบนี้ · ${fmtShort(sum)} บาท (${count} ตัว)` : 'ติ๊ก ☐ หุ้นที่ซื้อ แล้วกดบันทึก');

function renderGroup(g) {
  const stocks = stocksOf(g.id);
  const tot = groupTotal(g.id);
  const bought = stocks.filter(boughtThisMonth).length;
  const pct = g.target > 0 ? (tot / g.target) * 100 : 0;
  const { sum, count } = draftSum(g.id);
  return `
  <section class="gcard" style="--gc:${esc(g.color)}">
    <div class="ghead">
      <button class="gname" data-act="group-menu" data-id="${g.id}"><i class="dot"></i>${esc(g.name)}</button>
      <button class="icon-btn" data-act="group-menu" data-id="${g.id}" aria-label="เมนูกลุ่ม">⋯</button>
    </div>
    <div class="gsum">
      ${g.target > 0 ? `<b>${fmt(tot)}</b> / ${fmtShort(g.target)} บาท · ${pct.toFixed(1)}%` : `<b>${fmt(tot)}</b> บาท`}
      <span class="sep">·</span> ซื้อแล้วเดือนนี้ ${bought}/${stocks.length}
    </div>
    ${g.target > 0 ? `<div class="bar"><i style="width:${Math.min(100, pct).toFixed(2)}%"></i></div>` : ''}
    ${stocks.length ? `
      <div class="srow shead"><span>หุ้น</span><span>รอบล่าสุด (บาท)</span><span>ยอดซื้อรวม</span><span>เดือนนี้</span></div>
      ${stocks.map(renderStockRow).join('')}
      <button class="btn primary wide save-btn" data-act="save-round" data-id="${g.id}" ${count ? '' : 'disabled'}>${saveLabel(sum, count)}</button>
    ` : '<p class="muted small center">ยังไม่มีหุ้นในกลุ่มนี้</p>'}
    <button class="btn link wide" data-act="stock-add" data-id="${g.id}">＋ เพิ่มหุ้นในกลุ่มนี้</button>
  </section>`;
}

// กราฟย่อ 5 ปีในแถวหุ้น + ลูกศรทิศทาง (ไม่ใช้สีอย่างเดียว)
function rowSpark(s) {
  const ser = prices.ready() ? prices.series(s.symbol, 'w', '5Y') : null;
  if (!ser) return '';
  const c = prices.change(ser);
  return `${sparkline(ser)}<i class="sdir ${dirClass(c.pct)}" title="5 ปี ${pctText(c.pct)}">${c.pct >= 0 ? '▲' : '▼'}</i>`;
}

// ✓ เขียว = บันทึกแล้วเดือนนี้ · ✓ ฟ้า = ติ๊กไว้รอบันทึก · ＋ ฟ้า = ติ๊กซื้อเพิ่ม (เดือนนี้บันทึกไปแล้ว) · ว่าง = ยังไม่ซื้อ
function tickBox(s) {
  const b = boughtThisMonth(s);
  const t = isTicked(s);
  const cls = t ? (b ? 'sel extra' : 'sel') : b ? 'on' : '';
  const mark = t ? (b ? '+' : '✓') : b ? '✓' : '';
  const label = t
    ? b ? 'ติ๊กซื้อเพิ่ม รอกดบันทึก (แตะอีกครั้งเพื่อยกเลิก)' : 'ติ๊กไว้แล้ว รอกดบันทึก'
    : b ? 'บันทึกแล้วเดือนนี้ — แตะเพื่อติ๊กซื้อเพิ่ม' : 'ยังไม่ได้ซื้อเดือนนี้ — แตะเพื่อติ๊ก';
  return `<button class="cb ${cls}" data-act="tick" data-id="${s.id}" role="checkbox" aria-checked="${t || b}" title="${label}" aria-label="${esc(s.symbol)}: ${label}">${mark}</button>`;
}

function updateSaveBtn(gid) {
  const btn = document.querySelector(`.save-btn[data-id="${gid}"]`);
  if (!btn) return;
  const { sum, count } = draftSum(gid);
  btn.disabled = !count;
  btn.textContent = saveLabel(sum, count);
}

function renderStockRow(s) {
  const b = boughtThisMonth(s);
  const d = draftOf(s);
  return `
  <div class="srow">
    <button class="sname" data-act="stock-open" data-id="${s.id}">
      <span class="sline"><b>${esc(s.symbol)}</b>${rowSpark(s)}${analysisOf(s)?.level === 'review' ? '<i class="flag" title="ควรพิจารณา — ดูแท็บวิเคราะห์">⚠</i>' : ''}</span>
      <small>${esc(s.description || 'แตะเพื่อแก้ไข')}</small>
    </button>
    <input class="amt ${b && !isTicked(s) && !hasDraft(s) ? 'done' : ''}" type="text" inputmode="decimal" enterkeyhint="done" data-sid="${s.id}" value="${d ? d : ''}" placeholder="0" aria-label="เงินที่ซื้อ ${esc(s.symbol)} รอบล่าสุด / รอบนี้">
    <div class="tot">${fmt(stockTotal(s))}</div>
    ${tickBox(s)}
  </div>`;
}

function renderHistory() {
  const ps = [...D().purchases].sort((a, b) => b.date.localeCompare(a.date));
  if (!ps.length) {
    return `<div class="card empty"><div class="empty-ic">🧾</div><h3>ยังไม่มีประวัติการซื้อ</h3><p>กด "บันทึกการซื้อรอบนี้" ในหน้าพอร์ต แล้วรายการจะมาอยู่ที่นี่</p></div>`;
  }
  const months = new Map();
  for (const p of ps) {
    const k = monthKey(p.date);
    if (!months.has(k)) months.set(k, []);
    months.get(k).push(p);
  }
  let html = '';
  for (const [, list] of months) {
    const sum = round2(list.reduce((a, p) => a + p.amount, 0));
    html += `
    <section class="card hist-month">
      <div class="hm-head"><b>${esc(thMonthLong(list[0].date))}</b><span>${fmt(sum)} บาท · ${list.length} รายการ</span></div>
      <ul class="hist">
        ${list.map((p) => {
          const s = stockById(p.stockId);
          const g = s ? groupById(s.groupId) : null;
          return `
          <li>
            <span class="h-date">${esc(thDate(p.date))}</span>
            <span class="h-sym" style="--gc:${esc(g ? g.color : '#9a9aa3')}"><i class="dot"></i><b>${esc(s ? s.symbol : '?')}</b><small>${esc(g ? g.name : '')}</small></span>
            <span class="h-amt">${fmt(p.amount)}</span>
            <button class="icon-btn" data-act="purchase-del" data-id="${p.id}" aria-label="ลบรายการ">✕</button>
          </li>`;
        }).join('')}
      </ul>
    </section>`;
  }
  return html;
}

function installInfo() {
  if (isStandalone()) return '<p class="ok">✓ ติดตั้งแล้ว — เปิดจากไอคอนบนหน้าจอได้เลย</p>';
  if (state.installPrompt) return '<p class="muted">ติดตั้งเป็นแอปบนเครื่อง เปิดได้แม้ไม่มีเน็ต</p><button class="btn primary" data-act="install">ติดตั้งแอป</button>';
  if (isIOS()) return '<ol class="steps"><li>เปิดหน้านี้ด้วย <b>Safari</b></li><li>แตะปุ่มแชร์ <b>□↑</b> ด้านล่าง</li><li>เลือก <b>เพิ่มไปยังหน้าจอโฮม</b> แล้วกด <b>เพิ่ม</b></li></ol><p class="banner small">iPhone แยกข้อมูลของ Safari กับแอปที่ติดตั้งออกจากกัน — ถ้ากรอกข้อมูลใน Safari ไว้แล้ว ให้กด <b>⤓ สำรอง</b> ก่อน แล้วไป <b>นำเข้าข้อมูลสำรอง</b> ในแอปที่ติดตั้ง</p>';
  return '<ol class="steps"><li>เปิดหน้านี้ด้วย <b>Chrome</b></li><li>แตะเมนู <b>⋮</b> มุมขวาบน</li><li>เลือก <b>ติดตั้งแอป</b> หรือ <b>เพิ่มลงในหน้าจอหลัก</b></li></ol>';
}

function renderSettings() {
  const u = state.user;
  const logs = auth.logsOf(u.username).slice(0, 15);
  const kindText = { login: 'เข้าสู่ระบบ', signup: 'สร้างผู้ใช้', logout: 'ออกจากระบบ', password: 'เปลี่ยนรหัสผ่าน', restore: 'นำเข้าข้อมูลสำรอง' };
  const snaps = store.listSnapshots(u.id);
  return `
  <section class="card">
    <h3>ผู้ใช้</h3>
    <p><b>${esc(u.username)}</b> <span class="muted">· สร้างเมื่อ ${esc(thDate(u.createdAt))}</span></p>
    <div class="btns">
      <button class="btn ghost" data-act="pw-change">เปลี่ยนรหัสผ่าน</button>
      <button class="btn ghost" data-act="logout">ออกจากระบบ</button>
    </div>
  </section>
  <section class="card">
    <h3>ติดตั้งแอปลงเครื่อง</h3>
    ${installInfo()}
  </section>
  <section class="card">
    <h3>สำรองข้อมูล (ไฟล์)</h3>
    <p class="muted">สำรองล่าสุด: ${D().lastExport ? esc(thDateTime(D().lastExport)) : 'ยังไม่เคย'}</p>
    <div class="btns">
      <button class="btn primary" data-act="export">⤓ สำรองข้อมูล</button>
      <button class="btn ghost" data-act="import">⤒ นำเข้าข้อมูลสำรอง</button>
    </div>
    <ul class="muted small tips">
      <li>สำรองได้ 2 แบบ: ไฟล์ .txt หรือ "รหัสสำรอง" สำหรับคัดลอกไปวาง — ทั้งสองแบบมีผู้ใช้ (username + รหัสผ่านแบบเข้ารหัส) และข้อมูลทั้งหมด</li>
      <li>ย้ายเครื่อง: เปิดแอปที่เครื่องใหม่ → หน้าเข้าสู่ระบบ → "นำเข้าข้อมูลสำรอง" → เลือกไฟล์หรือวางรหัส → ใส่รหัสผ่านเดิม</li>
      <li>นำเข้าจากหน้านี้จะ<b>แทนที่</b>ข้อมูลของผู้ใช้นี้ (มีจุดกู้คืนเก็บไว้ให้)</li>
      <li>เก็บไฟล์ไว้ที่ปลอดภัย เช่น Google Drive / iCloud / LINE Keep และสำรองเดือนละครั้ง</li>
    </ul>
    <p class="muted small">${state.persisted ? '✓ เบราว์เซอร์อนุญาตให้เก็บข้อมูลถาวร' : 'เบราว์เซอร์ยังไม่ยืนยันการเก็บข้อมูลถาวร — ติดตั้งแอปลงหน้าจอเพื่อลดโอกาสข้อมูลหาย'}</p>
  </section>
  <section class="card">
    <h3>จุดกู้คืนอัตโนมัติ (ในเครื่อง)</h3>
    <p class="muted small">ระบบเก็บข้อมูลไว้ให้อัตโนมัติก่อนลบกลุ่ม/หุ้น ล้างข้อมูล หรือนำเข้าไฟล์ (สูงสุด 10 จุด) — ถ้าลบแอปทิ้ง จุดกู้คืนจะหายไปด้วย</p>
    ${snaps.length ? `<ul class="log snaps">${snaps.map((s) => `<li><span>${esc(thDateTime(s.at))}</span><span>${esc(s.reason)}<small class="muted"> · ${(s.data.stocks || []).length} หุ้น</small></span><button class="btn ghost small" data-act="snap-restore" data-id="${esc(s.id)}">กู้คืน</button></li>`).join('')}</ul>` : '<p class="muted">ยังไม่มี</p>'}
  </section>
  <section class="card">
    <h3>ประวัติการเข้าระบบ</h3>
    ${logs.length ? `<ul class="log">${logs.map((l) => `<li><span>${esc(thDateTime(l.at))}</span><span>${esc(kindText[l.kind] || l.kind)}${l.ok ? '' : ' <b class="down">ไม่สำเร็จ</b>'}</span><span class="muted">${esc(l.device || '')}</span></li>`).join('')}</ul>` : '<p class="muted">ยังไม่มี</p>'}
  </section>
  <section class="card danger-zone">
    <h3>ลบข้อมูล</h3>
    <div class="btns">
      <button class="btn danger-ghost" data-act="wipe">ล้างข้อมูลพอร์ตทั้งหมด</button>
      <button class="btn danger-ghost" data-act="user-del">ลบผู้ใช้นี้ออกจากเครื่อง</button>
    </div>
  </section>
  <p class="muted small center">My-Port v${APP_VERSION} · ข้อมูลเก็บในเครื่องนี้เท่านั้น</p>`;
}

/* ---------- sheet / dialog / toast ---------- */
let sheetResolve = null;

function openSheet(html) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="backdrop" data-act="sheet-close"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  root.classList.add('open');
  document.body.classList.add('noscroll');
  return $('.sheet', root);
}

function closeSheet() {
  const root = $('#sheet-root');
  root.classList.remove('open');
  root.innerHTML = '';
  document.body.classList.remove('noscroll');
  if (sheetResolve) {
    const r = sheetResolve;
    sheetResolve = null;
    r(false);
  }
}

function confirmSheet({ title, body = '', okText = 'ตกลง', danger = false, requireText = null }) {
  return new Promise((resolve) => {
    openSheet(`
      <h3>${title}</h3>
      <div class="sheet-body">${body}</div>
      ${requireText ? `<label class="form">พิมพ์ <b>${esc(requireText)}</b> เพื่อยืนยัน<input id="confirm-text" autocapitalize="none" autocomplete="off"></label>` : ''}
      <div class="sheet-actions">
        <button class="btn ghost" data-act="sheet-cancel">ยกเลิก</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-act="sheet-ok" data-require="${esc(requireText || '')}">${okText}</button>
      </div>`);
    sheetResolve = resolve;
  });
}

function toast(msg, { action = null, onAction = null, ms = 3000 } = {}) {
  const root = $('#toast-root');
  root.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action)}</button>` : ''}`;
  root.appendChild(el);
  const t = setTimeout(() => el.remove(), ms);
  if (action) {
    el.querySelector('button').onclick = () => {
      clearTimeout(t);
      el.remove();
      onAction && onAction();
    };
  }
}

/* ---------- groups ---------- */
function groupForm(g) {
  const isNew = !g;
  const v = g || { name: '', color: COLORS[D().groups.length % COLORS.length], target: 0 };
  const color = COLORS.includes(v.color) ? v.color : COLORS[0];
  openSheet(`
    <h3>${isNew ? 'เพิ่มกลุ่มใหม่' : 'แก้ไขกลุ่ม'}</h3>
    <form data-form="group" data-id="${isNew ? '' : v.id}" class="form" novalidate>
      <label>ชื่อกลุ่ม<input name="name" value="${esc(v.name)}" maxlength="40" required placeholder="เช่น หุ้นร้อยเด้ง ซื้อรถยนต์"></label>
      <label>เป้าหมาย (บาท) <small>ใส่ 0 ถ้าไม่ตั้ง</small><input name="target" inputmode="decimal" value="${v.target || ''}" placeholder="0"></label>
      <div class="lbl">สีของกลุ่ม</div>
      <div class="swatches">${COLORS.map((c) => `<label class="sw"><input type="radio" name="color" value="${c}" ${c === color ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-act="sheet-cancel">ยกเลิก</button>
        <button type="submit" class="btn primary">บันทึก</button>
      </div>
    </form>`);
}

function groupMenu(g) {
  openSheet(`
    <h3 style="--gc:${esc(g.color)}"><i class="dot"></i> ${esc(g.name)}</h3>
    <div class="menu">
      <button data-act="group-edit" data-id="${g.id}">✎ แก้ไขชื่อ / เป้าหมาย / สี</button>
      <button data-act="stock-add" data-id="${g.id}">＋ เพิ่มหุ้นในกลุ่มนี้</button>
      <button data-act="group-move" data-id="${g.id}" data-dir="-1">↑ เลื่อนกลุ่มขึ้น</button>
      <button data-act="group-move" data-id="${g.id}" data-dir="1">↓ เลื่อนกลุ่มลง</button>
      <button class="danger" data-act="group-del" data-id="${g.id}">🗑 ลบกลุ่ม</button>
    </div>`);
}

function moveItem(list, id, dir) {
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return false;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, k) => (x.order = k));
  return true;
}

async function deleteGroup(g) {
  const stocks = stocksOf(g.id);
  const ok = await confirmSheet({
    title: `ลบกลุ่ม "${esc(g.name)}"?`,
    body: `<p>หุ้น ${stocks.length} ตัวในกลุ่มนี้และประวัติการซื้อทั้งหมดจะถูกลบด้วย และกู้คืนไม่ได้</p>`,
    okText: 'ลบกลุ่ม',
    danger: true,
  });
  if (!ok) return;
  store.snapshot(state.user.id, D(), `ก่อนลบกลุ่ม ${g.name}`);
  const sids = new Set(stocks.map((s) => s.id));
  D().groups = D().groups.filter((x) => x.id !== g.id);
  D().stocks = D().stocks.filter((s) => !sids.has(s.id));
  D().purchases = D().purchases.filter((p) => !sids.has(p.stockId));
  sids.forEach((id) => {
    delete D().drafts[id];
    if (D().checks) delete D().checks[id];
  });
  commit();
  render();
  toast('ลบกลุ่มแล้ว');
}

/* ---------- stocks ---------- */
function stockSheet(s, gid, prefill = null) {
  const isNew = !s;
  const v = s || { symbol: '', description: '', opening: 0, groupId: gid, ...(prefill || {}) };
  const groups = groupsSorted();
  let extra = '';
  if (!isNew) {
    const list = purchasesOf(s.id).sort((a, b) => b.date.localeCompare(a.date));
    const bought = round2(list.reduce((a, p) => a + p.amount, 0));
    extra = `
      <div class="sub-sec">
        <h4>ประวัติการซื้อ <span class="muted">· ซื้อในแอป ${fmt(bought)} + ยอดยกมา ${fmt(s.opening)} = <b>${fmt(stockTotal(s))}</b> บาท</span></h4>
        ${list.length ? `<ul class="hist compact">${list.map((p) => `<li><span class="h-date">${esc(thDate(p.date))}</span><span class="h-amt">${fmt(p.amount)}</span><button class="icon-btn" data-act="purchase-del" data-id="${p.id}" data-reopen="${s.id}" aria-label="ลบรายการ">✕</button></li>`).join('')}</ul>` : '<p class="muted small">ยังไม่มีรายการ</p>'}
        <form data-form="purchase-add" data-sid="${s.id}" class="inline-add" novalidate>
          <input type="date" name="date" value="${todayInput()}" required aria-label="วันที่ซื้อ">
          <input name="amount" inputmode="decimal" placeholder="จำนวนเงิน" aria-label="จำนวนเงิน">
          <button type="submit" class="btn small">เพิ่มรายการ</button>
        </form>
      </div>
      <div class="sub-sec btns">
        <button class="btn ghost small" data-act="stock-move" data-id="${s.id}" data-dir="-1">↑ เลื่อนขึ้น</button>
        <button class="btn ghost small" data-act="stock-move" data-id="${s.id}" data-dir="1">↓ เลื่อนลง</button>
        <button class="btn danger-ghost small" data-act="stock-del" data-id="${s.id}">🗑 ลบหุ้นนี้</button>
      </div>`;
  }
  const chartHtml = isNew ? '' : chartBox(s.symbol, s.id);
  openSheet(`
    <h3>${isNew ? 'เพิ่มหุ้น' : esc(s.symbol)}</h3>
    ${chartHtml}
    <form data-form="stock" data-id="${isNew ? '' : s.id}" class="form" novalidate>
      <label>ชื่อหุ้น (ตัวย่อ)<input name="symbol" value="${esc(v.symbol)}" maxlength="12" autocapitalize="characters" autocorrect="off" spellcheck="false" required placeholder="เช่น TSLA"></label>
      <label>รายละเอียด<input name="description" value="${esc(v.description)}" maxlength="80" placeholder="เช่น รถยนต์ไฟฟ้า"></label>
      <label>ยอดยกมา (บาท)<input name="opening" inputmode="decimal" value="${v.opening || ''}" placeholder="0"></label>
      <p class="muted small">ยอดยกมา = เงินที่ซื้อสะสมไว้แล้วก่อนเริ่มใช้แอป</p>
      <label>กลุ่ม
        <select name="groupId">${groups.map((g) => `<option value="${g.id}" ${g.id === v.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
      </label>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-act="sheet-cancel">ปิด</button>
        <button type="submit" class="btn primary">บันทึก</button>
      </div>
    </form>
    ${extra}
    ${isNew ? '' : sheetNewsHtml(s.symbol, s.id)}`);
  attachCharts($('#sheet-root'));
}

async function deleteStock(s) {
  const n = purchasesOf(s.id).length;
  const ok = await confirmSheet({
    title: `ลบหุ้น ${esc(s.symbol)}?`,
    body: `<p>ประวัติการซื้อ ${n} รายการของหุ้นนี้จะถูกลบด้วย และกู้คืนไม่ได้</p>`,
    okText: 'ลบหุ้น',
    danger: true,
  });
  if (!ok) return;
  store.snapshot(state.user.id, D(), `ก่อนลบหุ้น ${s.symbol}`);
  D().stocks = D().stocks.filter((x) => x.id !== s.id);
  D().purchases = D().purchases.filter((p) => p.stockId !== s.id);
  delete D().drafts[s.id];
  if (D().checks) delete D().checks[s.id];
  commit();
  render();
  toast(`ลบ ${s.symbol} แล้ว`);
}

/* ---------- save round ---------- */
async function saveRound(gid) {
  const g = groupById(gid);
  const items = stocksOf(gid)
    .filter(inRound)
    .map((s) => ({ s, amt: round2(draftOf(s)) }));
  const noAmount = stocksOf(gid).filter((s) => isTicked(s) && !(round2(draftOf(s)) > 0));
  if (!items.length) {
    toast(noAmount.length ? `ใส่จำนวนเงินของ ${noAmount.map((s) => s.symbol).join(', ')} ก่อน` : 'ติ๊ก ☐ หุ้นที่ซื้อรอบนี้ก่อน', { ms: 4000 });
    return;
  }
  const sum = round2(items.reduce((a, x) => a + x.amt, 0));
  const ok = await confirmSheet({
    title: 'ยืนยันบันทึกการซื้อรอบนี้',
    body: `
      <p class="muted">${esc(g.name)} · ${esc(thDate(new Date()))}</p>
      <ul class="confirm-list">${items.map((x) => { const n = boughtCountThisMonth(x.s); return `<li><b>${esc(x.s.symbol)}${n ? ` <small class="extra-note">ซื้อเพิ่ม · รอบที่ ${n + 1} ของเดือน</small>` : ''}</b><span>${fmt(x.amt)} บาท</span></li>`; }).join('')}</ul>
      <div class="confirm-total"><span>รวม ${items.length} ตัว</span><b>${fmt(sum)} บาท</b></div>
      ${noAmount.length ? `<p class="muted small">ติ๊กไว้แต่ยังไม่ใส่จำนวนเงิน (ไม่บันทึก): ${noAmount.map((s) => esc(s.symbol)).join(', ')}</p>` : ''}`,
    okText: 'บันทึก',
  });
  if (!ok) return;
  const roundId = store.uid('r');
  const now = new Date().toISOString();
  const prevDrafts = {};
  const prevChecks = {};
  if (!D().checks) D().checks = {};
  for (const { s, amt } of items) {
    D().purchases.push({ id: store.uid('p'), stockId: s.id, roundId, date: now, amount: amt });
    prevDrafts[s.id] = D().drafts[s.id];
    delete D().drafts[s.id];
    prevChecks[s.id] = D().checks[s.id];
    delete D().checks[s.id];
  }
  commit();
  render();
  const savedBy = state.user.id;
  toast(`บันทึกแล้ว ${fmtShort(sum)} บาท`, {
    action: 'ยกเลิก',
    ms: 10000,
    onAction: () => {
      if (!state.user || state.user.id !== savedBy) return; // ออกจากระบบ/สลับผู้ใช้ไปแล้ว
      D().purchases = D().purchases.filter((p) => p.roundId !== roundId);
      for (const [k, v] of Object.entries(prevDrafts)) {
        if (D().drafts[k]) continue; // พิมพ์ตัวเลขใหม่หลังบันทึกแล้ว → เก็บค่าใหม่ไว้
        if (v !== undefined) D().drafts[k] = v;
      }
      for (const [k, v] of Object.entries(prevChecks)) if (v) D().checks[k] = v; // ติ๊กกลับมาเหมือนก่อนบันทึก
      commit();
      render();
      toast('ยกเลิกการบันทึกรอบนี้แล้ว');
    },
  });
}

/* ---------- backup ---------- */
function markExported() {
  D().lastExport = new Date().toISOString();
  commit();
  render();
}

// ส่งออก: เตรียมรหัสสำรองไว้ก่อน แล้วให้เลือก "ส่งเป็นไฟล์ .txt" หรือ "คัดลอกรหัส"
// (เตรียมก่อนเพื่อให้การแชร์/คัดลอกเกิดทันทีที่แตะ — iPhone ไม่ยอมถ้ารอนาน)
let exportCode = null;
async function openExportSheet() {
  if (saveTimer) commit();
  const user = auth.listUsers().find((x) => x.id === state.user.id) || state.user; // ใช้รหัสผ่านล่าสุดเสมอ
  exportCode = await store.encodeBackup(store.buildExport(user, D()));
  const d = D();
  openSheet(`
    <h3>สำรองข้อมูล</h3>
    <div class="sheet-body">
      <p class="muted small">${esc(state.user.username)} · ${d.groups.length} กลุ่ม · ${d.stocks.length} หุ้น · ${d.purchases.length} รายการซื้อ</p>
    </div>
    <div class="export-opts">
      <button class="opt" data-act="export-file">
        <span class="opt-ic">📄</span>
        <span><b>ส่ง / บันทึกเป็นไฟล์ (.txt)</b><small>ส่งเข้า LINE Keep, Drive, iCloud หรืออีเมลตัวเอง</small></span>
      </button>
      <button class="opt" data-act="export-copy">
        <span class="opt-ic">📋</span>
        <span><b>คัดลอกรหัสสำรอง</b><small>แล้ววางเก็บใน LINE Keep หรือ Notes — ง่ายสุดบนมือถือ</small></span>
      </button>
    </div>
    <details class="code-peek"><summary>ดูรหัสสำรอง (${exportCode.length.toLocaleString('th-TH')} ตัวอักษร)</summary>
      <textarea id="export-code" readonly rows="4">${esc(exportCode)}</textarea>
    </details>
    <p class="muted small">นำเข้า: หน้าเข้าสู่ระบบ → "นำเข้าข้อมูลสำรอง" → เลือกไฟล์ หรือวางรหัส</p>`);
}

async function exportCopy() {
  if (!exportCode) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(exportCode);
    ok = true;
  } catch {
    // สำรอง: เลือกข้อความในช่องแล้วใช้คำสั่งคัดลอกแบบเก่า
    const ta = $('#export-code');
    if (ta) {
      ta.closest('details').open = true;
      ta.focus();
      ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
  }
  if (ok) {
    closeSheet();
    markExported();
    toast('คัดลอกรหัสสำรองแล้ว — ไปวางเก็บใน LINE Keep / Notes', { ms: 5000 });
  } else {
    toast('คัดลอกอัตโนมัติไม่ได้ — กดค้างที่รหัสแล้วเลือก "คัดลอก"', { ms: 5000 });
  }
}

async function exportFile() {
  if (!exportCode) return;
  const content = `My-Port ข้อมูลสำรอง\nนำเข้า: เปิดแอป My-Port → หน้าเข้าสู่ระบบ → นำเข้าข้อมูลสำรอง → เลือกไฟล์นี้ (หรือคัดลอกรหัสบรรทัดล่างไปวาง)\n\n${exportCode}\n`;
  const fname = `myport-${state.user.username}-${todayInput()}.txt`;
  const file = new File([content], fname, { type: 'text/plain' });
  if (isMobile() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'My-Port backup' });
      closeSheet();
      markExported();
      toast('ส่งไฟล์สำรองแล้ว');
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
      // แชร์ไม่ได้ → ดาวน์โหลดแทน
    }
  }
  closeSheet();
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  markExported();
  toast('ดาวน์โหลดไฟล์สำรองแล้ว');
}

const backupSummary = (b) => `
  <p>${b.data.groups.length} กลุ่ม · ${b.data.stocks.length} หุ้น · ${b.data.purchases.length} รายการซื้อ</p>
  ${b.exportedAt ? `<p class="muted small">สำรองเมื่อ ${esc(thDateTime(b.exportedAt))}</p>` : ''}`;

// นำเข้า: เลือกไฟล์ (.txt / .json ชนิดไหนก็ได้) หรือวางรหัสสำรอง
function openImportSheet() {
  openSheet(`
    <h3>นำเข้าข้อมูลสำรอง</h3>
    <div class="export-opts">
      <button class="opt" data-act="import-pick">
        <span class="opt-ic">📄</span>
        <span><b>เลือกไฟล์สำรอง</b><small>ไฟล์ .txt หรือ .json ที่ได้จากปุ่ม "สำรอง"</small></span>
      </button>
    </div>
    <form data-form="import-code" class="form" novalidate>
      <label>หรือวางรหัสสำรองที่นี่
        <textarea name="code" rows="4" placeholder="MYPORT1:..." autocapitalize="none" autocorrect="off" spellcheck="false"></textarea>
      </label>
      <p class="err" hidden></p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-act="sheet-cancel">ยกเลิก</button>
        <button type="submit" class="btn primary">นำเข้าจากรหัส</button>
      </div>
    </form>`);
}

async function onImportFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return toast('ไฟล์ใหญ่เกินไป — ไม่ใช่ไฟล์สำรองของแอปนี้', { ms: 5000 });
  try {
    await importBackupText(await file.text());
  } catch (e) {
    toast('นำเข้าไม่ได้: ' + e.message, { ms: 5000 });
  }
}

const readBackup = async (text) => {
  try {
    return store.parseBackup(await store.decodeBackup(text));
  } catch (e) {
    throw new Error(e instanceof SyntaxError ? 'ไม่ใช่ข้อมูลสำรองของแอปนี้ หรือรหัสไม่ครบ' : e.message);
  }
};

async function importBackupText(text) {
  const b = await readBackup(text);
  if (!state.user) return loginRestore(b);

  // เข้าสู่ระบบอยู่ → นำเข้ามาแทนข้อมูลของผู้ใช้ปัจจุบัน
  const hasData = D().stocks.length > 0;
  const other = b.username && b.username !== state.user.username;
  const ok = await confirmSheet({
    title: 'นำเข้าข้อมูลจากไฟล์?',
    body: `${backupSummary(b)}
      ${other ? `<p>ไฟล์นี้เป็นของผู้ใช้ <b>${esc(b.username)}</b> — ข้อมูลจะถูกนำเข้ามาที่ผู้ใช้ <b>${esc(state.user.username)}</b></p>` : ''}
      ${hasData ? '<p class="down">ข้อมูลปัจจุบันของผู้ใช้นี้จะถูกแทนที่ทั้งหมด (ระบบเก็บจุดกู้คืนไว้ให้ในหน้าตั้งค่า)</p>' : ''}`,
    okText: 'นำเข้า',
    danger: hasData,
  });
  if (!ok) return;
  store.snapshot(state.user.id, D(), 'ก่อนนำเข้าไฟล์');
  state.data = b.data;
  state.filter = 'all';
  state.tab = 'port';
  commit();
  render();
  toast('นำเข้าข้อมูลแล้ว');
}

// นำเข้าจากหน้าเข้าสู่ระบบ → ได้ทั้งผู้ใช้และข้อมูล
let pendingRestore = null;
function loginRestore(b) {
  pendingRestore = b;
  const existing = b.username ? auth.findByName(b.username) : null;
  const needNewPassword = !existing && !b.account; // ไฟล์ base data / ไฟล์ที่ไม่มีรหัสผ่าน
  openSheet(`
    <h3>นำเข้าข้อมูลสำรอง</h3>
    <div class="sheet-body">
      ${backupSummary(b)}
      ${existing ? `<p class="down">มีผู้ใช้ <b>${esc(existing.username)}</b> ในเครื่องนี้แล้ว — ข้อมูลเดิมจะถูกแทนที่ด้วยข้อมูลในไฟล์ (เก็บจุดกู้คืนไว้ให้)</p>` : ''}
    </div>
    <form data-form="restore" class="form" novalidate>
      <label>ชื่อผู้ใช้<input name="username" value="${esc(b.username || '')}" ${b.username ? 'readonly' : ''} autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
      ${needNewPassword
        ? `<p class="muted small">ไฟล์นี้ยังไม่มีรหัสผ่าน — ตั้งรหัสผ่านใหม่สำหรับผู้ใช้นี้</p>
           <label>ตั้งรหัสผ่าน<input name="password" type="password" autocomplete="new-password" required></label>
           <label>ยืนยันรหัสผ่าน<input name="password2" type="password" autocomplete="new-password" required></label>`
        : `<label>รหัสผ่านของผู้ใช้นี้<input name="password" type="password" autocomplete="current-password" required></label>`}
      <p class="err" hidden></p>
      <div class="sheet-actions">
        <button type="button" class="btn ghost" data-act="sheet-cancel">ยกเลิก</button>
        <button type="submit" class="btn primary">นำเข้า</button>
      </div>
    </form>`);
}

async function submitRestore(f, fd) {
  const b = pendingRestore;
  if (!b) return closeSheet();
  const err = f.querySelector('.err');
  const btn = f.querySelector('[type=submit]');
  const name = auth.normalizeName(fd.get('username'));
  const pw = String(fd.get('password') || '');
  btn.disabled = true;
  try {
    if (!auth.validName(name)) throw new Error('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - ยาว 3–32 ตัว');
    if (!pw) throw new Error('กรุณาใส่รหัสผ่าน');
    const fromFile = b.account && b.username === name;
    let user = auth.findByName(name);
    if (user) {
      // มีผู้ใช้ในเครื่องแล้ว → ต้องใช้รหัสผ่านของผู้ใช้ในเครื่องเท่านั้น
      // (ไม่รับรหัสในไฟล์ เพราะไฟล์อาจถูกแก้ชื่อผู้ใช้เพื่อเข้าบัญชีคนอื่น)
      if (!b.username) throw new Error('มีผู้ใช้ชื่อนี้ในเครื่องแล้ว — ใช้ชื่ออื่น หรือเข้าสู่ระบบเป็นผู้ใช้นั้นแล้วนำเข้าจากหน้าตั้งค่า');
      if (!(await auth.verify(user, pw))) throw new Error('รหัสผ่านไม่ถูกต้อง (ใช้รหัสผ่านของผู้ใช้นี้ในเครื่องนี้)');
      store.snapshot(user.id, store.load(user.id), 'ก่อนนำเข้าข้อมูลสำรอง');
    } else if (fromFile) {
      if (!(await auth.verify(b.account, pw))) throw new Error('รหัสผ่านไม่ตรงกับในไฟล์สำรอง');
      user = auth.createFromBackup(name, b.account);
    } else {
      if (fd.has('password2') && fd.get('password2') !== pw) throw new Error('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      user = await auth.signup(name, pw);
    }
    store.save(user.id, b.data);
    auth.log(user.username, true, 'restore');
    auth.setSession(user.id);
    pendingRestore = null;
    closeSheet();
    enterAs(user);
    toast(`นำเข้าแล้ว — ยินดีต้อนรับ ${user.username}`);
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
    btn.disabled = false;
  }
}

/* ---------- session ---------- */
function enterAs(user) {
  state.user = user;
  state.data = store.load(user.id);
  state.tab = 'port';
  state.filter = 'all';
  render();
  store.requestPersist().then((v) => {
    state.persisted = v;
  });
}

function doLogout() {
  if (saveTimer) commit();
  auth.logout(state.user.username);
  $('#toast-root').innerHTML = '';
  state.user = null;
  state.data = null;
  state.loginMode = 'login';
  closeSheet();
  render();
}

/* ---------- events ---------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  switch (act) {
    // login
    case 'login-mode':
      state.loginMode = state.loginMode === 'login' ? 'signup' : 'login';
      renderLogin('', $('#login-form [name=username]')?.value || '');
      break;
    case 'pick-user': {
      const inp = $('#login-form [name=username]');
      inp.value = el.dataset.name;
      $('#login-form [name=password]').focus();
      break;
    }

    // sheets
    case 'sheet-close':
    case 'sheet-cancel':
      closeSheet();
      break;
    case 'sheet-ok': {
      const need = el.dataset.require;
      if (need && $('#confirm-text')?.value.trim().toLowerCase() !== need.toLowerCase()) {
        $('#confirm-text').classList.add('invalid');
        return;
      }
      const r = sheetResolve;
      sheetResolve = null;
      closeSheet();
      r && r(true);
      break;
    }

    // nav
    case 'tab':
      state.tab = id;
      render();
      window.scrollTo(0, 0);
      break;
    case 'filter':
      state.filter = id;
      render();
      break;
    case 'gran':
    case 'range': {
      if (act === 'gran') state.gran = id;
      else state.ranges[state.gran] = id;
      if (el.closest('.chart-box')) refreshChartBox();
      else render();
      break;
    }
    case 'ctab':
      state.chartTab = id;
      render();
      window.scrollTo(0, 0);
      break;
    case 'an-open':
      openAnalysisSheet(el.dataset.sym, el.dataset.sid || null);
      break;
    case 'plan-method':
      D().plan = { ...(D().plan || store.defaultPlan()), method: ['equal', 'score', 'balance'].includes(id) ? id : 'equal' };
      commitSoon();
      el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
      updatePlanResults();
      break;
    case 'plan-apply': {
      const plan = D().plan || store.defaultPlan();
      const items = planStocks();
      const alloc = analysis.allocate(items, plan.budget, { method: plan.method, excludeReview: plan.excludeReview });
      let n = 0;
      for (const { id } of items) {
        setDraft(id, alloc.get(id) || 0);
        if (alloc.get(id)) n++;
      }
      commit();
      state.tab = 'port';
      state.filter = plan.scope === 'all' ? 'all' : plan.scope;
      render();
      window.scrollTo(0, 0);
      toast(`ใส่ยอดให้ ${n} ตัวแล้ว — ติ๊ก ☐ ตัวที่ซื้อ แล้วกดบันทึก`, { ms: 5000 });
      break;
    }
    case 'mine-sort':
      if (state.mineSort === id && id !== 'order') state.mineDir = state.mineDir === 'asc' ? 'desc' : 'asc';
      else state.mineDir = id === 'name' ? 'asc' : 'desc';
      state.mineSort = id;
      render();
      break;
    case 'mine-flat':
      state.mineFlat = !state.mineFlat;
      render();
      break;
    case 'period':
      state.period = id;
      render();
      break;
    case 'wbasis':
      if (state.watchBasis === id) state.watchDir = state.watchDir === 'asc' ? 'desc' : 'asc';
      else state.watchDir = id === 'name' ? 'asc' : 'desc';
      state.watchBasis = id;
      render();
      break;
    case 'watch-reload':
      state.watch = { status: 'idle', data: null, at: 0 };
      render();
      break;
    case 'sym-open':
      if (state.tab === 'chart' && state.chartTab === 'macro') syncChartToPeriod();
      openSymbolSheet(el.dataset.sym);
      break;
    case 'sym-add': {
      const g = groupsSorted()[0];
      if (!g) {
        closeSheet();
        toast('สร้างกลุ่มในหน้าพอร์ตก่อน แล้วค่อยเพิ่มหุ้น', { ms: 4000 });
        break;
      }
      const sym = el.dataset.sym;
      stockSheet(null, g.id, { symbol: sym, description: prices.info(sym)?.name || '' });
      break;
    }
    case 'user-menu':
      openSheet(`
        <h3>${esc(state.user.username)}</h3>
        <div class="menu">
          <button data-act="tab-settings">⚙ ตั้งค่า / สำรองข้อมูล</button>
          <button data-act="logout">⎋ ออกจากระบบ</button>
        </div>`);
      break;
    case 'tab-settings':
      closeSheet();
      state.tab = 'settings';
      render();
      break;
    case 'logout':
      doLogout();
      break;

    // groups
    case 'group-add':
      groupForm(null);
      break;
    case 'group-menu': {
      const g = groupById(id);
      if (g) groupMenu(g);
      break;
    }
    case 'group-edit':
      groupForm(groupById(id));
      break;
    case 'group-move': {
      const list = groupsSorted();
      if (moveItem(list, id, Number(el.dataset.dir))) {
        commit();
        render();
      }
      closeSheet();
      break;
    }
    case 'group-del': {
      const g = groupById(id);
      if (g) await deleteGroup(g);
      break;
    }

    // stocks
    case 'stock-add':
      stockSheet(null, id);
      break;
    case 'stock-open': {
      if (state.tab === 'chart' && state.chartTab === 'mine') syncChartToPeriod();
      const s = stockById(id);
      if (s) stockSheet(s);
      break;
    }
    case 'stock-move': {
      const s = stockById(id);
      if (!s) break;
      const list = stocksOf(s.groupId);
      if (moveItem(list, id, Number(el.dataset.dir))) {
        commit();
        render();
      }
      closeSheet();
      break;
    }
    case 'stock-del': {
      const s = stockById(id);
      if (s) await deleteStock(s);
      break;
    }

    // purchases
    case 'tick': {
      const s = stockById(id);
      if (!s) break;
      if (!D().checks) D().checks = {};
      if (isTicked(s)) delete D().checks[s.id];
      else {
        D().checks[s.id] = monthKey(new Date());
        if (boughtThisMonth(s)) toast(`ติ๊กซื้อ ${s.symbol} เพิ่มอีกรอบในเดือนนี้ — กดบันทึกเพื่อยืนยัน (บันทึกผิด ลบได้ที่แท็บประวัติ)`, { ms: 4000 });
      }
      commitSoon();
      const row = el.closest('.srow');
      el.outerHTML = tickBox(s); // อัปเดตเฉพาะช่องนี้ ไม่ render ทั้งหน้า
      const inp = row && row.querySelector('input.amt');
      if (inp) inp.classList.toggle('done', boughtThisMonth(s) && !isTicked(s) && !hasDraft(s));
      updateSaveBtn(s.groupId);
      break;
    }
    case 'save-round':
      await saveRound(id);
      break;
    case 'purchase-del': {
      const p = D().purchases.find((x) => x.id === id);
      if (!p) break;
      const s = stockById(p.stockId);
      const reopen = el.dataset.reopen;
      const ok = await confirmSheet({
        title: 'ลบรายการซื้อนี้?',
        body: `<p><b>${esc(s ? s.symbol : '?')}</b> · ${esc(thDate(p.date))} · ${fmt(p.amount)} บาท</p><p class="muted">ยอดรวมจะคำนวณใหม่ให้อัตโนมัติ</p>`,
        okText: 'ลบรายการ',
        danger: true,
      });
      if (!ok) {
        if (reopen && stockById(reopen)) stockSheet(stockById(reopen));
        break;
      }
      D().purchases = D().purchases.filter((x) => x.id !== id);
      commit();
      render();
      if (reopen && stockById(reopen)) stockSheet(stockById(reopen));
      toast('ลบรายการแล้ว');
      break;
    }

    // settings
    case 'export':
      await openExportSheet();
      break;
    case 'export-file':
      await exportFile();
      break;
    case 'export-copy':
      await exportCopy();
      break;
    case 'import':
      openImportSheet();
      break;
    case 'import-pick':
      closeSheet();
      $('#import-file').click();
      break;
    case 'install':
      if (state.installPrompt) {
        state.installPrompt.prompt();
        await state.installPrompt.userChoice.catch(() => null);
        state.installPrompt = null;
        render();
      }
      break;
    case 'snap-restore': {
      const snap = store.listSnapshots(state.user.id).find((s) => s.id === id);
      if (!snap) break;
      const ok = await confirmSheet({
        title: 'กู้คืนข้อมูลจากจุดนี้?',
        body: `<p>${esc(thDateTime(snap.at))} · ${esc(snap.reason)}</p><p class="muted">ข้อมูลปัจจุบันจะถูกเก็บเป็นจุดกู้คืนใหม่ก่อน จึงย้อนกลับได้</p>`,
        okText: 'กู้คืน',
      });
      if (!ok) break;
      store.snapshot(state.user.id, D(), 'ก่อนกู้คืนจุดเดิม');
      state.data = store.normalize(snap.data);
      commit();
      state.tab = 'port';
      render();
      toast('กู้คืนข้อมูลแล้ว');
      break;
    }
    case 'pw-change':
      openSheet(`
        <h3>เปลี่ยนรหัสผ่าน</h3>
        <form data-form="password" class="form" novalidate>
          <label>รหัสผ่านเดิม<input name="old" type="password" autocomplete="current-password" required></label>
          <label>รหัสผ่านใหม่<input name="new1" type="password" autocomplete="new-password" required></label>
          <label>ยืนยันรหัสผ่านใหม่<input name="new2" type="password" autocomplete="new-password" required></label>
          <p class="err" hidden></p>
          <div class="sheet-actions">
            <button type="button" class="btn ghost" data-act="sheet-cancel">ยกเลิก</button>
            <button type="submit" class="btn primary">บันทึก</button>
          </div>
        </form>`);
      break;
    case 'wipe': {
      const ok = await confirmSheet({
        title: 'ล้างข้อมูลพอร์ตทั้งหมด?',
        body: '<p>กลุ่ม หุ้น และประวัติการซื้อทั้งหมดของผู้ใช้นี้จะหายไป ควร Export สำรองก่อน</p>',
        okText: 'ล้างข้อมูล',
        danger: true,
        requireText: state.user.username,
      });
      if (!ok) break;
      store.snapshot(state.user.id, D(), 'ก่อนล้างข้อมูลทั้งหมด');
      state.data = store.emptyData();
      commit();
      state.tab = 'port';
      render();
      toast('ล้างข้อมูลแล้ว');
      break;
    }
    case 'user-del': {
      const ok = await confirmSheet({
        title: 'ลบผู้ใช้นี้ออกจากเครื่อง?',
        body: '<p>ผู้ใช้และข้อมูลพอร์ตทั้งหมดของผู้ใช้นี้จะถูกลบ และกู้คืนไม่ได้ ควร Export สำรองก่อน</p>',
        okText: 'ลบผู้ใช้',
        danger: true,
        requireText: state.user.username,
      });
      if (!ok) break;
      clearTimeout(saveTimer);
      store.remove(state.user.id);
      store.removeSnapshots(state.user.id);
      auth.deleteUser(state.user.id);
      $('#toast-root').innerHTML = '';
      state.user = null;
      state.data = null;
      render();
      toast('ลบผู้ใช้แล้ว');
      break;
    }
  }
});

// ช่องกรอกเงินรอบนี้ — อัปเดตเฉพาะปุ่มบันทึกของกลุ่ม ไม่ render ใหม่ทั้งหน้า (กันคีย์บอร์ดหุบ)
document.addEventListener('input', (e) => {
  const inp = e.target;
  // ค้นหาหุ้นน่าสนใจ: วาดใหม่เฉพาะรายการ (ไม่ render ทั้งหน้า กันคีย์บอร์ดหุบ)
  if (inp.matches('input.watch-q')) {
    state.watchQ = inp.value;
    const box = document.getElementById('watch-list');
    if (box && state.watch.data) box.innerHTML = watchListHtml(state.watch.data);
    return;
  }
  // แผนงบ: พิมพ์งบ → คำนวณใหม่ทันที (ไม่ render ทั้งหน้า กันคีย์บอร์ดหุบ)
  if (inp.matches('form[data-form="plan"] [name="budget"]')) {
    D().plan = { ...(D().plan || store.defaultPlan()), budget: parseNum(inp.value) };
    commitSoon();
    updatePlanResults();
    return;
  }
  if (inp.matches('form[data-form="import-code"] textarea')) {
    const err = inp.form.querySelector('.err');
    if (err) err.hidden = true;
    return;
  }
  if (!inp.matches('input.amt')) return;
  const s = stockById(inp.dataset.sid);
  if (!s) return;
  setDraft(s.id, inp.value.trim() === '' ? 0 : parseNum(inp.value));
  inp.classList.remove('done');
  commitSoon();
  const btn = document.querySelector(`.save-btn[data-id="${s.groupId}"]`);
  if (btn) {
    const { sum, count } = draftSum(s.groupId);
    btn.disabled = !count;
    btn.textContent = saveLabel(sum, count);
  }
});
document.addEventListener('focusin', (e) => {
  if (e.target.matches('input.amt')) setTimeout(() => e.target.select(), 0);
});
document.addEventListener('focusout', (e) => {
  const inp = e.target;
  if (!inp.matches('input.amt')) return;
  const s = stockById(inp.dataset.sid);
  if (s) {
    const d = draftOf(s);
    inp.value = d ? d : '';
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input.amt')) e.target.blur();
  if (e.key === 'Escape' && $('#sheet-root').classList.contains('open')) closeSheet();
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const fd = new FormData(f);

  if (f.id === 'login-form') {
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const username = String(fd.get('username') || '');
    try {
      let user;
      if (state.loginMode === 'signup') {
        if (fd.get('password') !== fd.get('password2')) throw new Error('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
        user = await auth.signup(username, String(fd.get('password') || ''));
      } else {
        user = await auth.login(username, String(fd.get('password') || ''));
      }
      enterAs(user);
    } catch (err) {
      renderLogin(err.message, username);
    }
    return;
  }

  switch (f.dataset.form) {
    case 'import-code': {
      const err = f.querySelector('.err');
      const code = String(fd.get('code') || '').trim();
      if (!code) {
        err.textContent = 'วางรหัสสำรองก่อน';
        err.hidden = false;
        return;
      }
      try {
        await readBackup(code); // ตรวจก่อนปิดหน้าต่าง
        closeSheet();
        await importBackupText(code);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
      break;
    }
    case 'restore':
      await submitRestore(f, fd);
      break;
    case 'group': {
      const name = String(fd.get('name') || '').trim();
      if (!name) {
        f.querySelector('[name=name]').classList.add('invalid');
        return;
      }
      const obj = { name, target: parseNum(fd.get('target')), color: String(fd.get('color') || COLORS[0]) };
      if (f.dataset.id) {
        Object.assign(groupById(f.dataset.id), obj);
      } else {
        const g = { id: store.uid('g'), ...obj, order: nextOrder(D().groups) };
        D().groups.push(g);
      }
      commit();
      closeSheet();
      render();
      toast('บันทึกกลุ่มแล้ว');
      break;
    }
    case 'stock': {
      const symbol = String(fd.get('symbol') || '').trim().toUpperCase();
      if (!symbol) {
        f.querySelector('[name=symbol]').classList.add('invalid');
        return;
      }
      const obj = {
        symbol,
        description: String(fd.get('description') || '').trim(),
        opening: parseNum(fd.get('opening')),
        groupId: String(fd.get('groupId')),
      };
      if (f.dataset.id) {
        const s = stockById(f.dataset.id);
        const moved = s.groupId !== obj.groupId;
        Object.assign(s, obj);
        if (moved) s.order = nextOrder(stocksOf(obj.groupId).filter((x) => x.id !== s.id));
      } else {
        D().stocks.push({ id: store.uid('s'), ...obj, order: nextOrder(stocksOf(obj.groupId)) });
      }
      commit();
      closeSheet();
      render();
      toast(`บันทึก ${symbol} แล้ว`);
      break;
    }
    case 'purchase-add': {
      const sid = f.dataset.sid;
      const amount = parseNum(fd.get('amount'));
      const date = String(fd.get('date') || '');
      if (!amount || !date) {
        f.querySelector(amount ? '[name=date]' : '[name=amount]').classList.add('invalid');
        return;
      }
      D().purchases.push({ id: store.uid('p'), stockId: sid, roundId: null, date: new Date(date + 'T12:00:00').toISOString(), amount });
      commit();
      render();
      stockSheet(stockById(sid));
      toast('เพิ่มรายการซื้อแล้ว');
      break;
    }
    case 'password': {
      const err = f.querySelector('.err');
      try {
        if (fd.get('new1') !== fd.get('new2')) throw new Error('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
        await auth.changePassword(state.user.id, String(fd.get('old') || ''), String(fd.get('new1') || ''));
        closeSheet();
        toast('เปลี่ยนรหัสผ่านแล้ว');
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
      break;
    }
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'import-file') onImportFile(e.target);
  const f = e.target.closest('form[data-form="plan"]');
  if (f && (e.target.name === 'scope' || e.target.name === 'excludeReview')) {
    const plan = { ...(D().plan || store.defaultPlan()) };
    if (e.target.name === 'scope') plan.scope = groupById(e.target.value) ? e.target.value : 'all';
    else plan.excludeReview = e.target.checked;
    D().plan = plan;
    commitSoon();
    updatePlanResults();
  }
});

// บันทึกค้างทันทีเมื่อสลับแอป/ปิดหน้า
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && saveTimer && state.user) commit();
});

// ขึ้นเดือนใหม่ขณะแอปเปิดค้าง → checkbox ล้างเอง
let lastMonth = monthKey(new Date());
setInterval(() => {
  const mk = monthKey(new Date());
  if (mk !== lastMonth) {
    lastMonth = mk;
    if (state.user && state.tab === 'port' && !document.activeElement?.matches('input')) render();
  }
}, 60000);

/* ---------- PWA ---------- */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e;
  if (state.user && state.tab === 'settings') render();
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // แถบ "มีเวอร์ชันใหม่" อยู่ช่องของตัวเอง ไม่ถูก toast อื่นลบ
  const showUpdate = (worker) => {
    const root = $('#update-root');
    root.innerHTML = '<div class="update-bar"><span>มีเวอร์ชันใหม่ของแอป</span><button>อัปเดต</button></div>';
    root.querySelector('button').onclick = () => {
      if (saveTimer && state.user) commit();
      worker.postMessage('SKIP_WAITING');
    };
  };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting); // เวอร์ชันใหม่รอจากรอบก่อน
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(nw);
      });
    });
    // แอปที่เปิดค้างไว้นาน → เช็คเวอร์ชันใหม่เมื่อกลับมาเปิด
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch((e) => console.warn('SW register failed', e));
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    if (saveTimer && state.user) commit();
    location.reload();
  });
}

/* ---------- start ---------- */
const u = auth.currentUser();
if (u) enterAs(u);
else render();
prices.load().then(refreshPrices);
prices.loadInsights().then(refreshPrices);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') prices.load().then(refreshPrices); // โหลดใหม่ถ้าเก่ากว่า 6 ชม.
});
