/**
 * EscapeGame.ts — 密室出逃拯救国王（Cocos Creator 3.8.6 · 内置 2D 物理 Box2D）
 *
 * 按原版实机录屏还原的核心机制（不包含红包/转盘/客服等外围系统）：
 *  1. 上方密室：石头堆在顶部木板（储石槽）上，木板右侧留出竖向溜槽；消除下方方块时整间密室震动、
 *     国王抬盾放行，新石头从顶部成批落下，顺着右侧溜槽滚落到棋盘上；
 *  2. 下方棋盘：10×10 灰色圆角方块（绿/橙「+」），每块存活方块都有静态碰撞体，石头会真实地压在方块上、
 *     堆叠、滚动；点击「同色且上下左右相连 ≥3 块」消除后，对应碰撞体关闭形成空洞，石头从洞里掉下去；
 *  3. 石头销毁计数：从棋盘底部掉出，或撞上国王盾牌、左侧尖刺、机关地板，都会碎裂并计入「消除X块石头：x/N」；
 *  4. 道具：延时（+15 秒）/ 炸弹（3×3）/ 换一换（重排并保证有解），次数用完看本地模拟广告补充；
 *  5. 4 关（60/90/120/150 块），排行榜 / 累计石头数用 sys.localStorage 存本机。
 *
 * 约束：全部节点 / UI / 美术由代码动态创建（Graphics + Label），无外网资源；
 *      物理使用 RigidBody2D / BoxCollider2D / CircleCollider2D + 传感器区域。
 */
import {
  Node, UITransform, Graphics, Label, Color, Layers, Vec2, Size,
  RigidBody2D, BoxCollider2D, CircleCollider2D, ERigidBody2DType,
  Contact2DType, Collider2D, PhysicsSystem2D, sys
} from 'cc';
import { LNode, onPointer, parseColor } from './Lite';
import { bridge, api } from './GameBridge';

const UI_LAYER = Layers.Enum.UI_2D;
const COLS = 10;
const ROWS = 10;
const MIN_GROUP = 3;            // 同色相连 ≥3 可消除（可调）
const STORE_KEY = 'lc_escape_v1';
const MAX_ACTIVE_STONES = 56;   // 同屏动态刚体上限，其余排队/进对象池复用
const MAX_SPAWN_RATE = 16;      // 每秒最多从顶部放出的石头数
/** Cocos 2D 物理换算：1 物理单位 = 32 像素；RigidBody2D.linearVelocity 为物理单位（米/秒） */
const PHYSICS_PTM = 32;

// 关卡配置：目标石头数 / 额外多放的石头（保证目标一定能达成）/ 倒计时(秒) / 开局预挖空洞 / 名称
const LEVELS = [
  { target: 60,  bonus: 10, time: 100, holes: 0,  name: '石室初醒' },
  { target: 90,  bonus: 12, time: 120, holes: 8,  name: '机关长廊' },
  { target: 120, bonus: 14, time: 140, holes: 14, name: '尖刺史室' },
  { target: 150, bonus: 16, time: 160, holes: 20, name: '王座密室' },
];

interface Stone {
  node: Node;
  body: any;
  col: any;
  r: number;
  seed: number;
  inWorld: boolean;
  pendingKill: boolean;
  killBy: string;
}

interface TileFx {
  x: number;
  y: number;
  size: number;
  color: string;
  t: number;     // 从 -delay 开始计时
  dur: number;
}

export class EscapeGame {
  root: LNode;
  api: any = api;
  W = 390;
  H = 844;
  sat = 0;
  sab = 0;
  destroyed = false;
  soundOn = true;

  /** 当前界面：menu 主界面 / play 关卡内 */
  view: 'menu' | 'play' = 'menu';
  /** play 内状态：playing 进行中 / result 已结算 */
  state: 'idle' | 'playing' | 'result' = 'idle';
  paused = false;

  // ---------- 本地存档 ----------
  stats: any = {
    maxClearedLevel: 0,      // 已通关的最高关卡（1~4，0=还没通关）
    totalStones: 0,          // 累计消除石头数
    bestRunStones: 0,        // 单次游玩最多消除石头数
    recent: [] as any[],     // 最近成绩
    props: { time: 2, bomb: 2, shuffle: 2 },
  };

  // ---------- 关卡运行数据 ----------
  levelIdx = 0;
  target = 60;
  timeLeft = 80;
  elapsed = 0;
  destroyedCount = 0;      // 本关已消除石头（核心目标计数）
  runStones = 0;           // 本次游玩（跨关累计）消除石头
  totalStonesInLevel = 70;
  reserve = 0;             // 尚未放出到世界的石头数
  spawnQueue = 0;          // 已预约、等待从顶部放出的石头数
  spawnAcc = 0;
  initialBatch = 38;       // 开局先放进储石槽的石头数
  spawnPerTile = 0.75;     // 每消除一格方块平均放行的石头数（按可消除格子数分摊剩余预备石头）
  createdCount = 0;        // 已创建的石头刚体节点总数（≤ MAX_ACTIVE_STONES）
  recorded = false;
  bombMode = false;
  clearedTiles = 0;

  // 棋盘：0=绿 1=橙 -1=已消除
  grid: number[] = new Array(COLS * ROWS).fill(-1);
  tileCols: any[] = new Array(COLS * ROWS).fill(null);

  // 几何布局（全部按竖屏实际像素计算，左上角为原点、y 向下）
  geo: any = {};
  stoneRadius = 6;

  // 节点
  menuRoot: Node | null = null;
  playRoot: Node | null = null;
  modalRoot: Node | null = null;
  bgGfx: Graphics | null = null;
  roomVisual: Node | null = null;
  roomGfx: Graphics | null = null;
  kingNode: Node | null = null;
  shieldNode: Node | null = null;
  boardGfx: Graphics | null = null;
  stoneLayer: Node | null = null;
  fxGfx: Graphics | null = null;
  uiGfx: Graphics | null = null;

  // 物理对象
  stones: Stone[] = [];
  pool: Stone[] = [];
  spikeSensor: any = null;
  floorSensor: any = null;
  bottomSensor: any = null;
  shieldBody: any = null;

  // 机关 / 表现状态
  roomShakeT = 0;
  kingPulseT = 0;
  kingBaseAngle = -7;

  // HUD / 文本引用
  targetLabel: any = null;
  timerLabel: any = null;
  propLabels: any[] = [];
  propCountLabels: any[] = [];
  levelPillLabels: any[] = [];
  backLabel: any = null;
  helpLabel: any = null;
  toastLabel: any = null;
  toastT = 0;

  // 点击区域（逻辑坐标：左上角为原点，y 向下）
  menuButtons: any[] = [];
  hudRects: any = {};
  propRects: any[] = [];
  modal: any = null;

  // 特效
  particles: any[] = [];
  rings: any[] = [];
  floaters: any[] = [];
  tileFx: TileFx[] = [];
  fxDirty = false;

  // 输入
  private _offDown: (() => void) | null = null;
  private _offUp: (() => void) | null = null;

  // 音效
  private _audio: any = null;
  private _lastSecShown = -1;
  private _lastKillSfx = 0;

  constructor(root: LNode) {
    this.root = root;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    const si = bridge.insets || {};
    this.sat = si.sat || 0;
    this.sab = si.sab || 0;
    try { this.soundOn = !bridge.state || bridge.state.sound !== false; } catch (e) {}
    this._loadStats();
    try {
      PhysicsSystem2D.instance.enable = true;
      PhysicsSystem2D.instance.autoSimulation = false;
    } catch (e) {}
    this._bindInput();
    this._buildMenu();
    // 场景与入口场景都准备好了，通知外层隐藏 loading
    bridge.post({ t: 'ready' });
  }

  /* ============================================================
     通用小工具
     ============================================================ */
  private _col(css: string, alpha?: number): Color {
    const c = parseColor(css);
    if (alpha != null) c.a = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    return c;
  }
  private _newNode(name: string, parent: Node | null, x?: number, yTop?: number): Node {
    const n = new Node(name);
    n.layer = UI_LAYER;
    n.addComponent(UITransform);
    if (x != null && yTop != null) n.setPosition(x, -yTop, 0);
    if (parent) parent.addChild(n);
    return n;
  }
  private _newGfx(parent: Node | null, name?: string): Graphics {
    const n = this._newNode(name || 'gfx', parent, 0, 0);
    const g = n.addComponent(Graphics);
    return g;
  }
  private _label(parent: Node, text: string, size: number, color: string, bold: boolean, cx: number, cy: number,
                 width: number, align?: string, stroke?: number, strokeColor?: string, wrap?: boolean): any {
    const n = this._newNode('lbl', parent, cx, cy);
    const ui = n.getComponent(UITransform)!;
    ui.setAnchorPoint(0.5, 0.5);
    ui.setContentSize(width, Math.ceil(size * 1.5));
    const l: any = n.addComponent(Label);
    l.useSystemFont = true;
    l.fontFamily = 'Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
    l.fontSize = size;
    l.lineHeight = Math.round(size * 1.35);
    l.color = this._col(color);
    l.isBold = !!bold;
    l.horizontalAlign = align === 'left' ? Label.HorizontalAlign.LEFT : (align === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.CENTER);
    l.verticalAlign = Label.VerticalAlign.CENTER;
    l.enableWrapText = !!wrap;
    l.overflow = wrap ? Label.Overflow.RESIZE_HEIGHT : Label.Overflow.CLAMP;
    if (stroke && stroke > 0) {
      l.enableOutline = true;
      l.outlineWidth = stroke;
      l.outlineColor = this._col(strokeColor || '#000000');
    } else {
      l.enableOutline = false;
    }
    l.string = text;
    return { node: n, label: l, ui: ui };
  }
  private _destroyNode(n: Node | null): void {
    if (!n) return;
    try { if (n.isValid) n.destroy(); } catch (e) {}
  }
  private _inRect(x: number, y: number, r: any): boolean {
    return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }
  /** 在 Graphics 上按“左上角为原点、y 向下”的坐标画圆角矩形 */
  private _rr(g: Graphics, x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, lw?: number, alpha?: number): void {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    if (fill) {
      g.fillColor = this._col(fill, alpha);
      g.roundRect(x, -(y + h), w, h, rad);
      g.fill();
    }
    if (stroke) {
      g.lineWidth = lw || 1.5;
      g.strokeColor = this._col(stroke, alpha);
      g.roundRect(x, -(y + h), w, h, rad);
      g.stroke();
    }
  }
  private _rect(g: Graphics, x: number, y: number, w: number, h: number, fill?: string, stroke?: string, lw?: number, alpha?: number): void {
    if (fill) {
      g.fillColor = this._col(fill, alpha);
      g.rect(x, -(y + h), w, h);
      g.fill();
    }
    if (stroke) {
      g.lineWidth = lw || 1.5;
      g.strokeColor = this._col(stroke, alpha);
      g.rect(x, -(y + h), w, h);
      g.stroke();
    }
  }
  private _circle(g: Graphics, cx: number, cy: number, r: number, fill?: string, stroke?: string, lw?: number, alpha?: number): void {
    if (fill) {
      g.fillColor = this._col(fill, alpha);
      g.circle(cx, -cy, r);
      g.fill();
    }
    if (stroke) {
      g.lineWidth = lw || 1.5;
      g.strokeColor = this._col(stroke, alpha);
      g.circle(cx, -cy, r);
      g.stroke();
    }
  }
  private _line(g: Graphics, x1: number, y1: number, x2: number, y2: number, color: string, lw?: number, alpha?: number): void {
    g.lineWidth = lw || 1.5;
    g.strokeColor = this._col(color, alpha);
    g.moveTo(x1, -y1);
    g.lineTo(x2, -y2);
    g.stroke();
  }
  private _clamp(v: number, a: number, b: number): number {
    return v < a ? a : (v > b ? b : v);
  }

  /* ============================================================
     本地存档（sys.localStorage）
     ============================================================ */
  private _loadStats(): void {
    try {
      const raw = sys.localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw) || {};
        if (typeof d.maxClearedLevel === 'number') this.stats.maxClearedLevel = Math.max(0, Math.min(4, Math.floor(d.maxClearedLevel)));
        if (typeof d.totalStones === 'number') this.stats.totalStones = Math.max(0, Math.floor(d.totalStones));
        if (typeof d.bestRunStones === 'number') this.stats.bestRunStones = Math.max(0, Math.floor(d.bestRunStones));
        if (Array.isArray(d.recent)) this.stats.recent = d.recent.slice(0, 8);
        if (d.props && typeof d.props === 'object') {
          ['time', 'bomb', 'shuffle'].forEach((k) => {
            const v = Number(d.props[k]);
            if (isFinite(v)) this.stats.props[k] = Math.max(0, Math.min(99, Math.floor(v)));
          });
        }
      }
    } catch (e) {}
  }
  private _saveStats(): void {
    try { sys.localStorage.setItem(STORE_KEY, JSON.stringify(this.stats)); } catch (e) {}
  }

  /* ============================================================
     音效（WebAudio 合成，离线无资源）
     ============================================================ */
  setSound(on: boolean): void { this.soundOn = !!on; }
  private _sfx(freq: number, dur: number, type?: string, vol?: number, delay?: number): void {
    if (!this.soundOn) return;
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      if (!this._audio) this._audio = new AC();
      const ac = this._audio;
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime + (delay || 0);
      const o = ac.createOscillator();
      const gn = ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      gn.gain.setValueAtTime(0.0001, t0);
      gn.gain.exponentialRampToValueAtTime(vol || 0.05, t0 + 0.012);
      gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(gn); gn.connect(ac.destination);
      o.start(t0); o.stop(t0 + dur + 0.04);
    } catch (e) {}
  }
  private _sClick(): void { this._sfx(620, 0.06, 'triangle', 0.05); }
  private _sPop(step: number): void { this._sfx(440 + Math.min(6, step) * 55, 0.09, 'square', 0.04); }
  private _sStone(): void { this._sfx(180, 0.12, 'sawtooth', 0.045); this._sfx(120, 0.16, 'triangle', 0.045, 0.03); }
  private _sShield(): void { this._sfx(760, 0.1, 'triangle', 0.05); this._sfx(1020, 0.12, 'sine', 0.04, 0.05); }
  private _sWin(): void {
    [523, 659, 784, 1046].forEach((f, i) => this._sfx(f, 0.16, 'triangle', 0.06, i * 0.11));
  }
  private _sFail(): void {
    [330, 262, 196].forEach((f, i) => this._sfx(f, 0.2, 'sawtooth', 0.05, i * 0.14));
  }
  private _soundUnlock(): void {
    try {
      if (this._audio && this._audio.state === 'suspended') this._audio.resume();
    } catch (e) {}
  }

  /* ============================================================
     输入绑定
     ============================================================ */
  private _bindInput(): void {
    this._offDown = onPointer('down', (x: number, y: number) => this._onDown(x, y));
    this._offUp = onPointer('up', () => {});
  }
  private _onDown(x: number, y: number): void {
    if (this.destroyed) return;
    this._soundUnlock();
    // 弹窗优先
    if (this.modal) {
      const bs = this.modal.buttons || [];
      for (let i = 0; i < bs.length; i++) {
        if (this._inRect(x, y, bs[i])) {
          this._sClick();
          try { bs[i].fn(); } catch (e) {}
          return;
        }
      }
      return;
    }
    if (this.view === 'menu') {
      for (let i = 0; i < this.menuButtons.length; i++) {
        if (this._inRect(x, y, this.menuButtons[i])) {
          this._sClick();
          try { this.menuButtons[i].fn(); } catch (e) {}
          return;
        }
      }
      return;
    }
    if (this.view === 'play') {
      if (this.state !== 'playing' || this.paused) return;
      const R = this.hudRects;
      if (this._inRect(x, y, R.back)) { this._sClick(); this._backToMenu(); return; }
      if (this._inRect(x, y, R.help)) { this._sClick(); this._openModal('help'); return; }
      // 道具栏
      for (let i = 0; i < this.propRects.length; i++) {
        if (this._inRect(x, y, this.propRects[i])) { this._onPropTap(this.propRects[i].key); return; }
      }
      // 棋盘
      const b = this.geo.board;
      if (x >= b.x && x <= b.x + b.size && y >= b.y && y <= b.y + b.size) {
        const col = Math.floor((x - b.x) / (b.cell + b.gap));
        const row = Math.floor((y - b.y) / (b.cell + b.gap));
        if (col >= 0 && col < COLS && row >= 0 && row < ROWS) {
          const px = b.x + col * (b.cell + b.gap);
          const py = b.y + row * (b.cell + b.gap);
          if (x <= px + b.cell && y <= py + b.cell) this._onTileTap(row * COLS + col);
        }
      }
    }
  }

  /* ============================================================
     主界面（极简：标题 / 王座国王 / 开始游戏 / 排行榜 / 玩法说明）
     ============================================================ */
  private _buildMenu(): void {
    this._closeModal();
    this._destroyNode(this.playRoot);
    this._destroyNode(this.menuRoot);
    this.playRoot = null;
    this.menuRoot = null;
    this.boardGfx = null; this.stoneLayer = null; this.fxGfx = null; this.uiGfx = null;
    this.roomVisual = null; this.roomGfx = null; this.kingNode = null; this.shieldNode = null; this.bgGfx = null;
    this.stones = []; this.pool = [];
    this.tileCols = new Array(COLS * ROWS).fill(null);
    this.particles = []; this.rings = []; this.floaters = []; this.tileFx = [];
    this.spikeSensor = null; this.floorSensor = null; this.bottomSensor = null; this.shieldBody = null;
    this.view = 'menu';
    this.state = 'idle';
    this.paused = false;
    this._syncPhysics();

    const m = this._newNode('menu', null, 0, 0);
    this.root.node.addChild(m);
    this.menuRoot = m;
    const W = this.W, H = this.H, sat = this.sat, sab = this.sab;

    const g = this._newGfx(m, 'menuBg');
    // 深色城堡背景 + 砖墙纹理
    this._rect(g, 0, 0, W, H, '#1a1028');
    this._rect(g, 0, 0, W, H * 0.5, '#241637');
    this._rect(g, 0, H * 0.5, W, H * 0.5, '#170e24');
    for (let row = 0; row < 24; row++) {
      const yy = sat + 50 + row * 44;
      if (yy > H) break;
      const off = row % 2 === 0 ? 0 : 38;
      for (let xx = -20 + off; xx < W; xx += 76) {
        g.lineWidth = 1;
        g.strokeColor = this._col('#ffffff', 0.035);
        g.rect(xx, -(yy + 42), 74, 42);
        g.stroke();
      }
    }

    const title = this._label(m, '密室出逃拯救国王', Math.min(31, W * 0.082), '#ffe9a8', true, W / 2, sat + 112, W - 24, 'center', 4, '#3a1c08');
    title.label.lineHeight = Math.round(title.label.fontSize * 1.25);
    this._label(m, '消除方块 · 放石滚落 · 救出国王', Math.min(13.5, W * 0.037), '#d9c8ff', false, W / 2, sat + 144, W - 24);

    // 按钮区（从底部往上排，适配矮屏）
    const bw = Math.min(256, W - 64);
    const bh = Math.min(52, Math.max(44, H * 0.06));
    const gap = Math.min(14, Math.max(9, H * 0.014));
    const bx = (W - bw) / 2;
    const by3 = H - sab - 34 - bh * 3 - gap * 2;
    const by2 = by3 + bh + gap;
    const by1 = by2 + bh + gap;
    const kingY = Math.max(sat + 255, (sat + 172 + by1 - 14) / 2);
    const ks = Math.max(0.5, Math.min(1.0, (by1 - 18 - (sat + 170)) / 215, (W - 60) / 240));

    this._drawKingThrone(g, W / 2, kingY, ks);

    const btnFill = (y: number, primary: boolean) => {
      if (primary) {
        this._rr(g, bx, y + 4, bw, bh, 16, '#5d3210', undefined, 0, 0.55);
        this._rr(g, bx, y, bw, bh, 16, '#ffc24a', '#8a4b0c', 2.5);
        this._rr(g, bx + 5, y + 4, bw - 10, bh * 0.42, 10, '#ffe08a', undefined, 0, 0.55);
      } else {
        this._rr(g, bx, y + 3, bw, bh, 16, '#000000', undefined, 0, 0.3);
        this._rr(g, bx, y, bw, bh, 16, '#3b2a58', '#8f79c8', 1.8);
        this._rr(g, bx + 5, y + 4, bw - 10, bh * 0.4, 10, '#ffffff', undefined, 0, 0.06);
      }
    };
    btnFill(by1, true);
    btnFill(by2, false);
    btnFill(by3, false);
    const cleared = this.stats.maxClearedLevel || 0;
    const startLv = Math.min(4, cleared + 1);
    this._label(m, '▶ 开始游戏 · 第 ' + startLv + ' 关', Math.min(19, W * 0.048), '#3a1b00', true, W / 2, by1 + bh / 2, bw - 20);
    this._label(m, '🏆 排行榜', Math.min(17, W * 0.044), '#f0e7ff', true, W / 2, by2 + bh / 2, bw - 20);
    this._label(m, '📖 玩法说明', Math.min(17, W * 0.044), '#f0e7ff', true, W / 2, by3 + bh / 2, bw - 20);

    this._label(m, cleared >= 4 ? '已全部通关 · 累计消除 ' + this.stats.totalStones + ' 块石头' : '最高通关：第 ' + cleared + ' 关 · 累计消除 ' + this.stats.totalStones + ' 块石头',
      Math.min(12, W * 0.033), '#a998c9', false, W / 2, H - sab - 14, W - 24);

    this.menuButtons = [
      { x: bx, y: by1, w: bw, h: bh, fn: () => this._startFromMenu() },
      { x: bx, y: by2, w: bw, h: bh, fn: () => this._openModal('leaderboard') },
      { x: bx, y: by3, w: bw, h: bh, fn: () => this._openModal('help') },
    ];
    this._postHud(0, '点击开始游戏，救出国王');
    this._postMeta();
  }

  private _startFromMenu(): void {
    const nextIdx = Math.min(LEVELS.length - 1, this.stats.maxClearedLevel || 0); // 0→第1关, 1→第2关 …
    this.runStones = 0;
    this._startLevel(nextIdx);
  }

  /** 主界面中间的王座国王占位图（纯 Graphics 绘制） */
  private _drawKingThrone(g: Graphics, cx: number, cy: number, s: number): void {
    const P = (lx: number, ly: number) => ({ x: cx + lx * s, y: cy + ly * s });
    this._circle(g, cx, cy + 6 * s, 96 * s, '#ffcf5e', undefined, 0, 0.07);
    this._circle(g, cx, cy + 6 * s, 70 * s, '#ffcf5e', undefined, 0, 0.08);
    const back = P(0, -34);
    this._rr(g, back.x - 44 * s, back.y - 46 * s, 88 * s, 108 * s, 16 * s, '#6b2d7a', '#f2c24d', 3 * s);
    this._rr(g, back.x - 32 * s, back.y - 34 * s, 64 * s, 82 * s, 10 * s, '#8f3fa3', '#c98bff', 1.5 * s);
    this._circle(g, back.x, back.y - 12 * s, 7 * s, '#ff5d7a', '#ffd1dc', 1.5 * s);
    this._rr(g, back.x - 56 * s, back.y + 30 * s, 24 * s, 30 * s, 6 * s, '#f2c24d', '#8a5a12', 2 * s);
    this._rr(g, back.x + 32 * s, back.y + 30 * s, 24 * s, 30 * s, 6 * s, '#f2c24d', '#8a5a12', 2 * s);
    const body = P(0, 20);
    this._rr(g, body.x - 25 * s, body.y - 16 * s, 50 * s, 56 * s, 14 * s, '#c73b3b', '#6d1818', 2 * s);
    this._rect(g, body.x - 25 * s, body.y + 14 * s, 50 * s, 7 * s, '#f2c24d');
    this._circle(g, body.x, body.y + 17.5 * s, 4 * s, '#fff0a0', '#8a5a12', 1 * s);
    this._rr(g, body.x - 27 * s, body.y - 20 * s, 54 * s, 12 * s, 6 * s, '#f2f2f2', '#b8b8b8', 1.5 * s);
    const head = P(0, -12);
    this._circle(g, head.x, head.y, 18 * s, '#f4c79c', '#8a5a3a', 2 * s);
    g.fillColor = this._col('#f7f7f7');
    g.moveTo(head.x - 13 * s, -(head.y + 5 * s));
    g.lineTo(head.x + 13 * s, -(head.y + 5 * s));
    g.lineTo(head.x + 8 * s, -(head.y + 27 * s));
    g.lineTo(head.x, -(head.y + 36 * s));
    g.lineTo(head.x - 8 * s, -(head.y + 27 * s));
    g.close(); g.fill();
    this._circle(g, head.x - 6 * s, head.y - 2 * s, 2 * s, '#2a1a1a');
    this._circle(g, head.x + 6 * s, head.y - 2 * s, 2 * s, '#2a1a1a');
    this._circle(g, head.x - 11 * s, head.y + 4 * s, 2.6 * s, '#f39b9b', undefined, 0, 0.8);
    this._circle(g, head.x + 11 * s, head.y + 4 * s, 2.6 * s, '#f39b9b', undefined, 0, 0.8);
    const crownY = head.y - 16 * s;
    g.fillColor = this._col('#ffd24d');
    g.moveTo(head.x - 17 * s, -crownY);
    g.lineTo(head.x - 18 * s, -(crownY - 18 * s));
    g.lineTo(head.x - 8 * s, -(crownY - 9 * s));
    g.lineTo(head.x, -(crownY - 22 * s));
    g.lineTo(head.x + 8 * s, -(crownY - 9 * s));
    g.lineTo(head.x + 18 * s, -(crownY - 18 * s));
    g.lineTo(head.x + 17 * s, -crownY);
    g.close(); g.fill();
    g.lineWidth = 2 * s; g.strokeColor = this._col('#8a5a12');
    g.moveTo(head.x - 17 * s, -crownY); g.lineTo(head.x - 18 * s, -(crownY - 18 * s)); g.lineTo(head.x - 8 * s, -(crownY - 9 * s)); g.lineTo(head.x, -(crownY - 22 * s)); g.lineTo(head.x + 8 * s, -(crownY - 9 * s)); g.lineTo(head.x + 18 * s, -(crownY - 18 * s)); g.lineTo(head.x + 17 * s, -crownY); g.stroke();
    this._circle(g, head.x, crownY - 10 * s, 3 * s, '#ff4d6a');
    // 右手举着的金盾
    const sh = P(42, 18);
    this._rr(g, sh.x - 13 * s, sh.y - 26 * s, 26 * s, 50 * s, 12 * s, '#f2c24d', '#8a5a12', 2.5 * s);
    this._rr(g, sh.x - 8 * s, sh.y - 19 * s, 16 * s, 36 * s, 8 * s, '#e59a2c', '#fff0a0', 1.2 * s);
    this._rect(g, sh.x - 2 * s, sh.y - 14 * s, 4 * s, 26 * s, '#fff0a0');
    this._rect(g, sh.x - 8 * s, sh.y - 4 * s, 16 * s, 4 * s, '#fff0a0');
    const step = P(0, 72);
    this._rr(g, step.x - 64 * s, step.y, 128 * s, 14 * s, 5 * s, '#5a3a78', '#c9a6ff', 1.5 * s);
    this._rr(g, step.x - 78 * s, step.y + 14 * s, 156 * s, 12 * s, 5 * s, '#452c5e', '#8f79c8', 1.5 * s);
    for (let i = 0; i < 3; i++) {
      this._circle(g, cx - (66 - i * 5) * s, cy + (58 - i * 4) * s, (9 - i) * s, '#9a9da6', '#55585f', 1.5);
      this._circle(g, cx + (66 - i * 5) * s, cy + (58 - i * 4) * s, (9 - i) * s, '#9a9da6', '#55585f', 1.5);
    }
  }

  /* ============================================================
     弹窗（帮助 / 排行榜 / 模拟广告 / 结算）
     ============================================================ */
  private _postMeta(): void {
    try {
      const back = this.modal ? 'modal' : (this.view === 'play' ? 'play' : 'menu');
      bridge.post({ t: 'meta', canPause: this.canPause(), back: back });
    } catch (e) {}
  }
  private _closeModal(): void {
    this._destroyNode(this.modalRoot);
    this.modalRoot = null;
    this.modal = null;
    this._syncPhysics();
    if (this.view === 'play') this._postMeta();
  }
  private _beginModal(type: string, dim?: number): { root: Node; g: Graphics } {
    this._closeModal();
    const root = this._newNode('modal', null, 0, 0);
    this.root.node.addChild(root);
    this.modalRoot = root;
    const g = this._newGfx(root, 'modalBg');
    this._rect(g, 0, 0, this.W, this.H, '#000000', undefined, 0, dim == null ? 0.66 : dim);
    this.modal = { type: type, buttons: [] };
    this._postMeta();
    return { root: root, g: g };
  }
  private _modalButton(root: Node, g: Graphics, label: string, x: number, y: number, w: number, h: number, primary: boolean, fn: () => void): void {
    if (primary) {
      this._rr(g, x, y + 3, w, h, 13, '#5d3210', undefined, 0, 0.5);
      this._rr(g, x, y, w, h, 13, '#ffc24a', '#8a4b0c', 2);
      this._label(root, label, 15, '#3a1b00', true, x + w / 2, y + h / 2, w - 12);
    } else {
      this._rr(g, x, y, w, h, 13, '#3b2a58', '#8f79c8', 1.6);
      this._label(root, label, 14.5, '#efe6ff', true, x + w / 2, y + h / 2, w - 12);
    }
    this.modal.buttons.push({ x: x, y: y, w: w, h: h, fn: fn });
  }

  private _openModal(type: string, data?: any): void {
    if (type === 'help') { this._modalHelp(); }
    else if (type === 'leaderboard') { this._modalLeaderboard(); }
    else if (type === 'ad') { this._modalAd(data && data.prop || 'time'); }
    else if (type === 'adplaying') { this._modalAdPlaying(data && data.prop || 'time'); }
    else if (type === 'result') { this._modalResult(data && data.win, data && data.reason); }
    this._syncPhysics();
    this._postMeta();
  }

  private _modalHelp(): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('help');
    const cw = Math.min(342, W - 32), ch = Math.min(468, H - 150);
    const cx = (W - cw) / 2, cy = Math.max(this.sat + 48, (H - ch) / 2 - 14);
    this._rr(g, cx, cy, cw, ch, 20, '#2a1c44', '#ffcf5e', 2);
    this._rr(g, cx + 8, cy + 8, cw - 16, 42, 14, '#3a2a5e', undefined, 0, 0.7);
    this._label(root, '📖 玩法说明', 19, '#ffe9a8', true, W / 2, cy + 29, cw - 30);
    const lines = [
      '① 点击 3 个及以上「上下左右相连」的同色「+」方块即可消除（白色闪白 → 旋转收缩 → 出现空洞）；',
      '② 消除后方块碰撞体关闭，同时密室震动、国王抬盾放行，一批新石头从顶部木板落下，沿右侧豁口滚落到棋盘上；',
      '③ 石头受真实重力下落、碰撞、滚动、堆叠；被消除的格子变成空洞，压在洞上的石头会掉下去；',
      '④ 石头从棋盘底部掉出，或撞上国王盾牌、落入左侧尖刺 / 机关地板，都会碎裂并计入上方「已消除石头」；',
      '⑤ 倒计时内消除够目标石头数即「完美通关」并解锁下一关；超时或石头用尽则失败，可重试；',
      '⑥ 道具：延时 +15 秒 / 炸弹（点棋盘炸掉周围 3×3）/ 换一换（重排剩余方块并保证有解）；次数用完可看「模拟广告」补充。',
      '⑦ 棋盘没有可消除组合时会自动重排，不会卡死。'
    ];
    const body = this._label(root, lines.join('\n'), 12.4, '#e4dcff', false, W / 2, cy + 58 + (ch - 136) / 2, cw - 34, 'left', 0, '', true);
    body.label.lineHeight = 20.5;
    const bw = Math.min(200, cw - 70), bh = 42;
    const bx = (W - bw) / 2, by = cy + ch - bh - 16;
    this._modalButton(root, g, '知道了', bx, by, bw, bh, true, () => this._closeModal());
  }

  private _modalLeaderboard(): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('leaderboard');
    const cw = Math.min(342, W - 32), ch = Math.min(456, H - 150);
    const cx = (W - cw) / 2, cy = Math.max(this.sat + 48, (H - ch) / 2 - 14);
    this._rr(g, cx, cy, cw, ch, 20, '#2a1c44', '#ffcf5e', 2);
    this._rr(g, cx + 8, cy + 8, cw - 16, 42, 14, '#3a2a5e', undefined, 0, 0.7);
    this._label(root, '🏆 本机排行榜', 19, '#ffe9a8', true, W / 2, cy + 29, cw - 30);
    const st = this.stats;
    const lv = st.maxClearedLevel || 0;
    const cardY = cy + 60;
    const cw2 = (cw - 30) / 2;
    this._rr(g, cx + 12, cardY, cw2, 60, 12, '#3b2b60', '#6d5a9e', 1.4);
    this._rr(g, cx + 18 + cw2, cardY, cw2, 60, 12, '#3b2b60', '#6d5a9e', 1.4);
    this._label(root, '最高通关关卡', 11.5, '#bfb2e6', false, cx + 12 + cw2 / 2, cardY + 16, cw2 - 8);
    this._label(root, lv >= 4 ? '全部通关 🎉' : (lv > 0 ? '第 ' + lv + ' 关' : '尚未通关'), 16.5, '#ffd75e', true, cx + 12 + cw2 / 2, cardY + 41, cw2 - 8);
    this._label(root, '最高累计消除石头', 11.5, '#bfb2e6', false, cx + 18 + cw2 + cw2 / 2, cardY + 16, cw2 - 8);
    this._label(root, String(st.totalStones || 0) + ' 块', 16.5, '#ffd75e', true, cx + 18 + cw2 + cw2 / 2, cardY + 41, cw2 - 8);

    const listY = cardY + 74;
    this._label(root, '最近成绩', 12.5, '#d8ccff', true, cx + 14, listY, 120, 'left');
    const rows = (st.recent || []).slice(0, 5);
    if (!rows.length) {
      this._label(root, '还没有成绩，快去救国王吧！', 13, '#a99cc9', false, W / 2, listY + 80, cw - 40);
    } else {
      rows.forEach((r: any, i: number) => {
        const ry = listY + 22 + i * 38;
        this._rr(g, cx + 12, ry, cw - 24, 33, 9, i % 2 === 0 ? '#352650' : '#302247', '#4c3d72', 1);
        const lvTxt = '第' + (r.level || 1) + '关';
        const res = r.win ? '✅ 通关' : '⏱ 未通关';
        const timeTxt = r.t ? new Date(r.t) : null;
        const dateTxt = timeTxt ? (timeTxt.getMonth() + 1) + '/' + timeTxt.getDate() + ' ' + (timeTxt.getHours() < 10 ? '0' : '') + timeTxt.getHours() + ':' + (timeTxt.getMinutes() < 10 ? '0' : '') + timeTxt.getMinutes() : '';
        this._label(root, lvTxt, 12.5, '#ffe9a8', true, cx + 42, ry + 16.5, 52, 'left');
        this._label(root, '消除 ' + (r.cleared || 0) + '/' + (r.target || 0) + ' 块', 12, '#e4dcff', false, cx + 126, ry + 16.5, 110, 'left');
        this._label(root, res, 11.5, r.win ? '#8ff0b0' : '#ffb3b3', false, cx + cw - 96, ry + 16.5, 70, 'right');
        this._label(root, dateTxt, 10, '#9b8dc0', false, cx + cw - 34, ry + 16.5, 58, 'right');
      });
    }
    const bw = Math.min(200, cw - 70), bh = 42;
    const bx = (W - bw) / 2, by = cy + ch - bh - 16;
    this._modalButton(root, g, '关闭', bx, by, bw, bh, true, () => this._closeModal());
  }

  private _modalAd(prop: string): void {
    if (this.state !== 'playing' || this.paused) return;
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('ad');
    const cw = Math.min(322, W - 40), ch = 238;
    const cx = (W - cw) / 2, cy = (H - ch) / 2 - 12;
    this._rr(g, cx, cy, cw, ch, 20, '#22183a', '#ffcf5e', 2);
    const nm = prop === 'time' ? '延时' : (prop === 'bomb' ? '炸弹' : '换一换');
    this._label(root, '📺 道具用完啦', 18, '#ffe9a8', true, W / 2, cy + 34, cw - 30);
    this._label(root, '观看一段视频广告（本地模拟，不联网）\n可补充 1 次「' + nm + '」', 13, '#d9cff5', false, W / 2, cy + 88, cw - 36).label.lineHeight = 22;
    const bw = (cw - 42) / 2 - 4, bh = 42;
    this._modalButton(root, g, '取消', cx + 16, cy + ch - bh - 16, bw, bh, false, () => this._closeModal());
    this._modalButton(root, g, '▶ 观看广告', cx + 16 + bw + 10, cy + ch - bh - 16, bw, bh, true, () => this._openModal('adplaying', { prop: prop }));
  }

  private _modalAdPlaying(prop: string): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('adplaying', 0.8);
    const cw = Math.min(310, W - 48), ch = 214;
    const cx = (W - cw) / 2, cy = (H - ch) / 2 - 12;
    this._rr(g, cx, cy, cw, ch, 20, '#171226', '#8f79c8', 2);
    this._rr(g, cx + 18, cy + 18, cw - 36, 100, 12, '#0c0916', '#3a3058', 1.5);
    this._label(root, '▶', 34, '#ffffff', true, W / 2, cy + 60, 80);
    this._label(root, '模拟广告播放中…', 14, '#d9cff5', false, W / 2, cy + 92, cw - 40);
    const barW = cw - 72, barX = cx + 36, barY = cy + 138;
    this._rr(g, barX, barY, barW, 8, 4, '#2b2344');
    this.modal = { type: 'adplaying', prop: prop, adT: 0, adMax: 1.5, buttons: [], bar: { x: barX, y: barY, w: barW, h: 8 }, barNode: null, labelNode: null };
    const barG = this._newGfx(root, 'adBar');
    this.modal.barNode = barG.node;
    this._modalAdDrawProgress();
    this.modal.labelNode = this._label(root, '广告剩余 1.5s，看完自动获得道具', 11.5, '#9f92c4', false, W / 2, cy + 168, cw - 30);
  }
  private _modalAdDrawProgress(): void {
    if (!this.modal || this.modal.type !== 'adplaying' || !this.modal.barNode) return;
    const g = this.modal.barNode.getComponent(Graphics);
    if (!g) return;
    const b = this.modal.bar;
    const k = Math.max(0, Math.min(1, this.modal.adT / this.modal.adMax));
    g.clear();
    g.fillColor = this._col('#ffd24d');
    g.roundRect(b.x, -(b.y + b.h), Math.max(8, b.w * k), b.h, 4);
    g.fill();
  }

  private _modalResult(win: boolean, reason?: string): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('result', 0.72);
    const cw = Math.min(330, W - 36), ch = win ? 330 : 292;
    const cx = (W - cw) / 2, cy = (H - ch) / 2 - 10;
    this._rr(g, cx, cy, cw, ch, 22, win ? '#2a2144' : '#2a1a2e', win ? '#ffd24d' : '#b06a6a', 2.5);
    this._label(root, win ? '🏆' : '⏰', 42, '#ffd24d', false, W / 2, cy + 38, 80);
    this._label(root, win ? '完美通关！' : '营救失败', 22, win ? '#ffe9a8' : '#ffb3b3', true, W / 2, cy + 80, cw - 40);
    if (win) {
      this._label(root, this.levelIdx >= LEVELS.length - 1 ? '你已救出国王，全部密室通关！' : '国王得救了！下一关已解锁', 13, '#d9c8ff', false, W / 2, cy + 107, cw - 40);
    } else {
      this._label(root, reason || '时间到了，国王还在密室等你…', 13, '#e2c6c6', false, W / 2, cy + 107, cw - 40);
    }
    const statY = cy + 126;
    const sw = (cw - 36) / 3;
    const items = [
      ['第 ' + (this.levelIdx + 1) + ' 关', '本关'],
      [String(this.destroyedCount) + '/' + this.target, '消除石头'],
      [String(this.runStones), '本次累计'],
    ];
    items.forEach((it, i) => {
      const sx = cx + 12 + i * (sw + 6);
      this._rr(g, sx, statY, sw, 50, 11, '#3a2d5c', '#5f4d8c', 1.2);
      this._label(root, it[0], 16, '#ffe36e', true, sx + sw / 2, statY + 17, sw - 6);
      this._label(root, it[1], 10.5, '#b9acd8', false, sx + sw / 2, statY + 37, sw - 6);
    });
    const bw = cw - 44, bh = 42;
    const bx = cx + 22;
    let by = cy + ch - 16 - bh;
    if (win) {
      const isLast = this.levelIdx >= LEVELS.length - 1;
      this._modalButton(root, g, isLast ? '🔄 再玩一次' : '下一关 ›', bx, by, bw, bh, true, () => {
        if (isLast) { this.runStones = 0; this._startLevel(this.levelIdx); }
        else this._startLevel(this.levelIdx + 1);
      });
      by -= bh + 9;
      this._modalButton(root, g, '返回主界面', bx, by, bw, bh, false, () => { this._backToMenu(); });
    } else {
      this._modalButton(root, g, '🔄 重试本关', bx, by, bw, bh, true, () => { this._startLevel(this.levelIdx); });
      by -= bh + 9;
      this._modalButton(root, g, '返回主界面', bx, by, bw, bh, false, () => { this._backToMenu(); });
    }
  }

  private _backToMenu(): void {
    this._closeModal();
    try { this._saveAndRecord(false, true); } catch (e) {}
    this._buildMenu();
  }

  /* ============================================================
     开始一关：搭建场景 + 物理机关 + 棋盘
     ============================================================ */
  private _startLevel(idx: number): void {
    idx = Math.max(0, Math.min(LEVELS.length - 1, idx));
    this._closeModal();
    this.levelIdx = idx;
    const cfg = LEVELS[idx];
    this.target = cfg.target;
    this.timeLeft = cfg.time;
    this.elapsed = 0;
    this.destroyedCount = 0;
    this.totalStonesInLevel = cfg.target + cfg.bonus;
    this.reserve = this.totalStonesInLevel;   // 预备队：一部分开局放出，其余在消除方块时成批放行
    this.spawnQueue = 0;
    this.spawnAcc = 0;
    this.createdCount = 0;
    this.recorded = false;
    this.bombMode = false;
    this.clearedTiles = 0;
    this.roomShakeT = 0;
    this.kingPulseT = 0;
    this.particles = [];
    this.rings = [];
    this.floaters = [];
    this.tileFx = [];
    this.fxDirty = false;
    this._lastSecShown = -1;
    this._lastKillSfx = 0;
    this.stones = [];
    this.pool = [];
    this.tileCols = new Array(COLS * ROWS).fill(null);
    this.spikeSensor = null;
    this.floorSensor = null;
    this.bottomSensor = null;
    this.shieldBody = null;
    this.targetLabel = null;
    this.timerLabel = null;
    this.propLabels = [];
    this.propCountLabels = [];
    this.levelPillLabels = [];
    this.backLabel = null;
    this.helpLabel = null;
    this.toastLabel = null;
    this.propRects = [];
    this._destroyNode(this.modalRoot); this.modalRoot = null; this.modal = null;

    // 清理旧关卡节点
    this._destroyNode(this.playRoot);
    this.boardGfx = null; this.stoneLayer = null; this.fxGfx = null; this.uiGfx = null;
    this.roomVisual = null; this.roomGfx = null; this.kingNode = null; this.shieldNode = null; this.bgGfx = null;
    if (this.menuRoot) this.menuRoot.active = false;
    this.view = 'play';
    this.state = 'playing';
    this.paused = false;

    this._computeGeo();
    const root = this._newNode('play', null, 0, 0);
    this.root.node.addChild(root);
    this.playRoot = root;

    try {
      PhysicsSystem2D.instance.enable = true;
      PhysicsSystem2D.instance.gravity = new Vec2(0, -1400);
      PhysicsSystem2D.instance.allowSleep = true;
      PhysicsSystem2D.instance.autoSimulation = true;
      try { (PhysicsSystem2D.instance as any).fixedTimeStep = 1 / 60; } catch (e0) {}
      try { (PhysicsSystem2D.instance as any).velocityIterations = 10; } catch (e1) {}
      try { (PhysicsSystem2D.instance as any).positionIterations = 10; } catch (e2) {}
    } catch (e) {}

    this._buildPlayGraphics(root);
    this._buildBoardState(cfg);
    // 按本关实际可消除格子数分摊剩余预备石头，保证 120/150 目标关也能把石头全部放出
    const aliveStart = Math.max(1, this._aliveIdxs().length);
    this.initialBatch = Math.min(this.totalStonesInLevel, this.geo.compact ? 30 : 38);
    this.spawnPerTile = Math.max(0.75, (this.totalStonesInLevel - this.initialBatch) / aliveStart);
    this._buildTileColliders();
    this._buildPhysics();
    this._redrawBoard();
    this._buildHud(root);
    this._drawFx();
    // 开局先往储石槽里下一批石头（录屏里国王举盾后石头从顶部倾泻而下）
    this._queueSpawn(this.initialBatch);
    this._syncPhysics();
    this._refreshHud();
    this._postMeta();
    this._sfx(520, 0.1, 'triangle', 0.05);
    this._sfx(660, 0.12, 'triangle', 0.05, 0.09);
  }

  /** 计算竖屏自适应布局（所有坐标：左上角为原点，y 向下） */
  private _computeGeo(): void {
    const W = this.W, H = this.H, sat = this.sat, sab = this.sab;
    const compact = H < 760;
    const uiTop = sat + (compact ? 48 : 54);      // 给外层顶栏（大厅/标题/暂停/音效）留出的高度
    const hudY = uiTop + 2;
    const hudH = compact ? 48 : 54;
    const propH = compact ? 42 : 48;
    const propBottom = H - sab - 8;
    const propTop = propBottom - propH;
    const roomTop = hudY + hudH + 4;
    const gap = 3;
    const maxCellW = Math.floor((W - 16 - gap * (COLS - 1)) / COLS);
    const minRoomH = compact ? 140 : 188;
    const boardBottom = propTop - 6;
    const avail = boardBottom - roomTop - 8;
    let cell = Math.floor((avail - minRoomH - gap * (ROWS - 1)) / ROWS);
    cell = Math.max(18, Math.min(36, Math.min(maxCellW, cell)));
    const boardW = cell * COLS + gap * (COLS - 1);
    const boardLeft = (W - boardW) / 2;
    const boardTop = boardBottom - boardW;
    const roomBottom = boardTop - 6;
    const roomL = 6, roomR = W - 6, roomW = roomR - roomL;
    const wallT = 6;
    const innerL = roomL + wallT, innerR = roomR - wallT, innerW = innerR - innerL;
    const roomH = Math.max(120, roomBottom - roomTop);
    const resH = Math.round(roomH * 0.40);
    const shelfT = Math.max(8, Math.round(roomH * 0.058));
    const floorT = shelfT;
    const shelfY = roomTop + resH;
    const floorY = roomBottom - floorT;
    const chuteW = Math.round(Math.min(innerW * 0.23, Math.max(44, W * 0.205)));
    const shelfRight = innerR - chuteW;
    const chamberTop = shelfY + shelfT;
    const chamberH = Math.max(30, floorY - chamberTop);
    const hazardW = Math.round(Math.min(innerW * 0.15, Math.max(30, W * 0.10)));
    const stoneR = Math.max(5.4, Math.min(8.2, W * 0.0205));
    const shieldH = Math.max(34, Math.min(66, chamberH * 0.74));
    const shieldW = Math.max(14, Math.min(22, W * 0.048));
    const shieldX = shelfRight + 2;
    const shieldCY = floorY - shieldH / 2 + 2;
    const kingX = shieldX - shieldW / 2 - 21;   // 国王紧贴盾牌左侧，像举盾站在木板右端
    const tileSize = cell - Math.max(2, gap * 0.5);

    this.geo = {
      compact: compact, uiTop: uiTop, hudY: hudY, hudH: hudH,
      propH: propH, propTop: propTop, propBottom: propBottom,
      roomL: roomL, roomR: roomR, roomW: roomW, roomTop: roomTop, roomBottom: roomBottom, roomH: roomH,
      wallT: wallT, innerL: innerL, innerR: innerR, innerW: innerW,
      resH: resH, shelfT: shelfT, floorT: floorT, shelfY: shelfY, shelfRight: shelfRight, floorY: floorY,
      chuteW: chuteW, chamberTop: chamberTop, chamberH: chamberH, hazardW: hazardW,
      stoneR: stoneR, tileSize: tileSize,
      shieldX: shieldX, shieldY: shieldCY, shieldW: shieldW, shieldH: shieldH,
      kingX: kingX,
      board: { x: boardLeft, y: boardTop, cell: cell, gap: gap, size: boardW, bottom: boardBottom },
    };
    this.stoneRadius = stoneR;
  }

  /* ============================================================
     场景美术（砖墙 / 木板 / 溜槽 / 尖刺 / 国王 / 盾牌）
     ============================================================ */
  private _drawBrick(g: Graphics, x: number, y: number, w: number, h: number, bh: number): void {
    this._rect(g, x, y, w, h, '#472a33');
    g.lineWidth = 1;
    g.strokeColor = this._col('#2b161d', 0.9);
    let row = 0;
    const bw = Math.max(30, Math.round(w / 11));
    for (let yy = y + bh; yy < y + h - 1; yy += bh, row++) {
      g.moveTo(x, -yy); g.lineTo(x + w, -yy); g.stroke();
      const off = row % 2 === 0 ? 0 : Math.round(bw * 0.5);
      for (let xx = x + off; xx < x + w - 2; xx += bw) {
        if (xx > x + 2) { g.moveTo(xx, -(yy - bh)); g.lineTo(xx, -yy); g.stroke(); }
        // 少量亮砖，避免纯平
        if ((row * 7 + Math.round(xx - x)) % 5 === 0) {
          this._rect(g, xx + 1.5, yy - bh + 1.5, bw - 3, bh - 3, '#ffffff', undefined, 0, 0.035);
        }
      }
    }
  }

  private _drawWoodPlank(g: Graphics, x: number, y: number, w: number, h: number): void {
    this._rr(g, x, y + 2.5, w, h, 4, '#2c1a0e', undefined, 0, 0.55);
    this._rr(g, x, y, w, h, 4, '#d9a15c', '#7c4a1e', 2);
    this._rr(g, x + 2, y + 1.4, w - 4, h * 0.36, 2.6, '#f0c384', undefined, 0, 0.75);
    g.lineWidth = 1.2; g.strokeColor = this._col('#a8712f', 0.7);
    const gy = y + h * 0.64;
    g.moveTo(x + 12, -gy); g.lineTo(x + w * 0.36, -(gy - 1)); g.lineTo(x + w * 0.62, -(gy + 1)); g.lineTo(x + w - 12, -gy);
    g.stroke();
    // 木节
    const kx = x + w * 0.22, ky = y + h * 0.4;
    g.strokeColor = this._col('#9c6a2e', 0.65);
    g.circle(kx, -ky, Math.max(1.6, h * 0.13)); g.stroke();
    // 两端铆钉
    this._circle(g, x + 6, y + h * 0.5, Math.max(1.4, h * 0.1), '#6f4319');
    this._circle(g, x + w - 6, y + h * 0.5, Math.max(1.4, h * 0.1), '#6f4319');
  }

  private _buildPlayGraphics(root: Node): void {
    const geo = this.geo, W = this.W, H = this.H;
    const bg = this._newGfx(root, 'playBg');
    this.bgGfx = bg;
    this._rect(bg, 0, 0, W, H, '#201325');

    // 房间视觉（整体抖动用独立节点，不影响物理碰撞体）
    const rv = this._newNode('roomVisual', root, 0, 0);
    this.roomVisual = rv;
    const g = this._newGfx(rv, 'roomGfx');
    this.roomGfx = g;
    const { roomL, roomR, roomTop, roomBottom, wallT, innerL, innerR, shelfY, shelfT, shelfRight, floorY } = geo;

    // 外框（金色木质边框）
    this._rr(g, roomL - 3, roomTop - 3, roomR - roomL + 6, roomBottom - roomTop + 6, 10, '#c58a4a', '#6b3d18', 2.4);
    this._rr(g, roomL - 1.5, roomTop - 1.5, roomR - roomL + 3, roomBottom - roomTop + 3, 8, '#e5b170', undefined, 0, 0.55);
    // 砖墙内壁
    this._drawBrick(g, innerL, roomTop, innerR - innerL, roomBottom - roomTop, Math.max(12, Math.round(geo.roomH * 0.06)));
    // 储石槽略暗
    this._rect(g, innerL, roomTop, innerR - innerL, shelfY - roomTop, '#000000', undefined, 0, 0.16);
    // 右侧竖向溜槽提示（略暗）
    this._rect(g, shelfRight, roomTop, innerR - shelfRight, geo.board.y - roomTop, '#000000', undefined, 0, 0.10);
    // 左上角金属闸条装饰
    this._rr(g, innerL + 1, roomTop + 2, 6, shelfY - roomTop - 2, 2, '#9aa2b0', '#4b525e', 1.2);
    this._rr(g, innerL + 2, roomTop + 4, 2, shelfY - roomTop - 8, 1, '#e3e9f2', undefined, 0, 0.6);

    // 顶部木板（储石槽底，右侧留出豁口）
    this._drawWoodPlank(g, innerL, shelfY, shelfRight - innerL, shelfT);
    // 底部木板（国王站立，右侧同样留出豁口）
    this._drawWoodPlank(g, innerL, floorY, shelfRight - innerL, geo.floorT);

    // 左侧尖刺（从木板下到地板，朝右）
    const spikeTop = geo.chamberTop + 3;
    const spikeBottom = floorY - 2;
    const n = 5;
    for (let i = 0; i < n; i++) {
      const sy = spikeTop + (i + 0.5) * ((spikeBottom - spikeTop) / n);
      const len = geo.hazardW * 0.78;
      const hb = Math.max(5, (spikeBottom - spikeTop) / n * 0.31);
      this._rr(g, innerL, sy - hb * 0.62, 5, hb * 1.24, 1.5, '#e0a73c', '#7a4b12', 1);
      g.fillColor = this._col('#f1ead8');
      g.moveTo(innerL + 5, -(sy - hb));
      g.lineTo(innerL + 5 + len, -sy);
      g.lineTo(innerL + 5, -(sy + hb));
      g.close(); g.fill();
      g.lineWidth = 1.2; g.strokeColor = this._col('#6a5a46');
      g.moveTo(innerL + 5, -(sy - hb)); g.lineTo(innerL + 5 + len, -sy); g.lineTo(innerL + 5, -(sy + hb)); g.stroke();
      this._line(g, innerL + 7, sy - hb * 0.35, innerL + 5 + len * 0.72, sy - 0.5, '#ffffff', 1.2, 0.7);
    }

    // 国王
    const king = this._newNode('king', rv, geo.kingX, floorY);
    this.kingNode = king;
    const kg = this._newGfx(king, 'kingG');
    this._drawKingFigure(kg);

    // 盾牌（独立节点，可倾斜抖动；物理碰撞体在 _buildPhysics 里单独建）
    const sh = this._newNode('shieldVis', rv, geo.shieldX, geo.shieldY);
    sh.angle = this.kingBaseAngle;
    this.shieldNode = sh;
    const sg = this._newGfx(sh, 'shieldG');
    this._drawShieldFigure(sg);

    // 棋盘
    const bnode = this._newNode('board', root, 0, 0);
    this.boardGfx = this._newGfx(bnode, 'boardG');

    // 石头层 / 特效层
    this.stoneLayer = this._newNode('stones', root, 0, 0);
    this.fxGfx = this._newGfx(root, 'fxG');
  }

  /** 国王（本地坐标：脚底为原点，y 向上） */
  private _drawKingFigure(g: Graphics): void {
    const geo = this.geo;
    const s = Math.max(0.72, Math.min(1.02, geo.chamberH / 116));
    const robeH = 42 * s;
    // 阴影
    this._circle(g, 0, 2, 20 * s, '#000000', undefined, 0, 0.26);
    // 长袍（紫灰色 + 金边）
    g.fillColor = this._col('#7f6aa8');
    g.roundRect(-13 * s, 0, 26 * s, robeH, 9 * s); g.fill();
    g.lineWidth = 1.6; g.strokeColor = this._col('#4a386f');
    g.roundRect(-13 * s, 0, 26 * s, robeH, 9 * s); g.stroke();
    g.fillColor = this._col('#f2c24d');
    g.roundRect(-13 * s, robeH * 0.34, 26 * s, 5 * s, 2 * s); g.fill();
    g.fillColor = this._col('#fff0a0');
    g.circle(0, robeH * 0.34 + 2.5 * s, 2.8 * s); g.fill();
    // 白毛领
    g.fillColor = this._col('#f4f4f4');
    g.roundRect(-14.5 * s, robeH - 5 * s, 29 * s, 8 * s, 4 * s); g.fill();
    // 肩饰
    g.fillColor = this._col('#e0a73c');
    g.roundRect(-13.5 * s, robeH * 0.58, 6 * s, 10 * s, 2 * s); g.fill();
    g.roundRect(7.5 * s, robeH * 0.58, 6 * s, 10 * s, 2 * s); g.fill();
    // 头
    const hy = robeH + 10 * s;
    g.fillColor = this._col('#f4c79c');
    g.circle(0, hy, 10.5 * s); g.fill();
    g.lineWidth = 1.5; g.strokeColor = this._col('#8a5a3a');
    g.circle(0, hy, 10.5 * s); g.stroke();
    // 白胡子
    g.fillColor = this._col('#f7f7f7');
    g.moveTo(-8 * s, hy - 2 * s);
    g.lineTo(8 * s, hy - 2 * s);
    g.lineTo(5 * s, hy - 12 * s);
    g.lineTo(0, hy - 19 * s);
    g.lineTo(-5 * s, hy - 12 * s);
    g.close(); g.fill();
    // 眼睛 + 眉毛
    g.fillColor = this._col('#2a1a1a');
    g.circle(-3.6 * s, hy + 1.8 * s, 1.4 * s); g.fill();
    g.circle(3.6 * s, hy + 1.8 * s, 1.4 * s); g.fill();
    g.lineWidth = 1.4 * s; g.strokeColor = this._col('#5a3a24');
    g.moveTo(-6 * s, hy + 4.4 * s); g.lineTo(-2 * s, hy + 3.6 * s); g.stroke();
    g.moveTo(6 * s, hy + 4.4 * s); g.lineTo(2 * s, hy + 3.6 * s); g.stroke();
    // 皇冠
    const cy = hy + 8.2 * s;
    g.fillColor = this._col('#ffd24d');
    g.moveTo(-10 * s, cy); g.lineTo(-11 * s, cy + 13 * s); g.lineTo(-4.5 * s, cy + 7 * s); g.lineTo(0, cy + 16 * s);
    g.lineTo(4.5 * s, cy + 7 * s); g.lineTo(11 * s, cy + 13 * s); g.lineTo(10 * s, cy); g.close(); g.fill();
    g.lineWidth = 1.4 * s; g.strokeColor = this._col('#8a5a12');
    g.moveTo(-10 * s, cy); g.lineTo(-11 * s, cy + 13 * s); g.lineTo(-4.5 * s, cy + 7 * s); g.lineTo(0, cy + 16 * s);
    g.lineTo(4.5 * s, cy + 7 * s); g.lineTo(11 * s, cy + 13 * s); g.lineTo(10 * s, cy); g.stroke();
    g.fillColor = this._col('#ff4d6a');
    g.circle(0, cy + 4 * s, 2 * s); g.fill();
    // 左臂
    g.fillColor = this._col('#7f6aa8');
    g.roundRect(-19 * s, robeH * 0.5, 8 * s, 15 * s, 4 * s); g.fill();
    g.fillColor = this._col('#f4c79c');
    g.circle(-17 * s, robeH * 0.48, 3.4 * s); g.fill();
  }

  /** 金盾（本地坐标：中心为原点） */
  private _drawShieldFigure(g: Graphics): void {
    const h = this.geo.shieldH;
    const w = Math.max(16, this.geo.shieldW + 6);
    this._rr(g, -w / 2, -h / 2, w, h, 7, '#8a5a12');
    this._rr(g, -w / 2 + 1.2, -h / 2 + 1.2, w - 2.4, h - 2.4, 6, '#f2c24d', '#8a5a12', 1.6);
    this._rr(g, -w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 4.5, '#e39a2e', '#fff0a0', 1.2);
    this._rect(g, -1.8, -h / 2 + 7, 3.6, h - 14, '#fff0a0');
    this._rect(g, -w / 2 + 4.6, -2.2, w - 9.2, 4.4, '#fff0a0');
    this._circle(g, 0, 0, 3.4, '#ff5d7a', '#ffe1e8', 1);
    this._rr(g, -w / 2 + 4, -h / 2 + 4, w - 8, h * 0.16, 4, '#ffffff', undefined, 0, 0.25);
  }

  /* ============================================================
     物理世界搭建（静态碰撞体 / 棋盘碰撞体 / 传感器 / 盾牌）
     ============================================================ */
  private _addStaticBox(cx: number, cy: number, w: number, h: number, opt?: any): any {
    opt = opt || {};
    const parent = opt.parent || this.playRoot!;
    const n = new Node('static_' + (opt.name || 'box'));
    n.layer = UI_LAYER;
    n.setPosition(cx, -cy, 0);
    if (opt.angle) n.angle = opt.angle;
    parent.addChild(n);
    const rb: any = n.addComponent(RigidBody2D);
    rb.type = ERigidBody2DType.Static;
    rb.enabledContactListener = !!opt.contact;
    const col: any = n.addComponent(BoxCollider2D);
    col.size = new Size(w, h);
    col.offset = new Vec2(0, 0);
    col.friction = opt.friction == null ? 0.15 : opt.friction;
    col.restitution = opt.restitution == null ? 0.05 : opt.restitution;
    col.sensor = !!opt.sensor;
    try { if (col.apply) col.apply(); } catch (e) {}
    if (opt.contact && opt.onContact) {
      try { col.on(Contact2DType.BEGIN_CONTACT, opt.onContact, this); } catch (e2) {}
    }
    return { node: n, body: rb, collider: col };
  }

  private _buildPhysics(): void {
    const geo = this.geo;
    const { roomL, roomR, roomTop, roomBottom, wallT, innerL, innerR, shelfY, shelfT, shelfRight, floorY, floorT } = geo;
    const bottomY = geo.board.bottom;

    // 左右厚墙（一直包到棋盘底部，防止石头从棋盘两侧漏出）+ 顶棚
    this._addStaticBox(roomL + wallT / 2 - 3, (roomTop + bottomY + 30) / 2, wallT + 8, bottomY + 40 - roomTop, { name: 'wallL', friction: 0.12, restitution: 0.05 });
    this._addStaticBox(roomR - wallT / 2 + 3, (roomTop + bottomY + 30) / 2, wallT + 8, bottomY + 40 - roomTop, { name: 'wallR', friction: 0.12, restitution: 0.05 });
    this._addStaticBox(this.W / 2, roomTop - 5, innerR - innerL + 40, 12, { name: 'ceil', friction: 0.12, restitution: 0.04 });

    // 顶部木板（储石槽底，右侧到 shelfRight 为止，右边就是竖向溜槽）
    this._addStaticBox((innerL + shelfRight) / 2, shelfY + shelfT / 2, shelfRight - innerL, shelfT + 2, { name: 'shelf', friction: 0.2, restitution: 0.03 });
    // 底部木板（国王站立）
    this._addStaticBox((innerL + shelfRight) / 2, floorY + floorT / 2, shelfRight - innerL, floorT, { name: 'floor', friction: 0.16, restitution: 0.03 });

    // 左侧尖刺传感器（空中区域）
    const spike = this._addStaticBox(innerL + geo.hazardW / 2, (geo.chamberTop + floorY) / 2, geo.hazardW, Math.max(10, floorY - geo.chamberTop), {
      name: 'spikeSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });
    this.spikeSensor = spike;

    // 机关地板传感器（石头掉到国王所在木板附近即碎）
    const fl = this._addStaticBox((innerL + shelfRight - 4) / 2, floorY - 5, Math.max(8, shelfRight - 4 - innerL), 10, {
      name: 'floorSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });
    this.floorSensor = fl;

    // 国王盾牌（实体碰撞体，石头撞上即碎裂并计数）
    const shield = this._addStaticBox(geo.shieldX, geo.shieldY, geo.shieldW, geo.shieldH, {
      name: 'shield', angle: this.kingBaseAngle, friction: 0.05, restitution: 0.2, contact: true, onContact: this._onHazardContact
    });
    this.shieldBody = shield;

    // 国王身体传感器（弹到国王身上的石头同样销毁计数，避免石头从国王身上穿过）
    this._addStaticBox(geo.kingX, geo.floorY - 44, 46, 88, {
      name: 'kingSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });

    // 棋盘底部出口传感器（石头从棋盘底部掉出即计数；做厚一点防止高速穿透）
    const bt = this._addStaticBox(this.W / 2, bottomY + 20, this.W - 4, 48, {
      name: 'bottomSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });
    this.bottomSensor = bt;
  }

  /** 给每个存活方块建静态碰撞体（石头会压在方块上，方块消除后关闭） */
  private _buildTileColliders(): void {
    const geo = this.geo, b = geo.board;
    const boxNode = this._newNode('tilePhys', this.playRoot, 0, 0);
    this.tileCols = new Array(COLS * ROWS).fill(null);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = r * COLS + c;
        if (this.grid[idx] < 0) continue;
        const p = this._cellCenter(idx);
        const n = new Node('tile_' + idx);
        n.layer = UI_LAYER;
        n.setPosition(p.x, -p.y, 0);
        boxNode.addChild(n);
        const rb: any = n.addComponent(RigidBody2D);
        rb.type = ERigidBody2DType.Static;
        const col: any = n.addComponent(BoxCollider2D);
        col.size = new Size(geo.tileSize, geo.tileSize);
        col.offset = new Vec2(0, 0);
        col.friction = 0.14;
        col.restitution = 0.02;
        try { if (col.apply) col.apply(); } catch (e) {}
        this.tileCols[idx] = col;
      }
    }
  }

  /** 接触回调：只标记，真正的销毁回收放到 update 里做（避免物理 step 锁世界时删刚体） */
  private _onHazardContact(self: Collider2D, other: Collider2D): void {
    if (!other || !other.node) return;
    const st: any = (other.node as any).__stone;
    if (!st || !st.inWorld || st.pendingKill) return;
    st.pendingKill = true;
    st.killBy = self && self.node ? self.node.name : '';
  }

  /* ============================================================
     石头：对象池 + 刚体
     ============================================================ */
  private _createStone(): Stone {
    const r = this.stoneRadius;
    const n = new Node('stone');
    n.layer = UI_LAYER;
    const g = n.addComponent(Graphics);
    const seed = Math.floor(Math.random() * 1000);
    this._drawStone(g, r, seed);

    const rb: any = n.addComponent(RigidBody2D);
    rb.type = ERigidBody2DType.Dynamic;
    rb.gravityScale = 1;
    rb.linearDamping = 0.12;
    rb.angularDamping = 0.55;
    rb.fixedRotation = false;
    rb.bullet = false;
    rb.allowSleep = true;
    rb.enabledContactListener = true;

    const col: any = n.addComponent(CircleCollider2D);
    col.radius = r * 0.94;
    col.offset = new Vec2(0, 0);
    col.friction = 0.3;
    col.restitution = 0.08;
    col.density = 1;
    try { if (col.apply) col.apply(); } catch (e) {}

    n.active = false;
    this.stoneLayer!.addChild(n);
    const st: Stone = { node: n, body: rb, col: col, r: r, seed: seed, inWorld: false, pendingKill: false, killBy: '' };
    (n as any).__stone = st;
    return st;
  }

  private _drawStone(g: Graphics, r: number, seed: number): void {
    const n = 9;
    const pts: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      const rad = r * (0.86 + 0.09 * Math.sin(seed * 1.37 + i * 2.1));
      pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    g.fillColor = this._col('#8d909b');
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.close(); g.fill();
    g.lineWidth = Math.max(1.1, r * 0.2); g.strokeColor = this._col('#44474f');
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.close(); g.stroke();
    // 高光 + 暗部
    g.fillColor = this._col('#c6cad4', 0.85);
    g.circle(-r * 0.28, r * 0.3, r * 0.34); g.fill();
    g.fillColor = this._col('#6c6f79', 0.7);
    g.circle(r * 0.33, -r * 0.33, r * 0.26); g.fill();
    // 橙色裂纹（跟录屏里的石头一致）
    g.lineWidth = Math.max(0.9, r * 0.13); g.strokeColor = this._col('#e08a3c', 0.95);
    g.moveTo(r * 0.08, r * 0.62); g.lineTo(r * 0.26, r * 0.14); g.lineTo(r * 0.04, -r * 0.16); g.lineTo(r * 0.22, -r * 0.52); g.stroke();
    if (seed % 2 === 0) { g.moveTo(-r * 0.52, -r * 0.12); g.lineTo(-r * 0.22, -r * 0.34); g.stroke(); }
  }

  /** 机关震动：给储石槽里的石头一个向右的推力，让它们往木板右端的溜槽滚动（消除方块 / 棋盘清空时调用） */
  private _nudgeShelfStones(strong: boolean): void {
    const geo = this.geo;
    for (let i = 0; i < this.stones.length; i++) {
      const st = this.stones[i];
      if (!st || !st.inWorld || st.pendingKill) continue;
      const pos = st.node.position;
      const sy = -pos.y;
      if (pos.x < geo.shelfRight - 2 && sy < geo.shelfY + 6 && sy > geo.roomTop - 2) {
        try {
          const b = st.body;
          const lv = b.linearVelocity;
          // 物理速度单位为米/秒：界面按像素/秒设计，需除以 32 换算
          const curVxPx = lv ? lv.x * PHYSICS_PTM : 0;
          const targetVxPx = strong ? 560 : (430 + Math.random() * 50);
          if (curVxPx < targetVxPx) {
            b.linearVelocity = new Vec2(targetVxPx / PHYSICS_PTM, lv ? lv.y : 0);
            if (b.wakeUp) b.wakeUp();
          }
        } catch (e) {}
      }
    }
  }

  private _queueSpawn(n: number): void {
    const take = Math.max(0, Math.min(Math.floor(n), this.reserve));
    if (take <= 0) return;
    this.reserve -= take;
    this.spawnQueue += take;
  }

  private _spawnOneFromTop(): boolean {
    const geo = this.geo, r = this.stoneRadius;
    let st: Stone | null = this.pool.length ? (this.pool.pop() as Stone) : null;
    if (!st) {
      if (this.createdCount >= MAX_ACTIVE_STONES) return false;
      st = this._createStone();
      this.createdCount++;
    }
    const x1 = geo.innerL + r + 3, x2 = geo.shelfRight - r - 3;
    const x = x1 + Math.random() * Math.max(1, x2 - x1);
    const y = geo.roomTop + r + 1 + Math.random() * 5;
    st.pendingKill = false;
    st.killBy = '';
    st.inWorld = true;
    try {
      st.node.setPosition(x, -y, 0);
      st.node.angle = Math.random() * 360;
      st.node.active = true;
      const b = st.body;
      b.linearVelocity = new Vec2(((Math.random() - 0.5) * 26) / PHYSICS_PTM, 0);
      b.angularVelocity = (Math.random() - 0.5) * 6;
      if (b.wakeUp) b.wakeUp();
    } catch (e) {}
    this.stones.push(st);
    return true;
  }

  private _recycleStone(st: Stone): void {
    st.inWorld = false;
    st.pendingKill = false;
    try { st.node.active = false; } catch (e) {}
    this.pool.push(st);
  }

  /* ============================================================
     棋盘 10×10
     ============================================================ */
  private _aliveIdxs(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.grid.length; i++) if (this.grid[i] >= 0) out.push(i);
    return out;
  }
  private _buildBoardState(cfg: any): void {
    const holes = cfg && cfg.holes ? cfg.holes : 0;
    for (let attempt = 0; attempt < 60; attempt++) {
      this.grid = new Array(COLS * ROWS);
      for (let i = 0; i < COLS * ROWS; i++) this.grid[i] = Math.random() < 0.5 ? 0 : 1;
      // 预挖空洞（高关卡的布局变化）
      let h = 0, guard = 0;
      while (h < holes && guard++ < 300) {
        const idx = Math.floor(Math.random() * COLS * ROWS);
        if (this.grid[idx] >= 0) { this.grid[idx] = -1; h++; }
      }
      let alive = 0;
      for (let i = 0; i < this.grid.length; i++) if (this.grid[i] >= 0) alive++;
      if (alive >= 50 && this._hasAnyGroup()) return;
    }
    // 兜底：保证一定存在三连
    this.grid = new Array(COLS * ROWS);
    for (let i = 0; i < COLS * ROWS; i++) this.grid[i] = i % 2;
    this.grid[0] = this.grid[1] = this.grid[COLS] = 0;
    if (!this._hasAnyGroup()) { this.grid[0] = this.grid[1] = this.grid[2] = 0; }
  }
  private _cellCenter(idx: number): { x: number; y: number } {
    const b = this.geo.board;
    const r = Math.floor(idx / COLS), c = idx % COLS;
    return { x: b.x + c * (b.cell + b.gap) + b.cell / 2, y: b.y + r * (b.cell + b.gap) + b.cell / 2 };
  }
  private _groupAt(idx: number): number[] {
    const color = this.grid[idx];
    if (color < 0) return [];
    const seen: any = {};
    const out: number[] = [];
    const stack = [idx];
    seen[idx] = true;
    while (stack.length) {
      const cur = stack.pop() as number;
      out.push(cur);
      const r = Math.floor(cur / COLS), c = cur % COLS;
      const nb: number[] = [];
      if (r > 0) nb.push(cur - COLS);
      if (r < ROWS - 1) nb.push(cur + COLS);
      if (c > 0) nb.push(cur - 1);
      if (c < COLS - 1) nb.push(cur + 1);
      for (let i = 0; i < nb.length; i++) {
        const n = nb[i];
        if (!seen[n] && this.grid[n] === color) { seen[n] = true; stack.push(n); }
      }
    }
    return out;
  }
  private _hasAnyGroup(): boolean {
    const seen: any = {};
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] < 0 || seen[i]) continue;
      const g = this._groupAt(i);
      for (let j = 0; j < g.length; j++) seen[g[j]] = true;
      if (g.length >= MIN_GROUP) return true;
    }
    return false;
  }
  private _shuffleRemaining(): boolean {
    const idxs = this._aliveIdxs();
    if (idxs.length < MIN_GROUP) return false;
    for (let attempt = 0; attempt < 120; attempt++) {
      const colors = idxs.map((i) => this.grid[i]);
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = colors[i]; colors[i] = colors[j]; colors[j] = t;
      }
      for (let k = 0; k < idxs.length; k++) this.grid[idxs[k]] = colors[k];
      if (this._hasAnyGroup()) return true;
    }
    // 保底：找一组相邻三连改成同色
    for (let i = 0; i < idxs.length; i++) {
      const idx = idxs[i];
      const c = idx % COLS, r = Math.floor(idx / COLS);
      if (c < COLS - 2 && this.grid[idx + 1] >= 0 && this.grid[idx + 2] >= 0) {
        const v = this.grid[idx]; this.grid[idx + 1] = v; this.grid[idx + 2] = v; return true;
      }
      if (r < ROWS - 2 && this.grid[idx + COLS] >= 0 && this.grid[idx + COLS * 2] >= 0) {
        const v = this.grid[idx]; this.grid[idx + COLS] = v; this.grid[idx + COLS * 2] = v; return true;
      }
    }
    return this._hasAnyGroup();
  }

  private _redrawBoard(): void {
    if (!this.boardGfx) return;
    const g = this.boardGfx;
    const b = this.geo.board;
    const cell = b.cell, gap = b.gap;
    g.clear();
    // 棋盘外框（木头 + 金边）
    this._rr(g, b.x - 5, b.y - 5, b.size + 10, b.size + 10, 12, this.bombMode ? '#5a3420' : '#c58a4a', this.bombMode ? '#ffb04a' : '#7c4a1e', this.bombMode ? 2.6 : 2.2);
    this._rr(g, b.x - 3, b.y - 3, b.size + 6, b.size + 6, 9, '#3a232b');
    // 空洞处露出砖墙
    g.lineWidth = 1;
    g.strokeColor = this._col('#24131b', 0.85);
    const bh = Math.max(11, Math.round(cell * 0.42));
    let row = 0;
    for (let yy = b.y + bh; yy < b.y + b.size; yy += bh, row++) {
      g.moveTo(b.x - 2, -yy); g.lineTo(b.x + b.size + 2, -yy); g.stroke();
      const step = Math.max(28, cell * 1.25);
      for (let xx = b.x + (row % 2 === 0 ? 0 : step / 2); xx < b.x + b.size; xx += step) {
        g.moveTo(xx, -(yy - bh)); g.lineTo(xx, -yy); g.stroke();
      }
    }
    const radius = cell * 0.40;
    const plusLen = cell * 0.42;
    const plusTh = Math.max(2.4, cell * 0.13);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const idx = r * COLS + c;
        const val = this.grid[idx];
        if (val < 0) continue;
        const x = b.x + c * (cell + gap);
        const y = b.y + r * (cell + gap);
        // 灰蓝色方块底座（下沿深色 + 高光）
        this._rr(g, x, y + 1.6, cell, cell, 6, '#6c819e', undefined, 0, 0.9);
        this._rr(g, x, y, cell, cell, 6, '#b9c8db', '#7d92ad', 1.4);
        this._rr(g, x + 2, y + 2, cell - 4, cell * 0.36, 4, '#ffffff', undefined, 0, 0.24);
        const cx = x + cell / 2, cy = y + cell / 2;
        const isGreen = val === 0;
        const fill = isGreen ? '#58c84a' : '#f08a3c';
        const dark = isGreen ? '#2f8a2e' : '#a9521c';
        this._circle(g, cx, cy, radius, fill, dark, Math.max(1.4, cell * 0.055));
        this._circle(g, cx - radius * 0.25, cy - radius * 0.3, radius * 0.42, '#ffffff', undefined, 0, 0.22);
        const pcol = isGreen ? '#f4fff0' : '#fff7ec';
        this._rr(g, cx - plusLen / 2, cy - plusTh / 2, plusLen, plusTh, plusTh / 2, pcol);
        this._rr(g, cx - plusTh / 2, cy - plusLen / 2, plusTh, plusLen, plusTh / 2, pcol);
      }
    }
  }

  private _onTileTap(idx: number): void {
    if (this.state !== 'playing' || this.paused || this.modal) return;
    const val = this.grid[idx];
    if (val < 0) return;
    this._soundUnlock();
    if (this.bombMode) {
      this.bombMode = false;
      this._explodeAt(idx);
      this._drawUi();
      this._refreshPropLabels();
      return;
    }
    const group = this._groupAt(idx);
    if (group.length < MIN_GROUP) {
      const p = this._cellCenter(idx);
      this._addRing(p.x, p.y, this.geo.board.cell * 0.42, '#ffffff', 0.25);
      this._toast('至少连接 ' + MIN_GROUP + ' 个同色方块才能消除');
      this._sfx(220, 0.07, 'square', 0.03);
      return;
    }
    this._clearTiles(group);
  }

  /** 消除一组方块（或炸弹 3×3）：闪白/旋转收缩/粒子 + 震动 + 放石头 + 空洞 */
  private _clearTiles(indices: number[]): number {
    if (!indices.length || this.state !== 'playing') return 0;
    this._soundUnlock();
    const cell = this.geo.board.cell;
    let sx = 0, sy = 0;
    let cleared = 0;
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (idx < 0 || idx >= COLS * ROWS) continue;
      const val = this.grid[idx];
      if (val == null || val < 0) continue;
      this.grid[idx] = -1;
      const tc = this.tileCols[idx];
      if (tc) { try { tc.enabled = false; } catch (e) {} }
      const p = this._cellCenter(idx);
      sx += p.x; sy += p.y;
      const col = val === 0 ? '#5fd24f' : '#ff9a4a';
      // 消除动画：白闪 → 旋转收缩的灰色圆环（对应录屏里的“旋转圆槽”）→ 空洞
      this.tileFx.push({ x: p.x, y: p.y, size: cell, color: col, t: -Math.min(0.08, cleared * 0.006), dur: 0.34 });
      for (let k = 0; k < 5; k++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 60 + Math.random() * 150;
        this.particles.push({
          x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70, ay: 480,
          r: 1.7 + Math.random() * cell * 0.07, life: 0.28 + Math.random() * 0.2, max: 0.48,
          color: k % 3 === 0 ? '#ffffff' : col, square: false
        });
      }
      cleared++;
    }
    if (!cleared) return 0;
    this.clearedTiles += cleared;
    sx /= cleared; sy /= cleared;
    // 反馈：飘字 + 密室震动 + 国王抬盾 + 放行一批石头
    this._addFloater('+' + cleared + ' 方块', sx, Math.max(this.geo.board.y + 12, sy - cell * 0.5), '#fff3b0', 15);
    this._addFloater('机关震动 · 放石头！', this.W / 2, this.geo.shelfY - 10, '#ffd28a', 12.5);
    this._addRing(this.W / 2, this.geo.shelfY + this.geo.shelfT / 2, this.geo.roomW * 0.34, '#ffd28a', 0.3);
    this.roomShakeT = Math.max(this.roomShakeT, 0.2);
    this.kingPulseT = Math.max(this.kingPulseT, 0.36);
    this._queueSpawn(Math.max(2, Math.round(cleared * this.spawnPerTile)));
    this._nudgeShelfStones(false);   // 机关震动：储石槽里的石头被震向右端豁口
    this._sPop(cleared);
    this._sStone();

    // 不死局：没有可消除组合时自动重排；剩下 1~2 块收尾清掉
    if (!this._hasAnyGroup()) {
      const left = this._aliveIdxs();
      if (left.length > 0 && left.length < MIN_GROUP) {
        for (let i = 0; i < left.length; i++) {
          const idx = left[i];
          this.grid[idx] = -1;
          const tc = this.tileCols[idx];
          if (tc) { try { tc.enabled = false; } catch (e) {} }
          const p = this._cellCenter(idx);
          this.tileFx.push({ x: p.x, y: p.y, size: cell, color: '#c9d4e6', t: 0, dur: 0.3 });
        }
        this._queueSpawn(Math.max(2, Math.round(left.length * this.spawnPerTile)));
        this._toast('收尾方块已清理');
      } else if (left.length >= MIN_GROUP) {
        this._shuffleRemaining();
        this._toast('没有可消除组合，已自动重排');
      }
    }
    this._redrawBoard();
    this._refreshHud();
    return cleared;
  }

  private _explodeAt(centerIdx: number): void {
    const r0 = Math.floor(centerIdx / COLS), c0 = centerIdx % COLS;
    const idxs: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r0 + dr, cc = c0 + dc;
        if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) continue;
        const idx = rr * COLS + cc;
        if (this.grid[idx] >= 0) idxs.push(idx);
      }
    }
    const p = this._cellCenter(centerIdx);
    for (let k = 0; k < 24; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 90 + Math.random() * 260;
      this.particles.push({
        x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70, ay: 480,
        r: 2.5 + Math.random() * 4.5, life: 0.35 + Math.random() * 0.3, max: 0.65,
        color: k % 3 === 0 ? '#fff2a8' : (k % 3 === 1 ? '#ff9b45' : '#ff5d4a'), square: false
      });
    }
    this._addRing(p.x, p.y, this.geo.board.cell * 2.2, '#ffb04a', 0.32);
    this._addFloater('💥 炸弹 3×3', p.x, p.y - 12, '#ffd28a', 15);
    this._sfx(120, 0.2, 'sawtooth', 0.07);
    this._sfx(70, 0.26, 'triangle', 0.06, 0.04);
    this._clearTiles(idxs);
    this.roomShakeT = Math.max(this.roomShakeT, 0.3);
  }

  /* ============================================================
     道具：延时 / 炸弹 / 换一换（本地次数 + 模拟广告）
     ============================================================ */
  private _onPropTap(key: string): void {
    if (this.state !== 'playing' || this.paused) return;
    this._soundUnlock();
    const n = this.stats.props[key] || 0;
    if (n <= 0) {
      this._sClick();
      this._openModal('ad', { prop: key });
      return;
    }
    this.stats.props[key] = n - 1;
    this._saveStats();
    this._activateProp(key);
  }
  private _activateProp(key: string): void {
    if (this.state !== 'playing') return;
    if (key === 'time') {
      this.timeLeft = Math.min(999, this.timeLeft + 15);
      this._lastSecShown = -1;
      this._addFloater('⏳ +15 秒', this.W / 2, this.geo.roomTop + 22, '#9dffb0', 18);
      this._addRing(this.W / 2, this.geo.hudY + this.geo.hudH - 14, 26, '#9dffb0', 0.3);
      this._sfx(520, 0.1, 'sine', 0.05); this._sfx(780, 0.14, 'sine', 0.05, 0.08);
      this._refreshHud();
    } else if (key === 'bomb') {
      this.bombMode = true;
      this._redrawBoard();
      this._toast('炸弹已就绪：点棋盘任意位置炸掉周围 3×3');
      this._sfx(300, 0.1, 'square', 0.04);
    } else if (key === 'shuffle') {
      this._shuffleRemaining();
      this._redrawBoard();
      this._toast('已重排剩余方块，保证有可消除组合');
      this._sfx(600, 0.09, 'triangle', 0.05); this._sfx(760, 0.1, 'triangle', 0.05, 0.07);
    }
    this._drawUi();
    this._refreshPropLabels();
  }
  private _onAdDone(): void {
    const m = this.modal;
    if (!m || m.type !== 'adplaying') return;
    const key = m.prop || 'time';
    this.stats.props[key] = Math.min(99, (this.stats.props[key] || 0) + 1);
    this._saveStats();
    this._closeModal();
    this._toast('已获得「' + (key === 'time' ? '延时' : (key === 'bomb' ? '炸弹' : '换一换')) + '」×1');
    this._sfx(880, 0.1, 'sine', 0.05);
    this._onPropTap(key); // 自动使用刚领到的道具
  }

  /* ============================================================
     HUD：道具栏 + 顶部（返回 / 关卡进度 1-2-3-4 / 目标进度条 / 倒计时 / 帮助）
     ============================================================ */
  private _buildHud(root: Node): void {
    const geo = this.geo, W = this.W;
    this.uiGfx = this._newGfx(root, 'uiGfx');

    const row1Y = geo.hudY + 2;
    const pillH = geo.compact ? 19 : 21;
    const row2Y = row1Y + pillH + 4;
    const row2H = geo.compact ? 19 : 21;
    const pillsW = 4 * 24 + 3 * 5;
    const px0 = (W - pillsW) / 2;

    this.hudRects = {
      back: { x: 7, y: row1Y, w: 62, h: pillH + 2 },
      help: { x: W - 32, y: row1Y, w: 25, h: pillH + 2 },
      target: { x: 7, y: row2Y, w: W - 74, h: row2H },
    };
    this.levelPillLabels = [];
    for (let i = 0; i < 4; i++) {
      const cx = px0 + i * 29 + 12;
      this.levelPillLabels.push(this._label(root, String(i + 1), 12, '#ffffff', true, cx, row1Y + pillH / 2 + 1, 24));
    }
    const tr = this.hudRects.target;
    this.targetLabel = this._label(root, '', geo.compact ? 11.8 : 13, '#ffffff', true, tr.x + tr.w / 2, tr.y + tr.h / 2, tr.w - 8, 'center', 2.5, '#2a1308');
    this.timerLabel = this._label(root, '', geo.compact ? 11.8 : 13, '#ffe08a', true, W - 33, tr.y + tr.h / 2, 58, 'center', 2.5, '#2a1308');
    const bk = this.hudRects.back, hp = this.hudRects.help;
    this.backLabel = this._label(root, '‹ 主界面', geo.compact ? 10.5 : 11.5, '#ffe9c4', true, bk.x + bk.w / 2, bk.y + bk.h / 2 + 1, bk.w - 4);
    this.helpLabel = this._label(root, '?', 14.5, '#ffffff', true, hp.x + hp.w / 2, hp.y + hp.h / 2 + 1, hp.w - 4);

    // 道具按钮文本
    const keys = ['time', 'bomb', 'shuffle'];
    const names = ['⏳ 延时', '💣 炸弹', '🔄 换一换'];
    this.propLabels = [];
    this.propCountLabels = [];
    this.propRects = [];
    const pl = 10, pr = W - 10, pg = 8;
    const pw = (pr - pl - pg * 2) / 3;
    for (let i = 0; i < 3; i++) {
      const x = pl + i * (pw + pg);
      const y = geo.propTop;
      this.propRects.push({ key: keys[i], x: x, y: y, w: pw, h: geo.propH });
      this.propLabels.push(this._label(root, names[i], geo.compact ? 13 : 14.5, '#ffffff', true, x + pw / 2 - 6, y + geo.propH / 2 - 1, pw - 20));
      this.propCountLabels.push(this._label(root, '', 10.5, '#ffe36e', true, x + pw - 30, y + 10, 46, 'right', 2, '#1a0d00'));
    }
    // 临时提示文本（放在密室中央偏上）
    this.toastLabel = this._label(root, '', 12.5, '#fff4c2', true, W / 2, geo.roomTop + geo.roomH * 0.56, W - 36, 'center', 3, '#2a0d00');
    this.toastLabel.node.active = false;

    this._drawUi();
    this._refreshPropLabels();
  }

  private _drawUi(): void {
    const g = this.uiGfx;
    if (!g || this.view !== 'play') return;
    const geo = this.geo, W = this.W;
    g.clear();
    const row1Y = geo.hudY + 2;
    const pillH = geo.compact ? 19 : 21;
    const row2Y = row1Y + pillH + 4;
    const row2H = geo.compact ? 19 : 21;

    // 顶部 HUD 底板
    this._rr(g, 4, geo.hudY - 1, W - 8, geo.hudH + 2, 12, '#120b20', '#4a3350', 1.3, 0.9);

    // 返回 / 帮助 按钮
    const back = this.hudRects.back, help = this.hudRects.help;
    this._rr(g, back.x, back.y, back.w, back.h, 8, '#4a2f3f', '#f0b45a', 1.5);
    this._rr(g, help.x, help.y, help.w, help.h, 9, '#3b6ed6', '#bcd6ff', 1.5);
    if (this.backLabel) this.backLabel.label.string = '‹ 主界面';
    if (this.helpLabel) this.helpLabel.label.string = '?';

    // 关卡进度 1-2-3-4
    const pillsW = 4 * 24 + 3 * 5;
    const px0 = (W - pillsW) / 2;
    for (let i = 0; i < 4; i++) {
      const x = px0 + i * 29;
      const isCur = i === this.levelIdx;
      const isDone = i < this.levelIdx;
      const fill = isCur ? '#ffcf4d' : (isDone ? '#3d9b68' : '#2c2244');
      const stroke = isCur ? '#fff0b0' : (isDone ? '#8ef0b5' : '#544477');
      this._rr(g, x, row1Y, 24, pillH, 8, fill, stroke, 1.4);
      const lab = this.levelPillLabels[i];
      if (lab) lab.label.color = this._col(isCur ? '#3a1b00' : (isDone ? '#ffffff' : '#7d6ca6'));
    }

    // 目标进度条（深色底 + 绿色进度 + 白字）
    const tr = this.hudRects.target;
    this._rr(g, tr.x, tr.y, tr.w, row2H, 9, '#1c1328', '#6a4c3a', 1.3);
    const k = Math.max(0, Math.min(1, this.destroyedCount / Math.max(1, this.target)));
    if (k > 0) {
      const fw = Math.max(10, (tr.w - 4) * k);
      this._rr(g, tr.x + 2, tr.y + 2, fw, row2H - 4, 7, '#3fae62');
      this._rr(g, tr.x + 4, tr.y + 3, Math.max(4, fw - 4), (row2H - 4) * 0.42, 4, '#8ff0b0', undefined, 0, 0.45);
    }
    // 计时器底
    this._rr(g, W - 66, row2Y, 60, row2H, 9, '#1c1328', '#6a4c3a', 1.3);

    // 道具栏
    for (let i = 0; i < this.propRects.length; i++) {
      const r = this.propRects[i];
      const active = r.key === 'bomb' && this.bombMode;
      const cnt = this.stats.props[r.key] || 0;
      this._rr(g, r.x, r.y + 3, r.w, r.h, 14, '#000000', undefined, 0, 0.35);
      if (r.key === 'time') {
        this._rr(g, r.x, r.y, r.w, r.h, 14, '#2f8f56', '#a6ffc0', 2);
      } else if (r.key === 'bomb') {
        this._rr(g, r.x, r.y, r.w, r.h, 14, active ? '#8a3218' : '#3f6aa8', active ? '#ffb04a' : '#bcd9ff', 2);
      } else {
        this._rr(g, r.x, r.y, r.w, r.h, 14, '#2b6e9e', '#a6e0ff', 2);
      }
      this._rr(g, r.x + 3, r.y + 2.5, r.w - 6, r.h * 0.34, 9, '#ffffff', undefined, 0, 0.14);
      if (cnt <= 0) this._rr(g, r.x, r.y, r.w, r.h, 14, '#000000', undefined, 0, 0.22);
      // 视频广告角标（红底 + 白色播放三角）
      const bx = r.x + r.w - 24, by = r.y - 6;
      this._rr(g, bx, by, 26, 15, 7, '#e23d3d', '#ffffff', 1.2);
      g.fillColor = this._col('#ffffff');
      g.moveTo(bx + 10, -(by + 11)); g.lineTo(bx + 10, -(by + 4)); g.lineTo(bx + 17, -(by + 7.5)); g.close(); g.fill();
    }
  }

  private _refreshPropLabels(): void {
    const keys = ['time', 'bomb', 'shuffle'];
    for (let i = 0; i < keys.length; i++) {
      const lab = this.propCountLabels[i];
      if (!lab) continue;
      const n = this.stats.props[keys[i]] || 0;
      lab.label.string = n > 0 ? ('×' + n) : '看广告';
      lab.label.fontSize = n > 0 ? 10.5 : 9.5;
    }
    this._drawUi();
  }

  private _refreshHud(): void {
    if (this.view !== 'play') return;
    const sec = Math.max(0, Math.ceil(this.timeLeft));
    const shown = Math.min(this.destroyedCount, this.target);
    if (this.targetLabel) this.targetLabel.label.string = '消除' + this.target + '块石头：' + shown + '/' + this.target;
    if (this.timerLabel) {
      this.timerLabel.label.string = '⏱ ' + sec + 's';
      this.timerLabel.label.color = this._col(sec <= 10 ? '#ff6b5c' : '#ffe08a');
    }
    this._drawUi();
    this._postHud(this.runStones, '第' + (this.levelIdx + 1) + '关 · 消除石头 ' + shown + '/' + this.target);
  }
  private _postHud(score: number, sub: string): void {
    try { bridge.post({ t: 'hud', score: score, sub: sub }); } catch (e) {}
  }

  /* ============================================================
     循环：放石头 / 销毁回收 / 倒计时 / 特效
     ============================================================ */
  private _syncPhysics(): void {
    try {
      const run = !this.destroyed && this.view === 'play' && this.state === 'playing' && !this.paused && !this.modal;
      PhysicsSystem2D.instance.autoSimulation = run;
    } catch (e) {}
  }

  private _updateSpawn(dt: number): void {
    if (this.spawnQueue <= 0) { this.spawnAcc = 0; return; }
    this.spawnAcc += dt * MAX_SPAWN_RATE;
    let guard = 0;
    while (this.spawnAcc >= 1 && this.spawnQueue > 0 && guard < 4) {
      if (!this._spawnOneFromTop()) { this.spawnAcc = 0; break; }
      this.spawnAcc -= 1;
      this.spawnQueue--;
      guard++;
    }
    if (this.spawnQueue <= 0) this.spawnAcc = 0;
  }

  private _updateStones(dt: number): void {
    const geo = this.geo;
    const stones = this.stones;
    for (let i = stones.length - 1; i >= 0; i--) {
      const st = stones[i];
      if (!st || !st.inWorld) continue;
      if (st.pendingKill) {
        const pos = st.node.position;
        stones.splice(i, 1);
        this._killStone(st, pos.x, -pos.y, st.killBy || 'fall');
        if (this.state !== 'playing') return;
        continue;
      }
      // 限速 + 防穿出兜底
      try {
        const b = st.body;
        const lv = b.linearVelocity;
        if (lv) {
          // 换算成像素/秒再限速，避免高速穿墙/穿木板
          const spPx = Math.sqrt(lv.x * lv.x + lv.y * lv.y) * PHYSICS_PTM;
          if (spPx > 1500) {
            const k = 1500 / spPx;
            b.linearVelocity = new Vec2(lv.x * k, lv.y * k);
          }
        }
      } catch (e) {}
      const pos = st.node.position;
      const sy = -pos.y;
      if (sy > geo.board.bottom + 44 || pos.x < geo.innerL - 28 || pos.x > geo.innerR + 28 || sy < geo.roomTop - 80) {
        stones.splice(i, 1);
        this._killStone(st, this._clamp(pos.x, geo.innerL, geo.innerR), Math.min(sy, geo.board.bottom + 12), 'fall');
        if (this.state !== 'playing') return;
      }
    }
  }

  private _killStone(st: Stone, px: number, py: number, why: string): void {
    if (this.destroyed) return;
    this.destroyedCount++;
    this.runStones++;
    // 碎裂粒子（石屑 + 橙色裂纹火花）
    for (let k = 0; k < 10; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 190;
      this.particles.push({
        x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90, ay: 560,
        r: 1.8 + Math.random() * 3.2, life: 0.26 + Math.random() * 0.26, max: 0.52,
        color: k % 3 === 0 ? '#ffd98a' : (k % 3 === 1 ? '#b9bcc4' : '#8f929c'), square: true
      });
    }
    this._addRing(px, py, this.stoneRadius * 2.2, why === 'shield' ? '#ffe08a' : '#dfe6ef', 0.26);
    const now = Date.now();
    if (why === 'shield') {
      this.kingPulseT = Math.max(this.kingPulseT, 0.26);
      this._sShield();
    } else if (now - this._lastKillSfx > 90) {
      this._lastKillSfx = now;
      this._sStone();
    }
    // 回收进对象池；若还有预备石头，后续由消除放行补充
    this._recycleStone(st);
    this._refreshHud();
    if (this.destroyedCount >= this.target && this.state === 'playing') {
      this._win();
    }
  }

  private _win(): void {
    if (this.state !== 'playing') return;
    this.state = 'result';
    this.bombMode = false;
    this._saveAndRecord(true);
    this._sWin();
    for (let k = 0; k < 40; k++) {
      this.particles.push({
        x: this.W / 2 + (Math.random() - 0.5) * this.W * 0.7, y: this.geo.roomTop + Math.random() * 80,
        vx: (Math.random() - 0.5) * 160, vy: -60 - Math.random() * 120, ay: 260,
        r: 2 + Math.random() * 4, life: 0.7 + Math.random() * 0.7, max: 1.4,
        color: ['#ffd24d', '#ff8a5c', '#8ff0b0', '#9ed4ff', '#ff9ecb'][k % 5], square: true
      });
    }
    this._syncPhysics();
    this._openModal('result', { win: true });
  }
  private _fail(reason: string): void {
    if (this.state !== 'playing') return;
    this.state = 'result';
    this.bombMode = false;
    this._saveAndRecord(false, false, reason);
    this._sFail();
    this._syncPhysics();
    this._openModal('result', { win: false, reason: reason });
  }
  private _saveAndRecord(win: boolean, silent?: boolean, reason?: string): void {
    if (this.recorded) return;
    this.recorded = true;
    const st = this.stats;
    st.totalStones = (st.totalStones || 0) + this.destroyedCount;
    st.bestRunStones = Math.max(st.bestRunStones || 0, this.runStones);
    if (win) st.maxClearedLevel = Math.max(st.maxClearedLevel || 0, this.levelIdx + 1);
    if (!silent) {
      st.recent = st.recent || [];
      st.recent.unshift({
        level: this.levelIdx + 1,
        cleared: this.destroyedCount,
        target: this.target,
        stones: this.runStones,
        win: !!win,
        t: Date.now(),
      });
      st.recent = st.recent.slice(0, 8);
    }
    this._saveStats();
    try {
      if (!silent) api.addScore('escape', (win ? (this.levelIdx + 1) * 1000 : 0) + this.runStones);
    } catch (e) {}
  }

  private _toast(msg: string): void {
    if (!this.toastLabel) return;
    this.toastLabel.label.string = msg;
    this.toastLabel.node.active = true;
    this.toastT = 1.4;
  }

  /* ---------- 轻量特效 ---------- */
  private _addRing(x: number, y: number, r: number, color: string, life: number): void {
    this.rings.push({ x: x, y: y, r: r, color: color, life: life, max: life });
  }
  private _addFloater(text: string, x: number, y: number, color: string, size: number): void {
    if (!this.playRoot) return;
    const lb = this._label(this.playRoot, text, size, color, true, x, y, 220, 'center', 3, '#1c0b00');
    this.floaters.push({ node: lb.node, label: lb.label, x: x, y: y, life: 0.85, max: 0.85 });
  }
  private _drawFx(): void {
    if (!this.fxGfx) return;
    const g = this.fxGfx;
    const hasAny = this.particles.length > 0 || this.rings.length > 0 || this.tileFx.length > 0;
    if (!hasAny && !this.fxDirty) return;
    g.clear();
    this.fxDirty = hasAny;
    // 方块消除动画：白闪 + 旋转收缩圆环（灰白/彩色）
    for (let i = 0; i < this.tileFx.length; i++) {
      const f = this.tileFx[i];
      if (f.t < 0) continue;
      const k = Math.max(0, Math.min(1, f.t / f.dur));
      if (k < 0.4) {
        const a = (1 - k / 0.4) * 0.95;
        g.fillColor = this._col('#ffffff', a);
        g.roundRect(f.x - f.size / 2, -(f.y + f.size / 2), f.size, f.size, 6);
        g.fill();
      }
      // 旋转的灰色“圆槽”双弧
      const rr = f.size * 0.33 * (1 - k * 0.35);
      const a0 = k * Math.PI * 5;
      g.lineWidth = Math.max(1.6, f.size * 0.085);
      g.strokeColor = this._col('#e7edf5', 1 - k);
      g.arc(f.x, -f.y, rr, a0, a0 + Math.PI * 1.05, false); g.stroke();
      g.arc(f.x, -f.y, rr, a0 + Math.PI, a0 + Math.PI * 2.05, false); g.stroke();
      // 内圈彩色收缩
      g.lineWidth = Math.max(1.4, f.size * 0.06);
      g.strokeColor = this._col(f.color, 1 - k);
      g.circle(f.x, -f.y, f.size * 0.38 * (1 - k * 0.85));
      g.stroke();
    }
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      const k = 1 - r.life / r.max;
      const rad = r.r * (0.55 + k * 0.9);
      g.lineWidth = Math.max(1.2, 3.6 * (1 - k));
      g.strokeColor = this._col(r.color, Math.max(0, 1 - k));
      g.circle(r.x, -r.y, rad);
      g.stroke();
    }
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const a = Math.max(0, Math.min(1, p.life / Math.min(0.35, p.max)));
      g.fillColor = this._col(p.color, a);
      if (p.square) {
        g.rect(p.x - p.r, -p.y - p.r, p.r * 2, p.r * 2);
        g.fill();
      } else {
        g.circle(p.x, -p.y, p.r);
        g.fill();
      }
    }
  }
  private _updateFx(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.vy += p.ay * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.tileFx.length - 1; i >= 0; i--) {
      const f = this.tileFx[i];
      f.t += dt;
      if (f.t >= f.dur) this.tileFx.splice(i, 1);
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt;
      if (f.life <= 0) { this._destroyNode(f.node); this.floaters.splice(i, 1); continue; }
      const k = 1 - f.life / f.max;
      try {
        f.node.setPosition(f.x, -(f.y - 26 * k), 0);
        if (f.label) {
          const c = f.label.color;
          f.label.color = new Color(c.r, c.g, c.b, Math.round(255 * Math.max(0, Math.min(1, f.life / 0.3))));
        }
      } catch (e) {}
    }
  }

  /* ============================================================
     帧更新（由 GameEntry 驱动）
     ============================================================ */
  update(dt: number): void {
    if (this.destroyed) return;
    dt = Math.min(0.05, Math.max(0, dt));
    // 广告播放倒计时
    if (this.modal && this.modal.type === 'adplaying') {
      this.modal.adT += dt;
      this._modalAdDrawProgress();
      const left = Math.max(0, this.modal.adMax - this.modal.adT);
      if (this.modal.labelNode) this.modal.labelNode.label.string = left > 0 ? ('广告剩余 ' + left.toFixed(1) + 's，看完自动获得道具') : '广告播放完成！';
      if (this.modal.adT >= this.modal.adMax) { this._onAdDone(); }
    }
    // 提示淡出
    if (this.toastT > 0 && this.toastLabel) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastLabel.node.active = false;
    }
    if (this.view === 'play') {
      // 密室视觉抖动
      if (this.roomShakeT > 0) {
        this.roomShakeT -= dt;
        const amp = Math.max(0, this.roomShakeT / 0.2) * 2.6;
        if (this.roomVisual) this.roomVisual.setPosition((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
        if (this.roomShakeT <= 0 && this.roomVisual) this.roomVisual.setPosition(0, 0, 0);
      }
      // 国王抬盾脉冲（盾牌倾斜 + 国王轻微弹跳）
      if (this.kingPulseT > 0) {
        this.kingPulseT -= dt;
        const k = Math.max(0, this.kingPulseT / 0.36);
        const wave = Math.sin(k * Math.PI);
        if (this.shieldNode) this.shieldNode.angle = this.kingBaseAngle - wave * 16;
        if (this.kingNode) { const s = 1 + wave * 0.05; this.kingNode.setScale(s, s, 1); }
        if (this.kingPulseT <= 0) {
          if (this.shieldNode) this.shieldNode.angle = this.kingBaseAngle;
          if (this.kingNode) this.kingNode.setScale(1, 1, 1);
        }
      }
      if (this.state === 'playing' && !this.paused && !this.modal) {
        this.elapsed += dt;
        this.timeLeft -= dt;
        const sec = Math.max(0, Math.ceil(this.timeLeft));
        if (sec !== this._lastSecShown) {
          this._lastSecShown = sec;
          if (this.timerLabel) {
            this.timerLabel.label.string = '⏱ ' + sec + 's';
            this.timerLabel.label.color = this._col(sec <= 10 ? '#ff6b5c' : '#ffe08a');
          }
          if (sec <= 10 && sec > 0) this._sfx(880, 0.05, 'square', 0.025);
        }
        if (this.timeLeft <= 0) {
          this.timeLeft = 0;
          this._refreshHud();
          this._fail('时间到了，国王还在密室等你…');
        } else {
          this._updateSpawn(dt);
          this._updateStones(dt);
          // 兜底：棋盘已经清空但还有石头卡在储石槽里 —— 机关持续振动把石头推入溜槽，避免卡关
          if (this.state === 'playing' && this.destroyedCount < this.target) {
            const anyTile = this.grid.some((v) => v >= 0);
            if (!anyTile) {
              // 棋盘清空后把剩余的预备石头全部放行，保证目标数量一定可以达成
              if (this.reserve > 0) this._queueSpawn(this.reserve);
              this._nudgeShelfStones(true);
              this.roomShakeT = Math.max(this.roomShakeT, 0.08);
              if (this.stones.length === 0 && this.spawnQueue === 0 && this.reserve === 0) {
                this._fail('石头用完了，还差 ' + (this.target - this.destroyedCount) + ' 块');
              }
            }
          }
        }
      }
    }
    this._updateFx(dt);
    this._drawFx();
  }

  /* ============================================================
     生命周期 / 外桥接口
     ============================================================ */
  canPause(): boolean { return this.view === 'play' && this.state === 'playing' && !this.modal; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this._syncPhysics();
  }
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this._syncPhysics();
  }
  /** Android 返回键：弹窗 → 关弹窗；关卡内 → 回游戏主界面；已在主界面 → 交给宿主返回小游戏大厅 */
  handleBack(): boolean {
    if (this.destroyed) return false;
    if (this.modal) {
      const t = this.modal.type;
      if (t === 'result') { this._closeModal(); this._backToMenu(); return true; }
      this._closeModal();
      return true;
    }
    if (this.view === 'play') { this._backToMenu(); return true; }
    return false;
  }
  useProp(name: string): void {
    const map: any = { time: 'time', delay: 'time', bomb: 'bomb', shuffle: 'shuffle', '换一换': 'shuffle', '延时': 'time', '炸弹': 'bomb' };
    const k = map[name] || map[name && name.toLowerCase ? name.toLowerCase() : name];
    if (k) this._onPropTap(k);
  }
  cmd(name: string): void {
    if (name === 'escStart') this._startFromMenu();
    else if (name === 'escRetry') this._startLevel(this.levelIdx);
    else if (name === 'escMenu') this._backToMenu();
    else if (name === 'back') this.handleBack();
  }
  key(): void {}

  destroy(): void {
    this.destroyed = true;
    try { this._saveAndRecord(false, true); } catch (e) {}
    try { if (this._offDown) this._offDown(); } catch (e1) {}
    try { if (this._offUp) this._offUp(); } catch (e2) {}
    this._offDown = null; this._offUp = null;
    try { PhysicsSystem2D.instance.autoSimulation = false; } catch (e3) {}
    this._destroyNode(this.modalRoot); this.modalRoot = null; this.modal = null;
    this._destroyNode(this.playRoot); this.playRoot = null;
    this._destroyNode(this.menuRoot); this.menuRoot = null;
    this.stones = []; this.pool = []; this.tileCols = [];
    this.particles = []; this.rings = []; this.floaters = []; this.tileFx = [];
    try { this.root.removeSelf(); } catch (e4) {}
  }
}