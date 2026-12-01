// auth.js — ผู้ใช้ในเครื่อง: สมัคร / เข้าสู่ระบบ / log การเข้าระบบ
// รหัสผ่านเก็บเป็น PBKDF2-SHA256 + salt (ไม่เก็บตัวจริง)
// หมายเหตุ: เป็นการกันคนอื่นเปิดดูในเครื่อง ไม่ใช่ความปลอดภัยระดับ server

const USERS_KEY = 'myport:users';
const LOG_KEY = 'myport:loginlog';
const SESSION_KEY = 'myport:session';
const ITERATIONS = 150000;

function read(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

async function derive(password, saltHex) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return hex(bits);
}

export const normalizeName = (s) => String(s || '').trim().toLowerCase();
export const validName = (n) => /^[a-z0-9._-]{3,32}$/.test(n);

export function listUsers() {
  return read(USERS_KEY, []);
}
function saveUsers(users) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Macintosh/.test(ua)) return 'Mac';
  return 'อื่นๆ';
}

export function log(username, ok, kind = 'login') {
  const logs = read(LOG_KEY, []);
  logs.push({ username, ok, kind, at: new Date().toISOString(), device: deviceName() });
  localStorage.setItem(LOG_KEY, JSON.stringify(logs.slice(-300)));
}

export function logsOf(username) {
  return read(LOG_KEY, []).filter((x) => x.username === username).reverse();
}

export async function signup(username, password) {
  const name = normalizeName(username);
  if (!validName(name)) throw new Error('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - ยาว 3–32 ตัว');
  if (String(password).length < 4) throw new Error('รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร');
  const users = listUsers();
  if (users.some((u) => u.username === name)) throw new Error('มีชื่อผู้ใช้นี้ในเครื่องแล้ว');
  const salt = randomHex(16);
  const user = { id: 'u_' + randomHex(6), username: name, salt, hash: await derive(password, salt), createdAt: new Date().toISOString() };
  users.push(user);
  saveUsers(users);
  log(name, true, 'signup');
  localStorage.setItem(SESSION_KEY, user.id);
  return user;
}

export async function login(username, password) {
  const name = normalizeName(username);
  const user = listUsers().find((u) => u.username === name);
  if (!user) {
    log(name, false);
    throw new Error('ไม่พบชื่อผู้ใช้นี้ในเครื่อง — กด "สร้างผู้ใช้ใหม่"');
  }
  if ((await derive(password, user.salt)) !== user.hash) {
    log(name, false);
    throw new Error('รหัสผ่านไม่ถูกต้อง');
  }
  log(name, true);
  localStorage.setItem(SESSION_KEY, user.id);
  return user;
}

export async function changePassword(userId, oldPw, newPw) {
  const users = listUsers();
  const user = users.find((u) => u.id === userId);
  if (!user) throw new Error('ไม่พบผู้ใช้');
  if ((await derive(oldPw, user.salt)) !== user.hash) throw new Error('รหัสผ่านเดิมไม่ถูกต้อง');
  if (String(newPw).length < 4) throw new Error('รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร');
  user.salt = randomHex(16);
  user.hash = await derive(newPw, user.salt);
  saveUsers(users);
  log(user.username, true, 'password');
}

export function findByName(username) {
  const name = normalizeName(username);
  return listUsers().find((u) => u.username === name) || null;
}

// ตรวจรหัสผ่านกับข้อมูลบัญชี ({salt, hash}) — ใช้ได้ทั้งบัญชีในเครื่องและบัญชีจากไฟล์สำรอง
export async function verify(account, password) {
  return !!account && (await derive(String(password || ''), account.salt)) === account.hash;
}

// สร้างผู้ใช้จากไฟล์สำรอง โดยใช้รหัสผ่านเดิม (salt + hash จากไฟล์)
export function createFromBackup(username, account) {
  const name = normalizeName(username);
  if (!validName(name)) throw new Error('ชื่อผู้ใช้ในไฟล์ไม่ถูกต้อง');
  const users = listUsers();
  if (users.some((u) => u.username === name)) throw new Error('มีชื่อผู้ใช้นี้ในเครื่องแล้ว');
  const user = { id: 'u_' + randomHex(6), username: name, salt: account.salt, hash: account.hash, createdAt: account.createdAt || new Date().toISOString() };
  users.push(user);
  saveUsers(users);
  return user;
}

export function setSession(userId) {
  localStorage.setItem(SESSION_KEY, userId);
}

export function currentUser() {
  const id = localStorage.getItem(SESSION_KEY);
  return id ? listUsers().find((u) => u.id === id) || null : null;
}

export function logout(username) {
  if (username) log(username, true, 'logout');
  localStorage.removeItem(SESSION_KEY);
}

export function deleteUser(userId) {
  saveUsers(listUsers().filter((u) => u.id !== userId));
  if (localStorage.getItem(SESSION_KEY) === userId) localStorage.removeItem(SESSION_KEY);
}
