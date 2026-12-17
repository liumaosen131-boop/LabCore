/**
 * PandaGame.ts — 熊猫爬竹子（Cocos Creator 3.8.6 迁移版）
 * 逻辑/数值/文案与 laya-games.js 中的 PandaGame 保持一致。
 */
import { LCK as K } from './ArtKit';
import { LNode, mkSprite, mkCentered, mkText, onPointer } from './Lite';
import { bridge, api } from './GameBridge';
import { detach, addAnim, updateAnims, addParticle, updateParticles, addFloater, updateFloaters, updateTimers, after } from './GameCore';

export class PandaGame {
  root: LNode;
  api: any = api;
  W: number;
  H: number;
  sat = 0;
  sab = 0;
  state = 'loading';
  paused = false;
  destroyed = false;
  t = 0;
  anims: any[] = [];
  particles: any[] = [];
  floaters: any[] = [];
  timers: any[] = [];
  sound: any;
  bugs: any[] = [];
  pickups: any[] = [];
  ambient: any[] = [];
  scrollDist = 0;
  bonusScore = 0;
  lives = 3;
  maxLives = 3;
  prevBest = 0;
  nextMile = 100;
  shieldOn = false;
  shieldT = 0;
  invincibleT = 0;
  stalk = 1;
  jump: any = null;
  jumpDur = 0.32;
  jumpH = 74;
  queuedDir = 0;
  lastDir = 1;
  stomp: any = null;
  stompCd = 0;
  landT = 0;
  combo = 0;
  comboT = 0;
  shakeT = 0;
  shakeDur = 0;
  flashT = 0;
  squashT = 0;
  hudAcc = 0;
  walkT = 0;
  walkFlip = false;
  deadT = 0;
  baseSpeed = 165;
  maxSpeed = 290;
  // 关卡运行期字段（原 JS 动态挂载）
  nextRowDist = 560;
  nextPickDist = 280;
  waspTimer = 0;
  noWasp = true;
  graceT = 0;
  stalkCountN = 3;
  areaTop = 0;
  stalkW = 0;
  tileH = 0;
  stalkX: number[] = [];
  pandaY = 0;
  pandaSize = 0;
  // 场景节点
  tex: any;
  bg: any; world: any; farLayer: any; stalkLayer: any; ambientLayer: any; pickupLayer: any;
  bugLayer: any; pandaLayer: any; fxLayer: any; hudLayer: any; hintLayer: any; flash: any;
  panda: any; shieldSprite: any; shieldIcon: any; shieldText: any; speedText: any; comboText: any; graceText: any;
  heartSprites: any[] = [];
  farH = 0; farCount = 0; farSpan = 0; farSprites: any[] = [];
  stalkGlow: any; stalkCount = 0; stalkSpan = 0; stalkSprites: any[] = [];
  px = 0; py = 0;
  private _pd: any = null;
  private _offDown: (() => void) | null = null;
  private _offUp: (() => void) | null = null;
  private _offCancel: (() => void) | null = null;

  constructor(root: LNode) {
    this.root = root;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    const si = bridge.insets || {};
    this.sat = si.sat || 0;
    this.sab = si.sab || 0;
    this.sound = new K.SoundKit(() => { try { return api.state().sound !== false; } catch (e) { return true; } });
    this._computeLayout();
    this._load();
  }

  _computeLayout(): void {
    const W = this.W, H = this.H, sat = this.sat || 0, sab = this.sab || 0;
    this.stalkCountN = 3;
    this.areaTop = 56 + sat + 48;
    const stalkW = Math.max(66, Math.min(88, W * 0.205));
    this.stalkW = stalkW;
    this.tileH = Math.round(stalkW * 340 / 96);
    this.stalkX = [W * 0.18, W * 0.5, W * 0.82];
    this.pandaY = H - sab - 178;
    this.pandaSize = Math.max(94, Math.min(108, Math.round(W * 0.25)));
  }

  _load(): void {
    const self = this, W = this.W, H = this.H;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const items: any[] = [];
    function add(key: string, url: any) { items.push({ key: key, url: url }); }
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

    K.loadMany(items).then(function (tex: any) {
      if (self.destroyed) return;
      self.tex = tex;
      self._setupScene();
      bridge.post({ t: 'ready' });
    }).catch(function (err: any) {
      bridge.post({ t: 'fail', msg: '游戏加载失败：' + (err && err.message || err) });
      K.toast('游戏加载失败：' + (err && err.message || err));
    });
  }

  _setupScene(): void {
    const W = this.W, H = this.H, T = this.tex;
    this.bg = mkSprite(T.bg, W, H); this.bg.pos(0, 0); this.root.addChild(this.bg);
    this.world = new LNode(); this.root.addChild(this.world);
    this.farLayer = new LNode(); this.world.addChild(this.farLayer);
    this.stalkLayer = new LNode(); this.world.addChild(this.stalkLayer);
    this.ambientLayer = new LNode(); this.world.addChild(this.ambientLayer);
    this.pickupLayer = new LNode(); this.world.addChild(this.pickupLayer);
    this.bugLayer = new LNode(); this.world.addChild(this.bugLayer);
    this.pandaLayer = new LNode(); this.world.addChild(this.pandaLayer);
    this.fxLayer = new LNode(); this.world.addChild(this.fxLayer);
    this.hudLayer = new LNode(); this.root.addChild(this.hudLayer);
    this.hintLayer = new LNode(); this.root.addChild(this.hintLayer);
    this.flash = new LNode(); this.flash.size(W, H); this.flash.alpha = 0;
    this.flash.graphics.drawRect(0, 0, W, H, '#ff4050'); this.root.addChild(this.flash);

    const farH = Math.round(W * 0.5);
    const farCount = Math.ceil(H / farH) + 2;
    this.farH = farH; this.farCount = farCount; this.farSpan = farCount * farH;
    this.farSprites = [];
    for (let f = 0; f < farCount; f++) {
      const fs = mkSprite(T.far, W, farH);
      fs.alpha = 0.42;
      this.farLayer.addChild(fs); this.farSprites.push(fs);
    }
    this.stalkGlow = mkSprite(T.glow, this.stalkW + 34, H);
    this.stalkGlow.x = this.stalkX[1] - (this.stalkW + 34) / 2; this.stalkGlow.y = 0;
    this.stalkGlow.alpha = 0.9;
    this.stalkLayer.addChild(this.stalkGlow);
    const tileH = this.tileH;
    this.stalkCount = Math.ceil(H / tileH) + 2;
    this.stalkSpan = this.stalkCount * tileH;
    this.stalkSprites = [];
    for (let i = 0; i < 3; i++) {
      const col: any[] = [];
      for (let j = 0; j < this.stalkCount; j++) {
        const ss = mkSprite(T.stalk, this.stalkW, tileH);
        ss.pos(this.stalkX[i] - this.stalkW / 2, j * tileH - tileH);
        this.stalkLayer.addChild(ss); col.push(ss);
      }
      this.stalkSprites.push(col);
    }

    for (let a = 0; a < 12; a++) {
      const lf = mkCentered(T.leafP, K.rand(10, 20), K.rand(10, 20));
      lf.alpha = K.rand(0.35, 0.7);
      this.ambientLayer.addChild(lf);
      this.ambient.push({ s: lf, x: K.rand(0, W), y: K.rand(0, H), vy: K.rand(26, 58), amp: K.rand(10, 26), sp: K.rand(0.8, 1.8), ph: K.rand(0, 6.28), vr: K.rand(-1.6, 1.6) });
    }

    this.shieldSprite = mkCentered(T.bubble, 112, 112);
    this.shieldSprite.pos(this.stalkX[1], this.pandaY); this.shieldSprite.visible = false;
    this.pandaLayer.addChild(this.shieldSprite);
    this.panda = mkCentered(T.pandaA, this.pandaSize, this.pandaSize);
    this.panda.pos(this.stalkX[1], this.pandaY);
    this.pandaLayer.addChild(this.panda);
    this.px = this.stalkX[1]; this.py = this.pandaY;

    const sat = this.sat || 0;
    const strip = mkSprite(T.hudStrip, W - 20, 34); strip.pos(10, 56 + sat); this.hudLayer.addChild(strip);
    this.heartSprites = [];
    for (let h = 0; h < 3; h++) {
      const hs = mkCentered(T.heart, 24, 24);
      hs.pos(24 + h * 28, 73 + sat);
      this.hudLayer.addChild(hs); this.heartSprites.push(hs);
    }
    this.shieldIcon = mkCentered(T.bubble, 24, 24); this.shieldIcon.pos(122, 73 + sat); this.shieldIcon.visible = false; this.hudLayer.addChild(this.shieldIcon);
    this.shieldText = mkText('', 11, '#b6f8ff', true); this.shieldText.pos(137, 66 + sat); this.shieldText.width = 72; this.shieldText.visible = false; this.hudLayer.addChild(this.shieldText);
    this.speedText = mkText('速度 ×1.0', 11, '#d9ffe8', true); this.speedText.align = 'right'; this.speedText.width = 88; this.speedText.pos(W - 22 - 88, 66 + sat); this.hudLayer.addChild(this.speedText);
    this.comboText = mkText('', 13, '#ffe36e', true); this.comboText.align = 'center'; this.comboText.width = W - 40; this.comboText.pos(20, 94 + sat); this.comboText.alpha = 0; this.hintLayer.addChild(this.comboText);

    this.graceText = mkText('左右跳竹竿躲虫，向下踩虫得分', 13, '#f2fff7', true);
    this.graceText.align = 'center'; this.graceText.width = W - 40;
    this.graceText.stroke = 3; this.graceText.strokeColor = 'rgba(6,34,26,.85)';
    this.graceText.pos(20, 116 + sat); this.graceText.alpha = 0; this.hintLayer.addChild(this.graceText);

    this._bindInput();
    this._refreshHud();
    this._showIntro();
  }

  _bindInput(): void {
    const self = this;
    this._pd = null;
    this._offDown = onPointer('down', function (x: number, y: number) {
      if (self.destroyed || self.state !== 'playing' || self.paused) return;
      self.sound.unlock();
      self._pd = { x: x, y: y, t: performance.now() };
    });
    this._offUp = onPointer('up', function (x: number, y: number) {
      if (self.destroyed || self.state !== 'playing' || self.paused || !self._pd) return;
      const dx = x - self._pd.x, dy = y - self._pd.y, dt = performance.now() - self._pd.t;
      self._pd = null;
      if (Math.abs(dx) >= 22 && Math.abs(dx) > Math.abs(dy) * 0.65) {
        self._inputDir(dx > 0 ? 1 : -1);
      } else if (dy >= 24 && Math.abs(dy) > Math.abs(dx) * 0.7) {
        self._stomp();
      } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 420) {
        self._inputDir(x < self.W / 2 ? -1 : 1);
      }
    });
    this._offCancel = onPointer('cancel', function () { self._pd = null; });
  }

  _overlay(html: string): void {
    bridge.post({ t: 'overlay', html: html });
  }
  _hideOverlay(): void {
    bridge.post({ t: 'hideOverlay' });
  }

  _showIntro(): void {
    this.state = 'intro';
    bridge.post({ t: 'meta', canPause: false });
    bridge.post({ t: 'hud', score: 0, sub: '3 根大竹竿 · 左右跳 + 下压踩虫 · 3 条命' });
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
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPandaStart" onclick="LCGame.engineCmd(\'pandaStart\')">开始爬竹子 ›</button></div>' +
      '</div>'
    );
  }

  _clearEntity(arr: any[], idx: number): void {
    const e = arr[idx];
    if (e && e.sprite) detach(e.sprite);
    arr.splice(idx, 1);
  }

  _clearAllEntities(): void {
    for (let i = 0; i < this.bugs.length; i++) detach(this.bugs[i].sprite);
    this.bugs = [];
    for (let j = 0; j < this.pickups.length; j++) detach(this.pickups[j].sprite);
    this.pickups = [];
    for (let k = 0; k < this.particles.length; k++) detach(this.particles[k].s);
    this.particles = [];
    for (let m = 0; m < this.floaters.length; m++) detach(this.floaters[m].t);
    this.floaters = [];
    this.anims = [];
  }

  _startRun(): void {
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
    bridge.post({ t: 'meta', canPause: true });
    this._refreshHud();
    this.sound.startMusic('panda');
  }

  _speed(): number {
    const climb = this.scrollDist / 50;
    return Math.min(this.maxSpeed, this.baseSpeed + climb * 0.55);
  }
  _climbM(): number { return this.scrollDist / 50; }
  _score(): number { return Math.floor(this.scrollDist / 25) + this.bonusScore; }

  _refreshHud(): void {
    if (!this.panda) return;
    const score = this._score(), climb = Math.floor(this._climbM()), v = this._speed();
    bridge.post({ t: 'hud', score: score, sub: '已爬升 ' + climb + ' 米 · 最高 ' + Math.max(this.prevBest, score) + ' 分' });
    this.speedText.text = '速度 ×' + (v / this.baseSpeed).toFixed(1);
    if (this.comboText) {
      if (this.combo >= 2 && this.comboT > 0) {
        this.comboText.text = '踩虫连击 ×' + this.combo + '！';
        this.comboText.alpha = Math.min(1, 0.55 + 0.45 * Math.abs(Math.sin(this.t * 7)));
      } else this.comboText.alpha = 0;
    }
    for (let i = 0; i < this.heartSprites.length; i++) {
      const hs = this.heartSprites[i];
      hs.alpha = i < this.lives ? 1 : 0.2;
      hs.scaleX = hs.scaleY = (i === this.lives - 1 && this.lives === 1) ? 1 + 0.08 * Math.sin(this.t * 8) : 1;
    }
    this.shieldIcon.visible = this.shieldOn; this.shieldText.visible = this.shieldOn;
    if (this.shieldOn) this.shieldText.text = '护盾 ' + Math.ceil(this.shieldT) + 's';
    this.shieldSprite.visible = this.shieldOn;
  }

  _inputDir(dir: number): void {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    const target = this.stalk + dir;
    if (this.jump) {
      this.queuedDir = dir;
      return;
    }
    if (target < 0 || target > 2) {
      this.sound.bump();
      this.shakeT = Math.max(this.shakeT, 0.08); this.shakeDur = 0.08;
      addFloater(this, dir < 0 ? '已到最左竹竿' : '已到最右竹竿', this.px, this.py - 56, { size: 13, color: '#ffe6b0', width: 180, life: 0.55, vy: -34 });
      const self = this;
      addAnim(this, this.panda, { rotation: dir * 0.14 }, 0.06, 'outQuad', 0, function () { addAnim(self, self.panda, { rotation: 0 }, 0.1, 'outBack'); });
      return;
    }
    this._startJump(dir);
  }

  _startJump(dir: number): void {
    const target = this.stalk + dir;
    if (target < 0 || target > 2) return;
    this.lastDir = dir;
    this.jump = { dir: dir, fromX: this.px, toX: this.stalkX[target], t: 0 };
    this.stalk = target;
    this.queuedDir = 0;
    this.stomp = null;
    this.landT = 0;
    this.squashT = 0;
    this.sound.jump();
    for (let i = 0; i < 4; i++) {
      addParticle(this, this.tex.dust, this.px + K.rand(-12, 12), this.pandaY + 34 + K.rand(-4, 4), { size: K.rand(10, 20), vx: -dir * K.rand(20, 70) + K.rand(-25, 25), vy: K.rand(-40, 10), ay: -20, life: K.rand(0.25, 0.45), vr: 0, shrink: false });
    }
  }

  _stomp(): void {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    if (this.jump || this.stomp || this.stompCd > 0) return;
    this.stomp = { t: 0, dur: 0.34 };
    this.stompCd = 0.56;
    this.lastDir = this.lastDir || 1;
    this.sound.jump();
    for (let i = 0; i < 3; i++) {
      addParticle(this, this.tex.dust, this.px + K.rand(-14, 14), this.pandaY - 20, { size: K.rand(9, 16), vx: K.rand(-45, 45), vy: K.rand(-60, -10), ay: 40, life: K.rand(0.2, 0.36), vr: 0, shrink: false });
    }
    let bestIdx = -1, bestDy = 1e9;
    for (let k = 0; k < this.bugs.length; k++) {
      const b = this.bugs[k];
      if (b.type === 'c' || b.stalk !== this.stalk) continue;
      const dy = b.y - this.pandaY;
      if (dy >= -125 && dy <= 170) {
        const ad = Math.abs(dy);
        if (ad < bestDy) { bestDy = ad; bestIdx = k; }
      }
    }
    if (bestIdx >= 0) {
      this._stompBug(this.bugs[bestIdx], bestIdx);
    } else {
      addFloater(this, '下压闪避', this.px, this.pandaY + 60, { size: 12, color: '#ffe6b0', width: 120, life: 0.4, vy: -20 });
    }
  }

  _stompBug(bug: any, idx: number): void {
    const bx = bug.x, by = bug.y;
    const pts = 20 + Math.min(30, this.combo * 5);
    this.combo++; this.comboT = 2.6;
    this.bonusScore += pts;
    for (let i = 0; i < 12; i++) {
      addParticle(this, i % 3 === 0 ? this.tex.leafP : this.tex.dust, bx, by, { size: K.rand(10, 22), vx: K.rand(-210, 210), vy: K.rand(-240, -10), ay: 150, life: K.rand(0.35, 0.68), vr: K.rand(-6, 6) });
    }
    this._clearEntity(this.bugs, idx);
    this.squashT = 0.85; this.shakeT = 0.14; this.shakeDur = 0.14;
    this.sound.boom(); this.sound.pick(1.35);
    addFloater(this, '踩虫 +' + pts + (this.combo >= 2 ? '  连击×' + this.combo : ''), bx, by - 12, { size: this.combo >= 2 ? 21 : 19, color: '#ffe36e', width: 260 });
    this._refreshHud();
  }

  _spawnBug(type: string, stalk: number): any {
    const T = this.tex;
    const b: any = { type: type, stalk: stalk, x: this.stalkX[stalk], y: -74 + K.rand(-14, 14), phase: K.rand(0, 6.28) };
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
  }

  _spawnRow(diff: number): void {
    let n = 1;
    if (diff > 0.08 && Math.random() < 0.32 + 0.26 * diff) n = 2;
    const order = [0, 1, 2];
    for (let i = 2; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
    for (let k = 0; k < n; k++) {
      const type = Math.random() < 0.22 + 0.38 * diff ? 'b' : 'a';
      this._spawnBug(type, order[k]);
    }
  }

  _spawnPickup(): any {
    let stalk = K.rnd(0, 2), tries = 0;
    while (tries < 4) {
      let blocked = false;
      for (let i = 0; i < this.bugs.length; i++) {
        const b = this.bugs[i];
        if (b.type !== 'c' && b.stalk === stalk && b.y > -130 && b.y < 60) { blocked = true; break; }
      }
      if (!blocked) break;
      stalk = (stalk + 1) % 3; tries++;
    }
    const r = Math.random();
    let type: string;
    if (r < 0.56) type = 'shoot';
    else if (r < 0.76) type = 'leaf';
    else if (r < 0.86) type = this._climbM() > 25 ? 'gold' : 'shoot';
    else type = this.lives < 3 ? 'heart' : 'leaf';
    const T = this.tex;
    const size = type === 'shoot' ? [36, 42] : (type === 'gold' ? [42, 48] : (type === 'leaf' ? [42, 42] : [36, 36]));
    const tex = type === 'shoot' ? T.shoot : (type === 'gold' ? T.gold : (type === 'leaf' ? T.leaf : T.heart));
    const p: any = { type: type, stalk: stalk, baseX: this.stalkX[stalk] + K.rand(-7, 7), x: 0, y: -56 + K.rand(-10, 10), phase: K.rand(0, 6.28), size: size };
    p.x = p.baseX;
    p.sprite = mkCentered(tex, size[0], size[1]);
    p.sprite.pos(p.x, p.y);
    this.pickupLayer.addChild(p.sprite);
    this.pickups.push(p);
    return p;
  }

  _hitBug(bug: any, idx: number): void {
    const bx = bug.x, by = bug.y;
    for (let i = 0; i < 9; i++) {
      addParticle(this, i % 2 ? this.tex.leafP : this.tex.dust, bx, by, { size: K.rand(10, 20), vx: K.rand(-190, 190), vy: K.rand(-230, -20), life: K.rand(0.35, 0.7) });
    }
    this._clearEntity(this.bugs, idx);
    this.squashT = 0; this.shakeT = 0.26; this.shakeDur = 0.26;
    if (this.shieldOn) {
      this.shieldOn = false; this.shieldT = 0;
      this.invincibleT = Math.max(this.invincibleT, 1.1);
      this.sound.shield();
      addFloater(this, '护盾挡下！', this.px, this.py - 106, { size: 20, color: '#aef7ff', width: 200 });
      for (let k = 0; k < 10; k++) addParticle(this, this.tex.dust, this.px + K.rand(-24, 24), this.py + K.rand(-30, 24), { size: K.rand(10, 20), vx: K.rand(-130, 130), vy: K.rand(-150, 30), ay: 180, life: K.rand(0.3, 0.55) });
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
  }

  _collectPickup(p: any, idx: number): void {
    const pts = p.type === 'shoot' ? 15 : (p.type === 'gold' ? 60 : (p.type === 'leaf' ? 25 : 0));
    let txt = '', col = '#ffe36e';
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
    const pn = p.type === 'gold' ? 12 : 6;
    for (let i = 0; i < pn; i++) {
      const texP = p.type === 'leaf' ? this.tex.leafP : (p.type === 'gold' ? this.tex.dust : i % 2 ? this.tex.leafP : this.tex.dust);
      addParticle(this, texP, p.x, p.y, { size: K.rand(10, 20), vx: K.rand(-150, 150), vy: K.rand(-220, -30), life: K.rand(0.35, 0.7), vr: K.rand(-6, 6) });
    }
    addFloater(this, txt, p.x, p.y - 8, { size: p.type === 'gold' ? 21 : 18, color: col, width: 200 });
    this._clearEntity(this.pickups, idx);
    this.squashT = 0.5;
    this._refreshHud();
  }

  _die(): void {
    if (this.state === 'over') return;
    this.state = 'over';
    bridge.post({ t: 'meta', canPause: false });
    this.deadT = 0;
    this.queuedDir = 0; this.jump = null; this.stomp = null; this.stompCd = 0; this.landT = 0;
    this.px = this.stalkX[this.stalk]; this.py = this.pandaY;
    this.panda.x = this.px; this.panda.y = this.py;
    this.sound.hit(); this.sound.stopMusic();
    const self = this;
    const finalScore = this._score();
    try { this.api.addScore('panda', finalScore); } catch (e) {}
    this.invincibleT = 0;
    this.shieldOn = false; this.shieldSprite.visible = false;
    after(this, 0.25, function () { self.sound.fail(); });
    after(this, 0.9, function () { if (!self.destroyed && self.state === 'over') self._showOver(); });
  }

  _showOver(): void {
    const score = this._score(), climb = Math.floor(this._climbM());
    const best = Math.max(this.prevBest, score), isNew = score > this.prevBest && score > 0;
    const tip = climb < 80 ? '虫子滑到面前时，点「踩虫」或向下滑把它压掉；也可以跳到空竹竿。' : (climb < 200 ? '连续踩虫会累积连击加分，下落时踩到虫子也能压掉。' : '速度很快了，提前观察上方哪根竹竿是空的。');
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
      '<button class="btn primary g-bigbtn" id="gPandaRetry" onclick="LCGame.engineCmd(\'pandaRetry\')">再爬一次</button>' +
      '<button class="btn g-bigbtn" id="gPandaHub" onclick="LCGame.engineCmd(\'pandaHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  useProp(name: string): void {
    if (name !== 'shield') return;
    if (this.state !== 'playing' || this.paused) { K.toast('开始游戏后再使用护盾'); return; }
    if (this.shieldOn) { K.toast('护盾正在生效中'); return; }
    if (!this.api.consume('shield')) { K.toast('护盾不足，签到或竹币兑换'); return; }
    this.sound.unlock(); this.shieldOn = true; this.shieldT = 12;
    this.sound.shield();
    addFloater(this, '🛡️ 护盾开启 12 秒', this.px, this.py - 64, { size: 18, color: '#aef7ff', width: 240 });
    this._refreshHud();
  }

  canPause(): boolean { return this.state === 'playing'; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.paused) return;
    this.paused = true; this.sound.stopMusic();
  }
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.state === 'playing') { this.sound.unlock(); this.sound.startMusic('panda'); }
  }
  setSound(on: boolean): void {
    this.sound.setEnabled(on);
    if (on && this.state === 'playing' && !this.paused) { this.sound.unlock(); this.sound.startMusic('panda'); }
  }

  cmd(name: string): void {
    if (name === 'pandaLeft') { this._inputDir(-1); }
    else if (name === 'pandaRight') { this._inputDir(1); }
    else if (name === 'pandaStomp') { this._stomp(); }
    else if (name === 'pandaStart') { if (this.state === 'intro') this._startRun(); }
    else if (name === 'pandaRetry') { if (this.state === 'over') this._startRun(); }
    else if (name === 'pandaHub') { this.api.exit(); }
  }

  key(e: any): void {
    if (!e || e.type !== 'keydown') return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { if (!e.repeat) this._inputDir(-1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { if (!e.repeat) this._inputDir(1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { if (!e.repeat) this._stomp(); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.preventDefault) e.preventDefault();
      if (this.state === 'intro') this._startRun();
      else if (this.state === 'over') this._startRun();
    }
  }

  _update(dt: number): void {
    const W = this.W, H = this.H;
    this.t += dt;
    const playing = this.state === 'playing';
    const v = playing ? this._speed() : 0;

    if (this.state === 'over') {
      this.deadT += dt;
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
      const climb = this._climbM();
      while (climb >= this.nextMile) {
        this.bonusScore += 50;
        this.sound.milestone();
        addFloater(this, '爬升 ' + this.nextMile + ' 米！ +50', this.W / 2, this.pandaY - 130, { size: 22, color: '#fff3c4', width: 300, life: 1.25, vy: -42 });
        this.nextMile += 100;
      }
      const diff = K.clamp((v - this.baseSpeed) / (this.maxSpeed - this.baseSpeed), 0, 1);
      const rowGap = 330 - 55 * diff;
      while (this.scrollDist >= this.nextRowDist) {
        this._spawnRow(diff);
        this.nextRowDist += rowGap;
      }
      while (this.scrollDist >= this.nextPickDist) {
        this._spawnPickup();
        this.nextPickDist += K.rand(240, 370);
      }
      if (climb > 65) {
        if (this.noWasp) { this.waspTimer = 6.5; this.noWasp = false; }
        this.waspTimer -= dt;
        if (this.waspTimer <= 0) {
          this._spawnBug('c', 0);
          this.waspTimer = K.rand(9.0, 12.5);
          this.sound.bump();
          addFloater(this, '🐝 黄蜂来了！', W / 2, 112 + (this.sat || 0), { size: 17, color: '#ffe08a', width: 240, life: 1.1, vy: -20 });
        }
      }
      if (this.jump) {
        this.jump.t += dt / this.jumpDur;
        const p = Math.min(1, this.jump.t);
        const e = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p);
        this.px = this.jump.fromX + (this.jump.toX - this.jump.fromX) * e;
        this.py = this.pandaY - this.jumpH * 4 * p * (1 - p);
        this.panda.rotation = -this.jump.dir * 0.16 * Math.sin(Math.PI * p);
        if (p >= 1) {
          this.px = this.jump.toX; this.py = this.pandaY;
          this.jump = null; this.squashT = 1; this.landT = 0.18;
          this.sound.land();
          for (let d = 0; d < 4; d++) addParticle(this, this.tex.dust, this.px + K.rand(-14, 14), this.pandaY + 34, { size: K.rand(10, 18), vx: K.rand(-55, 55), vy: K.rand(-35, 5), ay: -10, life: K.rand(0.22, 0.4), vr: 0, shrink: false });
          if (this.queuedDir) {
            const qd = this.queuedDir; this.queuedDir = 0;
            const nt = this.stalk + qd;
            if (nt >= 0 && nt <= 2) this._startJump(qd);
          }
        }
      } else if (this.stomp) {
        this.stomp.t += dt / this.stomp.dur;
        const stp = Math.min(1, this.stomp.t);
        this.px = this.stalkX[this.stalk];
        this.py = this.pandaY + 66 * Math.sin(Math.PI * stp);
        this.panda.rotation = 0;
        if (stp >= 1) { this.stomp = null; this.py = this.pandaY; this.squashT = 1; }
      } else {
        this.px = this.stalkX[this.stalk];
        this.py = this.pandaY;
        this.walkT += dt;
        if (this.walkT > 0.17) { this.walkT = 0; this.walkFlip = !this.walkFlip; }
        this.panda.texture = this.walkFlip ? this.tex.pandaB : this.tex.pandaA;
      }
    }

    if (this.state !== 'over') {
      const s = this.pandaSize;
      let sx = s, sy = s;
      if (this.jump) {
        this.panda.texture = this.tex.pandaJump;
        sx = s * 0.93; sy = s * 1.07;
      } else if (this.stomp) {
        this.panda.texture = this.tex.pandaJump;
        sx = s * 0.96; sy = s * 1.08;
      } else if (playing) {
        const bob = Math.sin(this.t * 11) * 0.012;
        sy = s * (1 + bob); sx = s * (1 - bob);
      }
      if (this.squashT > 0) {
        const sq = this.squashT;
        sx *= 1 + 0.15 * sq; sy *= 1 - 0.17 * sq;
      }
      const face = this.jump ? this.jump.dir : this.lastDir;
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
    if (this.shieldOn) {
      this.shieldSprite.x = this.px; this.shieldSprite.y = this.py;
      const bs = 1 + 0.035 * Math.sin(this.t * 5);
      this.shieldSprite.scaleX = this.shieldSprite.scaleY = bs;
      this.shieldSprite.rotation = this.t * 0.6;
      this.shieldSprite.alpha = 0.9;
    }

    const scroll = this.scrollDist;
    const span = this.stalkSpan, tileH = this.tileH;
    for (let c = 0; c < 3; c++) {
      for (let j = 0; j < this.stalkSprites[c].length; j++) {
        const ssy = ((j * tileH + scroll) % span) - tileH;
        this.stalkSprites[c][j].y = ssy;
      }
    }
    if (this.stalkGlow) {
      const gcx = this.stalkX[this.stalk];
      this.stalkGlow.x = gcx - (this.stalkW + 34) / 2;
      this.stalkGlow.alpha = 0.72 + 0.22 * Math.sin(this.t * 3.2);
    }
    const farScroll = scroll * 0.35;
    for (let f = 0; f < this.farSprites.length; f++) {
      this.farSprites[f].y = ((f * this.farH + farScroll) % this.farSpan) - this.farH;
    }
    for (let a = 0; a < this.ambient.length; a++) {
      const L = this.ambient[a];
      L.y += (L.vy + v * 0.16) * dt;
      const ax = L.x + Math.sin(this.t * L.sp + L.ph) * L.amp;
      L.s.x = ax;
      L.s.y = L.y;
      L.s.rotation += L.vr * dt;
      if (L.y > H + 24) { L.y = -24; L.x = K.rand(0, W); L.baseY = L.y; }
    }

    const pandaCy = this.py + 2;
    const stompWindow = !!this.stomp || this.landT > 0 || (this.jump && this.jump.t > 0.56);
    for (let bi = this.bugs.length - 1; bi >= 0; bi--) {
      const b = this.bugs[bi];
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
        if (b.type !== 'c' && this.jump && this.py < this.pandaY - 22) continue;
        const dx = this.px - b.x, dy = pandaCy - b.y;
        const rx = b.type === 'c' ? 34 : 33, ry = b.type === 'c' ? 33 : 41;
        if ((dx * dx) / ((rx + 17) * (rx + 17)) + (dy * dy) / ((ry + 18) * (ry + 18)) < 1) {
          if (b.type !== 'c' && stompWindow) {
            this._stompBug(b, bi);
            continue;
          }
          this._hitBug(b, bi);
          if (this.state !== 'playing') break;
        }
      }
    }

    for (let pi = this.pickups.length - 1; pi >= 0; pi--) {
      const pk = this.pickups[pi];
      if (playing) pk.y += v * dt;
      pk.x = pk.baseX + Math.sin(this.t * 2.4 + pk.phase) * 5;
      pk.sprite.x = pk.x; pk.sprite.y = pk.y;
      pk.sprite.rotation = Math.sin(this.t * 2.6 + pk.phase) * 0.1;
      pk.sprite.scaleX = pk.sprite.scaleY = 1 + 0.05 * Math.sin(this.t * 4 + pk.phase);
      if (pk.y > H + 70) { this._clearEntity(this.pickups, pi); continue; }
      if (playing) {
        const pdx = this.px - pk.x, pdy = pandaCy - pk.y;
        if (pdx * pdx + pdy * pdy < 46 * 46) {
          this._collectPickup(pk, pi);
        }
      }
    }

    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const k = Math.max(0, this.shakeT / Math.max(0.01, this.shakeDur));
      this.world.x = (Math.random() - 0.5) * 11 * k;
      this.world.y = (Math.random() - 0.5) * 11 * k;
      if (this.shakeT <= 0) { this.world.x = 0; this.world.y = 0; }
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.alpha = Math.max(0, this.flashT / 0.34) * 0.3;
    } else if (this.flash.alpha !== 0) this.flash.alpha = 0;

    this.hudAcc += dt;
    if (this.hudAcc >= 0.08) { this.hudAcc = 0; this._refreshHud(); }
  }

  update(dt: number): void {
    if (this.destroyed) return;
    dt = Math.min(0.05, Math.max(0, dt));
    if (!this.paused) {
      updateTimers(this, dt);
      updateAnims(this, dt);
      if (this.state !== 'loading') this._update(dt);
      updateParticles(this, dt);
      updateFloaters(this, dt);
    }
  }

  destroy(): void {
    this.destroyed = true;
    try {
      if (this.state === 'playing') { const sc = this._score(); if (sc > 0) this.api.addScore('panda', sc); }
    } catch (e) {}
    this.sound.haltMusic();
    if (this._offDown) { try { this._offDown(); } catch (e1) {} this._offDown = null; }
    if (this._offUp) { try { this._offUp(); } catch (e2) {} this._offUp = null; }
    if (this._offCancel) { try { this._offCancel(); } catch (e3) {} this._offCancel = null; }
    try { this._hideOverlay(); } catch (e4) {}
    try { this.root.removeSelf(); } catch (e6) {}
  }
}