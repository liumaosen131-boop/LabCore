/* 森的计算器 · 精品小游戏（Cocos Creator 3.8.6 引擎驱动：消灭星星 / 熊猫爬竹子）
 * 父页面只负责外层 UI（顶栏、道具栏、暂停、音效、存档、返回键），
 * 游戏本体运行在同目录 cocos/index.html 的 iframe 中，通过 postMessage（__lc:1 协议）互通。
 */
(function () {
  'use strict';
  var K = window.LCGameKit;

  /* ---------- 页面样式（精品游戏全屏沉浸布局，与迁移前保持一致） ---------- */
  (function injectCss() {
    if (document.getElementById('lcCocosCss')) return;
    var css = document.createElement('style');
    css.id = 'lcCocosCss';
    css.textContent = [
      '.g-page-premium{position:fixed;inset:0;z-index:900;background:#070a1c;overflow:hidden;max-width:none!important;margin:0!important;display:block!important;padding:0!important;height:100%!important}',
      '.g-laya-host{position:absolute;inset:0;overflow:hidden;background:#070a1c}',
      '.g-laya-host iframe{position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:#070a1c;touch-action:none}',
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
      '.g-pbottom .g-controls.pinball3{grid-template-columns:1fr 1fr .82fr}',
      '.g-pinbtn{font-size:14px;letter-spacing:0;gap:3px;background:linear-gradient(180deg,rgba(58,86,170,.95),rgba(30,42,110,.96));border-color:rgba(150,200,255,.45);box-shadow:0 5px 0 rgba(14,22,64,.9),0 8px 18px rgba(0,0,0,.32)}',
      '.g-pinbtn.right{background:linear-gradient(180deg,rgba(120,64,180,.95),rgba(64,34,120,.96));border-color:rgba(235,190,255,.45)}',
      '.g-pinbtn.launch{background:linear-gradient(180deg,rgba(255,170,64,.97),rgba(226,96,42,.97));border-color:rgba(255,235,190,.55);box-shadow:0 5px 0 rgba(112,42,18,.9),0 8px 18px rgba(0,0,0,.32);font-size:15px}',
      '.g-pinbtn.down{transform:translateY(3px);filter:brightness(1.12)}',
      '.g-jumpbtn{height:54px;border-radius:16px;border:1px solid rgba(210,255,225,.38);background:linear-gradient(180deg,rgba(58,150,108,.92),rgba(26,96,78,.95));box-shadow:0 5px 0 rgba(8,42,38,.85),0 8px 18px rgba(0,0,0,.32);color:#fff;font:800 16px/1 inherit;letter-spacing:.5px;display:flex;align-items:center;justify-content:center;gap:5px;padding:0 4px;white-space:nowrap;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;-webkit-user-drag:none;user-drag:none;cursor:pointer}',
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

  /* ---------- 通用小工具 ---------- */
  var origBodyStyle = null;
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
  function readInsets() {
    var sat = 0, sab = 0;
    try {
      var cs = getComputedStyle(document.documentElement);
      sat = parseFloat(cs.getPropertyValue('--sat')) || 0;
      sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
    } catch (e) {}
    return { sat: Math.max(0, sat), sab: Math.max(0, sab) };
  }

  /* ============================================================
     挂载控制器（LCGame 生命周期，接口与迁移前保持一致）
     ============================================================ */
  var active = null;

  function Controller(kind, host) {
    this.kind = kind; this.host = host;
    this.iframe = null; this.loadingEl = null;
    this.destroyed = false; this.ready = false; this.paused = false;
    this.canPauseFlag = false;
    this.backScope = null;
    this.gotHello = false;
    this.usingVirtual = false;
    this.engineReloads = 0;
    this._timeoutTimer = null;
    this._onMsg = null;
    this._btnBindings = [];
    this._init();
  }

  Controller.prototype._post = function (obj) {
    if (this.destroyed || !this.iframe) return;
    try {
      var win = this.iframe.contentWindow;
      if (!win) return;
      obj.__lc = 1;
      win.postMessage(obj, '*');
    } catch (e) {}
  };

  Controller.prototype._sendInit = function () {
    var G = window.LCGame;
    if (!G) return;
    var st = {};
    try { st = G._state() || {}; } catch (e) {}
    var props = st.props || {};
    var snap = { sound: st.sound !== false, props: { shield: props.shield || 0, hammer: props.hammer || 0, shuffle: props.shuffle || 0, bomb: props.bomb || 0 } };
    var best = { popstar: 0, panda: 0, escape: 0, pinball: 0 };
    try { best.popstar = G._best('popstar') || 0; } catch (e1) {}
    try { best.panda = G._best('panda') || 0; } catch (e2) {}
    try { best.escape = G._best('escape') || 0; } catch (e3) {}
    try { best.pinball = G._best('pinball') || 0; } catch (e4) {}
    this._post({ t: 'init', state: snap, best: best, insets: readInsets() });
  };

  Controller.prototype._hideLoading = function () {
    if (this.loadingEl && this.loadingEl.parentNode) this.loadingEl.parentNode.removeChild(this.loadingEl);
    this.loadingEl = null;
  };

  Controller.prototype._failLoading = function (msg, retry) {
    if (this.loadingEl) {
      var i = this.loadingEl.querySelector('i'); if (i) i.style.display = 'none';
      var s = this.loadingEl.querySelector('span'); if (s) s.textContent = msg;
      var btn = this.loadingEl.querySelector('.g-loading-retry');
      if (btn) btn.style.display = retry ? 'inline-flex' : 'none';
    }
  };

  // 引擎地址：App 内（file:// 页面）走原生拦截的虚拟 https 域名，所有 fetch/XHR 都能正常用；
  // 浏览器预览（http/https）继续用相对路径。
  Controller.prototype._engineURL = function () {
    var base = (location.protocol === 'file:' && !this._forceRelative) ? 'https://lc-cocos.local/cocos/' : 'cocos/';
    return base + 'index.html?game=' + encodeURIComponent(this.kind) + (this.engineReloads ? ('&r=' + this.engineReloads) : '');
  };

  Controller.prototype._armTimeout = function (ms) {
    var self = this;
    if (this._timeoutTimer) { clearTimeout(this._timeoutTimer); this._timeoutTimer = null; }
    this._timeoutTimer = setTimeout(function () {
      self._timeoutTimer = null;
      if (self.destroyed || self.ready || self.gotHello) return;
      if (self.usingVirtual && !self._forceRelative) {
        // 极端情况虚拟域名没被拦截到：自动退回相对路径再试一次（老设备/非 Android 宿主）
        self._forceRelative = true;
        self.usingVirtual = false;
        self.engineReloads++;
        self._failLoading('正在换一种方式启动引擎…');
        try { self.iframe.src = self._engineURL(); } catch (e) {}
        self._armTimeout(9000);
        return;
      }
      self._failLoading('游戏引擎启动超时，请点下面重试', true);
    }, ms);
  };

  Controller.prototype._loadingText = function () {
    if (this.kind === 'panda') return '正在进入竹林…';
    if (this.kind === 'escape') return '正在进入密室…';
    if (this.kind === 'pinball') return '正在摆放弹珠台…';
    return '正在进入星星世界…';
  };

  Controller.prototype._reloadEngine = function () {
    if (this.destroyed || !this.iframe) return;
    this.ready = false; this.gotHello = false;
    this.engineReloads++;
    this._forceRelative = false;
    this.usingVirtual = location.protocol === 'file:';
    var ld = this.loadingEl;
    if (ld) {
      var i = ld.querySelector('i'); if (i) i.style.display = '';
      var s = ld.querySelector('span'); if (s) s.textContent = this._loadingText();
      var btn = ld.querySelector('.g-loading-retry'); if (btn) btn.style.display = 'none';
    } else {
      var ld2 = document.createElement('div');
      ld2.className = 'g-loading';
      ld2.innerHTML = '<i></i><span>' + this._loadingText() + '</span>';
      if (this.host) this.host.appendChild(ld2);
      this.loadingEl = ld2;
    }
    try { this.iframe.src = this._engineURL(); } catch (e) {}
    this._armTimeout(10000);
  };

  Controller.prototype._init = function () {
    var self = this;
    lockBodyByGame();
    try { if (this.host) this.host.innerHTML = ''; } catch (e0) {}

    // 加载遮罩（与迁移前相同的 .g-loading 样式），带超时重试按钮，绝不无限转圈
    var ld = document.createElement('div');
    ld.className = 'g-loading';
    ld.innerHTML = '<i></i><span>' + this._loadingText() + '</span>' +
      '<button class="g-loading-retry" type="button" style="display:none;margin-top:6px;padding:9px 18px;border-radius:11px;border:0;background:#ffb53c;color:#301500;font:800 13px sans-serif">重新加载游戏</button>';
    this.host.appendChild(ld);
    this.loadingEl = ld;
    var retryBtn = ld.querySelector('.g-loading-retry');
    if (retryBtn) retryBtn.addEventListener('click', function (e) { if (e && e.preventDefault) e.preventDefault(); self._reloadEngine(); });

    // iframe 承载 Cocos Creator web-mobile 构建
    var fr = document.createElement('iframe');
    fr.setAttribute('title', this.kind === 'panda' ? '熊猫爬竹子' : (this.kind === 'escape' ? '密室出逃拯救国王' : (this.kind === 'pinball' ? '三维弹珠' : '消灭星星')));
    fr.setAttribute('scrolling', 'no');
    fr.setAttribute('frameborder', '0');
    fr.setAttribute('allow', 'autoplay');
    fr.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;border:0;display:block;background:#070a1c;touch-action:none';
    this.usingVirtual = location.protocol === 'file:';
    fr.src = this._engineURL();
    this.host.appendChild(fr);
    this.iframe = fr;
    this._armTimeout(5000);

    // 熊猫：底部三个控制按钮由父页面构建（与原 Laya 版一致）
    if (this.kind === 'panda') {
      var ctl = document.getElementById('gControls');
      if (ctl) {
        ctl.className = 'g-controls panda3';
        ctl.innerHTML =
          '<button class="g-jumpbtn" id="gPandaLeft" type="button" draggable="false"><span style="font-size:17px">◀</span>左跳</button>' +
          '<button class="g-jumpbtn down" id="gPandaDown" type="button" draggable="false"><span style="font-size:17px">▼</span>下滑</button>' +
          '<button class="g-jumpbtn" id="gPandaRight" type="button" draggable="false">右跳<span style="font-size:17px">▶</span></button>';
        // 长按保护：Android WebView 长按按钮会触发系统“选择/复制/拖拽副本”的幽灵效果并打断操作，
        // 这里在控制区内屏蔽 touchstart 默认行为 + 右键菜单/选择/拖拽事件。
        var blockEv = function (e) { if (e && e.cancelable) e.preventDefault(); return false; };
        ['contextmenu', 'selectstart', 'dragstart'].forEach(function (evb) {
          ctl.addEventListener(evb, blockEv, { passive: false });
          self._btnBindings.push([ctl, blockEv, evb]);
        });
        ctl.addEventListener('touchstart', blockEv, { passive: false, capture: true });
        self._btnBindings.push([ctl, blockEv, 'touchstart', true]);
        // 同一条指令 110ms 内去重：防止个别机型长按时重复派发 pointerdown 导致连跳/重复触发
        var lastCmd = '', lastT = 0;
        var fire = function (cmd) {
          var now = Date.now();
          if (cmd === lastCmd && now - lastT < 110) return;
          lastCmd = cmd; lastT = now;
          self.cmd(cmd);
        };
        var bind = function (id, cmd, upCmd) {
          var el = document.getElementById(id);
          if (!el) return;
          var dn = function (e) {
            if (e && e.cancelable) e.preventDefault();
            fire(cmd);
          };
          el.addEventListener('pointerdown', dn, { passive: false });
          self._btnBindings.push([el, dn]);
          if (upCmd) {
            var up = function (e) {
              if (e && e.cancelable) e.preventDefault();
              self.cmd(upCmd);
            };
            ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
              el.addEventListener(ev, up, { passive: false });
              self._btnBindings.push([el, up, ev]);
            });
          }
        };
        bind('gPandaLeft', 'pandaLeft');
        bind('gPandaRight', 'pandaRight');
        bind('gPandaDown', 'pandaDown', 'pandaDownUp');
      }
    }

    // 三维弹珠：底部左右挡板 + 发射按钮（按住类按钮 pointerup/leave/cancel 都要释放）
    if (this.kind === 'pinball') {
      var pctl = document.getElementById('gControls');
      if (pctl) {
        pctl.className = 'g-controls pinball3';
        pctl.innerHTML =
          '<button class="g-jumpbtn g-pinbtn" id="gPinLeft" type="button" draggable="false">◀ 左挡板</button>' +
          '<button class="g-jumpbtn g-pinbtn right" id="gPinRight" type="button" draggable="false">右挡板 ▶</button>' +
          '<button class="g-jumpbtn g-pinbtn launch" id="gPinLaunch" type="button" draggable="false">🚀 发射</button>';
        var pblock = function (e) { if (e && e.cancelable) e.preventDefault(); return false; };
        ['contextmenu', 'selectstart', 'dragstart'].forEach(function (evb) {
          pctl.addEventListener(evb, pblock, { passive: false });
          self._btnBindings.push([pctl, pblock, evb]);
        });
        pctl.addEventListener('touchstart', pblock, { passive: false, capture: true });
        self._btnBindings.push([pctl, pblock, 'touchstart', true]);
        var pbindHold = function (id, dnCmd, upCmd) {
          var el = document.getElementById(id);
          if (!el) return;
          var dn = function (e) {
            if (e && e.cancelable) e.preventDefault();
            try { el.classList.add('down'); } catch (e0) {}
            self.cmd(dnCmd);
          };
          el.addEventListener('pointerdown', dn, { passive: false });
          self._btnBindings.push([el, dn]);
          var up = function (e) {
            if (e && e.cancelable) e.preventDefault();
            try { el.classList.remove('down'); } catch (e1) {}
            self.cmd(upCmd);
          };
          ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
            el.addEventListener(ev, up, { passive: false });
            self._btnBindings.push([el, up, ev]);
          });
        };
        pbindHold('gPinLeft', 'pinLeft', 'pinLeftUp');
        pbindHold('gPinRight', 'pinRight', 'pinRightUp');
        var launchEl = document.getElementById('gPinLaunch');
        if (launchEl) {
          var ldn = function (e) {
            if (e && e.cancelable) e.preventDefault();
            try { launchEl.classList.add('down'); } catch (e0) {}
            self.cmd('pinLaunch');
            setTimeout(function () { try { launchEl.classList.remove('down'); } catch (e1) {} }, 140);
          };
          launchEl.addEventListener('pointerdown', ldn, { passive: false });
          self._btnBindings.push([launchEl, ldn]);
        }
      }
    }

    this._onMsg = function (ev) { self._handleMessage(ev); };
    window.addEventListener('message', this._onMsg);
  };

  Controller.prototype._handleMessage = function (ev) {
    if (this.destroyed || !ev || !ev.data || ev.data.__lc !== 1) return;
    if (!this.iframe || ev.source !== this.iframe.contentWindow) return;
    var m = ev.data;
    var G = window.LCGame;
    switch (m.t) {
      case 'hello':
        this.gotHello = true;
        this._sendInit();
        break;
      case 'ready':
        this.ready = true;
        if (this._timeoutTimer) { clearTimeout(this._timeoutTimer); this._timeoutTimer = null; }
        this._hideLoading();
        break;
      case 'fail':
        if (this._timeoutTimer) { clearTimeout(this._timeoutTimer); this._timeoutTimer = null; }
        this._failLoading('游戏加载失败（' + (m.msg || '未知原因') + '），请点下面重试', true);
        try { if (K && K.toast) K.toast('游戏加载失败'); } catch (e) {}
        try { console.error('[cocos-game] ' + (m.msg || 'load failed')); } catch (e1) {}
        break;
      case 'hud': {
        var sc = document.getElementById('gScore');
        if (sc && m.score != null) sc.textContent = String(m.score);
        var sub = document.getElementById('gPsub');
        if (sub && m.sub != null) sub.textContent = String(m.sub);
        break;
      }
      case 'overlay': {
        var ov = document.getElementById('gOverlay');
        if (ov) { ov.innerHTML = m.html || ''; ov.classList.add('show'); }
        break;
      }
      case 'hideOverlay': {
        var ov2 = document.getElementById('gOverlay');
        if (ov2) { ov2.classList.remove('show'); ov2.innerHTML = ''; }
        break;
      }
      case 'meta':
        this.canPauseFlag = !!m.canPause;
        if (m.back) this.backScope = m.back; // 'menu' | 'play' | 'modal'：供宿主返回键判断
        try { if (G && G.updatePauseBtn) G.updatePauseBtn(); } catch (e2) {}
        break;
      case 'consume':
        try { if (G && G._consumeProp) G._consumeProp(m.k); } catch (e3) {}
        break;
      case 'addScore':
        try { if (G && G._addScore) G._addScore(m.k, m.s); } catch (e4) {}
        break;
      case 'propActive':
        try {
          if (!G) break;
          if (m.k) { if (G._setPropActive) G._setPropActive(m.k, !!m.on); }
          else if (G._clearPropActive) G._clearPropActive();
        } catch (e5) {}
        break;
      case 'toast':
        try { if (G && G._toast) G._toast(m.msg); } catch (e6) {}
        break;
      case 'exit':
        try { if (G && G.exitGame) G.exitGame(); } catch (e7) {}
        break;
      default:
        break;
    }
  };

  Controller.prototype.canPause = function () { return !!(this.ready && this.canPauseFlag); };
  Controller.prototype.isPaused = function () { return !!this.paused; };
  Controller.prototype.pause = function () {
    if (this.destroyed || this.paused) return;
    this.paused = true;
    this._post({ t: 'cmd', cmd: 'pause' });
  };
  Controller.prototype.resume = function () {
    if (this.destroyed || !this.paused) return;
    this.paused = false;
    this._post({ t: 'cmd', cmd: 'resume' });
  };
  Controller.prototype.useProp = function (k) {
    this._post({ t: 'cmd', cmd: 'useProp', name: k });
  };
  Controller.prototype.cmd = function (name, arg) {
    if (this.destroyed || this.paused) return;
    this._post({ t: 'cmd', cmd: name, arg: arg });
  };
  Controller.prototype.key = function (e) {
    if (this.destroyed || !e) return;
    try {
      // 防止方向键/空格滚动页面；游戏内按键由子页处理
      if (e.type === 'keydown' && (e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (e.cancelable) e.preventDefault();
      }
    } catch (err) {}
    this._post({ t: 'cmd', cmd: 'key', evtType: e.type, key: e.key, repeat: !!e.repeat });
  };
  Controller.prototype.setSound = function (on) {
    this._post({ t: 'cmd', cmd: 'setSound', on: !!on });
  };
  // 返回键：引擎内部可消费时（结算弹窗 / 关卡内）发 back 命令并返回 true；否则返回 false 由宿主退回大厅
  Controller.prototype.handleBack = function () {
    if (this.destroyed) return false;
    if (this.paused) { this.resume(); return true; }
    if (this.backScope === 'modal' || this.backScope === 'play') {
      this._post({ t: 'cmd', cmd: 'back' });
      return true;
    }
    return false;
  };
  Controller.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this._timeoutTimer) { try { clearTimeout(this._timeoutTimer); } catch (e0t) {} this._timeoutTimer = null; }
    if (this._onMsg) { try { window.removeEventListener('message', this._onMsg); } catch (e0) {} this._onMsg = null; }
    for (var i = 0; i < this._btnBindings.length; i++) {
      var bb = this._btnBindings[i];
      try { bb[0].removeEventListener(bb[2] || 'pointerdown', bb[1], !!bb[3]); } catch (e1) {}
    }
    this._btnBindings = [];
    if (this.iframe) {
      try { this.iframe.src = 'about:blank'; } catch (e2) {}
      try { if (this.iframe.parentNode) this.iframe.parentNode.removeChild(this.iframe); } catch (e3) {}
      this.iframe = null;
    }
    this._hideLoading();
    if (active === this) active = null;
    restoreBodyByGame();
  };

  window.LCEngineGames = {
    version: 'Cocos Creator 3.8.6',
    mount: function (kind, host) {
      var c = new Controller(kind, host);
      active = c;
      return c;
    },
    _active: function () { return active; },
    _restoreBody: restoreBodyByGame
  };
})();