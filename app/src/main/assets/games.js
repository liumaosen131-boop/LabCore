/* 森的计算器 · 小游戏模块（离线独立，数据只存本机 lc_games_v1） */
(function () {
  'use strict';

  var STORE = 'lc_games_v1';
  var VIEW_W = 360;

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
  var GAME_NAMES = { panda: '熊猫爬竹', match: '竹笋消消乐', tetris: '方块叠叠乐' };
  var GAME_ICONS = { panda: '🐼', match: '🎋', tetris: '🧱' };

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
      lb: { panda: [], match: [], tetris: [] },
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
      if (raw.lb && typeof raw.lb === 'object') {
        ['panda', 'match', 'tetris'].forEach(function (k) {
          if (Array.isArray(raw.lb[k])) {
            s.lb[k] = raw.lb[k].filter(function (x) { return x && typeof x.score === 'number'; })
              .map(function (x) { return { name: String(x.name || '同事'), score: Math.max(0, Math.floor(x.score)), t: Number(x.t) || 0 }; })
              .sort(function (a, b) { return b.score - a.score; }).slice(0, 10);
          }
        });
      }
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

  /* ---------- 音效（WebAudio 轻量合成，可关闭） ---------- */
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

  /* ---------- 通用界面片段 ---------- */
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
    var el = document.getElementById('propBtn_' + name);
    if (el) el.classList.toggle('active', !!on);
  }
  function renderPropBar(key, engine) {
    var bar = document.getElementById('gProps');
    if (!bar) return;
    var list = key === 'panda' ? ['shield'] : (key === 'match' ? ['hammer', 'shuffle'] : ['bomb']);
    var icons = { shield: '🛡️', hammer: '🔨', shuffle: '🔄', bomb: '💣' };
    var tips = {
      shield: '掉下去时自动救一次',
      hammer: '点一下选中，再点格子消除',
      shuffle: '打乱棋盘，重新找连消',
      bomb: '清掉底部两行，直接加分'
    };
    bar.innerHTML = list.map(function (k) {
      return '<button class="g-propbtn" id="propBtn_' + k + '" onclick="LCGame.useProp(\'' + k + '\')">' +
        '<span>' + icons[k] + ' ' + PROP_NAMES[k] + '</span>' +
        '<em id="propCount_' + k + '">×' + (state.props[k] || 0) + '</em>' +
        '<small>' + tips[k] + '</small></button>';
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
      chips += '<div class="' + cls + '"><b>第' + (i + 1) + '天</b><span>' + r.icon + '</span><small>' + escH(r.name.replace(/^大奖：/, '')) + '</small></div>';
    }
    var propBtns = ['shield', 'hammer', 'shuffle', 'bomb'].map(function (k) {
      var icons = { shield: '🛡️', hammer: '🔨', shuffle: '🔄', bomb: '💣' };
      return '<button class="g-shopbtn" onclick="LCGame.buyProp(\'' + k + '\')">' + icons[k] + ' ' + PROP_NAMES[k] + ' <em>×' + state.props[k] + '</em><small>' + PROP_COST + '竹币</small></button>';
    }).join('');
    return '<div class="card g-checkin">' +
      '<div class="g-ck-head"><div><h3>每日签到</h3><p class="muted">每天来点一下，领竹币和实用小道具，连签第 7 天有大奖。</p></div>' +
      '<div class="g-coin">🪙 <b>' + state.coins + '</b><small>竹币</small></div></div>' +
      '<div class="g-days">' + chips + '</div>' +
      '<div class="g-ck-action"><div class="g-ck-today">' + (checked ? '今日已签到 · 已连续 ' + streak + ' 天' : '今日可领：<b>' + escH(todayReward.name) + '</b>') + '</div>' +
      (checked ? '<button class="btn g-checked" disabled>✓ 今日已签到</button>' : '<button class="btn primary" onclick="LCGame.checkin()">今日签到</button>') + '</div>' +
      '<div class="g-shop"><div class="g-shop-title">竹币兑换道具 <span>（剩 ' + state.coins + ' 竹币）</span></div><div class="g-shoprow">' + propBtns + '</div></div>' +
      '</div>';
  }

  function gameCardHtml(key, desc, tag) {
    var best = bestScore(key);
    return '<div class="g-card g-card-' + key + '" onclick="LCGame.start(\'' + key + '\')">' +
      '<div class="g-card-ico">' + GAME_ICONS[key] + '</div>' +
      '<div class="g-card-body"><div class="g-card-top"><b>' + GAME_NAMES[key] + '</b><span>' + tag + '</span></div>' +
      '<p>' + desc + '</p><div class="g-card-foot"><span>最高分 <strong>' + best + '</strong></span><span class="g-playbtn">开始玩 ›</span></div></div></div>';
  }

  function leaderboardHtml() {
    var tabs = ['panda', 'match', 'tetris'].map(function (k) {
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
    return '<div class="card g-board"><div class="g-board-head"><h3>排行榜</h3><span class="muted">本机成绩记录 · 每个游戏前 8 名</span></div>' +
      '<div class="tabs g-lbtabs">' + tabs + '</div>' + '<div class="g-lb-list">' + rows + '</div></div>';
  }

  function hubHtml() {
    var h = head('小游戏', '化验室工作台里的小放松：熊猫爬竹、消消乐、俄罗斯方块；每日签到领竹币和道具，成绩记在本机排行榜。', '');
    h += '<div class="g-hub">' + checkinCardHtml();
    h += '<div class="g-cards">' +
      gameCardHtml('panda', '踩着竹段一直往上跳，越高越难；金色竹笋 +15 分，护盾能救命一次。', '跳跃挑战') +
      gameCardHtml('match', '7×7 竹笋图标，三个连成一线就消除，60 秒内尽量多连消；锤子和洗牌帮你解围。', '60 秒限时') +
      gameCardHtml('tetris', '经典 10×20 俄罗斯方块，有下一块预览、幽灵落点和炸弹道具。', '经典耐玩') +
      '</div>' + leaderboardHtml() + '</div>';
    return h;
  }

  function shellHtml(key) {
    var cfg = GAMES[key];
    return '<div class="g-page">' +
      '<div class="g-topbar"><button class="btn small" onclick="LCGame.exitGame()">‹ 大厅</button>' +
      '<div class="g-title">' + GAME_ICONS[key] + ' ' + cfg.title + '</div>' +
      '<div class="g-topright"><span class="g-stat" id="gStat"></span><span class="g-score">得分 <b id="gScore">0</b></span>' +
      '<button class="g-iconbtn" id="gPauseBtn" title="暂停">⏸</button>' +
      '<button class="g-iconbtn" id="gSoundBtn" title="音效">' + (state.sound ? '🔊' : '🔇') + '</button></div></div>' +
      '<div class="g-stagewrap"><div class="g-stage ' + cfg.stageClass + '"><canvas id="gCanvas"></canvas><div class="g-overlay" id="gOverlay"></div></div></div>' +
      '<div class="g-props" id="gProps"></div>' +
      '<div class="g-controls" id="gControls"></div>' +
      '<div class="g-help">' + cfg.help + '</div>' +
      '</div>';
  }

  /* ============================================================
     游戏 1：熊猫爬竹（Doodle 风格向上跳）
     ============================================================ */
  var pandaGame = {
    title: '熊猫爬竹', stageClass: 'panda',
    help: '点画布左/右半边或下方按钮控制熊猫左右移动；踩到竹段自动弹起，竹笋加 15 分，越高越难。',
    create: function (canvas) {
      var W = 360, H = 560;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var rafId = 0, running = false, started = false, over = false, paused = false;
      var lastTs = 0, camY = 0, score = 0, bonus = 0, shieldFlash = 0;
      var platforms = [], particles = [], clouds = [], p = null, genTop = 0;
      var keys = { left: false, right: false }, ptrDir = 0;
      var generated = 0;

      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-twobtn"><button id="gLeft" class="g-bigctrl">◀ 左跳</button><button id="gRight" class="g-bigctrl">右跳 ▶</button></div>';
      function bindHold(el, on, off) {
        if (!el) return;
        var t = null;
        var down = function (e) { e.preventDefault(); on(); };
        var up = function (e) { e.preventDefault(); off(); };
        el.addEventListener('pointerdown', down);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointerleave', up);
        el.addEventListener('pointercancel', up);
        el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      }
      bindHold(document.getElementById('gLeft'), function () { keys.left = true; }, function () { keys.left = false; });
      bindHold(document.getElementById('gRight'), function () { keys.right = true; }, function () { keys.right = false; });

      for (var ci = 0; ci < 5; ci++) clouds.push({ x: Math.random() * W, y: 40 + Math.random() * 260, s: 0.7 + Math.random() * 0.8, v: 0.06 + Math.random() * 0.08 });

      function initParticles() {
        particles = [];
        for (var i = 0; i < 18; i++) particles.push({ x: Math.random() * W, y: Math.random() * H, r: 1 + Math.random() * 2, v: 0.15 + Math.random() * 0.35, a: 0.15 + Math.random() * 0.25 });
      }
      initParticles();

      function gapFor() {
        var climbed = Math.max(0, -genTop);
        var base = 66 + Math.min(26, climbed / 60);
        return base + Math.random() * 18;
      }
      function addPlatform(y) {
        var climbed = Math.max(0, -y);
        var w = 86 - Math.min(28, climbed / 110) + Math.random() * 10;
        w = Math.max(52, Math.min(92, w));
        var x = 12 + Math.random() * (W - w - 24);
        var moving = climbed > 700 && Math.random() < 0.24;
        var plat = {
          x: x, baseX: x, y: y, w: w,
          moving: moving, range: 26 + Math.random() * 26, speed: 0.010 + Math.random() * 0.012, phase: Math.random() * 6.28,
          hasShoot: Math.random() < 0.14 && climbed > 160
        };
        platforms.push(plat);
        return plat;
      }
      function reset() {
        camY = 0; score = 0; bonus = 0; shieldFlash = 0; started = true; over = false; paused = false;
        platforms = []; generated = 0;
        p = { x: W / 2 - 19, y: H - 150, w: 38, h: 42, vx: 0, vy: -8, dir: 1, blink: 0 };
        platforms.push({ x: W / 2 - 56, baseX: W / 2 - 56, y: H - 70, w: 112, moving: false, range: 0, speed: 0, phase: 0, hasShoot: false });
        genTop = H - 70;
        while (genTop > -80) { genTop -= gapFor(); addPlatform(genTop); }
        setHud(0, '最高 ' + bestScore('panda'));
      }
      function jumpOff() {
        running = true; lastTs = performance.now();
        if (!rafId) rafId = requestAnimationFrame(frame);
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        var ms = Math.min(42, ts - lastTs); lastTs = ts;
        update(ms);
        draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function update(ms) {
        var dt = ms / 16.6667;
        if (!started || over || paused) return;
        if (shieldFlash > 0) shieldFlash = Math.max(0, shieldFlash - dt);
        // 输入方向
        var dir = 0;
        if (keys.left) dir -= 1;
        if (keys.right) dir += 1;
        if (ptrDir) dir = ptrDir;
        if (dir) p.dir = dir;
        p.vx += dir * 0.9 * dt;
        p.vx *= Math.pow(0.86, dt);
        p.vx = clamp(p.vx, -5.4, 5.4);
        p.x += p.vx * dt;
        if (p.x < -p.w) p.x = W - 4;
        if (p.x > W - 4) p.x = -p.w;
        p.vy += 0.42 * dt;
        if (p.vy > 12) p.vy = 12;
        var prevBottom = p.y + p.h;
        p.y += p.vy * dt;
        var bottom = p.y + p.h;
        // 平台移动
        for (var i = 0; i < platforms.length; i++) {
          var pl = platforms[i];
          if (pl.moving) pl.x = pl.baseX + Math.sin(performance.now() * pl.speed + pl.phase) * pl.range;
        }
        // 只有下落才踩平台
        if (p.vy > 0) {
          for (var j = 0; j < platforms.length; j++) {
            var q = platforms[j];
            if (prevBottom <= q.y + 8 && bottom >= q.y && p.x + p.w - 4 > q.x && p.x + 4 < q.x + q.w) {
              p.y = q.y - p.h;
              p.vy = -10.7;
              p.vx *= 0.55;
              beep(520, 0.07, 'sine', 0.05);
              if (q.hasShoot) {
                q.hasShoot = false;
                bonus += 15;
                beep(880, 0.12, 'triangle', 0.06);
                for (var k = 0; k < 8; k++) addBurst(q.x + q.w / 2, q.y, '#e8c84a');
              }
              break;
            }
          }
        }
        // 镜头
        if (p.y < camY + H * 0.40) camY = p.y - H * 0.40;
        var newScore = Math.max(0, Math.floor(-camY / 6)) + bonus;
        if (newScore !== score) { score = newScore; setHud(score, '最高 ' + Math.max(bestScore('panda'), score)); }
        // 生成新平台 & 清理旧平台
        while (genTop > camY - 100) {
          var gap = gapFor();
          genTop -= gap; addPlatform(genTop);
        }
        if (platforms.length > 24) {
          platforms = platforms.filter(function (x) { return x.y < camY + H + 70; });
        }
        // 粒子
        for (var a = 0; a < particles.length; a++) { particles[a].y += particles[a].v * dt; if (particles[a].y > H) particles[a].y = -4; }
        for (var b = particles.length - 1; b >= 0; b--) {
          if (particles[b].burst) {
            particles[b].x += particles[b].vx * dt; particles[b].y += particles[b].vy * dt; particles[b].vy += 0.08 * dt;
            particles[b].life -= dt;
            if (particles[b].life <= 0) particles.splice(b, 1);
          }
        }
        // 掉落判定
        if (p.y - camY > H + 30) {
          if (state.props.shield > 0) {
            state.props.shield -= 1; saveState(); refreshPropCounts();
            shieldFlash = 80;
            p.y = camY + H * 0.55; p.vy = -11; p.vx = 0;
            beep(700, 0.2, 'sine', 0.06);
            toast('🛡️ 护盾触发，救了你一次！');
          } else {
            endGame();
          }
        }
      }
      function addBurst(x, y, color) {
        particles.push({ burst: true, x: x, y: y, vx: (Math.random() - 0.5) * 3.2, vy: -1.5 - Math.random() * 2.2, r: 2 + Math.random() * 2, life: 22 + Math.random() * 12, color: color || '#e8c84a' });
      }
      function endGame() {
        over = true; running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        addScore('panda', score);
        beep(180, 0.3, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐼</div><h3>这次爬到 ' + score + ' 分</h3><p>最高分：' + bestScore('panda') + ' 分</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再玩一次</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function drawBg() {
        var g = ctx.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#dff4e5'); g.addColorStop(0.55, '#f2fbef'); g.addColorStop(1, '#f8f3dc');
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        // 太阳
        ctx.fillStyle = 'rgba(255,241,182,.8)'; ctx.beginPath(); ctx.arc(300, 78, 34, 0, 6.283); ctx.fill();
        // 云
        for (var i = 0; i < clouds.length; i++) {
          var c = clouds[i];
          var cy = ((c.y + camY * 0.08) % (H + 120) + H + 120) % (H + 120) - 60;
          ctx.fillStyle = 'rgba(255,255,255,.78)';
          ctx.beginPath(); ctx.arc(c.x, cy, 24 * c.s, 0, 6.283); ctx.arc(c.x + 24 * c.s, cy + 5, 18 * c.s, 0, 6.283); ctx.arc(c.x - 24 * c.s, cy + 7, 16 * c.s, 0, 6.283); ctx.fill();
        }
        // 远山
        ctx.fillStyle = 'rgba(151,208,169,.35)';
        var hills = [0, 120, 240, 360];
        for (var h = 0; h < hills.length; h++) {
          var hx = hills[h] - ((camY * 0.06) % 120);
          ctx.beginPath(); ctx.arc(hx + 60, H - 20, 120, Math.PI, 0); ctx.fill();
        }
        // 远处竹竿
        ctx.strokeStyle = 'rgba(104,164,108,.25)'; ctx.lineWidth = 6;
        for (var b = 0; b < 5; b++) {
          var bx = 26 + b * 76;
          var off = ((camY * 0.22) % 80 + 80) % 80;
          for (var s = -1; s < H / 80 + 2; s++) {
            var sy = s * 80 + off;
            ctx.beginPath(); ctx.moveTo(bx, sy); ctx.lineTo(bx + 4, sy + 62); ctx.stroke();
          }
        }
        // 漂浮光点
        for (var pi = 0; pi < particles.length; pi++) {
          var pt = particles[pi]; if (pt.burst) continue;
          ctx.fillStyle = 'rgba(255,255,255,' + pt.a + ')'; ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 6.283); ctx.fill();
        }
      }
      function drawPlatform(pl) {
        var x = pl.x, y = pl.y - camY, w = pl.w, h = 16;
        var g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, '#9ad86c'); g.addColorStop(0.5, '#73bd4a'); g.addColorStop(1, '#4b8f30');
        ctx.fillStyle = 'rgba(45,90,40,.15)'; rr(ctx, x + 2, y + 4, w, h, 8); ctx.fill();
        ctx.fillStyle = g; rr(ctx, x, y, w, h, 8); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.36)'; rr(ctx, x + 6, y + 2, w - 12, 4, 2); ctx.fill();
        ctx.fillStyle = '#3f7b27';
        ctx.fillRect(x + 6, y + 2, 2.5, h - 4); ctx.fillRect(x + w - 9, y + 2, 2.5, h - 4);
        if (w > 66) ctx.fillRect(x + w / 2 - 1.2, y + 2, 2.4, h - 4);
        if (pl.hasShoot) {
          ctx.fillStyle = '#e8b93b';
          ctx.beginPath(); ctx.ellipse(x + w / 2, y - 10, 6, 11, 0.15, 0, 6.283); ctx.fill();
          ctx.fillStyle = '#7fbf45';
          ctx.beginPath(); ctx.ellipse(x + w / 2 - 8, y - 14, 9, 4, -0.5, 0, 6.283); ctx.fill();
        }
      }
      function drawPanda(px, py, w, h, vy, flash) {
        var cx = px + w / 2, cy = py + h / 2;
        ctx.save();
        if (flash > 0) { ctx.strokeStyle = 'rgba(90,180,255,' + (0.5 + 0.4 * Math.sin(flash * 0.7)) + ')'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, 30, 0, 6.283); ctx.stroke(); }
        // 影子
        ctx.fillStyle = 'rgba(0,0,0,.08)'; ctx.beginPath(); ctx.ellipse(cx, py + h + 2, 17, 4, 0, 0, 6.283); ctx.fill();
        // 手臂
        ctx.fillStyle = '#20262b';
        var armUp = vy < 0 ? -6 : 2;
        ctx.beginPath(); ctx.ellipse(cx - w * 0.44, cy + 2 + armUp, 7, 10, -0.45, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(cx + w * 0.44, cy + 2 + armUp, 7, 10, 0.45, 0, 6.283); ctx.fill();
        // 脚
        ctx.beginPath(); ctx.ellipse(cx - 10, py + h - 3, 8, 6, 0.2, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(cx + 10, py + h - 3, 8, 6, -0.2, 0, 6.283); ctx.fill();
        // 身体
        ctx.fillStyle = '#fffdf8'; ctx.beginPath(); ctx.ellipse(cx, cy + 4, w * 0.40, h * 0.40, 0, 0, 6.283); ctx.fill();
        // 耳朵
        ctx.fillStyle = '#20262b';
        ctx.beginPath(); ctx.arc(cx - 14, py + 10, 8.5, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + 14, py + 10, 8.5, 0, 6.283); ctx.fill();
        // 头
        ctx.fillStyle = '#fffdf8'; ctx.beginPath(); ctx.ellipse(cx, py + 17, 18, 16, 0, 0, 6.283); ctx.fill();
        // 黑眼圈
        ctx.fillStyle = '#20262b';
        ctx.beginPath(); ctx.ellipse(cx - 7.5, py + 16, 5.4, 7, -0.45, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.ellipse(cx + 7.5, py + 16, 5.4, 7, 0.45, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(cx - 7, py + 15, 1.8, 0, 6.283); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + 7, py + 15, 1.8, 0, 6.283); ctx.fill();
        // 鼻子、嘴、腮红
        ctx.fillStyle = '#20262b'; ctx.beginPath(); ctx.ellipse(cx, py + 22, 3, 2.2, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = '#20262b'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx - 2.5, py + 24.5, 2.5, 0.1, Math.PI - 0.3); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + 2.5, py + 24.5, 2.5, 0.3, Math.PI - 0.1); ctx.stroke();
        ctx.fillStyle = 'rgba(247,170,180,.45)'; ctx.beginPath(); ctx.arc(cx - 13, py + 23, 3, 0, 6.283); ctx.fill(); ctx.beginPath(); ctx.arc(cx + 13, py + 23, 3, 0, 6.283); ctx.fill();
        ctx.restore();
      }
      function draw() {
        drawBg();
        for (var i = 0; i < platforms.length; i++) {
          var py = platforms[i].y - camY;
          if (py > -30 && py < H + 40) drawPlatform(platforms[i]);
        }
        for (var b = 0; b < particles.length; b++) {
          var pt = particles[b]; if (!pt.burst) continue;
          ctx.fillStyle = pt.color; ctx.globalAlpha = Math.max(0, Math.min(1, pt.life / 20));
          ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 6.283); ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (p) drawPanda(p.x, p.y - camY, p.w, p.h, p.vy, shieldFlash);
        // 顶部提示
        if (started && !over) {
          ctx.fillStyle = 'rgba(35,82,58,.55)'; rr(ctx, 12, 12, 92, 26, 13); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = '600 12px sans-serif'; ctx.textBaseline = 'middle';
          ctx.fillText('高度 ' + Math.max(0, Math.floor(-camY / 6)) + ' m', 24, 26);
        }
      }

      canvas.addEventListener('pointerdown', function (e) {
        if (!started || over || paused) return;
        e.preventDefault();
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        var r = canvas.getBoundingClientRect();
        ptrDir = (e.clientX - r.left) < r.width / 2 ? -1 : 1;
      });
      function endPtr(e) { ptrDir = 0; }
      canvas.addEventListener('pointerup', endPtr);
      canvas.addEventListener('pointercancel', endPtr);
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

      function startRun() {
        hideOverlay(); reset(); jumpOff(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        setHud(0, '最高 ' + bestScore('panda'));
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🐼</div><h3>熊猫爬竹</h3><p>控制熊猫踩着竹段一直往上跳，越高分越多。<br>金色竹笋 <b>+15 分</b>；有护盾时掉下去会自动救一次。</p><div class="g-ovtips">👆 点画布左 / 右半边，或用下方两个大按钮控制</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
      }
      showIntro();

      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } },
        resume: function () { paused = false; if (!over) jumpOff(); LCGame.updatePauseBtn(); },
        destroy: function () { running = false; if (rafId) cancelAnimationFrame(rafId); rafId = 0; },
        useProp: function (name) {
          if (name === 'shield') { toast(state.props.shield > 0 ? '护盾会在掉下去时自动触发，不用手动点' : '护盾用完了，明天签到可以再领'); }
        },
        key: function (e) {
          if (e.type === 'keydown') {
            if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = true;
            if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = true;
          } else {
            if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
            if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
          }
        }
      };
    }
  };

  /* ============================================================
     游戏 2：竹笋消消乐（7x7 三消，60 秒）
     ============================================================ */
  var matchGame = {
    title: '竹笋消消乐', stageClass: 'match',
    help: '点两个相邻图标交换，或直接滑动交换；三个及以上连成一线就消除。60 秒限时，锤子可消单格，洗牌可打乱棋盘。',
    create: function (canvas) {
      var W = 360, H = 372, N = 7, CELL = 46, OX = 19, OY = 32;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var SYMS = ['🎋', '🍑', '🍊', '🍇', '🍓', '🥝'];
      var COLORS = ['#5aae61', '#f39a9a', '#f6b25a', '#a484d6', '#ec6a7a', '#9ccf5b'];
      var board = [], selected = null, busy = false, started = false, over = false, paused = false;
      var score = 0, timeLeft = 60, hammer = false, combo = 0, runId = 0, rafId = 0, running = false, lastTs = 0;
      var down = null;
      var ctrl = document.getElementById('gControls');
      if (ctrl) ctrl.innerHTML = '<div class="g-hintbar">点选或滑动相邻两个图标交换；三个及以上连成一线就消除</div>';

      function rndType() { return Math.floor(Math.random() * SYMS.length); }
      function mkTile(type, r, c) {
        return { type: type, r: r, c: c, x: c, y: r, fromX: c, fromY: r, toX: c, toY: r, t0: 0, dur: 0, die: 0 };
      }
      function typeGrid() {
        var g = [];
        for (var r = 0; r < N; r++) { g.push([]); for (var c = 0; c < N; c++) g[r].push(board[r][c] ? board[r][c].type : -1); }
        return g;
      }
      function matchesIn(g) {
        var set = {};
        for (var r = 0; r < N; r++) {
          var run = 1;
          for (var c = 1; c <= N; c++) {
            if (c < N && g[r][c] >= 0 && g[r][c] === g[r][c - 1]) run++;
            else { if (run >= 3) for (var k = c - run; k < c; k++) set[r + ',' + k] = 1; run = 1; }
          }
        }
        for (var c2 = 0; c2 < N; c2++) {
          var run2 = 1;
          for (var r2 = 1; r2 <= N; r2++) {
            if (r2 < N && g[r2][c2] >= 0 && g[r2][c2] === g[r2 - 1][c2]) run2++;
            else { if (run2 >= 3) for (var k2 = r2 - run2; k2 < r2; k2++) set[k2 + ',' + c2] = 1; run2 = 1; }
          }
        }
        return set;
      }
      function findMatches() { return matchesIn(typeGrid()); }
      function hasAnyMatch() { return Object.keys(findMatches()).length > 0; }
      function hasMoves() {
        var g = typeGrid();
        function check() { return Object.keys(matchesIn(g)).length > 0; }
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          if (c + 1 < N) {
            var t = g[r][c]; g[r][c] = g[r][c + 1]; g[r][c + 1] = t;
            var ok = check(); t = g[r][c]; g[r][c] = g[r][c + 1]; g[r][c + 1] = t;
            if (ok) return true;
          }
          if (r + 1 < N) {
            var u = g[r][c]; g[r][c] = g[r + 1][c]; g[r + 1][c] = u;
            var ok2 = check(); u = g[r][c]; g[r][c] = g[r + 1][c]; g[r + 1][c] = u;
            if (ok2) return true;
          }
        }
        return false;
      }
      function makeBoard() {
        var guard = 0;
        do {
          board = [];
          for (var r = 0; r < N; r++) {
            board.push([]);
            for (var c = 0; c < N; c++) {
              var t, tries = 0;
              do {
                t = rndType(); tries++;
                var bad = (c >= 2 && board[r][c - 1].type === t && board[r][c - 2].type === t) ||
                  (r >= 2 && board[r - 1][c].type === t && board[r - 2][c].type === t);
              } while (bad && tries < 20);
              board[r][c] = mkTile(t, r, c);
            }
          }
          guard++;
        } while ((hasAnyMatch() || !hasMoves()) && guard < 30);
      }
      function shuffleBoardTypes() {
        var guard = 0;
        do {
          makeBoard();
          guard++;
        } while ((hasAnyMatch() || !hasMoves()) && guard < 30);
        selected = null;
      }
      function updateHud() {
        setHud(score, '时间 ' + Math.max(0, Math.ceil(timeLeft)) + 's');
      }
      function cellFromEvent(e) {
        var r = canvas.getBoundingClientRect();
        var x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
        var c = Math.floor((x - OX) / CELL), rr = Math.floor((y - OY) / CELL);
        if (c < 0 || c >= N || rr < 0 || rr >= N) return null;
        return { r: rr, c: c };
      }
      function animateMove(t, nc, nr, dur) {
        t.fromX = t.x; t.fromY = t.y;
        t.toX = nc; t.toY = nr;
        t.t0 = performance.now(); t.dur = dur || 160;
        t.x = nc; t.y = nr; t.c = nc; t.r = nr;
      }
      function swapTiles(a, b, dur) {
        var t1 = board[a.r][a.c], t2 = board[b.r][b.c];
        board[a.r][a.c] = t2; board[b.r][b.c] = t1;
        var t = t1.c; t1.c = t2.c; t2.c = t;
        t = t1.r; t1.r = t2.r; t2.r = t;
        animateMove(t1, t1.c, t1.r, dur || 130);
        animateMove(t2, t2.c, t2.r, dur || 130);
      }
      function collapse(now) {
        for (var c = 0; c < N; c++) {
          var write = N - 1;
          for (var r = N - 1; r >= 0; r--) {
            var t = board[r][c];
            if (!t) continue;
            if (write !== r) {
              board[write][c] = t; board[r][c] = null;
              animateMove(t, c, write, 190);
            }
            write--;
          }
          var holes = write + 1;
          for (var h = 0; h < holes; h++) {
            var row = write - h;
            var nt = mkTile(rndType(), row, c);
            nt.fromY = row - holes; nt.toY = row; nt.t0 = now; nt.dur = 230;
            nt.x = c; nt.y = row;
            board[row][c] = nt;
          }
        }
      }
      async function resolve(token) {
        while (token === runId) {
          var ms = findMatches();
          var keys = Object.keys(ms);
          if (!keys.length) {
            combo = 0; busy = false;
            if (!hasMoves()) { shuffleBoardTypes(); toast('没有可消除的组合了，已自动洗牌'); }
            return;
          }
          combo++;
          var now = performance.now();
          keys.forEach(function (k) {
            var p = k.split(','), t = board[+p[0]][+p[1]];
            if (t) t.die = now;
          });
          score += keys.length * 10 * combo;
          updateHud();
          beep(460 + Math.min(combo, 5) * 90, 0.09, 'triangle', 0.05);
          await sleep(180);
          if (token !== runId) return;
          keys.forEach(function (k) { var p = k.split(','); board[+p[0]][+p[1]] = null; });
          collapse(performance.now());
          await sleep(240);
        }
      }
      async function trySwap(a, b) {
        if (busy || over || !started) return;
        if (a.r === b.r && a.c === b.c) return;
        if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return;
        busy = true; selected = null;
        var token = runId;
        swapTiles(a, b, 130);
        await sleep(145);
        if (token !== runId) return;
        if (!hasAnyMatch()) {
          swapTiles(b, a, 130);
          beep(240, 0.07, 'sine', 0.03);
          await sleep(150);
          if (token === runId) busy = false;
          return;
        }
        combo = 0;
        resolve(token);
      }
      async function useHammerAt(cell) {
        if (busy || over) return;
        var t = board[cell.r][cell.c];
        if (!t) return;
        if ((state.props.hammer || 0) <= 0) { hammer = false; setPropActive('hammer', false); toast('锤子用完了，去签到或竹币兑换'); return; }
        state.props.hammer--; saveState(); refreshPropCounts(); hammer = false; setPropActive('hammer', false);
        busy = true; combo = 0; var token = runId;
        t.die = performance.now(); score += 10; updateHud();
        beep(720, 0.1, 'square', 0.04);
        await sleep(170);
        if (token !== runId) return;
        board[cell.r][cell.c] = null;
        collapse(performance.now());
        await sleep(250);
        if (token === runId) resolve(token);
      }
      function onDown(e) {
        if (!started || over || busy || paused) return;
        if (e.cancelable) e.preventDefault();
        var cell = cellFromEvent(e);
        if (!cell) return;
        if (hammer) { useHammerAt(cell); return; }
        down = { r: cell.r, c: cell.c, x: e.clientX, y: e.clientY, moved: false };
      }
      function onUp(e) {
        if (!down || !started || over || busy) return;
        var dx = e.clientX - down.x, dy = e.clientY - down.y;
        var a = { r: down.r, c: down.c };
        var start = down; down = null;
        if (Math.abs(dx) > 16 || Math.abs(dy) > 16) {
          var b = { r: a.r, c: a.c };
          if (Math.abs(dx) > Math.abs(dy)) b.c += dx > 0 ? 1 : -1; else b.r += dy > 0 ? 1 : -1;
          if (b.r < 0 || b.r >= N || b.c < 0 || b.c >= N) return;
          trySwap(a, b); return;
        }
        if (!selected) { selected = a; beep(400, 0.03, 'sine', 0.03); return; }
        if (selected.r === a.r && selected.c === a.c) { selected = null; return; }
        if (Math.abs(selected.r - a.r) + Math.abs(selected.c - a.c) === 1) {
          var first = selected; selected = null; trySwap(first, a);
        } else selected = a;
      }
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointerup', onUp);
      canvas.addEventListener('pointercancel', function () { down = null; });
      canvas.addEventListener('touchstart', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

      function drawTile(t, now) {
        var px = t.x, py = t.y;
        if (t.dur > 0) {
          var p = clamp((now - t.t0) / t.dur, 0, 1);
          var e = 1 - Math.pow(1 - p, 3);
          px = t.fromX + (t.toX - t.fromX) * e;
          py = t.fromY + (t.toY - t.fromY) * e;
          if (p >= 1) t.dur = 0;
        }
        var scale = 1, alpha = 1;
        if (t.die > 0) {
          var dp = clamp((now - t.die) / 170, 0, 1);
          scale = 1 - 0.72 * dp;
          alpha = 1 - dp;
        }
        var cx = OX + (px + 0.5) * CELL, cy = OY + (py + 0.5) * CELL;
        var s = CELL * 0.42 * scale;
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        // 底板
        var g = ctx.createLinearGradient(0, cy - s, 0, cy + s);
        var base = COLORS[t.type];
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.18, base); g.addColorStop(1, base);
        ctx.fillStyle = 'rgba(30,60,45,.10)'; rr(ctx, cx - s + 1, cy - s + 3, s * 2, s * 2, 11); ctx.fill();
        ctx.fillStyle = '#f7fbf5'; rr(ctx, cx - s, cy - s, s * 2, s * 2, 11); ctx.fill();
        ctx.fillStyle = g; ctx.globalAlpha = 0.18 * Math.max(0, alpha); rr(ctx, cx - s, cy - s, s * 2, s * 2, 11); ctx.fill();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.strokeStyle = base; ctx.lineWidth = 1.6; rr(ctx, cx - s + 0.8, cy - s + 0.8, s * 2 - 1.6, s * 2 - 1.6, 10); ctx.stroke();
        ctx.font = '24px "Apple Color Emoji","Noto Color Emoji","Segoe UI Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(SYMS[t.type], cx, cy + 1.5);
        if (selected && selected.r === t.r && selected.c === t.c && t.die === 0) {
          ctx.strokeStyle = '#1d69ac'; ctx.lineWidth = 3; rr(ctx, cx - s - 1, cy - s - 1, s * 2 + 2, s * 2 + 2, 12); ctx.stroke();
        }
        ctx.restore();
      }
      function draw() {
        var grad = ctx.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, '#eefaf0'); grad.addColorStop(1, '#e4f3e8');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
        // 棋盘底
        ctx.fillStyle = 'rgba(255,255,255,.78)'; rr(ctx, OX - 8, OY - 8, N * CELL + 16, N * CELL + 16, 16); ctx.fill();
        ctx.strokeStyle = 'rgba(90,160,110,.25)'; ctx.lineWidth = 1.5; rr(ctx, OX - 8, OY - 8, N * CELL + 16, N * CELL + 16, 16); ctx.stroke();
        for (var r = 0; r < N; r++) for (var c = 0; c < N; c++) {
          ctx.fillStyle = ((r + c) % 2 === 0) ? 'rgba(162,214,170,.16)' : 'rgba(255,255,255,.40)';
          rr(ctx, OX + c * CELL + 3, OY + r * CELL + 3, CELL - 6, CELL - 6, 9); ctx.fill();
        }
        var now = performance.now();
        for (var r2 = 0; r2 < N; r2++) for (var c2 = 0; c2 < N; c2++) {
          var t = board[r2][c2];
          if (t) drawTile(t, now);
        }
        if (hammer) {
          ctx.fillStyle = 'rgba(40,120,200,.85)'; rr(ctx, 10, 5, 150, 22, 11); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.font = '600 11px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText('🔨 点一个格子消除它', 20, 16);
        }
      }
      function frame(ts) {
        if (!running) { rafId = 0; return; }
        var ms = Math.min(50, ts - lastTs); lastTs = ts;
        if (started && !over && !paused) {
          timeLeft -= ms / 1000;
          if (timeLeft <= 0) { timeLeft = 0; updateHud(); endGame(); return; }
          updateHud();
        }
        draw();
        if (running) rafId = requestAnimationFrame(frame);
      }
      function startLoop() { if (running) return; running = true; lastTs = performance.now(); rafId = requestAnimationFrame(frame); }
      function stopLoop() { running = false; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }

      function endGame() {
        over = true; busy = false; running = false; runId++; if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        addScore('match', score);
        beep(200, 0.25, 'sawtooth', 0.04);
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🎋</div><h3>时间到！得分 ' + score + '</h3><p>最高分：' + bestScore('match') + ' 分</p><div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gReplay">再来一局</button><button class="btn" id="gToLobby">返回大厅</button></div></div>');
        bindTap('gReplay', startRun); bindTap('gToLobby', function () { LCGame.exitGame(); });
      }
      function startRun() {
        runId++;
        hideOverlay(); selected = null; busy = false; started = true; over = false; paused = false; hammer = false; setPropActive('hammer', false);
        score = 0; timeLeft = 60; combo = 0;
        makeBoard(); updateHud(); startLoop(); LCGame.updatePauseBtn();
      }
      function showIntro() {
        setHud(0, '时间 60s');
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🎋</div><h3>竹笋消消乐</h3><p>7×7 棋盘，三个及以上相同图标连成一线就消除。<br>60 秒内尽量多连消，连消越多分越高！</p><div class="g-ovtips">👆 点两个相邻图标交换，或按住滑动交换</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
        makeBoard(); draw();
      }
      showIntro();

      return {
        startRun: startRun,
        canPause: function () { return started && !over; },
        isPaused: function () { return paused; },
        pause: function () { paused = true; stopLoop(); },
        resume: function () { paused = false; if (!over) startLoop(); LCGame.updatePauseBtn(); },
        destroy: function () { runId++; stopLoop(); },
        useProp: function (name) {
          if (!started || over) { toast('开始游戏后才能用道具'); return; }
          if (name === 'hammer') {
            if (busy) return;
            if ((state.props.hammer || 0) <= 0) { toast('锤子用完了，去签到或竹币兑换'); return; }
            hammer = !hammer; setPropActive('hammer', !!hammer);
            if (hammer) toast('🔨 锤子已选中，点一个格子消除'); else toast('已取消锤子');
          } else if (name === 'shuffle') {
            if (busy || paused) return;
            if ((state.props.shuffle || 0) <= 0) { toast('洗牌用完了，去签到或竹币兑换'); return; }
            state.props.shuffle--; saveState(); refreshPropCounts();
            shuffleBoardTypes(); busy = false; hammer = false; setPropActive('hammer', false);
            beep(560, 0.1, 'sine', 0.04); toast('🔄 已重新洗牌'); draw();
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
    title: '方块叠叠乐', stageClass: 'tetris',
    help: '左右移动、旋转让方块落下，填满一整行就消除。可用下方按钮或键盘 ← → ↓ ↑ 空格；炸弹能清掉底部两行。',
    create: function (canvas) {
      var W = 360, H = 540, COLS = 10, ROWS = 20, CELL = 26, BX = 14, BY = 14;
      var ctx = canvas.getContext('2d');
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var SHAPES = {
        I: [[1, 1, 1, 1]],
        J: [[1, 0, 0], [1, 1, 1]],
        L: [[0, 0, 1], [1, 1, 1]],
        O: [[1, 1], [1, 1]],
        S: [[0, 1, 1], [1, 1, 0]],
        T: [[0, 1, 0], [1, 1, 1]],
        Z: [[1, 1, 0], [0, 1, 1]]
      };
      var TYPES = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
      var COLORS = { I: '#38c4e8', J: '#4f7bf7', L: '#f5a13a', O: '#f4d03f', S: '#5ecb63', T: '#b06ce2', Z: '#f05868' };
      var board = [], cur = null, nextType = 'T', bag = [];
      var score = 0, lines = 0, level = 1, dropAcc = 0, started = false, over = false, paused = false;
      var rafId = 0, running = false, lastTs = 0, bombFlash = 0, softHeld = false;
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
        for (var c = 0; c < cols; c++) {
          var nr = [];
          for (var r = rows - 1; r >= 0; r--) nr.push(mat[r][c]);
          out.push(nr);
        }
        return out;
      }
      function tryRotate() {
        if (!cur) return;
        var nm = rotateMat(cur.mat);
        var kicks = [0, -1, 1, -2, 2];
        for (var i = 0; i < kicks.length; i++) {
          if (!collide(nm, cur.x + kicks[i], cur.y)) { cur.mat = nm; cur.x += kicks[i]; beep(500, 0.04, 'square', 0.025); return; }
        }
      }
      function move(dx, dy) {
        if (!cur) return false;
        if (!collide(cur.mat, cur.x + dx, cur.y + dy)) { cur.x += dx; cur.y += dy; return true; }
        return false;
      }
      function spawn() {
        var t = nextType; nextType = pullType();
        cur = newPiece(t);
        if (collide(cur.mat, cur.x, cur.y)) {
          cur = null; endGame();
          return false;
        }
        return true;
      }
      function lockPiece() {
        if (!cur) return;
        for (var r = 0; r < cur.mat.length; r++) for (var c = 0; c < cur.mat[r].length; c++) {
          if (cur.mat[r][c]) { var y = cur.y + r, x = cur.x + c; if (y >= 0 && y < ROWS) board[y][x] = cur.type; }
        }
        cur = null;
        // 清行（只清真正填满的行）
        var kept = board.filter(function (row) { return !row.every(function (v) { return v; }); });
        var cleared = ROWS - kept.length;
        if (cleared > 0) {
          while (kept.length < ROWS) {
            var nr = []; for (var i = 0; i < COLS; i++) nr.push(0); kept.unshift(nr);
          }
          board = kept;
          var pts = [0, 100, 300, 500, 800][Math.min(cleared, 4)] * level;
          score += pts; lines += cleared;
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
        if (move(0, 1)) { score += 1; dropAcc = 0; updateHud(); }
        else lockPiece();
      }
      function ghostY() {
        if (!cur) return 0;
        var y = cur.y;
        while (!collide(cur.mat, cur.x, y + 1)) y++;
        return y;
      }
      function updateHud() {
        setHud(score, '等级 ' + level + ' · 消行 ' + lines);
      }
      function drawBlock(x, y, size, color, alpha, ghost) {
        if (ghost) {
          ctx.globalAlpha = 0.35; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
          rr(ctx, x + 1.5, y + 1.5, size - 3, size - 3, 4); ctx.stroke(); ctx.globalAlpha = 1; return;
        }
        ctx.globalAlpha = alpha == null ? 1 : alpha;
        var g = ctx.createLinearGradient(x, y, x, y + size);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.18, color); g.addColorStop(1, color);
        ctx.fillStyle = color; rr(ctx, x + 1, y + 1, size - 2, size - 2, 4); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.28)'; rr(ctx, x + 3, y + 3, size - 6, Math.max(3, size * 0.24), 2); ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,.16)'; rr(ctx, x + 3, y + size - 5, size - 6, 2.5, 1); ctx.fill();
        ctx.globalAlpha = 1;
      }
      function draw() {
        var bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#eef6fb'); bg.addColorStop(1, '#e5eef7');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
        // 主棋盘底板
        ctx.fillStyle = '#15283d'; rr(ctx, BX - 4, BY - 4, COLS * CELL + 8, ROWS * CELL + 8, 12); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.035)';
        for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) {
          ctx.fillRect(BX + c * CELL + 1, BY + r * CELL + 1, CELL - 2, CELL - 2);
        }
        // 已落块
        for (var r2 = 0; r2 < ROWS; r2++) for (var c2 = 0; c2 < COLS; c2++) {
          var v = board[r2][c2];
          if (v) drawBlock(BX + c2 * CELL, BY + r2 * CELL, CELL, COLORS[v]);
        }
        // 幽灵落点
        if (cur) {
          var gy = ghostY();
          if (gy !== cur.y) {
            for (var r3 = 0; r3 < cur.mat.length; r3++) for (var c3 = 0; c3 < cur.mat[r3].length; c3++) {
              if (cur.mat[r3][c3]) drawBlock(BX + (cur.x + c3) * CELL, BY + (gy + r3) * CELL, CELL, COLORS[cur.type], 0.5, true);
            }
          }
          for (var r4 = 0; r4 < cur.mat.length; r4++) for (var c4 = 0; c4 < cur.mat[r4].length; c4++) {
            if (cur.mat[r4][c4]) drawBlock(BX + (cur.x + c4) * CELL, BY + (cur.y + r4) * CELL, CELL, COLORS[cur.type]);
          }
        }
        // 侧栏
        var sx = BX + COLS * CELL + 14;
        ctx.fillStyle = '#15283d'; rr(ctx, sx, BY - 4, 68, 132, 10); ctx.fill();
        ctx.fillStyle = '#cfe3f5'; ctx.font = '600 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('下一块', sx + 34, BY + 12);
        var nm = SHAPES[nextType], nw = nm[0].length, nh = nm.length, ns = 15;
        var startX = sx + 34 - nw * ns / 2, startY = BY + 28 + (66 - nh * ns) / 2;
        for (var rn = 0; rn < nh; rn++) for (var cn = 0; cn < nw; cn++) {
          if (nm[rn][cn]) drawBlock(startX + cn * ns, startY + rn * ns, ns, COLORS[nextType]);
        }
        ctx.textAlign = 'left';
        var infoY = BY + 156;
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('等级', sx + 2, infoY); ctx.fillStyle = '#16324d'; ctx.font = '800 22px sans-serif'; ctx.fillText(String(level), sx + 2, infoY + 22);
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('消行', sx + 2, infoY + 54); ctx.fillStyle = '#16324d'; ctx.font = '800 20px sans-serif'; ctx.fillText(String(lines), sx + 2, infoY + 76);
        ctx.fillStyle = '#536d86'; ctx.font = '600 11px sans-serif';
        ctx.fillText('分数', sx + 2, infoY + 108); ctx.fillStyle = '#16324d'; ctx.font = '800 16px sans-serif'; ctx.fillText(String(score), sx + 2, infoY + 128);
        if (bombFlash > 0) {
          ctx.fillStyle = 'rgba(255,220,120,' + Math.min(0.75, bombFlash / 18) + ')';
          ctx.fillRect(BX, BY, COLS * CELL, ROWS * CELL);
          bombFlash--;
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
        setHud(0, '等级 1 · 消行 0');
        showOverlay('<div class="g-ovcard"><div class="g-ovemoji">🧱</div><h3>方块叠叠乐</h3><p>经典俄罗斯方块：填满一行就消除，每消 10 行升一级。<br>右边有下一块预览，底部有幽灵落点。</p><div class="g-ovtips">👆 用下方按钮：◀ ▶ 移动，⟳ 旋转，▼ 下落，⤓ 直接落底</div><button class="btn primary g-bigbtn" id="gStartBtn">开始游戏</button></div>');
        bindTap('gStartBtn', startRun);
        draw();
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
        var act = btn.getAttribute('data-act');
        var timer = null;
        btn.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          action(act);
          if (act === 'left' || act === 'right' || act === 'down') {
            timer = setInterval(function () { action(act); }, act === 'down' ? 55 : 110);
            holdTimers.push(timer);
          }
        });
        var stop = function () { if (timer) { clearInterval(timer); timer = null; } };
        btn.addEventListener('pointerup', stop);
        btn.addEventListener('pointerleave', stop);
        btn.addEventListener('pointercancel', stop);
        btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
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
          if ((state.props.bomb || 0) <= 0) { toast('炸弹用完了，去签到或竹币兑换'); return; }
          state.props.bomb--; saveState(); refreshPropCounts();
          for (var i = 0; i < 2; i++) {
            board.pop();
            var row = []; for (var c = 0; c < COLS; c++) row.push(0);
            board.unshift(row);
          }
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

  var GAMES = { panda: pandaGame, match: matchGame, tetris: tetrisGame };

  /* ---------- 引擎调度与生命周期 ---------- */
  var view = 'hub', activeKey = '', engine = null, paused = false;

  function destroyEngine() {
    if (engine && engine.destroy) { try { engine.destroy(); } catch (e) {} }
    engine = null; paused = false;
  }
  function fitStage() {
    var st = document.querySelector('.g-stage');
    if (!st) return;
    var dims = { panda: [360, 560], match: [360, 372], tetris: [360, 540] }[view];
    if (!dims) return;
    var wrap = st.parentElement;
    var maxH = Math.max(290, window.innerHeight - 330);
    var w = Math.min((wrap && wrap.clientWidth) || 360, 400, maxH * dims[0] / dims[1]);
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
    if (view === 'hub') { destroyEngine(); return; }
    var canvas = document.getElementById('gCanvas');
    if (!canvas || !GAMES[view]) return;
    destroyEngine();
    activeKey = view;
    fitStage();
    try {
      engine = GAMES[view].create(canvas);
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
      toast(state.sound ? '音效已开启' : '音效已关闭');
    };
    updatePauseBtn();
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
      engine.resume();
      hideOverlay();
    }
    updatePauseBtn();
  }
  function resume() {
    if (!engine) return;
    hideOverlay();
    engine.resume();
    updatePauseBtn();
  }
  function onHide() {
    destroyEngine();
    view = 'hub'; activeKey = '';
  }
  function openHub() {
    destroyEngine();
    view = 'hub'; activeKey = '';
    try { render(); } catch (e) {}
  }
  function enterHub() { view = 'hub'; activeKey = ''; }

  function start(key) {
    if (!GAMES[key]) return;
    destroyEngine();
    view = key; activeKey = key;
    try { render(); window.scrollTo(0, 0); } catch (e) {}
  }
  function exitGame() { openHub(); }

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
    if (!GAME_NAMES[k]) return;
    lbTab = k; try { render(); } catch (e) {}
  }
  function handleBack() {
    if (view !== 'hub') { openHub(); return true; }
    try { go('home'); } catch (e) {}
    return true;
  }
  function onKey(e) { if (activeKey && engine && engine.key) engine.key(e); }
  document.addEventListener('keydown', onKey);
  document.addEventListener('keyup', onKey);

  window.LCGame = {
    pageHtml: pageHtml,
    afterRender: afterRender,
    onHide: onHide,
    enterHub: enterHub,
    openHub: openHub,
    start: start,
    exitGame: exitGame,
    togglePause: togglePause,
    resume: resume,
    updatePauseBtn: updatePauseBtn,
    checkin: doCheckin,
    buyProp: buyProp,
    useProp: useProp,
    setLbTab: setLbTab,
    handleBack: handleBack,
    _state: function () { return state; },
    _view: function () { return view; }
  };

  /* ---------- 样式（独立注入，不影响计算器其它页面） ---------- */
  var css = document.createElement('style');
  css.id = 'lcGameCss';
  css.textContent = [
    '.g-hub{display:flex;flex-direction:column;gap:16px}',
    '.g-checkin{padding:18px}',
    '.g-ck-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}',
    '.g-ck-head h3{margin:0 0 4px;font-size:17px}.g-ck-head p{margin:0;font-size:12px}',
    '.g-coin{background:#fff8e6;border:1px solid #f5e2b0;border-radius:12px;padding:8px 12px;text-align:center;white-space:nowrap;color:#9a6a10}.g-coin b{font-size:18px}.g-coin small{display:block;font-size:10px}',
    '.g-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;margin-top:14px}',
    '.g-day{border:1px solid var(--line);border-radius:10px;padding:7px 3px;text-align:center;background:#fafcfe;min-width:0}',
    '.g-day b{display:block;font-size:10px;color:#7c8b9d;font-weight:600}.g-day span{display:block;font-size:19px;line-height:1.5}.g-day small{display:block;font-size:9px;color:#8c99a8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.g-day.current{border-color:#7eb7ea;background:#eef7ff}.g-day.done{border-color:#78c79d;background:#effbf4}',
    '.g-ck-action{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:14px;flex-wrap:wrap}',
    '.g-ck-today{font-size:13px;color:#42566b}.g-checked{background:#eef8f1;color:#1b7c53;border-color:#b7e3ca}',
    '.g-shop{margin-top:14px;border-top:1px dashed var(--line);padding-top:12px}',
    '.g-shop-title{font-size:12px;font-weight:700;color:#43566a;margin-bottom:8px}.g-shop-title span{font-weight:400;color:#8a97a6}',
    '.g-shoprow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}',
    '.g-shopbtn{border:1px solid var(--line);background:#fbfdff;border-radius:10px;padding:8px 4px;font:600 12px inherit;color:#33475b;cursor:pointer;line-height:1.5;min-width:0}',
    '.g-shopbtn em{font-style:normal;color:#1d69ac}.g-shopbtn small{display:block;font-weight:400;font-size:10px;color:#8a97a6}',
    '.g-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}',
    '.g-card{display:flex;gap:13px;align-items:center;background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px;box-shadow:var(--shadow);cursor:pointer;transition:.15s;position:relative;overflow:hidden}',
    '.g-card:hover{transform:translateY(-2px);border-color:#b7d2eb}',
    '.g-card-ico{width:58px;height:58px;flex:0 0 58px;border-radius:16px;display:grid;place-items:center;font-size:32px;background:#eef7ff}',
    '.g-card-panda .g-card-ico{background:#e6f6e9}.g-card-match .g-card-ico{background:#fff3de}.g-card-tetris .g-card-ico{background:#ecebff}',
    '.g-card-body{flex:1;min-width:0}',
    '.g-card-top{display:flex;justify-content:space-between;align-items:center;gap:8px}.g-card-top b{font-size:16px}.g-card-top span{font-size:10px;color:#2c7a58;background:#eaf8f0;border-radius:6px;padding:2px 6px;white-space:nowrap}',
    '.g-card p{margin:5px 0 7px;font-size:12px;color:#66788a;line-height:1.55}',
    '.g-card-foot{display:flex;justify-content:space-between;font-size:12px;color:#7b8998}.g-card-foot strong{color:#1d69ac}.g-playbtn{color:#1d69ac;font-weight:700}',
    '.g-board{padding:16px}',
    '.g-board-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}.g-board-head h3{margin:0;font-size:16px}.g-board-head span{font-size:11px}',
    '.g-lbtabs{flex-wrap:nowrap;overflow-x:auto;margin:10px 0 8px;padding-bottom:2px}',
    '.g-lbtabs .tab{white-space:nowrap}',
    '.g-lb-row{display:flex;align-items:center;gap:9px;padding:9px 6px;border-bottom:1px solid #eef2f6;font-size:13px}',
    '.g-lb-row:last-child{border-bottom:0}.g-lb-row.me{background:#f1f8ff;border-radius:8px}',
    '.g-rank{width:26px;text-align:center;font-weight:700;color:#6c7d90}.g-lb-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.g-lb-date{font-size:10px;color:#98a5b3}.g-lb-score{color:#1d69ac;font-size:15px}',
    '.g-lb-empty{text-align:center;color:#8c99a8;font-size:12px;padding:22px 8px}',
    '.g-page{max-width:480px;margin:0 auto;display:flex;flex-direction:column;gap:10px}',
    '.g-topbar{display:flex;align-items:center;gap:8px;justify-content:space-between}',
    '.g-title{font-weight:800;font-size:15px;white-space:nowrap}',
    '.g-topright{display:flex;align-items:center;gap:6px;min-width:0}',
    '.g-stat{font-size:11px;color:#6e7f92;white-space:nowrap}.g-score{font-size:12px;color:#43566a;white-space:nowrap}.g-score b{color:#1d69ac;font-size:16px}',
    '.g-iconbtn{border:1px solid var(--line);background:#fff;border-radius:8px;width:32px;height:32px;font-size:15px;cursor:pointer;padding:0}',
    '.g-stagewrap{display:flex;justify-content:center}',
    '.g-stage{position:relative;width:100%;max-width:400px;border-radius:16px;overflow:hidden;box-shadow:0 10px 28px rgba(24,64,48,.14);background:#e8f4ec}',
    '.g-stage.panda{aspect-ratio:360/560}.g-stage.match{aspect-ratio:360/372}.g-stage.tetris{aspect-ratio:360/540}',
    '.g-stage canvas{display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.g-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(14,38,30,.42);backdrop-filter:blur(2px);opacity:0;pointer-events:none;transition:opacity .15s}',
    '.g-overlay.show{opacity:1;pointer-events:auto}',
    '.g-ovcard{background:rgba(255,255,255,.97);border-radius:16px;padding:18px 16px;text-align:center;max-width:310px;width:100%;box-shadow:0 12px 30px rgba(0,0,0,.16)}',
    '.g-ovemoji{font-size:40px;line-height:1.2}.g-ovcard h3{margin:5px 0 6px;font-size:18px}.g-ovcard p{margin:0 0 10px;font-size:12px;color:#5c6e80;line-height:1.7}',
    '.g-ovtips{font-size:11px;color:#6f8194;background:#f3f7fb;border-radius:8px;padding:8px 9px;margin-bottom:12px;line-height:1.6}',
    '.g-bigbtn{width:100%;padding:12px;font-size:14px}.g-ovbtns{display:flex;flex-direction:column;gap:8px}',
    '.g-props{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}',
    '.g-propbtn{display:flex;align-items:center;gap:7px;border:1px solid var(--line);background:#fff;border-radius:10px;padding:7px 10px;font:600 12px inherit;color:#31465a;cursor:pointer}',
    '.g-propbtn em{font-style:normal;color:#1d69ac}.g-propbtn small{font-weight:400;font-size:10px;color:#8c99a8}',
    '.g-propbtn.active{border-color:#4b9be0;background:#eef7ff;box-shadow:0 0 0 2px #d9ecff}',
    '.g-controls{display:flex;justify-content:center}',
    '.g-twobtn{display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%;max-width:400px}',
    '.g-bigctrl{border:0;border-radius:12px;padding:14px 0;font:700 15px inherit;color:#fff;background:linear-gradient(135deg,#3a9bd8,#2c7ec0);cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.g-bigctrl:active{transform:scale(.98);filter:brightness(.94)}',
    '.g-hintbar{font-size:11px;color:#6d7d8e;background:#f1f7f4;border-radius:8px;padding:7px 12px}',
    '.g-dpad{display:grid;grid-template-columns:repeat(5,1fr);gap:7px;width:100%;max-width:400px}',
    '.g-ctlbtn{border:1px solid #d5e2ee;background:#fff;border-radius:11px;padding:12px 0;font-size:18px;font-weight:700;color:#23527c;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.g-ctlbtn:active{background:#e8f3fd;transform:scale(.97)}',
    '.g-help{font-size:11px;color:#7d8b9a;text-align:center;line-height:1.6;padding:0 6px}',
    '@media(max-height:780px){.g-help{display:none}}',
    '@media(max-width:420px){.g-shoprow{grid-template-columns:repeat(2,minmax(0,1fr))}.g-days{gap:4px}.g-day small{font-size:8px}.g-stat{display:none}.g-ck-head{flex-direction:row}.g-coin b{font-size:16px}}'
  ].join('\n');
  document.head.appendChild(css);
})();