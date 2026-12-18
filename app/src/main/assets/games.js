/* 森的计算器 · 小游戏模块（离线独立，数据只存本机 lc_games_v1） */
(function () {
  'use strict';

  var STORE = 'lc_games_v1';
  var CHECKIN_REWARDS = [
    { prop: 'shield', n: 1, coins: 30, icon: '🛡️', name: '护盾×1 + 30竹币' },
    { prop: 'hammer', n: 1, coins: 30, icon: '🔨', name: '锤子×1 + 30竹币' },
    { prop: 'shuffle', n: 1, coins: 35, icon: '🔄', name: '洗牌×1 + 35竹币' },
    { prop: 'bomb', n: 1, coins: 35, icon: '💣', name: '炸弹×1 + 35竹币' },
    { prop: 'shield', n: 1, coins: 40, icon: '🛡️', name: '护盾×1 + 40竹币' },
    { prop: 'hammer', n: 1, coins: 40, icon: '🔨', name: '锤子×1 + 40竹币' },
    { prop: 'bomb', n: 2, coins: 80, icon: '🎁', name: '大奖：炸弹×2 + 80竹币' }
  ];
  var PROP_COST = 50;
  var PROP_NAMES = { shield: '护盾', hammer: '锤子', shuffle: '洗牌', bomb: '炸弹' };
  var PROP_ICONS = { shield: '🛡️', hammer: '🔨', shuffle: '🔄', bomb: '💣' };
  var PROP_TIPS = { shield: '救命一次，自动触发', hammer: '点选后点一颗星星消掉', shuffle: '重新打乱棋盘', bomb: '点选后炸掉周围 3×3' };
  var GAME_KEYS = ['escape', 'panda', 'popstar', 'pinball', 'tetris', 'game2048', 'snake'];
  var GAME_NAMES = { escape: '密室出逃拯救国王', panda: '熊猫爬竹子', popstar: '消灭星星', pinball: '三维弹珠·太空军校生', tetris: '方块叠叠乐', game2048: '2048', snake: '贪吃蛇' };
  var GAME_ICONS = { escape: '🏰', panda: '🐼', popstar: '⭐', pinball: '🚀', tetris: '🧱', game2048: '🔢', snake: '🐍' };

  function escH(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    try { if (window.lcTip) { window.lcTip(msg); return; } } catch (e) {}
    alert(msg);
  }
  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function dateKey(d) {
    d = d || new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function yesterdayKey() { var d = new Date(); d.setDate(d.getDate() - 1); return dateKey(d); }

  function freshState() {
    return {
      coins: 0,
      props: { shield: 0, hammer: 0, shuffle: 0, bomb: 0 },
      checkin: { last: '', streak: 0 },
      lb: { escape: [], panda: [], popstar: [], pinball: [], tetris: [], game2048: [], snake: [] },
      sound: true
    };
  }
  function loadState() {
    var s = freshState();
    try {
      var raw = JSON.parse(localStorage.getItem(STORE) || '{}') || {};
      if (typeof raw.coins === 'number' && isFinite(raw.coins)) s.coins = Math.max(0, Math.floor(raw.coins));
      if (raw.props && typeof raw.props === 'object') {
        ['shield', 'hammer', 'shuffle', 'bomb'].forEach(function (k) {
          if (typeof raw.props[k] === 'number' && isFinite(raw.props[k])) s.props[k] = Math.max(0, Math.floor(raw.props[k]));
        });
      }
      if (raw.checkin && typeof raw.checkin === 'object') {
        s.checkin.last = String(raw.checkin.last || '');
        s.checkin.streak = Math.max(0, Math.floor(Number(raw.checkin.streak) || 0));
      }
      var rawLb = (raw.lb && typeof raw.lb === 'object') ? raw.lb : {};
      if (!Array.isArray(rawLb.popstar) && Array.isArray(rawLb.match)) rawLb.popstar = rawLb.match;
      GAME_KEYS.forEach(function (k) {
        if (Array.isArray(rawLb[k])) {
          s.lb[k] = rawLb[k].filter(function (x) { return x && typeof x.score === 'number'; })
            .map(function (x) { return { name: String(x.name || '同事'), score: Math.max(0, Math.floor(x.score)), t: Number(x.t) || 0 }; })
            .sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
        }
      });
      if (typeof raw.sound === 'boolean') s.sound = raw.sound;
    } catch (e) {}
    return s;
  }
  var state = loadState();
  var lbTab = 'panda';
  function saveState() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }
  function currentName() {
    try {
      var u = JSON.parse(localStorage.getItem('lc_user') || 'null');
      if (u && u.name) return String(u.name).slice(0, 12);
    } catch (e) {}
    try { var g = localStorage.getItem('lc_guest_name'); if (g) return String(g).slice(0, 12); } catch (e) {}
    return '我';
  }
  function addScore(key, score) {
    score = Math.max(0, Math.round(score));
    if (!score) return;
    var arr = state.lb[key] || (state.lb[key] = []);
    var name = currentName(), hit = null;
    for (var i = 0; i < arr.length; i++) if (arr[i].name === name) hit = arr[i];
    if (hit) { if (score > hit.score) { hit.score = score; hit.t = Date.now(); } }
    else arr.push({ name: name, score: score, t: Date.now() });
    arr.sort(function (a, b) { return b.score - a.score; });
    state.lb[key] = arr.slice(0, 10);
    saveState();
  }
  function bestScore(key) {
    var arr = state.lb[key] || [];
    return arr.length ? arr[0].score : 0;
  }

  /* ---------- 音效 ---------- */
  var audioCtx = null;
  function beep(freq, dur, type, vol) {
    if (!state.sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      var t = audioCtx.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.05, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(t); o.stop(t + dur + 0.03);
    } catch (e) {}
  }

  /* ---------- 通用界面辅助 ---------- */
  function setHud(score, stat) {
    var a = document.getElementById('gScore'), b = document.getElementById('gStat');
    if (a) a.textContent = String(score);
    if (b) b.textContent = stat || '';
  }
  function showOverlay(html) {
    var o = document.getElementById('gOverlay');
    if (!o) return;
    o.innerHTML = html;
    o.classList.add('show');
  }
  function hideOverlay() {
    var o = document.getElementById('gOverlay');
    if (!o) return;
    o.classList.remove('show');
    o.innerHTML = '';
  }
  function bindTap(id, fn) {
    var el = document.getElementById(id);
    if (el) el.onclick = function (e) { e.preventDefault(); fn(); };
  }
  function setPropActive(name, on) {
    ['shield', 'hammer', 'shuffle', 'bomb'].forEach(function (k) {
      var el = document.getElementById('propBtn_' + k);
      if (el) el.classList.toggle('active', k === name ? !!on : false);
    });
  }
  function clearPropActive() {
    ['shield', 'hammer', 'shuffle', 'bomb'].forEach(function (k) {
      var el = document.getElementById('propBtn_' + k);
      if (el) el.classList.remove('active');
    });
  }
  function renderPropBar(key) {
    var bar = document.getElementById('gProps');
    if (!bar) return;
    var cfg = GAMES[key];
    var list = (cfg && cfg.props) || [];
    bar.innerHTML = list.map(function (k) {
      return '<button class="g-propbtn" id="propBtn_' + k + '" onclick="LCGame.useProp(\'' + k + '\')">' +
        '<span>' + PROP_ICONS[k] + ' ' + PROP_NAMES[k] + '</span>' +
        '<em id="propCount_' + k + '">×' + (state.props[k] || 0) + '</em>' +
        '<small>' + PROP_TIPS[k] + '</small></button>';
    }).join('');
  }
  function refreshPropCounts() {
    ['shield', 'hammer', 'shuffle', 'bomb'].forEach(function (k) {
      var el = document.getElementById('propCount_' + k);
      if (el) el.textContent = '×' + (state.props[k] || 0);
    });
  }

  function checkinCardHtml() {
    var today = dateKey(), yesterday = yesterdayKey();
    var checked = state.checkin.last === today;
    var streak = state.checkin.streak || 0;
    var nextStreak = checked ? (streak || 1) : (state.checkin.last === yesterday ? streak + 1 : 1);
    var idx = (nextStreak - 1) % 7;
    if (idx < 0) idx = 0;
    var todayReward = CHECKIN_REWARDS[idx];
    var chips = '';
    for (var i = 0; i < 7; i++) {
      var r = CHECKIN_REWARDS[i];
      var cls = 'g-day' + (i === idx ? ' current' : '') + (checked && i === idx ? ' done' : '');
      var shortName = i === 6 ? '大奖' : (r.prop === 'shield' ? '护盾' : (r.prop === 'hammer' ? '锤子' : (r.prop === 'shuffle' ? '洗牌' : '炸弹')));
      chips += '<div class="' + cls + '" title="' + escH(r.name) + '"><b>第' + (i + 1) + '天</b><span>' + r.icon + '</span><small>' + shortName + '</small></div>';
    }
    var shopBtns = ['shield', 'hammer', 'shuffle', 'bomb'].map(function (k) {
      return '<button class="g-shopbtn" onclick="LCGame.buyProp(\'' + k + '\')">' + PROP_ICONS[k] + '<b>' + PROP_NAMES[k] + '</b><em>×' + state.props[k] + '</em><small>' + PROP_COST + '竹币</small></button>';
    }).join('');
    return '<div class="card g-checkin">' +
      '<div class="g-ck-head"><div><h3>每日签到</h3><p class="muted">每天点一下领竹币和小道具，连签第 7 天有大奖</p></div>' +
      '<div class="g-coin">🪙<b>' + state.coins + '</b><small>竹币</small></div></div>' +
      '<div class="g-days">' + chips + '</div>' +
      '<div class="g-ck-action"><div class="g-ck-today">' + (checked ? '今日已签到 · 已连续 <b>' + streak + '</b> 天' : '今日可领：<b>' + escH(todayReward.name) + '</b>') + '</div>' +
      (checked ? '<button class="btn g-checked" disabled>✓ 已签到</button>' : '<button class="btn primary" onclick="LCGame.checkin()">今日签到</button>') + '</div>' +
      '<div class="g-shop-title">竹币兑换 <span>50 竹币 / 个</span></div><div class="g-shoprow">' + shopBtns + '</div>' +
      '</div>';
  }

  function gameCardHtml(key, desc, tag, tone) {
    var best = bestScore(key);
    return '<div class="g-card g-card-' + key + '" onclick="LCGame.start(\'' + key + '\')" style="--tone:' + tone + '">' +
      '<div class="g-card-ico">' + GAME_ICONS[key] + '</div>' +
      '<div class="g-card-main"><div class="g-card-name">' + GAME_NAMES[key] + '</div><span class="g-card-tag">' + tag + '</span></div>' +
      '<p>' + desc + '</p>' +
      '<div class="g-card-foot"><span>最高 <strong>' + best + '</strong></span><span class="g-playbtn">开始玩 ›</span></div></div>';
  }

  function leaderboardHtml() {
    var tabs = GAME_KEYS.map(function (k) {
      return '<button class="tab' + (lbTab === k ? ' active' : '') + '" onclick="LCGame.setLbTab(\'' + k + '\')">' + GAME_ICONS[k] + ' ' + GAME_NAMES[k] + '</button>';
    }).join('');
    var arr = state.lb[lbTab] || [];
    var me = currentName();
    var rows;
    if (!arr.length) {
      rows = '<div class="g-lb-empty">还没有成绩，快去玩一局留下第一个记录吧。</div>';
    } else {
      rows = arr.slice(0, 8).map(function (x, i) {
        var medal = i === 0 ? '🥇' : (i === 1 ? '🥈' : (i === 2 ? '🥉' : (i + 1)));
        var when = x.t ? new Date(x.t).toLocaleDateString() : '';
        return '<div class="g-lb-row' + (x.name === me ? ' me' : '') + '"><span class="g-rank">' + medal + '</span><span class="g-lb-name">' + escH(x.name) + '</span><span class="g-lb-date">' + when + '</span><b class="g-lb-score">' + x.score + '</b></div>';
      }).join('');
    }
    return '<div class="card g-board"><div class="g-board-head"><h3>本机排行榜</h3><span class="muted">每个游戏前 8 名 · 同名取最高</span></div>' +
      '<div class="tabs g-lbtabs">' + tabs + '</div>' + '<div class="g-lb-list">' + rows + '</div></div>';
  }

  function hubHtml() {
    var h = head('小游戏', '化验室工作台里的小放松：Cocos Creator 引擎重制的密室出逃拯救国王、熊猫爬竹子、消灭星星，原版移植汉化的 3D 弹珠·太空军校生，还有俄罗斯方块、2048、贪吃蛇；每日签到领竹币和道具。', '');
    h += '<div class="g-hub">' + checkinCardHtml();
    h += '<div class="g-section-head"><h3>选一个开玩</h3><span class="muted">全部离线可玩 · 不耗流量</span></div>';
    h += '<div class="g-cards">' +
      gameCardHtml('escape', '消除同色方块放石头滚落，砸盾牌/尖刺或掉出棋盘即可通关，4 关 60/90/120/150 块石头。', '引擎精制', '#c58a4a') +
      gameCardHtml('panda', '关卡无限！每关 60 秒撞飞目标数量的虫子过关，左右跳竹竿换边，按住下滑只撞自己这侧的虫，金太阳 +25 秒。', '引擎精制', '#4caf6d') +
      gameCardHtml('popstar', '经典消灭星星，攒大组冲高分，无限关卡一关比一关难。', '引擎精制', '#f0a63a') +
      gameCardHtml('pinball', 'Windows XP 经典“三维弹珠·太空军校生”原版移植（完整汉化）：点屏幕左右两侧控挡板，按住蓄力发射弹珠，完成全部任务链、军衔晋升到上将，还能进设置开秘籍。', '原版移植', '#3b6ee0') +
      gameCardHtml('tetris', '经典俄罗斯方块，消行升级，还有炸弹道具。', '经典耐玩', '#6f7df0') +
      gameCardHtml('game2048', '滑动合并相同数字，冲向 2048 和更高分。', '热门益智', '#e07a56') +
      gameCardHtml('snake', '吃果子变长，越吃越快，别撞墙也别咬到自己。', '经典街机', '#2fa9a0') +
      '</div>' + leaderboardHtml() + '</div>';
    return h;
  }

  function premiumShellHtml(key) {
    var cfg = GAMES[key];
    if (key === 'escape' || key === 'pinball') {
      /* 密室出逃 v13 / 三维弹珠：游戏内自带完整 HUD（暂停/分数/进度）
         和弹层，宿主不再渲染顶栏与底栏，仅保留铺满全屏的 iframe 与弹层容器 */
      return '<div class="g-page g-page-premium g-page-' + key + '">' +
        '<div class="g-laya-host" id="gLayaHost"></div>' +
        '<div class="g-overlay" id="gOverlay"></div>' +
        '</div>';
    }
    return '<div class="g-page g-page-premium g-page-' + key + '">' +
      '<div class="g-laya-host" id="gLayaHost"></div>' +
      '<div class="g-ptop">' +
        '<button class="g-pbtn" id="gBackBtn" onclick="LCGame.exitGame()" aria-label="返回大厅">‹ 大厅</button>' +
        '<div class="g-ptitle"><b>' + GAME_ICONS[key] + ' ' + cfg.title + '</b><small id="gPsub"></small></div>' +
        '<div class="g-phud"><span class="g-pscore">得分 <b id="gScore">0</b></span>' +
        '<button class="g-pbtn" id="gPauseBtn" title="暂停">⏸</button>' +
        '<button class="g-pbtn" id="gSoundBtn" title="音效">' + (state.sound ? '🔊' : '🔇') + '</button></div>' +
      '</div>' +
      '<div class="g-pbottom"><div class="g-props" id="gProps"></div><div class="g-controls" id="gControls"></div></div>' +
      '<div class="g-overlay" id="gOverlay"></div>' +
      '</div>';
  }
  function shellHtml(key) {
    var cfg = GAMES[key];
    if (cfg.premium) return premiumShellHtml(key);
    return '<div class="g-page g-page-' + key + '">' +
      '<div class="g-topbar"><button class="btn small g-backbtn" onclick="LCGame.exitGame()">‹ 大厅</button>' +
      '<div class="g-tbox"><div class="g-title">' + GAME_ICONS[key] + ' ' + cfg.title + '</div><div class="g-sub" id="gStat"></div></div>' +
      '<div class="g-topright"><span class="g-score">得分 <b id="gScore">0</b></span>' +
      '<button class="g-iconbtn" id="gPauseBtn" title="暂停">⏸</button>' +
      '<button class="g-iconbtn" id="gSoundBtn" title="音效">' + (state.sound ? '🔊' : '🔇') + '</button></div></div>' +
      '<div class="g-stagewrap"><div class="g-stage g-stage-' + key + '"><canvas id="gCanvas"></canvas><div class="g-overlay" id="gOverlay"></div></div></div>' +
      '<div class="g-props" id="gProps"></div>' +
      '<div class="g-controls" id="gControls"></div>' +
      '<div class="g-help">' + cfg.help + '</div>' +
      '</div>';
  }

  /* ============================================================
     游戏 1：熊猫爬竹子（竖版竹林向上爬，左右躲虫子，无限）
     ============================================================ */
  var pandaClimb = {
    title: '熊猫爬竹子', dims: [360, 600], props: ['shield'],
    help: '按住左 / 右按钮或在画布左右半边按住来移动，一路往上爬、躲开虫子；3 条命，护盾可自动挡一次。',
    create: function (canvas) {
      var W = 360, H = 600;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var LANES = [48, 136, 224, 312];
      var PANDA_Y = H * 0.70;
      var rafId = 0, running = false, started = false, over = false, paused = false, lastTs = 0;
      var climb = 0, bonus = 0, lives = 3, invincible = 0, shieldFlash = 0, shake = 0, climbAnim = 0;
      var panda = { x: W / 2 - 20, vx: 0, dir: 1 };
      var bugs = [], items = [], bursts = [], leaves = [];
      var nextBugD = 430, nextItemD = 560;
      var keys = { left: false, right: false }, ptrDir = 0;
      var lastHudNum = -1;

      for (var i = 0; i < 18; i++) leaves.push({ x: Math.random() * W, y: Math.random() * H, s: 0.6 + Math.random() * 0.8, rot: Math.random() * 6, sp: 0.3 + Math.random() * 0.5, ph: Math.random() * 6 });

      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-twobtn"><button id="gLeft" class="g-bigctrl">◀ 往左躲</button><button id="gRight" class="g-bigctrl">往右躲 ▶</button></div>';
      function bindHold(el, on, off) {
        if (!el) return;
        el.addEventListener('pointerdown', function (e) { e.preventDefault(); on(); });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) { el.addEventListener(ev, function (e) { e.preventDefault(); off(); }); });
        el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      }
      bindHold(document.getElementById('gLeft'), function () { keys.left = true; }, function () { keys.left = false; });
      bindHold(document.getElementById('gRight'), function () { keys.right = true; }, function () { keys.right = false; });

      function addBurst(x, y, color, n) {
        for (var k = 0; k < (n || 8); k++) {
          bursts.push({ x: x, y: y, vx: (Math.random() - 0.5) * 4, vy: -1.5 - Math.random() * 2.5, r: 2 + Math.random() * 2.5, life: 22 + Math.random() * 14, color: color || '#ffe07a' });
        }
      }
      function scoreNow() { return Math.floor(climb / 10) + bonus; }
      function updateHud() {
        setHud(scoreNow(), '高度 ' + Math.floor(climb / 10) + 'm · 生命 ' + lives + (state.props.shield ? ' · 🛡️×' + state.props.shield : ''));
      }
      function reset() {
        climb = 0; bonus = 0; lives = 3; invincible = 0; shieldFlash = 0; shake = 0; climbAnim = 0;
        bugs = []; items = []; bursts = []; nextBugD = 430; nextItemD = 560; lastHudNum = -1;
        panda = { x: W / 2 - 20, vx: 0, dir: 1 };
        keys.left = false; keys.right = false; ptrDir = 0;
        started = true; over = false; paused = false;
        updateHud();
      }
      function pickLane() { return Math.floor(Math.random() * LANES.length); }
      function spawnBug(d) {
        var lane = pickLane();
        var climbed = climb;
        var fly = climbed > 700 && Math.random() < 0.16;
        if (fly) {
          var fromLeft = Math.random() < 0.5;
          bugs.push({ fly: true, x: fromLeft ? -20 : W + 20, vx: (fromLeft ? 1 : -1) * (70 + Math.random() * 50), d: d, v: 0, type: 2, phase: Math.random() * 6 });
          return;
        }
        var type = Math.random() < 0.25 ? 1 : 0;
        var sp = (type === 1 ? 78 : 48) + Math.min(100, climbed / 100) + Math.random() * 26;
        bugs.push({ fly: false, lane: lane, x: LANES[lane] + (Math.random() - 0.5) * 10, d: d, v: sp, type: type, phase: Math.random() * 6, wob: Math.random() * 6 });
      }
      function spawnItem(d) {
        var lane = pickLane();
        var r = Math.random();
        var kind = r < 0.14 && climb > 500 ? 'heart' : (r < 0.55 ? 'shoot' : 'leaf');
        items.push({ lane: lane, x: LANES[lane] + (Math.random() - 0.5) * 12, d: d, kind: kind, phase: Math.random() * 6 });
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        var ms = Math.min(40, ts - lastTs); lastTs = ts;
        if (started && !over && !paused) update(ms);
        draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function update(ms) {
        var dt = ms / 16.6667, sec = ms / 1000;
        var speed = 96 + Math.min(135, climb / 92);
        climb += speed * sec;
        climbAnim += sec * (6 + Math.min(4, climb / 900));
        if (invincible > 0) invincible = Math.max(0, invincible - dt);
        if (shieldFlash > 0) shieldFlash = Math.max(0, shieldFlash - dt);
        if (shake > 0) shake = Math.max(0, shake - dt * 0.9);
        var dir = 0;
        if (keys.left) dir -= 1;
        if (keys.right) dir += 1;
        if (ptrDir) dir = ptrDir;
        if (dir) panda.dir = dir;
        panda.vx += dir * 1.45 * dt;
        panda.vx *= Math.pow(0.80, dt);
        panda.vx = clamp(panda.vx, -7.2, 7.2);
        panda.x = clamp(panda.x + panda.vx * dt, 8, W - 46);
        while (nextBugD < climb + PANDA_Y + 120) {
          spawnBug(nextBugD);
          var gap = 168 - Math.min(78, climb / 130) + Math.random() * 78;
          if (climb > 1100 && Math.random() < 0.2) gap *= 0.62;
          nextBugD += Math.max(72, gap);
        }
        while (nextItemD < climb + PANDA_Y + 120) { spawnItem(nextItemD); nextItemD += 250 + Math.random() * 190; }
        var pcx = panda.x + 20, pcy = PANDA_Y - 6;
        for (var i = bugs.length - 1; i >= 0; i--) {
          var b = bugs[i];
          if (b.fly) {
            b.x += b.vx * sec;
            if (b.x < -50 || b.x > W + 50) { bugs.splice(i, 1); continue; }
          } else {
            b.d -= b.v * sec;
            b.phase += sec * 8;
            if (climb - b.d > 180) { bugs.splice(i, 1); continue; }
          }
          var bx = b.fly ? b.x : b.x + Math.sin(b.phase * 0.5 + b.wob) * 5;
          var by = PANDA_Y - (b.d - climb);
          if (b.fly) by += Math.sin(b.phase) * 16;
          if (by > H + 80 || by < -100) continue;
          if (invincible <= 0 && Math.abs(bx - pcx) < 24 && Math.abs(by - pcy) < 25) {
            b.dead = true;
            hitPlayer(bx, by);
          }
        }
        bugs = bugs.filter(function (x) { return !x.dead; });
        for (var j = items.length - 1; j >= 0; j--) {
          var it = items[j];
          if (climb - it.d > 180) { items.splice(j, 1); continue; }
          it.phase += sec * 4;
          var ix = it.x, iy = PANDA_Y - (it.d - climb) + Math.sin(it.phase) * 3;
          if (iy > H + 40 || iy < -40) continue;
          if (Math.abs(ix - pcx) < 25 && Math.abs(iy - pcy) < 28) {
            if (it.kind === 'heart') {
              if (lives < 3) { lives++; toast('❤️ 捡到一颗爱心，生命 +1'); } else bonus += 25;
              addBurst(ix, iy, '#ff7c8e', 10); beep(820, 0.12, 'sine', 0.06);
            } else if (it.kind === 'shoot') {
              bonus += 40; addBurst(ix, iy, '#ffe07a', 10); beep(760, 0.09, 'triangle', 0.05);
            } else {
              bonus += 15; addBurst(ix, iy, '#9fe06f', 6); beep(620, 0.06, 'sine', 0.04);
            }
            items.splice(j, 1);
            updateHud();
          }
        }
        for (var k = bursts.length - 1; k >= 0; k--) {
          var pt = bursts[k];
          pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 0.12 * dt; pt.life -= dt;
          if (pt.life <= 0) bursts.splice(k, 1);
        }
        var hk = Math.floor(climb / 100);
        if (hk !== lastHudNum) { lastHudNum = hk; updateHud(); }
      }
      function hitPlayer(bx, by) {
        if (invincible > 0) return;
        if (state.props.shield > 0) {
          LCGame._consumeProp('shield');
          invincible = 130; shieldFlash = 90;
          addBurst(pcxSafe(), PANDA_Y - 6, '#7fc8ff', 14);
          beep(420, 0.18, 'sine', 0.06);
          toast('🛡️ 护盾挡了一下！');
          updateHud();
          return;
        }
        lives--; invincible = 120; shake = 16;
        addBurst(pcxSafe(), PANDA_Y - 6, '#ff7b7b', 16);
        beep(150, 0.2, 'sawtooth', 0.05);
        updateHud();
        if (lives <= 0) endGame();
      }
      function pcxSafe() { return panda.x + 20; }
      function endGame() {
        over = true; stopLoop();
        addScore('panda', scoreNow());
        beep(160, 0.3, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐼</div><h3>爬到 ' + scoreNow() + ' 分</h3><p>高度 ' + Math.floor(climb / 10) + ' 米 · 最高分 ' + bestScore('panda') + '</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再爬一次</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function drawBamboo() {
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#d9f0d8'); bg.addColorStop(0.5, '#c2e6c0'); bg.addColorStop(1, '#9ed39b');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = 'rgba(64,136,78,.16)';
        for (var i = 0; i < 7; i++) {
          var x = 18 + i * 54 + Math.sin(i * 1.7) * 12;
          var off = ((climb * 0.35) % 150 + 150) % 150;
          for (var yy = -150 + off; yy < H + 150; yy += 150) { rr(ctx, x, yy, 15, 132, 6); ctx.fill(); }
        }
        for (var l = 0; l < LANES.length; l++) {
          var cx = LANES[l], w = 26, seg = 118;
          var off2 = ((climb) % seg + seg) % seg;
          for (var y = -seg + off2; y < H + seg; y += seg) {
            var g = ctx.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
            g.addColorStop(0, '#6dbb58'); g.addColorStop(0.28, '#a6e07d'); g.addColorStop(0.55, '#7cc862'); g.addColorStop(0.82, '#54a747'); g.addColorStop(1, '#3f8c3c');
            ctx.fillStyle = g; rr(ctx, cx - w / 2, y, w, seg - 6, 9); ctx.fill();
            ctx.fillStyle = 'rgba(38,92,40,.42)'; rr(ctx, cx - w / 2 - 2, y + seg - 10, w + 4, 6, 3); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(cx - w / 2 + 5, y + 6, 4, seg - 22);
            var seed = l * 17 + Math.floor((y - off2) / seg) * 7;
            if (((seed % 3) + 3) % 3 === 0) {
              ctx.save(); ctx.translate(cx + w / 2, y + 24); ctx.rotate(0.35 + ((seed % 5) * 0.12));
              ctx.fillStyle = '#4e9d47';
              ctx.beginPath(); ctx.ellipse(14, -4, 16, 4.5, 0, 0, 6.283); ctx.fill();
              ctx.beginPath(); ctx.ellipse(13, 8, 15, 4.5, 0.5, 0, 6.283); ctx.fill();
              ctx.restore();
              ctx.save(); ctx.translate(cx - w / 2, y + 52); ctx.rotate(Math.PI - 0.4);
              ctx.fillStyle = '#62b259'; ctx.beginPath(); ctx.ellipse(14, 0, 15, 4.2, 0, 0, 6.283); ctx.fill();
              ctx.restore();
            }
          }
        }
        for (var li = 0; li < leaves.length; li++) {
          var lf = leaves[li];
          var ly = ((lf.y + climb * lf.sp * 0.4) % (H + 40));
          ctx.save(); ctx.translate(lf.x + Math.sin(lf.ph + climb * 0.002) * 8, ly); ctx.rotate(lf.rot);
          ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.beginPath(); ctx.ellipse(0, 0, 9 * lf.s, 3 * lf.s, 0, 0, 6.283); ctx.fill();
          ctx.restore();
        }
        var top = ctx.createLinearGradient(0, 0, 0, 46);
        top.addColorStop(0, 'rgba(235,250,232,.72)'); top.addColorStop(1, 'rgba(235,250,232,0)');
        ctx.fillStyle = top; ctx.fillRect(0, 0, W, 46);
      }
      function drawBug(b) {
        var x = b.fly ? b.x : b.x + Math.sin(b.phase * 0.5 + b.wob) * 5;
        var y = PANDA_Y - (b.d - climb);
        if (b.fly) y += Math.sin(b.phase) * 16;
        if (y < -40 || y > H + 40) return;
        ctx.save(); ctx.translate(x, y);
        if (b.fly) ctx.rotate(b.vx > 0 ? 0.25 : -0.25);
        ctx.fillStyle = 'rgba(30,70,40,.12)'; ctx.beginPath(); ctx.ellipse(2, 15, 13, 4, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = '#2c3424'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (var i = -1; i <= 1; i++) {
          ctx.moveTo(-8, 4 + i * 4); ctx.lineTo(-15, 8 + i * 4 + Math.sin(b.phase + i) * 1.5);
          ctx.moveTo(8, 4 + i * 4); ctx.lineTo(15, 8 + i * 4 - Math.sin(b.phase + i) * 1.5);
        }
        ctx.stroke();
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-5, -11); ctx.quadraticCurveTo(-10, -19, -7, -22); ctx.moveTo(5, -11); ctx.quadraticCurveTo(10, -19, 7, -22); ctx.stroke();
        var bodyC = b.type === 1 ? ['#7b54b8', '#b68ae8'] : (b.fly ? ['#d99b22', '#ffd45a'] : ['#2b2f36', '#59616f']);
        var bg = ctx.createLinearGradient(0, -14, 0, 15);
        bg.addColorStop(0, bodyC[1]); bg.addColorStop(1, bodyC[0]);
        ctx.fillStyle = bg; ctx.beginPath(); ctx.ellipse(0, 1, 14, 15, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = b.type === 1 ? 'rgba(255,255,255,.35)' : 'rgba(255,214,80,.95)';
        var spots = b.type === 1 ? [[-6, -4, 3.2], [5, -6, 3.4], [2, 6, 3.6], [-5, 8, 2.8]] : [[-5, -5, 3.4], [6, -3, 3.8], [-2, 6, 3.2]];
        for (var s = 0; s < spots.length; s++) { ctx.beginPath(); ctx.arc(spots[s][0], spots[s][1], spots[s][2], 0, 6.283); ctx.fill(); }
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(-5, -8, 3.4, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.arc(5, -8, 3.4, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#1c2028';
        ctx.beginPath(); ctx.arc(-5, -7.5, 1.7, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.arc(5, -7.5, 1.7, 0, 6.283); ctx.fill();
        ctx.strokeStyle = '#2a2622'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(0, 9, 3, 0.2, Math.PI - 0.2); ctx.stroke();
        ctx.restore();
      }
      function drawItem(it) {
        var x = it.x, y = PANDA_Y - (it.d - climb) + Math.sin(it.phase) * 3;
        if (y < -40 || y > H + 40) return;
        ctx.save(); ctx.translate(x, y);
        if (it.kind === 'shoot') {
          ctx.fillStyle = 'rgba(30,70,40,.14)'; ctx.beginPath(); ctx.ellipse(0, 16, 10, 4, 0, 0, 6.283); ctx.fill();
          var g = ctx.createLinearGradient(0, -16, 0, 16);
          g.addColorStop(0, '#ffe988'); g.addColorStop(1, '#d99a1f');
          ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 2, 8, 15, 0.1, 0, 6.283); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.ellipse(-2.5, -1, 2, 7, 0.1, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#6dbb4f'; ctx.beginPath(); ctx.ellipse(-8, -9, 9, 3.8, -0.55, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.ellipse(8, -10, 9, 3.8, 0.55, 0, 6.283); ctx.fill();
        } else if (it.kind === 'leaf') {
          ctx.rotate(Math.sin(it.phase * 0.6) * 0.25);
          ctx.fillStyle = '#4fae55'; ctx.beginPath(); ctx.ellipse(0, 0, 14, 6.5, -0.5, 0, 6.283); ctx.fill();
          ctx.strokeStyle = '#e9f7d8'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(-9, 4); ctx.lineTo(9, -4); ctx.stroke();
        } else {
          ctx.fillStyle = '#ff5f78';
          ctx.beginPath(); ctx.moveTo(0, 13); ctx.bezierCurveTo(-18, 0, -12, -15, 0, -5); ctx.bezierCurveTo(12, -15, 18, 0, 0, 13); ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.beginPath(); ctx.ellipse(-5, -5, 3.5, 2.2, -0.5, 0, 6.283); ctx.fill();
        }
        ctx.restore();
      }
      function drawPanda() {
        var x = panda.x, y = PANDA_Y;
        ctx.save();
        if (shake > 0) ctx.translate((Math.random() - 0.5) * shake * 0.6, (Math.random() - 0.5) * shake * 0.4);
        if (invincible > 0 && Math.floor(invincible / 6) % 2 === 0) ctx.globalAlpha = 0.45;
        if (shieldFlash > 0) {
          ctx.strokeStyle = 'rgba(110,190,255,' + (0.45 + 0.35 * Math.sin(shieldFlash * 0.8)) + ')';
          ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x + 20, y - 4, 34, 0, 6.283); ctx.stroke();
        }
        var tilt = clamp(panda.vx / 7.2, -1, 1) * 0.16;
        ctx.translate(x + 20, y); ctx.rotate(tilt);
        ctx.fillStyle = '#a9793f'; rr(ctx, 8, -12, 14, 20, 5); ctx.fill();
        ctx.strokeStyle = '#7f5628'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(9, -5); ctx.lineTo(21, -5); ctx.moveTo(9, 1); ctx.lineTo(21, 1); ctx.stroke();
        ctx.fillStyle = '#20262b';
        var kick = Math.sin(climbAnim) * 3;
        ctx.beginPath(); ctx.ellipse(-9, 22, 7, 6, 0.2, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(9, 22 - kick, 7, 6, -0.2, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#fffdf7'; ctx.beginPath(); ctx.ellipse(0, 6, 17, 20, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#22282e';
        ctx.beginPath(); ctx.ellipse(-15, 0, 6.5, 13, 0.35 + Math.sin(climbAnim) * 0.2, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(15, 0, 6.5, 13, -0.35 - Math.sin(climbAnim) * 0.2, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#20262b';
        ctx.beginPath(); ctx.arc(-13, -18, 8, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(13, -18, 8, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#fffdf7'; ctx.beginPath(); ctx.ellipse(0, -10, 17, 15, 0, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#22282e';
        ctx.beginPath(); ctx.ellipse(-7, -11, 5.2, 6.8, -0.45, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(7, -11, 5.2, 6.8, 0.45, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(-6.5, -12, 1.9, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(6.5, -12, 1.9, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#20262b'; ctx.beginPath(); ctx.ellipse(0, -5.5, 2.8, 2.1, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = '#20262b'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(-2.4, -2.8, 2.4, 0.1, Math.PI - 0.3); ctx.stroke();
        ctx.beginPath(); ctx.arc(2.4, -2.8, 2.4, 0.3, Math.PI - 0.1); ctx.stroke();
        ctx.fillStyle = 'rgba(247,165,178,.5)';
        ctx.beginPath(); ctx.arc(-12, -5, 3, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(12, -5, 3, 0, 6.283); ctx.fill();
        ctx.restore();
      }
      function draw() {
        drawBamboo();
        for (var i = 0; i < items.length; i++) drawItem(items[i]);
        for (var b = 0; b < bugs.length; b++) drawBug(bugs[b]);
        drawPanda();
        for (var k = 0; k < bursts.length; k++) {
          var pt = bursts[k];
          ctx.globalAlpha = Math.max(0, Math.min(1, pt.life / 22));
          ctx.fillStyle = pt.color; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.font = '16px "Apple Color Emoji","Noto Color Emoji","Segoe UI Emoji",sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        var hearts = '';
        for (var h = 0; h < 3; h++) hearts += h < lives ? '❤️' : '🤍';
        ctx.fillStyle = 'rgba(22,60,40,.42)'; rr(ctx, 10, H - 36, 128, 26, 13); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '600 11px sans-serif';
        ctx.fillText(hearts + '  ' + Math.floor(climb / 10) + 'm', 18, H - 22);
      }
      canvas.addEventListener('pointerdown', function (e) {
        if (!started || over || paused) return;
        e.preventDefault();
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        var r = canvas.getBoundingClientRect();
        ptrDir = (e.clientX - r.left) < r.width / 2 ? -1 : 1;
      });
      function endPtr() { ptrDir = 0; }
      canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

      function startRun() { hideOverlay(); reset(); startLoop(); LCGame.updatePauseBtn(); }
      function showIntro() {
        updateHud(); draw();
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐼</div><h3>熊猫爬竹子</h3><p>熊猫会自己沿着竹林往上爬，你负责左右移动，躲开迎面来的虫子。<br>吃竹笋、竹叶加分，有 3 条命，越往上越快，没有终点。</p><div class="g-ovtips">👆 按住画布左 / 右半边，或使用下方两个大按钮移动</div><button class="btn primary g-bigbtn" id="gStartBtn">开始爬竹子</button></div>');
        bindTap('gStartBtn', startRun);
      }
      showIntro();
      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { stopLoop(); },
        useProp: function (name) {
          if (name === 'shield') toast(state.props.shield > 0 ? '护盾会自动挡一次虫子，不用手动点' : '护盾用完了，签到或竹币兑换可以再领');
        },
        key: function (e) {
          var on = e.type === 'keydown';
          if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = on;
          if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = on;
        }
      };
    }
  };

  /* ============================================================
     游戏 2：消灭星星（无限关卡 PopStar）
     ============================================================ */
  var popStar = {
    title: '消灭星星', dims: [360, 360], props: ['hammer', 'shuffle', 'bomb'],
    help: '点两个以上相邻同色星星消除；没有可消的星星时结算，达到目标分数就进入下一关，关卡无限。',
    create: function (canvas) {
      var W = 360, H = 360, N = 10, CELL = 34, OX = 10, OY = 10;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var COLORS = ['#ff5d73', '#38a8ff', '#4fd167', '#ffc23c', '#b06bff'];
      var LIGHT = ['#ff9aa9', '#86cfff', '#96e9a4', '#ffe08a', '#d3a8ff'];
      var grid = [], level = 1, totalScore = 0, levelScore = 0, target = 1000;
      var started = false, over = false, paused = false, busy = false, armed = null;
      var rafId = 0, running = false, lastTs = 0, runId = 0, floats = [], sparks = [], hintFlash = 0;
      var bgDots = [];
      for (var i = 0; i < 46; i++) bgDots.push({ x: Math.random() * W, y: Math.random() * H, r: Math.random() * 1.4 + 0.4, a: Math.random() * 0.55 + 0.15, ph: Math.random() * 6 });

      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-hintbar">点相邻的同色星星（2 个以上）消除，连得越多分越高</div>';

      function rndType() { return Math.floor(Math.random() * COLORS.length); }
      function mkTile(type, r, c) {
        return { type: type, r: r, c: c, x: c, y: r, fromX: c, fromY: r, toX: c, toY: r, t0: 0, dur: 0, die: 0, pulse: 0 };
      }
      function hasMoves() {
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          var t = grid[r][c]; if (!t) continue;
          if (c + 1 < N && grid[r][c + 1] && grid[r][c + 1].type === t.type) return true;
          if (r + 1 < N && grid[r + 1][c] && grid[r + 1][c].type === t.type) return true;
        }
        return false;
      }
      function buildBoard() {
        var guard = 0;
        do {
          grid = [];
          for (var r = 0; r < N; r++) {
            grid.push([]);
            for (var c = 0; c < N; c++) grid[r].push(mkTile(rndType(), r, c));
          }
          guard++;
        } while (!hasMoves() && guard < 60);
      }
      function findGroup(r, c) {
        var t0 = grid[r][c]; if (!t0) return [];
        var type = t0.type, seen = {}, out = [], stack = [[r, c]];
        while (stack.length) {
          var cur = stack.pop(), k = cur[0] + ',' + cur[1];
          if (seen[k]) continue;
          var y = cur[0], x = cur[1];
          if (y < 0 || y >= N || x < 0 || x >= N) continue;
          var t = grid[y][x];
          if (!t || t.type !== type) continue;
          seen[k] = 1; out.push(t);
          stack.push([y - 1, x], [y + 1, x], [y, x - 1], [y, x + 1]);
        }
        return out;
      }
      function animateMove(t, nc, nr, dur) {
        t.fromX = t.x; t.fromY = t.y; t.toX = nc; t.toY = nr;
        t.t0 = performance.now(); t.dur = dur;
        t.x = nc; t.y = nr; t.c = nc; t.r = nr;
      }
      function updateHud() { setHud(totalScore, '第 ' + level + ' 关 · 本关 ' + levelScore + '/' + target); }
      function cellFromEvent(e) {
        var r = canvas.getBoundingClientRect();
        var x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
        var c = Math.floor((x - OX) / CELL), rr2 = Math.floor((y - OY) / CELL);
        if (c < 0 || c >= N || rr2 < 0 || rr2 >= N) return null;
        return { r: rr2, c: c };
      }
      function spawnFloat(x, y, text, color) { floats.push({ x: x, y: y, text: text, color: color || '#ffe27a', life: 850, max: 850 }); }
      function collapse() {
        for (var c = 0; c < N; c++) {
          var write = N - 1;
          for (var r = N - 1; r >= 0; r--) {
            var t = grid[r][c]; if (!t) continue;
            if (write !== r) { grid[write][c] = t; grid[r][c] = null; animateMove(t, c, write, 170); }
            write--;
          }
        }
        var cols = [];
        for (var c2 = 0; c2 < N; c2++) {
          var arr = [];
          for (var r2 = 0; r2 < N; r2++) if (grid[r2][c2]) arr.push(grid[r2][c2]);
          if (arr.length) cols.push(arr);
        }
        grid = [];
        for (var r3 = 0; r3 < N; r3++) { var row = []; for (var c3 = 0; c3 < N; c3++) row.push(null); grid.push(row); }
        cols.forEach(function (arr, ci) {
          arr.forEach(function (t) {
            var nr = t.r;
            if (t.c !== ci) animateMove(t, ci, nr, 170);
            grid[nr][ci] = t;
          });
        });
      }
      async function finishTurn(token) {
        if (token !== runId) return;
        if (hasMoves()) { busy = false; return; }
        var remain = 0;
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (grid[r][c]) remain++;
        var bonus = remain <= 10 ? Math.max(0, 2000 - remain * remain * 20) : 0;
        levelScore += bonus; totalScore += bonus; updateHud();
        if (bonus > 0) {
          spawnFloat(W / 2, H / 2 - 16, '剩余 ' + remain + ' 颗 奖励 +' + bonus, '#8ff0a4');
          beep(880, 0.16, 'sine', 0.05);
        }
        await sleep(bonus > 0 ? 650 : 250);
        if (token !== runId) return;
        busy = false; over = true;
        addScore('popstar', totalScore);
        if (levelScore >= target) {
          beep(700, 0.14, 'sine', 0.06); setTimeout(function () { beep(940, 0.18, 'sine', 0.06); }, 110);
          showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🎉</div><h3>第 ' + level + ' 关通过！</h3><p>本关得分 <b>' + levelScore + '</b> / 目标 ' + target + '<br>累计总分：<b>' + totalScore + '</b></p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gNextLevel">进入第 ' + (level + 1) + ' 关</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
          bindTap('gNextLevel', function () { level++; startRun(false); });
          bindTap('gToLobby', function () { LCGame.exitGame(); });
        } else {
          beep(190, 0.26, 'sawtooth', 0.04);
          showOverlay('<div class="g-ovcard"><div class="g-ovemoji">⭐</div><h3>差一点点</h3><p>第 ' + level + ' 关得分 <b>' + levelScore + '</b>，目标 ' + target + '<br>累计总分：' + totalScore + ' · 最高分：' + bestScore('popstar') + '</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">重新开始</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
          bindTap('gReplay', function () { startRun(true); });
          bindTap('gToLobby', function () { LCGame.exitGame(); });
        }
      }
      async function popGroup(cells) {
        busy = true; var token = runId, now = performance.now();
        var n = cells.length, gain = n * n * 5;
        levelScore += gain; totalScore += gain; updateHud();
        var sx = 0, sy = 0;
        cells.forEach(function (t) { t.die = now; sx += OX + (t.c + 0.5) * CELL; sy += OY + (t.r + 0.5) * CELL; });
        sx /= n; sy /= n;
        spawnFloat(sx, sy, '+' + gain + (n >= 6 ? ' 太棒了!' : ''), '#ffe27a');
        for (var k = 0; k < Math.min(26, n * 3); k++) {
          sparks.push({ x: OX + (cells[k % n].c + 0.5) * CELL, y: OY + (cells[k % n].r + 0.5) * CELL, vx: (Math.random() - 0.5) * 4, vy: (Math.random() - 0.5) * 4, life: 18 + Math.random() * 10, color: COLORS[cells[k % n].type] });
        }
        beep(420 + Math.min(n, 12) * 34, 0.09, 'triangle', 0.05);
        await sleep(160);
        if (token !== runId) return;
        cells.forEach(function (t) { if (grid[t.r][t.c] === t) grid[t.r][t.c] = null; });
        collapse();
        await sleep(200);
        if (token !== runId) return;
        finishTurn(token);
      }
      async function applyTool(cell) {
        var tool = armed; if (!tool) return;
        if ((state.props[tool] || 0) <= 0) { armed = null; setPropActive(null, false); toast('道具用完了'); return; }
        if (tool === 'hammer') {
          var t = grid[cell.r][cell.c]; if (!t) return;
          LCGame._consumeProp('hammer');
          armed = null; setPropActive(null, false); busy = true; var token = runId;
          t.die = performance.now(); beep(720, 0.1, 'square', 0.04);
          await sleep(160);
          if (token !== runId) return;
          if (grid[cell.r][cell.c] === t) grid[cell.r][cell.c] = null;
          collapse(); await sleep(210);
          if (token === runId) finishTurn(token);
        } else if (tool === 'bomb') {
          LCGame._consumeProp('bomb');
          armed = null; setPropActive(null, false); busy = true; var token2 = runId, now = performance.now();
          for (var r = cell.r - 1; r <= cell.r + 1; r++) for (var c = cell.c - 1; c <= cell.c + 1; c++) {
            if (r >= 0 && r < N && c >= 0 && c < N && grid[r][c]) grid[r][c].die = now;
          }
          spawnFloat(OX + (cell.c + 0.5) * CELL, OY + (cell.r + 0.5) * CELL, '💥 3×3', '#ffb56b');
          beep(160, 0.18, 'sawtooth', 0.05);
          await sleep(180);
          if (token2 !== runId) return;
          for (var r2 = cell.r - 1; r2 <= cell.r + 1; r2++) for (var c2 = cell.c - 1; c2 <= cell.c + 1; c2++) {
            if (r2 >= 0 && r2 < N && c2 >= 0 && c2 < N) grid[r2][c2] = null;
          }
          collapse(); await sleep(220);
          if (token2 === runId) finishTurn(token2);
        }
      }
      function onDown(e) {
        if (!started || over || busy || paused) return;
        if (e.cancelable) e.preventDefault();
        var cell = cellFromEvent(e); if (!cell) return;
        if (armed) { applyTool(cell); return; }
        var group = findGroup(cell.r, cell.c);
        if (group.length < 2) {
          hintFlash = 12; beep(220, 0.05, 'sine', 0.025);
          spawnFloat(OX + (cell.c + 0.5) * CELL, OY + (cell.r + 0.5) * CELL, '至少 2 个相连', '#ffd0d0');
          return;
        }
        popGroup(group);
      }
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

      function drawStar(cx, cy, outer, inner, points) {
        ctx.beginPath();
        for (var i = 0; i < points * 2; i++) {
          var rad = i % 2 === 0 ? outer : inner;
          var a = -Math.PI / 2 + i * Math.PI / points;
          var px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      function drawTile(t, now) {
        var px = t.x, py = t.y;
        if (t.dur > 0) {
          var p = clamp((now - t.t0) / t.dur, 0, 1), e = 1 - Math.pow(1 - p, 3);
          px = t.fromX + (t.toX - t.fromX) * e; py = t.fromY + (t.toY - t.fromY) * e;
          if (p >= 1) t.dur = 0;
        }
        var scale = 1, alpha = 1;
        if (t.die > 0) {
          var dp = clamp((now - t.die) / 170, 0, 1);
          scale = 1 + 0.22 * Math.sin(dp * Math.PI) - dp * 0.85; alpha = 1 - dp * 0.75;
        }
        if (t.pulse) { var pp = clamp(1 - (now - t.pulse) / 260, 0, 1); scale *= 1 + 0.12 * Math.sin(pp * Math.PI); }
        if (scale <= 0.02) return;
        var cx = OX + (px + 0.5) * CELL, cy = OY + (py + 0.5) * CELL;
        var size = (CELL - 4) * scale;
        ctx.save(); ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = 'rgba(0,0,0,.28)'; rr(ctx, cx - size / 2 + 1, cy - size / 2 + 2.5, size, size, 9); ctx.fill();
        var g = ctx.createLinearGradient(0, cy - size / 2, 0, cy + size / 2);
        g.addColorStop(0, LIGHT[t.type]); g.addColorStop(0.45, COLORS[t.type]); g.addColorStop(1, COLORS[t.type]);
        ctx.fillStyle = g; rr(ctx, cx - size / 2, cy - size / 2, size, size, 9); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 1.2; rr(ctx, cx - size / 2 + 1, cy - size / 2 + 1, size - 2, size - 2, 8); ctx.stroke();
        var sr = size * 0.37;
        drawStar(cx, cy + 0.5, sr, sr * 0.46, 5);
        ctx.fillStyle = 'rgba(255,255,255,.26)'; ctx.fill();
        drawStar(cx, cy, sr * 0.9, sr * 0.42, 5);
        ctx.fillStyle = LIGHT[t.type]; ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.beginPath(); ctx.arc(cx - sr * 0.28, cy - sr * 0.32, sr * 0.16, 0, 6.283); ctx.fill();
        ctx.restore();
      }
      function draw() {
        var now = performance.now();
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#0b1534'); bg.addColorStop(0.55, '#142755'); bg.addColorStop(1, '#1c3466');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        for (var i = 0; i < bgDots.length; i++) {
          var d = bgDots[i];
          ctx.globalAlpha = d.a * (0.65 + 0.35 * Math.sin(now * 0.002 + d.ph));
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(255,255,255,.045)'; rr(ctx, 4, 4, W - 8, H - 8, 14); ctx.fill();
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) { var t = grid[r][c]; if (t) drawTile(t, now); }
        for (var k = sparks.length - 1; k >= 0; k--) {
          var sp = sparks[k];
          sp.x += sp.vx; sp.y += sp.vy; sp.vy += 0.08; sp.life--;
          if (sp.life <= 0) { sparks.splice(k, 1); continue; }
          ctx.globalAlpha = Math.max(0, sp.life / 20); ctx.fillStyle = sp.color;
          ctx.beginPath(); ctx.arc(sp.x, sp.y, 2.2, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
        for (var f = floats.length - 1; f >= 0; f--) {
          var fl = floats[f];
          fl.y -= 0.45; fl.life -= 16.67;
          if (fl.life <= 0) { floats.splice(f, 1); continue; }
          ctx.globalAlpha = clamp(fl.life / (fl.max * 0.45), 0, 1);
          ctx.font = '800 15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,18,40,.85)'; ctx.strokeText(fl.text, fl.x, fl.y);
          ctx.fillStyle = fl.color; ctx.fillText(fl.text, fl.x, fl.y);
        }
        ctx.globalAlpha = 1; ctx.textAlign = 'left';
        if (armed) {
          ctx.fillStyle = 'rgba(10,26,58,.86)'; rr(ctx, 88, 7, 184, 24, 12); ctx.fill();
          ctx.fillStyle = '#ffe27a'; ctx.font = '700 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(armed === 'hammer' ? '🔨 点一颗星星把它消掉' : '💣 点一个位置炸 3×3', 180, 19);
          ctx.textAlign = 'left';
        }
        if (hintFlash > 0) hintFlash--;
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        lastTs = ts; draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }

      function startRun(fresh) {
        runId++;
        hideOverlay(); armed = null; clearPropActive(); busy = false; started = true; over = false; paused = false;
        floats = []; sparks = []; hintFlash = 0;
        if (fresh) { level = 1; totalScore = 0; }
        levelScore = 0;
        target = 1000 + (level - 1) * 600;
        buildBoard(); updateHud(); startLoop(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        level = 1; totalScore = 0; levelScore = 0; target = 1000;
        buildBoard(); updateHud(); draw();
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">⭐</div><h3>消灭星星</h3><p>点两个以上相连的同色星星消除，一次连得越多分越高。<br>没有可消的星星时自动结算，达到目标分数就过关，关卡无限！</p><div class="g-ovtips">👆 点击星星消除 · 锤子消 1 颗 · 炸弹炸 3×3 · 洗牌打乱棋盘</div><button class="btn primary g-bigbtn" id="gStartBtn">开始第 1 关</button></div>');
        bindTap('gStartBtn', function () { startRun(true); });
      }
      showIntro();
      return {
        startRun: function () { startRun(true); },
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { runId++; stopLoop(); },
        useProp: function (name) {
          if (!started || over) { toast('开始游戏后才能用道具'); return; }
          if (busy || paused) return;
          if (name === 'shuffle') {
            if ((state.props.shuffle || 0) <= 0) { toast('洗牌用完了，签到或竹币兑换可以再领'); return; }
            LCGame._consumeProp('shuffle');
            var types = [], tiles = [], guard = 0;
            for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (grid[r][c]) { tiles.push(grid[r][c]); types.push(grid[r][c].type); }
            do {
              for (var i = types.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = types[i]; types[i] = types[j]; types[j] = tmp; }
              for (var k = 0; k < tiles.length; k++) tiles[k].type = types[k];
              guard++;
            } while (!hasMoves() && guard < 60);
            var now = performance.now(); tiles.forEach(function (t) { t.pulse = now; });
            armed = null; setPropActive(null, false);
            beep(560, 0.1, 'sine', 0.04); toast('🔄 棋盘已重新打乱'); draw();
          } else {
            if ((state.props[name] || 0) <= 0) { toast((name === 'hammer' ? '锤子' : '炸弹') + '用完了，签到或竹币兑换可以再领'); return; }
            if (armed === name) { armed = null; setPropActive(null, false); return; }
            armed = name; setPropActive(name, true);
            toast(name === 'hammer' ? '🔨 点一颗星星把它消掉' : '💣 点一个位置炸掉周围 3×3');
          }
        },
        key: function () {}
      };
    }
  };

  /* ============================================================
     游戏 3：方块叠叠乐（俄罗斯方块）
     ============================================================ */
  var tetrisGame = {
    title: '方块叠叠乐', dims: [360, 540], props: ['bomb'],
    help: '左右移动、旋转让方块落下，填满一整行就消除。可用下方按钮或键盘方向键；炸弹能清掉底部两行。',
    create: function (canvas) {
      var W = 360, H = 540, COLS = 10, ROWS = 20, CELL = 26, BX = 14, BY = 14;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var SHAPES = {
        I: [[1, 1, 1, 1]], J: [[1, 0, 0], [1, 1, 1]], L: [[0, 0, 1], [1, 1, 1]],
        O: [[1, 1], [1, 1]], S: [[0, 1, 1], [1, 1, 0]], T: [[0, 1, 0], [1, 1, 1]], Z: [[1, 1, 0], [0, 1, 1]]
      };
      var TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
      var COLORS = { I: '#38c4e8', J: '#4f7bf7', L: '#f5a13a', O: '#f4d03f', S: '#5ecb63', T: '#b06ce2', Z: '#f05868' };
      var board = [], cur = null, nextType = 'T', bag = [];
      var score = 0, lines = 0, level = 1, dropAcc = 0, started = false, over = false, paused = false;
      var rafId = 0, running = false, lastTs = 0, bombFlash = 0;
      var holdTimers = [];

      var ctrl = document.getElementById('gControls');
      if (ctrl) {
        ctrl.innerHTML = '<div class="g-dpad">' +
          '<button class="g-ctlbtn" data-act="left">◀</button>' +
          '<button class="g-ctlbtn" data-act="rotate">⟳</button>' +
          '<button class="g-ctlbtn" data-act="right">▶</button>' +
          '<button class="g-ctlbtn" data-act="down">▼</button>' +
          '<button class="g-ctlbtn" data-act="drop">⤓</button></div>';
      }
      function emptyBoard() {
        board = [];
        for (var r = 0; r < ROWS; r++) { var row = []; for (var c = 0; c < COLS; c++) row.push(0); board.push(row); }
      }
      function refillBag() {
        var arr = TYPES.slice();
        for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
        bag = arr;
      }
      function pullType() { if (!bag.length) refillBag(); return bag.pop(); }
      function newPiece(type) {
        var mat = SHAPES[type].map(function (row) { return row.slice(); });
        return { type: type, mat: mat, x: Math.floor((COLS - mat[0].length) / 2), y: 0 };
      }
      function collide(mat, px, py) {
        for (var r = 0; r < mat.length; r++) for (var c = 0; c < mat[r].length; c++) {
          if (!mat[r][c]) continue;
          var x = px + c, y = py + r;
          if (x < 0 || x >= COLS || y >= ROWS) return true;
          if (y >= 0 && board[y][x]) return true;
        }
        return false;
      }
      function rotateMat(mat) {
        var rows = mat.length, cols = mat[0].length, out = [];
        for (var c = 0; c < cols; c++) { var nr = []; for (var r = rows - 1; r >= 0; r--) nr.push(mat[r][c]); out.push(nr); }
        return out;
      }
      function tryRotate() {
        if (!cur) return;
        var nm = rotateMat(cur.mat), kicks = [0, -1, 1, -2, 2];
        for (var i = 0; i < kicks.length; i++) {
          if (!collide(nm, cur.x + kicks[i], cur.y)) { cur.mat = nm; cur.x += kicks[i]; beep(500, 0.04, 'square', 0.025); return; }
        }
      }
      function move(dx, dy) {
        if (!cur) return false;
        if (!collide(cur.mat, cur.x + dx, cur.y + dy)) { cur.x += dx; cur.y += dy; return true; }
        return false;
      }
      function updateHud() { setHud(score, '等级 ' + level + ' · 消行 ' + lines); }
      function spawn() {
        var t = nextType; nextType = pullType();
        cur = newPiece(t);
        if (collide(cur.mat, cur.x, cur.y)) { cur = null; endGame(); return false; }
        return true;
      }
      function lockPiece() {
        if (!cur) return;
        for (var r = 0; r < cur.mat.length; r++) for (var c = 0; c < cur.mat[r].length; c++) {
          if (cur.mat[r][c]) { var y = cur.y + r, x = cur.x + c; if (y >= 0 && y < ROWS) board[y][x] = cur.type; }
        }
        cur = null;
        var kept = board.filter(function (row) { return !row.every(function (v) { return v; }); });
        var cleared = ROWS - kept.length;
        if (cleared > 0) {
          while (kept.length < ROWS) { var nr = []; for (var i = 0; i < COLS; i++) nr.push(0); kept.unshift(nr); }
          board = kept;
          score += [0, 100, 300, 500, 800][Math.min(cleared, 4)] * level;
          lines += cleared;
          var oldLevel = level; level = Math.floor(lines / 10) + 1;
          if (level > oldLevel) toast('升级！等级 ' + level + '，速度更快了');
          beep(cleared >= 4 ? 900 : 680, 0.13, 'triangle', 0.055);
          updateHud();
        } else beep(260, 0.04, 'sine', 0.025);
        dropAcc = 0;
        spawn();
      }
      function hardDrop() {
        if (!cur) return;
        var n = 0;
        while (!collide(cur.mat, cur.x, cur.y + 1)) { cur.y++; n++; }
        if (n > 0) score += n * 2;
        lockPiece(); updateHud();
      }
      function softDrop() {
        if (!cur || !started || over || paused) return;
        if (move(0, 1)) { score += 1; dropAcc = 0; updateHud(); } else lockPiece();
      }
      function ghostY() { if (!cur) return 0; var y = cur.y; while (!collide(cur.mat, cur.x, y + 1)) y++; return y; }
      function drawBlock(x, y, size, color, ghost) {
        if (ghost) {
          ctx.globalAlpha = 0.38; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
          rr(ctx, x + 1.5, y + 1.5, size - 3, size - 3, 4); ctx.stroke(); ctx.globalAlpha = 1; return;
        }
        ctx.fillStyle = color; rr(ctx, x + 1, y + 1, size - 2, size - 2, 4); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.30)'; rr(ctx, x + 3, y + 3, size - 6, Math.max(3, size * 0.24), 2); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,.17)'; rr(ctx, x + 3, y + size - 5, size - 6, 2.5, 1); ctx.fill();
      }
      function draw() {
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#eef6fb'); bg.addColorStop(1, '#e3edf7');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#15283d'; rr(ctx, BX - 4, BY - 4, COLS * CELL + 8, ROWS * CELL + 8, 12); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.035)';
        for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) ctx.fillRect(BX + c * CELL + 1, BY + r * CELL + 1, CELL - 2, CELL - 2);
        for (var r2 = 0; r2 < ROWS; r2++) for (var c2 = 0; c2 < COLS; c2++) { var v = board[r2][c2]; if (v) drawBlock(BX + c2 * CELL, BY + r2 * CELL, CELL, COLORS[v]); }
        if (cur) {
          var gy = ghostY();
          if (gy !== cur.y) {
            for (var r3 = 0; r3 < cur.mat.length; r3++) for (var c3 = 0; c3 < cur.mat[r3].length; c3++) {
              if (cur.mat[r3][c3]) drawBlock(BX + (cur.x + c3) * CELL, BY + (gy + r3) * CELL, CELL, COLORS[cur.type], true);
            }
          }
          for (var r4 = 0; r4 < cur.mat.length; r4++) for (var c4 = 0; c4 < cur.mat[r4].length; c4++) {
            if (cur.mat[r4][c4]) drawBlock(BX + (cur.x + c4) * CELL, BY + (cur.y + r4) * CELL, CELL, COLORS[cur.type]);
          }
        }
        var sx = BX + COLS * CELL + 14;
        ctx.fillStyle = '#15283d'; rr(ctx, sx, BY - 4, 68, 126, 10); ctx.fill();
        ctx.fillStyle = '#cfe3f5'; ctx.font = '600 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('下一块', sx + 34, BY + 12);
        var nm = SHAPES[nextType], nw = nm[0].length, nh = nm.length, ns = 14;
        var startX = sx + 34 - nw * ns / 2, startY = BY + 28 + (60 - nh * ns) / 2;
        for (var rn = 0; rn < nh; rn++) for (var cn = 0; cn < nw; cn++) { if (nm[rn][cn]) drawBlock(startX + cn * ns, startY + rn * ns, ns, COLORS[nextType]); }
        ctx.textAlign = 'left';
        var infoY = BY + 150;
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('等级', sx + 2, infoY); ctx.fillStyle = '#16324d'; ctx.font = '800 22px sans-serif'; ctx.fillText(String(level), sx + 2, infoY + 22);
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('消行', sx + 2, infoY + 54); ctx.fillStyle = '#16324d'; ctx.font = '800 20px sans-serif'; ctx.fillText(String(lines), sx + 2, infoY + 76);
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('分数', sx + 2, infoY + 108); ctx.fillStyle = '#16324d'; ctx.font = '800 16px sans-serif'; ctx.fillText(String(score), sx + 2, infoY + 128);
        if (bombFlash > 0) {
          ctx.fillStyle = 'rgba(255,220,120,' + Math.min(0.75, bombFlash / 18) + ')';
          ctx.fillRect(BX, BY, COLS * CELL, ROWS * CELL); bombFlash--;
        }
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        var ms = Math.min(60, ts - lastTs); lastTs = ts;
        if (started && !over && !paused) {
          var interval = Math.max(80, 720 - (level - 1) * 62);
          dropAcc += ms;
          while (dropAcc >= interval) {
            dropAcc -= interval;
            if (cur && !collide(cur.mat, cur.x, cur.y + 1)) cur.y++;
            else if (cur) { lockPiece(); if (over) break; }
          }
        }
        draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }
      function clearHold() { holdTimers.forEach(clearInterval); holdTimers = []; }
      function endGame() {
        over = true; running = false; clearHold(); if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        addScore('tetris', score);
        beep(170, 0.3, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🧱</div><h3>游戏结束 · ' + score + ' 分</h3><p>消除 ' + lines + ' 行 · 等级 ' + level + ' · 最高分 ' + bestScore('tetris') + '</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再来一局</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function startRun() {
        hideOverlay(); clearHold();
        emptyBoard(); bag = []; nextType = pullType();
        score = 0; lines = 0; level = 1; dropAcc = 0; bombFlash = 0;
        started = true; over = false; paused = false; cur = null;
        spawn(); updateHud(); startLoop(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        emptyBoard(); bag = []; nextType = pullType();
        setHud(0, '等级 1 · 消行 0'); draw();
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🧱</div><h3>方块叠叠乐</h3><p>经典俄罗斯方块：填满一行就消除，每消 10 行升一级。<br>右侧有下一块预览，底部有幽灵落点。</p><div class="g-ovtips">👆 ◀ ▶ 移动 · ⟳ 旋转 · ▼ 下落 · ⤓ 直接落底</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
      }
      function action(act) {
        if (!started || over || paused) return;
        if (act === 'left') move(-1, 0);
        else if (act === 'right') move(1, 0);
        else if (act === 'rotate') tryRotate();
        else if (act === 'down') softDrop();
        else if (act === 'drop') hardDrop();
        beep(act === 'rotate' ? 520 : 340, 0.03, 'square', 0.02);
      }
      var btns = document.querySelectorAll('.g-ctlbtn');
      Array.prototype.forEach.call(btns, function (btn) {
        var act = btn.getAttribute('data-act'), timer = null;
        btn.addEventListener('pointerdown', function (e) {
          e.preventDefault(); action(act);
          if (act === 'left' || act === 'right' || act === 'down') {
            timer = setInterval(function () { action(act); }, act === 'down' ? 55 : 110);
            holdTimers.push(timer);
          }
        });
        var stop = function () { if (timer) { clearInterval(timer); timer = null; } };
        btn.addEventListener('pointerup', stop); btn.addEventListener('pointerleave', stop);
        btn.addEventListener('pointercancel', stop); btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      });
      showIntro();
      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); clearHold(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { stopLoop(); clearHold(); },
        useProp: function (name) {
          if (name !== 'bomb') return;
          if (!started || over) { toast('开始游戏后才能用道具'); return; }
          if ((state.props.bomb || 0) <= 0) { toast('炸弹用完了，签到或竹币兑换可以再领'); return; }
          LCGame._consumeProp('bomb');
          for (var i = 0; i < 2; i++) { board.pop(); var row = []; for (var c = 0; c < COLS; c++) row.push(0); board.unshift(row); }
          score += 200 * level; bombFlash = 18; updateHud(); beep(150, 0.18, 'sawtooth', 0.06);
          toast('💣 炸弹清掉底部两行，+' + (200 * level) + ' 分');
        },
        key: function (e) {
          if (e.type !== 'keydown') return;
          var k = e.key;
          if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); action('left'); }
          else if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); action('right'); }
          else if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); action('down'); }
          else if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === 'x' || k === 'X') { e.preventDefault(); action('rotate'); }
          else if (k === ' ' || k === 'Spacebar') { e.preventDefault(); action('drop'); }
        }
      };
    }
  };

  /* ============================================================
     游戏 4：2048
     ============================================================ */
  var game2048 = {
    title: '2048', dims: [360, 360], props: ['shuffle'],
    help: '滑动屏幕或点下方方向键，让相同数字合并，目标是冲出 2048 和更高分。',
    create: function (canvas) {
      var W = 360, H = 360, N = 4, OX = 13, OY = 13, CELL = 76, GAP = 10;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var COLORS = {
        2: ['#eee4da', '#776e65'], 4: ['#ede0c8', '#776e65'], 8: ['#f2b179', '#fff'], 16: ['#f59563', '#fff'],
        32: ['#f67c5f', '#fff'], 64: ['#f65e3b', '#fff'], 128: ['#edcf72', '#fff'], 256: ['#edcc61', '#fff'],
        512: ['#edc850', '#fff'], 1024: ['#edc53f', '#fff'], 2048: ['#edc22e', '#fff'], 4096: ['#3c3a32', '#fff']
      };
      var grid = [], extra = [], score = 0, moves = 0, maxTile = 2;
      var started = false, over = false, paused = false, busy = false;
      var rafId = 0, running = false, lastTs = 0, down = null;

      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-dpad4"><button class="g-ctlbtn" data-dir="left">←</button><button class="g-ctlbtn" data-dir="up">↑</button><button class="g-ctlbtn" data-dir="down">↓</button><button class="g-ctlbtn" data-dir="right">→</button></div>';

      function emptyGrid() {
        var g = [];
        for (var r = 0; r < N; r++) { var row = []; for (var c = 0; c < N; c++) row.push(null); g.push(row); }
        return g;
      }
      function mkTile(v, r, c) {
        return { v: v, r: r, c: c, x: c, y: r, fromX: c, fromY: r, toX: c, toY: r, t0: 0, dur: 0, spawnT: performance.now() };
      }
      function animateMove(t, nc, nr, dur) {
        t.fromX = t.x; t.fromY = t.y; t.toX = nc; t.toY = nr;
        t.t0 = performance.now(); t.dur = dur;
        t.x = nc; t.y = nr; t.c = nc; t.r = nr;
      }
      function emptyCells() {
        var out = [];
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (!grid[r][c]) out.push([r, c]);
        return out;
      }
      function addRandom() {
        var cells = emptyCells(); if (!cells.length) return null;
        var p = cells[Math.floor(Math.random() * cells.length)];
        var v = Math.random() < 0.9 ? 2 : 4;
        var t = mkTile(v, p[0], p[1]);
        grid[p[0]][p[1]] = t; maxTile = Math.max(maxTile, v);
        return t;
      }
      function updateHud() { setHud(score, '最高块 ' + maxTile + ' · 步数 ' + moves); }
      function canMove() {
        if (emptyCells().length) return true;
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          var v = grid[r][c] && grid[r][c].v;
          if (c + 1 < N && grid[r][c + 1] && grid[r][c + 1].v === v) return true;
          if (r + 1 < N && grid[r + 1][c] && grid[r + 1][c].v === v) return true;
        }
        return false;
      }
      function moveDir(dir) {
        if (!started || over || paused || busy) return;
        var now = performance.now(), moved = false, gained = 0;
        var newGrid = emptyGrid(), lines = [], i;
        if (dir === 'left' || dir === 'right') {
          for (i = 0; i < N; i++) lines.push({ row: i, cells: dir === 'left' ? [0, 1, 2, 3] : [3, 2, 1, 0] });
        } else {
          for (i = 0; i < N; i++) lines.push({ col: i, cells: dir === 'up' ? [0, 1, 2, 3] : [3, 2, 1, 0] });
        }
        lines.forEach(function (line) {
          var tiles = [];
          line.cells.forEach(function (k) {
            var t = line.row != null ? grid[line.row][k] : grid[k][line.col];
            if (t) tiles.push(t);
          });
          var out = [];
          tiles.forEach(function (t) {
            var last = out[out.length - 1];
            if (last && last.v === t.v && !last.merged) { last.v *= 2; last.merged = true; last.extra.push(t); }
            else out.push({ v: t.v, tile: t, merged: false, extra: [] });
          });
          out.forEach(function (o, idx) {
            var k = line.cells[idx];
            var nc = line.row != null ? k : line.col;
            var nr = line.row != null ? line.row : k;
            var t = o.tile;
            if (t.v !== o.v || t.x !== nc || t.y !== nr || o.extra.length) moved = true;
            if (o.merged) { gained += o.v; maxTile = Math.max(maxTile, o.v); }
            t.v = o.v;
            if (t.x !== nc || t.y !== nr) animateMove(t, nc, nr, 130); else { t.t0 = 0; t.dur = 0; }
            newGrid[nr][nc] = t;
            o.extra.forEach(function (ex) {
              animateMove(ex, nc, nr, 130);
              extra.push({ t: ex, start: now });
              moved = true;
            });
          });
        });
        if (!moved) { beep(200, 0.04, 'sine', 0.02); return; }
        grid = newGrid;
        score += gained; moves++;
        addRandom(); updateHud();
        busy = true;
        if (gained > 0) beep(520 + Math.min(400, Math.log(gained + 1) * 50), 0.07, 'triangle', 0.04);
        else beep(300, 0.03, 'sine', 0.02);
        setTimeout(function () {
          busy = false;
          if (!canMove()) endGame();
        }, 135);
      }
      function swipeDir(dx, dy) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
        if (Math.abs(dx) > Math.abs(dy)) moveDir(dx > 0 ? 'right' : 'left'); else moveDir(dy > 0 ? 'down' : 'up');
      }
      canvas.addEventListener('pointerdown', function (e) {
        if (!started || over || paused) return;
        e.preventDefault(); down = { x: e.clientX, y: e.clientY };
      });
      canvas.addEventListener('pointerup', function (e) {
        if (!down) return;
        var d = down; down = null;
        swipeDir(e.clientX - d.x, e.clientY - d.y);
      });
      canvas.addEventListener('pointercancel', function () { down = null; });
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });
      Array.prototype.forEach.call(document.querySelectorAll('.g-dpad4 .g-ctlbtn'), function (btn) {
        btn.addEventListener('pointerdown', function (e) { e.preventDefault(); moveDir(btn.getAttribute('data-dir')); });
      });

      function tileColor(v) { return COLORS[v] || ['#3c3a32', '#fff']; }
      function drawTile(t, now, isExtra) {
        var p = t.dur > 0 ? clamp((now - t.t0) / t.dur, 0, 1) : 1;
        var e = 1 - Math.pow(1 - p, 3);
        var px = t.fromX + (t.toX - t.fromX) * e, py = t.fromY + (t.toY - t.fromY) * e;
        if (t.dur > 0 && p >= 1) { t.dur = 0; t.x = t.toX; t.y = t.toY; }
        var scale = 1;
        if (t.spawnT && !isExtra) { var sp = clamp((now - t.spawnT) / 150, 0, 1); scale = 0.35 + 0.65 * sp; }
        var x = OX + px * (CELL + GAP), y = OY + py * (CELL + GAP);
        var s = CELL * scale, off = (CELL - s) / 2;
        var col = tileColor(t.v);
        ctx.save();
        var alpha = isExtra ? Math.max(0, 1 - (now - t._extraStart) / 150) : 1;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(90,70,50,.14)'; rr(ctx, x + off + 1, y + off + 3, s, s, 12); ctx.fill();
        var g = ctx.createLinearGradient(0, y + off, 0, y + off + s);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.14, col[0]); g.addColorStop(1, col[0]);
        ctx.fillStyle = col[0]; rr(ctx, x + off, y + off, s, s, 11); ctx.fill();
        ctx.globalAlpha = alpha * 0.35; ctx.fillStyle = g; rr(ctx, x + off, y + off, s, s, 11); ctx.fill();
        ctx.globalAlpha = alpha;
        var txt = String(t.v);
        var fs = txt.length <= 2 ? 30 : (txt.length === 3 ? 25 : 20);
        ctx.fillStyle = col[1]; ctx.font = '800 ' + fs + 'px -apple-system,"Segoe UI",Roboto,sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, x + CELL / 2, y + CELL / 2 + 1);
        ctx.restore();
      }
      function draw() {
        var now = performance.now();
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#faf7f0'); bg.addColorStop(1, '#f0e9dd');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#bbada0'; rr(ctx, 4, 4, W - 8, H - 8, 16); ctx.fill();
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          ctx.fillStyle = 'rgba(238,228,218,.36)';
          rr(ctx, OX + c * (CELL + GAP), OY + r * (CELL + GAP), CELL, CELL, 10); ctx.fill();
        }
        for (var r2 = 0; r2 < N; r2++) for (var c2 = 0; c2 < N; c2++) { var t = grid[r2][c2]; if (t) drawTile(t, now, false); }
        for (var k = extra.length - 1; k >= 0; k--) {
          var ex = extra[k];
          if (now - ex.start > 170) { extra.splice(k, 1); continue; }
          ex.t._extraStart = ex.start;
          drawTile(ex.t, now, true);
        }
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        lastTs = ts; draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }
      function endGame() {
        over = true; stopLoop();
        addScore('game2048', score);
        beep(170, 0.3, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🔢</div><h3>棋盘满了 · ' + score + ' 分</h3><p>合出最大数字 <b>' + maxTile + '</b> · 走了 ' + moves + ' 步<br>最高分：' + bestScore('game2048') + '</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再来一局</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function startRun() {
        hideOverlay(); grid = emptyGrid(); extra = []; score = 0; moves = 0; maxTile = 2;
        started = true; over = false; paused = false; busy = false;
        addRandom(); addRandom(); updateHud(); startLoop(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        grid = emptyGrid(); extra = []; addRandom(); addRandom();
        setHud(0, '最高块 2 · 步数 0'); draw();
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🔢</div><h3>2048</h3><p>上下左右滑动屏幕，让相同数字撞在一起合并。<br>目标是一路合出 2048、4096，看看你能走多远！</p><div class="g-ovtips">👆 在画布上滑动，或点下方 ↑ ↓ ← → 方向键</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
      }
      showIntro();
      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { stopLoop(); },
        useProp: function (name) {
          if (name !== 'shuffle') return;
          if (!started || over) { toast('开始游戏后才能用道具'); return; }
          if (busy) return;
          if ((state.props.shuffle || 0) <= 0) { toast('洗牌用完了，签到或竹币兑换可以再领'); return; }
          LCGame._consumeProp('shuffle');
          var vals = [], cells = [];
          for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) if (grid[r][c]) { vals.push(grid[r][c].v); cells.push([r, c]); }
          for (var i = vals.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = vals[i]; vals[i] = vals[j]; vals[j] = tmp; }
          var now = performance.now();
          cells.forEach(function (p, idx) { grid[p[0]][p[1]].v = vals[idx]; grid[p[0]][p[1]].spawnT = now; });
          beep(560, 0.1, 'sine', 0.04); toast('🔄 数字位置已重新打乱');
        },
        key: function (e) {
          if (e.type !== 'keydown') return;
          var k = e.key;
          if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); moveDir('left'); }
          else if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); moveDir('right'); }
          else if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); moveDir('up'); }
          else if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); moveDir('down'); }
        }
      };
    }
  };

  /* ============================================================
     游戏 5：贪吃蛇
     ============================================================ */
  var snakeGame = {
    title: '贪吃蛇', dims: [360, 360], props: ['shield'],
    help: '滑动屏幕或点方向键控制小蛇吃果子，每吃一个变长一点、速度更快；护盾可以救命一次。',
    create: function (canvas) {
      var W = 360, H = 360, COLS = 18, ROWS = 18, CELL = 20;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var snake = [], dir = { x: 1, y: 0 }, queue = [], food = null, score = 0;
      var started = false, over = false, paused = false, invincible = 0;
      var rafId = 0, running = false, lastTs = 0, acc = 0, down = null, eats = 0, particles = [];
      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-dpad4"><button class="g-ctlbtn" data-sdir="left">←</button><button class="g-ctlbtn" data-sdir="up">↑</button><button class="g-ctlbtn" data-sdir="down">↓</button><button class="g-ctlbtn" data-sdir="right">→</button></div>';

      function interval() { return Math.max(82, 190 - (snake.length - 3) * 3.6); }
      function updateHud() { setHud(score, '长度 ' + snake.length + ' · 速度 ' + (1 + Math.floor(eats / 5)) + ' · 最高 ' + bestScore('snake')); }
      function placeFood() {
        var free = [];
        for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
          var hit = false;
          for (var i = 0; i < snake.length; i++) if (snake[i].x === c && snake[i].y === r) { hit = true; break; }
          if (!hit) free.push([c, r]);
        }
        if (!free.length) { endGame(true); return; }
        var p = free[Math.floor(Math.random() * free.length)];
        food = { x: p[0], y: p[1], gold: Math.random() < 0.15 };
      }
      function resetSnake() {
        snake = [{ x: 6, y: 9 }, { x: 5, y: 9 }, { x: 4, y: 9 }];
        dir = { x: 1, y: 0 }; queue = []; invincible = 0; acc = 0;
      }
      function setDir(nx, ny) {
        var last = queue.length ? queue[queue.length - 1] : dir;
        if (last.x === -nx && last.y === -ny) return;
        if (last.x === nx && last.y === ny) return;
        if (queue.length < 2) queue.push({ x: nx, y: ny });
      }
      function step() {
        if (queue.length) dir = queue.shift();
        var head = snake[0];
        var nx = head.x + dir.x, ny = head.y + dir.y;
        var hitWall = nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS;
        var hitSelf = false;
        for (var i = 0; i < snake.length - 1; i++) if (snake[i].x === nx && snake[i].y === ny) { hitSelf = true; break; }
        if ((hitWall || hitSelf) && invincible <= 0) {
          if (state.props.shield > 0) {
            LCGame._consumeProp('shield');
            resetSnake(); invincible = 1600;
            toast('🛡️ 护盾救了你一次，从头再来！');
            updateHud(); return;
          }
          endGame(false); return;
        }
        if (hitWall || hitSelf) return;
        snake.unshift({ x: nx, y: ny });
        var ate = false;
        if (food && nx === food.x && ny === food.y) {
          ate = true; eats++;
          score += food.gold ? 30 : 10;
          beep(food.gold ? 920 : 660, 0.08, 'triangle', 0.05);
          for (var k = 0; k < 8; k++) particles.push({ x: (nx + 0.5) * CELL, y: (ny + 0.5) * CELL, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, life: 16, color: food.gold ? '#ffd75a' : '#ff6b6b' });
          placeFood();
        }
        if (!ate) snake.pop();
        updateHud();
      }
      function endGame(win) {
        over = true; stopLoop();
        addScore('snake', score);
        beep(170, 0.3, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐍</div><h3>' + (win ? '通关啦！' : '游戏结束') + ' · ' + score + ' 分</h3><p>长度 ' + snake.length + ' 节 · 吃了 ' + eats + ' 个果子<br>最高分：' + bestScore('snake') + '</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再来一局</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        var ms = Math.min(80, ts - lastTs); lastTs = ts;
        if (started && !over && !paused) {
          if (invincible > 0) invincible = Math.max(0, invincible - ms);
          acc += ms;
          var iv = interval();
          while (acc >= iv && !over) { acc -= iv; step(); }
          for (var k = particles.length - 1; k >= 0; k--) {
            var p = particles[k]; p.x += p.vx; p.y += p.vy; p.life--; if (p.life <= 0) particles.splice(k, 1);
          }
        }
        draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }
      function drawStarPath(cx, cy, outer, inner, points) {
        ctx.beginPath();
        for (var i = 0; i < points * 2; i++) {
          var rad = i % 2 === 0 ? outer : inner;
          var a = -Math.PI / 2 + i * Math.PI / points;
          var px = cx + Math.cos(a) * rad, py = cy + Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      function draw() {
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#102a2b'); bg.addColorStop(1, '#0b2024');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? 'rgba(255,255,255,.028)' : 'rgba(255,255,255,.012)';
          ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
        }
        ctx.strokeStyle = 'rgba(120,210,170,.18)'; ctx.lineWidth = 2; rr(ctx, 1, 1, W - 2, H - 2, 8); ctx.stroke();
        if (food) {
          var fx = (food.x + 0.5) * CELL, fy = (food.y + 0.5) * CELL, now = performance.now();
          var pulse = 1 + 0.08 * Math.sin(now * 0.006);
          ctx.save(); ctx.translate(fx, fy); ctx.scale(pulse, pulse);
          if (food.gold) {
            drawStarPath(0, 0, 9.5, 4.2, 5); ctx.fillStyle = '#ffd449'; ctx.fill();
            ctx.fillStyle = '#fff2a8'; ctx.beginPath(); ctx.arc(-3, -3, 1.8, 0, 6.283); ctx.fill();
          } else {
            ctx.fillStyle = '#ff5d68'; ctx.beginPath(); ctx.arc(0, 1.5, 8, 0, 6.283); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.beginPath(); ctx.ellipse(-3, -1.5, 2.4, 1.5, -0.5, 0, 6.283); ctx.fill();
            ctx.fillStyle = '#5ecb63'; ctx.beginPath(); ctx.ellipse(2.5, -8, 5, 2.4, -0.6, 0, 6.283); ctx.fill();
          }
          ctx.restore();
        }
        for (var i = snake.length - 1; i >= 0; i--) {
          var s = snake[i], x = s.x * CELL, y = s.y * CELL, t = i / Math.max(1, snake.length - 1);
          var c1 = i === 0 ? '#9cf07e' : (t < 0.5 ? '#5fd46f' : '#3da65c');
          var c2 = i === 0 ? '#4fbd55' : (t < 0.5 ? '#2e9e4f' : '#237d43');
          var g = ctx.createLinearGradient(x, y, x, y + CELL);
          g.addColorStop(0, c1); g.addColorStop(1, c2);
          ctx.fillStyle = g;
          var pad = i === 0 ? 1.5 : 2.5;
          rr(ctx, x + pad, y + pad, CELL - pad * 2, CELL - pad * 2, i === 0 ? 7 : 6); ctx.fill();
          if (i === 0) {
            var ex = dir.x, ey = dir.y;
            var e1x, e1y, e2x, e2y;
            if (Math.abs(ex) > 0) { e1x = e2x = x + CELL / 2 + ex * 4; e1y = y + CELL / 2 - 3.5; e2y = y + CELL / 2 + 3.5; }
            else { e1x = x + CELL / 2 - 3.5; e2x = x + CELL / 2 + 3.5; e1y = e2y = y + CELL / 2 + ey * 4; }
            ctx.fillStyle = '#fff';
            ctx.beginPath(); ctx.arc(e1x, e1y, 3.1, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(e2x, e2y, 3.1, 0, 6.283); ctx.fill();
            ctx.fillStyle = '#102024';
            ctx.beginPath(); ctx.arc(e1x + ex * 1.2, e1y + ey * 1.2, 1.5, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(e2x + ex * 1.2, e2y + ey * 1.2, 1.5, 0, 6.283); ctx.fill();
          }
        }
        if (invincible > 0 && Math.floor(invincible / 120) % 2 === 0) {
          ctx.strokeStyle = 'rgba(120,200,255,.8)'; ctx.lineWidth = 3;
          rr(ctx, snake[0].x * CELL + 1, snake[0].y * CELL + 1, CELL - 2, CELL - 2, 8); ctx.stroke();
        }
        for (var k = particles.length - 1; k >= 0; k--) {
          var pt = particles[k];
          ctx.globalAlpha = Math.max(0, pt.life / 16); ctx.fillStyle = pt.color;
          ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.2, 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      canvas.addEventListener('pointerdown', function (e) {
        if (!started || over || paused) return;
        e.preventDefault(); down = { x: e.clientX, y: e.clientY };
      });
      canvas.addEventListener('pointerup', function (e) {
        if (!down) return;
        var d = down; down = null;
        var dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return;
        if (Math.abs(dx) > Math.abs(dy)) setDir(dx > 0 ? 1 : -1, 0); else setDir(0, dy > 0 ? 1 : -1);
      });
      canvas.addEventListener('pointercancel', function () { down = null; });
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });
      Array.prototype.forEach.call(document.querySelectorAll('.g-dpad4 .g-ctlbtn'), function (btn) {
        btn.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          var d = btn.getAttribute('data-sdir');
          if (d === 'left') setDir(-1, 0); else if (d === 'right') setDir(1, 0); else if (d === 'up') setDir(0, -1); else setDir(0, 1);
          beep(320, 0.025, 'square', 0.02);
        });
      });
      function startRun() {
        hideOverlay(); snake = []; resetSnake(); score = 0; eats = 0; particles = []; dir = { x: 1, y: 0 }; queue = [];
        started = true; over = false; paused = false; invincible = 0; acc = 0;
        placeFood(); updateHud(); startLoop(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        snake = []; resetSnake(); placeFood(); updateHud(); draw();
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐍</div><h3>贪吃蛇</h3><p>吃果子不断变长，速度也会越来越快。<br>撞墙或咬到自己就结束，有护盾时能自动救一次。</p><div class="g-ovtips">👆 在画布上滑动，或点下方 ← ↑ ↓ → 方向键</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
      }
      showIntro();
      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { stopLoop(); },
        useProp: function (name) {
          if (name === 'shield') toast(state.props.shield > 0 ? '护盾会在撞墙或咬到自己时自动挡一次' : '护盾用完了，签到或竹币兑换可以再领');
        },
        key: function (e) {
          if (e.type !== 'keydown') return;
          var k = e.key;
          if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); setDir(-1, 0); }
          else if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); setDir(1, 0); }
          else if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); setDir(0, -1); }
          else if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); setDir(0, 1); }
        }
      };
    }
  };

  var engineEscape = { title: '密室出逃拯救国王', premium: true, props: [], create: function (host) { return window.LCEngineGames ? window.LCEngineGames.mount('escape', host) : { destroy: function () {} }; } };
  var enginePanda = { title: '熊猫爬竹子', premium: true, props: ['shield'], create: function (host) { return window.LCEngineGames ? window.LCEngineGames.mount('panda', host) : { destroy: function () {} }; } };
  var enginePop = { title: '消灭星星', premium: true, props: ['hammer', 'shuffle', 'bomb'], create: function (host) { return window.LCEngineGames ? window.LCEngineGames.mount('popstar', host) : { destroy: function () {} }; } };
  var enginePinball = { title: '三维弹珠·太空军校生', premium: true, props: [], create: function (host) { return window.LCEngineGames ? window.LCEngineGames.mount('pinball', host) : { destroy: function () {} }; } };
  var GAMES = { escape: engineEscape, panda: enginePanda, popstar: enginePop, pinball: enginePinball, tetris: tetrisGame, game2048: game2048, snake: snakeGame };

  /* ---------- 引擎调度与生命周期 ---------- */
  var view = 'hub', activeKey = '', engine = null;

  function destroyEngine() {
    if (engine && engine.destroy) { try { engine.destroy(); } catch (e) {} }
    engine = null;
  }
  function setPlayingClass(on) {
    try { document.body.classList.toggle('g-playing', !!on); } catch (e) {}
  }
  function fitStage() {
    var _cfg = GAMES[view];
    if (_cfg && _cfg.premium) return;
    var st = document.querySelector('.g-stage');
    if (!st || !_cfg) return;
    var dims = GAMES[view].dims || [360, 360];
    var wrap = st.parentElement;
    var maxH = Math.max(240, window.innerHeight - 200);
    var w = Math.min((wrap && wrap.clientWidth) || 360, 420, maxH * dims[0] / dims[1]);
    if (w > 0) {
      st.style.width = w + 'px';
      st.style.height = Math.round(w * dims[1] / dims[0]) + 'px';
    }
  }
  window.addEventListener('resize', function () { if (view !== 'hub') fitStage(); });
  function pageHtml() {
    if (view === 'hub') return hubHtml();
    return shellHtml(view);
  }
  function afterRender() {
    if (view === 'hub') { setPlayingClass(false); destroyEngine(); return; }
    var cfg = GAMES[view];
    if (!cfg) return;
    var canvas = document.getElementById(cfg.premium ? 'gLayaHost' : 'gCanvas');
    if (!canvas) return;
    destroyEngine();
    activeKey = view;
    setPlayingClass(true);
    if (!cfg.premium) fitStage();
    try {
      engine = cfg.create(canvas);
      renderPropBar(view);
    } catch (err) {
      showOverlay('<div class="g-ovcard"><h3>游戏加载失败</h3><p>' + escH(err && err.message || '未知错误') + '</p><button class="btn primary" id="gStartBtn">返回大厅</button></div>');
      bindTap('gStartBtn', function () { LCGame.exitGame(); });
    }
    var pb = document.getElementById('gPauseBtn');
    if (pb) pb.onclick = function () { LCGame.togglePause(); };
    var sb = document.getElementById('gSoundBtn');
    if (sb) sb.onclick = function () {
      state.sound = !state.sound; saveState();
      sb.textContent = state.sound ? '🔊' : '🔇';
      try { if (engine && engine.setSound) engine.setSound(state.sound); } catch (e) {}
      toast(state.sound ? '音效已开启' : '音效已关闭');
    };
    updatePauseBtn();
    window.scrollTo(0, 0);
  }
  function updatePauseBtn() {
    var pb = document.getElementById('gPauseBtn');
    if (!pb) return;
    pb.textContent = (engine && engine.isPaused && engine.isPaused()) ? '▶' : '⏸';
  }
  function togglePause() {
    if (!engine || !engine.canPause || !engine.canPause()) return;
    if (!engine.isPaused()) {
      engine.pause();
      showOverlay('<div class="g-ovcard"><div class="g-ovemoji">⏸</div><h3>已暂停</h3><p>休息一下，点下面继续。</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" onclick="LCGame.resume()">继续游戏</button><button class="btn" onclick="LCGame.exitGame()">返回大厅</button></div></div>');
    } else {
      engine.resume(); hideOverlay();
    }
    updatePauseBtn();
  }
  function resume() {
    if (!engine) return;
    hideOverlay(); engine.resume(); updatePauseBtn();
  }
  function onHide() {
    destroyEngine();
    view = 'hub'; activeKey = '';
    setPlayingClass(false);
  }
  function openHub() {
    destroyEngine();
    view = 'hub'; activeKey = '';
    setPlayingClass(false);
    try { render(); } catch (e) {}
  }
  function enterHub() { view = 'hub'; activeKey = ''; setPlayingClass(false); }
  function start(key) {
    if (!GAMES[key]) return;
    // 三维弹珠：原版 3D Pinball（Space Cadet Pinball 官方安卓移植·汉化）是原生 SDL 界面，不在网页里跑，交给安卓端打开
    if (key === 'pinball' && window.LabCoreBridge && window.LabCoreBridge.openPinball) {
      try { window.LabCoreBridge.openPinball(); return; } catch (e) {}
    }
    destroyEngine();
    view = key; activeKey = key;
    try { render(); window.scrollTo(0, 0); } catch (e) {}
  }
  function exitGame() { openHub(); }
  function consumeProp(k) {
    if ((state.props[k] || 0) <= 0) return false;
    state.props[k]--; saveState(); refreshPropCounts();
    return true;
  }

  function doCheckin() {
    var today = dateKey(), yesterday = yesterdayKey();
    if (state.checkin.last === today) { toast('今天已经签过到啦，明天再来'); return; }
    var newStreak = state.checkin.last === yesterday ? (state.checkin.streak || 0) + 1 : 1;
    var idx = (newStreak - 1) % 7;
    var r = CHECKIN_REWARDS[idx];
    state.checkin.last = today; state.checkin.streak = newStreak;
    state.coins += r.coins;
    if (r.prop) state.props[r.prop] = (state.props[r.prop] || 0) + r.n;
    saveState();
    try { render(); } catch (e) {}
    toast('签到成功！获得 ' + r.name + '（连续 ' + newStreak + ' 天）');
    beep(700, 0.1, 'sine', 0.05); setTimeout(function () { beep(940, 0.12, 'sine', 0.05); }, 90);
  }
  function buyProp(k) {
    if (!PROP_NAMES[k]) return;
    if (state.coins < PROP_COST) { toast('竹币不够，签到攒一攒再来'); return; }
    state.coins -= PROP_COST; state.props[k] = (state.props[k] || 0) + 1;
    saveState(); try { render(); } catch (e) {}
    toast('兑换成功：' + PROP_NAMES[k] + ' ×1，剩 ' + state.coins + ' 竹币');
    beep(620, 0.08, 'sine', 0.04);
  }
  function useProp(name) {
    if (!engine || !engine.useProp) return;
    if (engine.isPaused && engine.isPaused()) { toast('先点继续游戏再用道具'); return; }
    engine.useProp(name);
  }
  function setLbTab(k) {
    if (GAME_KEYS.indexOf(k) < 0) return;
    lbTab = k; try { render(); } catch (e) {}
  }
  function handleBack() {
    if (view !== 'hub') {
      // 暂停浮层优先：返回键先恢复游戏（与 "继续游戏" 一致）
      if (engine && engine.isPaused && engine.isPaused()) { resume(); return true; }
      // 引擎内部可消费返回键（如密室出逃：结算弹窗→关弹窗→回游戏主界面），消费不了才退回大厅
      if (engine && engine.handleBack && engine.handleBack()) return true;
      openHub(); return true;
    }
    try { go('home'); } catch (e) {}
    return true;
  }
  function onKey(e) { if (activeKey && engine && engine.key) engine.key(e); }
  // 供 iframe 内结算/开场卡片上的内联按钮调用（onclick="LCGame.engineCmd('popStart')"）
  function engineCmd(name, arg) { if (engine && engine.cmd) { try { engine.cmd(name, arg); } catch (e) {} } }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);

  window.LCGame = {
    pageHtml: pageHtml, afterRender: afterRender, onHide: onHide, enterHub: enterHub, openHub: openHub,
    start: start, exitGame: exitGame, togglePause: togglePause, resume: resume, updatePauseBtn: updatePauseBtn,
    checkin: doCheckin, buyProp: buyProp, useProp: useProp, setLbTab: setLbTab, handleBack: handleBack,
    _consumeProp: consumeProp, _state: function () { return state; }, _view: function () { return view; },
    _toast: toast, _addScore: addScore, _setPropActive: setPropActive, _clearPropActive: clearPropActive,
    _engine: function () { return engine; }, _best: bestScore, engineCmd: engineCmd
  };

  /* ---------- 样式 ---------- */
  var css = document.createElement('style');
  css.id = 'lcGameCss';
  css.textContent = [
    'body.g-playing .top,body.g-playing .mobilebar{display:none!important}',
    'body.g-playing .shell{grid-template-columns:1fr!important}',
    'body.g-playing .side{display:none!important}',
    'body.g-playing .content{max-width:none!important;padding:8px 10px calc(10px + env(safe-area-inset-bottom))!important}',
    '.g-hub{display:flex;flex-direction:column;gap:14px;max-width:920px;margin:0 auto}',
    '.g-checkin{padding:14px 15px}',
    '.g-ck-head{display:flex;justify-content:space-between;gap:10px;align-items:center}',
    '.g-ck-head h3{margin:0 0 2px;font-size:16px}.g-ck-head p{margin:0;font-size:11px}',
    '.g-coin{background:#fff8e6;border:1px solid #f5e2b0;border-radius:12px;padding:5px 11px;text-align:center;white-space:nowrap;color:#9a6a10;display:flex;align-items:center;gap:5px}',
    '.g-coin b{font-size:17px}.g-coin small{font-size:10px}',
    '.g-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;margin-top:11px}',
    '.g-day{border:1px solid var(--line);border-radius:9px;padding:5px 2px;text-align:center;background:#fafcfe;min-width:0}',
    '.g-day b{display:block;font-size:9px;color:#7c8b9d;font-weight:600}.g-day span{display:block;font-size:18px;line-height:1.35}.g-day small{display:block;font-size:9px;color:#8c99a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.g-day.current{border-color:#7eb7ea;background:#eef7ff}.g-day.done{border-color:#78c79d;background:#effbf4}',
    '.g-ck-action{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}',
    '.g-ck-today{font-size:12px;color:#42566b}.g-checked{background:#eef8f1;color:#1b7c53;border-color:#b7e3ca}',
    '.g-shop-title{font-size:11px;font-weight:700;color:#43566a;margin:11px 0 7px}.g-shop-title span{font-weight:400;color:#8a97a6}',
    '.g-shoprow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}',
    '.g-shopbtn{border:1px solid var(--line);background:#fbfdff;border-radius:9px;padding:6px 3px;font:600 12px inherit;color:#33475b;cursor:pointer;line-height:1.35;min-width:0;display:flex;flex-direction:column;align-items:center;gap:1px}',
    '.g-shopbtn b{font-weight:600;font-size:11px}.g-shopbtn em{font-style:normal;color:#1d69ac;font-size:11px}.g-shopbtn small{font-weight:400;font-size:9px;color:#8a97a6}',
    '.g-section-head{display:flex;justify-content:space-between;align-items:baseline;margin-top:2px}.g-section-head h3{margin:0;font-size:15px}.g-section-head span{font-size:11px}',
    '.g-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.g-card{position:relative;background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px;box-shadow:0 6px 18px rgba(20,45,75,.06);cursor:pointer;transition:.15s;overflow:hidden;min-width:0;border-top:3px solid var(--tone,var(--blue))}',
    '.g-card:active{transform:scale(.985)}',
    '.g-card-ico{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;font-size:25px;background:#f3f7fb;margin-bottom:8px}',
    '.g-card-main{display:flex;align-items:center;gap:5px;flex-wrap:wrap}.g-card-name{font-size:15px;font-weight:800}',
    '.g-card-tag{font-size:9px;color:#2c7a58;background:#eaf8f0;border-radius:5px;padding:1px 5px;white-space:nowrap}',
    '.g-card p{margin:5px 0 8px;font-size:11px;color:#66788a;line-height:1.55;min-height:34px}',
    '.g-card-foot{display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#7b8998}.g-card-foot strong{color:#1d69ac;font-size:13px}.g-playbtn{color:#2c78bd;font-weight:700;font-size:12px}',
    '.g-board{padding:14px 15px}',
    '.g-board-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}.g-board-head h3{margin:0;font-size:15px}.g-board-head span{font-size:11px}',
    '.g-lbtabs{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:9px 0 6px;padding-bottom:2px}',
    '.g-lbtabs .tab{white-space:nowrap;flex:0 0 auto}',
    '.g-lb-row{display:flex;align-items:center;gap:9px;padding:8px 6px;border-bottom:1px solid #eef2f6;font-size:13px}',
    '.g-lb-row:last-child{border-bottom:0}.g-lb-row.me{background:#f1f8ff;border-radius:8px}',
    '.g-rank{width:26px;text-align:center;font-weight:700;color:#6c7d90}.g-lb-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.g-lb-date{font-size:10px;color:#98a5b3}.g-lb-score{color:#1d69ac;font-size:15px}',
    '.g-lb-empty{text-align:center;color:#8c99a8;font-size:12px;padding:20px 8px}',
    '.g-page-escape .g-pscore{display:none!important}',
    '.g-page-escape .g-pbottom{display:none!important}',
    '.g-page-escape .g-ptop{background:rgba(4,7,22,.55)}',
    '.g-page-pinball .g-pscore{display:none!important}',
    '.g-page-pinball .g-pbottom{display:none!important}',
    '.g-page-pinball .g-ptop{background:rgba(4,7,22,.55)}',
    '.g-page{max-width:430px;margin:0 auto;display:flex;flex-direction:column;gap:8px;align-items:stretch}',
    '.g-topbar{display:flex;align-items:center;gap:7px;justify-content:space-between;height:40px}',
    '.g-backbtn{flex:0 0 auto;padding:7px 9px!important;border-radius:10px!important}',
    '.g-tbox{flex:1;min-width:0;line-height:1.2}',
    '.g-title{font-weight:800;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.g-sub{font-size:10px;color:#6e7f92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}',
    '.g-topright{display:flex;align-items:center;gap:5px;flex:0 0 auto}',
    '.g-score{font-size:11px;color:#526578;white-space:nowrap}.g-score b{color:#1d69ac;font-size:15px}',
    '.g-iconbtn{border:1px solid var(--line);background:#fff;border-radius:9px;width:32px;height:32px;font-size:14px;cursor:pointer;padding:0;display:grid;place-items:center}',
    '.g-stagewrap{display:flex;justify-content:center}',
    '.g-stage{position:relative;border-radius:16px;overflow:hidden;box-shadow:0 10px 26px rgba(18,52,76,.16);background:#e8f4ec;width:100%;max-width:420px}',
    '.g-stage canvas{display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.g-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(10,30,40,.46);backdrop-filter:blur(2px);opacity:0;pointer-events:none;transition:opacity .15s}',
    '.g-overlay.show{opacity:1;pointer-events:auto}',
    '.g-ovcard{background:rgba(255,255,255,.98);border-radius:16px;padding:16px 14px;text-align:center;max-width:315px;width:100%;box-shadow:0 12px 30px rgba(0,0,0,.18);max-height:100%;overflow:auto}',
    '.g-ovemoji{font-size:36px;line-height:1.2}.g-ovcard h3{margin:4px 0 6px;font-size:17px}.g-ovcard p{margin:0 0 10px;font-size:12px;color:#5c6e80;line-height:1.7}',
    '.g-ovtips{font-size:11px;color:#6f8194;background:#f3f7fb;border-radius:8px;padding:8px 9px;margin-bottom:11px;line-height:1.6}',
    '.g-bigbtn{width:100%;padding:12px;font-size:14px}.g-ovbtns{display:flex;flex-direction:column;gap:8px}',
    '.g-props{display:flex;gap:7px;justify-content:center;flex-wrap:wrap;min-height:36px}',
    '.g-propbtn{display:flex;align-items:center;gap:5px;border:1px solid var(--line);background:#fff;border-radius:10px;padding:6px 9px;font:600 12px inherit;color:#31465a;cursor:pointer;line-height:1.3}',
    '.g-propbtn em{font-style:normal;color:#1d69ac}.g-propbtn small{font-weight:400;font-size:9px;color:#8c99a8}',
    '.g-propbtn.active{border-color:#4b9be0;background:#eef7ff;box-shadow:0 0 0 2px #d9ecff}',
    '.g-controls{display:flex;justify-content:center}',
    '.g-twobtn{display:grid;grid-template-columns:1fr 1fr;gap:9px;width:100%;max-width:420px}',
    '.g-bigctrl{border:0;border-radius:13px;padding:13px 0;font:700 15px inherit;color:#fff;background:linear-gradient(135deg,#3a9bd8,#2c7ec0);cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;box-shadow:0 4px 12px rgba(40,120,190,.24)}',
    '.g-bigctrl:active{transform:scale(.985);filter:brightness(.94)}',
    '.g-hintbar{font-size:11px;color:#5d7183;background:#f1f7f4;border-radius:8px;padding:8px 12px;text-align:center}',
    '.g-dpad{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;width:100%;max-width:420px}',
    '.g-dpad4{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;width:100%;max-width:420px}',
    '.g-ctlbtn{border:1px solid #d5e2ee;background:#fff;border-radius:11px;padding:10px 0;font-size:17px;font-weight:700;color:#23527c;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;min-height:44px}',
    '.g-ctlbtn:active{background:#e8f3fd;transform:scale(.97)}',
    '.g-help{font-size:10px;color:#7d8b9a;text-align:center;line-height:1.5;padding:0 6px}',
    '@media(max-height:820px){.g-help{display:none}}',
    '@media(max-width:420px){.g-propbtn small{display:none}.g-card{padding:11px}.g-card p{font-size:10.5px;min-height:32px}}',
    '@media(min-width:700px){.g-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}'
  ].join('\n');
  document.head.appendChild(css);
})();