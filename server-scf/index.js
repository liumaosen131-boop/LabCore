/**
 * LabCore 同步服务 · 腾讯云 SCF（Web 函数）版
 *
 * 为什么单独一版：云函数没有硬盘，进程随时被回收，所以数据不能像 Node 版那样
 * 存本地 JSON 文件，改成放对象存储 COS 里的一个对象，每次请求读、改动后写回。
 * 20 人低频的用量下，这个开销（COS 读写各一次，几十毫秒）完全够用。
 *
 * 环境变量（在函数配置里加）：
 *   COS_BUCKET   存储桶名，形如 labcore-1300000000
 *   COS_REGION   存储桶地域，形如 ap-guangzhou
 *   COS_KEY      数据对象名，默认 labcore/data.json
 *   INVITE_CODE  注册邀请码（强烈建议设置；留空则任何人都能注册）
 *   TEAM_CODE    同事端「填名字就能上报」用的团队口令
 *   TOKEN_TTL_DAYS 登录有效期，默认 30
 *
 * 访问凭证：优先用函数绑定的运行角色（推荐，不用在代码里放密钥），
 * 没有角色时回退到 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY 环境变量。
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');

const BUCKET = process.env.COS_BUCKET || '';
const REGION = process.env.COS_REGION || 'ap-guangzhou';
const KEY = process.env.COS_KEY || 'labcore/data.json';
const INVITE_CODE = process.env.INVITE_CODE || '';
const TEAM_CODE = process.env.TEAM_CODE || ''; // 同事端「填名字就能上报」用的团队口令
const TOKEN_TTL = Number(process.env.TOKEN_TTL_DAYS || 30) * 864e5;
// 本地调试用：设了就把数据读写到本地文件，不碰 COS（生产别设）
const LOCAL_FILE = process.env.LC_FILE_STORE || '';

const TOKEN_RE = /^[a-f0-9]{64}$/;

/* ---------------- 小工具 ---------------- */

// 统一把输入转成截断后的字符串，避免超大字段 / 非字符串类型混进库里
const str = (v, max) => String(v == null ? '' : v).slice(0, max);

// 定长比较，验证口令/密码时不让响应时间泄露信息
function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? '' : a));
  const y = Buffer.from(String(b == null ? '' : b));
  if (x.length !== y.length) {
    crypto.timingSafeEqual(x, x);
    return false;
  }
  return crypto.timingSafeEqual(x, y);
}

// 请求头大小写不敏感（SCF 网关有时原样传，有时转小写）
function header(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  if (headers[name] !== undefined) return headers[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) return headers[k];
  }
  return '';
}

// 取真实来源 IP：优先网关透传的转发头，最后兜底 socket 地址
function clientIp(event) {
  const h = (event && event.headers) || {};
  const xff = String(header(h, 'x-forwarded-for') || '').split(',')[0].trim();
  if (xff) return xff.slice(0, 64);
  const real = String(header(h, 'x-real-ip') || '').trim();
  if (real) return real.slice(0, 64);
  const rc = event && event.requestContext && event.requestContext.identity && event.requestContext.identity.sourceIp;
  return String(rc || 'unknown').slice(0, 64);
}

// 内存滑窗限速：同一 key 在 windowMs 内最多 limit 次（单实例有效，实例回收后清零）
function makeLimiter(limit, windowMs) {
  const hits = new Map();
  return function allow(key) {
    const now = Date.now();
    let rec = hits.get(key);
    if (!rec || rec.reset <= now) {
      rec = { n: 0, reset: now + windowMs };
      hits.set(key, rec);
    }
    rec.n += 1;
    if (hits.size > 4000) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      while (hits.size > 4000) hits.delete(hits.keys().next().value);
    }
    return rec.n <= limit;
  };
}

const globalLimiter = makeLimiter(600, 60e3);   // 每 IP 每分钟总请求
const authLimiter = makeLimiter(30, 60e3);      // 每 IP 每分钟登录 + 注册
const registerLimiter = makeLimiter(8, 600e3);  // 每 IP 10 分钟最多注册 8 个账号
const reportLimiter = makeLimiter(120, 60e3);   // 每 IP 每分钟上报
const feedbackLimiter = makeLimiter(20, 600e3); // 每 IP 10 分钟最多提交 20 条反馈

const emptyDb = () => ({ users: [], records: [], formulas: [], library: [], reagents: [], reagentHidden: [], reagentsUpdatedAt: 0, reagentSubs: [], messages: [], feedback: [], tokens: Object.create(null) });

// 从 COS 读出来的 JSON 一律过一遍：只留认识的字段结构，令牌表只留合法 64 位十六进制键
function normalizeDb(raw) {
  const db = emptyDb();
  if (!raw || typeof raw !== 'object') return db;
  if (Array.isArray(raw.users)) db.users = raw.users.filter((u) => u && typeof u === 'object');
  if (Array.isArray(raw.records)) db.records = raw.records.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.formulas)) db.formulas = raw.formulas.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.library)) db.library = raw.library.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.reagents)) db.reagents = raw.reagents.filter((x) => x && typeof x === 'object');
  db.reagentHidden = Array.isArray(raw.reagentHidden) ? [...new Set(raw.reagentHidden.filter((x) => typeof x === 'string' && x).map((x) => x.slice(0, 80)))] : [];
  db.reagentsUpdatedAt = Number(raw.reagentsUpdatedAt) || 0;
  if (Array.isArray(raw.reagentSubs)) db.reagentSubs = raw.reagentSubs.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.messages)) db.messages = raw.messages.filter((x) => x && typeof x === 'object');
  if (Array.isArray(raw.feedback)) db.feedback = raw.feedback.filter((x) => x && typeof x === 'object');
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

/* ---------------- COS 存储 ---------------- */

// 本地文件模式的假 COS，只为在没有云环境时跑通逻辑
function fileStore() {
  return {
    getObject(params, cb) {
      try {
        const body = fs.readFileSync(LOCAL_FILE);
        cb(null, { Body: body, headers: { etag: '"local"' } });
      } catch (e) {
        cb(Object.assign(e, { statusCode: 404 }));
      }
    },
    putObject(params, cb) {
      try { fs.writeFileSync(LOCAL_FILE, params.Body); cb(null, {}); } catch (e) { cb(e); }
    },
  };
}

function cosClient(context) {
  if (LOCAL_FILE) return fileStore();
  const COS = require('cos-nodejs-sdk-v5');
  // 运行角色模式：SCF 会把临时密钥塞进 context 的环境变量
  const tmpId = (context && context.credentials && context.credentials.secretId) || process.env.TENCENTCLOUD_SECRETID;
  const tmpKey = (context && context.credentials && context.credentials.secretKey) || process.env.TENCENTCLOUD_SECRETKEY;
  const token = (context && context.credentials && context.credentials.token) || process.env.TENCENTCLOUD_SESSIONTOKEN;
  if (!tmpId || !tmpKey) throw new Error('缺少访问 COS 的凭证');
  return new COS({ SecretId: tmpId, SecretKey: tmpKey, SecurityToken: token });
}

function cosGet(cos, key) {
  return new Promise((resolve, reject) => {
    cos.getObject({ Bucket: BUCKET, Region: REGION, Key: key }, (err, data) => {
      if (err) return reject(err);
      resolve(data.Body);
    });
  });
}

function loadDb(cos) {
  return new Promise((resolve, reject) => {
    cos.getObject({ Bucket: BUCKET, Region: REGION, Key: KEY }, (err, data) => {
      if (err) {
        if (err.statusCode === 404) return resolve({ db: emptyDb(), etag: null });
        return reject(err);
      }
      try {
        const db = normalizeDb(JSON.parse(data.Body.toString('utf8')));
        resolve({ db, etag: data.headers && data.headers.etag });
      } catch (e) {
        reject(new Error('数据文件损坏'));
      }
    });
  });
}

function saveDb(cos, db, etag) {
  return new Promise((resolve, reject) => {
    const params = {
      Bucket: BUCKET,
      Region: REGION,
      Key: KEY,
      Body: JSON.stringify(db),
      ContentType: 'application/json',
    };
    // 乐观锁：带 If-Match 时，若期间被别人改过会失败，避免互相覆盖
    if (etag) params.Headers = { 'If-Match': etag };
    cos.putObject(params, (err) => (err ? reject(err) : resolve()));
  });
}

// COS 在 If-Match 不匹配时返回 409 / 412 或 ConditionalRequestConflict
function isConflict(e) {
  const code = Number(e && e.statusCode) || 0;
  const ec = String((e && e.code) || '');
  if (code === 409 || code === 412) return true;
  return /Conditional|Precondition|Conflict/i.test(ec) || /If-Match/i.test(String((e && e.message) || ''));
}

/**
 * 读 - 算 - 写 事务：写冲突时自动重新读最新数据再算一遍，最多重试 3 次。
 * apply(db) 必须是同步纯函数：返回 { code, payload, write }。
 * 之前冲突直接抛错（会把 COS 原始错误暴露给前端、这次写入也丢了），现在重试 + 统一兜底。
 */
async function withDb(cos, apply) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { db, etag } = await loadDb(cos);
    const res = apply(db);
    if (!res.write) return [res.code, res.payload];
    try {
      await saveDb(cos, db, etag);
      return [res.code, res.payload];
    } catch (e) {
      lastErr = e;
      if (!isConflict(e)) throw e;
      await new Promise((r) => setTimeout(r, 60 + Math.floor(Math.random() * 140)));
    }
  }
  throw lastErr || new Error('写入冲突');
}

/* ---------------- 口令与令牌 ---------------- */

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  return { salt: s, hash: crypto.scryptSync(password, s, 64).toString('hex') };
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

function issueToken(db, userId) {
  if (!db.tokens || typeof db.tokens !== 'object') db.tokens = Object.create(null);
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = { userId, expires: Date.now() + TOKEN_TTL };
  // 顺手清掉过期令牌，免得文件越来越大
  const now = Date.now();
  for (const [k, v] of Object.entries(db.tokens)) {
    if (!TOKEN_RE.test(k) || !v || Number(v.expires) < now) delete db.tokens[k];
  }
  return token;
}

function userFromToken(db, headers) {
  const auth = String(header(headers, 'authorization') || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  // 只认 64 位小写十六进制令牌，且必须是自己表里的键（防 __proto__ / constructor 这类原型链键）
  if (!TOKEN_RE.test(token)) return null;
  if (!db.tokens || !Object.prototype.hasOwnProperty.call(db.tokens, token)) return null;
  const hit = db.tokens[token];
  if (!hit || typeof hit !== 'object' || !Number.isFinite(Number(hit.expires)) || Number(hit.expires) < Date.now()) return null;
  return db.users.find((u) => u && u.id === hit.userId) || null;
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

/* ---------------- 业务 ---------------- */

// 登录失败计数：按「账号 + 来源 IP」锁 5 次，避免陌生人恶意把别人的账号锁死；
// 同时按账号记一个较高的总量阈值（40 次 / 10 分钟），挡分布式撞库。
const loginFails = new Map();
const userFails = new Map();
// 团队口令输错计数，按 IP 记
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

function handleRegister(db, body, ip) {
  const username = str(body.username, 64).trim().toLowerCase();
  const password = String(body.password == null ? '' : body.password);
  const name = str(body.name || body.username, 24).replace(/[\u0000-\u001f\u007f]/g, '').trim() || username;

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return [400, { error: '账号需 3-32 位小写字母、数字、下划线' }];
  if (password.length < 6) return [400, { error: '密码至少 6 位' }];
  if (password.length > 128) return [400, { error: '密码太长了，最多 128 位' }];
  if (INVITE_CODE && !safeEqual(body.invite, INVITE_CODE)) return [403, { error: '邀请码不正确' }];
  if (db.users.some((u) => u.username === username)) return [409, { error: '账号已存在' }];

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
  const token = issueToken(db, user.id);
  return [201, { token, user: publicUser(user) }];
}

function handleLogin(db, body, ip) {
  const username = str(body.username, 64).trim().toLowerCase();
  const password = String(body.password == null ? '' : body.password);
  if (password.length > 200) return [400, { error: '密码过长' }];

  const key = username + '|' + ip;
  if (lockedIn(loginFails, key) || lockedIn(userFails, username)) {
    return [429, { error: '失败次数过多，请 10 分钟后再试' }];
  }

  const user = db.users.find((u) => u && u.username === username);
  if (!user || !verifyPassword(password, user)) {
    bump(loginFails, key, 5, 600e3);
    bump(userFails, username, 40, 600e3);
    return [401, { error: '账号或密码不正确' }];
  }
  loginFails.delete(key);
  userFails.delete(username);
  touchDevice(user, body.device);
  return [200, { token: issueToken(db, user.id), user: publicUser(user) }];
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
    // 录入参数（质量、滴定体积等），只留前 12 组，各自截断，避免被塞大字段
    params: Array.isArray(item.params)
      ? item.params.slice(0, 12).map((p) => [str(p && p[0], 24), str(p && p[1], 24)])
      : [],
    updated_at: Number(item.updated_at) || Date.now(),
    server_at: Date.now(),
    deleted: item.deleted ? 1 : 0,
    // 免注册上报一律团队可见，只有管理员能看到
    visibility: owner.guest ? 'team' : (item.visibility === 'private' ? 'private' : 'team'),
    user_id: owner.id,
    user_name: owner.name,
  };
}

function upsertInto(list, item, owner) {
  if (!item || typeof item !== 'object' || !item.id) return null;
  const incoming = pickRecord(item, owner);
  if (!incoming.id) return null;
  const idx = list.findIndex((x) => x && x.id === incoming.id);
  if (idx < 0) { list.push(incoming); return incoming; }
  // 只能覆盖自己的记录，且时间要更新
  if (list[idx].user_id === owner.id && incoming.updated_at >= (Number(list[idx].updated_at) || 0)) {
    list[idx] = { ...list[idx], ...incoming };
    return incoming;
  }
  return null;
}

function handleSync(db, body, user) {
  const since = Number(body.since || 0);
  const pushRecords = Array.isArray(body.records) ? body.records.slice(0, 2000) : [];
  const pushFormulas = Array.isArray(body.formulas) ? body.formulas.slice(0, 500) : [];

  let touched = touchDevice(user, body.device);
  for (const r of pushRecords) if (upsertInto(db.records, r, user)) touched = true;
  for (const f of pushFormulas) if (upsertInto(db.formulas, f, user)) touched = true;

  // 可见性收紧：自己的记录永远可见；全组 team 记录只有管理员能拉（管理员后台看全组）。
  // 普通成员即使抓到接口，也拿不到同事的数据。
  const isAdmin = user.role === 'admin';
  const visible = (x) => x && (x.user_id === user.id || (isAdmin && x.visibility === 'team'));
  const records = db.records.filter((r) => visible(r) && Number(r.server_at || r.updated_at) > since);
  const formulas = db.formulas.filter((f) => visible(f) && Number(f.server_at || f.updated_at) > since);

  return [200, {
    now: Date.now(),
    serverTime: new Date().toISOString(),
    records,
    formulas,
  }, touched];
}


/** 免注册上报：只有名字 + 团队口令，返回自己那份记录 */
function handleReport(db, body, ip) {
  if (!TEAM_CODE) return [403, { error: '服务器没开上报模式' }];
  if (lockedIn(codeFails, ip)) return [429, { error: '口令尝试次数过多，请稍后再试' }];
  if (!safeEqual(body.code, TEAM_CODE)) {
    bump(codeFails, ip, 8, 1800e3);
    return [403, { error: '团队口令不正确' }];
  }

  const name = str(body.name, 24).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!name) return [400, { error: '请先填名字' }];

  const owner = {
    id: 'guest:' + crypto.createHash('sha256').update(name).digest('hex').slice(0, 16),
    name,
    guest: true,
  };
  const since = Number(body.since || 0);
  const pushRecords = Array.isArray(body.records) ? body.records.slice(0, 2000) : [];

  let touched = false;
  for (const r of pushRecords) if (upsertInto(db.records, r, owner)) touched = true;

  const mine = db.records
    .filter((r) => r && r.user_id === owner.id && Number(r.server_at || r.updated_at) > since)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 500);

  return [200, { now: Date.now(), serverTime: new Date().toISOString(), records: mine, who: name }, touched];
}

/* ---------------- 团队共享公式库 ---------------- */

function pickFormula(f) {
  const vars = cleanVars(f && f.vars);
  return {
    id: str(f && f.id, 64),
    name: str(f && f.name, 40),
    expr: str(f && f.expr, 200),
    unit: str(f && f.unit, 16),
    cat: str((f && f.cat) || '通用', 20),
    vars,
    dp: f && f.dp !== null && f.dp !== undefined && f.dp !== '' ? Math.max(0, Math.min(6, Number(f.dp) || 0)) : null,
    updater: str(f && f.updater, 24),
    updated_at: Number((f && f.updated_at) || Date.now()),
  };
}

function handleLibrary(db) {
  const list = db.library.filter((f) => f && f.name && f.expr);
  return [200, { formulas: list, count: list.length }];
}

function handleLibraryPush(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能维护团队公式库' }];
  const incoming = Array.isArray(body && body.formulas) ? body.formulas.slice(0, 300) : [];
  const now = Date.now();
  incoming.forEach((f) => {
    const next = { ...pickFormula({ ...f, updater: user.name }), updated_at: now };
    if (!next.name || !next.expr) return;
    const idx = db.library.findIndex((x) => (next.id && x.id === next.id) || x.name === next.name);
    if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
    else db.library.push(next);
  });
  return [200, { ok: true, count: db.library.length }, true];
}

// 管理员在团队库里直接改一条（或新增一条）
function handleLibraryUpdate(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能修改团队公式库' }];
  const f = (body && body.formula) || {};
  const next = { ...pickFormula({ ...f, updater: user.name }), updated_at: Date.now() };
  if (!next.name || !next.expr) return [400, { error: '公式名称和表达式不能为空' }];
  if (!next.id) next.id = 'lib_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
  const idx = db.library.findIndex((x) => x.id === next.id);
  if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
  else db.library.push(next);
  return [200, { ok: true, formula: next }, true];
}

function handleLibraryDelete(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能修改团队公式库' }];
  const id = str(body && body.id, 64);
  const before = db.library.length;
  db.library = db.library.filter((x) => x.id !== id);
  return [200, { ok: true, removed: before - db.library.length }, before !== db.library.length];
}

/* ---------------- 云端配药表（管理员维护，全员可拉取） ---------------- */

function pickReagent(r) {
  return {
    id: str(r && r.id, 64),
    cat: str((r && r.cat) || '其他', 40),
    name: str(r && r.name, 40),
    spec: str(r && r.spec, 40),
    prep: str(r && r.prep, 1500),
    updater: str(r && r.updater, 24),
    updated_at: Number((r && r.updated_at) || Date.now()),
  };
}

function handleReagentsGet(db) {
  const list = (db.reagents || []).filter((r) => r && r.name && r.prep);
  const hidden = Array.isArray(db.reagentHidden) ? db.reagentHidden : [];
  return [200, { reagents: list, count: list.length, hidden, updatedAt: Number(db.reagentsUpdatedAt) || 0 }];
}

function handleReagentSave(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能维护云端配药表' }];
  if (!Array.isArray(db.reagents)) db.reagents = [];
  const f = (body && body.reagent) || {};
  const next = { ...pickReagent({ ...f, updater: user.name }), updated_at: Date.now() };
  if (!next.name) return [400, { error: '药剂名称不能为空' }];
  if (!next.prep) return [400, { error: '配制方法不能为空' }];
  next.cat = next.cat || '其他';
  if (!next.id) next.id = 'cr_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  const baseId = str(body && body.baseId, 80);
  const idx = db.reagents.findIndex((x) => x && x.id === next.id);
  if (idx >= 0) db.reagents[idx] = { ...db.reagents[idx], ...next };
  else db.reagents.push(next);
  if (baseId) {
    if (!Array.isArray(db.reagentHidden)) db.reagentHidden = [];
    if (!db.reagentHidden.includes(baseId)) db.reagentHidden.push(baseId);
  }
  db.reagentsUpdatedAt = Date.now();
  return [200, { ok: true, reagent: next, hidden: db.reagentHidden || [], updatedAt: db.reagentsUpdatedAt }, true];
}

function handleReagentDelete(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能维护云端配药表' }];
  if (!Array.isArray(db.reagents)) db.reagents = [];
  const id = str(body && body.id, 64);
  const baseId = str(body && body.baseId, 80);
  const before = db.reagents.length;
  if (id) db.reagents = db.reagents.filter((x) => x && x.id !== id);
  let hidChanged = false;
  if (baseId) {
    if (!Array.isArray(db.reagentHidden)) db.reagentHidden = [];
    if (!db.reagentHidden.includes(baseId)) { db.reagentHidden.push(baseId); hidChanged = true; }
  }
  const removed = before - db.reagents.length;
  if (removed || hidChanged) db.reagentsUpdatedAt = Date.now();
  return [200, { ok: true, removed: removed + (baseId ? 1 : 0), hidden: db.reagentHidden || [], updatedAt: Number(db.reagentsUpdatedAt) || 0 }, removed > 0 || hidChanged];
}

function publicSubmission(s) {
  return {
    id: str(s.id, 64),
    cat: str(s.cat, 40),
    name: str(s.name, 40),
    spec: str(s.spec, 40),
    prep: str(s.prep, 1500),
    submitter: str(s.submitter, 24),
    submitted_at: Number(s.submitted_at) || 0,
    status: s.status === 'approved' ? 'approved' : (s.status === 'rejected' ? 'rejected' : 'pending'),
    reviewed_at: Number(s.reviewed_at) || 0,
    reviewed_by: str(s.reviewed_by, 24),
    note: str(s.note, 200),
    reagent_id: str(s.reagent_id, 64),
  };
}

function handleReagentSubmit(db, body, user) {
  if (!Array.isArray(db.reagentSubs)) db.reagentSubs = [];
  if (!Array.isArray(db.reagents)) db.reagents = [];
  const f = (body && body.reagent) || {};
  const next = { ...pickReagent({ cat: f.cat, name: f.name, spec: f.spec, prep: f.prep }), id: '', updater: '', updated_at: 0 };
  if (!next.name) return [400, { error: '药剂名称不能为空' }];
  if (!next.prep) return [400, { error: '配制方法不能为空' }];
  next.cat = next.cat || '其他';
  const dupPending = db.reagentSubs.some((x) => x && x.status === 'pending' && x.submitter_id === user.id && x.name === next.name && x.spec === next.spec && x.prep === next.prep);
  if (dupPending) return [409, { error: '这条配方已经提交过了，请等待管理员审核' }];
  const dupCloud = db.reagents.some((x) => x && x.name === next.name && (x.spec || '') === next.spec && x.prep === next.prep);
  if (dupCloud) return [409, { error: '云端库存里已经有相同的配方了' }];
  const pendingMine = db.reagentSubs.filter((x) => x && x.status === 'pending' && x.submitter_id === user.id).length;
  if (pendingMine >= 20) return [429, { error: '你待审核的配方太多了，先等管理员处理' }];
  const sub = {
    id: 'rs_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'),
    cat: next.cat, name: next.name, spec: next.spec, prep: next.prep,
    submitter: user.name, submitter_id: user.id,
    submitted_at: Date.now(), status: 'pending', reviewed_at: 0, reviewed_by: '', note: '', reagent_id: '',
  };
  db.reagentSubs.push(sub);
  // 只保留最近 400 条审核记录，旧的已处理记录清掉，避免数据无限增长
  if (db.reagentSubs.length > 400) {
    const pending = db.reagentSubs.filter((x) => x && x.status === 'pending');
    const done = db.reagentSubs.filter((x) => x && x.status !== 'pending').slice(-200);
    db.reagentSubs = pending.concat(done).slice(-400);
  }
  return [200, { ok: true, submission: publicSubmission(sub) }, true];
}

function handleMyReagentSubs(db, user) {
  const list = (db.reagentSubs || []).filter((x) => x && x.submitter_id === user.id)
    .sort((a, b) => (Number(b.submitted_at) || 0) - (Number(a.submitted_at) || 0))
    .slice(0, 100).map(publicSubmission);
  return [200, { submissions: list }, false];
}

function handleReagentSubs(db, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能审核云端配药' }];
  const list = (db.reagentSubs || []).filter((x) => x && x.name && x.prep)
    .sort((a, b) => {
      const pa = a.status === 'pending' ? 0 : 1, pb = b.status === 'pending' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (Number(b.submitted_at) || 0) - (Number(a.submitted_at) || 0);
    })
    .slice(0, 120).map(publicSubmission);
  const pending = list.filter((x) => x.status === 'pending').length;
  return [200, { submissions: list, pending: pending }, false];
}

function handleReagentReview(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能审核云端配药' }];
  if (!Array.isArray(db.reagentSubs)) db.reagentSubs = [];
  if (!Array.isArray(db.reagents)) db.reagents = [];
  const id = str(body && body.id, 64);
  const action = body && body.action === 'approve' ? 'approve' : (body && body.action === 'reject' ? 'reject' : '');
  if (!id || !action) return [400, { error: '参数不完整' }];
  const idx = db.reagentSubs.findIndex((x) => x && x.id === id);
  if (idx < 0) return [404, { error: '没找到这条提交' }];
  const sub = db.reagentSubs[idx];
  if (sub.status !== 'pending') return [400, { error: '这条提交已经处理过了' }];
  const now = Date.now();
  let created = null;
  if (action === 'approve') {
    const next = { ...pickReagent({ cat: sub.cat || '其他', name: sub.name, spec: sub.spec || '', prep: sub.prep, updater: user.name }), updated_at: now };
    next.id = 'cr_' + now + '_' + crypto.randomBytes(3).toString('hex');
    db.reagents.push(next);
    db.reagentsUpdatedAt = now;
    sub.reagent_id = next.id;
    created = next;
    sub.status = 'approved';
  } else {
    sub.status = 'rejected';
  }
  sub.reviewed_at = now;
  sub.reviewed_by = user.name;
  sub.note = str(body && body.note, 200);
  db.reagentSubs[idx] = sub;
  return [200, { ok: true, submission: publicSubmission(sub), reagent: created, updatedAt: Number(db.reagentsUpdatedAt) || 0 }, true];
}

/* ---------- 公共大厅 ---------- */

const CHAT_KEEP = 300;
const CHAT_RETURN = 200;
const CHAT_MIN_MS = 1200; // 同一人两条消息的最短间隔，防刷屏
const lastChatAt = new Map();

function chatVisible(db) {
  return (db.messages || []).filter((m) => m && !m.deleted).slice(-CHAT_RETURN);
}

function chatCoolingDown(user) {
  const now = Date.now();
  return now - (lastChatAt.get(user.id) || 0) < CHAT_MIN_MS;
}

// 同一个人 5 秒内重复提交同样的内容，当作误触，不再入库
function handleChatSend(db, body, user) {
  const text = str(body.text, 501).replace(/\s+$/g, '').slice(0, 500);
  if (!text.trim()) return [400, { error: '内容不能为空' }];
  const now = Date.now();
  for (let i = db.messages.length - 1; i >= 0 && i > db.messages.length - 20; i--) {
    const m = db.messages[i];
    if (m && m.user_id === user.id && m.text === text && now - Number(m.at || 0) < 5000) {
      return [200, { ok: true, dup: true, messages: chatVisible(db), now }];
    }
  }
  if (chatCoolingDown(user)) return [429, { error: '发得太快了，稍等一秒再发' }];
  db.messages.push({
    id: 'm_' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
    user_id: user.id,
    name: str(user.name, 24),
    role: user.role || 'member',
    text,
    at: now,
  });
  if (db.messages.length > CHAT_KEEP) db.messages = db.messages.slice(-CHAT_KEEP);
  return [200, { ok: true, messages: chatVisible(db), now }, true];
}

function noteChatSent(user) {
  const now = Date.now();
  lastChatAt.set(user.id, now);
  if (lastChatAt.size > 4000) {
    for (const [k, v] of lastChatAt) if (now - v > 60e6) lastChatAt.delete(k);
    while (lastChatAt.size > 4000) lastChatAt.delete(lastChatAt.keys().next().value);
  }
}

function handleChatGet(db) {
  return [200, { messages: chatVisible(db), now: Date.now() }];
}

function handleChatDelete(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能删除消息' }];
  const id = str(body.id, 80);
  const m = (db.messages || []).find((x) => x && x.id === id);
  if (!m) return [404, { error: '消息不存在' }];
  m.deleted = 1;
  m.text = '';
  return [200, { ok: true, messages: chatVisible(db) }];
}

function handleTeam(db, query, user) {
  const limit = Math.min(Math.max(Number(query.limit || query['limit'] || 500) || 500, 1), 2000);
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
      id: u.id,
      name: u.name || u.username,
      role: u.role || 'member',
      device: str(u.device, 80),
      device_at: u.device_at || 0,
      last_seen: u.last_seen || 0,
      records: count[u.id] || 0,
    })).sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0));
  }
  return [200, { records: rows, members }];
}

/* ---------------- 问题反馈（全员提交，管理员查看处理） ---------------- */

const FB_CATS = ['故障问题', '功能建议', '体验优化', '其他'];
const FB_KEEP = 1000;

function publicFeedback(f, adminView) {
  const out = {
    id: str(f.id, 64),
    cat: FB_CATS.indexOf(f.cat) >= 0 ? f.cat : '其他',
    content: str(f.content, 2000),
    contact: str(f.contact, 100),
    device: str(f.device, 120),
    platform: str(f.platform, 30),
    app_version: str(f.app_version, 32),
    page: str(f.page, 40),
    submitter: str(f.submitter, 24),
    created_at: Number(f.created_at) || 0,
    status: f.status === 'resolved' ? 'resolved' : 'open',
    reply: str(f.reply, 500),
    replied_at: Number(f.replied_at) || 0,
    replied_by: str(f.replied_by, 24),
  };
  if (adminView) out.username = str(f.username, 64);
  return out;
}

function handleFeedbackSubmit(db, body, user) {
  if (!Array.isArray(db.feedback)) db.feedback = [];
  const rawContent = String(body && body.content != null ? body.content : '').replace(/\r\n?/g, '\n').trim();
  if (rawContent.length < 2) return [400, { error: '请写清楚遇到的问题（至少 2 个字）' }];
  if (rawContent.length > 2000) return [400, { error: '反馈内容最多 2000 字，请精简一下' }];
  const cat = FB_CATS.indexOf(body && body.cat) >= 0 ? body.cat : '其他';
  const contact = str(body && body.contact, 100).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const now = Date.now();
  const dup = db.feedback.find((x) => x && x.user_id === user.id && x.content === rawContent && x.cat === cat && now - (Number(x.created_at) || 0) < 300000);
  if (dup) return [409, { error: '刚刚已经提交过相同的反馈，请等待管理员处理' }];
  const mineOpen = db.feedback.filter((x) => x && x.user_id === user.id && x.status !== 'resolved').length;
  if (mineOpen >= 30) return [429, { error: '你还有 30 条反馈没处理，先等管理员看完再提交新的吧' }];
  const item = {
    id: 'fb_' + now.toString(36) + '_' + crypto.randomBytes(4).toString('hex'),
    user_id: user.id,
    username: str(user.username, 64),
    submitter: str(user.name || user.username || '匿名', 24),
    cat,
    content: rawContent,
    contact,
    device: str(body && body.device, 120),
    platform: str(body && body.platform, 30),
    app_version: str(body && body.app_version, 32),
    page: str(body && body.page, 40),
    created_at: now,
    status: 'open',
    reply: '',
    replied_at: 0,
    replied_by: '',
  };
  db.feedback.push(item);
  if (db.feedback.length > FB_KEEP) {
    // 超量时优先丢最早已处理的，保留全部待处理反馈
    const open = db.feedback.filter((x) => x && x.status !== 'resolved');
    const done = db.feedback.filter((x) => x && x.status === 'resolved');
    if (open.length >= FB_KEEP) db.feedback = open.slice(-FB_KEEP);
    else db.feedback = open.concat(done.slice(-(FB_KEEP - open.length)));
    db.feedback.sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0));
  }
  return [200, { ok: true, feedback: publicFeedback(item, false) }, true];
}

function handleFeedbackMine(db, user) {
  const list = (db.feedback || []).filter((x) => x && x.user_id === user.id)
    .sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0))
    .slice(0, 100).map((x) => publicFeedback(x, false));
  return [200, { feedback: list }, false];
}

function handleFeedbackAdminList(db, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能查看全部反馈' }];
  const all = (db.feedback || []).filter((x) => x && x.content)
    .sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0));
  const open = all.filter((x) => x.status !== 'resolved').length;
  return [200, { feedback: all.slice(0, 500).map((x) => publicFeedback(x, true)), total: all.length, open, resolved: all.length - open }, false];
}

function handleFeedbackReview(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能处理反馈' }];
  if (!Array.isArray(db.feedback)) db.feedback = [];
  const id = str(body && body.id, 64);
  const idx = db.feedback.findIndex((x) => x && x.id === id);
  if (idx < 0) return [404, { error: '没找到这条反馈' }];
  const status = body && body.status === 'resolved' ? 'resolved' : (body && body.status === 'open' ? 'open' : '');
  if (!status) return [400, { error: '状态参数不正确' }];
  const hasReply = !!(body && Object.prototype.hasOwnProperty.call(body, 'reply') && body.reply != null);
  const replyRaw = hasReply ? String(body.reply).replace(/\r\n?/g, '\n').trim() : str(db.feedback[idx].reply, 500);
  if (replyRaw.length > 500) return [400, { error: '回复最多 500 字' }];
  const item = db.feedback[idx];
  item.status = status;
  item.reply = replyRaw;
  if (hasReply || !item.replied_at) {
    item.replied_at = Date.now();
    item.replied_by = str(user.name || user.username, 24);
  }
  db.feedback[idx] = item;
  return [200, { ok: true, feedback: publicFeedback(item, true) }, true];
}

/* ---------------- 入口 ---------------- */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const reply = (code, body) => ({
  statusCode: code,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...CORS },
  body: JSON.stringify(body),
  isBase64Encoded: false,
});

exports.main_handler = async (event, context) => {
  const method = (event.httpMethod || 'GET').toUpperCase();
  const path = event.path || '/';
  const query = event.queryString || {};
  const headers = event.headers || {};

  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  const ip = clientIp(event);
  if (!globalLimiter(ip)) return reply(429, { error: '请求太频繁，请稍后再试' });

  let body = {};
  if (event.body) {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    if (raw && raw.length > 8 * 1024 * 1024) return reply(413, { error: '请求体过大' });
    try { body = raw ? JSON.parse(raw) : {}; } catch { return reply(400, { error: 'JSON 格式错误' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'JSON 格式错误' });
  }

  // 健康检查不读数据不查库：只回 ok，不暴露用户数/记录数
  if (path === '/api/health' && method === 'GET') return reply(200, { ok: true, runtime: 'scf' });

  // 公开的客户端配置：只告诉前端需不需要邀请码，不泄露码本身
  if (path === '/api/config' && method === 'GET') {
    return reply(200, { inviteRequired: !!INVITE_CODE, reportEnabled: !!TEAM_CODE });
  }

  try {
    const cos = cosClient(context);

    // 分享短链接：/d 直接跳到安装包下载（默认域名不允许直接渲染网页，跳转最稳妥）
    if ((path === '/d' || path === '/download') && method === 'GET') {
      return {
        statusCode: 302,
        headers: { Location: '/api/apk', 'Cache-Control': 'no-store' },
        body: '',
        isBase64Encoded: false,
      };
    }

    // 版本检查：给 App 内更新用，返回最新版本号、说明、安装包地址与校验值
    if (path === '/api/version' && method === 'GET') {
      try {
        const raw = await cosGet(cos, process.env.APK_VERSION_KEY || 'labcore/version.json');
        const v = JSON.parse(raw.toString('utf8'));
        return reply(200, v);
      } catch (e) {
        console.error('version error', e && e.message);
        return reply(200, { versionCode: 0, versionName: '', notes: '', error: '还没有发布版本信息' });
      }
    }

    // 安装包下载：从 COS 取字节流回传（COS 默认域名禁止分发 APK，只能这里中转）
    if (path === '/api/apk' && method === 'GET') {
      try {
        const buf = await cosGet(cos, process.env.APK_KEY || 'labcore/LabCore.apk');
        return {
          statusCode: 200,
          headers: {
            'Content-Type': 'application/vnd.android.package-archive',
            'Content-Length': String(buf.length),
            'Content-Disposition': 'attachment; filename="LabCore.apk"',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            'Access-Control-Allow-Origin': '*',
          },
          body: buf.toString('base64'),
          isBase64Encoded: true,
        };
      } catch (e) {
        console.error('apk error', e && e.message);
        return reply(404, { error: '安装包还没上传' });
      }
    }

    if (method === 'POST' && path === '/api/register') {
      if (!authLimiter(ip)) return reply(429, { error: '操作太频繁，请稍后再试' });
      if (!registerLimiter(ip)) return reply(429, { error: '注册太频繁，请稍后再试' });
      const [code, payload] = await withDb(cos, (db) => {
        const [c, p] = handleRegister(db, body, ip);
        return { code: c, payload: p, write: c < 300 };
      });
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/login') {
      if (!authLimiter(ip)) return reply(429, { error: '操作太频繁，请稍后再试' });
      const [code, payload] = await withDb(cos, (db) => {
        const [c, p] = handleLogin(db, body, ip);
        return { code: c, payload: p, write: c < 300 };
      });
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/report') {
      if (!reportLimiter(ip)) return reply(429, { error: '请求太频繁，请稍后再试' });
      const [code, payload] = await withDb(cos, (db) => {
        const [c, p, touched] = handleReport(db, body, ip);
        return { code: c, payload: p, write: !!touched };
      });
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/feedback') {
      if (!feedbackLimiter(ip)) return reply(429, { error: '反馈提交太频繁，请稍后再试' });
      const [code, payload] = await withDb(cos, (db) => {
        let user = userFromToken(db, headers);
        if (!user && body && body.name && body.code && TEAM_CODE) {
          if (lockedIn(codeFails, ip)) return { code: 429, payload: { error: '口令尝试次数过多，请稍后再试' }, write: false };
          if (!safeEqual(body.code, TEAM_CODE)) {
            bump(codeFails, ip, 8, 1800e3);
            return { code: 403, payload: { error: '团队口令不正确' }, write: false };
          }
          const gname = str(body.name, 24).replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (gname) {
            user = {
              id: 'guest:' + crypto.createHash('sha256').update(gname).digest('hex').slice(0, 16),
              name: gname, username: '', role: 'guest', guest: true,
            };
          }
        }
        if (!user) return { code: 401, payload: { error: '请先登录账号后再提交反馈' }, write: false };
        const [c, p, w] = handleFeedbackSubmit(db, body, user);
        return { code: c, payload: p, write: !!w };
      });
      return reply(code, payload);
    }

    // 以下接口都要登录：在事务里取用户，避免拿着旧数据校验
    const authCall = (apply) => withDb(cos, (db) => {
      const user = userFromToken(db, headers);
      if (!user) return { code: 401, payload: { error: '未登录或登录已过期' }, write: false };
      const [c, p, write] = apply(db, user);
      return { code: c, payload: p, write: !!write };
    });

    if (method === 'POST' && path === '/api/sync') {
      const [code, payload] = await authCall((db, user) => handleSync(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/team') {
      const [code, payload] = await authCall((db, user) => handleTeam(db, query, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/library') {
      const [code, payload] = await authCall((db) => handleLibrary(db));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library') {
      const [code, payload] = await authCall((db, user) => handleLibraryPush(db, body, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library/update') {
      const [code, payload] = await authCall((db, user) => handleLibraryUpdate(db, body, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library/delete') {
      const [code, payload] = await authCall((db, user) => handleLibraryDelete(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/reagents') {
      const [code, payload] = await authCall((db) => handleReagentsGet(db));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/reagents/save') {
      const [code, payload] = await authCall((db, user) => handleReagentSave(db, body, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/reagents/delete') {
      const [code, payload] = await authCall((db, user) => handleReagentDelete(db, body, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/reagents/submit') {
      const [code, payload] = await authCall((db, user) => handleReagentSubmit(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/reagents/my-submissions') {
      const [code, payload] = await authCall((db, user) => handleMyReagentSubs(db, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/reagents/submissions') {
      const [code, payload] = await authCall((db, user) => handleReagentSubs(db, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/reagents/review') {
      const [code, payload] = await authCall((db, user) => handleReagentReview(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/chat') {
      const [code, payload] = await authCall((db) => handleChatGet(db));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/chat') {
      let chatUid = '';
      const [code, payload] = await authCall((db, user) => { chatUid = user.id; return handleChatSend(db, body, user); });
      if (code === 200 && chatUid && !(payload && payload.dup)) noteChatSent({ id: chatUid });
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/chat/delete') {
      const [code, payload] = await authCall((db, user) => handleChatDelete(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/feedback/mine') {
      const [code, payload] = await authCall((db, user) => handleFeedbackMine(db, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/feedback') {
      const [code, payload] = await authCall((db, user) => handleFeedbackAdminList(db, user));
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/feedback/review') {
      const [code, payload] = await authCall((db, user) => handleFeedbackReview(db, body, user));
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/me') {
      const [code, payload] = await authCall((db, user) => [200, { user: publicUser(user) }, false]);
      return reply(code, payload);
    }

    return reply(404, { error: '接口不存在' });
  } catch (e) {
    // 详细错误只打日志，不回给前端（避免泄露存储桶、内部路径、密钥等细节）
    console.error('main_handler error:', e && (e.stack || e.message || e));
    return reply(500, { error: '服务繁忙，请稍后再试' });
  }
};