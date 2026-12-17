/* 森的计算器 · Cocos Creator 3.8.6 小游戏公共美术 / 音效 / 工具（迁移自 game-kit.js，离线生成，无外部素材） */
import { SpriteFrame } from 'cc';

export const LCK: any = {};
if (typeof window !== 'undefined') { (window as any).LCArt = LCK; }

  LCK.clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
  LCK.lerp = function (a, b, t) { return a + (b - a) * t; };
  LCK.rand = function (a, b) { return a + Math.random() * (b - a); };
  LCK.rnd = function (a, b) { return Math.floor(a + Math.random() * (b - a + 1)); };
  LCK.ease = {
    linear: function (t) { return t; },
    inQuad: function (t) { return t * t; },
    outQuad: function (t) { return 1 - (1 - t) * (1 - t); },
    inOutQuad: function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
    outCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    inOutCubic: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    outQuint: function (t) { return 1 - Math.pow(1 - t, 5); },
    outBack: function (t) { var c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    outBounce: function (t) {
      var n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; }
      if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; }
      t -= 2.625 / d; return n * t * t + 0.984375;
    }
  };

  /* ---------- 颜色 ---------- */
  function hexRgb(hex) {
    hex = String(hex).replace('#', '');
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }
  LCK.rgba = function (hex, a) {
    var c = hexRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  };
  LCK.mix = function (h1, h2, t) {
    var a = hexRgb(h1), b = hexRgb(h2);
    var r = Math.round(a[0] + (b[0] - a[0]) * t), g = Math.round(a[1] + (b[1] - a[1]) * t), bl = Math.round(a[2] + (b[2] - a[2]) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  };

  /* ---------- 画布辅助 ---------- */
  LCK.canvas = function (w, h, dpr, fn) {
    var c = document.createElement('canvas');
    dpr = dpr || 1;
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    var x = c.getContext('2d');
    x.scale(dpr, dpr);
    fn(x, w, h);
    return c;
  };
  // Cocos 侧不再需要 dataURL：直接返回 canvas，由 loadTex 转为 SpriteFrame
  var canvasSeq = 0;
  LCK.toURL = function (c) { c.__lcid = ++canvasSeq; return c; };
  LCK.rrect = function (x, X, Y, W, H, R) {
    R = Math.min(R, W / 2, H / 2);
    x.beginPath();
    x.moveTo(X + R, Y);
    x.arcTo(X + W, Y, X + W, Y + H, R);
    x.arcTo(X + W, Y + H, X, Y + H, R);
    x.arcTo(X, Y + H, X, Y, R);
    x.arcTo(X, Y, X + W, Y, R);
    x.closePath();
  };
  LCK.starPath = function (x, cx, cy, ro, ri, rot) {
    x.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = (rot || -Math.PI / 2) + i * Math.PI / 5;
      var r = i % 2 ? ri : ro;
      var px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
      if (i) x.lineTo(px, py); else x.moveTo(px, py);
    }
    x.closePath();
  };
  function softStar(x, cx, cy, ro, ri, rot, rnd) {
    // 圆角星星，视觉更柔和
    var pts = [];
    for (var i = 0; i < 10; i++) {
      var a = (rot || -Math.PI / 2) + i * Math.PI / 5, r = i % 2 ? ri : ro;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    x.beginPath();
    x.moveTo(pts[0][0], pts[0][1]);
    for (var j = 1; j <= 10; j++) {
      var p = pts[j % 10], prev = pts[j - 1];
      x.quadraticCurveTo(p[0], p[1], (p[0] + (pts[(j + 1) % 10][0])) / 2, (p[1] + (pts[(j + 1) % 10][1])) / 2);
    }
    x.closePath();
  }

  /* ============================================================
     消灭星星美术
     ============================================================ */
  LCK.STAR_COLORS = [
    { main: '#ff4d6d', light: '#ffd0d9', dark: '#a80e3a', glow: '#ff6b8a' },
    { main: '#ff9b2f', light: '#ffe4b0', dark: '#b35400', glow: '#ffb45c' },
    { main: '#3edc81', light: '#c2ffdc', dark: '#0a7c45', glow: '#68eea0' },
    { main: '#46a8ff', light: '#c8e7ff', dark: '#0c4fa8', glow: '#72bdff' },
    { main: '#a56bff', light: '#e6d1ff', dark: '#5020ad', glow: '#bd8fff' }
  ];

  LCK.makeStarURL = function (col) {
    var c = LCK.canvas(160, 160, 1, function (x) {
      x.clearRect(0, 0, 160, 160);
      var gl = x.createRadialGradient(80, 78, 24, 80, 80, 78);
      gl.addColorStop(0, LCK.rgba(col.glow, 0.32));
      gl.addColorStop(0.62, LCK.rgba(col.glow, 0.13));
      gl.addColorStop(1, LCK.rgba(col.glow, 0));
      x.fillStyle = gl;
      x.beginPath(); x.arc(80, 80, 78, 0, Math.PI * 2); x.fill();

      // 底部投影
      x.save();
      x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = 9; x.shadowOffsetY = 6;
      var g = x.createRadialGradient(62, 50, 4, 84, 94, 82);
      g.addColorStop(0, col.light); g.addColorStop(0.32, col.main); g.addColorStop(0.78, col.main); g.addColorStop(1, col.dark);
      softStar(x, 80, 77, 58, 30, -Math.PI / 2);
      x.fillStyle = g; x.fill();
      x.restore();

      // 内层立体高光
      x.save();
      softStar(x, 80, 77, 58, 30, -Math.PI / 2);
      x.clip();
      var hi = x.createLinearGradient(50, 30, 92, 100);
      hi.addColorStop(0, 'rgba(255,255,255,.55)'); hi.addColorStop(0.42, 'rgba(255,255,255,.06)'); hi.addColorStop(1, 'rgba(0,0,0,.20)');
      x.fillStyle = hi; x.fillRect(0, 0, 160, 160);
      var b = x.createRadialGradient(64, 52, 2, 64, 52, 32);
      b.addColorStop(0, 'rgba(255,255,255,.72)'); b.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = b; x.beginPath(); x.ellipse(64, 55, 24, 15, -0.55, 0, Math.PI * 2); x.fill();
      x.restore();

      // 描边
      softStar(x, 80, 77, 57, 29.5, -Math.PI / 2);
      x.lineWidth = 3; x.strokeStyle = 'rgba(255,255,255,.58)'; x.stroke();
      softStar(x, 80, 77, 53.5, 27.5, -Math.PI / 2);
      x.lineWidth = 1.6; x.strokeStyle = 'rgba(0,0,0,.14)'; x.stroke();

      // 高光点
      x.fillStyle = 'rgba(255,255,255,.92)';
      x.beginPath(); x.ellipse(61, 51, 5.2, 3.1, -0.6, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(255,255,255,.65)';
      x.beginPath(); x.arc(70, 45, 2, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };

  LCK.makeSparkURL = function (col) {
    var c = LCK.canvas(48, 48, 1, function (x) {
      x.clearRect(0, 0, 48, 48);
      var g = x.createRadialGradient(24, 24, 0, 24, 24, 24);
      g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.25, LCK.rgba(col.glow, 0.9)); g.addColorStop(1, LCK.rgba(col.glow, 0));
      x.fillStyle = g; x.beginPath(); x.arc(24, 24, 24, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#ffffff';
      LCK.starPath(x, 24, 24, 19, 4.5, 0); x.fill();
      x.fillStyle = LCK.rgba(col.light, 0.95);
      LCK.starPath(x, 24, 24, 12, 3, Math.PI / 4); x.fill();
    });
    return LCK.toURL(c);
  };

  LCK.makeWhiteSparkURL = function () {
    return LCK.makeSparkURL({ glow: '#ffe082', light: '#fff8d6', main: '#fff2c2' });
  };

  LCK.makePanelURL = function (w, h, opt) {
    opt = opt || {};
    var r = opt.r == null ? 16 : opt.r;
    var c = LCK.canvas(w, h, 2, function (x) {
      x.clearRect(0, 0, w, h);
      x.save();
      x.shadowColor = opt.shadow || 'rgba(0,0,0,.35)'; x.shadowBlur = opt.shadowBlur == null ? 10 : opt.shadowBlur; x.shadowOffsetY = opt.shadowY == null ? 4 : opt.shadowY;
      LCK.rrect(x, 1, 1, w - 2, h - 2, r);
      var g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, opt.top || 'rgba(24,32,86,.86)');
      g.addColorStop(1, opt.bottom || 'rgba(10,15,48,.82)');
      x.fillStyle = g; x.fill();
      x.restore();
      LCK.rrect(x, 1.5, 1.5, w - 3, h - 3, r);
      x.lineWidth = 1.5; x.strokeStyle = opt.border || 'rgba(255,255,255,.20)'; x.stroke();
      // 顶部高光线
      LCK.rrect(x, 1.5, 1.5, w - 3, Math.min(18, h - 3), r);
      x.fillStyle = 'rgba(255,255,255,.07)'; x.fill();
    });
    return LCK.toURL(c);
  };

  LCK.makeMascotURL = function () {
    var col = { main: '#ffd23f', light: '#fff6c2', dark: '#d17d00', glow: '#ffe36e' };
    var c = LCK.canvas(180, 180, 1, function (x) {
      x.clearRect(0, 0, 180, 180);
      var gl = x.createRadialGradient(90, 92, 20, 90, 92, 88);
      gl.addColorStop(0, 'rgba(255,227,110,.35)'); gl.addColorStop(1, 'rgba(255,227,110,0)');
      x.fillStyle = gl; x.beginPath(); x.arc(90, 90, 88, 0, Math.PI * 2); x.fill();
      x.save();
      x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 10; x.shadowOffsetY = 6;
      var g = x.createRadialGradient(68, 58, 5, 94, 104, 92);
      g.addColorStop(0, col.light); g.addColorStop(0.35, col.main); g.addColorStop(1, col.dark);
      softStar(x, 90, 88, 68, 36, -Math.PI / 2);
      x.fillStyle = g; x.fill(); x.restore();
      softStar(x, 90, 88, 66, 34.5, -Math.PI / 2);
      x.lineWidth = 3.2; x.strokeStyle = 'rgba(255,255,255,.62)'; x.stroke();
      // 眼睛
      x.fillStyle = '#3b2400';
      x.beginPath(); x.ellipse(74, 84, 5.2, 7.2, 0, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.ellipse(106, 84, 5.2, 7.2, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#fff';
      x.beginPath(); x.arc(76, 81, 2.1, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.arc(108, 81, 2.1, 0, Math.PI * 2); x.fill();
      // 腮红
      x.fillStyle = 'rgba(255,105,120,.55)';
      x.beginPath(); x.ellipse(62, 96, 7, 4.2, 0, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.ellipse(118, 96, 7, 4.2, 0, 0, Math.PI * 2); x.fill();
      // 笑嘴
      x.strokeStyle = '#5a3600'; x.lineWidth = 3.2; x.lineCap = 'round';
      x.beginPath(); x.arc(90, 94, 11, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke();
      // 高光
      x.fillStyle = 'rgba(255,255,255,.85)';
      x.beginPath(); x.ellipse(64, 54, 7, 4, -0.6, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };

  LCK.makePopBgURL = function (W, H, dpr) {
    var c = LCK.canvas(W, H, dpr, function (x) {
      var g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#060a24'); g.addColorStop(0.35, '#121446'); g.addColorStop(0.68, '#2a1a5c'); g.addColorStop(1, '#101a46');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // 星云
      function blob(cx, cy, r, color, a) {
        var rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
        rg.addColorStop(0, LCK.rgba(color, a)); rg.addColorStop(1, LCK.rgba(color, 0));
        x.fillStyle = rg; x.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      blob(W * 0.18, H * 0.16, W * 0.62, '#6a4dff', 0.34);
      blob(W * 0.92, H * 0.42, W * 0.55, '#2fb6ff', 0.18);
      blob(W * 0.5, H * 0.86, W * 0.75, '#ff4fa3', 0.13);
      blob(W * 0.8, H * 0.1, W * 0.36, '#ffd36b', 0.10);
      // 星星
      var seed = 20261217;
      function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
      for (var i = 0; i < 150; i++) {
        var sx = rnd() * W, sy = rnd() * H, r = 0.4 + rnd() * 1.5, a = 0.25 + rnd() * 0.65;
        x.fillStyle = 'rgba(255,255,255,' + a.toFixed(2) + ')';
        x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
        if (rnd() > 0.86) {
          x.strokeStyle = 'rgba(255,255,255,' + (a * 0.6).toFixed(2) + ')';
          x.lineWidth = 1;
          x.beginPath(); x.moveTo(sx - 6, sy); x.lineTo(sx + 6, sy); x.moveTo(sx, sy - 6); x.lineTo(sx, sy + 6); x.stroke();
        }
      }
      // 星座连线
      x.strokeStyle = 'rgba(160,190,255,.22)'; x.lineWidth = 1;
      var pts = [[W * 0.08, H * 0.22], [W * 0.2, H * 0.17], [W * 0.3, H * 0.24], [W * 0.42, H * 0.19], [W * 0.52, H * 0.27]];
      x.beginPath(); pts.forEach(function (p, idx) { idx ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }); x.stroke();
      pts.forEach(function (p) { x.fillStyle = 'rgba(220,235,255,.85)'; x.beginPath(); x.arc(p[0], p[1], 2, 0, Math.PI * 2); x.fill(); });
      // 月亮 / 行星
      var mx = W - 54, my = H * 0.15;
      var mg = x.createRadialGradient(mx - 12, my - 12, 2, mx, my, 34);
      mg.addColorStop(0, '#fff8d8'); mg.addColorStop(0.7, '#ffe39b'); mg.addColorStop(1, '#f0b94d');
      x.save(); x.shadowColor = 'rgba(255,220,120,.75)'; x.shadowBlur = 32;
      x.fillStyle = mg; x.beginPath(); x.arc(mx, my, 26, 0, Math.PI * 2); x.fill(); x.restore();
      x.fillStyle = 'rgba(210,150,50,.25)';
      x.beginPath(); x.arc(mx - 8, my - 5, 5, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.arc(mx + 9, my + 8, 3.6, 0, Math.PI * 2); x.fill();
      // 流星轨迹
      x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 2; x.lineCap = 'round';
      x.beginPath(); x.moveTo(W * 0.62, H * 0.08); x.lineTo(W * 0.78, H * 0.135); x.stroke();
      // 底部云海 / 山影
      var hg = x.createLinearGradient(0, H * 0.72, 0, H);
      hg.addColorStop(0, 'rgba(20,18,68,0)'); hg.addColorStop(0.4, 'rgba(16,15,58,.75)'); hg.addColorStop(1, 'rgba(7,10,32,.96)');
      x.fillStyle = hg;
      x.beginPath(); x.moveTo(0, H * 0.84);
      for (var k = 0; k <= 8; k++) { x.quadraticCurveTo(W * (k / 8 + 0.03), H * (0.78 + (k % 3) * 0.025), W * (k / 8 + 0.125), H * 0.84); }
      x.lineTo(W, H); x.lineTo(0, H); x.closePath(); x.fill();
      // 暗角
      var vg = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,8,.5)');
      x.fillStyle = vg; x.fillRect(0, 0, W, H);
    });
    return LCK.toURL(c);
  };

  /* ============================================================
     熊猫爬竹子美术
     ============================================================ */
  LCK.makePandaBgURL = function (W, H, dpr) {
    // 低饱和灰绿远山 + 薄雾：把前景的亮绿大竹竿衬得清清楚楚
    var c = LCK.canvas(W, H, dpr, function (x) {
      var g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#2d4144'); g.addColorStop(0.35, '#3f5a57'); g.addColorStop(0.7, '#5b766d'); g.addColorStop(1, '#789184');
      x.fillStyle = g; x.fillRect(0, 0, W, H);
      // 顶部薄雾光
      var sg = x.createRadialGradient(W * 0.5, H * 0.1, 10, W * 0.5, H * 0.1, W * 0.95);
      sg.addColorStop(0, 'rgba(225,238,214,.34)'); sg.addColorStop(0.45, 'rgba(205,226,200,.12)'); sg.addColorStop(1, 'rgba(200,225,195,0)');
      x.fillStyle = sg; x.fillRect(0, 0, W, H);
      // 雾带
      function mist(y, h, a) {
        var mg = x.createLinearGradient(0, y - h, 0, y + h);
        mg.addColorStop(0, 'rgba(210,228,214,0)'); mg.addColorStop(0.5, 'rgba(214,231,218,' + a + ')'); mg.addColorStop(1, 'rgba(210,228,214,0)');
        x.fillStyle = mg; x.fillRect(0, y - h, W, h * 2);
      }
      mist(H * 0.26, H * 0.09, 0.18); mist(H * 0.58, H * 0.1, 0.16); mist(H * 0.84, H * 0.1, 0.14);
      // 远山
      function hill(yBase, amp, color, alpha) {
        x.fillStyle = LCK.rgba(color, alpha);
        x.beginPath(); x.moveTo(0, H); x.lineTo(0, yBase);
        for (var k = 0; k <= 6; k++) {
          var x1 = W * (k / 6), x2 = W * ((k + 1) / 6), mx = (x1 + x2) / 2;
          x.quadraticCurveTo(mx, yBase - amp * (0.45 + (k % 3) * 0.3), x2, yBase + (k % 2) * amp * 0.22);
        }
        x.lineTo(W, H); x.closePath(); x.fill();
      }
      hill(H * 0.66, 54, '#2c4546', 0.48);
      hill(H * 0.78, 42, '#263e40', 0.55);
      hill(H * 0.9, 34, '#1e3538', 0.65);
      // 极淡的远景竹影（不抢前景）
      x.save();
      var far = [[W * 0.07, 5], [W * 0.3, 4], [W * 0.5, 6], [W * 0.69, 4], [W * 0.93, 5]];
      far.forEach(function (f, idx) {
        x.fillStyle = 'rgba(28,58,54,.16)';
        x.fillRect(f[0] - f[1] / 2, 0, f[1], H);
        for (var yy = 60 + idx * 23; yy < H; yy += 120) {
          x.fillStyle = 'rgba(24,52,48,.14)';
          x.fillRect(f[0] - f[1] / 2 - 2, yy, f[1] + 4, 3);
        }
      });
      x.restore();
      // 柔和暗角
      var vg = x.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(6,18,20,.4)');
      x.fillStyle = vg; x.fillRect(0, 0, W, H);
    });
    return LCK.toURL(c);
  };

  LCK.makeFarBambooURL = function () {
    // 远景竹影：低对比灰绿色，只铺氛围
    var c = LCK.canvas(512, 256, 1, function (x) {
      x.clearRect(0, 0, 512, 256);
      var stalks = [[40, 7, 0.38], [118, 5, 0.3], [205, 8, 0.36], [300, 6, 0.3], [392, 7, 0.36], [468, 5, 0.3]];
      stalks.forEach(function (s) {
        var sx = s[0], w = s[1], a = s[2];
        var g = x.createLinearGradient(sx - w, 0, sx + w, 0);
        g.addColorStop(0, 'rgba(18,44,42,' + (a * 0.7) + ')'); g.addColorStop(0.5, 'rgba(48,84,76,' + a + ')'); g.addColorStop(1, 'rgba(16,40,38,' + (a * 0.75) + ')');
        x.fillStyle = g; x.fillRect(sx - w / 2, 0, w, 256);
        for (var y = 40; y < 256; y += 78) {
          x.fillStyle = 'rgba(12,34,32,.28)'; x.fillRect(sx - w / 2 - 1, y, w + 2, 2.5);
        }
        x.fillStyle = 'rgba(26,56,50,' + (a * 0.7) + ')';
        for (var l = 0; l < 4; l++) {
          var ly = 30 + l * 58, dir = l % 2 ? 1 : -1;
          x.save(); x.translate(sx, ly); x.rotate(dir * 0.6);
          x.beginPath(); x.ellipse(dir * 16, 0, 18, 4.2, 0, 0, Math.PI * 2); x.fill();
          x.restore();
        }
      });
    });
    return LCK.toURL(c);
  };

  LCK.makeStalkURL = function () {
    // 明亮的粗壮竹竿（96×340 可竖向平铺）：深色描边 + 亮黄绿高光 + 粗竹节环 + 鲜叶
    var W = 96, H = 340;
    var c = LCK.canvas(W, H, 1, function (x) {
      x.clearRect(0, 0, W, H);
      // 竿身投影（贴在竿右侧，与背景拉开层次）
      x.save();
      x.fillStyle = 'rgba(8,24,16,.34)';
      LCK.rrect(x, 15, -4, 78, H + 8, 12); x.fill();
      x.restore();
      // 竹叶（先画，压在竹竿后面作轮廓识别）
      function leaf(cx, cy, dir, scale, alpha) {
        x.save();
        x.translate(cx, cy);
        x.rotate(dir > 0 ? 0.44 : Math.PI - 0.44);
        x.scale(scale, scale);
        var lg = x.createLinearGradient(0, -8, 46, 8);
        lg.addColorStop(0, '#3fae3c'); lg.addColorStop(0.5, '#8fe04d'); lg.addColorStop(1, '#e1ff9a');
        x.fillStyle = lg; x.strokeStyle = '#1a5a24'; x.lineWidth = 2.4; x.lineJoin = 'round';
        x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(22, -15, 46, -3); x.quadraticCurveTo(23, 12, 0, 0); x.closePath(); x.fill(); x.stroke();
        x.strokeStyle = 'rgba(24,90,34,.75)'; x.lineWidth = 1.8;
        x.beginPath(); x.moveTo(4, 0); x.lineTo(40, -2); x.stroke();
        x.restore();
      }

      // 竿身：粗描边 + 鲜亮黄绿渐变
      var bx = 8, bw = 80;
      x.save();
      x.shadowColor = 'rgba(6,26,14,.55)'; x.shadowBlur = 10; x.shadowOffsetY = 3;
      x.fillStyle = '#134a1c'; LCK.rrect(x, bx, -8, bw, H + 16, 13); x.fill();
      x.restore();
      var g = x.createLinearGradient(bx, 0, bx + bw, 0);
      g.addColorStop(0, '#1f6a26');
      g.addColorStop(0.12, '#48a83a');
      g.addColorStop(0.3, '#9be24f');
      g.addColorStop(0.44, '#e6ff9f');
      g.addColorStop(0.56, '#b4ee5d');
      g.addColorStop(0.76, '#5fbe3d');
      g.addColorStop(0.92, '#2b7f2c');
      g.addColorStop(1, '#17521f');
      x.fillStyle = g;
      LCK.rrect(x, bx + 3, -8, bw - 6, H + 16, 10); x.fill();
      // 竖向纤维细纹
      for (var s = 0; s < 12; s++) {
        x.fillStyle = 'rgba(14,74,24,' + (0.04 + (s % 4) * 0.025) + ')';
        x.fillRect(16 + s * 5.6, 0, 1.3, H);
      }
      // 竹节环（每 85px 一个，粗且亮，像经典版一样一眼看出是竹子）
      for (var ny = 42.5; ny < H; ny += 85) {
        // 隆起
        x.fillStyle = 'rgba(12,62,20,.86)';
        LCK.rrect(x, 4, ny - 6, 88, 12, 6); x.fill();
        // 亮面
        var ng = x.createLinearGradient(0, ny - 5, 0, ny + 5);
        ng.addColorStop(0, 'rgba(246,255,205,.96)'); ng.addColorStop(0.45, 'rgba(180,235,95,.9)'); ng.addColorStop(1, 'rgba(34,104,34,.9)');
        x.fillStyle = ng;
        LCK.rrect(x, 8, ny - 4, 80, 7, 3.5); x.fill();
        x.fillStyle = 'rgba(255,255,235,.72)';
        x.fillRect(24, ny - 3, 26, 2.2);
        x.fillStyle = 'rgba(10,52,18,.55)';
        x.fillRect(8, ny + 5, 80, 2.4);
      }
      // 高光条（贯穿竿身左侧）
      var hg = x.createLinearGradient(0, 0, 0, H);
      hg.addColorStop(0, 'rgba(255,255,230,0)'); hg.addColorStop(0.25, 'rgba(255,255,225,.5)'); hg.addColorStop(0.5, 'rgba(255,255,230,.2)'); hg.addColorStop(0.75, 'rgba(255,255,225,.5)'); hg.addColorStop(1, 'rgba(255,255,230,0)');
      x.fillStyle = hg;
      LCK.rrect(x, 27, 0, 8, H, 4); x.fill();
      // 小亮点
      for (var d = 70; d < H; d += 85) {
        x.fillStyle = 'rgba(255,255,235,.6)';
        x.beginPath(); x.arc(31, d, 2.4, 0, Math.PI * 2); x.fill();
      }
    });
    return LCK.toURL(c);
  };

  LCK.makeStalkGlowURL = function () {
    // 当前竹竿的柔光提示（垫在竹竿后面）
    var c = LCK.canvas(64, 256, 1, function (x) {
      x.clearRect(0, 0, 64, 256);
      var lg = x.createLinearGradient(0, 0, 64, 0);
      lg.addColorStop(0, 'rgba(255,246,150,0)');
      lg.addColorStop(0.28, 'rgba(255,246,150,.26)');
      lg.addColorStop(0.5, 'rgba(255,255,210,.58)');
      lg.addColorStop(0.72, 'rgba(255,246,150,.26)');
      lg.addColorStop(1, 'rgba(255,246,150,0)');
      x.fillStyle = lg; x.fillRect(0, 0, 64, 256);
    });
    return LCK.toURL(c);
  };

  function drawPanda(x, pose) {
    // 160x160 坐标；pose: 'a' | 'b' | 'jump'
    x.clearRect(0, 0, 160, 160);
    var upL = pose === 'b' || pose === 'jump', upR = pose === 'a' || pose === 'jump';
    var bodyY = pose === 'jump' ? 84 : 88;
    // 阴影
    x.fillStyle = 'rgba(0,0,0,.18)';
    x.beginPath(); x.ellipse(80, 150, 34, 8, 0, 0, Math.PI * 2); x.fill();
    var outline = '#1c232b';
    x.lineJoin = 'round'; x.lineCap = 'round';
    // 腿
    function limb(cx1, cy1, cx2, cy2, w) {
      x.strokeStyle = outline; x.lineWidth = w + 5; x.beginPath(); x.moveTo(cx1, cy1); x.lineTo(cx2, cy2); x.stroke();
      x.strokeStyle = '#232b34'; x.lineWidth = w; x.beginPath(); x.moveTo(cx1, cy1); x.lineTo(cx2, cy2); x.stroke();
    }
    // 后腿
    if (pose === 'jump') { limb(62, 118, 50, 138, 17); limb(98, 118, 110, 136, 17); }
    else { limb(60, 120, 56, 142, 17); limb(100, 120, 106, 142, 17); }
    // 手臂
    x.save();
    limb(54, 96, upL ? 34 : 44, upL ? 58 : 112, 16);
    limb(106, 96, upR ? 126 : 116, upR ? 58 : 112, 16);
    x.restore();
    // 身体
    var bg = x.createRadialGradient(70, 78, 6, 80, 98, 48);
    bg.addColorStop(0, '#ffffff'); bg.addColorStop(0.7, '#f3f1e8'); bg.addColorStop(1, '#d8d4c6');
    x.fillStyle = bg; x.strokeStyle = outline; x.lineWidth = 4;
    x.beginPath(); x.ellipse(80, bodyY + 22, 33, 37, 0, 0, Math.PI * 2); x.fill(); x.stroke();
    // 肚皮暖光
    x.fillStyle = 'rgba(255,244,214,.55)';
    x.beginPath(); x.ellipse(80, bodyY + 26, 20, 25, 0, 0, Math.PI * 2); x.fill();
    // 黑色肩带
    x.strokeStyle = '#242b33'; x.lineWidth = 15;
    x.beginPath(); x.moveTo(54, bodyY + 2); x.quadraticCurveTo(80, bodyY + 20, 106, bodyY + 2); x.stroke();
    // 耳朵
    x.fillStyle = '#222930'; x.strokeStyle = outline; x.lineWidth = 4;
    x.beginPath(); x.arc(46, 40, 17, 0, Math.PI * 2); x.fill(); x.stroke();
    x.beginPath(); x.arc(114, 40, 17, 0, Math.PI * 2); x.fill(); x.stroke();
    x.fillStyle = 'rgba(255,255,255,.14)';
    x.beginPath(); x.arc(42, 35, 5, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(110, 35, 5, 0, Math.PI * 2); x.fill();
    // 头
    var hg = x.createRadialGradient(62, 48, 8, 80, 66, 52);
    hg.addColorStop(0, '#ffffff'); hg.addColorStop(0.72, '#f7f5ee'); hg.addColorStop(1, '#ddd8ca');
    x.fillStyle = hg; x.strokeStyle = outline; x.lineWidth = 4;
    x.beginPath(); x.ellipse(80, 68, 40, 35, 0, 0, Math.PI * 2); x.fill(); x.stroke();
    // 黑眼圈
    x.fillStyle = '#222930';
    x.save(); x.translate(63, 66); x.rotate(-0.38); x.beginPath(); x.ellipse(0, 0, 15, 12, 0, 0, Math.PI * 2); x.fill(); x.restore();
    x.save(); x.translate(97, 66); x.rotate(0.38); x.beginPath(); x.ellipse(0, 0, 15, 12, 0, 0, Math.PI * 2); x.fill(); x.restore();
    // 眼睛
    x.fillStyle = '#ffffff';
    x.beginPath(); x.arc(65, 65, 5.8, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(95, 65, 5.8, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#10151a';
    x.beginPath(); x.arc(66, 66, 3.6, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(96, 66, 3.6, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(67.4, 64.4, 1.5, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(97.4, 64.4, 1.5, 0, Math.PI * 2); x.fill();
    // 腮红
    x.fillStyle = 'rgba(255,132,142,.55)';
    x.beginPath(); x.ellipse(52, 78, 7.5, 4.5, 0, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(108, 78, 7.5, 4.5, 0, 0, Math.PI * 2); x.fill();
    // 鼻子和嘴
    x.fillStyle = '#2a3038';
    x.beginPath(); x.ellipse(80, 75, 6, 4.4, 0, 0, Math.PI * 2); x.fill();
    x.strokeStyle = '#2a3038'; x.lineWidth = 2.6;
    x.beginPath(); x.moveTo(80, 79); x.quadraticCurveTo(73, 85, 68, 81); x.stroke();
    x.beginPath(); x.moveTo(80, 79); x.quadraticCurveTo(87, 85, 92, 81); x.stroke();
    // 头顶竹叶装饰
    x.save(); x.translate(98, 38); x.rotate(-0.55);
    x.fillStyle = '#55c56c';
    x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(12, -6, 24, 0); x.quadraticCurveTo(12, 5, 0, 0); x.fill();
    x.strokeStyle = '#26733b'; x.lineWidth = 1.4; x.beginPath(); x.moveTo(2, 0); x.lineTo(21, 0); x.stroke();
    x.restore();
    // 怀里小竹笋
    if (pose !== 'jump') {
      x.save(); x.translate(80, 102);
      var sg = x.createLinearGradient(-10, 12, 10, -14);
      sg.addColorStop(0, '#4da653'); sg.addColorStop(1, '#d9ef9a');
      x.fillStyle = sg; x.strokeStyle = '#24552d'; x.lineWidth = 2.4;
      x.beginPath(); x.moveTo(-12, 10); x.quadraticCurveTo(-8, -6, 0, -16); x.quadraticCurveTo(8, -6, 12, 10); x.closePath(); x.fill(); x.stroke();
      x.restore();
    }
  }
  LCK.makePandaURL = function (pose) {
    var c = LCK.canvas(160, 160, 1, function (x) { drawPanda(x, pose); });
    return LCK.toURL(c);
  };

  LCK.makeBugURLa = function () {
    // 黄黑甲虫（头朝下）
    var c = LCK.canvas(128, 160, 1, function (x) {
      x.clearRect(0, 0, 128, 160);
      // 腿
      x.strokeStyle = '#1d1f24'; x.lineWidth = 4.5; x.lineCap = 'round';
      [[-1, 58], [1, 58], [-1, 82], [1, 82], [-1, 106], [1, 106]].forEach(function (p) {
        x.beginPath(); x.moveTo(64 + p[0] * 20, p[1]); x.quadraticCurveTo(64 + p[0] * 34, p[1] + 6, 64 + p[0] * 38, p[1] + 16); x.stroke();
      });
      // 身体
      var g = x.createLinearGradient(38, 0, 90, 0);
      g.addColorStop(0, '#b98a00'); g.addColorStop(0.45, '#ffe14a'); g.addColorStop(1, '#e0a800');
      x.save(); x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 8; x.shadowOffsetY = 4;
      x.fillStyle = g; x.strokeStyle = '#2b2400'; x.lineWidth = 4;
      x.beginPath(); x.ellipse(64, 78, 27, 46, 0, 0, Math.PI * 2); x.fill(); x.stroke(); x.restore();
      // 黑条纹
      x.save(); x.beginPath(); x.ellipse(64, 78, 25, 44, 0, 0, Math.PI * 2); x.clip();
      x.fillStyle = '#26231a';
      x.fillRect(34, 48, 60, 9); x.fillRect(34, 78, 60, 9); x.fillRect(34, 108, 60, 8);
      x.restore();
      // 头
      x.fillStyle = '#23201a'; x.strokeStyle = '#0d0c08'; x.lineWidth = 3;
      x.beginPath(); x.ellipse(64, 132, 20, 15, 0, 0, Math.PI * 2); x.fill(); x.stroke();
      // 眼睛
      x.fillStyle = '#fff'; x.beginPath(); x.arc(55, 134, 4.2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(73, 134, 4.2, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#e62e2e'; x.beginPath(); x.arc(55, 135, 2.2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(73, 135, 2.2, 0, Math.PI * 2); x.fill();
      // 触角
      x.strokeStyle = '#1d1c18'; x.lineWidth = 3.4; x.lineCap = 'round';
      x.beginPath(); x.moveTo(54, 144); x.quadraticCurveTo(42, 154, 38, 150); x.stroke();
      x.beginPath(); x.moveTo(74, 144); x.quadraticCurveTo(86, 154, 90, 150); x.stroke();
      // 高光
      x.fillStyle = 'rgba(255,255,255,.45)';
      x.beginPath(); x.ellipse(52, 62, 5, 13, 0.12, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeBugURLb = function () {
    // 紫色独角仙
    var c = LCK.canvas(128, 160, 1, function (x) {
      x.clearRect(0, 0, 128, 160);
      x.strokeStyle = '#241a33'; x.lineWidth = 4.5; x.lineCap = 'round';
      [[-1, 58], [1, 58], [-1, 84], [1, 84], [-1, 108], [1, 108]].forEach(function (p) {
        x.beginPath(); x.moveTo(64 + p[0] * 22, p[1]); x.quadraticCurveTo(64 + p[0] * 36, p[1] + 5, 64 + p[0] * 40, p[1] + 15); x.stroke();
      });
      var g = x.createLinearGradient(38, 0, 92, 0);
      g.addColorStop(0, '#4b1f85'); g.addColorStop(0.42, '#c084ff'); g.addColorStop(0.68, '#8a3be0'); g.addColorStop(1, '#3b126b');
      x.save(); x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 8; x.shadowOffsetY = 4;
      x.fillStyle = g; x.strokeStyle = '#2b114d'; x.lineWidth = 4;
      x.beginPath(); x.ellipse(64, 80, 29, 45, 0, 0, Math.PI * 2); x.fill(); x.stroke(); x.restore();
      // 背壳中线
      x.strokeStyle = 'rgba(40,12,78,.65)'; x.lineWidth = 3.4;
      x.beginPath(); x.moveTo(64, 40); x.lineTo(64, 120); x.stroke();
      x.fillStyle = 'rgba(255,255,255,.32)';
      x.beginPath(); x.ellipse(52, 66, 5, 15, 0.15, 0, Math.PI * 2); x.fill();
      // 头 + 角
      x.fillStyle = '#3a1a66'; x.strokeStyle = '#1f0b3a'; x.lineWidth = 3;
      x.beginPath(); x.ellipse(64, 128, 22, 17, 0, 0, Math.PI * 2); x.fill(); x.stroke();
      x.fillStyle = '#2a0f52'; x.beginPath(); x.moveTo(54, 142); x.quadraticCurveTo(64, 160, 78, 156); x.quadraticCurveTo(68, 150, 62, 138); x.closePath(); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(52, 130, 4, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(76, 130, 4, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#ffd84a'; x.beginPath(); x.arc(53, 131, 2.2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(77, 131, 2.2, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeBugURLc = function () {
    // 飞虫 / 黄蜂
    var c = LCK.canvas(150, 150, 1, function (x) {
      x.clearRect(0, 0, 150, 150);
      // 翅膀
      x.fillStyle = 'rgba(210,240,255,.55)'; x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 2;
      x.beginPath(); x.ellipse(44, 62, 28, 14, -0.55, 0, Math.PI * 2); x.fill(); x.stroke();
      x.beginPath(); x.ellipse(106, 62, 28, 14, 0.55, 0, Math.PI * 2); x.fill(); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1.2;
      x.beginPath(); x.moveTo(26, 66); x.lineTo(56, 58); x.moveTo(124, 66); x.lineTo(94, 58); x.stroke();
      // 身体
      var g = x.createLinearGradient(55, 0, 95, 0);
      g.addColorStop(0, '#c47c00'); g.addColorStop(0.5, '#ffe14a'); g.addColorStop(1, '#c47c00');
      x.fillStyle = g; x.strokeStyle = '#2a2000'; x.lineWidth = 4;
      x.beginPath(); x.ellipse(75, 88, 25, 38, 0, 0, Math.PI * 2); x.fill(); x.stroke();
      x.save(); x.beginPath(); x.ellipse(75, 88, 23, 36, 0, 0, Math.PI * 2); x.clip();
      x.fillStyle = '#26221a'; x.fillRect(48, 76, 54, 8); x.fillRect(48, 96, 54, 8); x.fillRect(48, 114, 54, 7);
      x.restore();
      // 头
      x.fillStyle = '#2a241c'; x.beginPath(); x.ellipse(75, 132, 18, 14, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#fff'; x.beginPath(); x.arc(67, 132, 4.2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(83, 132, 4.2, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#ff3b3b'; x.beginPath(); x.arc(67, 133, 2.2, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(83, 133, 2.2, 0, Math.PI * 2); x.fill();
      // 尾针
      x.fillStyle = '#2a241c'; x.beginPath(); x.moveTo(68, 48); x.lineTo(75, 26); x.lineTo(82, 48); x.closePath(); x.fill();
      x.fillStyle = 'rgba(255,255,255,.4)'; x.beginPath(); x.ellipse(64, 70, 4, 12, 0.1, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };

  LCK.makeShootURL = function (gold) {
    var c = LCK.canvas(128, 150, 1, function (x) {
      x.clearRect(0, 0, 128, 150);
      var cols = gold ? ['#b57400', '#ffe066', '#fff6bf', '#ffc21a'] : ['#2d7a3b', '#6bc95f', '#d7f5a2', '#3fa34a'];
      if (gold) {
        var gl = x.createRadialGradient(64, 78, 8, 64, 78, 70);
        gl.addColorStop(0, 'rgba(255,224,102,.55)'); gl.addColorStop(1, 'rgba(255,224,102,0)');
        x.fillStyle = gl; x.beginPath(); x.arc(64, 78, 70, 0, Math.PI * 2); x.fill();
      }
      // 笋尖层叠
      var layers = [[46, 118, 36, 70], [58, 100, 28, 46], [70, 82, 20, 36]];
      layers.forEach(function (L, i) {
        var cx = 64, base = L[1], half = L[2], top = L[3];
        var g = x.createLinearGradient(cx - half, 0, cx + half, 0);
        g.addColorStop(0, cols[0]); g.addColorStop(0.45, cols[1]); g.addColorStop(0.72, cols[2]); g.addColorStop(1, cols[3]);
        x.fillStyle = g; x.strokeStyle = gold ? '#7a4a00' : '#1d5528'; x.lineWidth = 4;
        x.beginPath();
        x.moveTo(cx - half, base);
        x.quadraticCurveTo(cx - half * 0.8, base - top * 0.55, cx, base - top);
        x.quadraticCurveTo(cx + half * 0.8, base - top * 0.55, cx + half, base);
        x.quadraticCurveTo(cx, base + 10, cx - half, base);
        x.closePath(); x.fill(); x.stroke();
        // 笋壳纹
        x.strokeStyle = 'rgba(0,0,0,.18)'; x.lineWidth = 2;
        x.beginPath(); x.moveTo(cx - half * 0.5, base - 4); x.quadraticCurveTo(cx - half * 0.2, base - top * 0.5, cx, base - top + 6); x.stroke();
      });
      x.fillStyle = 'rgba(255,255,255,.5)';
      x.beginPath(); x.ellipse(50, 96, 5, 11, 0.3, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeLeafURL = function () {
    var c = LCK.canvas(128, 128, 1, function (x) {
      x.clearRect(0, 0, 128, 128);
      var gl = x.createRadialGradient(64, 64, 5, 64, 64, 60);
      gl.addColorStop(0, 'rgba(180,255,160,.35)'); gl.addColorStop(1, 'rgba(180,255,160,0)');
      x.fillStyle = gl; x.beginPath(); x.arc(64, 64, 60, 0, Math.PI * 2); x.fill();
      function leaf(cx, cy, rot, len, wid, c1, c2) {
        x.save(); x.translate(cx, cy); x.rotate(rot);
        var g = x.createLinearGradient(0, 0, len, 0);
        g.addColorStop(0, c1); g.addColorStop(0.6, c2); g.addColorStop(1, '#e9ffc4');
        x.fillStyle = g; x.strokeStyle = '#1f5c2e'; x.lineWidth = 3.4;
        x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(len * 0.45, -wid, len, 0); x.quadraticCurveTo(len * 0.45, wid, 0, 0); x.fill(); x.stroke();
        x.strokeStyle = 'rgba(30,92,46,.6)'; x.lineWidth = 2;
        x.beginPath(); x.moveTo(4, 0); x.lineTo(len - 6, 0); x.stroke();
        x.restore();
      }
      leaf(30, 70, -0.65, 74, 18, '#2c8f45', '#5ece6c');
      leaf(44, 78, -0.05, 70, 17, '#37a653', '#7ce07c');
      leaf(38, 66, 0.62, 64, 16, '#2d9548', '#69d875');
      // 露珠
      x.fillStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.arc(78, 62, 4.5, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.arc(79, 61, 1.8, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeHeartURL = function () {
    var c = LCK.canvas(128, 128, 1, function (x) {
      x.clearRect(0, 0, 128, 128);
      var gl = x.createRadialGradient(64, 64, 8, 64, 64, 62);
      gl.addColorStop(0, 'rgba(255,110,130,.45)'); gl.addColorStop(1, 'rgba(255,110,130,0)');
      x.fillStyle = gl; x.beginPath(); x.arc(64, 64, 62, 0, Math.PI * 2); x.fill();
      x.save();
      x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 8; x.shadowOffsetY = 4;
      var g = x.createRadialGradient(48, 44, 4, 64, 68, 54);
      g.addColorStop(0, '#ffd0d8'); g.addColorStop(0.32, '#ff5c78'); g.addColorStop(1, '#a80f38');
      x.fillStyle = g; x.strokeStyle = '#6e0b26'; x.lineWidth = 4;
      x.beginPath(); x.moveTo(64, 108);
      x.bezierCurveTo(18, 78, 16, 42, 40, 34); x.bezierCurveTo(54, 30, 62, 42, 64, 48);
      x.bezierCurveTo(66, 42, 74, 30, 88, 34); x.bezierCurveTo(112, 42, 110, 78, 64, 108);
      x.closePath(); x.fill(); x.stroke(); x.restore();
      x.fillStyle = 'rgba(255,255,255,.8)';
      x.beginPath(); x.ellipse(44, 50, 9, 5.5, -0.6, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(255,255,255,.55)';
      x.beginPath(); x.arc(36, 62, 3.4, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeBubbleURL = function () {
    var c = LCK.canvas(180, 180, 1, function (x) {
      x.clearRect(0, 0, 180, 180);
      var g = x.createRadialGradient(90, 90, 50, 90, 90, 86);
      g.addColorStop(0, 'rgba(110,235,255,0)'); g.addColorStop(0.72, 'rgba(110,235,255,.13)'); g.addColorStop(0.92, 'rgba(170,250,255,.5)'); g.addColorStop(1, 'rgba(180,255,255,.08)');
      x.fillStyle = g; x.beginPath(); x.arc(90, 90, 86, 0, Math.PI * 2); x.fill();
      x.strokeStyle = 'rgba(190,255,255,.85)'; x.lineWidth = 3.2;
      x.beginPath(); x.arc(90, 90, 82, 0, Math.PI * 2); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 5; x.lineCap = 'round';
      x.beginPath(); x.arc(90, 90, 69, -2.5, -1.72); x.stroke();
      x.fillStyle = 'rgba(255,255,255,.85)';
      x.beginPath(); x.arc(132, 52, 5, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeDustURL = function () {
    var c = LCK.canvas(64, 64, 1, function (x) {
      x.clearRect(0, 0, 64, 64);
      var g = x.createRadialGradient(32, 32, 2, 32, 32, 30);
      g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(0.5, 'rgba(220,250,230,.4)'); g.addColorStop(1, 'rgba(220,250,230,0)');
      x.fillStyle = g; x.beginPath(); x.arc(32, 32, 30, 0, Math.PI * 2); x.fill();
    });
    return LCK.toURL(c);
  };
  LCK.makeLeafParticleURL = function () {
    var c = LCK.canvas(48, 48, 1, function (x) {
      x.clearRect(0, 0, 48, 48);
      var g = x.createLinearGradient(6, 34, 40, 12);
      g.addColorStop(0, '#2e8a46'); g.addColorStop(1, '#b9f193');
      x.fillStyle = g;
      x.beginPath(); x.moveTo(6, 36); x.quadraticCurveTo(16, 8, 42, 10); x.quadraticCurveTo(32, 36, 6, 36); x.fill();
      x.strokeStyle = 'rgba(20,80,40,.5)'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(9, 34); x.lineTo(37, 13); x.stroke();
    });
    return LCK.toURL(c);
  };

  /* ============================================================
     熊猫爬竹子 v6 · 经典像素风美术（按抖音原版视频逐帧还原）
     ============================================================ */
  function PixArt(gw: number, gh: number) {
    this.gw = gw; this.gh = gh;
    this.d = new Array(gw * gh).fill('');
  }
  PixArt.prototype.set = function (x: number, y: number, c: string) {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.gw && y < this.gh) this.d[y * this.gw + x] = c;
  };
  PixArt.prototype.get = function (x: number, y: number): string {
    if (x < 0 || y < 0 || x >= this.gw || y >= this.gh) return '';
    return this.d[y * this.gw + x];
  };
  PixArt.prototype.rect = function (x: number, y: number, w: number, h: number, c: string) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, c);
  };
  PixArt.prototype.ell = function (cx: number, cy: number, rx: number, ry: number, c: string) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c);
      }
    }
  };
  PixArt.prototype.band = function (x0: number, x1: number, y0: number, h: number, c: string, only: string) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x <= x1; x++) {
      const cur = this.get(x, y);
      if (cur && (!only || cur === only)) this.set(x, y, c);
    }
  };
  PixArt.prototype.outline = function (c: string) {
    const add: number[] = [];
    for (let y = 0; y < this.gh; y++) for (let x = 0; x < this.gw; x++) {
      if (this.d[y * this.gw + x]) continue;
      if (this.get(x + 1, y) || this.get(x - 1, y) || this.get(x, y + 1) || this.get(x, y - 1)) { add.push(x, y); }
    }
    for (let i = 0; i < add.length; i += 2) this.set(add[i], add[i + 1], c);
  };
  PixArt.prototype.render = function (pal: any, scale: number): any {
    const gw = this.gw, gh = this.gh;
    const c = document.createElement('canvas');
    c.width = gw * scale; c.height = gh * scale;
    const x = c.getContext('2d') as any;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const k = this.d[j * gw + i];
      if (!k) continue;
      x.fillStyle = pal[k] || '#000000';
      x.fillRect(i * scale, j * scale, scale, scale);
    }
    return c;
  };

  function makePandaPix(pose: string): any {
    const p = new PixArt(32, 34);
    const bob = pose === 'b' ? 1 : 0;
    // 耳朵
    p.ell(7.5, 5.5, 3.8, 3.4, 'k'); p.ell(22.5, 5.5, 3.8, 3.4, 'k');
    // 腿
    if (pose === 'jump') { p.ell(8, 30, 4.6, 3.2, 'k'); p.ell(22, 30, 4.6, 3.2, 'k'); }
    else if (pose === 'b') { p.ell(9, 30 - bob, 4.4, 3.2, 'k'); p.ell(21, 30 + bob, 4.4, 3.2, 'k'); }
    else { p.ell(8.5, 30 - bob, 4.4, 3.2, 'k'); p.ell(21.5, 30 + bob, 4.4, 3.2, 'k'); }
    // 白肚皮
    p.ell(15, 22.5, 9.4, 8.2, 'w');
    p.ell(13.5, 23, 4.6, 5, 'W');
    // 黑手臂（右臂抱住右侧竹竿）
    if (pose === 'jump') { p.ell(3.6, 19, 3.4, 4.6, 'k'); p.ell(27.4, 19, 3.4, 4.6, 'k'); }
    else if (pose === 'b') { p.ell(4.8, 17.5, 3.4, 5, 'k'); p.ell(26.2, 21.5, 3.4, 4.4, 'k'); }
    else { p.ell(4.8, 19.5, 3.4, 5, 'k'); p.ell(26.2, 20, 3.4, 4.6, 'k'); }
    // 头
    p.ell(15, 11.5, 10.6, 9.4, 'w');
    // 黑眼圈
    p.ell(10, 10.5, 3.8, 4.6, 'k');
    p.ell(20, 10.5, 3.8, 4.6, 'k');
    // 眼睛
    if (pose === 'jump') {
      p.rect(9, 9, 2, 2, 'w'); p.rect(19, 9, 2, 2, 'w');
      p.set(10, 10, 'K'); p.set(20, 10, 'K');
    } else {
      p.set(9, 10, 'w'); p.set(10, 9, 'w'); p.set(11, 10, 'w');
      p.set(19, 10, 'w'); p.set(20, 9, 'w'); p.set(21, 10, 'w');
    }
    // 鼻子 + 嘴
    p.rect(14, 13, 3, 2, 'k');
    p.set(12, 15, 'k'); p.set(13, 16, 'k'); p.set(14, 17, 'k'); p.set(15, 17, 'k'); p.set(16, 17, 'k'); p.set(17, 16, 'k'); p.set(18, 15, 'k');
    // 腮红
    p.set(7, 14, 'p'); p.set(8, 14, 'p'); p.set(22, 14, 'p'); p.set(23, 14, 'p');
    // 白脚掌
    if (pose !== 'jump') { p.rect(6, 31, 3, 1, 'w'); p.rect(20, 31, 3, 1, 'w'); }
    p.outline('K');
    return p;
  }
  LCK.makePandaV6URL = function (pose: string) {
    const pal = { k: '#1b1f25', K: '#0a0c10', w: '#f6f6f1', W: '#ffffff', p: '#ff9aa6' };
    return LCK.toURL(makePandaPix(pose).render(pal, 8));
  };

  LCK.makeBeeV6URL = function () {
    const p = new PixArt(16, 22);
    p.set(5, 2, 'k'); p.set(4, 1, 'k'); p.set(10, 2, 'k'); p.set(11, 1, 'k');
    p.set(2, 10, 'k'); p.set(1, 11, 'k'); p.set(2, 14, 'k'); p.set(1, 15, 'k');
    p.set(13, 10, 'k'); p.set(14, 11, 'k'); p.set(13, 14, 'k'); p.set(14, 15, 'k');
    p.ell(8, 12.5, 4.8, 7.2, 'y');
    p.rect(5, 7, 2, 1, 'Y');
    p.band(2, 13, 9, 2, 'k', 'y');
    p.band(2, 13, 13, 2, 'k', 'y');
    p.set(8, 11, 'k'); p.set(7, 12, 'k'); p.set(9, 12, 'k');
    p.ell(8, 4.2, 3.4, 3.2, 'k');
    p.rect(6, 3, 2, 2, 'w'); p.set(7, 4, 'K');
    p.outline('K');
    const pal = { y: '#ffe033', Y: '#fff49a', k: '#1c1a12', K: '#070604', w: '#ffffff' };
    return LCK.toURL(p.render(pal, 8));
  };

  LCK.makePurpleV6URL = function () {
    const p = new PixArt(16, 20);
    p.set(5, 2, 'k'); p.set(4, 1, 'k'); p.set(10, 2, 'k'); p.set(11, 1, 'k');
    p.set(2, 10, 'k'); p.set(1, 11, 'k'); p.set(2, 14, 'k'); p.set(1, 15, 'k');
    p.set(13, 10, 'k'); p.set(14, 11, 'k'); p.set(13, 14, 'k'); p.set(14, 15, 'k');
    p.ell(8, 11.5, 4.6, 6.6, 'p');
    p.rect(8, 6, 1, 12, 'D');
    p.rect(5, 7, 2, 4, 'P');
    p.ell(8, 4.2, 3.4, 3.0, 'k');
    p.rect(6, 3, 2, 2, 'w'); p.set(7, 4, 'K');
    p.outline('K');
    const pal = { p: '#9a55d2', P: '#d9b6f7', D: '#5a2a8a', k: '#1d1428', K: '#08050e', w: '#ffffff' };
    return LCK.toURL(p.render(pal, 8));
  };

  LCK.makeWormV6URL = function (frame: string) {
    const p = new PixArt(10, 20);
    if (frame === 's') {
      p.rect(2, 4, 5, 3, 'g');
      p.rect(1, 5, 3, 4, 'g');
      p.rect(2, 8, 6, 3, 'g');
      p.rect(5, 9, 3, 4, 'g');
      p.rect(2, 11, 6, 3, 'g');
      p.rect(2, 5, 1, 2, 'G');
      p.set(6, 5, 'k'); p.set(7, 5, 'k');
    } else {
      p.rect(3, 1, 4, 18, 'g');
      p.rect(2, 2, 6, 16, 'g');
      p.rect(3, 2, 1, 15, 'G');
      p.set(3, 3, 'k'); p.set(5, 3, 'k');
      for (let y = 5; y <= 16; y += 3) p.set(1, y, 'k');
    }
    p.outline('K');
    const pal = { g: '#35e04a', G: '#a4ffa6', k: '#10240f', K: '#04140a' };
    return LCK.toURL(p.render(pal, 8));
  };

  LCK.makeSunV6URL = function () {
    const p = new PixArt(14, 14);
    p.rect(1, 1, 12, 12, 't');
    p.set(1, 1, ''); p.set(12, 1, ''); p.set(1, 12, ''); p.set(12, 12, '');
    p.set(2, 1, ''); p.set(11, 1, ''); p.set(2, 12, ''); p.set(11, 12, ''); p.set(1, 2, ''); p.set(12, 2, ''); p.set(1, 11, ''); p.set(12, 11, '');
    p.ell(7, 7, 4.7, 4.7, 'd');
    [[7, 2.6], [7, 10.2], [2.6, 7], [10.2, 7], [4, 4], [10, 4], [4, 10], [10, 10]].forEach(function (q) {
      p.rect(Math.round(q[0]) - 1, Math.round(q[1]) - 1, 2, 2, 'y');
    });
    p.ell(7, 7, 2.1, 2.1, 'o');
    p.set(6, 6, 'W');
    p.outline('K');
    const pal = { t: '#2fa79a', d: '#145e5c', y: '#ffe06a', o: '#b9771f', W: '#fff6c8', K: '#0e3d3c' };
    return LCK.toURL(p.render(pal, 8));
  };

  LCK.makePoleV6URL = function (pw: number, dpr: number) {
    // 米白/奶油色粗竹竿（带深棕阴影锯齿 + 竹节），22×88 像素格，可竖向无缝平铺
    const gw = 22, gh = 88;
    const c = LCK.canvas(pw, Math.round(pw * gh / gw), dpr, function (x: any, w: number, h: number) {
      let seed = 20261217;
      function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
      const grid: string[][] = [];
      for (let y = 0; y < gh; y++) {
        const row: string[] = [];
        const jag = Math.round(15.2 + Math.sin(y * 0.52) * 0.9 + Math.sin(y * 0.19 + 1) * 0.8 + (rnd() < 0.1 ? -1 : 0));
        for (let col = 0; col < gw; col++) {
          let cl: string;
          const r = rnd();
          if (col === 0) cl = '#2f2513';
          else if (col >= 21) cl = '#3a2c15';
          else if (col >= jag) cl = r < 0.34 ? '#6b5632' : (r < 0.68 ? '#57431f' : '#7a6440');
          else if (col >= jag - 2) cl = r < 0.5 ? '#b09e6d' : '#a08e5e';
          else if (col >= jag - 4) cl = '#d3c497';
          else cl = r < 0.16 ? '#fffbe2' : (r < 0.32 ? '#f4eecb' : '#ece4bd');
          row.push(cl);
        }
        grid.push(row);
      }
      // 竹节环（每 44 行一个）
      for (let ny = 20; ny < gh; ny += 44) {
        for (let col = 1; col < 21; col++) {
          const wv = (col + ny) % 3;
          if (ny - 1 >= 0) grid[ny - 1][col] = col < 13 ? '#fff9dd' : '#c9b480';
          grid[ny][col] = wv === 0 ? '#3d2d12' : '#4a3818';
          grid[ny + 1][col] = wv === 1 ? '#3d2d12' : '#57431f';
          if (ny + 2 < gh) grid[ny + 2][col] = col < 14 ? '#8a7343' : '#6b5632';
        }
        // 节刺 / 根须
        for (let k = 0; k < 3; k++) {
          const yy = ny + 2 + k;
          if (yy < gh) { grid[yy][14] = '#4a3818'; if (k < 2) grid[yy][15] = '#4a3818'; }
        }
        if (ny - 2 >= 0) { grid[ny - 2][1] = '#3d2d12'; grid[ny - 2][2] = '#3d2d12'; }
      }
      // 竖向裂纹
      for (let k = 0; k < 7; k++) {
        const cx = 6 + Math.floor(rnd() * 9), cy = Math.floor(rnd() * gh);
        for (let d = 0; d < 3; d++) grid[(cy + d) % gh][cx] = '#b9a878';
      }
      const cw = w / gw, ch = h / gh;
      for (let y = 0; y < gh; y++) for (let col = 0; col < gw; col++) {
        x.fillStyle = grid[y][col];
        x.fillRect(col * cw, y * ch, cw + 0.5, ch + 0.5);
      }
    });
    return LCK.toURL(c);
  };

  LCK.makePandaBgV6URL = function (W: number, H: number, dpr: number) {
    // 亮绿手绘像素竹林：竖向竹影 + 竹叶丛 + 薄雾
    const gw = 96, gh = Math.max(80, Math.round(96 * H / W));
    const c = LCK.canvas(W, H, dpr, function (x: any, w: number, h: number) {
      let seed = 777123;
      function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
      function rgb(r: number, g: number, b: number) { return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')'; }
      function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
      const grid: string[][] = [];
      for (let y = 0; y < gh; y++) {
        const row: string[] = [];
        const t = y / (gh - 1);
        let r = lerp(176, 104, t), g = lerp(228, 176, t), b = lerp(148, 102, t);
        if (t > 0.84) { const k = (t - 0.84) / 0.16; r = lerp(r, 58, k * 0.7); g = lerp(g, 116, k * 0.7); b = lerp(b, 78, k * 0.7); }
        const mist = Math.exp(-Math.pow((t - 0.3) / 0.12, 2)) * 0.22 + Math.exp(-Math.pow((t - 0.62) / 0.1, 2)) * 0.16;
        r = lerp(r, 224, mist); g = lerp(g, 242, mist); b = lerp(b, 202, mist);
        for (let col = 0; col < gw; col++) {
          const n = (rnd() - 0.5) * 14;
          row.push(rgb(r + n, g + n, b + n * 0.8));
        }
        grid.push(row);
      }
      // 竖向竹影带
      const bands = [5, 16, 29, 41, 53, 67, 79, 90];
      for (let bi = 0; bi < bands.length; bi++) {
        const bx = bands[bi], bw = bi % 2 ? 2 : 3;
        const light = bi % 3 === 0;
        for (let y = 0; y < gh; y++) for (let dx = 0; dx < bw; dx++) {
          const col = bx + dx;
          if (col >= gw) continue;
          if (dx === 0 || dx === bw - 1) grid[y][col] = light ? rgb(170, 214, 150) : rgb(92, 152, 98);
          if ((y + bi * 9) % 17 < 2) grid[y][col] = light ? rgb(140, 190, 126) : rgb(72, 128, 82);
        }
      }
      // 竹叶丛
      const leafCols: string[] = [rgb(128, 196, 116), rgb(160, 216, 134), rgb(96, 164, 102), rgb(186, 228, 156), rgb(70, 136, 84)];
      for (let k = 0; k < 34; k++) {
        const cx = rnd() * gw, cy = rnd() * gh * 0.94;
        const n = 5 + Math.floor(rnd() * 5);
        for (let s = 0; s < n; s++) {
          const dir = rnd() < 0.5 ? -1 : 1;
          const len = 4 + Math.floor(rnd() * 6);
          const lx = cx + (rnd() - 0.5) * 12, ly = cy + (rnd() - 0.5) * 8;
          const lc = leafCols[Math.floor(rnd() * leafCols.length)];
          for (let d = 0; d < len; d++) {
            const px = Math.round(lx + dir * d), py = Math.round(ly - d * 0.42 + Math.sin(d * 0.9) * 0.8);
            if (px >= 0 && px < gw && py >= 0 && py < gh) {
              grid[py][px] = lc;
              if (py + 1 < gh && d % 2 === 0) grid[py + 1][px] = lc;
            }
          }
        }
      }
      const cw = w / gw, ch = h / gh;
      for (let y = 0; y < gh; y++) for (let col = 0; col < gw; col++) {
        x.fillStyle = grid[y][col];
        x.fillRect(col * cw, y * ch, cw + 0.6, ch + 0.6);
      }
    });
    return LCK.toURL(c);
  };

  /* ============================================================
     音效合成（WebAudio，无需音频文件，离线可用）
     ============================================================ */
  function SoundKit(isOn) {
    this.on = !!isOn();
    this.ctx = null;
    this.master = null;
    this.musicTimer = null;
    this.musicMode = '';
    this.musicStep = 0;
  }
  SoundKit.prototype.unlock = function () {
    if (this.ctx) { if (this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) {} } return this.ctx; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    } catch (e) { this.ctx = null; }
    if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e2) {} }
    return this.ctx;
  };
  SoundKit.prototype.setEnabled = function (on) {
    this.on = !!on;
    if (!this.on) this.stopMusic();
    else if (this.musicMode) { var m = this.musicMode; this.musicMode = ''; this.startMusic(m); }
  };
  SoundKit.prototype.tone = function (freq, dur, opt) {
    if (!this.on) return;
    var c = this.ctx; if (!c) return;
    opt = opt || {};
    var now = c.currentTime + (opt.delay || 0);
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = opt.type || 'sine';
    osc.frequency.setValueAtTime(Math.max(30, freq), now);
    if (opt.to) osc.frequency.exponentialRampToValueAtTime(Math.max(30, opt.to), now + dur * (opt.slideTime || 1));
    var vol = opt.vol == null ? 0.12 : opt.vol;
    var atk = opt.attack == null ? 0.008 : opt.attack;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), now + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(now); osc.stop(now + dur + 0.03);
  };
  SoundKit.prototype.noise = function (dur, vol, delay, freq, q) {
    if (!this.on) return;
    var c = this.ctx; if (!c) return;
    var now = c.currentTime + (delay || 0);
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource(); src.buffer = buf;
    var flt = c.createBiquadFilter(); flt.type = 'bandpass'; flt.frequency.value = freq || 900; flt.Q.value = q || 0.9;
    var g = c.createGain(); g.gain.setValueAtTime(vol || 0.12, now); g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(flt); flt.connect(g); g.connect(this.master);
    src.start(now); src.stop(now + dur + 0.02);
  };
  SoundKit.prototype.startMusic = function (mode) {
    this.stopMusic();
    this.musicMode = mode;
    if (!this.on) return;
    var self = this;
    this.musicStep = 0;
    this.musicTimer = setInterval(function () { self.musicTick(); }, mode === 'panda' ? 132 : 175);
  };
  SoundKit.prototype.stopMusic = function () {
    if (this.musicTimer) { clearInterval(this.musicTimer); this.musicTimer = null; }
  };
  SoundKit.prototype.haltMusic = function () {
    this.stopMusic(); this.musicMode = '';
  };
  SoundKit.prototype.musicTick = function () {
    if (!this.on || !this.ctx || this.ctx.state !== 'running') return;
    var pat, vol, type;
    if (this.musicMode === 'panda') {
      // 复古 8-bit 循环：方波主旋律 + 三角波贝斯 + 噪声鼓点
      var st = this.musicStep % 32;
      this.musicStep++;
      var lead = [523, 0, 659, 784, 0, 659, 523, 0, 587, 0, 698, 880, 0, 784, 698, 0,
                  523, 0, 659, 784, 0, 880, 1046, 0, 988, 880, 784, 659, 587, 0, 523, 0];
      var bass = [131, 0, 0, 0, 196, 0, 0, 0, 220, 0, 0, 0, 196, 0, 0, 0,
                  131, 0, 0, 0, 220, 0, 0, 0, 247, 0, 0, 0, 196, 0, 0, 0];
      if (lead[st]) this.tone(lead[st], 0.13, { type: 'square', vol: 0.022, attack: 0.005 });
      if (bass[st]) this.tone(bass[st], 0.24, { type: 'triangle', vol: 0.05, attack: 0.01 });
      if (st % 2 === 0) this.noise(0.03, st % 4 === 0 ? 0.028 : 0.015, 0, 5400, 1.2);
      return;
    } else if (this.musicMode === 'pop') {
      pat = [523, 0, 659, 784, 0, 659, 587, 0, 523, 0, 659, 784, 0, 880, 784, 0, 440, 0, 523, 659, 0, 587, 523, 0, 494, 0, 587, 740, 0, 659, 587, 0];
      vol = 0.034; type = 'triangle';
    } else return;
    var f = pat[this.musicStep % pat.length];
    this.musicStep++;
    if (!f) return;
    this.tone(f, 0.34, { type: type, vol: vol, attack: 0.03 });
    if (this.musicStep % 8 === 1) this.tone(f / 2, 0.6, { type: 'sine', vol: vol * 0.7, attack: 0.04 });
  };

  /* 常用音色 */
  SoundKit.prototype.click = function () { this.tone(720, 0.06, { type: 'triangle', vol: 0.06 }); };
  SoundKit.prototype.jump = function () { this.tone(330, 0.16, { type: 'sine', vol: 0.11, to: 720 }); };
  SoundKit.prototype.land = function () { this.tone(170, 0.09, { type: 'sine', vol: 0.13, to: 95 }); this.noise(0.06, 0.05, 0, 500, 0.8); };
  SoundKit.prototype.bump = function () { this.tone(140, 0.07, { type: 'square', vol: 0.045 }); };
  SoundKit.prototype.pick = function (pitch) {
    var p = pitch || 1;
    this.tone(880 * p, 0.08, { type: 'sine', vol: 0.1 });
    this.tone(1320 * p, 0.11, { type: 'sine', vol: 0.09, delay: 0.055 });
  };
  SoundKit.prototype.hit = function () {
    this.noise(0.2, 0.16, 0, 420, 0.6);
    this.tone(190, 0.26, { type: 'sawtooth', vol: 0.11, to: 55 });
  };
  SoundKit.prototype.shield = function () {
    this.tone(520, 0.12, { type: 'sine', vol: 0.1, to: 1040 });
    this.tone(780, 0.2, { type: 'triangle', vol: 0.09, delay: 0.07 });
    this.tone(1240, 0.25, { type: 'sine', vol: 0.06, delay: 0.14 });
  };
  SoundKit.prototype.milestone = function () {
    this.tone(660, 0.1, { type: 'triangle', vol: 0.08 });
    this.tone(880, 0.12, { type: 'triangle', vol: 0.08, delay: 0.08 });
    this.tone(1100, 0.18, { type: 'triangle', vol: 0.07, delay: 0.16 });
  };
  SoundKit.prototype.miss = function () { this.tone(240, 0.16, { type: 'triangle', vol: 0.07, to: 170 }); };
  SoundKit.prototype.fail = function () {
    this.tone(392, 0.18, { type: 'triangle', vol: 0.1 });
    this.tone(330, 0.2, { type: 'triangle', vol: 0.1, delay: 0.16 });
    this.tone(262, 0.34, { type: 'triangle', vol: 0.1, delay: 0.32 });
    this.tone(196, 0.5, { type: 'sine', vol: 0.09, delay: 0.5 });
  };
  SoundKit.prototype.fanfare = function () {
    var notes = [523, 659, 784, 1046, 1318];
    var self = this;
    notes.forEach(function (n, i) { self.tone(n, i === notes.length - 1 ? 0.5 : 0.16, { type: 'triangle', vol: 0.1, delay: i * 0.1 }); });
    this.tone(392, 0.5, { type: 'sine', vol: 0.06, delay: 0.1 });
  };
  SoundKit.prototype.select = function (n) {
    this.tone(440 + Math.min(8, n) * 55, 0.07, { type: 'triangle', vol: 0.075 });
  };
  SoundKit.prototype.pop = function (n) {
    var count = Math.min(6, Math.max(1, Math.round(n / 4)));
    for (var i = 0; i < count; i++) {
      this.tone(430 + i * 95 + Math.min(5, n) * 35, 0.12, { type: 'triangle', vol: 0.1, delay: i * 0.045 });
    }
    this.noise(0.12, 0.06, 0, 1600 + Math.min(1200, n * 70), 0.7);
  };
  SoundKit.prototype.boom = function () {
    this.noise(0.3, 0.18, 0, 620, 0.45);
    this.tone(150, 0.3, { type: 'sawtooth', vol: 0.12, to: 45 });
  };
  SoundKit.prototype.shuffle = function () { this.noise(0.22, 0.09, 0, 1800, 0.5); this.tone(500, 0.18, { type: 'sine', vol: 0.06, to: 1000 }); };
  SoundKit.prototype.bonus = function () {
    var notes = [784, 988, 1175, 1568];
    var self = this;
    notes.forEach(function (n, i) { self.tone(n, 0.16, { type: 'sine', vol: 0.08, delay: i * 0.07 }); });
  };
  /* 熊猫爬竹子 v6 专用音效 */
  SoundKit.prototype.squash = function (n) {
    var p = 1 + Math.min(5, n || 0) * 0.1;
    this.tone(310 * p, 0.11, { type: 'square', vol: 0.085, to: 96 * p });
    this.noise(0.08, 0.085, 0, 520, 0.8);
    this.tone(780 * p, 0.07, { type: 'square', vol: 0.05, delay: 0.02, to: 1240 * p });
  };
  SoundKit.prototype.sunTime = function () {
    var notes = [523, 659, 784, 1046, 1318];
    var self = this;
    notes.forEach(function (n, i) { self.tone(n, 0.15, { type: 'square', vol: 0.055, delay: i * 0.055 }); });
    this.tone(1046, 0.3, { type: 'triangle', vol: 0.055, delay: 0.28 });
  };
  SoundKit.prototype.poleJump = function () {
    this.tone(460, 0.09, { type: 'square', vol: 0.048, to: 860 });
    this.noise(0.07, 0.03, 0, 2400, 1);
  };
  SoundKit.prototype.bonk = function () {
    this.tone(185, 0.15, { type: 'sawtooth', vol: 0.1, to: 72 });
    this.noise(0.12, 0.1, 0, 320, 0.7);
    this.tone(92, 0.2, { type: 'square', vol: 0.06, delay: 0.05 });
  };
  SoundKit.prototype.tock = function () {
    this.tone(1180, 0.055, { type: 'square', vol: 0.05 });
    this.tone(590, 0.05, { type: 'square', vol: 0.03, delay: 0.05 });
  };
  SoundKit.prototype.timeUp = function () {
    var notes = [784, 659, 523, 392, 523, 659, 784];
    var self = this;
    notes.forEach(function (n, i) { self.tone(n, i === notes.length - 1 ? 0.5 : 0.16, { type: 'square', vol: 0.07, delay: i * 0.13 }); });
    this.tone(523, 0.55, { type: 'triangle', vol: 0.07, delay: 0.78 });
    this.tone(659, 0.55, { type: 'triangle', vol: 0.05, delay: 0.78 });
  };

  LCK.SoundKit = SoundKit;

  /* 加载 canvas 纹理为 Cocos SpriteFrame（缓存） */
  var urlCache = {}, texCache = {};
  LCK.getURL = function (key, make) {
    if (!urlCache[key]) {
      try { urlCache[key] = make(); } catch (e) { urlCache[key] = null; }
    }
    return urlCache[key];
  };
  LCK.loadTex = function (key, url) {
    var ck = key + '#' + (url && url.__lcid ? url.__lcid : '');
    if (texCache[ck]) return Promise.resolve(texCache[ck]);
    return new Promise(function (res, rej) {
      try {
        if (!url) { rej(new Error('empty canvas: ' + key)); return; }
        var sf: SpriteFrame = SpriteFrame.createWithImage(url as any);
        texCache[ck] = sf; res(sf);
      } catch (e) { rej(e); }
    });
  };
  LCK.loadMany = function (items) {
    // items: [{key,url}] -> { key: SpriteFrame }
    var ps = items.map(function (it) { return LCK.loadTex(it.key, it.url).then(function (t) { return { key: it.key, tex: t }; }); });
    return Promise.all(ps).then(function (arr) {
      var map = {}; arr.forEach(function (o) { map[o.key] = o.tex; }); return map;
    });
  };

  LCK.toast = function (msg) {
    try { if (typeof (window as any).__lcToast === 'function') { (window as any).__lcToast(msg); return; } } catch (e) {}
  };
