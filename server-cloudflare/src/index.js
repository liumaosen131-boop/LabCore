/**
 * LabCore 团队同步服务 · Cloudflare Workers 版
 *
 * 和 server/server.js 是同一套接口，换成 D1（SQLite）存数据、Workers 跑代码，
 * 这样不用买服务器：免费计划每天 10 万次请求、D1 5GB 存储，20 人低频用不到零头。
 *
 * 与 Node 版的差异：
 * 1. 没有常驻内存，登录失败计数也落到 D1 表里；
 * 2. 口令用 PBKDF2-SHA256（WebCrypto），迭代 2 万次——Workers 免费计划每次请求
 *    只有 10ms CPU，迭代次数太高会在登录时触发 1102 错误；
 * 3. 记录只能改自己的：D1 的 upsert 加了 user_id 校验，知道别人的 id 也改不动。
 *
 * 环境变量（wrangler secret put 或 wrangler.toml 的 [vars]）：
 *   INVITE_CODE    注册邀请码，留空不校验
 *   TOKEN_TTL_DAYS 登录有效期，默认 30
 */

const ITER = 20000;
const DEFAULT_TTL_DAYS = 30;

/* ---------------- 小工具 ---------------- */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array((s.match(/.{2}/g) || []).map((b) => parseInt(b, 16)));
const now = () => Date.now();

async function pbkdf2(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: unhex(saltHex), iterations: ITER, hash: 'SHA-256' },
    key,
    256
  );
  return hex(bits);
}

// 逐字节比较，避免按前缀猜口令
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });

// 免注册上报：同一个名字固定映射成一个内部 id，换手机也能认回自己那份
async function guestId(name) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return 'guest:' + hex(buf).slice(0, 16);
}

async function readBody(req, limit = 8 * 1024 * 1024) {
  const text = await req.text();
  if (text.length > limit) throw new Error('请求体过大');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON 格式错误');
  }
}

/* ---------------- 认证 ---------------- */

async function currentUser(req, env) {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const row = await env.DB.prepare(
    'SELECT u.id, u.username, u.name, u.role FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ? AND t.expires_at > ?'
  )
    .bind(token, now())
    .first();
  return row || null;
}

async function issueToken(env, userId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const days = Number(env.TOKEN_TTL_DAYS || DEFAULT_TTL_DAYS);
  const exp = now() + days * 864e5;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tokens WHERE expires_at < ?').bind(now()),
    env.DB.prepare('INSERT INTO tokens (token, user_id, expires_at) VALUES (?, ?, ?)').bind(token, userId, exp),
  ]);
  return token;
}

async function isLocked(env, username) {
  const row = await env.DB.prepare('SELECT count, until FROM login_fails WHERE username = ?').bind(username).first();
  if (!row) return false;
  if (row.until && row.until > now()) return true;
  if (row.until && row.until <= now()) {
    await env.DB.prepare('DELETE FROM login_fails WHERE username = ?').bind(username).run();
  }
  return false;
}

async function noteFail(env, username) {
  const row = await env.DB.prepare('SELECT count FROM login_fails WHERE username = ?').bind(username).first();
  const count = (row ? row.count : 0) + 1;
  if (count >= 5) {
    await env.DB.prepare(
      'INSERT INTO login_fails (username, count, until) VALUES (?, 0, ?) ON CONFLICT(username) DO UPDATE SET count = 0, until = excluded.until'
    )
      .bind(username, now() + 600e3)
      .run();
  } else {
    await env.DB.prepare(
      'INSERT INTO login_fails (username, count, until) VALUES (?, ?, 0) ON CONFLICT(username) DO UPDATE SET count = excluded.count'
    )
      .bind(username, count)
      .run();
  }
}

/* ---------------- 业务 ---------------- */

async function handleRegister(req, env) {
  const body = await readBody(req);
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const name = String(body.name || body.username || '').trim().slice(0, 24);

  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) return json({ error: '账号需 3-32 位小写字母、数字、下划线' }, 400);
  if (password.length < 6) return json({ error: '密码至少 6 位' }, 400);
  const invite = String(env.INVITE_CODE || '');
  if (invite && String(body.invite || '') !== invite) return json({ error: '邀请码不正确' }, 403);

  const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
  if (exists) return json({ error: '账号已存在' }, 409);

  const total = await env.DB.prepare('SELECT COUNT(*) AS c FROM users').first();
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2(password, salt);
  const user = {
    id: crypto.randomUUID(),
    username,
    name,
    role: total && total.c > 0 ? 'member' : 'admin',
    created_at: new Date().toISOString(),
  };
  await env.DB.prepare(
    'INSERT INTO users (id, username, name, salt, hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(user.id, username, name, salt, hash, user.role, user.created_at)
    .run();

  const token = await issueToken(env, user.id);
  return json({ token, user: publicUser(user) }, 201);
}

async function handleLogin(req, env) {
  const body = await readBody(req);
  const username = String(body.username || '').trim().toLowerCase();
  if (await isLocked(env, username)) return json({ error: '失败次数过多，请 10 分钟后再试' }, 429);

  const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
  const ok = user && same(await pbkdf2(String(body.password || ''), user.salt), user.hash);
  if (!ok) {
    await noteFail(env, username);
    return json({ error: '账号或密码不正确' }, 401);
  }
  await env.DB.prepare('DELETE FROM login_fails WHERE username = ?').bind(username).run();
  const token = await issueToken(env, user.id);
  return json({ token, user: publicUser(user) });
}

/**
 * 一次同步：客户端推本地改动，服务端回增量。
 * 冲突规则：同 id 取 updated_at 大的一方；只能覆盖自己的记录（user_id 相同）。
 * server_at 是服务端接收时间，用来做增量游标，不受手机时钟影响。
 */
async function handleSync(req, env, user) {
  const body = await readBody(req);
  const since = Number(body.since || 0);
  const pushRecords = Array.isArray(body.records) ? body.records.slice(0, 2000) : [];
  const pushFormulas = Array.isArray(body.formulas) ? body.formulas.slice(0, 500) : [];

  const stmts = [];
  for (const r of pushRecords) {
    if (!r || !r.id) continue;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO records (id, user_id, user_name, name, result, unit, time, expr, visibility, updated_at, server_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           user_name = excluded.user_name, name = excluded.name, result = excluded.result,
           unit = excluded.unit, time = excluded.time, expr = excluded.expr,
           visibility = excluded.visibility, updated_at = excluded.updated_at,
           server_at = excluded.server_at, deleted = excluded.deleted
         WHERE excluded.updated_at > records.updated_at AND records.user_id = excluded.user_id`
      ).bind(
        String(r.id),
        user.id,
        user.name,
        String(r.name || ''),
        String(r.result ?? ''),
        String(r.unit || ''),
        String(r.time || ''),
        String(r.expr || ''),
        r.visibility === 'private' ? 'private' : 'team',
        Number(r.updated_at) || now(),
        now(),
        r.deleted ? 1 : 0
      )
    );
  }
  for (const f of pushFormulas) {
    if (!f || !f.id) continue;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO formulas (id, user_id, name, expr, unit, cat, vars, updated_at, server_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, expr = excluded.expr, unit = excluded.unit, cat = excluded.cat,
           vars = excluded.vars, updated_at = excluded.updated_at, server_at = excluded.server_at,
           deleted = excluded.deleted
         WHERE excluded.updated_at > formulas.updated_at AND formulas.user_id = excluded.user_id`
      ).bind(
        String(f.id),
        user.id,
        String(f.name || ''),
        String(f.expr || ''),
        String(f.unit || ''),
        String(f.cat || ''),
        JSON.stringify(f.vars || []),
        Number(f.updated_at) || now(),
        now(),
        f.deleted ? 1 : 0
      )
    );
  }

  // D1 单次 batch 太多语句会变慢，分批提交
  for (let i = 0; i < stmts.length; i += 50) {
    await env.DB.batch(stmts.slice(i, i + 50));
  }

  const changed = await env.DB.prepare(
    `SELECT * FROM records
     WHERE server_at > ? AND (user_id = ? OR visibility = 'team')
     ORDER BY server_at LIMIT 2000`
  )
    .bind(since, user.id)
    .all();

  const formulas = await env.DB.prepare(
    `SELECT * FROM formulas WHERE server_at > ? AND user_id = ? ORDER BY server_at LIMIT 500`
  )
    .bind(since, user.id)
    .all();

  const stats = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM records) AS records').first();

  return json({
    now: now(),
    serverTime: new Date().toISOString(),
    records: changed.results || [],
    formulas: formulas.results || [],
    stats: { users: stats.users, records: stats.records },
  });
}


/**
 * 免注册上报：同事只填「名字 + 团队口令」，算完把记录推上来。
 * 只能读回自己那份；管理员用账号登录后能看全部。
 */
async function handleReport(req, env) {
  const body = await readBody(req);
  const code = String(env.TEAM_CODE || '');
  if (!code) return json({ error: '服务器没开上报模式' }, 403);
  if (String(body.code || '') !== code) return json({ error: '团队口令不正确' }, 403);

  const name = String(body.name || '').trim().slice(0, 24);
  if (!name) return json({ error: '请先填名字' }, 400);

  const ownerId = await guestId(name);
  const since = Number(body.since || 0);
  const pushRecords = Array.isArray(body.records) ? body.records.slice(0, 2000) : [];

  const stmts = [];
  for (const r of pushRecords) {
    if (!r || !r.id) continue;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO records (id, user_id, user_name, name, result, unit, time, expr, visibility, updated_at, server_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'team', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           user_name = excluded.user_name, name = excluded.name, result = excluded.result,
           unit = excluded.unit, time = excluded.time, expr = excluded.expr,
           updated_at = excluded.updated_at, server_at = excluded.server_at, deleted = excluded.deleted
         WHERE excluded.updated_at > records.updated_at AND records.user_id = excluded.user_id`
      ).bind(
        String(r.id), ownerId, name,
        String(r.name || ''), String(r.result ?? ''), String(r.unit || ''),
        String(r.time || ''), String(r.expr || ''),
        Number(r.updated_at) || now(), now(), r.deleted ? 1 : 0
      )
    );
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));

  const mine = await env.DB.prepare(
    'SELECT * FROM records WHERE user_id = ? AND server_at > ? ORDER BY updated_at DESC LIMIT 500'
  )
    .bind(ownerId, since)
    .all();

  return json({ now: now(), serverTime: new Date().toISOString(), records: mine.results || [], who: name });
}

async function handleTeam(url, env, user) {
  const limit = Math.min(Number(url.searchParams.get('limit') || 200) || 200, 1000);
  const rows = await env.DB.prepare(
    `SELECT id, user_id, user_name, name, result, unit, time, expr, visibility, updated_at
     FROM records
     WHERE deleted = 0 AND (user_id = ? OR visibility = 'team')
     ORDER BY updated_at DESC LIMIT ?`
  )
    .bind(user.id, limit)
    .all();
  return json({ records: rows.results || [] });
}

/* ---------------- 路由 ---------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    try {
      if (p === '/api/health') {
        const s = await env.DB.prepare(
          'SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM records) AS records'
        ).first();
        return json({ ok: true, users: s.users, records: s.records, runtime: 'workers' });
      }
      if (request.method === 'POST' && p === '/api/register') return await handleRegister(request, env);
      if (request.method === 'POST' && p === '/api/login') return await handleLogin(request, env);
      if (request.method === 'POST' && p === '/api/report') return await handleReport(request, env);

      const user = await currentUser(request, env);
      if (!user) return json({ error: '未登录或登录已过期' }, 401);

      if (request.method === 'POST' && p === '/api/sync') return await handleSync(request, env, user);
      if (request.method === 'GET' && p === '/api/team') return await handleTeam(url, env, user);
      if (request.method === 'GET' && p === '/api/me') return json({ user: publicUser(user) });

      return json({ error: '接口不存在' }, 404);
    } catch (e) {
      return json({ error: e.message || '请求处理失败' }, 400);
    }
  },
};