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
 *   INVITE_CODE  注册邀请码，留空不校验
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

const emptyDb = () => ({ users: [], records: [], formulas: [], library: [], tokens: {}, messages: [] });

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
  if (!tmpId || !tmpKey) throw new Error('缺少访问 COS 的凭证：请给函数绑定运行角色，或配置 SecretId/SecretKey');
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
        const db = JSON.parse(data.Body.toString('utf8'));
        resolve({ db: Object.assign(emptyDb(), db), etag: data.headers && data.headers.etag });
      } catch (e) {
        reject(new Error('数据文件损坏：' + e.message));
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

/* ---------------- 口令与令牌 ---------------- */

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  return { salt: s, hash: crypto.scryptSync(password, s, 64).toString('hex') };
}

function verifyPassword(password, user) {
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

function issueToken(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[token] = { userId, expires: Date.now() + TOKEN_TTL };
  // 顺手清掉过期令牌，免得文件越来越大
  const now = Date.now();
  for (const [k, v] of Object.entries(db.tokens)) if (v.expires < now) delete db.tokens[k];
  return token;
}

function userFromToken(db, headers) {
  const auth = headers.authorization || headers.Authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const hit = token && db.tokens[token];
  if (!hit || hit.expires < Date.now()) return null;
  return db.users.find((u) => u.id === hit.userId) || null;
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

/* ---------------- 业务 ---------------- */

const loginFails = new Map(); // 单实例内有效，够用；实例回收后清零

function isLocked(username) {
  const rec = loginFails.get(username);
  return !!(rec && rec.until && rec.until > Date.now());
}

function noteFail(username) {
  const rec = loginFails.get(username) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= 5) { rec.until = Date.now() + 600e3; rec.count = 0; }
  loginFails.set(username, rec);
}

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

function handleRegister(db, body) {
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const name = String(body.name || body.username || '').trim().slice(0, 24);

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return [400, { error: '账号需 3-32 位小写字母、数字、下划线' }];
  if (password.length < 6) return [400, { error: '密码至少 6 位' }];
  if (INVITE_CODE && String(body.invite || '') !== INVITE_CODE) return [403, { error: '邀请码不正确' }];
  if (db.users.some((u) => u.username === username)) return [409, { error: '账号已存在' }];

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
  const token = issueToken(db, user.id);
  return [201, { token, user: publicUser(user) }];
}

function handleLogin(db, body) {
  const username = String(body.username || '').trim().toLowerCase();
  if (isLocked(username)) return [429, { error: '失败次数过多，请 10 分钟后再试' }];

  const user = db.users.find((u) => u.username === username);
  if (!user || !verifyPassword(String(body.password || ''), user)) {
    noteFail(username);
    return [401, { error: '账号或密码不正确' }];
  }
  loginFails.delete(username);
  touchDevice(user, body.device);
  return [200, { token: issueToken(db, user.id), user: publicUser(user) }];
}

/* ---------- 记录写入（sync 与 report 共用） ---------- */

function upsertInto(list, item, owner) {
  if (!item || !item.id) return null;
  const incoming = {
    ...item,
    id: String(item.id),
    user_id: owner.id,
    user_name: owner.name,
    updated_at: Number(item.updated_at) || Date.now(),
    server_at: Date.now(),
    deleted: item.deleted ? 1 : 0,
    // 录入参数（质量、滴定体积等），只留前 12 组，各自截断，避免被塞大字段
    params: Array.isArray(item.params)
      ? item.params.slice(0, 12).map((p) => [String((p && p[0]) || '').slice(0, 24), String((p && p[1]) ?? '').slice(0, 24)])
      : [],
    // 免注册上报一律团队可见，只有管理员能看到
    visibility: owner.guest ? 'team' : (item.visibility === 'private' ? 'private' : 'team'),
  };
  const idx = list.findIndex((x) => x.id === incoming.id);
  if (idx < 0) { list.push(incoming); return incoming; }
  // 只能覆盖自己的记录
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

  const visible = (x) => x.user_id === user.id || x.visibility === 'team';
  const records = db.records.filter((r) => visible(r) && Number(r.server_at || r.updated_at) > since);
  const formulas = db.formulas.filter((f) => visible(f) && Number(f.server_at || f.updated_at) > since);

  return [200, {
    now: Date.now(),
    serverTime: new Date().toISOString(),
    records,
    formulas,
    stats: { users: db.users.length, records: db.records.length },
  }, touched];
}


/** 免注册上报：只有名字 + 团队口令，返回自己那份记录 */
function handleReport(db, body) {
  if (!TEAM_CODE) return [403, { error: '服务器没开上报模式' }];
  if (String(body.code || '') !== TEAM_CODE) return [403, { error: '团队口令不正确' }];

  const name = String(body.name || '').trim().slice(0, 24);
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
    .filter((r) => r.user_id === owner.id && Number(r.server_at || r.updated_at) > since)
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 500);

  return [200, { now: Date.now(), serverTime: new Date().toISOString(), records: mine, who: name }, touched];
}

/* ---------------- 团队共享公式库 ---------------- */

function pickFormula(f) {
  const vars = Array.isArray(f && f.vars)
    ? f.vars.slice(0, 20).map((v) => [String((v && v[0]) || '').slice(0, 16), String((v && v[1]) || '').slice(0, 24), String((v && v[2]) ?? '').slice(0, 24)])
    : [];
  return {
    id: String((f && f.id) || '').slice(0, 64),
    name: String((f && f.name) || '').slice(0, 40),
    expr: String((f && f.expr) || '').slice(0, 200),
    unit: String((f && f.unit) || '').slice(0, 16),
    cat: String((f && f.cat) || '通用').slice(0, 20),
    vars,
    dp: f && f.dp !== null && f.dp !== undefined && f.dp !== '' ? Math.max(0, Math.min(6, Number(f.dp) || 0)) : null,
    updater: String((f && f.updater) || '').slice(0, 24),
    updated_at: Number((f && f.updated_at) || Date.now()),
  };
}

function handleLibrary(db, body, user) {
  if (!Array.isArray(db.library)) db.library = [];
  const list = db.library.filter((f) => f && f.name && f.expr);
  return [200, { formulas: list, count: list.length }];
}

function handleLibraryPush(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能维护团队公式库' }];
  if (!Array.isArray(db.library)) db.library = [];
  const incoming = Array.isArray(body && body.formulas) ? body.formulas.slice(0, 300) : [];
  const now = Date.now();
  incoming.forEach((f) => {
    const next = { ...pickFormula({ ...f, updater: user.name }), updated_at: now };
    const idx = db.library.findIndex((x) => (next.id && x.id === next.id) || x.name === next.name);
    if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
    else db.library.push(next);
  });
  return [200, { ok: true, count: db.library.length }, true];
}

// 管理员在团队库里直接改一条（或新增一条）
function handleLibraryUpdate(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能修改团队公式库' }];
  if (!Array.isArray(db.library)) db.library = [];
  const f = (body && body.formula) || {};
  const next = { ...pickFormula({ ...f, updater: user.name }), updated_at: Date.now() };
  if (!next.name || !next.expr) return [400, { error: '公式名称和表达式不能为空' }];
  if (!next.id) next.id = 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const idx = db.library.findIndex((x) => x.id === next.id);
  if (idx >= 0) db.library[idx] = { ...db.library[idx], ...next };
  else db.library.push(next);
  return [200, { ok: true, formula: next }, true];
}

function handleLibraryDelete(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能修改团队公式库' }];
  if (!Array.isArray(db.library)) db.library = [];
  const id = String((body && body.id) || '');
  const before = db.library.length;
  db.library = db.library.filter((x) => x.id !== id);
  return [200, { ok: true, removed: before - db.library.length }, before !== db.library.length];
}

/* ---------- 公共大厅 ---------- */

const CHAT_KEEP = 300;
const CHAT_RETURN = 200;

function chatVisible(db) {
  return (db.messages || []).filter((m) => !m.deleted).slice(-CHAT_RETURN);
}

// 同一个人 5 秒内重复提交同样的内容，当作误触，不再入库
function handleChatSend(db, body, user) {
  const text = String(body.text || '').replace(/\s+$/g, '').slice(0, 500);
  if (!text.trim()) return [400, { error: '内容不能为空' }];
  if (!Array.isArray(db.messages)) db.messages = [];
  const now = Date.now();
  for (let i = db.messages.length - 1; i >= 0 && i > db.messages.length - 20; i--) {
    const m = db.messages[i];
    if (m.user_id === user.id && m.text === text && now - Number(m.at || 0) < 5000) {
      return [200, { ok: true, dup: true, messages: chatVisible(db), now }];
    }
  }
  db.messages.push({
    id: 'm_' + now.toString(36) + crypto.randomBytes(3).toString('hex'),
    user_id: user.id,
    name: user.name,
    role: user.role || 'member',
    text,
    at: now,
  });
  if (db.messages.length > CHAT_KEEP) db.messages = db.messages.slice(-CHAT_KEEP);
  return [200, { ok: true, messages: chatVisible(db), now }];
}

function handleChatGet(db) {
  return [200, { messages: chatVisible(db), now: Date.now() }];
}

function handleChatDelete(db, body, user) {
  if (user.role !== 'admin') return [403, { error: '只有管理员能删除消息' }];
  const id = String(body.id || '');
  const m = (db.messages || []).find((x) => x.id === id);
  if (!m) return [404, { error: '消息不存在' }];
  m.deleted = 1;
  m.text = '';
  return [200, { ok: true, messages: chatVisible(db) }];
}

function handleTeam(db, query, user) {
  const limit = Math.min(Number(query.limit || query['limit'] || 500) || 500, 2000);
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
      id: u.id,
      name: u.name || u.username,
      role: u.role || 'member',
      device: u.device || '',
      device_at: u.device_at || 0,
      last_seen: u.last_seen || 0,
      records: count[u.id] || 0,
    })).sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0));
  }
  return [200, { records: rows, members }];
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
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  body: JSON.stringify(body),
  isBase64Encoded: false,
});

exports.main_handler = async (event, context) => {
  const method = (event.httpMethod || 'GET').toUpperCase();
  const path = event.path || '/';
  const query = event.queryString || {};
  const headers = event.headers || {};

  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  let body = {};
  if (event.body) {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    if (raw && raw.length > 8 * 1024 * 1024) return reply(413, { error: '请求体过大' });
    try { body = raw ? JSON.parse(raw) : {}; } catch { return reply(400, { error: 'JSON 格式错误' }); }
  }

  const cos = cosClient(context);

  // 健康检查不读数据，冷启动探测更快
  // 版本检查：给 App 内更新用，返回最新版本号、说明和安装包地址
  if (path === '/api/version' && method === 'GET') {
    try {
      const raw = await cosGet(cos, process.env.APK_VERSION_KEY || 'labcore/version.json');
      const v = JSON.parse(raw.toString('utf8'));
      return reply(200, v);
    } catch (e) {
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
          'Access-Control-Allow-Origin': '*',
        },
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    } catch (e) {
      return reply(404, { error: '安装包还没上传' });
    }
  }

  if (path === '/api/health' && method === 'GET') {
    try {
      const { db } = await loadDb(cos);
      return reply(200, { ok: true, users: db.users.length, records: db.records.length, runtime: 'scf' });
    } catch (e) {
      return reply(200, { ok: true, users: -1, records: -1, runtime: 'scf', note: e.message });
    }
  }

  try {
    const { db, etag } = await loadDb(cos);

    if (method === 'POST' && path === '/api/register') {
      const [code, payload] = handleRegister(db, body);
      if (code < 300) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/login') {
      const [code, payload] = handleLogin(db, body);
      if (code < 300) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/report') {
      const [code, payload, touched] = handleReport(db, body);
      if (touched) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    const user = userFromToken(db, headers);
    if (!user) return reply(401, { error: '未登录或登录已过期' });

    if (method === 'POST' && path === '/api/sync') {
      const [code, payload, touched] = handleSync(db, body, user);
      if (touched) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/team') {
      const [code, payload] = handleTeam(db, query, user);
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/library') {
      const [code, payload] = handleLibrary(db, body, user);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library') {
      const [code, payload, touched] = handleLibraryPush(db, body, user);
      if (touched) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library/update') {
      const [code, payload, touched] = handleLibraryUpdate(db, body, user);
      if (touched) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/library/delete') {
      const [code, payload, touched] = handleLibraryDelete(db, body, user);
      if (touched) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/chat') {
      const [code, payload] = handleChatGet(db);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/chat') {
      const [code, payload] = handleChatSend(db, body, user);
      if (code < 300 && !payload.dup) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'POST' && path === '/api/chat/delete') {
      const [code, payload] = handleChatDelete(db, body, user);
      if (code < 300) await saveDb(cos, db, etag);
      return reply(code, payload);
    }

    if (method === 'GET' && path === '/api/me') return reply(200, { user: publicUser(user) });

    return reply(404, { error: '接口不存在' });
  } catch (e) {
    return reply(400, { error: e.message || '请求处理失败' });
  }
};