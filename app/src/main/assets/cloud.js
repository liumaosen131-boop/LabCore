/**
 * LabCore 云端同步（可选模块）
 *
 * 设计原则：
 * 1. apiBase 为空时整个模块不启动，App 行为与纯离线版完全一致；
 * 2. 本地优先：计算从不等待网络，同步只在用户点「同步」或登录后自动跑一次；
 * 3. 合并后刷新页面，让主程序的数组重新从本地存储加载，避免两套内存状态打架。
 */
(function () {
  'use strict';
  // 安全本地存储：iOS 无痕/空间满时不能抛错打断同步
  function lcLsGet(k){try{return localStorage.getItem(k);}catch(e){return null;}}
  function lcLsSet(k,v){try{localStorage.setItem(k,v);return true;}catch(e){return false;}}
  function lcLsRemove(k){try{localStorage.removeItem(k);}catch(e){}}

  var CFG = window.LC_CONFIG || {};
  var AK = 'lc_api';

  // 服务器地址优先取本机设置，其次取打包时写在 config.js 里的默认值
  function apiBase() {
    return String(lcLsGet(AK) || CFG.apiBase || '').replace(/\/+$/, '');
  }

  var TK = 'lc_token', UK = 'lc_user', SK = 'lc_since', BK = 'lc_tombstones', VK = 'lc_default_vis';
  var NK = 'lc_guest_name', CK = 'lc_team_code';
  var LS_HISTORY = 'lc_history', LS_FORMULAS = 'lc_formulas';

  var state = {
    guest: { name: lcLsGet(NK) || '', code: lcLsGet(CK) || '' },
    token: lcLsGet(TK) || '',
    user: safeParse(lcLsGet(UK)),
    since: Number(lcLsGet(SK) || 0),
    busy: false
  };
  var netOk = null, netChecking = false;
  function updateNetUI() { try { if (typeof window.refreshNetStatus === 'function') window.refreshNetStatus(); } catch (e) { /* 忽略 */ } }
  function setNet(v) { if (netOk !== v) { netOk = v; updateNetUI(); } }
  function getStatus() {
    return {
      configured: !!apiBase(),
      loggedIn: !!state.token,
      online: (typeof navigator === 'undefined') || navigator.onLine !== false,
      connected: netOk
    };
  }
  function checkConn() {
    if (!apiBase()) { setNet(false); updateNetUI(); return; }
    if (netChecking) return;
    netChecking = true;
    var done = function (v) { netChecking = false; setNet(v); updateNetUI(); };
    try {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 8000) : null;
      fetch(apiBase() + '/api/health?t=' + Date.now(), { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { if (timer) clearTimeout(timer); done(!!r && r.ok); })
        .catch(function () { if (timer) clearTimeout(timer); done(false); });
    } catch (e) { done(false); }
  }

  // 机型串，管理员后台可见；拿不到就给空
  function deviceTag() {
    try { return window.deviceLabel ? String(window.deviceLabel()) : ''; } catch (e) { return ''; }
  }

  function safeParse(s) { try { return JSON.parse(s || 'null'); } catch (e) { return null; } }
  function clearAuth() {
    state.token = ''; state.user = null; state.since = 0;
    lcLsRemove(TK); lcLsRemove(UK); lcLsRemove(SK);
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function readList(key) { var v = safeParse(lcLsGet(key)); return Array.isArray(v) ? v : []; }

  // 主程序的 history / formulas 是全局 let，同一页面里能直接拿到真身；
  // 拿不到时退回读 localStorage（只读副本，写完要 refresh）。
  var memory = { ok: false };
  function localHistory() {
    try {
      if (Array.isArray(history)) { memory.ok = true; return history; }
    } catch (e) { /* 忽略，退回本地存储 */ }
    return readList(LS_HISTORY);
  }
  function commit() {
    try { if (typeof saveHistory === 'function') { saveHistory(); return; } } catch (e) { /* 忽略 */ }
    try { if (typeof save === 'function') { save(); return; } } catch (e) { /* 忽略 */ }
    writeList(LS_HISTORY, localHistory());
  }
  function repaint(force) {
    // 后台同步/合并完历史时，用户可能正在计算、多组录入、规程、查摩尔质量或聊天：
    // 只在非输入页面或强制刷新时才整页重绘，避免同步回来把正在输入的界面冲掉造成卡顿和失焦
    try {
      var cur = '';
      try { cur = page; } catch (e) { cur = ''; }
      var busy = cur === 'calc' || cur === 'multi' || cur === 'molar' || cur === 'procs' || cur === 'chat' || cur === 'feedback';
      if (force || !busy) { if (typeof render === 'function') render(); }
    } catch (e) { /* 忽略 */ }
    // 主程序重绘会把注入的云卡片冲掉，设置页、公式库页要补回来
    try {
      var stamp = document.querySelector('[data-page="settings"].active');
      if (stamp) injectSettings(true);
      injectLibrary(false);
      ensureGate();
    } catch (e) { /* 忽略 */ }
  }
  function writeList(key, arr) { lcLsSet(key, JSON.stringify(arr)); }
  function defaultVis() { return lcLsGet(VK) === 'private' ? 'private' : 'team'; }
  function tombstones() { return readList(BK); }
  function saveTombstones(arr) { lcLsSet(BK, JSON.stringify(arr.slice(-800))); }

  function toast(msg) {
    var el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;left:50%;bottom:calc(88px + var(--sab, env(safe-area-inset-bottom)));transform:translateX(-50%);background:#10243a;color:#fff;' +
      'padding:10px 16px;border-radius:10px;font-size:13px;z-index:99;max-width:82vw;text-align:center;opacity:0;transition:opacity .2s';
    document.body.appendChild(el);
    requestAnimationFrame(function () { el.style.opacity = '1'; });
    setTimeout(function () { el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 220); }, 2200);
  }

  function api(path, opts) {
    opts = opts || {};
    if (!apiBase()) return Promise.reject(new Error('未配置团队服务器地址'));
    // 上报模式不带 token，靠团队口令
    var headers = { 'Content-Type': 'application/json' };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    return fetch(apiBase() + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      setNet(true);
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401) {
          var wasLogged = !!state.token;
          clearAuth();
          // 之前是登录态：给一条常驻提示，别让用户以为还在同步，其实一条都没上传。
          // 不做全屏拦截——人可能正在算，先把提示摆在页面上，算完再登录。
          if (wasLogged) authLostNotice();
          throw new Error('登录已过期，请重新登录');
        }
        if (!r.ok) throw new Error(data.error || ('服务器返回 ' + r.status));
        return data;
      });
    }, function () {
      // fetch 本身失败：多数是断网、地址写错、没开 HTTPS 或被系统拦了明文
      setNet(false);
      throw new Error('连不上服务器，请确认手机有网络且地址是 https://');
    });
  }

  function authLostNotice() {
    try {
      if (document.getElementById('lcAuthLost')) return;
      var d = document.createElement('div');
      d.id = 'lcAuthLost';
      d.style.cssText = 'position:fixed;left:10px;right:10px;top:8px;z-index:9998;background:#fee2e2;color:#991b1b;' +
        'border:1px solid #fca5a5;border-radius:10px;padding:10px 12px;font-size:13px;line-height:1.5;' +
        'box-shadow:0 4px 14px rgba(0,0,0,.12)';
      d.innerHTML = '登录已过期，新的计算结果暂时只能存在这台手机上。' +
        '<a href="javascript:;" style="color:#991b1b;font-weight:700;text-decoration:underline" ' +
        'onclick="LC.cloud.relogin()">点此重新登录</a>';
      document.body.appendChild(d);
    } catch (e) { /* 忽略 */ }
  }

  function clearAuthLost() {
    var d = document.getElementById('lcAuthLost');
    if (d) d.remove();
  }

  // 网络抖动、写冲突这类失败自动重来；账号密码错这种重试没意义
  function apiRetry(path, opts, times) {
    if (times === undefined) times = 2;
    return api(path, opts).catch(function (e) {
      if (times <= 0 || /登录已过期|密码|账号|不存在|已存在|未配置/.test(e.message)) throw e;
      return new Promise(function (r) { setTimeout(r, 700); }).then(function () {
        return apiRetry(path, opts, times - 1);
      });
    });
  }

  /* ---------------- 同步引擎 ---------------- */

  // 给老记录补 id / updated_at，只补一次；补完写回本地并标记需要刷新
  function normalizeLocal(records) {
    var changed = false;
    records.forEach(function (r) {
      if (!r.id) { r.id = uuid(); changed = true; }
      if (!r.updated_at) { r.updated_at = Date.now(); changed = true; }
      if (!r.visibility) { r.visibility = defaultVis(); changed = true; }
    });
    return changed;
  }

  function pushPayload() {
    var mine = localHistory();
    if (normalizeLocal(mine)) commit();

    // 只发没同步过的：新算的记录、别处改过但还没上云的记录
    // 每次最多 1200 条（服务端单次上限 2000，给最多 800 条删除标记留位置），剩下的下次再传，避免被截断后误标已同步
    var pending = mine.filter(function (r) { return r.id && !r.synced_at; }).slice(0, 1200);

    var records = pending.map(function (r) {
      return {
        id: r.id, name: r.name, result: r.result, unit: r.unit, time: r.time,
        expr: r.expr || '', fid: r.fid || '', params: r.params || [],
        visibility: r.visibility || 'team',
        updated_at: r.updated_at, deleted: 0
      };
    }).concat(tombstones().slice(-800));

    var localFs = null;
    try { if (Array.isArray(formulas)) localFs = formulas; } catch (e) { /* 忽略 */ }
    if (!localFs) localFs = readList(LS_FORMULAS);
    var formulas = localFs.filter(function (f) { return f && f.custom; }).map(function (f) {
      return {
        id: f.id, name: f.name, expr: f.expr, unit: f.unit, cat: f.cat, vars: f.vars,
        custom: 1, updated_at: f.updated_at || Date.now(), deleted: 0
      };
    });

    return { pending: pending, body: { since: state.since, records: records, formulas: formulas } };
  }

  function markSynced(list) {
    var stamp = Date.now();
    list.forEach(function (r) { r.synced_at = stamp; });
    commit();
  }

  function mergeMine(serverRecords) {
    if (!state.user) return false;
    var mine = localHistory();
    var byId = {};
    mine.forEach(function (r) { if (r.id) byId[r.id] = r; });

    var dirty = false;
    serverRecords.forEach(function (s) {
      if (s.user_id !== state.user.id) return; // 别人的记录不进「我的记录」
      var cur = byId[s.id];
      if (s.deleted) {
        if (cur) {
          mine.splice(mine.indexOf(cur), 1);
          delete byId[s.id];
          dirty = true;
        }
        return;
      }
      var incoming = {
        id: s.id, name: s.name, result: s.result, unit: s.unit, time: s.time,
        expr: s.expr, fid: s.fid || '', params: s.params || [],
        visibility: s.visibility, updated_at: s.updated_at,
        synced_at: Date.now()
      };
      if (!cur) {
        mine.push(incoming);
        byId[s.id] = incoming;
        dirty = true;
      } else if ((Number(s.updated_at) || 0) > (Number(cur.updated_at) || 0)) {
        Object.assign(cur, incoming);
        dirty = true;
      }
    });

    if (dirty) {
      mine.sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
      if (mine.length > (typeof HISTORY_CAP !== 'undefined' ? HISTORY_CAP : 2000)) mine.length = (typeof HISTORY_CAP !== 'undefined' ? HISTORY_CAP : 2000);
      commit();
      repaint();
    }
    return dirty;
  }

  // 上报模式：只合并自己的记录（服务端按名字归档）
  function mergeGuest(serverRecords) {
    var mine = localHistory();
    var byId = {};
    mine.forEach(function (r) { if (r.id) byId[r.id] = r; });
    var dirty = false;
    serverRecords.forEach(function (s) {
      var cur = byId[s.id];
      if (s.deleted) {
        if (cur) { mine.splice(mine.indexOf(cur), 1); delete byId[s.id]; dirty = true; }
        return;
      }
      var incoming = {
        id: s.id, name: s.name, result: s.result, unit: s.unit, time: s.time,
        expr: s.expr, fid: s.fid, params: s.params, visibility: 'team',
        updated_at: s.updated_at, synced_at: Date.now()
      };
      if (!cur) { mine.push(incoming); byId[s.id] = incoming; dirty = true; }
      else if ((Number(s.updated_at) || 0) > (Number(cur.updated_at) || 0)) { Object.assign(cur, incoming); dirty = true; }
    });
    if (dirty) {
      mine.sort(function (a, b) { return (b.updated_at || 0) - (a.updated_at || 0); });
      var cap = (typeof HISTORY_CAP !== 'undefined' ? HISTORY_CAP : 2000);
      if (mine.length > cap) mine.length = cap;
      commit(); repaint();
    }
  }

  function syncNow(opts) {
    opts = opts || {};
    if (state.busy) return Promise.resolve(false);
    if (!state.token && !(state.guest.name && state.guest.code)) { toast('请先填名字或登录账号'); return Promise.resolve(false); }
    state.busy = true;
    updateStatus('同步中…');

    var payload = pushPayload();
    payload.body.device = deviceTag();
    var asGuest = !state.token && state.guest.name && state.guest.code;
    var req = asGuest
      ? apiRetry('/api/report', { method: 'POST', body: { code: state.guest.code, name: state.guest.name, since: state.since, records: payload.body.records, device: deviceTag() } })
      : apiRetry('/api/sync', { method: 'POST', body: payload.body });
    return req
      .then(function (res) {
        // 回退两分钟做游标：手机时钟比服务器慢时也不会漏记录，重复的会被幂等跳过
        state.since = (Number(res.now) || Date.now()) - 120000;
        lcLsSet(SK, String(state.since));
        if (asGuest) {
          mergeGuest(res.records || []);
          markSynced(payload.pending);
          if (!opts.quiet) updateStatus('已记录 ' + new Date().toLocaleTimeString());
          if (!opts.silent && !opts.quiet) toast('已记录 ' + payload.pending.length + ' 条');
          return true;
        }
        var pulled = mergeMine(res.records || []);
        markSynced(payload.pending);
        updateStatus('已同步 ' + new Date().toLocaleTimeString());
        if (!opts.silent) {
          var bits = ['已上传 ' + payload.pending.length + ' 条'];
          if (res.records && res.records.length) bits.push('拉回 ' + res.records.length + ' 条');
          toast(bits.join('，'));
        }
        return true;
      })
      .catch(function (e) {
        if (opts.quiet) { updateStatus(''); return false; }
        updateStatus('同步失败：' + e.message);
        toast('同步失败：' + e.message);
        return false;
      })
      .finally(function () { state.busy = false; });
  }

  /* ---------------- 状态显示 ---------------- */

  function fmtTs(ts) {
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '还没同步';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function updateStatus(text) {
    var el = document.getElementById('lcCloudStatus');
    if (el) el.textContent = text;
    var el2 = document.getElementById('lcTeamStatus');
    if (el2) el2.textContent = text;
  }

  /* ---------------- 设置页卡片 ---------------- */

  function serverCard() {
    return '<div class="card" style="margin-bottom:16px" id="lcCloudCard">' +
      '<div class="statlabel">团队服务器（可选）</div>' +
      '<div class="hint" style="margin-top:8px">不填就是纯离线版，所有计算和记录只存在这台手机上。' +
      '填了以后可以登录账号、跨设备同步，并查看同事共享的计算结果。</div>' +
      '<div class="field"><label>服务器地址</label>' +
      '<input id="lcApi" placeholder="https://lab.example.com" autocomplete="off"></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
      '<button class="btn primary" onclick="LC.cloud.setServer()">保存并连接</button>' +
      '<button class="btn" onclick="LC.cloud.setServer(1)">恢复离线模式</button>' +
      '</div></div>';
  }

  function cloudCard() {
    var logged = !!state.token;
    var guest = !logged && !!(state.guest.name && state.guest.code);

    // 已连接：管理员账号 或 名字上报
    var who = logged ? (state.user ? state.user.name : '已登录')
      : guest ? (state.guest.name || '使用人') : '未设置使用人';
    var head = '<div class="card" style="margin-bottom:16px" id="lcCloudCard">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<div style="flex:1 1 150px;min-width:0"><div class="statlabel">云端</div>' +
      '<div style="font-size:17px;font-weight:600;margin-top:4px">' + escapeHtml(who) + '</div>' +
      '<div id="lcCloudStatus" style="font-size:12px;color:#7b8ea3;margin-top:3px;line-height:1.4">' +
      (logged || guest
        ? (logged ? '上次同步 ' + (state.since ? fmtTs(state.since) : '还没同步') : '')
        : '填上姓名就能开始') +
      '</div></div>';

    if (logged) {
      head += '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn primary" onclick="LC.cloud.sync()">立即同步</button>' +
        '<button class="btn" onclick="LC.cloud.logout()">退出登录</button>' +
        '</div></div>' +
        (isAdmin()
          ? '<div class="hint" style="margin-top:10px">你是管理员：能看到全组的记录，自己的记录也能跨设备同步。</div>' +
            '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
            '<button class="btn" onclick="go(\'team\')">查看团队记录</button></div>'
          : '<div class="hint" style="margin-top:10px">你的计算会自动记录到这个账号下，换手机登录同一个账号就能看到。</div>');
    } else if (guest) {
      head += '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn" onclick="LC.cloud.logout()">更换使用人</button>' +
        '</div></div>' +
        '<div class="hint" style="margin-top:10px">本机计算会记在「' + escapeHtml(state.guest.name) +
        '」名下，换人用这台手机就点上面的按钮。</div>';
    } else {
      head += '</div>' +
        '<div class="hint" style="margin-top:12px">填上你自己的姓名，这台手机上算出的结果就会记在这个名字下面，以后方便对账。</div>' +
        '<div class="formrow" style="display:grid;gap:10px">' +
        '<div class="field"><label>使用人姓名</label><input id="lcGuestName" placeholder="例如 刘茂森"></div>' +
        '<div class="field"><label>团队口令</label><input id="lcGuestCode" placeholder="向负责人索取"></div>' +
        '</div>' +
        '<button class="btn primary" style="margin-top:12px" onclick="LC.cloud.startGuest()">开始使用</button>' +
        '<details style="margin-top:16px"><summary style="cursor:pointer;font-size:12px;color:#718096">我是管理员 / 有账号，用账号登录</summary>' +
        '<div class="formrow" style="margin-top:12px;display:grid;gap:10px">' +
        '<div class="field"><label>账号</label><input id="lcUser" autocomplete="username" placeholder="例如 liu"></div>' +
        '<div class="field"><label>密码</label><input id="lcPass" type="password" autocomplete="current-password" placeholder="至少 6 位"></div>' +
        '<div class="field"><label>姓名（注册时填，登录可留空）</label><input id="lcName" placeholder="例如 刘茂森"></div>' +
        '<div class="field"><label>邀请码（管理员给的，登录不用填）</label><input id="lcInvite" placeholder="没有邀请码就留空"></div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
        '<button class="btn primary" onclick="LC.cloud.login()">登录</button>' +
        '<button class="btn" onclick="LC.cloud.register()">注册账号</button></div>' +
        '</details>';
    }
    return head + '</div>';
  }

  // 在设置页内容前面插入云端卡片
  function injectSettings(force) {
    var app = document.getElementById('app');
    if (!app) return;
    var old = document.getElementById('lcCloudCard');
    if (old) {
      if (!force) return;
      old.remove();
    }
    var wrap = document.createElement('div');
    wrap.innerHTML = apiBase() ? cloudCard() : serverCard();
    app.insertBefore(wrap.firstChild, app.firstChild);
  }

  /* ---------------- 团队记录页 ---------------- */

  var teamFilter = { q: '', onlyMine: false };

  function teamPage() {
    return '<div class="pagehead"><div><h1>团队记录</h1>' +
      '<p>同一团队里标记为可见的计算结果，方便复核与对账。</p></div>' +
      '<button class="btn" onclick="LC.cloud.loadTeam()">刷新</button></div>' +
      '<div id="lcMembers"></div>' +
      '<div class="card" style="margin-bottom:16px">' +
      '<div class="formrow" style="display:grid;gap:10px;grid-template-columns:1fr">' +
      '<div class="field"><label>筛选（项目名 / 录入人）</label>' +
      '<input id="lcTeamQ" value="' + escapeHtml(teamFilter.q) + '" placeholder="输入关键字" oninput="LC.cloud.filter(this.value)"></div>' +
      '</div>' +
      '<label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px">' +
      '<input type="checkbox" ' + (teamFilter.onlyMine ? 'checked' : '') + ' onchange="LC.cloud.onlyMine(this.checked)"> 只看我的</label>' +
      '<div class="hint" id="lcTeamStatus" style="margin-top:8px">尚未加载</div>' +
      '</div><div id="lcTeamList"></div>';
  }

  var teamRows = [];

  function renderTeamList() {
    var box = document.getElementById('lcTeamList');
    if (!box) return;
    var q = teamFilter.q.trim().toLowerCase();
    var rows = teamRows.filter(function (r) {
      if (teamFilter.onlyMine && state.user && r.user_id !== state.user.id) return false;
      if (!q) return true;
      var pv = (r.params || []).map(function (x) { return (x[0] || '') + (x[1] || ''); }).join(' ');
      return (r.name || '').toLowerCase().indexOf(q) >= 0 || (r.user_name || '').toLowerCase().indexOf(q) >= 0
        || pv.toLowerCase().indexOf(q) >= 0;
    });
    if (!rows.length) {
      box.innerHTML = '<div class="card"><div class="hint">暂时还没有记录。同事在手机上算过一次之后，这里就会出现。</div></div>';
      return;
    }
    box.innerHTML = '<div class="card tablewrap"><table><thead><tr>' +
      '<th>检测项目</th><th>结果</th><th>单位</th><th>录入参数</th><th>录入人</th><th>时间</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var ps = (r.params || []).map(function (x) {
          return (x[0] || '') + '=' + (x[1] === '' || x[1] == null ? '—' : x[1]);
        }).join('，');
        return '<tr><td>' + escapeHtml(r.name || '') + '</td><td><b>' + escapeHtml(String(r.result || '')) +
          '</b></td><td>' + escapeHtml(r.unit || '') + '</td><td>' + escapeHtml(ps || '—') +
          '</td><td>' + escapeHtml(r.user_name || '') +
          (r.device ? '<div style="font-size:10px;color:#94a3b8;margin-top:2px">' + escapeHtml(r.device) + '</div>' : '') +
          '</td><td>' + escapeHtml(r.time || new Date(r.updated_at || Date.now()).toLocaleString()) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function renderMembers(list) {
    var box = document.getElementById('lcMembers');
    if (!box) return;
    if (!list || !list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card" style="margin-bottom:16px">' +
      '<div class="statlabel">成员（' + list.length + '）</div>' +
      list.map(function (m) {
        var last = m.last_seen ? new Date(m.last_seen).toLocaleString() : '还没用过';
        return '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid #eef2f6">' +
          '<div style="min-width:0;flex:1"><b style="font-size:14px">' + escapeHtml(m.name || '') + '</b>' +
          (m.role === 'admin' ? '<span class="tag" style="margin-left:6px">管理员</span>' : '') +
          '<div style="font-size:11px;color:#94a3b8;margin-top:2px">' +
          escapeHtml(m.device || '机型未上报（让他打开一次软件）') + '</div></div>' +
          '<div style="text-align:right;font-size:11px;color:#64748b;line-height:1.6;white-space:nowrap">' +
          '<b style="font-size:13px;color:#2878c8">' + (m.records || 0) + '</b> 条<br>' + escapeHtml(last) + '</div>' +
          '</div>';
      }).join('') + '</div>';
  }

  function loadTeam() {
    if (!state.token) {
      document.getElementById('lcTeamList').innerHTML =
        '<div class="card"><div class="hint">请先到「数据与设置」登录云端账号。</div></div>';
      return;
    }
    var box = document.getElementById('lcTeamList');
    if (box) box.innerHTML = '<div class="card"><div class="hint">加载中…</div></div>';
    api('/api/team?limit=1000').then(function (res) {
      teamRows = res.records || [];
      renderMembers(res.members || []);
      renderTeamList();
      var st = document.getElementById('lcTeamStatus');
      if (st) st.textContent = '共 ' + teamRows.length + ' 条（含你自己的）';
    }).catch(function (e) {
      var st = document.getElementById('lcTeamStatus');
      if (st) st.textContent = '加载失败：' + e.message;
    });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 路由接管 ---------------- */

  var origGo = window.go;
  window.go = function (p) {
    if (p === 'team') {
      var prevPage = page;
      page = 'team';
      if (prevPage !== 'team' && typeof lcPushPage === 'function') lcPushPage(prevPage, 'team');
      document.querySelectorAll('[data-page]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.page === 'team');
      });
      var crumb = document.getElementById('crumb');
      if (crumb) crumb.textContent = '工作台 / 团队记录';
      var app = document.getElementById('app');
      if (app) app.innerHTML = teamPage();
      loadTeam();
      return;
    }
    origGo(p);
    if (p === 'settings') injectSettings();
    if (p === 'history') addHistoryLink();
    if (p === 'library') injectLibrary(true);
  };

  // 导航里加「团队」入口：桌面放侧栏「管理」组，移动端从记录页进入
  function isAdmin() { return !!(state.user && state.user.role === 'admin'); }

  function addNav() {
    if (!apiBase() || !state.token || !isAdmin()) return;
    var navs = document.querySelectorAll('.nav');
    var admin = navs[navs.length - 1];
    if (admin && !document.querySelector('.nav [data-page="team"]')) {
      var b = document.createElement('button');
      b.dataset.page = 'team';
      b.innerHTML = '<span class="ico">👥</span>团队记录';
      b.addEventListener('click', function () { go('team'); });
      admin.insertBefore(b, admin.firstChild);
    }
  }

  // 记录页右上角给一个「团队记录」按钮，手机上也能一步到
  function addHistoryLink() {
    if (!apiBase() || !state.token) return;
    var bar = document.querySelector('.pagehead .toolbar');
    if (!bar || bar.querySelector('.lc-team-link')) return;
    var b = document.createElement('button');
    b.className = 'btn lc-team-link';
    b.textContent = '团队记录';
    b.addEventListener('click', function () { go('team'); });
    bar.insertBefore(b, bar.firstChild);
  }

  /* ---------------- 与主程序的钩子 ---------------- */

  // 同事端无感自动归档：算完悄悄发一次，1.2 秒内的连续计算合并成一次请求
  var pushTimer = null;
  function autoPush() {
    if (!apiBase()) return;
    if (!state.token && !(state.guest.name && state.guest.code)) return;
    if (state.busy) { setTimeout(autoPush, 1500); return; }
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushTimer = null;
      syncNow({ silent: true, quiet: true });
    }, 1200);
  }

  // 计算完成后立刻给新记录盖上 id / 可见范围，这样同步不必刷新页面
  ['doCalc', 'solveReverse', 'recordCalc'].forEach(function (fn) {
    var orig = window[fn];
    if (typeof orig !== 'function') return;
    window[fn] = function () {
      var out = orig.apply(this, arguments);
      var list = null;
      try { if (typeof history !== 'undefined' && Array.isArray(history)) list = history; } catch (e) { /* 忽略 */ }
      if (!list) list = readList(LS_HISTORY);
      var first = list[0];
      if (first && !first.id) {
        first.id = uuid();
        first.updated_at = Date.now();
        first.visibility = 'team';
        try { if (list === history && typeof saveHistory === 'function') saveHistory(); else writeList(LS_HISTORY, list); } catch (e) { writeList(LS_HISTORY, list); }
        autoPush();
      }
      return out;
    };
  });

  // 主程序的「清空记录」是直接清数组，这里补一步：先把删除标记推上去，别端才能一起删
  var origClearHistory = window.clearHistory;
  if (typeof origClearHistory === 'function') {
    window.clearHistory = function () {
      if (state.token) {
        var list = readList(LS_HISTORY);
        var t = tombstones();
        var now = Date.now();
        list.forEach(function (r) {
          if (!r.id) return;
          t.push({
            id: r.id, name: r.name, result: r.result, unit: r.unit, time: r.time,
            updated_at: now, deleted: 1, visibility: r.visibility || 'team'
          });
        });
        saveTombstones(t);
        syncNow({ silent: true });
      }
      return origClearHistory.apply(this, arguments);
    };
  }

  /* ---------------- 云端配药表 ---------------- */

  function syncReagents(silent) {
    if (!apiBase()) {
      if (!silent) toast('当前是离线模式，没有配置团队服务器');
      return Promise.resolve(false);
    }
    if (!state.token) {
      if (!silent) toast('请先登录账号再更新云端配药表');
      return Promise.resolve(false);
    }
    var changed = false;
    return apiRetry('/api/reagents')
      .then(function (res) {
        var list = Array.isArray(res && res.reagents) ? res.reagents : [];
        if (typeof window.lcApplyCloudReagents === 'function') {
          changed = !!window.lcApplyCloudReagents(list, res && res.updatedAt ? res.updatedAt : 0, Array.isArray(res && res.hidden) ? res.hidden : []);
        }
        // 管理员顺便拉取待审核提交；普通成员拉自己提交的审核进度
        var extra;
        if (isAdmin()) {
          extra = apiRetry('/api/reagents/submissions').then(function (r2) {
            if (typeof window.lcApplyAdminSubmissions === 'function') {
              window.lcApplyAdminSubmissions(Array.isArray(r2 && r2.submissions) ? r2.submissions : []);
            }
          }).catch(function () { /* 忽略 */ });
        } else {
          extra = apiRetry('/api/reagents/my-submissions').then(function (r2) {
            if (typeof window.lcApplyMySubmissions === 'function') {
              window.lcApplyMySubmissions(Array.isArray(r2 && r2.submissions) ? r2.submissions : []);
            }
          }).catch(function () { /* 忽略 */ });
        }
        return extra.then(function () {
          if (!silent) toast(changed ? '配药表已从云端更新' : '云端配药表已是最新');
          return true;
        });
      })
      .catch(function (e) {
        if (!silent) toast('云端更新失败：' + e.message);
        return false;
      });
  }

  function submitReagent(item) {
    if (!apiBase()) return Promise.reject(new Error('当前是离线模式，没有配置团队服务器'));
    if (!state.token) return Promise.reject(new Error('请先登录账号再提交'));
    return apiRetry('/api/reagents/submit', { method: 'POST', body: { reagent: item } }, 1);
  }

  function reviewReagent(id, action, note) {
    if (!apiBase()) return Promise.reject(new Error('当前是离线模式，没有配置团队服务器'));
    if (!state.token) return Promise.reject(new Error('请先登录管理员账号'));
    return apiRetry('/api/reagents/review', { method: 'POST', body: { id: id, action: action, note: note || '' } }, 1);
  }

  function saveCloudReagent(item, baseId) {
    if (!apiBase()) return Promise.reject(new Error('当前是离线模式，没有配置团队服务器'));
    if (!state.token) return Promise.reject(new Error('请先登录管理员账号'));
    return apiRetry('/api/reagents/save', { method: 'POST', body: { reagent: item, baseId: baseId || '' } }, 1);
  }

  function deleteCloudReagent(id, baseId) {
    if (!apiBase()) return Promise.reject(new Error('当前是离线模式，没有配置团队服务器'));
    if (!state.token) return Promise.reject(new Error('请先登录管理员账号'));
    return apiRetry('/api/reagents/delete', { method: 'POST', body: { id: id || '', baseId: baseId || '' } }, 1);
  }

  /* ---------------- 对外接口 ---------------- */

  window.LC = {
    cloud: {
      login: function () { doAuth('/api/login'); },
      register: function () { doAuth('/api/register'); },
      logout: function () {
        clearAuth();
        state.guest = { name: '', code: '' };
        lcLsRemove(NK);
        lcLsRemove(CK);
        try { var fb = document.querySelector('.top-fb'); if (fb) fb.textContent = '✉ 反馈'; } catch (e) { /* 忽略 */ }
        toast('已退出云端');
        renderRefresh();
      },
      sync: function () { syncNow({}); },
      touch: function () {
        var list = null;
        try { if (typeof history !== 'undefined' && Array.isArray(history)) list = history; } catch (e) { /* 忽略 */ }
        if (!list) list = readList(LS_HISTORY);
        var first = list[0];
        if (!first) return;
        if (!first.id) { first.id = uuid(); first.visibility = 'team'; }
        first.updated_at = Date.now();
        commit();
        autoPush();
      },
      relogin: function () { renderGate(); },
      gateSubmit: function () { gateSubmit(); },
      gateSwitch: function () {
        gateMode = gateMode === 'register' ? 'login' : 'register';
        renderGate();
      },
      reloadLibrary: function () { loadLibrary(true); },
      isAdmin: function () { return isAdmin(); },
      getStatus: getStatus,
      checkConn: checkConn,
      syncReagents: function () { return syncReagents(false); },
      saveCloudReagent: saveCloudReagent,
      deleteCloudReagent: deleteCloudReagent,
      submitReagent: submitReagent,
      reviewReagent: reviewReagent,
      addFromLibrary: function (i) { addFromLibrary(i); },
      libEdit: function (i) { libEdit(i); },
      libSave: function (i) { libSave(i); },
      libDelete: function (i) { libDelete(i); },
      updateFromLibrary: function (i) { updateFromLibrary(i); },
      publishLibrary: function () { publishLibrary(); },
      startGuest: function () {
        var n = (document.getElementById('lcGuestName') || {}).value || '';
        var code = (document.getElementById('lcGuestCode') || {}).value || '';
        if (!n.trim()) { toast('先填姓名'); return; }
        if (!code.trim()) { toast('请填团队口令'); return; }
        state.guest = { name: n.trim().slice(0, 24), code: code.trim() };
        lcLsSet(NK, state.guest.name);
        lcLsSet(CK, state.guest.code);
        state.since = 0;
        lcLsRemove(SK);
        injectSettings(true);
        toast('已保存');
        syncNow({ silent: true });
      },
      setServer: function (offline) {
        if (offline) {
          lcLsRemove(AK);
          lcLsRemove(TK); lcLsRemove(UK); lcLsRemove(SK);
          toast('已切回离线模式');
          location.reload();
          return;
        }
        var el = document.getElementById('lcApi');
        var v = el ? String(el.value || '').trim() : '';
        if (!/^https?:\/\/[^\s]+$/i.test(v)) { toast('地址要写成 http(s)://开头'); return; }
        lcLsSet(AK, v.replace(/\/+$/, ''));
        toast(/^http:\/\//i.test(v) ? '已保存；注意 http 地址可能被安卓拦，建议用 https' : '已保存，正在连接…');
        setTimeout(function () { location.reload(); }, 600);
      },
      setVis: function (v) {
        lcLsSet(VK, v === 'private' ? 'private' : 'team');
        toast(v === 'private' ? '新记录仅自己可见' : '新记录团队可见');
      },
      loadTeam: loadTeam,
      filter: function (v) { teamFilter.q = v || ''; renderTeamList(); },
      onlyMine: function (v) { teamFilter.onlyMine = !!v; renderTeamList(); },
      getUser: function () {
        return state.user ? { name: state.user.name || state.user.username, role: state.user.role || 'member' } : null;
      },
      submitFeedback: function (payload) {
        var body = payload || {};
        body.device = body.device || deviceTag();
        if (!state.token) {
          body.name = state.guest.name || '';
          body.code = state.guest.code || '';
        }
        return api('/api/feedback', { method: 'POST', body: body });
      },
      myFeedback: function () { return api('/api/feedback/mine'); },
      allFeedback: function () { return api('/api/feedback'); },
      reviewFeedback: function (id, status, reply) {
        return api('/api/feedback/review', { method: 'POST', body: { id: id, status: status, reply: reply || '' } });
      }
    }
  };

  /* ---------------- 首次进入必须注册 ---------------- */

  var gateMode = 'register';
  var serverCfg = { inviteRequired: false };

  // 向服务器问一句「注册要不要邀请码」，只拿开关，不拿码本身
  function loadServerCfg() {
    if (!apiBase()) return;
    try {
      fetch(apiBase() + '/api/config?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
        return r.json();
      }).then(function (c) {
        if (c && c.inviteRequired && !serverCfg.inviteRequired) {
          serverCfg.inviteRequired = true;
          var g = document.getElementById('lcGate');
          if (g && gateMode === 'register' && !document.getElementById('lcgInvite')) {
            var draft = captureGateDraft();
            renderGate();
            restoreGateDraft(draft);
          }
        }
      }).catch(function () { /* 老服务器没这个接口，忽略 */ });
    } catch (e) { /* 忽略 */ }
  }

  function captureGateDraft() {
    var v = function (id) { var el = document.getElementById(id); return el ? String(el.value || '') : ''; };
    return { n: v('lcgName'), u: v('lcgUser'), p: v('lcgPass') };
  }

  function restoreGateDraft(d) {
    if (!d) return;
    var set = function (id, val) { var el = document.getElementById(id); if (el && val) el.value = val; };
    set('lcgName', d.n); set('lcgUser', d.u); set('lcgPass', d.p);
  }

  function gateHtml() {
    var inviteField = (gateMode === 'register' && serverCfg.inviteRequired)
      ? '<div class="field" style="margin-top:12px"><label>邀请码（向负责人索取）</label><input id="lcgInvite" placeholder="没有邀请码不能注册" autocomplete="off" autocapitalize="off"></div>'
      : '';
    return '<div style="max-width:420px;margin:0 auto;padding:28px 18px">' +
      '<div style="display:flex;align-items:center;gap:12px;margin:8px 0 22px">' +
      '<div style="width:44px;height:44px;border-radius:13px;background:#133d34;color:#fcf5ea;display:grid;place-items:center;font-weight:800;font-size:20px">森</div>' +
      '<div><div style="font-size:19px;font-weight:700">化验室计算器</div>' +
      '<div style="font-size:12px;color:#718096">一人一个账号，记录自动归档</div></div></div>' +
      '<div class="card" style="padding:18px">' +
      '<div class="field"><label>昵称（显示在你的记录上）</label><input id="lcgName" placeholder="例如 刘茂森" autocomplete="nickname"></div>' +
      '<div class="field" style="margin-top:12px"><label>账号</label><input id="lcgUser" placeholder="字母或数字，3 位以上" autocomplete="username" autocapitalize="off"></div>' +
      '<div class="field" style="margin-top:12px"><label>密码</label><input id="lcgPass" type="password" placeholder="随便设，6 位以上" autocomplete="new-password"></div>' +
      inviteField +
      '<div id="lcgMsg" style="color:#c34e4e;font-size:12px;margin-top:10px;min-height:16px"></div>' +
      '<button class="btn primary" style="width:100%;margin-top:8px" onclick="LC.cloud.gateSubmit()">' +
      (gateMode === 'register' ? '注册并开始使用' : '登录') + '</button>' +
      '<div style="text-align:center;margin-top:14px">' +
      '<a href="javascript:;" style="font-size:12px;color:#2878c8" onclick="LC.cloud.gateSwitch()">' +
      (gateMode === 'register' ? '已经有账号，去登录' : '没有账号，去注册') + '</a></div>' +
      '<div class="hint" style="margin-top:14px">注册一次就行，以后打开自动进入，不用再输。换手机用同一个账号登录即可。</div>' +
      '</div></div>';
  }

  function renderGate() {
    var old = document.getElementById('lcGate');
    if (old) old.remove();
    var d = document.createElement('div');
    d.id = 'lcGate';
    d.style.cssText = 'position:fixed;inset:0;background:#f3f6fa;z-index:9999;overflow:auto;-webkit-overflow-scrolling:touch';
    d.innerHTML = gateHtml();
    document.body.appendChild(d);
  }

  function ensureGate() {
    if (!apiBase()) return;
    if (state.token) {
      var old = document.getElementById('lcGate');
      if (old) old.remove();
      return;
    }
    if (!document.getElementById('lcGate')) renderGate();
  }

  function gateSubmit() {
    var n = (document.getElementById('lcgName') || {}).value || '';
    var u = (document.getElementById('lcgUser') || {}).value || '';
    var p = (document.getElementById('lcgPass') || {}).value || '';
    var inv = (document.getElementById('lcgInvite') || {}).value || '';
    var msg = document.getElementById('lcgMsg');
    var fail = function (t) { if (msg) msg.textContent = t; };
    if (gateMode === 'register' && !n.trim()) return fail('填一下昵称');
    if (!u.trim()) return fail('填一下账号');
    if (!p || p.length < 6) return fail('密码至少 6 位');
    if (gateMode === 'register' && serverCfg.inviteRequired && !inv.trim()) return fail('填一下邀请码');

    fail('');
    var path = gateMode === 'register' ? '/api/register' : '/api/login';
    var draft = { n: n, u: u, p: p };
    api(path, { method: 'POST', body: { username: u.trim(), password: p, name: n.trim(), invite: inv.trim(), device: deviceTag() } })
      .then(function (res) {
        state.token = res.token;
        state.user = res.user;
        state.since = 0;
        lcLsSet(TK, res.token);
        lcLsSet(UK, JSON.stringify(res.user));
        lcLsRemove(SK);
        var g = document.getElementById('lcGate');
        if (g) g.remove();
        clearAuthLost();
        addNav();
        repaint(true);
        toast('欢迎，' + (res.user.name || res.user.username));
        syncNow({ silent: true });
        loadLibrary(true);
      })
      .catch(function (e) {
        // 服务器要邀请码但页面还没显示输入框：补上输入框，把刚填的内容还原
        if (gateMode === 'register' && /邀请码/.test(e.message || '') && !serverCfg.inviteRequired) {
          serverCfg.inviteRequired = true;
          renderGate();
          restoreGateDraft(draft);
          var mm = document.getElementById('lcgMsg');
          if (mm) mm.textContent = '这个团队要邀请码才能注册，向负责人要一个';
          return;
        }
        fail(e.message || '连不上服务器');
      });
  }

  /* ---------------- 团队共享公式库 ---------------- */

  var libState = { rows: null, err: '', busy: false };

  function localNames() {
    var names = {};
    try { (formulas || []).forEach(function (f) { names[String(f.name || '').trim()] = 1; }); } catch (e) { /* 忽略 */ }
    return names;
  }

  function loadLibrary(force) {
    if (!state.token) return;
    if (libState.rows && !force) { renderLibrary(); return; }
    libState.busy = true;
    renderLibrary();
    api('/api/library').then(function (res) {
      libState.rows = res.formulas || [];
      libState.err = '';
      libState.busy = false;
      renderLibrary();
    }).catch(function (e) {
      libState.err = e.message || '加载失败';
      libState.busy = false;
      renderLibrary();
    });
  }

  function renderLibrary() {
    var box = document.getElementById('lcLibBody');
    if (!box) return;
    if (!state.token) { box.innerHTML = '<div class="hint">登录后可以查看团队公式库。</div>'; return; }
    if (libState.busy && !libState.rows) { box.innerHTML = '<div class="hint">加载中…</div>'; return; }
    if (libState.err) { box.innerHTML = '<div class="hint">' + escapeHtml(libState.err) + '</div>'; return; }
    var rows = libState.rows || [];
    if (!rows.length) {
      box.innerHTML = '<div class="hint">团队库还是空的。' + (isAdmin() ? '你可以把本机公式发布上去。' : '等管理员发布后再来看。') + '</div>';
      return;
    }
    var have = localNames();
    var admin = isAdmin();
    box.innerHTML = rows.map(function (f, i) {
      var added = !!localMatch(f);
      var diff = added && libDiff(f);
      return '<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;border-bottom:1px solid #eef2f6;padding:10px 0">' +
        '<div style="min-width:180px;flex:1"><b style="font-size:14px">' + escapeHtml(f.name || '') + '</b>' +
        '<span class="tag" style="margin-left:6px">' + escapeHtml(f.cat || '') + '</span>' +
        (f.updater ? '<span style="font-size:11px;color:#94a3b8;margin-left:6px">' + escapeHtml(f.updater) + '</span>' : '') +
        '<div class="expr" style="font-size:11px;min-height:0;margin-top:2px">' + escapeHtml(f.expr || '') + ' ' + escapeHtml(f.unit || '') + '</div></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        (admin ? '<button class="btn small" onclick="LC.cloud.libEdit(' + i + ')">修改</button>' : '') +
        '<button class="btn small ' + (added && !diff ? '' : 'primary') + '"' +
        ' onclick="LC.cloud.' + (added ? 'updateFromLibrary(' : 'addFromLibrary(') + i + ')">' +
        (added ? (diff ? '有更新' : '已最新') : '添加到我的') + '</button>' +
        '</div></div>';
    }).join('');
  }

  function injectLibrary(force) {
    var app = document.getElementById('app');
    var cur = '';
    try { cur = page; } catch (e) { cur = ''; }
    var onLib = cur === 'library';
    var host = document.getElementById('lcLibCard');
    if (!onLib || !app) { if (host) host.remove(); return; }
    if (host && !force) return;
    if (host) host.remove();
    var card = document.createElement('div');
    card.id = 'lcLibCard';
    card.className = 'card';
    card.style.marginBottom = '10px';
    card.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
      '<div style="font-size:13px;font-weight:700;color:#334155">团队公式库</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
      '<button class="btn small" onclick="LC.cloud.reloadLibrary()">刷新</button>' +
      (isAdmin() ? '<button class="btn small primary" onclick="LC.cloud.publishLibrary()">发布</button>' : '') +
      '</div></div><div id="lcLibBody" style="margin-top:8px"><div class="hint">加载中…</div></div>';
    var pagehead = app.querySelector('.pagehead');
    if (pagehead && pagehead.nextSibling) app.insertBefore(card, pagehead.nextSibling);
    else app.insertBefore(card, app.firstChild);
    loadLibrary(false);
  }

  // 本地这条和团队库是不是同一个版本
  function localMatch(f) {
    var arr = formulas || [];
    if (f && f.id) { var byId = arr.find(function (x) { return x.id === f.id; }); if (byId) return byId; }
    var nm = String((f && f.name) || '').trim();
    return arr.find(function (x) { return String(x.name || '').trim() === nm; }) || null;
  }

  function libDiff(f) {
    try {
      var l = localMatch(f);
      if (!l) return false;
      return String(l.expr || '') !== String(f.expr || '')
        || String(l.unit || '') !== String(f.unit || '')
        || String(l.cat || '') !== String(f.cat || '')
        || JSON.stringify(l.vars || []) !== JSON.stringify(f.vars || []);
    } catch (e) { return false; }
  }

  function libEdit(i) {
    var f = (libState.rows || [])[i];
    if (!f) return;
    if (!isAdmin()) { toast('只有管理员能修改团队库'); return; }
    var varsText = (f.vars || []).map(function (v) { return [v[0], v[1], v[2] || ''].join(','); }).join('\n');
    var body = '<div class="field"><label>公式名称</label><input id="libE_name" value="' + escapeHtml(f.name || '') + '"></div>' +
      '<div class="formrow" style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
      '<div class="field"><label>分类</label><input id="libE_cat" value="' + escapeHtml(f.cat || '') + '"></div>' +
      '<div class="field"><label>结果单位</label><input id="libE_unit" value="' + escapeHtml(f.unit || '') + '"></div></div>' +
      '<div class="formrow" style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
      '<div class="field"><label>结果小数位</label><input id="libE_dp" inputmode="numeric" value="' + (f.dp === null || f.dp === undefined ? '' : escapeHtml(f.dp)) + '" placeholder="留空跟随全局"></div>' +
      '<div class="field"><label>公式表达式</label><input id="libE_expr" value="' + escapeHtml(f.expr || '') + '"></div></div>' +
      '<div class="field" style="margin-top:12px"><label>变量定义（每行一个：变量符号,参数名称,默认值）</label>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px">' +
      (typeof window.varChipsHtml === 'function' ? window.varChipsHtml() : '') + '</div>' +
      '<textarea id="libE_vars" rows="7">' + escapeHtml(varsText) + '</textarea></div>' +
      '<div class="hint">改完保存，团队库立刻生效。同事端在这条上点「有更新」就能拿到新版本。</div>' +
      '<div class="toolbar" style="margin-top:14px;justify-content:space-between">' +
      '<button class="btn danger" onclick="LC.cloud.libDelete(' + i + ')">从团队库删除</button>' +
      '<button class="btn primary" onclick="LC.cloud.libSave(' + i + ')">保存修改</button></div>';
    window.openModal('修改团队公式', body);
  }

  function libSave(i) {
    var f = (libState.rows || [])[i];
    if (!f) return;
    var val = function (id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    var name = val('libE_name'), expr = val('libE_expr'), unit = val('libE_unit'), cat = val('libE_cat');
    var dpRaw = val('libE_dp');
    var varsRaw = (document.getElementById('libE_vars') || {}).value || '';
    if (!name) { toast('公式名称不能空'); return; }
    if (!expr) { toast('表达式不能空'); return; }
    var vars = varsRaw.split(/\n/).map(function (x) { return x.split(',').map(function (y) { return y.trim(); }); })
      .filter(function (x) { return x.length >= 2 && /^[A-Za-z][A-Za-z0-9]*$/.test(x[0]); })
      .map(function (x) { return [x[0], x[1], x[2] || '']; });
    if (!vars.length) { toast('至少定义一个变量'); return; }
    var used = (expr.match(/[A-Za-z][A-Za-z0-9]*/g) || []);
    var undef = used.filter(function (n) { return !vars.some(function (v) { return v[0] === n; }); });
    if (undef.length) { toast('表达式里有未定义变量：' + undef.join('、')); return; }
    var payload = {
      formula: {
        id: f.id || '', name: name, cat: cat || '通用', unit: unit, expr: expr,
        dp: /^[0-6]$/.test(dpRaw) ? Number(dpRaw) : null, vars: vars
      }
    };
    apiRetry('/api/library/update', { method: 'POST', body: payload }, 1)
      .then(function () {
        try { window.closeModal(); } catch (e) { /* 忽略 */ }
        toast('团队库已保存');
        loadLibrary(true);
      })
      .catch(function (e) { toast('保存失败：' + e.message); });
  }

  function libDelete(i) {
    var f = (libState.rows || [])[i];
    if (!f) return;
    if (!window.confirm('确定把「' + (f.name || '') + '」从团队库删除？')) return;
    apiRetry('/api/library/delete', { method: 'POST', body: { id: f.id } }, 1)
      .then(function () {
        try { window.closeModal(); } catch (e) { /* 忽略 */ }
        toast('已从团队库删除');
        loadLibrary(true);
      })
      .catch(function (e) { toast('删除失败：' + e.message); });
  }

  function addFromLibrary(i) {
    var f = (libState.rows || [])[i];
    if (!f) return;
    var name = String(f.name || '').trim();
    if (localNames()[name]) { toast('本机已有同名公式'); return; }
    try {
      formulas.push({
        id: f.id || ('lib_' + Date.now()),
        name: name,
        cat: f.cat || '团队库',
        unit: f.unit || '%',
        dp: (f.dp === null || f.dp === undefined) ? null : f.dp,
        expr: f.expr,
        vars: Array.isArray(f.vars) ? f.vars : [],
        custom: true,
        source: '团队库' + (f.updater ? ' · ' + f.updater : '')
      });
      if (typeof save === 'function') save();
      repaint(true);
      toast('已添加到本机公式库');
      renderLibrary();
    } catch (e) { toast('添加失败：' + e.message); }
  }

  function updateFromLibrary(i) {
    var f = (libState.rows || [])[i];
    if (!f) return;
    var name = String(f.name || '').trim();
    try {
      var target = localMatch(f);
      if (!target) { addFromLibrary(i); return; }
      target.expr = f.expr || target.expr;
      target.unit = f.unit || target.unit;
      target.cat = f.cat || target.cat;
      target.dp = (f.dp === null || f.dp === undefined) ? target.dp : f.dp;
      if (Array.isArray(f.vars) && f.vars.length) target.vars = f.vars;
      target.source = '团队库' + (f.updater ? ' · ' + f.updater : '');
      target.updated_at = Date.now();
      if (typeof save === 'function') save();
      repaint(true);
      toast('已更新为团队库版本');
    } catch (e) { toast('更新失败：' + e.message); }
  }

  function publishLibrary() {
    if (!isAdmin()) { toast('只有管理员能发布'); return; }
    var list = [];
    try { list = (formulas || []).map(function (f) { return { id: f.id, name: f.name, cat: f.cat, unit: f.unit, expr: f.expr, vars: f.vars, dp: (f.dp === null || f.dp === undefined) ? null : f.dp }; }); } catch (e) { /* 忽略 */ }
    if (!list.length) { toast('本机没有公式'); return; }
    toast('正在发布 ' + list.length + ' 个公式…');
    api('/api/library', { method: 'POST', body: { formulas: list } })
      .then(function (res) {
        toast('已发布 ' + (res.count || list.length) + ' 个公式');
        loadLibrary(true);
      })
      .catch(function (e) { toast('发布失败：' + e.message); });
  }

  function renderRefresh() {
    injectSettings(true);
  }

  function doAuth(path) {
    var u = (document.getElementById('lcUser') || {}).value || '';
    var p = (document.getElementById('lcPass') || {}).value || '';
    var n = (document.getElementById('lcName') || {}).value || '';
    var inv = (document.getElementById('lcInvite') || {}).value || '';
    if (!u.trim() || !p) { toast('请填写账号和密码'); return; }
    api(path, { method: 'POST', body: { username: u.trim(), password: p, name: n.trim(), invite: inv.trim(), device: deviceTag() } })
      .then(function (res) {
        state.token = res.token; state.user = res.user; state.since = 0;
        lcLsSet(TK, res.token);
        lcLsSet(UK, JSON.stringify(res.user));
        lcLsRemove(SK);
        toast('欢迎，' + (res.user.name || res.user.username));
        injectSettings(true);
        addNav(); // 登录后才出现「团队记录」入口
        syncNow({ silent: true });
      })
      .catch(function (e) { toast(e.message); });
  }

  function boot() {
    addNav();
    ensureGate();
    loadServerCfg();
    checkConn();
    try {
      window.addEventListener('online', checkConn);
      window.addEventListener('offline', function () { setNet(false); });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) checkConn(); });
    } catch (e) { /* 忽略 */ }
    injectLibrary(false);
    setTimeout(function () {
      if (document.querySelector('[data-page="settings"].active')) injectSettings();
      ensureGate();
    }, 300);
  }

  document.addEventListener('DOMContentLoaded', boot);
  // WebView 里 DOMContentLoaded 可能已经过去
  if (document.readyState !== 'loading') { boot(); }
})();
