/* 森的计算器 · 精品小游戏（LayaAir 3.4.4 引擎驱动：消灭星星 / 熊猫爬竹子） */
(function () {
  'use strict';
  var K = window.LCGameKit;
  var Laya = null;

  /* ---------- 页面样式（精品游戏全屏沉浸布局） ---------- */
  (function injectCss() {
    if (document.getElementById('lcLayaCss')) return;
    var css = document.createElement('style');
    css.id = 'lcLayaCss';
    css.textContent = [
      '.g-page-premium{position:fixed;inset:0;z-index:900;background:#070a1c;overflow:hidden;max-width:none!important;margin:0!important;display:block!important;padding:0!important;height:100%!important}',
      '.g-laya-host{position:absolute;inset:0;overflow:hidden;background:#070a1c}',
      '.g-laya-host canvas{position:absolute!important;left:0!important;top:0!important;display:block;touch-action:none}',
      '.g-ptop{position:absolute;left:0;right:0;top:0;z-index:20;display:flex;align-items:center;gap:6px;padding:calc(6px + var(--sat, env(safe-area-inset-top, 0px))) 10px 14px;background:linear-gradient(180deg,rgba(4,7,22,.86),rgba(4,7,22,.45) 62%,rgba(4,7,22,0));pointer-events:none}',
      '.g-ptop>*{pointer-events:auto}',
      '.g-pbtn{flex:0 0 auto;height:34px;min-width:34px;padding:0 9px;border-radius:11px;border:1px solid rgba(255,255,255,.22);background:rgba(16,22,58,.62);color:#eef4ff;font:700 13px/1 inherit;display:inline-flex;align-items:center;justify-content:center;gap:2px;cursor:pointer;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}',
      '.g-pbtn:active{transform:scale(.95);background:rgba(40,52,110,.8)}',
      '.g-ptitle{flex:1;min-width:0;line-height:1.15;padding-left:2px}',
      '.g-ptitle b{display:block;font-size:14px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.3px;text-shadow:0 1px 6px rgba(0,0,0,.45)}',
      '.g-ptitle small{display:block;font-size:10px;color:rgba(215,228,255,.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}',
      '.g-phud{display:flex;align-items:center;gap:5px;flex:0 0 auto}',
      '.g-pscore{font-size:11px;color:rgba(215,228,255,.86);white-space:nowrap;margin-right:2px}.g-pscore b{color:#ffe36e;font-size:16px;text-shadow:0 1px 6px rgba(0,0,0,.45)}',
      '.g-pbottom{position:absolute;left:0;right:0;bottom:0;z-index:20;display:flex;flex-direction:column;gap:6px;padding:10px 12px calc(9px + var(--sab, env(safe-area-inset-bottom, 0px)));pointer-events:none;background:linear-gradient(0deg,rgba(4,7,22,.82),rgba(4,7,22,.34) 55%,rgba(4,7,22,0))}',
      '.g-pbottom>*{pointer-events:auto}',
      '.g-pbottom .g-props{min-height:0;gap:6px}',
      '.g-pbottom .g-propbtn{background:rgba(16,22,58,.72);border-color:rgba(255,255,255,.2);color:#eaf1ff;padding:7px 10px;border-radius:11px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}',
      '.g-pbottom .g-propbtn em{color:#ffe36e}.g-pbottom .g-propbtn small{color:rgba(200,214,244,.72)}',
      '.g-pbottom .g-propbtn.active{border-color:#ffd75e;background:rgba(255,215,94,.2);box-shadow:0 0 0 2px rgba(255,215,94,.28)}',
      '.g-pbottom .g-controls{display:grid;gap:10px;width:100%;max-width:440px;margin:0 auto}',
      '.g-pbottom .g-controls.panda3{grid-template-columns:1fr 1.08fr 1fr}',
      '.g-jumpbtn{height:54px;border-radius:16px;border:1px solid rgba(210,255,225,.38);background:linear-gradient(180deg,rgba(58,150,108,.92),rgba(26,96,78,.95));box-shadow:0 5px 0 rgba(8,42,38,.85),0 8px 18px rgba(0,0,0,.32);color:#fff;font:800 16px/1 inherit;letter-spacing:.5px;display:flex;align-items:center;justify-content:center;gap:5px;padding:0 4px;white-space:nowrap;touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer}',
      '.g-jumpbtn.down{background:linear-gradient(180deg,#ff9b45,#e5483a);border-color:rgba(255,224,186,.55);box-shadow:0 5px 0 rgba(112,24,18,.9),0 8px 18px rgba(0,0,0,.32);font-size:15px}',
      '.g-jumpbtn:active{transform:translateY(3px);box-shadow:0 2px 0 rgba(8,42,38,.85),0 4px 10px rgba(0,0,0,.3);filter:brightness(1.08)}',
      '.g-jumpbtn.down:active{box-shadow:0 2px 0 rgba(112,24,18,.9),0 4px 10px rgba(0,0,0,.3)}',
      '.g-overlay{z-index:40}',
      '.g-ovpremium{background:linear-gradient(180deg,rgba(24,30,74,.97),rgba(10,14,44,.98));border:1px solid rgba(255,255,255,.18);color:#eef3ff;box-shadow:0 18px 48px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.16);border-radius:22px;padding:18px 16px 16px;max-width:318px}',
      '.g-ovpremium h3{margin:4px 0 4px;font-size:20px;color:#fff;letter-spacing:.5px}',
      '.g-ovpremium .g-ovemoji{font-size:40px;line-height:1.1;filter:drop-shadow(0 4px 10px rgba(0,0,0,.4))}',
      '.g-ovpremium p{margin:0 0 10px;font-size:12.5px;line-height:1.7;color:#c7d3f4}',
      '.g-ovpremium .g-ovlead{color:#e6edff;font-size:13px}',
      '.g-ovlist{text-align:left;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:13px;padding:9px 11px;margin:0 0 12px;display:flex;flex-direction:column;gap:6px}',
      '.g-ovlist div{font-size:11.5px;color:#d3def8;line-height:1.55;display:flex;gap:7px;align-items:flex-start}',
      '.g-ovlist i{font-style:normal;flex:0 0 auto;font-size:13px}',
      '.g-ovstat{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 10px}',
      '.g-ovstat div{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:11px;padding:7px 2px}',
      '.g-ovstat b{display:block;font-size:17px;color:#ffe36e;line-height:1.2}.g-ovstat small{display:block;font-size:9.5px;color:#aebbe0;margin-top:2px}',
      '.g-ovmedals{font-size:30px;letter-spacing:4px;line-height:1.2;margin:2px 0 2px}.g-ovmedals .off{opacity:.22;filter:grayscale(1)}',
      '.g-ovpremium .g-bigbtn{width:100%;padding:12px;font-size:14px;border-radius:13px;margin-top:0}',
      '.g-ovpremium .btn.primary{background:linear-gradient(135deg,#ffb53c,#ff7a3c);border:0;color:#301500;font-weight:800;box-shadow:0 6px 16px rgba(255,140,50,.35)}',
      '.g-ovpremium .btn:not(.primary){background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);color:#dfe8ff;font-weight:600}',
      '.g-ovbtns{display:flex;flex-direction:column;gap:8px}',
      '.g-ovpremium .g-ovnext{font-size:11px;color:#ffd98a;margin:4px 0 9px}',
      '.g-loading{position:absolute;inset:0;z-index:45;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;color:#dfe8ff;background:#070a1c;font:600 13px sans-serif}',
      '.g-loading i{width:30px;height:30px;border-radius:50%;border:3px solid rgba(255,255,255,.18);border-top-color:#ffd75e;animation:lcspin .8s linear infinite;display:block}',
      '@keyframes lcspin{to{transform:rotate(360deg)}}'
    ].join('\n');
    document.head.appendChild(css);
  })();

  /* ---------- LayaAir 3 运行时懒加载（只加载一次） ---------- */
  var layaPromise = null;
  var origBodyStyle = null;   // Laya 初始化前 body 的原始内联样式（Laya 会写入 overflow:hidden 等）
  function safeInsets() {
    var sat = 0, sab = 0;
    try {
      var cs = getComputedStyle(document.documentElement);
      sat = parseFloat(cs.getPropertyValue('--sat')) || 0;
      sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
    } catch (e) {}
    return { sat: Math.max(0, sat), sab: Math.max(0, sab) };
  }
  function lockBodyByGame() {
    if (origBodyStyle === null) origBodyStyle = document.body.getAttribute('style') || '';
    document.body.style.overflow = 'hidden';
    document.body.style.userSelect = 'none';
    try { document.body.style.webkitUserSelect = 'none'; } catch (e) {}
  }
  function restoreBodyByGame() {
    // 退出游戏/返回大厅时必须还原：否则 Android 系统返回手势退出后整页无法滚动
    try {
      if (origBodyStyle !== null) {
        if (origBodyStyle) document.body.setAttribute('style', origBodyStyle);
        else document.body.removeAttribute('style');
      } else {
        document.body.style.removeProperty('overflow');
        document.body.style.removeProperty('user-select');
        document.body.style.removeProperty('-webkit-user-select');
      }
    } catch (e) {}
    origBodyStyle = null;
  }
  function loadLaya() {
    if (layaPromise) return layaPromise;
    layaPromise = new Promise(function (res, rej) {
      function add(src, ok, fail) {
        var s = document.createElement('script');
        s.src = src; s.onload = ok; s.onerror = function () { fail(new Error('引擎加载失败：' + src)); };
        document.head.appendChild(s);
      }
      if (window.Laya && window.Laya.Laya) { ok(); return; }
      add('engine/laya.core.js', function () {
        add('engine/laya.webgl_2D.js', ok, rej);
      }, rej);
      function ok() {
        try {
          Laya = window.Laya;
          Laya.Config.useRetinalCanvas = true;
          var W = window.innerWidth, H = window.innerHeight;
          if (origBodyStyle === null) origBodyStyle = document.body.getAttribute('style') || '';
          Laya.init({ designWidth: W, designHeight: H, scaleMode: 'full', screenMode: 'none', backgroundColor: '#070a1c', isAntialias: true }).then(function () {
            res(Laya);
          }).catch(rej);
        } catch (e) { rej(e); }
      }
    });
    layaPromise.catch(function () { layaPromise = null; });
    return layaPromise;
  }

  var layaCanvasEl = null;
  function initCanvasInto(host) {
    lockBodyByGame();
    // LayaAir 3 实际渲染画布是 #layaCanvas（挂在 #layaContainer 下）；Browser.canvas.source 只是 2D 辅助画布
    var cv = layaCanvasEl || document.getElementById('layaCanvas') || document.querySelector('#layaContainer canvas');
    if (cv) {
      layaCanvasEl = cv;
      if (cv.parentNode !== host) host.appendChild(cv);
    }
    if (cv) {
      cv.style.touchAction = 'none';
      cv.style.position = 'absolute';
      cv.style.left = '0';
      cv.style.top = '0';
    }
    var fake = Laya.Browser.canvas && Laya.Browser.canvas.source;
    if (fake && fake !== cv && fake.parentNode === host) host.removeChild(fake);
    try { Laya.stage.updateCanvasSize(); } catch (e) {}
    Laya.stage.visible = true;
    return cv;
  }

  /* ---------- 通用小工具 ---------- */
  function detach(s) { try { if (s && s.parent) s.parent.removeChild(s); } catch (e) {} }
  function mkText(content, size, color, bold) {
    var t = new Laya.Text();
    t.text = content || '';
    t.fontSize = size;
    t.color = color || '#fff';
    t.bold = !!bold;
    return t;
  }
  function mkSprite(tex, w, h) {
    var s = new Laya.Sprite();
    s.texture = tex;
    s.size(w, h);
    return s;
  }
  function mkCentered(tex, w, h) {
    var s = mkSprite(tex, w, h);
    s.anchorX = 0.5; s.anchorY = 0.5;
    return s;
  }
  function addAnim(g, obj, to, dur, ease, delay, done) {
    var a = { obj: obj, to: to, t: 0, dur: Math.max(0.01, dur), delay: delay || 0, ease: ease || 'outCubic', done: done, from: {} };
    for (var k in to) if (Object.prototype.hasOwnProperty.call(to, k)) a.from[k] = obj[k];
    g.anims.push(a);
    return a;
  }
  function updateAnims(g, dt) {
    for (var i = g.anims.length - 1; i >= 0; i--) {
      var a = g.anims[i];
      if (a.delay > 0) { a.delay -= dt; if (a.delay > 0) continue; dt += 0; }
      a.t += dt;
      var p = Math.min(1, a.t / a.dur), e = K.ease[a.ease] ? K.ease[a.ease](p) : p;
      for (var k in a.to) if (Object.prototype.hasOwnProperty.call(a.to, k)) a.obj[k] = a.from[k] + (a.to[k] - a.from[k]) * e;
      if (p >= 1) {
        g.anims.splice(i, 1);
        if (a.done) { try { a.done(); } catch (e2) {} }
      }
    }
  }
  function addParticle(g, tex, x, y, opt) {
    opt = opt || {};
    var size = opt.size || 14;
    var s = mkCentered(tex, size, size);
    s.pos(x, y);
    if (opt.rotation != null) s.rotation = opt.rotation;
    s.alpha = opt.alpha == null ? 1 : opt.alpha;
    g.fxLayer.addChild(s);
    g.particles.push({
      s: s, vx: opt.vx == null ? K.rand(-120, 120) : opt.vx, vy: opt.vy == null ? K.rand(-180, 40) : opt.vy,
      ay: opt.ay == null ? 460 : opt.ay, vr: opt.vr == null ? K.rand(-6, 6) : opt.vr,
      life: opt.life || 0.65, max: opt.life || 0.65, shrink: opt.shrink !== false, fade: opt.fade !== false
    });
  }
  function updateParticles(g, dt) {
    for (var i = g.particles.length - 1; i >= 0; i--) {
      var p = g.particles[i];
      p.life -= dt;
      if (p.life <= 0) { detach(p.s); g.particles.splice(i, 1); continue; }
      p.vy += p.ay * dt;
      p.s.x += p.vx * dt; p.s.y += p.vy * dt; p.s.rotation += p.vr * dt;
      var k = p.life / p.max;
      if (p.fade) p.s.alpha = Math.min(1, k * 1.6);
      if (p.shrink) { p.s.scaleX = p.s.scaleY = Math.max(0.15, k); }
    }
  }
  function addFloater(g, txt, x, y, opt) {
    opt = opt || {};
    var t = mkText(txt, opt.size || 24, opt.color || '#ffe36e', true);
    t.align = 'center'; t.width = opt.width || 220;
    t.stroke = 3; t.strokeColor = opt.stroke || 'rgba(20,8,40,.85)';
    t.pos(x - (opt.width || 220) / 2, y);
    t.alpha = 1;
    g.fxLayer.addChild(t);
    g.floaters.push({ t: t, vy: opt.vy == null ? -74 : opt.vy, life: opt.life || 0.95, max: opt.life || 0.95, y0: y });
  }
  function updateFloaters(g, dt) {
    for (var i = g.floaters.length - 1; i >= 0; i--) {
      var f = g.floaters[i];
      f.life -= dt;
      if (f.life <= 0) { detach(f.t); g.floaters.splice(i, 1); continue; }
      var k = 1 - f.life / f.max;
      f.t.y = f.y0 + f.vy * k * f.max / 0.95 * (1 - 0.25 * k);
      f.t.alpha = k < 0.62 ? 1 : Math.max(0, (1 - k) / 0.38);
      var sc = k < 0.18 ? 0.7 + 0.55 * (k / 0.18) : (k < 0.3 ? 1.25 - 0.25 * ((k - 0.18) / 0.12) : 1);
      f.t.scaleX = f.t.scaleY = sc;
    }
  }
  function updateTimers(g, dt) {
    for (var i = g.timers.length - 1; i >= 0; i--) {
      var tm = g.timers[i];
      tm.t -= dt;
      if (tm.t <= 0) { g.timers.splice(i, 1); try { tm.fn(); } catch (e) {} }
    }
  }
  function after(g, sec, fn) { g.timers.push({ t: sec, fn: fn }); }

  /* ============================================================
     游戏一：消灭星星（PopStar）
     ============================================================ */
  function PopStarGame(root, api, host) {
    this.root = root; this.api = api; this.host = host;
    this.W = window.innerWidth; this.H = window.innerHeight;
    var si = safeInsets(); this.sat = si.sat; this.sab = si.sab;
    this.state = 'loading'; this.paused = false; this.destroyed = false;
    this.busy = false; this.pendingProp = '';
    this.sel = null; this.selKey = '';
    this.level = 1; this.banked = 0; this.levelScore = 0;
    this.t = 0; this.last = performance.now();
    this.anims = []; this.particles = []; this.floaters = []; this.timers = [];
    this.stars = []; this.grid = null;
    this.sound = new K.SoundKit(function () { try { return api.state().sound !== false; } catch (e) { return true; } });
    this._build();
  }
  PopStarGame.prototype.targetFor = function (lv) { return 1000 + (lv - 1) * 600; };

  PopStarGame.prototype.computeLayout = function () {
    var W = this.W, H = this.H, sat = this.sat || 0, sab = this.sab || 0;
    var cell = Math.max(24, Math.min(40, (Math.min(W, 430) - 14) / 10));
    var bw = cell * 10;
    var bx = Math.round((W - bw) / 2);
    var topSafe = 54 + sat, bottomReserve = 56 + sab;
    var boardTop = topSafe + 64;
    var panelX = Math.max(8, Math.round(W * 0.028)), panelW = W - panelX * 2;
    var panelBottom = H - bottomReserve - 6;
    var maxBoardTop = panelBottom - 62 - 8 - bw;
    if (boardTop > maxBoardTop) boardTop = Math.max(topSafe + 54, maxBoardTop);
    var panelY = boardTop + bw + 10;
    var panelH = Math.max(54, panelBottom - panelY);
    var showBubble = panelH >= 200;
    this.layout = {
      cell: cell, bw: bw, bx: bx, by: boardTop, sat: sat, sab: sab,
      panelX: panelX, panelY: panelY, panelW: panelW, panelH: panelH,
      barX: bx, barY: 92 + sat, barW: W - bx * 2, barH: 14,
      showBubble: showBubble,
      bubbleX: panelX + 116, bubbleY: panelY + 68, bubbleW: panelW - 128, bubbleH: panelH - 68 - 40
    };
    return this.layout;
  };

  PopStarGame.prototype._build = function () {
    var self = this;
    var L = this.computeLayout();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var items = [];
    function add(key, url) { items.push({ key: key, url: url }); }
    add('bg', K.getURL('pop_bg_' + this.W + '_' + this.H, function () { return K.makePopBgURL(self.W, self.H, dpr); }));
    add('mascot', K.getURL('pop_mascot', K.makeMascotURL));
    add('whiteSpark', K.getURL('pop_white_spark', K.makeWhiteSparkURL));
    for (var i = 0; i < 5; i++) {
      (function (idx) {
        add('star' + idx, K.getURL('pop_star_' + idx, function () { return K.makeStarURL(K.STAR_COLORS[idx]); }));
        add('spark' + idx, K.getURL('pop_spark_' + idx, function () { return K.makeSparkURL(K.STAR_COLORS[idx]); }));
      })(i);
    }
    add('boardPanel', K.getURL('pop_board_' + Math.round(L.bw), function () { return K.makePanelURL(L.bw + 8, L.bw + 8, { r: 20, top: 'rgba(21,26,80,.80)', bottom: 'rgba(8,12,44,.88)', border: 'rgba(160,180,255,.24)' }); }));
    add('bottomPanel', K.getURL('pop_bottom_' + this.W + '_' + Math.round(L.panelH), function () { return K.makePanelURL(L.panelW, Math.round(L.panelH), { r: 18, top: 'rgba(25,31,88,.88)', bottom: 'rgba(10,15,50,.90)', border: 'rgba(160,180,255,.22)' }); }));
    add('pill', K.getURL('pop_pill', function () { return K.makePanelURL(96, 28, { r: 14, top: 'rgba(38,44,112,.92)', bottom: 'rgba(18,22,70,.92)', border: 'rgba(255,220,130,.42)', shadowBlur: 6, shadowY: 2 }); }));
    add('barBg', K.getURL('pop_barbg_' + Math.round(L.barW), function () { return K.makePanelURL(L.barW, 14, { r: 7, top: 'rgba(9,12,40,.9)', bottom: 'rgba(15,20,58,.9)', border: 'rgba(255,255,255,.18)', shadowBlur: 0, shadowY: 0 }); }));
    if (L.showBubble) add('bubblePanel', K.getURL('pop_bubble_' + Math.round(L.bubbleW) + '_' + Math.round(L.bubbleH), function () { return K.makePanelURL(L.bubbleW, L.bubbleH, { r: 14, top: 'rgba(45,52,126,.86)', bottom: 'rgba(25,31,92,.9)', border: 'rgba(180,198,255,.3)', shadowBlur: 8, shadowY: 3 }); }));

    // 加载中遮罩
    var loading = document.createElement('div');
    loading.className = 'g-loading';
    loading.innerHTML = '<i></i><span>正在进入星星世界…</span>';
    try { document.querySelector('.g-page-premium').appendChild(loading); } catch (e) {}
    this.loadingEl = loading;

    K.loadMany(items).then(function (tex) {
      if (self.destroyed) return;
      self.tex = tex;
      self._setupScene();
      if (loading && loading.parentNode) loading.parentNode.removeChild(loading);
      self._loop();
    }).catch(function (err) {
      if (loading) loading.innerHTML = '<span>游戏资源加载失败，请返回重试</span>';
      K.toast('游戏加载失败：' + (err && err.message || err));
    });
  };

  PopStarGame.prototype._setupScene = function () {
    var self = this, L = this.layout, T = this.tex, W = this.W, H = this.H;
    // 背景
    this.bg = mkSprite(T.bg, W, H);
    this.bg.pos(0, 0);
    this.root.addChild(this.bg);
    // 闪烁星点
    this.twinkles = [];
    for (var i = 0; i < 14; i++) {
      var ts = mkCentered(T.whiteSpark, 10 + Math.random() * 12, 10 + Math.random() * 12);
      ts.pos(K.rand(10, W - 10), K.rand(90, H * 0.86));
      ts.alpha = 0.25 + Math.random() * 0.4;
      this.root.addChild(ts);
      this.twinkles.push({ s: ts, ph: Math.random() * 6.28, sp: 0.8 + Math.random() * 1.6, base: 0.3 + Math.random() * 0.35 });
    }
    // 棋盘底板
    this.boardPanel = mkSprite(T.boardPanel, L.bw + 8, L.bw + 8);
    this.boardPanel.pos(L.bx - 4, L.by - 4);
    this.root.addChild(this.boardPanel);

    this.glowLayer = new Laya.Sprite(); this.root.addChild(this.glowLayer);
    this.starLayer = new Laya.Sprite(); this.root.addChild(this.starLayer);
    this.fxLayer = new Laya.Sprite(); this.root.addChild(this.fxLayer);
    this.hudLayer = new Laya.Sprite(); this.root.addChild(this.hudLayer);

    // HUD：关卡徽章、目标、进度条（跟随顶部安全区下移）
    var sat = L.sat || 0;
    this.pill = mkSprite(T.pill, 96, 28); this.pill.pos(L.bx, 56 + sat); this.hudLayer.addChild(this.pill);
    this.lvText = mkText('第 1 关', 15, '#fff3c4', true);
    this.lvText.align = 'center'; this.lvText.width = 96; this.lvText.pos(L.bx, 61 + sat); this.hudLayer.addChild(this.lvText);
    this.targetText = mkText('目标 1000', 13, '#ffe0a0', true);
    this.targetText.align = 'right'; this.targetText.width = 160; this.targetText.pos(W - L.bx - 160, 61 + sat); this.hudLayer.addChild(this.targetText);

    this.barBg = mkSprite(T.barBg, L.barW, L.barH); this.barBg.pos(L.barX, L.barY); this.hudLayer.addChild(this.barBg);
    this.barFill = new Laya.Sprite(); this.barFill.pos(L.barX, L.barY); this.hudLayer.addChild(this.barFill);
    this.barShine = mkCentered(T.whiteSpark, 22, 22); this.barShine.alpha = 0; this.hudLayer.addChild(this.barShine);
    this.progText = mkText('0 / 1000', 10, '#ffffff', true);
    this.progText.align = 'center'; this.progText.width = L.barW; this.progText.pos(L.barX, L.barY + 1); this.hudLayer.addChild(this.progText);

    // 底部信息面板
    this.bottomPanel = mkSprite(T.bottomPanel, L.panelW, L.panelH); this.bottomPanel.pos(L.panelX, L.panelY); this.hudLayer.addChild(this.bottomPanel);
    var compact = L.panelH < 108;
    this.compact = compact;
    this.mascot = mkCentered(T.mascot, compact ? 46 : 84, compact ? 46 : 84);
    if (!compact) {
      this.mascot.pos(L.panelX + 50, L.panelY + L.panelH * 0.46);
      this.hudLayer.addChild(this.mascot);
    }
    var tx = compact ? L.panelX + 16 : L.panelX + 96;
    var tw = compact ? L.panelW - 32 : L.panelW - 104;
    this.tx = tx; this.tw = tw;
    if (L.showBubble) {
      this.mascot.x = L.panelX + 60;
      this.mascot.y = L.panelY + L.panelH * 0.45;
      var bub = mkSprite(T.bubblePanel, L.bubbleW, L.bubbleH);
      bub.pos(L.bubbleX, L.bubbleY); this.hudLayer.addChild(bub);
      this.bubbleTitle = mkText('', 14, '#fff3c4', true); this.bubbleTitle.width = L.bubbleW - 24; this.bubbleTitle.pos(L.bubbleX + 12, L.bubbleY + 11); this.hudLayer.addChild(this.bubbleTitle);
      this.bubbleTip = mkText('', 11.5, '#c9d6ff', false); this.bubbleTip.width = L.bubbleW - 24; this.bubbleTip.pos(L.bubbleX + 12, L.bubbleY + 36); this.bubbleTip.wordWrap = true; this.bubbleTip.leading = 5; this.hudLayer.addChild(this.bubbleTip);
      this.bubbleFoot = mkText('', 10.5, '#9fb2ea', true); this.bubbleFoot.width = L.bubbleW - 24; this.bubbleFoot.pos(L.bubbleX + 12, L.bubbleY + L.bubbleH - 26); this.hudLayer.addChild(this.bubbleFoot);
    }
    this.lblScore = mkText('本关得分', 11, '#aebcf0', true); this.lblScore.pos(tx, L.panelY + (compact ? 7 : 12)); this.hudLayer.addChild(this.lblScore);
    this.scoreText = mkText('0', compact ? 26 : 34, '#ffe36e', true); this.scoreText.pos(tx, L.panelY + (compact ? 19 : 25)); this.hudLayer.addChild(this.scoreText);
    this.needText = mkText('', 11, '#d7e1ff', true); this.needText.align = 'right'; this.needText.width = compact ? 200 : tw;
    this.needText.pos(compact ? L.panelX + L.panelW - 16 - 200 : tx, L.panelY + (compact ? 17 : 32)); this.hudLayer.addChild(this.needText);
    this.remainText = mkText('', 11, '#9fb0e8', false); this.remainText.align = 'right'; this.remainText.width = compact ? 200 : tw;
    this.remainText.pos(compact ? L.panelX + L.panelW - 16 - 200 : tx, L.panelY + (compact ? 33 : 50)); this.hudLayer.addChild(this.remainText);
    this.hintText = mkText('', 12, '#ffe08a', true); this.hintText.align = 'center'; this.hintText.width = L.panelW - 20;
    this.hintText.pos(L.panelX + 10, L.panelY + L.panelH - (compact ? 23 : 30)); this.hudLayer.addChild(this.hintText);

    // 新盘
    this._newBoard(false);
    this._refreshHud();
    this._bindInput();
    this._showIntro();
  };

  PopStarGame.prototype._bindInput = function () {
    var self = this;
    this.canvas = document.getElementById('layaCanvas') || document.querySelector('#gLayaHost canvas');
    this._onDown = function (ev) {
      if (self.destroyed || self.state !== 'playing' || self.paused) return;
      if (ev.cancelable) ev.preventDefault();
      self.sound.unlock();
      if (self.busy || self.anims.length) return;
      var rect = self.canvas.getBoundingClientRect();
      var x = (ev.clientX - rect.left) * (self.W / rect.width);
      var y = (ev.clientY - rect.top) * (self.H / rect.height);
      self._onTap(x, y);
    };
    this.canvas.addEventListener('pointerdown', this._onDown, { passive: false });
  };

  PopStarGame.prototype._xFor = function (c) { return this.layout.bx + this.layout.cell * (c + 0.5); };
  PopStarGame.prototype._yFor = function (r) { return this.layout.by + this.layout.cell * (r + 0.5); };

  PopStarGame.prototype._emptyGrid = function () {
    var g = [];
    for (var r = 0; r < 10; r++) { g.push([]); for (var c = 0; c < 10; c++) g[r].push(null); }
    return g;
  };

  PopStarGame.prototype._clearStars = function () {
    for (var i = 0; i < this.stars.length; i++) {
      var st = this.stars[i];
      detach(st.sprite); detach(st.glow);
    }
    this.stars = [];
    this.sel = null; this.selKey = '';
  };

  PopStarGame.prototype._makeStar = function (color, r, c, appear) {
    var L = this.layout, st = { color: color, r: r, c: c };
    var size = L.cell * 0.92;
    st.glow = mkCentered(this.tex.whiteSpark, L.cell * 1.5, L.cell * 1.5);
    st.glow.pos(this._xFor(c), this._yFor(r));
    st.glow.alpha = 0; st.glow.visible = false;
    this.glowLayer.addChild(st.glow);
    st.sprite = mkCentered(this.tex['star' + color], size, size);
    st.sprite.pos(this._xFor(c), this._yFor(r));
    this.starLayer.addChild(st.sprite);
    if (appear) {
      st.sprite.scaleX = st.sprite.scaleY = 0.1; st.sprite.alpha = 0;
      var delay = (9 - r) * 0.018 + c * 0.008;
      addAnim(this, st.sprite, { scaleX: 1, scaleY: 1, alpha: 1 }, 0.26, 'outBack', delay);
    }
    st.id = this.stars.length + Math.random();
    this.stars.push(st);
    return st;
  };

  PopStarGame.prototype._newBoard = function (withAppear) {
    this._clearStars();
    this.grid = this._emptyGrid();
    var tries = 0, ok = false, arr;
    while (!ok && tries < 12) {
      tries++;
      arr = [];
      for (var r = 0; r < 10; r++) {
        this.grid[r] = [];
        for (var c = 0; c < 10; c++) {
          var col = K.rnd(0, 4);
          arr.push(col);
        }
      }
      // 用临时网格检测是否有可消组
      var tmp = this._gridFromColors(arr);
      this.grid = tmp;
      ok = this._hasMoves();
    }
    this.grid = this._gridFromColors(arr);
    this.stars = [];
    for (var rr = 9; rr >= 0; rr--) {
      for (var cc = 0; cc < 10; cc++) {
        var color = arr[rr * 10 + cc];
        var st = this._makeStar(color, rr, cc, withAppear);
        this.grid[rr][cc] = st;
      }
    }
    this.busy = false; this.pendingProp = '';
    this._refreshHud();
  };

  PopStarGame.prototype._gridFromColors = function (arr) {
    var g = this._emptyGrid();
    for (var r = 9; r >= 0; r--) for (var c = 0; c < 10; c++) g[r][c] = { color: arr[r * 10 + c], r: r, c: c };
    return g;
  };

  PopStarGame.prototype._hasMoves = function () {
    var g = this.grid;
    for (var r = 0; r < 10; r++) for (var c = 0; c < 10; c++) {
      var st = g[r][c]; if (!st) continue;
      if (c < 9 && g[r][c + 1] && g[r][c + 1].color === st.color) return true;
      if (r < 9 && g[r + 1][c] && g[r + 1][c].color === st.color) return true;
    }
    return false;
  };

  PopStarGame.prototype._findGroup = function (r, c) {
    var g = this.grid, start = g[r][c];
    if (!start) return [];
    var color = start.color, seen = {}, out = [], q = [[r, c]];
    seen[r + ',' + c] = 1;
    while (q.length) {
      var cur = q.pop(), cr = cur[0], cc = cur[1], st = g[cr][cc];
      if (!st || st.color !== color) continue;
      out.push(st);
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var i = 0; i < 4; i++) {
        var nr = cr + dirs[i][0], nc = cc + dirs[i][1];
        if (nr < 0 || nr > 9 || nc < 0 || nc > 9) continue;
        var key = nr + ',' + nc;
        if (!seen[key] && g[nr][nc] && g[nr][nc].color === color) { seen[key] = 1; q.push([nr, nc]); }
      }
    }
    return out;
  };
  function groupKey(list) {
    return list.map(function (s) { return s.r + ':' + s.c; }).sort().join(',');
  }

  PopStarGame.prototype._clearSelVisual = function () {
    if (this.sel) {
      for (var i = 0; i < this.sel.length; i++) {
        var st = this.sel[i];
        if (st.glow) { st.glow.visible = false; st.glow.alpha = 0; }
        if (st.sprite) { st.sprite.scaleX = 1; st.sprite.scaleY = 1; }
      }
    }
    this.sel = null; this.selKey = '';
  };

  PopStarGame.prototype._selectGroup = function (group) {
    this._clearSelVisual();
    this.sel = group;
    this.selKey = groupKey(group);
    this.pendingProp = ''; this.api.setPropActive(null, false);
    for (var i = 0; i < group.length; i++) {
      var st = group[i];
      st.glow.visible = true; st.glow.alpha = 0.6;
    }
    this.sound.select(group.length);
    this._refreshHint();
  };

  PopStarGame.prototype._refreshHint = function () {
    if (!this.hintText) return;
    var bt = '', bp = '', style = 0;
    if (this.pendingProp === 'hammer') { this.hintText.text = '🔨 点一颗星星，用锤子把它砸掉'; this.hintText.color = '#ffd166'; bt = '锤子已就绪'; bp = '点一颗星星，把它砸掉！'; }
    else if (this.pendingProp === 'bomb') { this.hintText.text = '💣 点一颗星星，炸掉周围 3×3'; this.hintText.color = '#ff9b8a'; bt = '炸弹已就绪'; bp = '点一颗星星，炸掉周围 3×3 的范围！'; }
    else if (this.sel && this.sel.length >= 2) {
      var n = this.sel.length, pts = n * n * 5;
      this.hintText.text = '已选 ' + n + ' 颗星星 · 再点一次消除 +' + pts + ' 分';
      this.hintText.color = '#ffe36e';
      bt = '已选中 ' + n + ' 颗星星'; bp = '再点一下同一组，就能消除并拿到 +' + pts + ' 分！';
    } else {
      this.hintText.text = '点选相邻同色星星（2 颗以上）';
      this.hintText.color = '#c9d5ff';
      var target = this.targetFor(this.level), diff = target - this.levelScore;
      if (diff > 0) { bt = '还差 ' + diff + ' 分就过关！'; bp = '优先消掉零散的小颜色，把同色大组留到最后连爆，分数翻倍涨。'; }
      else { bt = '已经达标啦！'; bp = '继续消除冲高分：一次消 10 颗以上有连消加成，剩余 10 颗内还有清盘奖励。'; }
    }
    if (this.bubbleTitle) {
      this.bubbleTitle.text = bt; this.bubbleTip.text = bp;
      var target2 = this.targetFor(this.level), best = 0;
      try { best = this.api.best('popstar') || 0; } catch (e) {}
      if (this.sel && this.sel.length >= 2) {
        var cn = this.sel.length;
        this.bubbleFoot.text = '参考：一次消 10 颗 = 250 分 · 15 颗 = 1125 分';
        this.bubbleFoot.color = '#ffd98a';
      } else {
        this.bubbleFoot.text = '本机最高 ' + best + ' 分 · 三星目标 ' + Math.ceil(target2 * 1.8) + ' 分';
        this.bubbleFoot.color = '#9fb2ea';
      }
    }
  };

  PopStarGame.prototype._refreshHud = function () {
    if (!this.hudLayer) return;
    var total = this.banked + this.levelScore;
    var target = this.targetFor(this.level);
    var pct = K.clamp(this.levelScore / target, 0, 1);
    var L = this.layout;
    this.lvText.text = '第 ' + this.level + ' 关';
    this.targetText.text = '目标 ' + target;
    this.progText.text = this.levelScore + ' / ' + target;
    this.scoreText.text = String(this.levelScore);
    var diff = target - this.levelScore;
    this.needText.text = diff > 0 ? ('还差 ' + diff + ' 达标') : '已达标 · 继续拿高分';
    this.needText.color = diff > 0 ? '#d7e1ff' : '#9ff0b8';
    this.remainText.text = '剩余 ' + this.stars.length + ' 颗星星';
    this.barFill.graphics.clear();
    var fw = Math.max(0, L.barW * pct);
    if (fw > 2) {
      this.barFill.graphics.drawRect(0, 0, fw, L.barH, pct >= 1 ? '#7cf2a6' : '#ffd75e');
      this.barFill.graphics.drawRect(0, 0, fw, 4, 'rgba(255,255,255,.35)');
    }
    if (fw > 4) { this.barShine.visible = true; this.barShine.alpha = 0.75; this.barShine.x = L.barX + fw; this.barShine.y = L.barY + L.barH / 2; }
    else { this.barShine.visible = false; }
    var sc = document.getElementById('gScore'); if (sc) sc.textContent = String(total);
    var sub = document.getElementById('gPsub'); if (sub) sub.textContent = '第 ' + this.level + ' 关 · 目标 ' + target + ' 分';
    this._refreshHint();
  };

  PopStarGame.prototype._onTap = function (x, y) {
    var L = this.layout;
    var c = Math.floor((x - L.bx) / L.cell), r = Math.floor((y - L.by) / L.cell);
    if (r < 0 || r > 9 || c < 0 || c > 9) { if (this.pendingProp) { this._cancelPendingProp(); } else if (this.sel) { this._clearSelVisual(); this._refreshHint(); } return; }
    var st = this.grid[r][c];
    if (this.pendingProp) {
      if (!st) { K.toast('请点一颗有星星的格子'); return; }
      this._applyPendingProp(st);
      return;
    }
    if (!st) { if (this.sel) { this._clearSelVisual(); this._refreshHint(); } return; }
    var group = this._findGroup(r, c);
    if (group.length < 2) {
      if (this.sel) { this._clearSelVisual(); this._refreshHint(); }
      this.sound.miss();
      // 小抖动
      var sp = st.sprite, self = this;
      addAnim(this, sp, { scaleX: 0.86, scaleY: 0.86 }, 0.07, 'outQuad', 0, function () {
        addAnim(self, sp, { scaleX: 1, scaleY: 1 }, 0.12, 'outBack');
      });
      return;
    }
    var key = groupKey(group);
    if (this.sel && this.selKey === key) {
      this._eliminate(group, true);
    } else {
      this._selectGroup(group);
    }
  };

  PopStarGame.prototype._cancelPendingProp = function () {
    this.pendingProp = '';
    this.api.setPropActive(null, false);
    this._refreshHint();
  };

  PopStarGame.prototype._applyPendingProp = function (st) {
    var prop = this.pendingProp;
    if (!prop) return;
    if (!this.api.consume(prop)) { K.toast('道具不足，签到或竹币兑换'); this._cancelPendingProp(); return; }
    this.pendingProp = '';
    this.api.setPropActive(null, false);
    var cells = [], r = st.r, c = st.c;
    if (prop === 'hammer') {
      if (this.grid[r][c]) cells.push(this.grid[r][c]);
    } else {
      for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
        var rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 9 && this.grid[rr][cc]) cells.push(this.grid[rr][cc]);
      }
    }
    if (!cells.length) { this._refreshHint(); return; }
    this._clearSelVisual();
    this.busy = true;
    this.sound.unlock();
    if (prop === 'hammer') this.sound.pop(3); else this.sound.boom();
    addFloater(this, prop === 'hammer' ? '🔨 锤子！' : '💥 炸弹！', this._xFor(c), this._yFor(r) - 8, { size: 22, color: prop === 'hammer' ? '#ffe08a' : '#ff9f8a', width: 180 });
    // 粒子
    for (var i = 0; i < cells.length; i++) {
      var cs = cells[i];
      for (var k = 0; k < 6; k++) {
        addParticle(this, this.tex['spark' + cs.color], this._xFor(cs.c), this._yFor(cs.r), { size: K.rand(8, 16), vx: K.rand(-180, 180), vy: K.rand(-230, 30), life: K.rand(0.4, 0.75) });
      }
    }
    // 移除星星
    for (var j = 0; j < cells.length; j++) {
      var s2 = cells[j];
      if (this.grid[s2.r][s2.c] === s2) this.grid[s2.r][s2.c] = null;
      var idx = this.stars.indexOf(s2); if (idx >= 0) this.stars.splice(idx, 1);
      (function (star) {
        detach(star.glow);
        addAnim(this, star.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-2, 2), alpha: 0 }, 0.18, 'inQuad', 0, function () { detach(star.sprite); });
      }).call(this, s2);
    }
    this._refreshHud();
    var self = this;
    after(this, 0.2, function () { self._applyGravityAndContinue(); });
  };

  PopStarGame.prototype._eliminate = function (group, allowBonus) {
    var n = group.length, pts = n * n * 5;
    var cx = 0, cy = 0;
    for (var i = 0; i < group.length; i++) { cx += this._xFor(group[i].c); cy += this._yFor(group[i].r); }
    cx /= n; cy /= n;
    this._clearSelVisual();
    this.busy = true;
    this.levelScore += pts;
    this.sound.unlock();
    this.sound.pop(n);
    // 粒子 + 移除
    for (var j = 0; j < group.length; j++) {
      var s = group[j];
      if (this.grid[s.r][s.c] === s) this.grid[s.r][s.c] = null;
      var idx = this.stars.indexOf(s); if (idx >= 0) this.stars.splice(idx, 1);
      var pn = Math.min(5, 2 + Math.floor(n / 4));
      for (var k = 0; k < pn; k++) {
        addParticle(this, this.tex['spark' + s.color], this._xFor(s.c), this._yFor(s.r), {
          size: K.rand(7, 15), vx: K.rand(-170, 170), vy: K.rand(-220, 20), life: K.rand(0.4, 0.8), vr: K.rand(-8, 8)
        });
      }
      addParticle(this, this.tex.whiteSpark, this._xFor(s.c), this._yFor(s.r), { size: K.rand(10, 18), vx: K.rand(-60, 60), vy: K.rand(-140, -20), life: 0.42 });
      (function (star, delay) {
        addAnim(this, star.sprite, { scaleX: 1.32, scaleY: 1.32, alpha: 1 }, 0.07, 'outQuad', delay, function () {
          addAnim(this, star.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-1.6, 1.6), alpha: 0 }, 0.17, 'inQuad', 0, function () { detach(star.sprite); });
        }.bind(this));
        detach(star.glow);
      }).call(this, s, Math.random() * 0.04);
    }
    addFloater(this, '+' + pts, cx, cy - 10, { size: n >= 10 ? 32 : 26, color: '#ffe36e', stroke: 'rgba(40,10,60,.9)' });
    if (n >= 8) {
      var cheer = n >= 15 ? '太厉害了！' : (n >= 10 ? '超棒连消！' : '漂亮！');
      addFloater(this, cheer, cx, cy - 48, { size: 18, color: '#ffb3c9', width: 200, life: 1.05, vy: -56 });
    }
    // 得分数字轻跳
    var self = this;
    this.scoreText.scaleX = this.scoreText.scaleY = 1.28;
    addAnim(this, this.scoreText, { scaleX: 1, scaleY: 1 }, 0.22, 'outBack');
    this._refreshHud();
    after(this, 0.2, function () { self._applyGravityAndContinue(); });
  };

  PopStarGame.prototype._applyGravityAndContinue = function () {
    var g = this.grid, W = 10, H = 10;
    var finalGrid = this._emptyGrid();
    // 1) 各列下落
    for (var c = 0; c < W; c++) {
      var write = H - 1;
      for (var r = H - 1; r >= 0; r--) {
        if (g[r][c]) { finalGrid[write][c] = g[r][c]; write--; }
      }
    }
    // 2) 空列左移
    var shifted = this._emptyGrid(), tc = 0;
    for (var cc = 0; cc < W; cc++) {
      var has = false;
      for (var rr = 0; rr < H; rr++) if (finalGrid[rr][cc]) { has = true; break; }
      if (has) {
        for (var rr2 = 0; rr2 < H; rr2++) shifted[rr2][tc] = finalGrid[rr2][cc];
        tc++;
      }
    }
    this.grid = shifted;
    var moving = 0, maxDur = 0.24;
    var self = this;
    var _loop = function (star) {
      var nr = star.r, nc = star.c, found = false;
      for (var rr3 = 0; rr3 < H && !found; rr3++) for (var cc3 = 0; cc3 < W; cc3++) {
        if (shifted[rr3][cc3] === star) { nr = rr3; nc = cc3; found = true; break; }
      }
      if (!found) return;
      var tx = self._xFor(nc), ty = self._yFor(nr);
      var dx = tx - star.sprite.x, dy = ty - star.sprite.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        star.r = nr; star.c = nc;
        var dist = Math.abs(dy) / self.layout.cell + Math.abs(dx) / self.layout.cell * 0.35;
        var dur = Math.min(0.46, 0.18 + dist * 0.032);
        if (dur > maxDur) maxDur = dur;
        moving++;
        star.sprite.scaleX = 1; star.sprite.scaleY = 1;
        if (star.glow) star.glow.pos(tx, ty);
        addAnim(this, star.sprite, { x: tx, y: ty }, dur, dist > 2 ? 'outCubic' : 'outQuad', 0, function () { moving--; if (moving === 0) self._afterGravity(); });
      } else { star.r = nr; star.c = nc; }
    };
    for (var i = 0; i < this.stars.length; i++) _loop.call(this, this.stars[i]);
    if (moving === 0) { this._afterGravity(); }
    else { if (this.sound.on) this.sound.tone(300, 0.12, { type: 'sine', vol: 0.03, to: 180 }); }
  };

  PopStarGame.prototype._afterGravity = function () {
    if (this.destroyed) return;
    // 重新按行列重排引用 & 刷新星位（保险）
    for (var r = 0; r < 10; r++) for (var c = 0; c < 10; c++) {
      var st = this.grid[r][c];
      if (st) { st.r = r; st.c = c; st.sprite.x = this._xFor(c); st.sprite.y = this._yFor(r); st.sprite.scaleX = 1; st.sprite.scaleY = 1; st.sprite.alpha = 1; }
    }
    this.busy = false;
    this._refreshHud();
    if (this.state !== 'playing') return;
    if (this._hasMoves()) { this.busy = false; return; }
    this._settleLevel();
  };

  PopStarGame.prototype._settleLevel = function () {
    if (this.state !== 'playing') return;
    this.busy = true;
    this.state = 'settling';
    var self = this;
    var remain = this.stars.length;
    var bonus = remain <= 10 ? Math.max(0, 2000 - remain * remain * 20) : 0;
    if (bonus > 0) {
      this.levelScore += bonus;
      this.sound.bonus();
      addFloater(this, '清盘奖励 +' + bonus, this.W / 2, this.layout.by + this.layout.bw * 0.45, { size: 26, color: '#9ff0b8', width: 300, life: 1.3, vy: -40 });
      for (var i = 0; i < 26; i++) {
        addParticle(this, this.tex['spark' + K.rnd(0, 4)], K.rand(this.layout.bx, this.layout.bx + this.layout.bw), K.rand(this.layout.by, this.layout.by + this.layout.bw), { size: K.rand(10, 18), vx: K.rand(-100, 100), vy: K.rand(-220, -40), life: K.rand(0.6, 1.1) });
      }
      this._refreshHud();
    }
    var passed = this.levelScore >= this.targetFor(this.level);
    this.api.addScore('popstar', this.banked + this.levelScore);
    this.sound.stopMusic();
    after(this, bonus > 0 ? 0.95 : 0.45, function () {
      if (self.destroyed) return;
      if (passed) self._showWin(); else self._showFail();
    });
  };

  PopStarGame.prototype._overlay = function (html) {
    var o = document.getElementById('gOverlay');
    if (o) { o.innerHTML = html; o.classList.add('show'); }
    return o;
  };
  PopStarGame.prototype._hideOverlay = function () {
    var o = document.getElementById('gOverlay');
    if (o) { o.classList.remove('show'); o.innerHTML = ''; }
  };

  PopStarGame.prototype._showIntro = function () {
    this.state = 'intro';
    var self = this;
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🌟</div>' +
      '<h3>消灭星星</h3>' +
      '<p class="g-ovlead">点一下选中相邻同色的星星，再点一下把它们消掉。关卡无限，一关比一关目标更高！</p>' +
      '<div class="g-ovlist">' +
      '<div><i>👆</i><span>相邻同色 2 颗以上才能消除，一次消得越多分越高</span></div>' +
      '<div><i>🏆</i><span>无星可消时结算，达到目标分数进入下一关</span></div>' +
      '<div><i>🔨</i><span>锤子、炸弹、洗牌道具：每日签到领竹币兑换</span></div>' +
      '</div>' +
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPopStart">开始摘星 ›</button></div>' +
      '</div>'
    );
    var btn = document.getElementById('gPopStart');
    if (btn) btn.onclick = function () { self._startRun(); };
  };

  PopStarGame.prototype._startRun = function () {
    this._hideOverlay();
    this.sound.unlock();
    this.sound.click();
    this.level = 1; this.banked = 0; this.levelScore = 0;
    this.state = 'playing'; this.paused = false; this.busy = false;
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  };

  PopStarGame.prototype._showWin = function () {
    this.state = 'win';
    var self = this;
    var target = this.targetFor(this.level), ratio = this.levelScore / target;
    var stars = ratio >= 1.8 ? 3 : (ratio >= 1.35 ? 2 : 1);
    var medals = '';
    for (var i = 0; i < 3; i++) medals += '<span class="' + (i < stars ? '' : 'off') + '">⭐</span>';
    this.sound.fanfare();
    for (var k = 0; k < 34; k++) {
      addParticle(this, this.tex['spark' + K.rnd(0, 4)], K.rand(this.layout.bx, this.layout.bx + this.layout.bw), K.rand(this.layout.by, this.layout.by + this.layout.bw * 0.7), { size: K.rand(12, 20), vx: K.rand(-160, 160), vy: K.rand(-320, -80), life: K.rand(0.8, 1.4), ay: 240 });
    }
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🎉</div>' +
      '<div class="g-ovmedals">' + medals + '</div>' +
      '<h3>第 ' + this.level + ' 关通过！</h3>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + (this.banked + this.levelScore) + '</b><small>累计总分</small></div>' +
      '<div><b>' + target + '</b><small>本关目标</small></div>' +
      '</div>' +
      '<p class="g-ovnext">下一关：第 ' + (this.level + 1) + ' 关 · 目标 ' + this.targetFor(this.level + 1) + ' 分</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPopNext">进入第 ' + (this.level + 1) + ' 关 ›</button>' +
      '<button class="btn g-bigbtn" id="gPopHub">返回大厅</button>' +
      '</div></div>'
    );
    var next = document.getElementById('gPopNext'), hub = document.getElementById('gPopHub');
    if (next) next.onclick = function () { self._nextLevel(); };
    if (hub) hub.onclick = function () { self.api.exit(); };
  };

  PopStarGame.prototype._nextLevel = function () {
    this._hideOverlay();
    this.sound.unlock(); this.sound.click();
    this.level++;
    this.banked += this.levelScore;
    this.levelScore = 0;
    this.state = 'playing'; this.paused = false; this.busy = false;
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  };

  PopStarGame.prototype._showFail = function () {
    this.state = 'fail';
    var self = this;
    var target = this.targetFor(this.level);
    this.sound.fail();
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">💫</div>' +
      '<h3>差一点点过关</h3>' +
      '<p>本关目标 <b style="color:#ffe36e">' + target + '</b> 分，你拿到了 <b style="color:#ffe36e">' + this.levelScore + '</b> 分。</p>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + target + '</b><small>目标分数</small></div>' +
      '<div><b>' + (this.banked + this.levelScore) + '</b><small>累计总分</small></div>' +
      '</div>' +
      '<p style="color:#ffd98a;font-size:11.5px">小技巧：多攒大组星星，一次消得越多分越高；剩余 10 颗以内还有清盘奖励。</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPopRetry">再试一次</button>' +
      '<button class="btn g-bigbtn" id="gPopHub2">返回大厅</button>' +
      '</div></div>'
    );
    var retry = document.getElementById('gPopRetry'), hub = document.getElementById('gPopHub2');
    if (retry) retry.onclick = function () { self._retry(); };
    if (hub) hub.onclick = function () { self.api.exit(); };
  };

  PopStarGame.prototype._retry = function () {
    this._hideOverlay();
    this.sound.unlock(); this.sound.click();
    this.levelScore = 0;
    this.state = 'playing'; this.paused = false; this.busy = false;
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  };

  PopStarGame.prototype._shuffle = function () {
    if (this.state !== 'playing' || this.paused || this.busy) return;
    if (this.pendingProp) this._cancelPendingProp();
    this._clearSelVisual();
    if (!this.api.consume('shuffle')) { K.toast('洗牌道具不足，签到或竹币兑换'); return; }
    this.busy = true;
    this.sound.unlock(); this.sound.shuffle();
    var self = this;
    var colors = this.stars.map(function (s) { return s.color; });
    // 旧星收起
    var old = this.stars.slice();
    this._clearStars();
    this.stars = [];
    for (var i = 0; i < old.length; i++) {
      (function (st) {
        addAnim(self, st.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-2, 2), alpha: 0 }, 0.16, 'inQuad', 0, function () { detach(st.sprite); detach(st.glow); });
      })(old[i]);
    }
    this._refreshHint();
    after(this, 0.2, function () {
      if (self.destroyed) return;
      var arr = colors.slice();
      if (arr.length < 12) { arr = []; for (var n = 0; n < 100; n++) arr.push(K.rnd(0, 4)); }
      var grid = null, tries = 0;
      while (tries < 18) {
        tries++;
        // 洗牌
        for (var s1 = arr.length - 1; s1 > 0; s1--) { var j = Math.floor(Math.random() * (s1 + 1)); var tmp = arr[s1]; arr[s1] = arr[j]; arr[j] = tmp; }
        grid = self._emptyGrid();
        var idx = 0;
        for (var r = 9; r >= 0 && idx < arr.length; r--) for (var c = 0; c < 10 && idx < arr.length; c++) {
          grid[r][c] = { color: arr[idx++], r: r, c: c };
        }
        self.grid = grid;
        if (self._hasMoves()) break;
        grid = null;
      }
      if (!grid) {
        // 兜底：重排整盘
        arr = []; for (var n2 = 0; n2 < 100; n2++) arr.push(K.rnd(0, 4));
        grid = self._emptyGrid();
        for (var r2 = 0; r2 < 10; r2++) for (var c2 = 0; c2 < 10; c2++) grid[r2][c2] = { color: arr[r2 * 10 + c2], r: r2, c: c2 };
      }
      self.grid = grid;
      self.stars = [];
      for (var rr = 9; rr >= 0; rr--) for (var cc = 0; cc < 10; cc++) {
        var cell = self.grid[rr][cc];
        if (!cell) continue;
        var star = self._makeStar(cell.color, rr, cc, true);
        self.grid[rr][cc] = star;
      }
      self.busy = false;
      self._refreshHud();
    });
  };

  PopStarGame.prototype.useProp = function (name) {
    if (this.state !== 'playing' || this.paused) { K.toast('开始游戏后再使用道具'); return; }
    if (this.busy) { K.toast('稍等一下再用道具'); return; }
    if (name === 'shuffle') { this._shuffle(); return; }
    if (name !== 'hammer' && name !== 'bomb') return;
    var stt = this.api.state();
    if ((stt.props[name] || 0) <= 0) { K.toast('道具不足，签到或竹币兑换'); return; }
    if (this.pendingProp === name) { this._cancelPendingProp(); return; }
    this._clearSelVisual();
    this.pendingProp = name;
    this.api.setPropActive(name, true);
    this.sound.unlock(); this.sound.click();
    this._refreshHint();
  };

  PopStarGame.prototype.key = function (e) {
    if (e.type !== 'keydown') return;
    if (e.key === 'Escape' && this.pendingProp) { this._cancelPendingProp(); }
    if (e.key === ' ' || e.key === 'Enter') {
      if (this.state === 'intro') { this._startRun(); }
    }
  };

  PopStarGame.prototype.canPause = function () { return this.state === 'playing'; };
  PopStarGame.prototype.isPaused = function () { return this.paused; };
  PopStarGame.prototype.pause = function () {
    if (this.paused) return;
    this.paused = true;
    this.sound.stopMusic();
  };
  PopStarGame.prototype.resume = function () {
    if (!this.paused) return;
    this.paused = false;
    this.last = performance.now();
    if (this.state === 'playing') { this.sound.unlock(); this.sound.startMusic('pop'); }
  };
  PopStarGame.prototype.setSound = function (on) {
    this.sound.setEnabled(on);
    if (on && this.state === 'playing' && !this.paused) { this.sound.unlock(); this.sound.startMusic('pop'); }
  };

  PopStarGame.prototype._loop = function () {
    if (this.destroyed) return;
    var self = this;
    var step = function (now) {
      if (self.destroyed) return;
      var dt = Math.min(0.05, Math.max(0, (now - self.last) / 1000));
      self.last = now;
      if (!self.paused) {
        self.t += dt;
        updateTimers(self, dt);
        updateAnims(self, dt);
        updateParticles(self, dt);
        updateFloaters(self, dt);
        // 选中脉冲
        if (self.sel) {
          for (var i = 0; i < self.sel.length; i++) {
            var st = self.sel[i];
            var pl = 1.12 + 0.055 * Math.sin(self.t * 9 + i * 0.5);
            if (st.sprite && st.sprite.alpha > 0.5) { st.sprite.scaleX = pl; st.sprite.scaleY = pl; }
            if (st.glow) st.glow.alpha = 0.55 + 0.25 * Math.sin(self.t * 7 + i * 0.6);
          }
        }
        // 吉祥物 & 星星闪
        if (self.mascot) {
          var baseY = self.layout.showBubble ? self.layout.panelY + self.layout.panelH * 0.45 : self.layout.panelY + self.layout.panelH * 0.46;
          self.mascot.y = baseY + Math.sin(self.t * 2.4) * 4;
          self.mascot.rotation = Math.sin(self.t * 1.8) * 0.06;
        }
        for (var k = 0; k < self.twinkles.length; k++) {
          var tw = self.twinkles[k];
          tw.s.alpha = tw.base + 0.28 * Math.sin(self.t * tw.sp + tw.ph);
        }
        if (self.barShine && self.barShine.visible) self.barShine.rotation = self.t * 0.8;
      }
      self.raf = requestAnimationFrame(step);
    };
    this.last = performance.now();
    this.raf = requestAnimationFrame(step);
  };

  PopStarGame.prototype.destroy = function () {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.sound.haltMusic();
    if (this.canvas && this._onDown) { try { this.canvas.removeEventListener('pointerdown', this._onDown); } catch (e) {} }
    try { this._hideOverlay(); } catch (e2) {}
    try { detach(this.loadingEl); } catch (e3) {}
    try { this.root.removeSelf(); } catch (e4) {}
  };

  /* ============================================================
     游戏二：熊猫爬竹子（经典 3 根大竹竿之间来回跳跃 + 下滑踩虫）
     ============================================================ */
  function PandaGame(root, api, host) {
    this.root = root; this.api = api; this.host = host;
    this.W = window.innerWidth; this.H = window.innerHeight;
    var si = safeInsets(); this.sat = si.sat; this.sab = si.sab;
    this.state = 'loading'; this.paused = false; this.destroyed = false;
    this.t = 0; this.last = performance.now();
    this.anims = []; this.particles = []; this.floaters = []; this.timers = [];
    this.sound = new K.SoundKit(function () { try { return api.state().sound !== false; } catch (e) { return true; } });
    this.bugs = []; this.pickups = []; this.ambient = [];
    this.scrollDist = 0; this.bonusScore = 0; this.lives = 3; this.maxLives = 3;
    this.prevBest = 0; this.nextMile = 100;
    this.shieldOn = false; this.shieldT = 0; this.invincibleT = 0;
    this.stalk = 1; this.jump = null; this.jumpDur = 0.32; this.jumpH = 74; this.queuedDir = 0;
    this.stomp = null; this.stompCd = 0; this.landT = 0; this.combo = 0; this.comboT = 0;
    this.shakeT = 0; this.shakeDur = 0; this.flashT = 0; this.squashT = 0;
    this.hudAcc = 0; this.walkT = 0; this.walkFlip = false; this.deadT = 0;
    this.baseSpeed = 165; this.maxSpeed = 290;
    this._computeLayout();
    this._load();
  }

  PandaGame.prototype._computeLayout = function () {
    var W = this.W, H = this.H, sat = this.sat || 0, sab = this.sab || 0;
    // 3 根占满画面的粗壮亮绿竹竿（对照经典版：3 根竹竿 + 高对比背景）
    this.stalkCountN = 3;
    this.areaTop = 56 + sat + 48;
    var stalkW = Math.max(66, Math.min(88, W * 0.205));
    this.stalkW = stalkW;
    this.tileH = Math.round(stalkW * 340 / 96);
    this.stalkX = [W * 0.18, W * 0.5, W * 0.82];
    this.pandaY = H - sab - 178;
    this.pandaSize = Math.max(94, Math.min(108, Math.round(W * 0.25)));
  };

  PandaGame.prototype._load = function () {
    var self = this, W = this.W, H = this.H;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var L = this._computeLayout;
    var items = [];
    function add(key, url) { items.push({ key: key, url: url }); }
    add('bg', K.getURL('panda_bg_v4_' + W + '_' + H, function () { return K.makePandaBgURL(W, H, dpr); }));
    add('far', K.getURL('panda_far_v4', K.makeFarBambooURL));
    add('stalk', K.getURL('panda_stalk_v4', K.makeStalkURL));
    add('glow', K.getURL('panda_glow_v4', K.makeStalkGlowURL));
    add('pandaA', K.getURL('panda_pose_a', function () { return K.makePandaURL('a'); }));
    add('pandaB', K.getURL('panda_pose_b', function () { return K.makePandaURL('b'); }));
    add('pandaJump', K.getURL('panda_pose_jump', function () { return K.makePandaURL('jump'); }));
    add('bugA', K.getURL('panda_bug_a', K.makeBugURLa));
    add('bugB', K.getURL('panda_bug_b', K.makeBugURLb));
    add('bugC', K.getURL('panda_bug_c', K.makeBugURLc));
    add('shoot', K.getURL('panda_shoot', function () { return K.makeShootURL(false); }));
    add('gold', K.getURL('panda_gold', function () { return K.makeShootURL(true); }));
    add('leaf', K.getURL('panda_leaf', K.makeLeafURL));
    add('heart', K.getURL('panda_heart', K.makeHeartURL));
    add('bubble', K.getURL('panda_bubble', K.makeBubbleURL));
    add('dust', K.getURL('panda_dust', K.makeDustURL));
    add('leafP', K.getURL('panda_leaf_p', K.makeLeafParticleURL));
    add('hudStrip', K.getURL('panda_hudstrip_' + W, function () { return K.makePanelURL(W - 20, 34, { r: 14, top: 'rgba(9,38,32,.66)', bottom: 'rgba(6,26,24,.56)', border: 'rgba(190,255,220,.26)', shadowBlur: 8, shadowY: 3 }); }));

    var loading = document.createElement('div');
    loading.className = 'g-loading';
    loading.innerHTML = '<i></i><span>正在进入竹林…</span>';
    try { document.querySelector('.g-page-premium').appendChild(loading); } catch (e) {}
    this.loadingEl = loading;

    K.loadMany(items).then(function (tex) {
      if (self.destroyed) return;
      self.tex = tex;
      self._setupScene();
      if (loading && loading.parentNode) loading.parentNode.removeChild(loading);
      self._loop();
    }).catch(function (err) {
      if (loading) loading.innerHTML = '<span>游戏资源加载失败，请返回重试</span>';
      K.toast('游戏加载失败：' + (err && err.message || err));
    });
  };

  PandaGame.prototype._setupScene = function () {
    var self = this, W = this.W, H = this.H, T = this.tex;
    // 背景
    this.bg = mkSprite(T.bg, W, H); this.bg.pos(0, 0); this.root.addChild(this.bg);
    // 世界层（受震屏影响）
    this.world = new Laya.Sprite(); this.root.addChild(this.world);
    this.farLayer = new Laya.Sprite(); this.world.addChild(this.farLayer);
    this.stalkLayer = new Laya.Sprite(); this.world.addChild(this.stalkLayer);
    this.ambientLayer = new Laya.Sprite(); this.world.addChild(this.ambientLayer);
    this.pickupLayer = new Laya.Sprite(); this.world.addChild(this.pickupLayer);
    this.bugLayer = new Laya.Sprite(); this.world.addChild(this.bugLayer);
    this.pandaLayer = new Laya.Sprite(); this.world.addChild(this.pandaLayer);
    this.fxLayer = new Laya.Sprite(); this.world.addChild(this.fxLayer);
    this.hudLayer = new Laya.Sprite(); this.root.addChild(this.hudLayer);
    this.hintLayer = new Laya.Sprite(); this.root.addChild(this.hintLayer);
    this.flash = new Laya.Sprite(); this.flash.size(W, H); this.flash.alpha = 0;
    this.flash.graphics.drawRect(0, 0, W, H, '#ff4050'); this.root.addChild(this.flash);

    // 远景竹林（视差滚动）
    var farH = Math.round(W * 0.5);
    var farCount = Math.ceil(H / farH) + 2;
    this.farH = farH; this.farCount = farCount; this.farSpan = farCount * farH;
    this.farSprites = [];
    for (var f = 0; f < farCount; f++) {
      var fs = mkSprite(T.far, W, farH);
      fs.alpha = 0.42;
      this.farLayer.addChild(fs); this.farSprites.push(fs);
    }
    // 当前竹竿的柔光提示条（在竹竿层后面，让“在哪根竹竿”一眼可见）
    this.stalkGlow = mkSprite(T.glow, this.stalkW + 34, H);
    this.stalkGlow.x = this.stalkX[1] - (this.stalkW + 34) / 2; this.stalkGlow.y = 0;
    this.stalkGlow.alpha = 0.9;
    this.stalkLayer.addChild(this.stalkGlow);
    // 3 根粗壮大竹竿（每根多段竖向平铺）
    var tileH = this.tileH;
    this.stalkCount = Math.ceil(H / tileH) + 2;
    this.stalkSpan = this.stalkCount * tileH;
    this.stalkSprites = [];
    for (var i = 0; i < 3; i++) {
      var col = [];
      for (var j = 0; j < this.stalkCount; j++) {
        var ss = mkSprite(T.stalk, this.stalkW, tileH);
        ss.pos(this.stalkX[i] - this.stalkW / 2, j * tileH - tileH);
        this.stalkLayer.addChild(ss); col.push(ss);
      }
      this.stalkSprites.push(col);
    }

    // 漂浮竹叶
    for (var a = 0; a < 12; a++) {
      var lf = mkCentered(T.leafP, K.rand(10, 20), K.rand(10, 20));
      lf.alpha = K.rand(0.35, 0.7);
      this.ambientLayer.addChild(lf);
      this.ambient.push({ s: lf, x: K.rand(0, W), y: K.rand(0, H), vy: K.rand(26, 58), amp: K.rand(10, 26), sp: K.rand(0.8, 1.8), ph: K.rand(0, 6.28), vr: K.rand(-1.6, 1.6) });
    }

    // 熊猫 + 护盾泡泡
    this.shieldSprite = mkCentered(T.bubble, 112, 112);
    this.shieldSprite.pos(this.stalkX[1], this.pandaY); this.shieldSprite.visible = false;
    this.pandaLayer.addChild(this.shieldSprite);
    this.panda = mkCentered(T.pandaA, this.pandaSize, this.pandaSize);
    this.panda.pos(this.stalkX[1], this.pandaY);
    this.pandaLayer.addChild(this.panda);
    this.px = this.stalkX[1]; this.py = this.pandaY;

    // 画布内 HUD 条（生命 / 护盾 / 速度，按系统状态栏安全区下移）
    var sat = this.sat || 0;
    var strip = mkSprite(T.hudStrip, W - 20, 34); strip.pos(10, 56 + sat); this.hudLayer.addChild(strip);
    this.heartSprites = [];
    for (var h = 0; h < 3; h++) {
      var hs = mkCentered(T.heart, 24, 24);
      hs.pos(24 + h * 28, 73 + sat);
      this.hudLayer.addChild(hs); this.heartSprites.push(hs);
    }
    this.shieldIcon = mkCentered(T.bubble, 24, 24); this.shieldIcon.pos(122, 73 + sat); this.shieldIcon.visible = false; this.hudLayer.addChild(this.shieldIcon);
    this.shieldText = mkText('', 11, '#b6f8ff', true); this.shieldText.pos(137, 66 + sat); this.shieldText.width = 72; this.shieldText.visible = false; this.hudLayer.addChild(this.shieldText);
    this.speedText = mkText('速度 ×1.0', 11, '#d9ffe8', true); this.speedText.align = 'right'; this.speedText.width = 88; this.speedText.pos(W - 22 - 88, 66 + sat); this.hudLayer.addChild(this.speedText);
    this.comboText = mkText('', 13, '#ffe36e', true); this.comboText.align = 'center'; this.comboText.width = W - 40; this.comboText.pos(20, 94 + sat); this.comboText.alpha = 0; this.hintLayer.addChild(this.comboText);

    // 开场提示条
    this.graceText = mkText('左右跳竹竿躲虫，向下踩虫得分', 13, '#f2fff7', true);
    this.graceText.align = 'center'; this.graceText.width = W - 40;
    this.graceText.stroke = 3; this.graceText.strokeColor = 'rgba(6,34,26,.85)';
    this.graceText.pos(20, 116 + sat); this.graceText.alpha = 0; this.hintLayer.addChild(this.graceText);

    // DOM 底部跳跃按钮
    this._buildControls();
    this._bindInput();
    this._refreshHud();
    this._showIntro();
  };

  PandaGame.prototype._buildControls = function () {
    var ctl = document.getElementById('gControls');
    if (!ctl) return;
    ctl.className = 'g-controls panda3';
    ctl.innerHTML =
      '<button class="g-jumpbtn" id="gPandaLeft" type="button"><span style="font-size:17px">◀</span>左跳</button>' +
      '<button class="g-jumpbtn down" id="gPandaDown" type="button"><span style="font-size:17px">▼</span>踩虫</button>' +
      '<button class="g-jumpbtn" id="gPandaRight" type="button">右跳<span style="font-size:17px">▶</span></button>';
    var self = this;
    this._onLeftBtn = function (e) { if (e && e.cancelable) e.preventDefault(); self._inputDir(-1); };
    this._onRightBtn = function (e) { if (e && e.cancelable) e.preventDefault(); self._inputDir(1); };
    this._onDownBtn = function (e) { if (e && e.cancelable) e.preventDefault(); self._stomp(); };
    var lb = document.getElementById('gPandaLeft'), rb = document.getElementById('gPandaRight'), db = document.getElementById('gPandaDown');
    if (lb) lb.addEventListener('pointerdown', this._onLeftBtn, { passive: false });
    if (rb) rb.addEventListener('pointerdown', this._onRightBtn, { passive: false });
    if (db) db.addEventListener('pointerdown', this._onDownBtn, { passive: false });
    this.btnL = lb; this.btnR = rb; this.btnD = db;
  };

  PandaGame.prototype._bindInput = function () {
    var self = this;
    this.canvas = document.getElementById('layaCanvas') || document.querySelector('#gLayaHost canvas');
    this._pd = null;
    this._onDown = function (ev) {
      if (self.destroyed || self.state !== 'playing' || self.paused) return;
      if (ev.cancelable) ev.preventDefault();
      self.sound.unlock();
      var rect = self.canvas.getBoundingClientRect();
      var x = (ev.clientX - rect.left) * (self.W / rect.width);
      var y = (ev.clientY - rect.top) * (self.H / rect.height);
      self._pd = { x: x, y: y, t: performance.now() };
    };
    this._onUp = function (ev) {
      if (self.destroyed || self.state !== 'playing' || self.paused || !self._pd) return;
      var rect = self.canvas.getBoundingClientRect();
      var x = (ev.clientX - rect.left) * (self.W / rect.width);
      var y = (ev.clientY - rect.top) * (self.H / rect.height);
      var dx = x - self._pd.x, dy = y - self._pd.y, dt = performance.now() - self._pd.t;
      self._pd = null;
      if (Math.abs(dx) >= 22 && Math.abs(dx) > Math.abs(dy) * 0.65) {
        self._inputDir(dx > 0 ? 1 : -1);
      } else if (dy >= 24 && Math.abs(dy) > Math.abs(dx) * 0.7) {
        self._stomp();
      } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 420) {
        self._inputDir(x < self.W / 2 ? -1 : 1);
      }
    };
    this._onCancel = function () { self._pd = null; };
    this.canvas.addEventListener('pointerdown', this._onDown, { passive: false });
    this.canvas.addEventListener('pointerup', this._onUp, { passive: true });
    this.canvas.addEventListener('pointercancel', this._onCancel, { passive: true });
  };

  PandaGame.prototype._overlay = function (html) {
    var o = document.getElementById('gOverlay');
    if (o) { o.innerHTML = html; o.classList.add('show'); }
    return o;
  };
  PandaGame.prototype._hideOverlay = function () {
    var o = document.getElementById('gOverlay');
    if (o) { o.classList.remove('show'); o.innerHTML = ''; }
  };

  PandaGame.prototype._showIntro = function () {
    this.state = 'intro';
    var self = this;
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🐼</div>' +
      '<h3>熊猫爬竹子</h3>' +
      '<p class="g-ovlead">在 3 根大竹竿之间左右跳跃，一边往上爬，一边躲开虫子；向下滑还能把虫子踩掉！</p>' +
      '<div class="g-ovlist">' +
      '<div><i>⬅️➡️</i><span>点下方「左跳 / 右跳」，也可以左右滑动或点屏幕两侧换竹竿</span></div>' +
      '<div><i>⬇️🐞</i><span>虫子顺着竹竿滑下来时，点「踩虫」或向下滑，熊猫会下扑把虫子压掉；跳起来落下也能踩虫</span></div>' +
      '<div><i>🎍</i><span>竹笋 +15、金笋 +60、竹叶 +25，爱心回复生命；共有 3 条命，连踩虫子有连击加分</span></div>' +
      '</div>' +
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPandaStart">开始爬竹子 ›</button></div>' +
      '</div>'
    );
    var sub = document.getElementById('gPsub'); if (sub) sub.textContent = '3 根大竹竿 · 左右跳 + 下压踩虫 · 3 条命';
    var btn = document.getElementById('gPandaStart');
    if (btn) btn.onclick = function () { self._startRun(); };
  };

  PandaGame.prototype._clearEntity = function (arr, idx, layer) {
    var e = arr[idx];
    if (e && e.sprite) detach(e.sprite);
    arr.splice(idx, 1);
  };

  PandaGame.prototype._clearAllEntities = function () {
    for (var i = 0; i < this.bugs.length; i++) detach(this.bugs[i].sprite);
    this.bugs = [];
    for (var j = 0; j < this.pickups.length; j++) detach(this.pickups[j].sprite);
    this.pickups = [];
    for (var k = 0; k < this.particles.length; k++) detach(this.particles[k].s);
    this.particles = [];
    for (var m = 0; m < this.floaters.length; m++) detach(this.floaters[m].t);
    this.floaters = [];
    this.anims = [];
  };

  PandaGame.prototype._startRun = function () {
    this._hideOverlay();
    this.sound.unlock(); this.sound.click();
    this._clearAllEntities();
    this.scrollDist = 0; this.bonusScore = 0; this.lives = 3; this.maxLives = 3;
    this.prevBest = 0;
    try { this.prevBest = this.api.best('panda') || 0; } catch (e) {}
    this.nextMile = 100; this.nextRowDist = 560; this.nextPickDist = 280;
    this.waspTimer = 8.5; this.noWasp = true;
    this.shieldOn = false; this.shieldT = 0; this.invincibleT = 0;
    this.stalk = 1; this.jump = null; this.jumpDur = 0.32; this.queuedDir = 0; this.lastDir = 1;
    this.stomp = null; this.stompCd = 0; this.landT = 0; this.combo = 0; this.comboT = 0;
    this.px = this.stalkX[1]; this.py = this.pandaY;
    this.panda.x = this.px; this.panda.y = this.py; this.panda.rotation = 0;
    this.panda.scaleX = 1; this.panda.scaleY = 1; this.panda.alpha = 1; this.panda.texture = this.tex.pandaA;
    this.shieldSprite.visible = false;
    this.shakeT = 0; this.flashT = 0; this.squashT = 0; this.deadT = 0; this.hudAcc = 1; this.walkT = 0; this.walkFlip = false;
    this.graceT = 2.4;
    this.graceText.alpha = 1; this.graceText.text = '左右跳竹竿躲虫，向下踩虫得分';
    if (this.comboText) { this.comboText.alpha = 0; this.comboText.text = ''; }
    addAnim(this, this.graceText, { alpha: 0 }, 0.5, 'inQuad', 2.1);
    this.state = 'playing'; this.paused = false;
    this._refreshHud();
    this.sound.startMusic('panda');
  };

  PandaGame.prototype._speed = function () {
    var climb = this.scrollDist / 50;
    return Math.min(this.maxSpeed, this.baseSpeed + climb * 0.55);
  };
  PandaGame.prototype._climbM = function () { return this.scrollDist / 50; };
  PandaGame.prototype._score = function () { return Math.floor(this.scrollDist / 25) + this.bonusScore; };

  PandaGame.prototype._refreshHud = function () {
    if (!this.panda) return;
    var score = this._score(), climb = Math.floor(this._climbM()), v = this._speed();
    var sc = document.getElementById('gScore'); if (sc) sc.textContent = String(score);
    var sub = document.getElementById('gPsub');
    if (sub) sub.textContent = '已爬升 ' + climb + ' 米 · 最高 ' + Math.max(this.prevBest, score) + ' 分';
    this.speedText.text = '速度 ×' + (v / this.baseSpeed).toFixed(1);
    if (this.comboText) {
      if (this.combo >= 2 && this.comboT > 0) {
        this.comboText.text = '踩虫连击 ×' + this.combo + '！';
        this.comboText.alpha = Math.min(1, 0.55 + 0.45 * Math.abs(Math.sin(this.t * 7)));
      } else this.comboText.alpha = 0;
    }
    for (var i = 0; i < this.heartSprites.length; i++) {
      var hs = this.heartSprites[i];
      hs.alpha = i < this.lives ? 1 : 0.2;
      hs.scaleX = hs.scaleY = (i === this.lives - 1 && this.lives === 1) ? 1 + 0.08 * Math.sin(this.t * 8) : 1;
    }
    this.shieldIcon.visible = this.shieldOn; this.shieldText.visible = this.shieldOn;
    if (this.shieldOn) this.shieldText.text = '护盾 ' + Math.ceil(this.shieldT) + 's';
    this.shieldSprite.visible = this.shieldOn;
  };

  PandaGame.prototype._inputDir = function (dir) {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    var target = this.stalk + dir;
    if (this.jump) {
      // 半空中允许预输入一次
      this.queuedDir = dir;
      return;
    }
    if (target < 0 || target > 2) {
      this.sound.bump();
      this.shakeT = Math.max(this.shakeT, 0.08); this.shakeDur = 0.08;
      addFloater(this, dir < 0 ? '已到最左竹竿' : '已到最右竹竿', this.px, this.py - 56, { size: 13, color: '#ffe6b0', width: 180, life: 0.55, vy: -34 });
      addAnim(this, this.panda, { rotation: dir * 0.14 }, 0.06, 'outQuad', 0, function () { addAnim(this, this.panda, { rotation: 0 }, 0.1, 'outBack'); });
      return;
    }
    this._startJump(dir);
  };

  PandaGame.prototype._startJump = function (dir) {
    var target = this.stalk + dir;
    if (target < 0 || target > 2) return;
    this.lastDir = dir;
    this.jump = { dir: dir, fromX: this.px, toX: this.stalkX[target], t: 0 };
    this.stalk = target;
    this.queuedDir = 0;
    this.stomp = null;
    this.landT = 0;
    this.squashT = 0;
    this.sound.jump();
    // 起跳尘土
    for (var i = 0; i < 4; i++) {
      addParticle(this, this.tex.dust, this.px + K.rand(-12, 12), this.pandaY + 34 + K.rand(-4, 4), { size: K.rand(10, 20), vx: -dir * K.rand(20, 70) + K.rand(-25, 25), vy: K.rand(-40, 10), ay: -20, life: K.rand(0.25, 0.45), vr: 0, shrink: false });
    }
  };

  // 经典“下滑/下压踩虫”：熊猫沿当前竹竿快速下扑，命中范围内的虫子直接压掉
  PandaGame.prototype._stomp = function () {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    if (this.jump || this.stomp || this.stompCd > 0) return;
    this.stomp = { t: 0, dur: 0.34 };
    this.stompCd = 0.56;
    this.lastDir = this.lastDir || 1;
    this.sound.jump();
    // 下扑尘土
    for (var i = 0; i < 3; i++) {
      addParticle(this, this.tex.dust, this.px + K.rand(-14, 14), this.pandaY - 20, { size: K.rand(9, 16), vx: K.rand(-45, 45), vy: K.rand(-60, -10), ay: 40, life: K.rand(0.2, 0.36), vr: 0, shrink: false });
    }
    // 有虫子就在附近（上方来袭或脚下）时立即压掉，手感更跟手
    var bestIdx = -1, bestDy = 1e9;
    for (var k = 0; k < this.bugs.length; k++) {
      var b = this.bugs[k];
      if (b.type === 'c' || b.stalk !== this.stalk) continue;
      var dy = b.y - this.pandaY;
      if (dy >= -125 && dy <= 170) {
        var ad = Math.abs(dy);
        if (ad < bestDy) { bestDy = ad; bestIdx = k; }
      }
    }
    if (bestIdx >= 0) {
      this._stompBug(this.bugs[bestIdx], bestIdx);
    } else {
      addFloater(this, '下压闪避', this.px, this.pandaY + 60, { size: 12, color: '#ffe6b0', width: 120, life: 0.4, vy: -20 });
    }
  };

  PandaGame.prototype._stompBug = function (bug, idx) {
    var bx = bug.x, by = bug.y;
    var pts = 20 + Math.min(30, this.combo * 5);
    this.combo++; this.comboT = 2.6;
    this.bonusScore += pts;
    for (var i = 0; i < 12; i++) {
      addParticle(this, i % 3 === 0 ? this.tex.leafP : this.tex.dust, bx, by, { size: K.rand(10, 22), vx: K.rand(-210, 210), vy: K.rand(-240, -10), ay: 150, life: K.rand(0.35, 0.68), vr: K.rand(-6, 6) });
    }
    this._clearEntity(this.bugs, idx);
    this.squashT = 0.85; this.shakeT = 0.14; this.shakeDur = 0.14;
    this.sound.boom(); this.sound.pick(1.35);
    addFloater(this, '踩虫 +' + pts + (this.combo >= 2 ? '  连击×' + this.combo : ''), bx, by - 12, { size: this.combo >= 2 ? 21 : 19, color: '#ffe36e', width: 260 });
    this._refreshHud();
  };

  PandaGame.prototype._spawnBug = function (type, stalk) {
    var T = this.tex;
    var b = { type: type, stalk: stalk, x: this.stalkX[stalk], y: -74 + K.rand(-14, 14), phase: K.rand(0, 6.28) };
    if (type === 'c') {
      b.y = this.pandaY - K.rand(2, 18);
      b.baseY = b.y;
      b.vx = (Math.random() < 0.5 ? 1 : -1) * K.rand(105, 135);
      b.x = b.vx > 0 ? -40 : this.W + 40;
      b.stalk = -1;
      b.sprite = mkCentered(T.bugC, 54, 54);
    } else {
      b.sprite = mkCentered(type === 'b' ? T.bugB : T.bugA, 58, 72);
      b.rotAmp = K.rand(-0.07, 0.07);
    }
    b.sprite.pos(b.x, b.y);
    this.bugLayer.addChild(b.sprite);
    this.bugs.push(b);
    return b;
  };

  PandaGame.prototype._spawnRow = function (diff) {
    var n = 1;
    if (diff > 0.08 && Math.random() < 0.32 + 0.26 * diff) n = 2;
    // 3 根竹竿：最多占 2 根，始终留 1 根安全竹竿
    var order = [0, 1, 2];
    for (var i = 2; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
    for (var k = 0; k < n; k++) {
      var type = Math.random() < 0.22 + 0.38 * diff ? 'b' : 'a';
      this._spawnBug(type, order[k]);
    }
  };

  PandaGame.prototype._spawnPickup = function () {
    var stalk = K.rnd(0, 2), tries = 0;
    while (tries < 4) {
      var blocked = false;
      for (var i = 0; i < this.bugs.length; i++) {
        var b = this.bugs[i];
        if (b.type !== 'c' && b.stalk === stalk && b.y > -130 && b.y < 60) { blocked = true; break; }
      }
      if (!blocked) break;
      stalk = (stalk + 1) % 3; tries++;
    }
    var r = Math.random(), type;
    if (r < 0.56) type = 'shoot';
    else if (r < 0.76) type = 'leaf';
    else if (r < 0.86) type = this._climbM() > 25 ? 'gold' : 'shoot';
    else type = this.lives < 3 ? 'heart' : 'leaf';
    var T = this.tex, size = type === 'shoot' ? [36, 42] : (type === 'gold' ? [42, 48] : (type === 'leaf' ? [42, 42] : [36, 36]));
    var tex = type === 'shoot' ? T.shoot : (type === 'gold' ? T.gold : (type === 'leaf' ? T.leaf : T.heart));
    var p = { type: type, stalk: stalk, baseX: this.stalkX[stalk] + K.rand(-7, 7), x: 0, y: -56 + K.rand(-10, 10), phase: K.rand(0, 6.28), size: size };
    p.x = p.baseX;
    p.sprite = mkCentered(tex, size[0], size[1]);
    p.sprite.pos(p.x, p.y);
    this.pickupLayer.addChild(p.sprite);
    this.pickups.push(p);
    return p;
  };

  PandaGame.prototype._hitBug = function (bug, idx) {
    var bx = bug.x, by = bug.y;
    // 虫子爆掉
    for (var i = 0; i < 9; i++) {
      addParticle(this, i % 2 ? this.tex.leafP : this.tex.dust, bx, by, { size: K.rand(10, 20), vx: K.rand(-190, 190), vy: K.rand(-230, -20), life: K.rand(0.35, 0.7) });
    }
    this._clearEntity(this.bugs, idx);
    this.squashT = 0; this.shakeT = 0.26; this.shakeDur = 0.26;
    if (this.shieldOn) {
      // 护盾抵挡
      this.shieldOn = false; this.shieldT = 0;
      this.invincibleT = Math.max(this.invincibleT, 1.1);
      this.sound.shield();
      addFloater(this, '护盾挡下！', this.px, this.py - 106, { size: 20, color: '#aef7ff', width: 200 });
      for (var k = 0; k < 10; k++) addParticle(this, this.tex.dust, this.px + K.rand(-24, 24), this.py + K.rand(-30, 24), { size: K.rand(10, 20), vx: K.rand(-130, 130), vy: K.rand(-150, 30), ay: 180, life: K.rand(0.3, 0.55) });
      this.shieldSprite.visible = false; this.shieldIcon.visible = false; this.shieldText.visible = false;
      this._refreshHud();
      return;
    }
    this.lives--;
    this.invincibleT = 1.7;
    this.flashT = 0.34;
    this.sound.hit();
    addFloater(this, '撞到虫子了！', this.px, this.py - 60, { size: 19, color: '#ffb3b3', width: 220 });
    this._refreshHud();
    if (this.lives <= 0) this._die();
  };

  PandaGame.prototype._collectPickup = function (p, idx) {
    var self = this;
    var pts = p.type === 'shoot' ? 15 : (p.type === 'gold' ? 60 : (p.type === 'leaf' ? 25 : 0));
    var txt = '', col = '#ffe36e';
    if (p.type === 'heart') {
      if (this.lives < this.maxLives) { this.lives++; txt = '❤️ 生命 +1'; col = '#ff9db1'; }
      else { this.bonusScore += 20; txt = '❤️ +20'; col = '#ff9db1'; }
      this.sound.pick(0.85);
    } else {
      this.bonusScore += pts;
      txt = p.type === 'gold' ? '金笋 +' + pts + '！' : (p.type === 'leaf' ? '竹叶 +' + pts : '竹笋 +' + pts);
      col = p.type === 'gold' ? '#ffe36e' : (p.type === 'leaf' ? '#b9f193' : '#d7f5a2');
      this.sound.pick(p.type === 'gold' ? 1.3 : (p.type === 'leaf' ? 1.14 : 1));
    }
    // 粒子
    var pn = p.type === 'gold' ? 12 : 6;
    for (var i = 0; i < pn; i++) {
      var texP = p.type === 'leaf' ? this.tex.leafP : (p.type === 'gold' ? this.tex.dust : i % 2 ? this.tex.leafP : this.tex.dust);
      addParticle(this, texP, p.x, p.y, { size: K.rand(10, 20), vx: K.rand(-150, 150), vy: K.rand(-220, -30), life: K.rand(0.35, 0.7), vr: K.rand(-6, 6) });
    }
    addFloater(this, txt, p.x, p.y - 8, { size: p.type === 'gold' ? 21 : 18, color: col, width: 200 });
    this._clearEntity(this.pickups, idx);
    this.squashT = 0.5;
    this._refreshHud();
  };

  PandaGame.prototype._die = function () {
    if (this.state === 'over') return;
    this.state = 'over';
    this.deadT = 0;
    this.queuedDir = 0; this.jump = null; this.stomp = null; this.stompCd = 0; this.landT = 0;
    this.px = this.stalkX[this.stalk]; this.py = this.pandaY;
    this.panda.x = this.px; this.panda.y = this.py;
    this.sound.hit(); this.sound.stopMusic();
    var self = this;
    var finalScore = this._score();
    try { this.api.addScore('panda', finalScore); } catch (e) {}
    this.invincibleT = 0;
    this.shieldOn = false; this.shieldSprite.visible = false;
    after(this, 0.25, function () { self.sound.fail(); });
    after(this, 0.9, function () { if (!self.destroyed && self.state === 'over') self._showOver(); });
  };

  PandaGame.prototype._showOver = function () {
    var score = this._score(), climb = Math.floor(this._climbM());
    var best = Math.max(this.prevBest, score), isNew = score > this.prevBest && score > 0;
    var tip = climb < 80 ? '虫子滑到面前时，点「踩虫」或向下滑把它压掉；也可以跳到空竹竿。' : (climb < 200 ? '连续踩虫会累积连击加分，下落时踩到虫子也能压掉。' : '速度很快了，提前观察上方哪根竹竿是空的。');
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">' + (isNew ? '🏆' : '🐼') + '</div>' +
      '<h3>到达 ' + climb + ' 米！</h3>' +
      (isNew ? '<p class="g-ovnext">🎉 新纪录！打破了之前的 ' + this.prevBest + ' 分</p>' : '<p class="g-ovnext">继续加油，超过 ' + best + ' 分就能刷新纪录</p>') +
      '<div class="g-ovstat">' +
      '<div><b>' + score + '</b><small>本局得分</small></div>' +
      '<div><b>' + climb + 'm</b><small>爬升距离</small></div>' +
      '<div><b>' + best + '</b><small>最高纪录</small></div>' +
      '</div>' +
      '<p style="color:#ffd98a;font-size:11.5px">' + tip + '</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPandaRetry">再爬一次</button>' +
      '<button class="btn g-bigbtn" id="gPandaHub">返回大厅</button>' +
      '</div></div>'
    );
    var self = this;
    var retry = document.getElementById('gPandaRetry'), hub = document.getElementById('gPandaHub');
    if (retry) retry.onclick = function () { self._startRun(); };
    if (hub) hub.onclick = function () { self.api.exit(); };
  };

  PandaGame.prototype.useProp = function (name) {
    if (name !== 'shield') return;
    if (this.state !== 'playing' || this.paused) { K.toast('开始游戏后再使用护盾'); return; }
    if (this.shieldOn) { K.toast('护盾正在生效中'); return; }
    if (!this.api.consume('shield')) { K.toast('护盾不足，签到或竹币兑换'); return; }
    this.sound.unlock(); this.shieldOn = true; this.shieldT = 12;
    this.sound.shield();
    addFloater(this, '🛡️ 护盾开启 12 秒', this.px, this.py - 64, { size: 18, color: '#aef7ff', width: 240 });
    this._refreshHud();
  };

  PandaGame.prototype.canPause = function () { return this.state === 'playing'; };
  PandaGame.prototype.isPaused = function () { return this.paused; };
  PandaGame.prototype.pause = function () {
    if (this.paused) return;
    this.paused = true; this.sound.stopMusic();
  };
  PandaGame.prototype.resume = function () {
    if (!this.paused) return;
    this.paused = false; this.last = performance.now();
    if (this.state === 'playing') { this.sound.unlock(); this.sound.startMusic('panda'); }
  };
  PandaGame.prototype.setSound = function (on) {
    this.sound.setEnabled(on);
    if (on && this.state === 'playing' && !this.paused) { this.sound.unlock(); this.sound.startMusic('panda'); }
  };

  PandaGame.prototype.key = function (e) {
    if (e.type !== 'keydown') return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { if (!e.repeat) this._inputDir(-1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { if (!e.repeat) this._inputDir(1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { if (!e.repeat) this._stomp(); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.preventDefault) e.preventDefault();
      if (this.state === 'intro') this._startRun();
      else if (this.state === 'over' && document.getElementById('gPandaRetry')) this._startRun();
    }
  };

  PandaGame.prototype._update = function (dt) {
    var W = this.W, H = this.H;
    this.t += dt;
    var playing = this.state === 'playing';
    var v = playing ? this._speed() : 0;

    if (this.state === 'over') {
      this.deadT += dt;
      // 倒地翻滚
      this.panda.rotation += dt * 3.6;
      this.panda.alpha = 0.6 + 0.4 * Math.abs(Math.sin(this.deadT * 6));
    }

    if (playing) {
      this.scrollDist += v * dt;
      if (this.graceT > 0) this.graceT -= dt;
      if (this.invincibleT > 0) this.invincibleT -= dt;
      if (this.stompCd > 0) this.stompCd -= dt;
      if (this.landT > 0) this.landT -= dt;
      if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.combo = 0; }
      if (this.shieldOn) {
        this.shieldT -= dt;
        if (this.shieldT <= 0) {
          this.shieldOn = false; this.shieldT = 0; this.shieldSprite.visible = false;
          addFloater(this, '护盾结束', this.px, this.py - 56, { size: 14, color: '#b6f8ff', width: 160, life: 0.6, vy: -34 });
        }
      }
      // 里程碑
      var climb = this._climbM();
      while (climb >= this.nextMile) {
        this.bonusScore += 50;
        this.sound.milestone();
        addFloater(this, '爬升 ' + this.nextMile + ' 米！ +50', this.W / 2, this.pandaY - 130, { size: 22, color: '#fff3c4', width: 300, life: 1.25, vy: -42 });
        this.nextMile += 100;
      }
      // 难度
      var diff = K.clamp((v - this.baseSpeed) / (this.maxSpeed - this.baseSpeed), 0, 1);
      var rowGap = 330 - 55 * diff;
      while (this.scrollDist >= this.nextRowDist) {
        this._spawnRow(diff);
        this.nextRowDist += rowGap;
      }
      while (this.scrollDist >= this.nextPickDist) {
        this._spawnPickup();
        this.nextPickDist += K.rand(240, 370);
      }
      // 黄蜂
      if (climb > 65) {
        if (this.noWasp) { this.waspTimer = 6.5; this.noWasp = false; }
        this.waspTimer -= dt;
        if (this.waspTimer <= 0) {
          var wasp = this._spawnBug('c', 0);
          this.waspTimer = K.rand(9.0, 12.5);
          this.sound.bump();
          addFloater(this, '🐝 黄蜂来了！', W / 2, 112 + (this.sat || 0), { size: 17, color: '#ffe08a', width: 240, life: 1.1, vy: -20 });
        }
      }
      // 跳跃
      if (this.jump) {
        this.jump.t += dt / this.jumpDur;
        var p = Math.min(1, this.jump.t);
        var e = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p);
        this.px = this.jump.fromX + (this.jump.toX - this.jump.fromX) * e;
        this.py = this.pandaY - this.jumpH * 4 * p * (1 - p);
        this.panda.rotation = -this.jump.dir * 0.16 * Math.sin(Math.PI * p);
        if (p >= 1) {
          this.px = this.jump.toX; this.py = this.pandaY;
          this.jump = null; this.squashT = 1; this.landT = 0.18;
          this.sound.land();
          for (var d = 0; d < 4; d++) addParticle(this, this.tex.dust, this.px + K.rand(-14, 14), this.pandaY + 34, { size: K.rand(10, 18), vx: K.rand(-55, 55), vy: K.rand(-35, 5), ay: -10, life: K.rand(0.22, 0.4), vr: 0, shrink: false });
          if (this.queuedDir) {
            var qd = this.queuedDir; this.queuedDir = 0;
            var nt = this.stalk + qd;
            if (nt >= 0 && nt <= 2) this._startJump(qd);
          }
        }
      } else if (this.stomp) {
        this.stomp.t += dt / this.stomp.dur;
        var stp = Math.min(1, this.stomp.t);
        this.px = this.stalkX[this.stalk];
        this.py = this.pandaY + 66 * Math.sin(Math.PI * stp);
        this.panda.rotation = 0;
        if (stp >= 1) { this.stomp = null; this.py = this.pandaY; this.squashT = 1; }
      } else {
        this.px = this.stalkX[this.stalk];
        this.py = this.pandaY;
        this.walkT += dt;
        if (this.walkT > 0.17) { this.walkT = 0; this.walkFlip = !this.walkFlip; }
        if (playing) this.panda.texture = this.walkFlip ? this.tex.pandaB : this.tex.pandaA;
      }
    }

    // 熊猫姿态与缩放
    if (this.state !== 'over') {
      var s = this.pandaSize;
      var sx = s, sy = s;
      if (this.jump) {
        this.panda.texture = this.tex.pandaJump;
        sx = s * 0.93; sy = s * 1.07;
      } else if (this.stomp) {
        this.panda.texture = this.tex.pandaJump;
        sx = s * 0.96; sy = s * 1.08;
      } else if (playing) {
        // 待机小弹跳
        var bob = Math.sin(this.t * 11) * 0.012;
        sy = s * (1 + bob); sx = s * (1 - bob);
      }
      if (this.squashT > 0) {
        var sq = this.squashT;
        sx *= 1 + 0.15 * sq; sy *= 1 - 0.17 * sq;
      }
      var face = this.jump ? this.jump.dir : this.lastDir;
      this.panda.scaleX = (face < 0 ? -1 : 1) * sx / s;
      this.panda.scaleY = sy / s;
      this.panda.x = this.px;
      this.panda.y = this.py + (this.jump || this.stomp ? 0 : Math.sin(this.t * 11) * 1.2);
      if (this.squashT > 0) this.squashT = Math.max(0, this.squashT - dt * 8);
      if (this.invincibleT > 0) {
        this.panda.alpha = 0.45 + 0.45 * Math.abs(Math.sin(this.t * 28));
      } else if (this.state !== 'over') {
        this.panda.alpha = 1;
      }
    }
    // 护盾泡泡跟随
    if (this.shieldOn) {
      this.shieldSprite.x = this.px; this.shieldSprite.y = this.py;
      var bs = 1 + 0.035 * Math.sin(this.t * 5);
      this.shieldSprite.scaleX = this.shieldSprite.scaleY = bs;
      this.shieldSprite.rotation = this.t * 0.6;
      this.shieldSprite.alpha = 0.9;
    }

    // 竹竿滚动
    var scroll = this.scrollDist;
    var span = this.stalkSpan, tileH = this.tileH;
    for (var c = 0; c < 3; c++) {
      for (var j = 0; j < this.stalkSprites[c].length; j++) {
        var ssy = ((j * tileH + scroll) % span) - tileH;
        this.stalkSprites[c][j].y = ssy;
      }
    }
    if (this.stalkGlow) {
      var gcx = this.stalkX[this.stalk];
      this.stalkGlow.x = gcx - (this.stalkW + 34) / 2;
      this.stalkGlow.alpha = 0.72 + 0.22 * Math.sin(this.t * 3.2);
    }
    // 远景视差
    var farScroll = scroll * 0.35;
    for (var f = 0; f < this.farSprites.length; f++) {
      this.farSprites[f].y = ((f * this.farH + farScroll) % this.farSpan) - this.farH;
    }
    // 环境竹叶
    for (var a = 0; a < this.ambient.length; a++) {
      var L = this.ambient[a];
      L.y += (L.vy + v * 0.16) * dt;
      var ax = L.x + Math.sin(this.t * L.sp + L.ph) * L.amp;
      L.s.x = ax;
      L.s.y = L.y;
      L.s.rotation += L.vr * dt;
      if (L.y > H + 24) { L.y = -24; L.x = K.rand(0, W); L.baseY = L.y; }
    }

    // 虫子更新 + 碰撞
    var pandaCy = this.py + 2;
    var stompWindow = !!this.stomp || this.landT > 0 || (this.jump && this.jump.t > 0.56);
    for (var bi = this.bugs.length - 1; bi >= 0; bi--) {
      var b = this.bugs[bi];
      if (b.type === 'c') {
        b.x += b.vx * dt;
        b.y = b.baseY + Math.sin(this.t * 3.2 + b.phase) * 15;
        b.sprite.x = b.x; b.sprite.y = b.y;
        b.sprite.scaleX = b.vx >= 0 ? 1 : -1;
        b.sprite.rotation = Math.sin(this.t * 22 + b.phase) * 0.1;
        if (b.x < -70 || b.x > W + 70) { this._clearEntity(this.bugs, bi); continue; }
      } else {
        if (playing) b.y += v * dt;
        b.sprite.x = b.x + Math.sin(this.t * 6 + b.phase) * 1.5;
        b.sprite.y = b.y + Math.sin(this.t * 9 + b.phase) * 1.5;
        b.sprite.rotation = Math.sin(this.t * 9 + b.phase) * (b.rotAmp || 0.05);
        if (b.y > H + 90) { this._clearEntity(this.bugs, bi); continue; }
      }
      if (playing && this.invincibleT <= 0) {
        // 跳在空中（离地超过 22px）时不会撞到竹竿上的甲虫：鼓励用跳跃越过虫子
        if (b.type !== 'c' && this.jump && this.py < this.pandaY - 22) continue;
        var dx = this.px - b.x, dy = pandaCy - b.y;
        var rx = b.type === 'c' ? 34 : 33, ry = b.type === 'c' ? 33 : 41;
        // 椭圆碰撞（稍偏宽松，手感更公平）
        if ((dx * dx) / ((rx + 17) * (rx + 17)) + (dy * dy) / ((ry + 18) * (ry + 18)) < 1) {
          if (b.type !== 'c' && stompWindow) {
            // 下压/下落踩虫：直接压掉
            this._stompBug(b, bi);
            continue;
          }
          this._hitBug(b, bi);
          if (this.state !== 'playing') break;
        }
      }
    }

    // 道具拾取
    for (var pi = this.pickups.length - 1; pi >= 0; pi--) {
      var pk = this.pickups[pi];
      if (playing) pk.y += v * dt;
      pk.x = pk.baseX + Math.sin(this.t * 2.4 + pk.phase) * 5;
      pk.sprite.x = pk.x; pk.sprite.y = pk.y;
      pk.sprite.rotation = Math.sin(this.t * 2.6 + pk.phase) * 0.1;
      pk.sprite.scaleX = pk.sprite.scaleY = 1 + 0.05 * Math.sin(this.t * 4 + pk.phase);
      if (pk.y > H + 70) { this._clearEntity(this.pickups, pi); continue; }
      if (playing) {
        var pdx = this.px - pk.x, pdy = pandaCy - pk.y;
        if (pdx * pdx + pdy * pdy < 46 * 46) {
          this._collectPickup(pk, pi);
        }
      }
    }

    // 屏幕反馈
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      var k = Math.max(0, this.shakeT / Math.max(0.01, this.shakeDur));
      this.world.x = (Math.random() - 0.5) * 11 * k;
      this.world.y = (Math.random() - 0.5) * 11 * k;
      if (this.shakeT <= 0) { this.world.x = 0; this.world.y = 0; }
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.alpha = Math.max(0, this.flashT / 0.34) * 0.3;
    } else if (this.flash.alpha !== 0) this.flash.alpha = 0;

    // HUD 刷新节流
    this.hudAcc += dt;
    if (this.hudAcc >= 0.08) { this.hudAcc = 0; this._refreshHud(); }
  };

  PandaGame.prototype._loop = function () {
    if (this.destroyed) return;
    var self = this;
    var step = function (now) {
      if (self.destroyed) return;
      var dt = Math.min(0.05, Math.max(0, (now - self.last) / 1000));
      self.last = now;
      if (!self.paused) {
        updateTimers(self, dt);
        updateAnims(self, dt);
        if (self.state !== 'loading') self._update(dt);
        updateParticles(self, dt);
        updateFloaters(self, dt);
      }
      self.raf = requestAnimationFrame(step);
    };
    this.last = performance.now();
    this.raf = requestAnimationFrame(step);
  };

  PandaGame.prototype.destroy = function () {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    try {
      if (this.state === 'playing') { var sc = this._score(); if (sc > 0) this.api.addScore('panda', sc); }
    } catch (e) {}
    this.sound.haltMusic();
    if (this.canvas) {
      try { this.canvas.removeEventListener('pointerdown', this._onDown); } catch (e1) {}
      try { this.canvas.removeEventListener('pointerup', this._onUp); } catch (e2) {}
      try { this.canvas.removeEventListener('pointercancel', this._onCancel); } catch (e3) {}
    }
    try { this._hideOverlay(); } catch (e4) {}
    try { detach(this.loadingEl); } catch (e5) {}
    try { this.root.removeSelf(); } catch (e6) {}
  };

  /* ============================================================
     挂载控制器（LCGame 生命周期）
     ============================================================ */
  var active = null;

  function Controller(kind, host) {
    this.kind = kind; this.host = host; this.impl = null; this.destroyed = false;
    this.loading = true;
  }
  Controller.prototype._api = function () {
    var G = window.LCGame;
    return {
      state: function () { return G._state(); },
      consume: function (k) { return G._consumeProp(k); },
      addScore: function (k, s) { G._addScore(k, s); },
      best: function (k) { try { return G._best(k) || 0; } catch (e) { return 0; } },
      setPropActive: function (k, on) { if (k) G._setPropActive(k, on); else G._clearPropActive(); },
      toast: function (m) { G._toast(m); },
      exit: function () { G.exitGame(); }
    };
  };
  Controller.prototype._init = function () {
    var self = this, api = this._api();
    loadLaya().then(function () {
      if (self.destroyed) return;
      try {
        initCanvasInto(self.host);
        var root = new Laya.Sprite();
        root.name = 'lc_' + self.kind;
        Laya.stage.addChild(root);
        if (self.kind === 'panda') self.impl = new PandaGame(root, api, self.host);
        else self.impl = new PopStarGame(root, api, self.host);
        self.loading = false;
        active = self.impl;
      } catch (err) {
        self.loading = false;
        K.toast('游戏启动失败：' + (err && err.message || err));
        try { console.error(err); } catch (e2) {}
      }
    }).catch(function (err) {
      self.loading = false;
      K.toast('引擎加载失败，请检查安装包是否完整');
      try { console.error(err); } catch (e2) {}
    });
  };
  Controller.prototype.canPause = function () { return !!(this.impl && this.impl.canPause()); };
  Controller.prototype.isPaused = function () { return !!(this.impl && this.impl.isPaused()); };
  Controller.prototype.pause = function () { if (this.impl) this.impl.pause(); };
  Controller.prototype.resume = function () { if (this.impl) this.impl.resume(); };
  Controller.prototype.useProp = function (k) { if (this.impl) this.impl.useProp(k); };
  Controller.prototype.key = function (e) { if (this.impl && this.impl.key) this.impl.key(e); };
  Controller.prototype.setSound = function (on) { if (this.impl) this.impl.setSound(on); };
  Controller.prototype.destroy = function () {
    this.destroyed = true;
    if (this.impl) {
      try { this.impl.destroy(); } catch (e) {}
      if (active === this.impl) active = null;
      this.impl = null;
    }
    restoreBodyByGame();
  };

  window.LCEngineGames = {
    version: 'LayaAir 3.4.4',
    mount: function (kind, host) {
      var c = new Controller(kind, host);
      c._init();
      return c;
    },
    _active: function () { return active; },
    _restoreBody: restoreBodyByGame
  };
})();