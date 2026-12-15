#!/usr/bin/env node
/**
 * LabCore 同步服务（零依赖，Node 18+）
 *
 * 设计前提：单团队、20 人以内、低频计算。所以不引入数据库，
 * 用一个 JSON 文件做存储（写入用「写临时文件再改名」，避免写坏）。
 * 数据量到几千条记录时仍然很快；要换 Postgres 时接口不用动。
 *
 * 这是本地/自建服务器版本，安全策略与腾讯云 SCF 版（server-scf/index.js）保持一致：
 * 令牌校验防原型污染、写入字段白名单、成员只能拉自己的记录、限速、错误不外泄。
 *
 * 环境变量：
 *   PORT          监听端口，默认 8787
 *   DATA_FILE     数据文件路径，默认 ./data/data.json
 *   INVITE_CODE   注册邀请码（建议设置；留空表示不校验）
 *   TEAM_CODE     同事端「填名字就能上报」用的团队口令
 *   TOKEN_TTL_DAYS 登录有效期，默认 30 天
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8787);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'data.json');
const INVITE_CODE = process.env.INVITE_CODE || '';
const TEAM_CODE = process.env.TEAM_CODE || ''; // 同事端「填名字就能上报」用的团队口令
const TOKEN_TTL = Number(process.env.TOKEN_TTL_DAYS || 30) * 864e5;
const TOKEN_RE = /^[a-f0-9]{64}$/;

/* ---------------- 小工具 ---------------- */

const str = (v, max) => String(v == null ? '' : v).slice(0, max);

function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? '' : a));
  const y = Buffer.from(String(b == null ? '' : b));
  if (x.length !== y.length) { crypto.timingSafeEqual(x, x); return false; }
  return crypto.timingSafeEqual(x, y);
}

function makeLimiter(limit, windowMs) {
  const hits = new Map();
  return function allow(key) {
    const now = Date.now();
    let rec = hits.get(key);
    if (!rec || rec.reset <= now) { rec = { n: 0, reset: now + windowMs }; hits.set(key, rec); }
    rec.n += 1;
    if (hits.size > 4000) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      while (hits.size > 4000) hits.delete(hits.keys().next().value);
    }
    return rec.n <= limit;
  };
}

const globalLimiter = makeLimiter(1200, 60e3);
const authLimiter = makeLimiter(60, 60e3);
const registerLimiter = makeLimiter(16, 600e3);
const reportLimiter = makeLimiter(240, 60e3);

const emptyDb = () => ({ users: [], records: [], formulas: [], library: [], messages: [], tokens: Object.create(null) });

function normalizeDb(raw) {
  const db = emptyDb();
  if (!raw || typeof raw !== 'object') return db;
  if (Array.isArray(raw.users)) db.users = raw.users.filter((u) => u && typeof u === 'object');
  if (Array.isArray(raw.records)) db.records = raw.records.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.formulas)) db.formulas = raw.formulas.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.library)) db.library = raw.library.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.messages)) db.messages = raw.messages.filter((x) => x && typeof x === 'object');
  const tokens = Object.create(null);
  const src = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {};
  const now = Date.now();
  for (const k of Object.keys(src)) {
    if (!TOKEN_RE.test(k)) continue;
    const v = src[k];
    if (!v || typeof v !== 'object' || typeof v.userId !== 'string') continue;
    const expires = Number(v.expires);
    if (!Number.isFinite(expires) || expires <= now) continue;
    tokens[k] = { userId: v.userId, expires };
  }
  db.tokens = tokens;
  return db;
}

let db = emptyDb();
let writeQueue = Promise.resolve();

async function load() {
  try {
    const raw = await fsp.readFile(DATA_FILE, 'utf8');
    db = normalizeDb(JSON.parse(raw));
    console.log(`已加载数据：${db.users.length} 用户 / ${db.records.length} 记录 / ${db.formulas.length} 公式`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    console.log('首次启动，将创建数据文件');
  }
}

function persist() {
  // 串行写，避免并发覆盖
  const snapshot = JSON.stringify(db);
  writeQueue = writeQueue.then(async () => {
    await fsp.mkdir(path.dirname(DATA_FILE), { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    await fsp.writeFile(tmp, snapshot);
    await fsp.rename(tmp, DATA_FILE);
  }).catch((e) => console.error('写入失败', e));
  return writeQueue;
}

/* ---------- 密码与令牌 ---------- */

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(password, s, 64).toString('hex');
  return { salt: s, hash: h };
}

function verifyPassword(password, user) {
  try {
    if (!user || typeof user.salt !== 'string' || typeof user.hash !== 'string') return false;
    const { hash } = hashPassword(password, user.salt);
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(user.hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}

function issueToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = { userId, expires: Date.now() + TOKEN_TTL };
  const now = Date.now();
  for (const [k, v] of Object.entries(db.tokens)) {
    if (!TOKEN_RE.test(k) || !v || Number(v.expires) < now) delete db.tokens[k];
  }
  return token;
}

function currentUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!TOKEN_RE.test(token)) return null;
  if (!Object.prototype.hasOwnProperty.call(db.tokens, token)) return null;
  const hit = db.tokens[token];
  if (!hit || !Number.isFinite(Number(hit.expires))) return null;
  if (Number(hit.expires) < Date.now()) { delete db.tokens[token]; return null; }
  return db.users.find((u) => u && u.id === hit.userId) || null;
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

/* ---------- HTTP 工具 ---------- */

function send(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(data);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, '请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        if (!v || typeof v !== 'object' || Array.isArray(v)) return reject(new HttpError(400, 'JSON 格式错误'));
        resolve(v);
      } catch { reject(new HttpError(400, 'JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

// 登录失败计数：账号+IP 锁 5 次，防陌生人恶意锁死别人账号；账号总量 40 次兜底
const loginFails = new Map();
const userFails = new Map();
const codeFails = new Map();

function bump(map, key, limit, ms) {
  const rec = map.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= limit) { rec.until = Date.now() + ms; rec.count = 0; }
  map.set(key, rec);
  if (map.size > 4000) map.delete(map.keys().next().value);
}

function lockedIn(map, key) {
  const rec = map.get(key);
  if (!rec) return false;
  if (rec.until && rec.until > Date.now()) return true;
  if (rec.until) map.delete(key);
  return false;
}

/* ---------- 业务 ---------- */

// 记下成员最后一次用的手机，管理员后台能看到
function touchDevice(user, device) {
  if (!user) return false;
  const d = str(device, 80).trim();
  const now = Date.now();
  user.last_seen = now;
  // 拿不到真实机型时不要用「网页版」之类的占位值冲掉已经记下的正确型号
  if (!d || d.indexOf('网页版') === 0) return false;
  if (user.device === d) return false;
  user.device = d;
  user.device_at = now;
  return true;
}

async function handleRegister(req, res) {
  const body = await readBody(req);
  const username = str(body.username, 64).trim().toLowerCase();
  const password = String(body.password == null ? '' : body.password);
  const name = str(body.name || body.username, 24).replace(/[\u0000-\u001f\u007f]/g, '').trim() || username;

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return send(res, 400, { error: '账号需 3-32 位小写字母、数字、下划线' });
  if (password.length < 6) return send(res, 400, { error: '密码至少 6 位' });
  if (password.length > 128) return send(res, 400, { error: '密码太长了，最多 128 位' });
  if (INVITE_CODE && !safeEqual(body.invite, INVITE_CODE)) return send(res, 403, { error: '邀请码不正确' });
  if (db.users.some((u) => u && u.username === username)) return send(res, 409, { error: '账号已存在' });

  const { salt, hash } = hashPassword(password);
  const user = {
    id: crypto.randomUUID(), username, name, salt, hash,
    role: db.users.length === 0 ? 'admin' : 'member',
    createdAt: new Date().toISOString(),
    device: str(body.device, 80),
    device_at: Date.now(),
    last_seen: Date.now(),
  };
  db.users.push(user);
  const token = issueToken(user.id);
  await persist();
  return send(res, 201, { token, user: publicUser(user) });
}

async function handleLogin(req, res, ip) {
  const body = await readBody(req);
  const username = str(body.username, 64).trim().toLowerCase();
  const password = String(body.password == null ? '' : body.password);
  if (password.length > 200) return send(res, 400, { error: '密码过长' });

  const key = username + '|' + ip;
  if (lockedIn(loginFails, key) || lockedIn(userFails, username)) {
    return send(res, 429, { error: '失败次数过多，请 10 分钟后再试' });
  }

  const user = db.users.find((u) => u && u.username === username);
  if (!user || !verifyPassword(password, user)) {
    bump(loginFails, key, 5, 600e3);
    bump(userFails, username, 40, 600e3);
    return send(res, 401, { error: '账号或密码不正确' });
  }
  loginFails.delete(key);
  userFails.delete(username);
  touchDevice(user, body.device);
  const token = issueToken(user.id);
  await persist();
  return send(res, 200, { token, user: publicUser(user) });
}

/* ---------- 记录写入（sync 与 report 共用） ---------- */

function cleanVars(vars) {
  return Array.isArray(vars)
    ? vars.slice(0, 20).map((v) => [str(v && v[0], 16), str(v && v[1], 24), str(v && v[2], 24)])
    : [];
}

// 只挑白名单字段落库，客户端多塞的 user_id / role / 乱七八糟大字段一律丢掉
function pickRecord(item, owner) {
  return {
    id: str(item.id, 64),
    name: str(item.name, 40),
    result: str(item.result, 40),
    unit: str(item.unit, 16),
    time: str(item.time, 30),
    expr: str(item.expr, 200),
    fid: str(item.fid, 64),
    cat: str(item.cat, 20),
    custom: item.custom ? 1 : 0,
    vars: cleanVars(item.vars),
    params: Array.isArray(item.params)
      ? item.params.slice(0, 12).map((p) => [str(p && p[0], 24), str(p && p[1], 24)])
      : [],
    updated_at: Number(item.updated_at) || Date.now(),
    server_at: Date.now(),
    deleted: item.deleted ? 1 : 0,
    // 免注册上报的一律团队可见，管理员才能看到
    visibility: owner.guest ? 'team' : (item.visibility === 'private' ? 'private' : 'team'),
    user_id: owner.id,
    user_name: owner.name,
  };
}

function upsertInto(list, item, owner) {
  if (!item || typeof item !== 'object' || !item.id) return false;
  const incoming = pickRecord(item, owner);
  if (!incoming.id) return false;
  const idx = list.findIndex((x) => x && x.id === incoming.id);
  if (idx < 0) { list.push(incoming); return true; }
  if (list[idx].user_id === owner.id && incoming.updated_at >= (Number(list[idx].updated_at) || 0)) {
    list[idx] = { ...list[idx], ...incoming };
    return true;
  }
  return false;
}

async function handleSync(req, res, user) {
  const body = await readBody(req, 8 * 1024 * 1024);
  const since = Number(body.since || 0);
  touchDevice(user, body.device);
  const pushRecords = Array.isArray(body.records) ? body.records : [];
  const pushFormulas = Array.isArray(body.formulas) ? body.formulas : [];

  for (const r of pushRecords.slice(0, 2000)) upsertInto(db.records, r, user);
  for (const f of pushFormulas.slice(0, 500)) upsertInto(db.formulas, f, user);
  await persist();

  // 可见性收紧：自己的记录永远可见；全组 team 记录只有管理员能拉。
  const isAdmin = user.role === 'admin';
  const visible = (x) => x && (x.user_id === user.id || (isAdmin && x.visibility === 'team'));
  const changedRecords = db.records.filter((r) => visible(r) && Number(r.server_at || r.updated_at) > since);
  const changedFormulas = db.formulas.filter((f) => visible(f) && Number(f.server_at || f.updated_at) > since);

  return send(res, 200, {
    now: Date.now(),
    serverTime: new Date().toISOString(),
    records: changedRecords,
    formulas: changedFormulas,
  });
}

/**
 * 免注册上报：同事端只填「名字 + 团队口令」，算完把记录推上来。
 * 名字相同即视为同一个人，所以换手机也能把自己以前的记录拉回去。
 * 只能读回自己那份，看不到别人；管理员用账号登录后能看全部。
 */
async function handleReport(req, res, ip) {
  const body = await readBody(req, 8 * 1024 * 1024);
  if (!TEAM_CODE) return send(res, 403, { error: '服务器没开上报模式，请联系管理员' });
  if (lockedIn(codeFails, ip)) return send(res, 429, { error: '口令尝试次数过多，请稍后再试' });
  if (!safeEqual(body.code, TEAM_CODE)) {
    bump(codeFails, ip, 8, 1800e3);
    return send(res, 403, { error: '团队口令不正确' });
  }

  const name = str(body.name, 24).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!name) return send(res, 400, { error: '请先填名字' });

  const owner = {
    id: 'guest:' + crypto.createHash('sha256').update(name).digest('hex').slice(0, 16),
    name,
    guest: true,
  };
  const since = Number(body.since || 0);
  const pushRecords = Array.isArray(body.records) ? body.records.slice(0, 2000) : [];

  let touched = false;
  for (const r of pushRecords) if (upsertInto(db.records, r, owner)) touched = true;
  if (touched) await persist();

  const mine = db.records
    .filter((r) => r && r.user_id === owner.id && Number(r.server_at || r.updated_at) > since)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 500);

  return send(res, 200, { now: Date.now(), serverTime: new Date().toISOString(), records: mine, who: name });
}

function pickFormula(f, updater) {
  return {
    id: str(f && f.id, 64),
    name: str(f && f.name, 40),
    expr: str(f && f.expr, 200),
    unit: str(f && f.unit, 16),
    cat: str((f && f.cat) || '通用', 20),
    vars: cleanVars(f && f.vars),
    dp: f && f.dp !== null && f.dp !== undefined && f.dp !== '' ? Math.max(0, Math.min(6, Number(f.dp) || 0)) : null,
    updater: str(updater, 24),
    updated_at: Date.now(),
  };
}

async function handleLibrary(req, res, user) {
  return send(res, 200, { formulas: db.library.filter((f) => f && f.name && f.expr), count: db.library.length });
}

async function handleLibraryPush(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能维护团队公式库' });
  const body = await readBody(req);
  // 按 id / 名称合并，别把别人先发布的冲掉
  (Array.isArray(body.formulas) ? body.formulas : []).slice(0, 300).forEach((f) => {
    const next = pickFormula(f, user.name);
    if (!next.name || !next.expr) return;
    const idx = db.library.findIndex((x) => (next.id && x.id === next.id) || x.name === next.name);
    if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
    else db.library.push(next);
  });
  await persist();
  return send(res, 200, { ok: true, count: db.library.length });
}

async function handleLibraryUpdate(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能修改团队公式库' });
  const body = await readBody(req);
  const next = pickFormula((body && body.formula) || {}, user.name);
  if (!next.name || !next.expr) return send(res, 400, { error: '公式名称和表达式不能为空' });
  if (!next.id) next.id = 'lib_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
  const idx = db.library.findIndex((x) => x.id === next.id);
  if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
  else db.library.push(next);
  await persist();
  return send(res, 200, { ok: true, formula: next });
}

async function handleLibraryDelete(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能修改团队公式库' });
  const body = await readBody(req);
  const id = str(body && body.id, 64);
  const before = db.library.length;
  db.library = db.library.filter((x) => x.id !== id);
  await persist();
  return send(res, 200, { ok: true, removed: before - db.library.length });
}

/* ---------- 公共大厅 ---------- */

const CHAT_KEEP = 300;
const CHAT_RETURN = 200;
const CHAT_MIN_MS = 1200;
const lastChatAt = new Map();

function chatVisible() {
  return (db.messages || []).filter((m) => m && !m.deleted).slice(-CHAT_RETURN);
}

function chatCoolingDown(user) {
  return Date.now() - (lastChatAt.get(user.id) || 0) < CHAT_MIN_MS;
}

function noteChatSent(user) {
  const now = Date.now();
  lastChatAt.set(user.id, now);
  if (lastChatAt.size > 4000) {
    for (const [k, v] of lastChatAt) if (now - v > 60e6) lastChatAt.delete(k);
    while (lastChatAt.size > 4000) lastChatAt.delete(lastChatAt.keys().next().value);
  }
}

async function handleChatSend(req, res, user) {
  const body = await readBody(req);
  const text = str(body.text, 501).replace(/\s+$/g, '').slice(0, 500);
  if (!text.trim()) return send(res, 400, { error: '内容不能为空' });
  const now = Date.now();
  for (let i = db.messages.length - 1; i >= 0 && i > db.messages.length - 20; i--) {
    const m = db.messages[i];
    if (m && m.user_id === user.id && m.text === text && now - Number(m.at || 0) < 5000) {
      return send(res, 200, { ok: true, dup: true, messages: chatVisible(), now });
    }
  }
  if (chatCoolingDown(user)) return send(res, 429, { error: '发得太快了，稍等一秒再发' });
  db.messages.push({
    id: 'm_' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
    user_id: user.id, name: str(user.name, 24), role: user.role || 'member', text, at: now,
  });
  if (db.messages.length > CHAT_KEEP) db.messages = db.messages.slice(-CHAT_KEEP);
  await persist();
  noteChatSent(user);
  return send(res, 200, { ok: true, messages: chatVisible(), now });
}

async function handleChatDelete(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能删除消息' });
  const body = await readBody(req);
  const m = (db.messages || []).find((x) => x && x.id === str(body.id, 80));
  if (!m) return send(res, 404, { error: '消息不存在' });
  m.deleted = 1; m.text = '';
  await persist();
  return send(res, 200, { ok: true, messages: chatVisible() });
}

async function handleTeam(req, res, user) {
  const url = new URL(req.url, 'http://x');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 500) || 500, 1), 2000);
  const devById = {};
  db.users.forEach((u) => { devById[u.id] = str(u.device, 80); });
  const rows = db.records
    .filter((r) => r && !r.deleted && (r.user_id === user.id || (user.role === 'admin' && r.visibility === 'team')))
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, limit)
    .map((r) => ({ ...r, device: devById[r.user_id] || '' }));

  let members = [];
  if (user.role === 'admin') {
    const count = {};
    db.records.forEach((r) => { if (r && !r.deleted) count[r.user_id] = (count[r.user_id] || 0) + 1; });
    members = db.users.map((u) => ({
      id: u.id, name: u.name || u.username, role: u.role || 'member',
      device: str(u.device, 80), device_at: u.device_at || 0,
      last_seen: u.last_seen || 0, records: count[u.id] || 0,
    })).sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0));
  }
  return send(res, 200, { records: rows, members });
}

/* ---------- 路由 ---------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const pathname = url.pathname;
  const ip = String((req.socket && req.socket.remoteAddress) || 'unknown').slice(0, 64);

  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (!globalLimiter(ip)) return send(res, 429, { error: '请求太频繁，请稍后再试' });
  if (pathname === '/api/health') return send(res, 200, { ok: true });
  if (pathname === '/api/config' && req.method === 'GET') {
    return send(res, 200, { inviteRequired: !!INVITE_CODE, reportEnabled: !!TEAM_CODE });
  }

  try {
    if (req.method === 'POST' && pathname === '/api/register') {
      if (!authLimiter(ip) || !registerLimiter(ip)) return send(res, 429, { error: '操作太频繁，请稍后再试' });
      return await handleRegister(req, res);
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      if (!authLimiter(ip)) return send(res, 429, { error: '操作太频繁，请稍后再试' });
      return await handleLogin(req, res, ip);
    }
    if (req.method === 'POST' && pathname === '/api/report') {
      if (!reportLimiter(ip)) return send(res, 429, { error: '请求太频繁，请稍后再试' });
      return await handleReport(req, res, ip);
    }

    const user = currentUser(req);
    if (!user) return send(res, 401, { error: '未登录或登录已过期' });

    if (req.method === 'POST' && pathname === '/api/sync') return await handleSync(req, res, user);
    if (req.method === 'GET' && pathname === '/api/team') return await handleTeam(req, res, user);
    if (req.method === 'GET' && pathname === '/api/library') return await handleLibrary(req, res, user);
    if (req.method === 'POST' && pathname === '/api/library') return await handleLibraryPush(req, res, user);
    if (req.method === 'POST' && pathname === '/api/library/update') return await handleLibraryUpdate(req, res, user);
    if (req.method === 'POST' && pathname === '/api/library/delete') return await handleLibraryDelete(req, res, user);
    if (req.method === 'GET' && pathname === '/api/chat') return send(res, 200, { messages: chatVisible(), now: Date.now() });
    if (req.method === 'POST' && pathname === '/api/chat') return await handleChatSend(req, res, user);
    if (req.method === 'POST' && pathname === '/api/chat/delete') return await handleChatDelete(req, res, user);
    if (req.method === 'GET' && pathname === '/api/me') return send(res, 200, { user: publicUser(user) });

    return send(res, 404, { error: '接口不存在' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    // 详细错误只打日志，不回给前端
    console.error('请求处理失败:', e && (e.stack || e.message || e));
    return send(res, 500, { error: '服务繁忙，请稍后再试' });
  }
});

load().then(() => {
  server.listen(PORT, () => console.log(`LabCore 同步服务已启动：http://0.0.0.0:${PORT}`));
});