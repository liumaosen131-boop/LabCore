/**
 * PandaGame.ts — 熊猫爬竹子（Cocos Creator 3.8.6 迁移版 · v6 经典像素风精修）
 * 按抖音原版（回忆时光）视频逐帧还原玩法：
 *  - 无限关卡制：每关 60 秒，撞飞目标数量的虫子即过关，一关比一关多、虫子一关比一关快，无关卡上限；
 *  - 熊猫默认沿竹竿自动向上爬，按住「下滑」快速滑下，只撞飞熊猫所在一侧的虫子（每只 +5 分）；
 *  - 没在下滑时撞到同侧虫子会被打落一段（短暂僵直，不扣分）；左右跳可换到旁边竹竿/换边；
 *  - 金太阳花 +25 秒；进度（当前关卡 / 最高关卡）存 localStorage，下次进来继续挑战；
 *  - 画内 HUD：左上「第 N 关 · 撞飞 x/need」，右上金太阳图标 + 倒计时。
 */
import { LCK as K } from './ArtKit';
import { LNode, mkSprite, mkCentered, mkText, onPointer } from './Lite';
import { bridge, api } from './GameBridge';
import { detach, addAnim, updateAnims, addParticle, updateParticles, addFloater, updateFloaters, updateTimers, after } from './GameCore';

const GAME_TIME = 60;
const START_TIME = 60;
const SUN_BONUS = 25;
const BUG_SCORE = 5;
const STORE_KEY = 'lc_panda_v7';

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
  // 无限关卡字段
  level = 1;              // 当前关卡（从 1 开始，无上限）
  bestLevel = 1;          // 历史最高到达关卡
  banked = 0;             // 已过关累计得分
  levelScore = 0;         // 本关得分
  levelKills = 0;         // 本关已撞飞虫子数
  totalKills = 0;         // 本次挑战累计撞飞
  need = 12;              // 本关过关目标（撞飞虫子数）
  lvP: any = null;        // 本关难度参数
  clearedLv = 1;          // 刚通过的关卡号（结算弹窗用）
  // 对局字段
  elapsed = 0;
  timeLeft = START_TIME;
  score = 0;
  kills = 0;
  combo = 0;
  comboT = 0;
  prevBest = 0;
  lastTickSec = -1;
  // 熊猫状态（3 根竹竿 × 左右两侧 = 6 个可攀爬位置，lane: 0=P0左 1=P0右 2=P1左 3=P1右 4=P2左 5=P2右）
  lane = 3;
  col = 1;
  side = 1;
  px = 0;
  py = 0;
  prevPy = 0;
  jump: any = null;
  jumpDur = 0.2;
  queuedDir = 0;
  downHeld = false;
  downAuto = 0;
  slideT = 0;
  stunT = 0;
  invT = 0;
  shieldOn = false;
  shieldT = 0;
  hurtT = 0;
  // 难度
  spawnT = 0.4;
  sunT = 9;
  // 特效
  shakeT = 0;
  shakeDur = 0;
  flashT = 0;
  hudAcc = 0;
  dustT = 0;
  walkT = 0;
  walkFlip = false;
  // 实体
  bugs: any[] = [];
  suns: any[] = [];
  // 布局
  poleW = 46;
  tileH = 180;
  stalkX: number[] = [0, 0, 0];
  pandaOff = 30;
  bugOff = 26;
  pandaW = 58;
  pandaH = 64;
  topY = 120;
  botY = 680;
  hudY = 58;
  // 场景节点
  tex: any;
  bg: any;
  poleLayer: any;
  bugLayer: any;
  pandaLayer: any;
  fxLayer: any;
  hudLayer: any;
  hintLayer: any;
  flash: any;
  poleSprites: any[] = [];
  panda: any;
  shieldSprite: any;
  shieldText: any;
  scoreText: any;
  timeText: any;
  sunIcon: any;
  hintText: any;
  private _pd: any = null;
  private _offDown: (() => void) | null = null;
  private _offMove: (() => void) | null = null;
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
    this._loadProgress();
    this._load();
  }

  _computeLayout(): void {
    const W = this.W, H = this.H, sat = this.sat || 0, sab = this.sab || 0;
    const unit = W / 360;
    this.poleW = Math.max(40, Math.min(64, W * 0.125));
    this.tileH = this.poleW * 4;
    this.stalkX = [W * 0.205, W * 0.5, W * 0.805];
    this.pandaW = Math.max(50, Math.round(62 * Math.min(1.25, unit)));
    this.pandaH = Math.round(this.pandaW * 34 / 32);
    this.pandaOff = this.poleW * 0.70;
    this.bugOff = this.poleW * 0.56;
    this.hudY = 58 + sat;
    this.topY = this.hudY + 30 + this.pandaH * 0.5 + 4;
    this.botY = H - sab - 118 - this.pandaH * 0.42;
    if (this.botY < this.topY + 80) this.botY = this.topY + 80;
  }

  _load(): void {
    const self = this, W = this.W, H = this.H;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(this.poleW);
    const items: any[] = [];
    function add(key: string, url: any) { items.push({ key: key, url: url }); }
    add('bg', K.getURL('panda_bg_v6_' + W + '_' + H, function () { return K.makePandaBgV6URL(W, H, dpr); }));
    add('pole', K.getURL('panda_pole_v6_' + pw, function () { return K.makePoleV6URL(pw, dpr); }));
    add('pandaA', K.getURL('panda_v6_a', function () { return K.makePandaV6URL('a'); }));
    add('pandaB', K.getURL('panda_v6_b', function () { return K.makePandaV6URL('b'); }));
    add('pandaJump', K.getURL('panda_v6_jump', function () { return K.makePandaV6URL('jump'); }));
    add('bee', K.getURL('panda_v6_bee', K.makeBeeV6URL));
    add('purple', K.getURL('panda_v6_purple', K.makePurpleV6URL));
    add('wormA', K.getURL('panda_v6_wormA', function () { return K.makeWormV6URL('a'); }));
    add('wormB', K.getURL('panda_v6_wormB', function () { return K.makeWormV6URL('s'); }));
    add('sun', K.getURL('panda_v6_sun', K.makeSunV6URL));
    add('bubble', K.getURL('panda_bubble', K.makeBubbleURL));
    add('dust', K.getURL('panda_dust', K.makeDustURL));
    add('spark', K.getURL('panda_spark_v6', K.makeWhiteSparkURL));
    add('leafP', K.getURL('panda_leaf_p', K.makeLeafParticleURL));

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
    this.poleLayer = new LNode(); this.root.addChild(this.poleLayer);
    this.bugLayer = new LNode(); this.root.addChild(this.bugLayer);
    this.pandaLayer = new LNode(); this.root.addChild(this.pandaLayer);
    this.fxLayer = new LNode(); this.root.addChild(this.fxLayer);
    this.hudLayer = new LNode(); this.root.addChild(this.hudLayer);
    this.hintLayer = new LNode(); this.root.addChild(this.hintLayer);
    this.flash = new LNode(); this.flash.size(W, H); this.flash.alpha = 0;
    this.flash.graphics.drawRect(0, 0, W, H, '#ff3b30'); this.root.addChild(this.flash);

    // 三根静态奶油色粗竹竿
    const tileH = this.tileH, pw = this.poleW;
    const cnt = Math.ceil(H / tileH) + 1;
    this.poleSprites = [];
    for (let c = 0; c < 3; c++) {
      for (let j = 0; j < cnt; j++) {
        const ps = mkSprite(T.pole, pw, tileH + 1);
        ps.pos(this.stalkX[c] - pw / 2, j * tileH);
        this.poleLayer.addChild(ps);
        this.poleSprites.push(ps);
      }
    }

    this.shieldSprite = mkCentered(T.bubble, this.pandaW + 30, this.pandaH + 26);
    this.shieldSprite.visible = false;
    this.pandaLayer.addChild(this.shieldSprite);
    this.panda = mkCentered(T.pandaA, this.pandaW, this.pandaH);
    this.pandaLayer.addChild(this.panda);

    // 画内 HUD（左上：分数 N；右上：金太阳 + 倒计时）
    this.scoreText = mkText('分数 0', 20, '#ffffff', true);
    this.scoreText.stroke = 4; this.scoreText.strokeColor = 'rgba(22,42,14,.92)';
    this.scoreText.pos(14, this.hudY);
    this.hudLayer.addChild(this.scoreText);
    this.sunIcon = mkCentered(T.sun, 30, 30);
    this.sunIcon.pos(W - 76, this.hudY + 15);
    this.hudLayer.addChild(this.sunIcon);
    this.timeText = mkText('60', 22, '#ffffff', true);
    this.timeText.stroke = 4; this.timeText.strokeColor = 'rgba(22,42,14,.92)';
    this.timeText.width = 54;
    this.timeText.pos(W - 56, this.hudY - 1);
    this.hudLayer.addChild(this.timeText);

    this.hintText = mkText('按住 ▼ 下滑只撞同侧虫子 +5 · ◀ ▶ 跳跃换竿换边 · 金太阳 +25 秒', 13, '#fffbe0', true);
    this.hintText.align = 'center'; this.hintText.width = W - 20;
    this.hintText.stroke = 3; this.hintText.strokeColor = 'rgba(18,38,12,.9)';
    this.hintText.pos(10, this.topY + this.pandaH * 0.5 + 10);
    this.hintText.alpha = 0;
    this.hintLayer.addChild(this.hintText);

    this._setLane(3);
    this.px = this._pandaX();
    this.py = Math.min(this.botY, Math.max(this.topY, H * 0.44));
    this.panda.pos(this.px, this.py);
    this.panda.scaleX = 1;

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
      self._pd = { x: x, y: y, t: performance.now(), down: false };
    });
    this._offMove = onPointer('move', function (x: number, y: number) {
      if (self.destroyed || self.state !== 'playing' || self.paused || !self._pd) return;
      const dy = y - self._pd.y;
      if (!self._pd.down && dy > 24 && Math.abs(dy) > Math.abs(x - self._pd.x) * 0.8) {
        self._pd.down = true;
        self._downPress();
      }
    });
    this._offUp = onPointer('up', function (x: number, y: number) {
      if (self.destroyed || !self._pd) return;
      const p = self._pd; self._pd = null;
      if (p.down) { self._downRelease(); return; }
      if (self.state !== 'playing' || self.paused) return;
      const dx = x - p.x, dy = y - p.y, dt = performance.now() - p.t;
      if (Math.abs(dx) >= 22 && Math.abs(dx) > Math.abs(dy) * 0.65) {
        self._inputDir(dx > 0 ? 1 : -1);
      } else if (dy >= 22 && Math.abs(dy) > Math.abs(dx) * 0.7) {
        // 快速下滑（点一下 = 短冲刺）
        self._downPress(true);
      } else if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 460) {
        self._inputDir(x < self.W / 2 ? -1 : 1);
      }
    });
    this._offCancel = onPointer('cancel', function () {
      if (self._pd && self._pd.down) self._downRelease();
      self._pd = null;
    });
  }

  _setLane(n: number): void {
    this.lane = Math.max(0, Math.min(5, n));
    this.col = Math.floor(this.lane / 2);
    this.side = (this.lane % 2 === 0) ? -1 : 1;
  }
  _pandaX(): number { return this.stalkX[this.col] + this.side * this.pandaOff; }
  _laneX(n: number): number {
    const c = Math.floor(n / 2), sd = (n % 2 === 0) ? -1 : 1;
    return this.stalkX[c] + sd * this.pandaOff;
  }

  _overlay(html: string): void { bridge.post({ t: 'overlay', html: html }); }
  _hideOverlay(): void { bridge.post({ t: 'hideOverlay' }); }

  _showIntro(): void {
    this.state = 'intro';
    this.lvP = this._lvParams();
    this.need = this.lvP.need;
    bridge.post({ t: 'meta', canPause: false });
    bridge.post({ t: 'hud', score: 0, sub: '第 ' + this.level + ' 关 · 60 秒内撞飞 ' + this.lvP.need + ' 只 · 关卡无限' });
    const hasProg = this.level > 1 || this.banked > 0;
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🐼</div>' +
      '<h3>熊猫爬竹子 · 第 ' + this.level + ' 关</h3>' +
      '<p class="g-ovlead">关卡无限！每关 60 秒，在倒计时内撞飞目标数量的虫子即可过关，进入下一关；越往后目标越多、虫子越快。</p>' +
      '<div class="g-ovlist">' +
      '<div><i>⬇️🐞</i><span>按住「▼ 下滑」（或向下滑屏 / 按 ↓ 键）快速滑下去，<b>只撞飞熊猫所在一侧</b>的虫子，每只 <b>+5 分</b></span></div>' +
      '<div><i>⬅️➡️</i><span>「◀ 左跳 / 右跳 ▶」（或左右滑屏 / 方向键）在 3 根竹竿的左右两侧（共 6 个位置）间跳跃换边换竿</span></div>' +
      '<div><i>💥</i><span>没下滑时撞到同侧虫子会被打落一段（不扣分），松手后自动再往上爬</span></div>' +
      '<div><i>🌻</i><span>吃到金太阳花 <b>倒计时 +25 秒</b>，时间到还没撞够目标数量则本关失败，可重试本关</span></div>' +
      '<div><i>🏁</i><span>本关目标：撞飞 <b>' + this.lvP.need + ' 只</b>虫子 · 60 秒 · 历史最高第 ' + this.bestLevel + ' 关</span></div>' +
      '</div>' +
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPandaStart" onclick="LCGame.engineCmd(\'pandaStart\')">' + (hasProg ? '继续挑战 · 第 ' + this.level + ' 关 ›' : '开始挑战 ›') + '</button>' +
      (hasProg ? '<button class="btn g-bigbtn" id="gPandaRestart" onclick="LCGame.engineCmd(\'pandaRestart\')">从第 1 关重新开始</button>' : '') +
      '</div>' +
      '</div>'
    );
  }

  _clearAllEntities(): void {
    for (let i = 0; i < this.bugs.length; i++) detach(this.bugs[i].sprite);
    this.bugs = [];
    for (let j = 0; j < this.suns.length; j++) detach(this.suns[j].sprite);
    this.suns = [];
    for (let k = 0; k < this.particles.length; k++) detach(this.particles[k].s);
    this.particles = [];
    for (let m = 0; m < this.floaters.length; m++) detach(this.floaters[m].t);
    this.floaters = [];
    this.anims = [];
  }

  /* ---------- 无限关卡：进度持久化 / 难度参数 ---------- */
  _loadProgress(): void {
    try {
      const raw = window.localStorage.getItem(STORE_KEY);
      if (raw) {
        const o = JSON.parse(raw) || {};
        const lv = Math.floor(Number(o.lv) || 1);
        this.level = Math.max(1, Math.min(99999, lv));
        const bl = Math.floor(Number(o.best) || 1);
        this.bestLevel = Math.max(this.level, Math.max(1, Math.min(99999, bl)));
      }
    } catch (e) { this.level = 1; this.bestLevel = 1; }
    this.banked = 0;
    this.lvP = this._lvParams();
    this.need = this.lvP.need;
  }
  _saveProgress(): void {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ lv: Math.max(1, this.level), best: Math.max(this.bestLevel, this.level) })); } catch (e) {}
  }
  /** 关卡难度参数：程序化随关卡单调加难，平滑封顶但不限制关卡数 */
  _lvParams(): any {
    const lv = Math.max(1, this.level);
    const p = Math.min(1, (lv - 1) / 18);          // 0..1 平滑加难曲线
    return {
      need: 10 + (lv - 1) * 3,                     // 过关目标：撞飞虫子数（线性增长，无上限）
      gap: K.lerp(0.95, 0.52, p),                  // 虫子生成基础间隔（秒）
      extra: 0.16 + 0.30 * p,                      // 一次多生成一只的概率
      vBase: 120 + 52 * p,                         // 虫子基础速度 px/s
      sunMin: K.lerp(10.5, 14, p),                 // 金太阳花出现间隔
      sunMax: K.lerp(14.5, 19, p)
    };
  }
  _startRun(): void {
    this._hideOverlay();
    this.sound.unlock();
    this.levelScore = 0;
    this._beginLevel();
    this.sound.click();
    this.sound.startMusic('panda');
  }
  _restartFromOne(): void {
    this._hideOverlay();
    this.sound.unlock();
    this.level = 1;
    this.bestLevel = Math.max(1, this.bestLevel);
    this._saveProgress();
    this.banked = 0;
    this.levelScore = 0;
    this._beginLevel();
    this.sound.click();
    this.sound.startMusic('panda');
  }
  _nextLevel(): void {
    this.state = 'playing';
    this._hideOverlay();
    this.sound.unlock();
    this.sound.click();
    this.levelScore = 0;   // banked 已在 _levelClear 里累加过，level 也已指向下一关并存盘
    this._beginLevel();
    this.sound.startMusic('panda');
  }
  _beginLevel(): void {
    this._clearAllEntities();
    this.lvP = this._lvParams();
    this.need = this.lvP.need;
    this.state = 'playing';
    this.paused = false;
    this.elapsed = 0; this.timeLeft = START_TIME;
    this.levelScore = 0; this.levelKills = 0; this.totalKills = 0;
    this.score = this.banked;
    this.kills = 0;
    this.combo = 0; this.comboT = 0;
    this.lastTickSec = -1;
    this.prevBest = 0;
    try { this.prevBest = this.api.best('panda') || 0; } catch (e) {}
    this._setLane(3);
    this.px = this._pandaX();
    this.py = Math.min(this.botY, Math.max(this.topY, this.H * 0.44));
    this.prevPy = this.py;
    this.jump = null; this.queuedDir = 0;
    this.downHeld = false; this.downAuto = 0; this.slideT = 0;
    this.stunT = 0; this.invT = 0; this.hurtT = 0;
    this.shieldOn = false; this.shieldT = 0;
    this.spawnT = 0.45; this.sunT = K.rand(this.lvP.sunMin, this.lvP.sunMax);
    this.shakeT = 0; this.flashT = 0; this.hudAcc = 1; this.dustT = 0; this.walkT = 0; this.walkFlip = false;
    this.panda.x = this.px; this.panda.y = this.py; this.panda.rotation = 0;
    this.panda.scaleX = 1; this.panda.scaleY = 1; this.panda.alpha = 1; this.panda.texture = this.tex.pandaA;
    this.shieldSprite.visible = false; this.shieldText && (this.shieldText.visible = false);
    this.hintText.alpha = 1;
    addAnim(this, this.hintText, { alpha: 0 }, 0.5, 'inQuad', 3.0);
    bridge.post({ t: 'meta', canPause: true });
    this._refreshHud();
  }

  _bestNow(): number { return Math.max(this.prevBest, this.score); }

  _refreshHud(): void {
    if (!this.panda) return;
    const sec = Math.max(0, Math.ceil(this.timeLeft));
    this.scoreText.text = '第 ' + this.level + ' 关 · 撞飞 ' + this.levelKills + '/' + this.need;
    this.timeText.text = String(sec);
    this.timeText.color = sec <= 10 ? '#ff5a4a' : '#ffffff';
    bridge.post({ t: 'hud', score: this.banked + this.levelScore, sub: '第 ' + this.level + ' 关 · 目标撞飞 ' + this.need + ' 只 · 剩 ' + sec + ' 秒' });
    if (this.shieldOn && this.shieldText) { this.shieldText.visible = true; this.shieldText.text = '护盾 ' + Math.ceil(this.shieldT) + 's'; }
  }

  /* ---------- 输入 ---------- */
  _inputDir(dir: number): void {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    const target = this.lane + dir;
    if (this.jump) { this.queuedDir = dir; return; }
    if (this.stunT > 0) return;
    if (target < 0 || target > 5) {
      this.sound.bump();
      const self = this;
      addAnim(this, this.panda, { rotation: dir * 0.16 }, 0.06, 'outQuad', 0, function () { addAnim(self, self.panda, { rotation: 0 }, 0.12, 'outBack'); });
      return;
    }
    this._startJump(dir);
  }

  _startJump(dir: number): void {
    const target = this.lane + dir;
    if (target < 0 || target > 5) return;
    const fromX = this.px;
    const toX = this._laneX(target);
    this.jump = { dir: dir, fromX: fromX, toX: toX, t: 0 };
    this._setLane(target);
    this.queuedDir = 0;
    this.slideT = 0;
    this.sound.poleJump();
    for (let i = 0; i < 3; i++) {
      addParticle(this, this.tex.dust, fromX + K.rand(-10, 10), this.py + this.pandaH * 0.36, { size: K.rand(9, 16), vx: -dir * K.rand(20, 60) + K.rand(-20, 20), vy: K.rand(-30, 12), ay: 40, life: K.rand(0.2, 0.36), vr: 0, shrink: false });
    }
  }

  _downPress(auto?: boolean): void {
    if (this.destroyed || this.paused || this.state !== 'playing') return;
    this.sound.unlock();
    this.downHeld = true;
    this.downAuto = auto ? 1.15 : 0;
  }
  _downRelease(): void {
    if (!this.downHeld) return;
    this.downHeld = false;
    this.downAuto = 0;
    this.slideT = 0;
    this.combo = 0; this.comboT = 0;
  }

  /* ---------- 生成 ---------- */
  _spawnBug(type?: string, forceCol?: number, forceSide?: number): any {
    const T = this.tex;
    let col = forceCol == null ? K.rnd(0, 2) : forceCol;
    let side = forceSide == null ? (Math.random() < 0.5 ? 1 : -1) : forceSide;
    // 避免同竿同侧底部重叠
    for (let tries = 0; tries < 6; tries++) {
      let busy = false;
      for (let i = 0; i < this.bugs.length; i++) {
        const b = this.bugs[i];
        if (b.dead) continue;
        if (b.col === col && b.side === side && b.y > this.H - 140) { busy = true; break; }
      }
      if (!busy) break;
      if (forceCol == null) col = (col + 1 + K.rnd(0, 1)) % 3; else side = -side;
    }
    let tp = type;
    if (!tp) {
      const r = Math.random();
      tp = r < 0.42 ? 'bee' : (r < 0.7 ? 'purple' : 'worm');
    }
    let w = 34, h = 46, tex = T.bee;
    if (tp === 'purple') { w = 32; h = 42; tex = T.purple; }
    else if (tp === 'worm') { w = 22; h = 50; tex = T.wormA; }
    const x = this.stalkX[col] + (side > 0 ? 1 : -1) * this.bugOff;
    const b: any = { type: tp, col: col, side: side, x: x, y: this.H + 46 + K.rand(0, 24), w: w, h: h, phase: K.rand(0, 6.28), dead: false, vy: 0, vx: 0, vr: 0, age: 0, wf: 0, fade: 1 };
    b.sprite = mkCentered(tex, w, h);
    b.sprite.pos(b.x, b.y);
    this.bugLayer.addChild(b.sprite);
    this.bugs.push(b);
    return b;
  }

  _spawnSun(): void {
    const col = K.rnd(0, 2);
    const x = this.stalkX[col];
    const s: any = { col: col, x: x, y: this.H + 36, phase: K.rand(0, 6.28), w: 34, h: 34 };
    s.sprite = mkCentered(this.tex.sun, s.w, s.h);
    s.sprite.pos(s.x, s.y);
    this.bugLayer.addChild(s.sprite);
    this.suns.push(s);
  }

  /* ---------- 事件 ---------- */
  _squashBug(b: any): void {
    if (b.dead) return;
    b.dead = true;
    b.vx = K.rand(-210, 210);
    b.vy = K.rand(480, 640);
    b.vr = K.rand(-14, 14);
    const bx = b.x, by = b.y;
    this.kills++;
    this.totalKills++;
    this.levelKills++;
    this.levelScore += BUG_SCORE;
    this.score = this.banked + this.levelScore;
    this.combo++; this.comboT = 1.1;
    for (let i = 0; i < 8; i++) {
      addParticle(this, i % 3 === 0 ? this.tex.leafP : (i % 3 === 1 ? this.tex.spark : this.tex.dust), bx, by, { size: K.rand(10, 20), vx: K.rand(-190, 190), vy: K.rand(-200, 30), ay: 420, life: K.rand(0.28, 0.5), vr: K.rand(-6, 6) });
    }
    this.sound.squash(this.combo - 1);
    addFloater(this, '+' + BUG_SCORE, bx, by - 14, { size: this.combo >= 3 ? 21 : 18, color: this.combo >= 3 ? '#fff06a' : '#ffe36e', width: 120, life: 0.62, vy: -60 });
    this.shakeT = Math.max(this.shakeT, 0.07); this.shakeDur = 0.07;
    this._refreshHud();
    if (this.state === 'playing' && this.levelKills >= this.need) {
      // 达到本关目标：稍等最后一个撞飞特效播完再结算过关
      const self = this;
      after(this, 0.36, function () { if (!self.destroyed && self.state === 'playing' && self.levelKills >= self.need) self._levelClear(); });
    }
  }

  _levelClear(): void {
    if (this.state !== 'playing') return;
    this.state = 'win';
    this.clearedLv = this.level;
    this.downHeld = false; this.downAuto = 0; this.slideT = 0;
    this.jump = null; this.queuedDir = 0; this.stunT = 0;
    this.banked += this.levelScore;
    this.score = this.banked;
    this.level++;                        // 立即指向下一关并落盘：通关后即使直接退出，下次也接着打下一关
    if (this.level > this.bestLevel) this.bestLevel = this.level;
    this._saveProgress();
    this.sound.stopMusic();
    this.sound.fanfare();
    bridge.post({ t: 'meta', canPause: false });
    try { this.api.addScore('panda', this.score); } catch (e) {}
    // 过关礼花
    for (let i = 0; i < 22; i++) {
      addParticle(this, i % 3 === 0 ? this.tex.leafP : (i % 3 === 1 ? this.tex.spark : this.tex.dust), this.px + K.rand(-60, 60), this.py + K.rand(-50, 30), { size: K.rand(10, 22), vx: K.rand(-200, 200), vy: K.rand(-300, -60), ay: 320, life: K.rand(0.45, 0.85), vr: K.rand(-6, 6) });
    }
    addFloater(this, '第 ' + this.clearedLv + ' 关通过！', this.px, this.py - this.pandaH * 0.9, { size: 24, color: '#fff06a', width: 280, life: 1.1, vy: -40 });
    const self = this;
    after(this, 0.95, function () { if (!self.destroyed && self.state === 'win') self._showWin(); });
  }

  _hitPanda(b: any): void {
    const bx = b.x, by = b.y;
    if (this.shieldOn) {
      this.shieldOn = false; this.shieldT = 0;
      this.invT = Math.max(this.invT, 0.9);
      this.sound.shield();
      addFloater(this, '护盾挡下！', this.px, this.py - this.pandaH * 0.8, { size: 18, color: '#aef7ff', width: 200 });
      for (let k = 0; k < 8; k++) addParticle(this, this.tex.dust, this.px + K.rand(-22, 22), this.py + K.rand(-24, 24), { size: K.rand(10, 18), vx: K.rand(-130, 130), vy: K.rand(-140, 30), ay: 200, life: K.rand(0.25, 0.45) });
      this.shieldSprite.visible = false;
      if (b) { b.dead = true; b.vx = K.rand(-160, 160); b.vy = 420; b.vr = K.rand(-10, 10); }
      this._refreshHud();
      return;
    }
    // 被打落：向下掉一段 + 短暂僵直（不扣分、不掉命）
    this.stunT = 0.55;
    this.invT = 1.5;
    this.hurtT = 0.25;
    this.flashT = 0.24;
    this.shakeT = 0.24; this.shakeDur = 0.24;
    this.downHeld = false; this.downAuto = 0; this.slideT = 0; this.combo = 0;
    this.jump = null;
    this.sound.bonk();
    addFloater(this, '被撞到了！', this.px, this.py - this.pandaH * 0.7, { size: 18, color: '#ffb3b3', width: 200, life: 0.75, vy: -46 });
    for (let i = 0; i < 7; i++) {
      addParticle(this, i % 2 ? this.tex.spark : this.tex.dust, bx, by, { size: K.rand(10, 20), vx: K.rand(-170, 170), vy: K.rand(-170, 20), ay: 320, life: K.rand(0.3, 0.55) });
    }
    this._refreshHud();
  }

  _collectSun(s: any, idx: number): void {
    this.timeLeft = Math.min(99, this.timeLeft + SUN_BONUS);
    this.sound.sunTime();
    for (let i = 0; i < 12; i++) addParticle(this, i % 2 ? this.tex.spark : this.tex.dust, s.x, s.y, { size: K.rand(12, 24), vx: K.rand(-170, 170), vy: K.rand(-220, -10), ay: 300, life: K.rand(0.4, 0.72), vr: K.rand(-5, 5) });
    addFloater(this, '🌻 +' + SUN_BONUS + ' 秒', s.x, s.y - 18, { size: 20, color: '#fff06a', width: 200, life: 1.0, vy: -54 });
    detach(s.sprite);
    this.suns.splice(idx, 1);
    this._refreshHud();
  }

  _timeUp(): void {
    if (this.state === 'over') return;
    if (this.levelKills >= this.need) { this._levelClear(); return; }
    this.state = 'over';
    this.downHeld = false; this.jump = null; this.stunT = 0; this.slideT = 0;
    this.sound.stopMusic();
    this.sound.timeUp();
    bridge.post({ t: 'meta', canPause: false });
    this.score = this.banked + this.levelScore;
    try { this.api.addScore('panda', this.score); } catch (e) {}
    const self = this;
    after(this, 1.05, function () { if (!self.destroyed && self.state === 'over') self._showOver(); });
  }

  _showWin(): void {
    const lv = this.clearedLv, nextLv = lv + 1;
    const nextNeed = 10 + (nextLv - 1) * 3;
    const remain = Math.max(0, Math.ceil(this.timeLeft));
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🎉</div>' +
      '<h3>第 ' + lv + ' 关通过！</h3>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + this.score + '</b><small>累计总分</small></div>' +
      '<div><b>' + remain + 's</b><small>剩余时间</small></div>' +
      '</div>' +
      '<p class="g-ovnext">下一关：第 ' + nextLv + ' 关 · 60 秒内撞飞 ' + nextNeed + ' 只 · 虫子更快更密</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPandaNext" onclick="LCGame.engineCmd(\'pandaNext\')">进入第 ' + nextLv + ' 关 ›</button>' +
      '<button class="btn g-bigbtn" id="gPandaHub2" onclick="LCGame.engineCmd(\'pandaHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  _showOver(): void {
    const gapKills = Math.max(0, this.need - this.levelKills);
    const score = this.score, best = this._bestNow();
    const isNew = score > this.prevBest && score > 0;
    const tip = this.levelKills < 3 ? '虫子爬到熊猫这一侧时，按住「▼ 下滑」冲下去撞飞它，一只 +5 分！' : '连续按住下滑穿过一串虫子能一次撞飞好几只；金太阳花 +25 秒；只撞飞熊猫所在一侧的虫子。';
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">' + (isNew ? '🏆' : '⏰') + '</div>' +
      '<h3>时间到！还差 ' + gapKills + ' 只没过关</h3>' +
      (isNew ? '<p class="g-ovnext">🎉 新纪录！打破了之前的 ' + this.prevBest + ' 分</p>' : '<p class="g-ovnext">第 ' + this.level + ' 关目标撞飞 ' + this.need + ' 只，本关撞飞 ' + this.levelKills + ' 只 · 最高纪录 ' + best + ' 分</p>') +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelKills + '/' + this.need + '</b><small>本关撞飞</small></div>' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + this.bestLevel + '</b><small>最高关卡</small></div>' +
      '</div>' +
      '<p style="color:#ffd98a;font-size:11.5px">' + tip + '</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPandaRetry" onclick="LCGame.engineCmd(\'pandaRetry\')">重试第 ' + this.level + ' 关</button>' +
      '<button class="btn g-bigbtn" id="gPandaHub" onclick="LCGame.engineCmd(\'pandaHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  /* ---------- 道具 / 生命周期（与父页面保持一致） ---------- */
  useProp(name: string): void {
    if (name !== 'shield') return;
    if (this.state !== 'playing' || this.paused) { K.toast('开始游戏后再使用护盾'); return; }
    if (this.shieldOn) { K.toast('护盾正在生效中'); return; }
    if (!this.api.consume('shield')) { K.toast('护盾不足，签到或竹币兑换'); return; }
    this.sound.unlock();
    this.shieldOn = true; this.shieldT = 12;
    this.sound.shield();
    this.shieldSprite.visible = true;
    addFloater(this, '🛡️ 护盾开启 12 秒', this.px, this.py - this.pandaH * 0.8, { size: 17, color: '#aef7ff', width: 240 });
    this._refreshHud();
  }

  canPause(): boolean { return this.state === 'playing'; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.paused) return;
    this.paused = true; this.downHeld = false; this.downAuto = 0; this.sound.stopMusic();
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
    else if (name === 'pandaDown' || name === 'pandaStomp') { this._downPress(true); }
    else if (name === 'pandaDownUp' || name === 'pandaUp') { this._downRelease(); }
    else if (name === 'pandaStart') { if (this.state === 'intro') this._startRun(); }
    else if (name === 'pandaRestart') { if (this.state === 'intro') this._restartFromOne(); }
    else if (name === 'pandaNext') { if (this.state === 'win') this._nextLevel(); }
    else if (name === 'pandaRetry') { if (this.state === 'over') this._startRun(); }
    else if (name === 'pandaHub') { this.api.exit(); }
  }

  key(e: any): void {
    if (!e) return;
    if (e.type === 'keyup') {
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { this.downHeld = false; this.downAuto = 0; this.slideT = 0; }
      return;
    }
    if (e.type !== 'keydown') return;
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { if (!e.repeat) this._inputDir(-1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { if (!e.repeat) this._inputDir(1); if (e.preventDefault) e.preventDefault(); return; }
    if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
      if (!e.repeat && !this.downHeld) this._downPress(false);
      if (e.preventDefault) e.preventDefault(); return;
    }
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.preventDefault) e.preventDefault();
      if (this.state === 'intro' || this.state === 'over') this._startRun();
      else if (this.state === 'win') this._nextLevel();
    }
  }

  /* ---------- 主循环 ---------- */
  _update(dt: number): void {
    const W = this.W, H = this.H;
    this.t += dt;
    const playing = this.state === 'playing';
    const progress = K.clamp(this.elapsed / GAME_TIME, 0, 1);
    const P = this.lvP || (this.lvP = this._lvParams());
    const vBug = P.vBase + 34 * progress;

    if (this.downAuto > 0 && playing) {
      this.downAuto -= dt;
      if (this.downAuto <= 0) { this.downHeld = false; this.slideT = 0; this.combo = 0; }
    }

    if (playing) {
      this.elapsed += dt;
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        this._refreshHud();
        this._timeUp();
        return;
      }
      const sec = Math.ceil(this.timeLeft);
      if (sec <= 10 && sec !== this.lastTickSec) { this.lastTickSec = sec; this.sound.tock(); }
      if (this.comboT > 0) { this.comboT -= dt; if (this.comboT <= 0) this.combo = 0; }
      if (this.invT > 0) this.invT -= dt;
      if (this.hurtT > 0) this.hurtT -= dt;
      if (this.shieldOn) {
        this.shieldT -= dt;
        if (this.shieldT <= 0) {
          this.shieldOn = false; this.shieldT = 0;
          this.shieldSprite.visible = false;
          if (this.shieldText) this.shieldText.visible = false;
          addFloater(this, '护盾结束', this.px, this.py - this.pandaH * 0.7, { size: 13, color: '#b6f8ff', width: 160, life: 0.55, vy: -34 });
        }
      }
    }

    // ---- 熊猫纵向运动 ----
    this.prevPy = this.py;
    const sliding = playing && this.downHeld && this.stunT <= 0 && !this.jump;
    if (playing) {
      if (this.stunT > 0) {
        this.stunT -= dt;
        // 被打落：快速向下掉一段
        this.py = Math.min(this.botY, this.py + 250 * dt);
      } else if (this.jump) {
        // 跳跃中：纵向保持
      } else if (this.downHeld) {
        this.slideT += dt;
        const sp = 300 + 200 * Math.min(1, this.slideT / 0.35);
        this.py = Math.min(this.botY, this.py + sp * dt);
      } else {
        this.slideT = 0;
        if (this.py > this.topY) {
          this.py = Math.max(this.topY, this.py - 185 * dt);
          this.walkT += dt;
          if (this.walkT > 0.14) { this.walkT = 0; this.walkFlip = !this.walkFlip; }
        } else {
          this.walkT += dt;
          if (this.walkT > 0.38) { this.walkT = 0; this.walkFlip = !this.walkFlip; }
        }
      }
      // 下滑时的尘土
      if (sliding && this.py < this.botY - 1) {
        this.dustT -= dt;
        if (this.dustT <= 0) {
          this.dustT = 0.05;
          addParticle(this, this.tex.dust, this.px + K.rand(-12, 12), this.py - this.pandaH * 0.36, { size: K.rand(9, 16), vx: K.rand(-26, 26), vy: K.rand(-240, -130), ay: 200, life: K.rand(0.18, 0.3), vr: 0, shrink: true, alpha: 0.75 });
        }
      }
    }

    // ---- 跳跃 ----
    const targetX = this._pandaX();
    if (this.jump) {
      if (playing) this.jump.t += dt / this.jumpDur;
      const p = Math.min(1, this.jump.t);
      const e = K.ease.inOutQuad(p);
      this.px = this.jump.fromX + (this.jump.toX - this.jump.fromX) * e;
      if (p >= 1) {
        this.px = targetX;
        this.jump = null;
        this.sound.land();
        for (let d = 0; d < 3; d++) addParticle(this, this.tex.dust, this.px + K.rand(-10, 10), this.py + this.pandaH * 0.34, { size: K.rand(9, 15), vx: K.rand(-45, 45), vy: K.rand(-30, 5), ay: 40, life: K.rand(0.2, 0.34), vr: 0, shrink: false });
        if (this.queuedDir) {
          const qd = this.queuedDir; this.queuedDir = 0;
          const nt = this.lane + qd;
          if (nt >= 0 && nt <= 5 && this.stunT <= 0) this._startJump(qd);
        }
      }
    } else {
      this.px = targetX;
    }
    const hop = this.jump ? Math.sin(Math.PI * Math.min(1, this.jump.t)) * 26 : 0;

    // ---- 熊猫贴图与姿态 ----
    let tex = this.tex.pandaA;
    let sx = 1, sy = 1;
    if (this.jump) { tex = this.tex.pandaJump; sx = 0.94; sy = 1.06; }
    else if (sliding) { tex = this.walkFlip ? this.tex.pandaB : this.tex.pandaA; sy = 1.06 + 0.03 * Math.sin(this.t * 30); sx = 0.95; }
    else if (playing) {
      tex = this.walkFlip ? this.tex.pandaB : this.tex.pandaA;
      const bob = Math.sin(this.t * 9) * 0.015;
      sy = 1 + bob; sx = 1 - bob;
    }
    this.panda.texture = tex;
    this.panda.x = this.px;
    this.panda.y = this.py - hop + (this.jump || sliding ? 0 : Math.sin(this.t * 9) * 1.4);
    if (this.hurtT > 0) {
      // 被撞：左右颤抖
      this.panda.x = this.px + Math.sin(this.t * 70) * 4;
      this.panda.rotation = Math.sin(this.t * 55) * 0.14;
    } else if (this.jump) {
      this.panda.rotation = -this.jump.dir * 0.2 * Math.sin(Math.PI * Math.min(1, this.jump.t));
    } else {
      this.panda.rotation = sliding ? Math.sin(this.t * 24) * 0.05 : 0;
    }
    const face = this.side < 0 ? -1 : 1;
    this.panda.scaleX = sx * face; this.panda.scaleY = sy;
    if (this.invT > 0 && playing) this.panda.alpha = 0.45 + 0.45 * Math.abs(Math.sin(this.t * 26));
    else this.panda.alpha = 1;
    if (this.shieldOn) {
      this.shieldSprite.visible = true;
      this.shieldSprite.x = this.px; this.shieldSprite.y = this.py;
      const bs = 1 + 0.04 * Math.sin(this.t * 5);
      this.shieldSprite.scaleX = this.shieldSprite.scaleY = bs;
      this.shieldSprite.rotation = this.t * 0.5;
      this.shieldSprite.alpha = 0.85;
    } else if (this.shieldSprite.visible) this.shieldSprite.visible = false;

    // ---- 生成 ----
    if (playing) {
      this.spawnT -= dt;
      while (this.spawnT <= 0) {
        const gap = P.gap * K.rand(0.86, 1.16);
        this.spawnT += gap;
        this._spawnBug();
        const r = Math.random();
        if (r < P.extra) {
          // 额外再来一只（换竿/换侧）
          const c1 = this.bugs[this.bugs.length - 1].col;
          const c2 = (c1 + 1 + K.rnd(0, 1)) % 3;
          this._spawnBug(undefined, c2, Math.random() < 0.5 ? 1 : -1);
        }
      }
      this.sunT -= dt;
      if (this.sunT <= 0) { this._spawnSun(); this.sunT = K.rand(P.sunMin, P.sunMax); }
    }

    // ---- 虫子更新与判定 ----
    const pandaHalfW = this.pandaW * 0.30;
    const pandaHalfH = this.pandaH * 0.34;
    for (let bi = this.bugs.length - 1; bi >= 0; bi--) {
      const b = this.bugs[bi];
      b.age += dt;
      if (b.dead) {
        // 被撞飞的虫子：向下坠落 + 旋转 + 淡出
        b.vy += 900 * dt;
        b.x += b.vx * dt; b.y += b.vy * dt;
        b.fade -= dt / 0.6;
        b.sprite.x = b.x; b.sprite.y = b.y;
        b.sprite.rotation = (b.sprite.rotation || 0) + b.vr * dt;
        b.sprite.alpha = Math.max(0, b.fade);
        if (b.y > H + 90 || b.fade <= 0) { detach(b.sprite); this.bugs.splice(bi, 1); }
        continue;
      }
      if (playing) b.y -= vBug * dt;
      const wob = b.type === 'worm' ? 0 : Math.sin(this.t * 6 + b.phase) * 1.4;
      b.sprite.x = b.x + wob;
      b.sprite.y = b.y;
      b.sprite.rotation = b.type === 'worm' ? 0 : Math.sin(this.t * 8 + b.phase) * 0.045;
      if (b.type === 'worm') {
        b.wf += dt;
        if (b.wf > 0.16) { b.wf = 0; b.sprite.texture = b.sprite.texture === this.tex.wormA ? this.tex.wormB : this.tex.wormA; }
      }
      if (b.y < -70) { detach(b.sprite); this.bugs.splice(bi, 1); continue; }
      if (!playing) continue;

      // 下滑碾压：扫掠带判定 —— 只撞飞熊猫所在一侧（同竿同侧）的虫子，竹竿另一侧的虫子不受影响
      if (sliding && b.col === this.col && b.side === this.side) {
        const lo = Math.min(this.prevPy, this.py) - (pandaHalfH + b.h * 0.42);
        const hi = Math.max(this.prevPy, this.py) + (pandaHalfH + b.h * 0.42);
        if (b.y >= lo && b.y <= hi) {
          this._squashBug(b);
          continue;
        }
      }
      // 非下滑状态的碰撞（熊猫在竹竿哪一侧，就只有同竿同侧的虫子会撞到）
      if (!this.jump && this.invT <= 0 && this.stunT <= 0 && b.col === this.col && b.side === this.side) {
        const dx = Math.abs(b.x - this.px);
        const dy = Math.abs(b.y - this.py);
        if (dx < pandaHalfW + b.w * 0.28 && dy < pandaHalfH + b.h * 0.34) {
          if (sliding) { this._squashBug(b); continue; }
          this._hitPanda(b);
        }
      }
    }

    // ---- 金太阳花 ----
    for (let si = this.suns.length - 1; si >= 0; si--) {
      const s = this.suns[si];
      if (playing) s.y -= vBug * 0.92 * dt;
      s.sprite.x = s.x;
      s.sprite.y = s.y;
      const ss = 1 + 0.08 * Math.sin(this.t * 5 + s.phase);
      s.sprite.scaleX = s.sprite.scaleY = ss;
      s.sprite.rotation = Math.sin(this.t * 2 + s.phase) * 0.08;
      if (s.y < -60) { detach(s.sprite); this.suns.splice(si, 1); continue; }
      if (playing) {
        const dx = Math.abs(s.x - this.px), dy = Math.abs(s.y - this.py);
        if (dx < pandaHalfW + 20 && dy < pandaHalfH + 20) this._collectSun(s, si);
      }
    }

    // ---- 抖动 / 闪红 ----
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const k = Math.max(0, this.shakeT / Math.max(0.01, this.shakeDur));
      const amp = this.hurtT > 0 ? 9 : 4;
      this.root.x = (Math.random() - 0.5) * amp * k;
      this.root.y = (Math.random() - 0.5) * amp * k;
      if (this.shakeT <= 0) { this.root.x = 0; this.root.y = 0; }
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.alpha = Math.max(0, this.flashT / 0.24) * 0.26;
    } else if (this.flash.alpha !== 0) this.flash.alpha = 0;

    // ---- HUD ----
    if (this.sunIcon) {
      const sec = Math.max(0, Math.ceil(this.timeLeft));
      const beat = sec <= 10 && playing ? 1 + 0.12 * Math.abs(Math.sin(this.t * 8)) : 1 + 0.05 * Math.sin(this.t * 4);
      this.sunIcon.scaleX = this.sunIcon.scaleY = beat;
    }
    this.hudAcc += dt;
    if (this.hudAcc >= 0.1) { this.hudAcc = 0; this._refreshHud(); }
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
      if (this.state === 'playing') { const sc = this.score; if (sc > 0) this.api.addScore('panda', sc); }
    } catch (e) {}
    this.sound.haltMusic();
    if (this._offDown) { try { this._offDown(); } catch (e1) {} this._offDown = null; }
    if (this._offMove) { try { this._offMove(); } catch (e1b) {} this._offMove = null; }
    if (this._offUp) { try { this._offUp(); } catch (e2) {} this._offUp = null; }
    if (this._offCancel) { try { this._offCancel(); } catch (e3) {} this._offCancel = null; }
    try { this._hideOverlay(); } catch (e4) {}
    try { this.root.removeSelf(); } catch (e6) {}
  }
}