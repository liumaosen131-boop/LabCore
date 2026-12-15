#!/usr/bin/env node
/**
 * LabCore 同步服务（零依赖，Node 18+）
 *
 * 设计前提：单团队、20 人以内、低频计算。所以不引入数据库，
 * 用一个 JSON 文件做存储（写入用「写临时文件再改名」，避免写坏）。
 * 数据量到几千条记录时仍然很快；要换 Postgres 时接口不用动。
 *
 * 环境变量：
 *   PORT          监听端口，默认 8787
 *   DATA_FILE     数据文件路径，默认 ./data/data.json
 *   INVITE_CODE   注册邀请码，留空表示不校验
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

let db = { users: [], records: [], formulas: [], library: [], tokens: {}, messages: [] };
let writeQueue = Promise.resolve();

async function load() {
  try {
    const raw = await fsp.readFile(DATA_FILE, 'utf8');
    db = Object.assign(db, JSON.parse(raw));
    console.log(`已加载数据：${db.users.length} 用户 / ${db.records.length} 记录 / ${db.formulas.length} 公式`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    console.log('首次启动，将创建数据文件');
  }
}

function persist() {
  // 串行写，避免并发覆盖
  writeQueue = writeQueue.then(async () => {
    await fsp.mkdir(path.dirname(DATA_FILE), { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(db));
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
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

function issueToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = { userId, expires: Date.now() + TOKEN_TTL };
  return token;
}

function currentUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const hit = token && db.tokens[token];
  if (!hit) return null;
  if (hit.expires < Date.now()) { delete db.tokens[token]; return null; }
  return db.users.find((u) => u.id === hit.userId) || null;
}

/* ---------- HTTP 工具 ---------- */

function send(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(data);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

const loginFails = new Map(); // 简易防爆破：同一用户名 10 分钟内失败 5 次锁 10 分钟

function isLocked(username) {
  const rec = loginFails.get(username);
  if (!rec) return false;
  if (rec.until && rec.until > Date.now()) return true;
  if (rec.until && rec.until <= Date.now()) loginFails.delete(username);
  return false;
}

function noteFail(username) {
  const rec = loginFails.get(username) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) { rec.until = Date.now() + 600e3; rec.count = 0; }
  loginFails.set(username, rec);
}

/* ---------- 业务 ---------- */

// 记下成员最后一次用的手机，管理员后台能看到
function touchDevice(user, device) {
  if (!user) return false;
  const d = String(device || '').slice(0, 80);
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
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const name = String(body.name || body.username || '').trim().slice(0, 24);

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return send(res, 400, { error: '账号需 3-32 位字母数字' });
  if (password.length < 6) return send(res, 400, { error: '密码至少 6 位' });
  if (INVITE_CODE && String(body.invite || '') !== INVITE_CODE) return send(res, 403, { error: '邀请码不正确' });
  if (db.users.some((u) => u.username === username)) return send(res, 409, { error: '账号已存在' });

  const { salt, hash } = hashPassword(password);
  const user = {
    id: crypto.randomUUID(), username, name, salt, hash,
    role: db.users.length === 0 ? 'admin' : 'member',
    createdAt: new Date().toISOString(),
    device: String(body.device || '').slice(0, 80),
    device_at: Date.now(),
    last_seen: Date.now(),
  };
  db.users.push(user);
  const token = issueToken(user.id);
  await persist();
  return send(res, 201, { token, user: publicUser(user) });
}

async function handleLogin(req, res) {
  const body = await readBody(req);
  const username = String(body.username || '').trim().toLowerCase();
  if (isLocked(username)) return send(res, 429, { error: '失败次数过多，请 10 分钟后再试' });

  const user = db.users.find((u) => u.username === username);
  if (!user || !verifyPassword(String(body.password || ''), user)) {
    noteFail(username);
    return send(res, 401, { error: '账号或密码不正确' });
  }
  loginFails.delete(username);
  const token = issueToken(user.id);
  await persist();
  return send(res, 200, { token, user: publicUser(user) });
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

/**
 * 一次同步：客户端推本地改动，服务端回增量。
 * 冲突规则：同 id 取 updated_at 大的一方（客户端时间，允许小幅漂移）。
 * 可见性：自己的记录全部可见；别人的只回 visibility === 'team'。
 */
/* ---------- 记录写入（sync 与 report 共用） ---------- */

function upsertInto(list, item, owner) {
  if (!item || !item.id) return false;
  const incoming = {
    ...item,
    id: String(item.id),
    user_id: owner.id,
    user_name: owner.name,
    updated_at: Number(item.updated_at) || Date.now(),
    deleted: item.deleted ? 1 : 0,
    params: Array.isArray(item.params)
      ? item.params.slice(0, 12).map((x) => [String((x && x[0]) || '').slice(0, 24), String((x && x[1]) ?? '').slice(0, 24)])
      : [],
    // 免注册上报的一律团队可见，管理员才能看到
    visibility: owner.guest ? 'team' : (item.visibility === 'private' ? 'private' : 'team'),
    // server_at 用服务端时间做增量游标，不受手机时钟影响
    server_at: Date.now(),
  };
  const idx = list.findIndex((x) => x.id === incoming.id);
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

  for (const r of pushRecords.slice(0, 5000)) upsertInto(db.records, r, user);
  for (const f of pushFormulas.slice(0, 2000)) upsertInto(db.formulas, f, user);
  await persist();

  const visible = (x) => x.user_id === user.id || x.visibility === 'team';
  const changedRecords = db.records.filter((r) => visible(r) && Number(r.server_at || r.updated_at) > since);
  const changedFormulas = db.formulas.filter((f) => visible(f) && Number(f.server_at || f.updated_at) > since);

  return send(res, 200, {
    now: Date.now(),
    serverTime: new Date().toISOString(),
    records: changedRecords,
    formulas: changedFormulas,
    stats: { users: db.users.length, records: db.records.length },
  });
}


/**
 * 免注册上报：同事端只填「名字 + 团队口令」，算完把记录推上来。
 * 名字相同即视为同一个人，所以换手机也能把自己以前的记录拉回去。
 * 只能读回自己那份，看不到别人；管理员用账号登录后能看全部。
 */
async function handleReport(req, res) {
  const body = await readBody(req, 8 * 1024 * 1024);
  if (!TEAM_CODE) return send(res, 403, { error: '服务器没开上报模式，请联系管理员' });
  if (String(body.code || '') !== TEAM_CODE) return send(res, 403, { error: '团队口令不正确' });

  const name = String(body.name || '').trim().slice(0, 24);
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
    .filter((r) => r.user_id === owner.id && Number(r.server_at || r.updated_at) > since)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 500);

  return send(res, 200, { now: Date.now(), serverTime: new Date().toISOString(), records: mine, who: name });
}

async function handleLibrary(req, res, user) {
  if (!Array.isArray(db.library)) db.library = [];
  return send(res, 200, { formulas: db.library.filter((f) => f && f.name && f.expr), count: db.library.length });
}

async function handleLibraryPush(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能维护团队公式库' });
  const body = await readBody(req);
  if (!Array.isArray(db.library)) db.library = [];
  const pick = (f) => ({
    id: String((f && f.id) || '').slice(0, 64),
    name: String((f && f.name) || '').slice(0, 40),
    expr: String((f && f.expr) || '').slice(0, 200),
    unit: String((f && f.unit) || '').slice(0, 16),
    cat: String((f && f.cat) || '通用').slice(0, 20),
    vars: Array.isArray(f && f.vars)
      ? f.vars.slice(0, 20).map((v) => [String((v && v[0]) || '').slice(0, 16), String((v && v[1]) || '').slice(0, 24), String((v && v[2]) ?? '').slice(0, 24)])
      : [],
    dp: f && f.dp !== null && f.dp !== undefined && f.dp !== '' ? Math.max(0, Math.min(6, Number(f.dp) || 0)) : null,
    updater: user.name,
    updated_at: Date.now(),
  });
  // 按 id / 名称合并，别把别人先发布的冲掉
  (Array.isArray(body.formulas) ? body.formulas : []).slice(0, 300).map(pick).forEach((next) => {
    const idx = db.library.findIndex((x) => (next.id && x.id === next.id) || x.name === next.name);
    if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
    else db.library.push(next);
  });
  persist();
  return send(res, 200, { ok: true, count: db.library.length });
}

async function handleLibraryUpdate(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能修改团队公式库' });
  const body = await readBody(req);
  if (!Array.isArray(db.library)) db.library = [];
  const f = (body && body.formula) || {};
  const next = {
    id: String(f.id || '').slice(0, 64),
    name: String(f.name || '').slice(0, 40),
    expr: String(f.expr || '').slice(0, 200),
    unit: String(f.unit || '').slice(0, 16),
    cat: String(f.cat || '通用').slice(0, 20),
    vars: Array.isArray(f.vars)
      ? f.vars.slice(0, 20).map((v) => [String((v && v[0]) || '').slice(0, 16), String((v && v[1]) || '').slice(0, 24), String((v && v[2]) ?? '').slice(0, 24)])
      : [],
    dp: f && f.dp !== null && f.dp !== undefined && f.dp !== '' ? Math.max(0, Math.min(6, Number(f.dp) || 0)) : null,
    updater: user.name,
    updated_at: Date.now(),
  };
  if (!next.name || !next.expr) return send(res, 400, { error: '公式名称和表达式不能为空' });
  if (!next.id) next.id = 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const idx = db.library.findIndex((x) => x.id === next.id);
  if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
  else db.library.push(next);
  persist();
  return send(res, 200, { ok: true, formula: next });
}

async function handleLibraryDelete(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能修改团队公式库' });
  const body = await readBody(req);
  if (!Array.isArray(db.library)) db.library = [];
  const id = String((body && body.id) || '');
  const before = db.library.length;
  db.library = db.library.filter((x) => x.id !== id);
  persist();
  return send(res, 200, { ok: true, removed: before - db.library.length });
}

/* ---------- 公共大厅 ---------- */

const CHAT_KEEP = 300;
const CHAT_RETURN = 200;

function chatVisible() {
  return (db.messages || []).filter((m) => !m.deleted).slice(-CHAT_RETURN);
}

async function handleChatSend(req, res, user) {
  const body = await readBody(req);
  const text = String(body.text || '').replace(/\s+$/g, '').slice(0, 500);
  if (!text.trim()) return send(res, 400, { error: '内容不能为空' });
  if (!Array.isArray(db.messages)) db.messages = [];
  const now = Date.now();
  for (let i = db.messages.length - 1; i >= 0 && i > db.messages.length - 20; i--) {
    const m = db.messages[i];
    if (m.user_id === user.id && m.text === text && now - Number(m.at || 0) < 5000) {
      return send(res, 200, { ok: true, dup: true, messages: chatVisible(), now });
    }
  }
  db.messages.push({
    id: 'm_' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
    user_id: user.id, name: user.name, role: user.role || 'member', text, at: now,
  });
  if (db.messages.length > CHAT_KEEP) db.messages = db.messages.slice(-CHAT_KEEP);
  await persist();
  return send(res, 200, { ok: true, messages: chatVisible(), now });
}

async function handleChatDelete(req, res, user) {
  if (user.role !== 'admin') return send(res, 403, { error: '只有管理员能删除消息' });
  const body = await readBody(req);
  const m = (db.messages || []).find((x) => x.id === String(body.id || ''));
  if (!m) return send(res, 404, { error: '消息不存在' });
  m.deleted = 1; m.text = '';
  await persist();
  return send(res, 200, { ok: true, messages: chatVisible() });
}

async function handleTeam(req, res, user) {
  const url = new URL(req.url, 'http://x');
  const limit = Math.min(Number(url.searchParams.get('limit') || 500), 2000);
  const devById = {};
  db.users.forEach((u) => { devById[u.id] = u.device || ''; });
  const rows = db.records
    .filter((r) => !r.deleted && (r.user_id === user.id || (user.role === 'admin' && r.visibility === 'team')))
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, limit)
    .map((r) => ({ ...r, device: devById[r.user_id] || '' }));

  let members = [];
  if (user.role === 'admin') {
    const count = {};
    db.records.forEach((r) => { if (!r.deleted) count[r.user_id] = (count[r.user_id] || 0) + 1; });
    members = db.users.map((u) => ({
      id: u.id, name: u.name || u.username, role: u.role || 'member',
      device: u.device || '', device_at: u.device_at || 0,
      last_seen: u.last_seen || 0, records: count[u.id] || 0,
    })).sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0));
  }
  return send(res, 200, { records: rows, members });
}

/* ---------- 路由 ---------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (pathname === '/api/health') return send(res, 200, { ok: true, users: db.users.length, records: db.records.length });

  try {
    if (req.method === 'POST' && pathname === '/api/register') return await handleRegister(req, res);
    if (req.method === 'POST' && pathname === '/api/login') return await handleLogin(req, res);
    if (req.method === 'POST' && pathname === '/api/report') return await handleReport(req, res);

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
    console.error(e);
    return send(res, 400, { error: e.message || '请求处理失败' });
  }
});

load().then(() => {
  server.listen(PORT, () => console.log(`LabCore 同步服务已启动：http://0.0.0.0:${PORT}`));
});
