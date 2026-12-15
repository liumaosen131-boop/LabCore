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

  var CFG = window.LC_CONFIG || {};
  var AK = 'lc_api';

  // 服务器地址优先取本机设置，其次取打包时写在 config.js 里的默认值
  function apiBase() {
    return String(localStorage.getItem(AK) || CFG.apiBase || '').replace(/\/+$/, '');
  }

  var TK = 'lc_token', UK = 'lc_user', SK = 'lc_since', BK = 'lc_tombstones', VK = 'lc_default_vis';
  var NK = 'lc_guest_name', CK = 'lc_team_code';
  var LS_HISTORY = 'lc_history', LS_FORMULAS = 'lc_formulas';

  var state = {
    guest: { name: localStorage.getItem(NK) || '', code: localStorage.getItem(CK) || '' },
    token: localStorage.getItem(TK) || '',
    user: safeParse(localStorage.getItem(UK)),
    since: Number(localStorage.getItem(SK) || 0),
    busy: false
  };

  function safeParse(s) { try { return JSON.parse(s || 'null'); } catch (e) { return null; } }
  function clearAuth() {
    state.token = ''; state.user = null; state.since = 0;
    localStorage.removeItem(TK); localStorage.removeItem(UK); localStorage.removeItem(SK);
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function readList(key) { var v = safeParse(localStorage.getItem(key)); return Array.isArray(v) ? v : []; }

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
    try { if (typeof save === 'function') { save(); return; } } catch (e) { /* 忽略 */ }
    writeList(LS_HISTORY, localHistory());
  }
  function repaint() {
    try { if (typeof render === 'function') render(); } catch (e) { /* 忽略 */ }
    // 主程序重绘会把注入的云卡片冲掉，设置页要补回来
    try {
      var stamp = document.querySelector('[data-page="settings"].active');
      if (stamp) injectSettings(true);
    } catch (e) { /* 忽略 */ }
  }
  function writeList(key, arr) { localStorage.setItem(key, JSON.stringify(arr)); }
  function defaultVis() { return localStorage.getItem(VK) === 'private' ? 'private' : 'team'; }
  function tombstones() { return readList(BK); }
  function saveTombstones(arr) { localStorage.setItem(BK, JSON.stringify(arr.slice(-800))); }

  function toast(msg) {
    var el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = 'position:fixed;left:50%;bottom:88px;transform:translateX(-50%);background:#10243a;color:#fff;' +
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
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401) {
          clearAuth();
          throw new Error('登录已过期，请重新登录');
        }
        if (!r.ok) throw new Error(data.error || ('服务器返回 ' + r.status));
        return data;
      });
    }, function () {
      // fetch 本身失败：多数是地址写错、没开 HTTPS 或被系统拦了明文
      throw new Error('连不上服务器，请确认地址是 https:// 且手机能访问');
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
    normalizeLocal(mine);
    commit();

    // 只发没同步过的：新算的记录、别处改过但还没上云的记录
    var pending = mine.filter(function (r) { return r.id && !r.synced_at; });

    var records = pending.map(function (r) {
      return {
        id: r.id, name: r.name, result: r.result, unit: r.unit, time: r.time,
        expr: r.expr || '', fid: r.fid || '', params: r.params || [],
        visibility: r.visibility || 'team',
        updated_at: r.updated_at, deleted: 0
      };
    }).concat(tombstones());

    var formulas = readList(LS_FORMULAS).filter(function (f) { return f && f.custom; }).map(function (f) {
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
        expr: s.expr, visibility: s.visibility, updated_at: s.updated_at,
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
      if (mine.length > 500) mine.length = 500;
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
      if (mine.length > 500) mine.length = 500;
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
    var asGuest = !state.token && state.guest.name && state.guest.code;
    var req = asGuest
      ? api('/api/report', { method: 'POST', body: { code: state.guest.code, name: state.guest.name, since: state.since, records: payload.body.records } })
      : api('/api/sync', { method: 'POST', body: payload.body });
    return req
      .then(function (res) {
        // 回退两分钟做游标：手机时钟比服务器慢时也不会漏记录，重复的会被幂等跳过
        state.since = (Number(res.now) || Date.now()) - 120000;
        localStorage.setItem(SK, String(state.since));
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
      '<div><div class="statlabel">云端</div>' +
      '<div style="font-size:17px;font-weight:600;margin-top:4px">' + escapeHtml(who) + '</div>' +
      '<div class="hint" id="lcCloudStatus">' +
      (logged || guest
        ? (logged ? '上次同步 ' + (state.since ? new Date(state.since).toLocaleString() : '还没同步') : '')
        : '填上姓名就能开始') +
      '</div></div>';

    if (logged) {
      head += '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn primary" onclick="LC.cloud.sync()">立即同步</button>' +
        '<button class="btn" onclick="LC.cloud.logout()">退出登录</button>' +
        '</div></div>' +
        '<div class="hint" style="margin-top:10px">你是管理员：能看到全组的记录，自己的记录也能跨设备同步。</div>' +
        '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">' +
        '<button class="btn" onclick="go(\'team\')">查看团队记录</button></div>';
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
          '</td><td>' + escapeHtml(r.time || new Date(r.updated_at || Date.now()).toLocaleString()) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function loadTeam() {
    if (!state.token) {
      document.getElementById('lcTeamList').innerHTML =
        '<div class="card"><div class="hint">请先到「数据与设置」登录云端账号。</div></div>';
      return;
    }
    var box = document.getElementById('lcTeamList');
    if (box) box.innerHTML = '<div class="card"><div class="hint">加载中…</div></div>';
    api('/api/team?limit=300').then(function (res) {
      teamRows = res.records || [];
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
  };

  // 导航里加「团队」入口：桌面放侧栏「管理」组，移动端从记录页进入
  function addNav() {
    if (!apiBase() || !state.token) return;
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
    if (state.token) return; // 管理员按自己的节奏同步
    if (!state.guest.name || !state.guest.code) return;
    if (!apiBase()) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushTimer = null;
      syncNow({ silent: true, quiet: true });
    }, 1200);
  }

  // 计算完成后立刻给新记录盖上 id / 可见范围，这样同步不必刷新页面
  ['doCalc', 'solveReverse'].forEach(function (fn) {
    var orig = window[fn];
    if (typeof orig !== 'function') return;
    window[fn] = function () {
      var out;
      try {
        out = orig.apply(this, arguments);
      } catch (e) {
        throw e;
      }
      var list = readList(LS_HISTORY);
      var first = list[0];
      if (first && !first.id) {
        first.id = uuid();
        first.updated_at = Date.now();
        first.visibility = 'team';
        writeList(LS_HISTORY, list);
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

  /* ---------------- 对外接口 ---------------- */

  window.LC = {
    cloud: {
      login: function () { doAuth('/api/login'); },
      register: function () { doAuth('/api/register'); },
      logout: function () {
        clearAuth();
        state.guest = { name: '', code: '' };
        localStorage.removeItem(NK);
        localStorage.removeItem(CK);
        toast('已退出云端');
        renderRefresh();
      },
      sync: function () { syncNow({}); },
      startGuest: function () {
        var n = (document.getElementById('lcGuestName') || {}).value || '';
        var code = (document.getElementById('lcGuestCode') || {}).value || '';
        if (!n.trim()) { toast('先填姓名'); return; }
        if (!code.trim()) { toast('请填团队口令'); return; }
        state.guest = { name: n.trim().slice(0, 24), code: code.trim() };
        localStorage.setItem(NK, state.guest.name);
        localStorage.setItem(CK, state.guest.code);
        state.since = 0;
        localStorage.removeItem(SK);
        injectSettings(true);
        toast('已保存');
        syncNow({ silent: true });
      },
      setServer: function (offline) {
        if (offline) {
          localStorage.removeItem(AK);
          localStorage.removeItem(TK); localStorage.removeItem(UK); localStorage.removeItem(SK);
          toast('已切回离线模式');
          location.reload();
          return;
        }
        var el = document.getElementById('lcApi');
        var v = el ? String(el.value || '').trim() : '';
        if (!/^https?:\/\/[^\s]+$/i.test(v)) { toast('地址要写成 http(s)://开头'); return; }
        localStorage.setItem(AK, v.replace(/\/+$/, ''));
        toast(/^http:\/\//i.test(v) ? '已保存；注意 http 地址可能被安卓拦，建议用 https' : '已保存，正在连接…');
        setTimeout(function () { location.reload(); }, 600);
      },
      setVis: function (v) {
        localStorage.setItem(VK, v === 'private' ? 'private' : 'team');
        toast(v === 'private' ? '新记录仅自己可见' : '新记录团队可见');
      },
      loadTeam: loadTeam,
      filter: function (v) { teamFilter.q = v || ''; renderTeamList(); },
      onlyMine: function (v) { teamFilter.onlyMine = !!v; renderTeamList(); }
    }
  };

  function renderRefresh() {
    injectSettings(true);
  }

  function doAuth(path) {
    var u = (document.getElementById('lcUser') || {}).value || '';
    var p = (document.getElementById('lcPass') || {}).value || '';
    var n = (document.getElementById('lcName') || {}).value || '';
    var inv = (document.getElementById('lcInvite') || {}).value || '';
    if (!u.trim() || !p) { toast('请填写账号和密码'); return; }
    api(path, { method: 'POST', body: { username: u.trim(), password: p, name: n.trim(), invite: inv.trim() } })
      .then(function (res) {
        state.token = res.token; state.user = res.user; state.since = 0;
        localStorage.setItem(TK, res.token);
        localStorage.setItem(UK, JSON.stringify(res.user));
        localStorage.removeItem(SK);
        toast('欢迎，' + (res.user.name || res.user.username));
        injectSettings(true);
        addNav(); // 登录后才出现「团队记录」入口
        syncNow({ silent: true });
      })
      .catch(function (e) { toast(e.message); });
  }

  document.addEventListener('DOMContentLoaded', function () {
    addNav();
    // 首次进入若是设置页，补卡片
    setTimeout(function () {
      if (document.querySelector('[data-page="settings"].active')) injectSettings();
    }, 300);
  });
  // WebView 里 DOMContentLoaded 可能已经过去
  if (document.readyState !== 'loading') { addNav(); }
})();
