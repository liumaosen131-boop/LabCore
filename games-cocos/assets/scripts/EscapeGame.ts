/**
 * EscapeGame.ts — 密室出逃拯救国王（Cocos Creator 3.8.6 · 内置 2D 物理 Box2D）
 *
 * 玩法：
 *  1. 下方 10×10 棋盘：标准「滑动交换三消」——按住一个方块向上/下/左/右滑动到相邻方块交换，
 *     交换后横/竖连成 ≥3 个同色方块即消除（4 种颜色：绿/橙/蓝/紫），凑不成三连自动换回原位；
 *     消除后方块下落补位、顶部补充新方块，可连锁消除；棋盘始终保证有可走步，无解自动重排。
 *  2. 上方物理密室：开局储石槽里堆满大块岩石（直径 ≈ 棋盘格 1.2 倍），全部是动态刚体（重力/碰撞/挤压）。
 *     每次三消成功 → 密室震动、木板中间两块「抽离」打开机关口 → 石头真实滚落进密室，互相挤压碰撞；
 *     顶部同时按批次补石（目标 60/90/120/150）。
 *  3. 石头掉进尖刺坑 / 撞上左侧壁刺 / 被国王盾牌挡住 / 落到国王平台，都会碎裂并计入「已消除石头」。
 *  4. 道具：延时（+15 秒）/ 炸弹（3×3）/ 换一换（重排并保证有解），次数用完看本地模拟广告补充。
 *  5. 4 关（60/90/120/150 块），排行榜 / 累计石头数用 sys.localStorage 存本机。
 *
 * 约束：全部节点 / UI / 美术由代码动态创建（Graphics + Label），无外网资源。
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
const NUM_COLORS = 4;
const TILE_COLORS = [
  { fill: '#58c84a', dark: '#2f8a2e', fx: '#5fd24f' },   // 绿
  { fill: '#f08a3c', dark: '#a9521c', fx: '#ff9a4a' },   // 橙
  { fill: '#3f93e6', dark: '#1f5aa6', fx: '#6ab6ff' },   // 蓝
  { fill: '#9b63e8', dark: '#5a2f9c', fx: '#b98cff' },   // 紫
];
const STORE_KEY = 'lc_escape_v1';
const MAX_ACTIVE_STONES = 72;   // 同屏动态刚体上限，其余进对象池复用
const SPAWN_RATE = 24;          // 顶部补石速度（块/秒）
/** Cocos 2D 物理换算：1 物理单位 = 32 像素；RigidBody2D.linearVelocity 单位为米/秒 */
const PHYSICS_PTM = 32;
const MAX_SPEED_PX = 900;       // 石头限速（像素/秒），防穿木板

// 关卡配置：目标石头数 / 额外多放的石头（保证目标一定能达成）/ 倒计时(秒) / 名称
const LEVELS = [
  { target: 60,  bonus: 10, time: 100, name: '石室初醒' },
  { target: 90,  bonus: 12, time: 120, name: '机关长廊' },
  { target: 120, bonus: 14, time: 140, name: '尖刺史室' },
  { target: 150, bonus: 16, time: 160, name: '王座密室' },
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

interface Tile {
  node: Node;
  g: Graphics;
  color: number;
  x: number;
  y: number;
}

interface TileFx {
  x: number;
  y: number;
  size: number;
  color: string;
  t: number;
  dur: number;
}

interface MoveAnim {
  tile: Tile;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dur?: number;
  delay?: number;
  scale?: boolean;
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
    maxClearedLevel: 0,
    totalStones: 0,
    bestRunStones: 0,
    recent: [] as any[],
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
  reserve = 0;             // 还没从顶部放进来的石头（预备队）
  spawnQueue = 0;          // 已排好队、等待从顶部落下的石头
  spawnAcc = 0;
  pileMax = 52;            // 储石槽一次能堆满的石头数（按几何容量算）
  initialPile = 52;        // 开局先堆进储石槽的石头数
  spawnPerTile = 0.5;      // 每次消除方块额外补石系数
  createdCount = 0;
  recorded = false;
  bombMode = false;
  clearedTiles = 0;
  chain = 0;

  // 棋盘数据（标准三消：始终满盘，格子颜色 0..3）
  grid: number[] = new Array(COLS * ROWS).fill(0);
  tileAt: (Tile | null)[] = new Array(COLS * ROWS).fill(null);
  tilePool: Tile[] = [];
  boardBusy = false;
  anim: { kind: string; t: number; dur: number; moves: MoveAnim[]; cb: (() => void) | null; ease: string } | null = null;
  drag: { idx: number; x: number; y: number } | null = null;

  // 几何布局（全部按竖屏实际像素计算，左上角为原点、y 向下）
  geo: any = {};
  stoneRadius = 18;

  // 节点
  menuRoot: Node | null = null;
  playRoot: Node | null = null;
  modalRoot: Node | null = null;
  bgGfx: Graphics | null = null;
  roomVisual: Node | null = null;
  roomGfx: Graphics | null = null;
  slatLayer: Node | null = null;
  slatNodeA: Node | null = null;
  slatNodeB: Node | null = null;
  kingNode: Node | null = null;
  shieldNode: Node | null = null;
  boardGfx: Graphics | null = null;
  tileLayer: Node | null = null;
  stoneLayer: Node | null = null;
  fxGfx: Graphics | null = null;
  uiGfx: Graphics | null = null;

  // 物理对象
  stones: Stone[] = [];
  pool: Stone[] = [];
  pitSensor: any = null;
  wallSpikeSensor: any = null;
  platSensor: any = null;
  shieldBody: any = null;
  slatColA: any = null;
  slatColB: any = null;
  hatchOpen = false;

  // 机关 / 表现状态
  roomShakeT = 0;
  kingPulseT = 0;
  kingBaseAngle = -7;
  hatchT = -1;             // <0 关闭待机；>=0 正在抽离开关动画
  hatchQueue = 0;
  hatchK = 0;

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
  private _offMove: (() => void) | null = null;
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
     输入绑定（按下 / 拖动 / 抬起 —— 支持滑动交换）
     ============================================================ */
  private _bindInput(): void {
    this._offDown = onPointer('down', (x: number, y: number) => this._onDown(x, y));
    this._offMove = onPointer('move', (x: number, y: number) => this._onMove(x, y));
    this._offUp = onPointer('up', () => { this.drag = null; });
  }
  private _boardCellAt(x: number, y: number): number {
    const b = this.geo.board;
    if (!b) return -1;
    if (x < b.x || x > b.x + b.size || y < b.y || y > b.y + b.size) return -1;
    const col = Math.floor((x - b.x) / (b.cell + b.gap));
    const row = Math.floor((y - b.y) / (b.cell + b.gap));
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return -1;
    if (x > b.x + col * (b.cell + b.gap) + b.cell) return -1;
    if (y > b.y + row * (b.cell + b.gap) + b.cell) return -1;
    return row * COLS + col;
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
      const idx = this._boardCellAt(x, y);
      if (idx >= 0) {
        if (this.bombMode) {
          if (this.boardBusy) { this._toast('等方块落稳再放炸弹'); return; }
          this.bombMode = false;
          this._drawUi();
          this._refreshPropLabels();
          this._detonate(idx);
          return;
        }
        if (!this.boardBusy && !this.anim) this.drag = { idx: idx, x: x, y: y };
      }
      return;
    }
  }
  private _onMove(x: number, y: number): void {
    if (!this.drag) return;
    if (this.view !== 'play' || this.state !== 'playing' || this.paused || this.modal) { this.drag = null; return; }
    const b = this.geo.board;
    const dx = x - this.drag.x, dy = y - this.drag.y;
    const th = Math.max(11, b.cell * 0.34);
    if (Math.abs(dx) < th && Math.abs(dy) < th) return;
    const idx1 = this.drag.idx;
    this.drag = null;
    if (this.boardBusy || this.anim) return;
    const r = Math.floor(idx1 / COLS), c = idx1 % COLS;
    let r2 = r, c2 = c;
    if (Math.abs(dx) >= Math.abs(dy)) c2 = c + (dx > 0 ? 1 : -1);
    else r2 = r + (dy > 0 ? 1 : -1);
    if (r2 < 0 || r2 >= ROWS || c2 < 0 || c2 >= COLS) return;
    this._trySwap(idx1, r2 * COLS + c2);
  }

  /* ============================================================
     主界面（标题 / 王座国王 / 开始游戏 / 排行榜 / 玩法说明）
     ============================================================ */
  private _buildMenu(): void {
    this._closeModal();
    this._destroyNode(this.playRoot);
    this._destroyNode(this.menuRoot);
    this.playRoot = null;
    this.menuRoot = null;
    this.boardGfx = null; this.tileLayer = null; this.stoneLayer = null; this.fxGfx = null; this.uiGfx = null;
    this.roomVisual = null; this.roomGfx = null; this.slatLayer = null; this.slatNodeA = null; this.slatNodeB = null;
    this.kingNode = null; this.shieldNode = null; this.bgGfx = null;
    this.stones = []; this.pool = [];
    this.tileAt = new Array(COLS * ROWS).fill(null); this.tilePool = [];
    this.anim = null; this.drag = null; this.boardBusy = false;
    this.particles = []; this.rings = []; this.floaters = []; this.tileFx = [];
    this.pitSensor = null; this.wallSpikeSensor = null; this.platSensor = null; this.shieldBody = null;
    this.slatColA = null; this.slatColB = null; this.hatchT = -1; this.hatchQueue = 0; this.hatchK = 0;
    this.view = 'menu';
    this.state = 'idle';
    this.paused = false;
    this._syncPhysics();

    const m = this._newNode('menu', null, 0, 0);
    this.root.node.addChild(m);
    this.menuRoot = m;
    const W = this.W, H = this.H, sat = this.sat, sab = this.sab;

    const g = this._newGfx(m, 'menuBg');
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

    const title = this._label(m, '密室出逃拯救国王', Math.min(31, W * 0.082), '#ffe9a8', true, W / 2, sat + 104, W - 24, 'center', 4, '#3a1c08');
    title.label.lineHeight = Math.round(title.label.fontSize * 1.25);
    this._label(m, '滑动三消 · 机关放石 · 救出国王', Math.min(13.5, W * 0.037), '#d9c8ff', false, W / 2, sat + 136, W - 24);

    // 按钮区（从底部往上排，适配矮屏）
    const bw = Math.min(256, W - 64);
    const bh = Math.min(52, Math.max(44, H * 0.06));
    const gap = Math.min(14, Math.max(9, H * 0.014));
    const bx = (W - bw) / 2;
    const by3 = H - sab - 34 - bh * 3 - gap * 2;
    const by2 = by3 + bh + gap;
    const by1 = by2 + bh + gap;
    // 舞台区：副标题以下、最上面那个按钮（by3）以上，保证王座/国王不压按钮
    const stageTop = sat + 160;
    const stageBottom = by3 - 10;
    const stageH = Math.max(140, stageBottom - stageTop);
    const stepH = 24;
    const ks = Math.max(1.0, Math.min(2.5, (stageH - stepH - 8) / 142, (W - 64) / 112));
    const feetY = stageBottom - stepH;
    const crownTop = feetY - 100 * ks;
    const throneTop = Math.max(stageTop + 20 * ks + 4, crownTop - 42 * ks);
    const halfW = 41 * ks;

    // 王座背景
    this._drawThroneBack(g, W / 2, throneTop, feetY + 4, halfW, Math.max(0.75, ks * 0.62));

    // Q 版国王（与关卡内同一套矢量绘制，独立节点便于缩放）
    const kw = this._newNode('menuKing', m, W / 2, feetY);
    const kg = this._newGfx(kw, 'menuKingG');
    this._drawKingBody(kg, ks);

    // 盾牌
    const sw = this._newNode('menuShield', m, W / 2 + 35 * ks, feetY - 41 * ks);
    sw.angle = this.kingBaseAngle;
    sw.setScale(ks * 0.98, ks * 0.98, 1);
    const sg = this._newGfx(sw, 'menuShieldG');
    this._drawShieldShape(sg, 24, 62);

    // 台阶（限制宽度不超出屏幕）
    const stw1 = Math.min(W - 60, 132 * ks), stw2 = Math.min(W - 32, 164 * ks);
    this._rr(g, W / 2 - stw1 / 2, feetY - 3, stw1, 13, 5, '#5a3a78', '#c9a6ff', 1.5);
    this._rr(g, W / 2 - stw2 / 2, feetY + 10, stw2, 12, 5, '#452c5e', '#8f79c8', 1.5);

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
    const nextIdx = Math.min(LEVELS.length - 1, this.stats.maxClearedLevel || 0);
    this.runStones = 0;
    this._startLevel(nextIdx);
  }

  /** 主界面王座背景（纯 Graphics）：topY/bottomY 为椅背上下边界 */
  private _drawThroneBack(g: Graphics, cx: number, topY: number, bottomY: number, halfW: number, s: number): void {
    const bw = halfW * 2, bh = bottomY - topY;
    const cy = (topY + bottomY) / 2;
    this._circle(g, cx, cy, Math.max(70, halfW * 2.2), '#ffcf5e', undefined, 0, 0.055);
    this._circle(g, cx, cy, Math.max(50, halfW * 1.6), '#ffcf5e', undefined, 0, 0.07);
    this._rr(g, cx - halfW, topY, bw, bh, 18 * s, '#6b2d7a', '#f2c24d', 3.2 * s);
    this._rr(g, cx - halfW + 10 * s, topY + 10 * s, bw - 20 * s, bh - 20 * s, 12 * s, '#8f3fa3', '#c98bff', 1.6 * s);
    // 椅背宝石与金纹
    this._circle(g, cx, topY + 30 * s, 8 * s, '#ff5d7a', '#ffd1dc', 1.6 * s);
    this._circle(g, cx - 6 * s, topY + 28 * s, 2.4 * s, '#ffffff', undefined, 0, 0.6);
    g.lineWidth = 2.6 * s; g.strokeColor = this._col('#f2c24d', 0.85);
    g.moveTo(cx, -(topY + 42 * s)); g.lineTo(cx, -(topY + bh * 0.5)); g.stroke();
    // 扶手金球柱
    const armY = topY + bh * 0.52, armH = bh * 0.34;
    this._rr(g, cx - halfW - 13 * s, armY, 17 * s, armH, 6 * s, '#f2c24d', '#8a5a12', 2 * s);
    this._rr(g, cx + halfW - 4 * s, armY, 17 * s, armH, 6 * s, '#f2c24d', '#8a5a12', 2 * s);
    this._circle(g, cx - halfW - 4.5 * s, armY, 9.5 * s, '#ffd75e', '#8a5a12', 2 * s);
    this._circle(g, cx + halfW + 4.5 * s, armY, 9.5 * s, '#ffd75e', '#8a5a12', 2 * s);
    // 顶端装饰尖
    for (let i = -1; i <= 1; i++) {
      const tx = cx + i * halfW * 0.62, ty = topY;
      g.fillColor = this._col('#ffd24a'); g.strokeColor = this._col('#8a5a12'); g.lineWidth = 2 * s;
      g.moveTo(tx - 10 * s, -ty); g.lineTo(tx, -(ty - 19 * s)); g.lineTo(tx + 10 * s, -ty); g.close();
      g.fill(); g.stroke();
      this._circle(g, tx, ty - 20 * s, 4 * s, '#ffe98a', '#8a5a12', 1.5 * s);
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
    const cw = Math.min(348, W - 28), ch = Math.min(500, H - 140);
    const cx = (W - cw) / 2, cy = Math.max(this.sat + 44, (H - ch) / 2 - 14);
    this._rr(g, cx, cy, cw, ch, 20, '#2a1c44', '#ffcf5e', 2);
    this._rr(g, cx + 8, cy + 8, cw - 16, 42, 14, '#3a2a5e', undefined, 0, 0.7);
    this._label(root, '📖 玩法说明', 19, '#ffe9a8', true, W / 2, cy + 29, cw - 30);
    const lines = [
      '① 滑动交换：按住一个方块，向上/下/左/右滑到相邻方块即交换位置；交换后横向或纵向连成 ≥3 个同色方块就消除，凑不成三连会自动换回原位；',
      '② 棋盘有绿 / 橙 / 蓝 / 紫 4 种颜色；消除后上方方块下落补位、顶部补充新方块，可能连锁消除；没有可走步时自动重排；',
      '③ 每次消除都会触发机关：密室震动，木板中间两块「抽离」打开机关口，储石槽里的石头真实滚落进密室，顶部同时分批补石；',
      '④ 石头掉进尖刺坑、撞上左侧壁刺、被国王盾牌挡住或落到国王平台，都会碎裂并计入上方「已消除石头」；',
      '⑤ 倒计时内消除够目标石头数即「完美通关」并解锁下一关；超时或石头用尽则失败，可重试；',
      '⑥ 道具：延时 +15 秒 / 炸弹（点棋盘炸掉周围 3×3）/ 换一换（重排棋盘并保证有解）；次数用完可看「模拟广告」补充。',
    ];
    const body = this._label(root, lines.join('\n'), 12, '#e4dcff', false, W / 2, cy + 58 + (ch - 136) / 2, cw - 32, 'left', 0, '', true);
    body.label.lineHeight = 19.5;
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
    if (this.modal) { this.modal.win = !!win; this.modal.reason = reason || ''; }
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
     开始一关：搭建场景 + 物理机关 + 三消棋盘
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
    this.reserve = 0;
    this.spawnQueue = 0;
    this.spawnAcc = 0;
    this.createdCount = 0;
    this.recorded = false;
    this.bombMode = false;
    this.clearedTiles = 0;
    this.chain = 0;
    this.roomShakeT = 0;
    this.kingPulseT = 0;
    this.hatchT = -1;
    this.hatchQueue = 0;
    this.hatchK = 0;
    this.hatchOpen = false;
    this.particles = [];
    this.rings = [];
    this.floaters = [];
    this.tileFx = [];
    this.fxDirty = false;
    this._lastSecShown = -1;
    this._lastKillSfx = 0;
    this.stones = [];
    this.pool = [];
    this.tileAt = new Array(COLS * ROWS).fill(null);
    this.tilePool = [];
    this.anim = null;
    this.drag = null;
    this.boardBusy = false;
    this.pitSensor = null;
    this.wallSpikeSensor = null;
    this.platSensor = null;
    this.shieldBody = null;
    this.slatColA = null;
    this.slatColB = null;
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
    this.boardGfx = null; this.tileLayer = null; this.stoneLayer = null; this.fxGfx = null; this.uiGfx = null;
    this.roomVisual = null; this.roomGfx = null; this.slatLayer = null; this.slatNodeA = null; this.slatNodeB = null;
    this.kingNode = null; this.shieldNode = null; this.bgGfx = null;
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
      PhysicsSystem2D.instance.gravity = new Vec2(0, -1500);
      PhysicsSystem2D.instance.allowSleep = true;
      PhysicsSystem2D.instance.autoSimulation = true;
      try { (PhysicsSystem2D.instance as any).fixedTimeStep = 1 / 60; } catch (e0) {}
      try { (PhysicsSystem2D.instance as any).velocityIterations = 10; } catch (e1) {}
      try { (PhysicsSystem2D.instance as any).positionIterations = 10; } catch (e2) {}
    } catch (e) {}

    this._buildPlayGraphics(root);
    this._createBoard();
    this._renderAllTiles();
    this._buildPhysics();
    this._buildHud(root);
    this._drawFx();

    // 开局：储石槽堆满石头（顶部倾泻而下），其余作为预备队分批补充
    this.pileMax = this.geo.pileMax;
    this.initialPile = Math.min(this.totalStonesInLevel, this.pileMax);
    this.reserve = this.totalStonesInLevel - this.initialPile;
    this.spawnQueue = this.initialPile;
    this.spawnAcc = 0;
    this.spawnPerTile = 0.5;
    this._setHatch(0);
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
    const uiTop = sat + (compact ? 48 : 54);
    const hudY = uiTop + 2;
    const hudH = compact ? 48 : 54;
    const propH = compact ? 42 : 48;
    const propBottom = H - sab - 8;
    const propTop = propBottom - propH;
    const roomTop = hudY + hudH + 4;
    const gap = 3;
    const maxCellW = Math.floor((W - 16 - gap * (COLS - 1)) / COLS);
    const boardBottom = propTop - 6;
    const wallT = 6;
    const roomL = 6, roomR = W - 6, roomW = roomR - roomL;
    const innerL = roomL + wallT, innerR = roomR - wallT, innerW = innerR - innerL;
    const shelfT = 12, floorT = 12;
    const avail = boardBottom - roomTop - 6;

    // 自适应的棋盘格大小：优先保证上方密室能放下 50+ 块直径 1.2×格子的石头
    let pick: any = null;
    for (let cc = Math.min(maxCellW, 32); cc >= 18; cc--) {
      const boardH = ROWS * cc + (ROWS - 1) * gap;
      const roomH = avail - boardH;
      if (roomH < 120) continue;
      const chamberH = Math.max(86, Math.min(112, Math.round(cc * 3.2)));
      const reservoirH = roomH - shelfT - floorT - chamberH;
      const stoneD = cc * 1.2;
      const rowsFit = Math.floor((reservoirH - stoneD) / (stoneD * 0.866)) + 1;
      const perRow = Math.floor(innerW / stoneD);
      const cap = rowsFit * perRow;
      if (rowsFit >= 3 && cap >= 50) { pick = { cell: cc, chamberH: chamberH, stoneD: stoneD, cap: cap }; break; }
    }
    if (!pick) {
      const cc = Math.max(18, Math.min(maxCellW, 24));
      const boardH = ROWS * cc + (ROWS - 1) * gap;
      const roomH = Math.max(150, avail - boardH);
      const chamberH = 86;
      const reservoirH = Math.max(60, roomH - shelfT - floorT - chamberH);
      const stoneD = cc * 1.2;
      const rowsFit = Math.max(3, Math.floor((reservoirH - stoneD) / (stoneD * 0.866)) + 1);
      const perRow = Math.floor(innerW / stoneD);
      pick = { cell: cc, chamberH: chamberH, stoneD: stoneD, cap: rowsFit * perRow };
    }
    const cell = pick.cell;
    const boardW = cell * COLS + gap * (COLS - 1);
    const boardLeft = (W - boardW) / 2;
    const boardTop = boardBottom - boardW;
    const roomBottom = boardTop - 6;
    const roomH = roomBottom - roomTop;
    const chamberH = pick.chamberH;
    const floorY = roomBottom - floorT;            // 房间地板顶面（尖刺坑 / 国王平台同一高度）
    const chamberTop = floorY - chamberH;          // 密室顶部
    const shelfY = chamberTop - shelfT;            // 木板顶面（储石槽底）
    const resH = shelfY - roomTop;
    const stoneR = pick.stoneD / 2;
    const platformW = Math.max(76, Math.round(innerW * 0.27));
    const platX = innerR - platformW;
    const hatchW = Math.round(pick.stoneD * 2.4);
    const slatW = Math.round(hatchW / 2);
    const fixedW = (innerW - hatchW) / 2;
    const spikeH = Math.max(13, Math.min(22, Math.round(chamberH * 0.2)));
    const kingScale = (chamberH * 0.9) / 100;
    const kingX = platX + platformW * 0.40;
    const shieldH = Math.max(36, Math.min(64, chamberH * 0.62));
    const shieldW = Math.max(16, Math.min(26, W * 0.052));
    const shieldX = Math.min(innerR - shieldW / 2 - 4, kingX + 33 * kingScale + shieldW * 0.45);
    const shieldCY = floorY - shieldH / 2 + 2;
    const pileMax = Math.max(50, Math.min(58, pick.cap - 2));

    this.geo = {
      compact: compact, uiTop: uiTop, hudY: hudY, hudH: hudH,
      propH: propH, propTop: propTop, propBottom: propBottom,
      roomL: roomL, roomR: roomR, roomW: roomW, roomTop: roomTop, roomBottom: roomBottom, roomH: roomH,
      wallT: wallT, innerL: innerL, innerR: innerR, innerW: innerW,
      resH: resH, shelfT: shelfT, floorT: floorT, shelfY: shelfY, floorY: floorY,
      chamberTop: chamberTop, chamberH: chamberH,
      stoneR: stoneR, hatchW: hatchW, slatW: slatW, fixedW: fixedW,
      platformW: platformW, platX: platX, spikeH: spikeH,
      kingScale: kingScale, kingX: kingX,
      shieldX: shieldX, shieldY: shieldCY, shieldW: shieldW, shieldH: shieldH,
      pileMax: pileMax,
      board: { x: boardLeft, y: boardTop, cell: cell, gap: gap, size: boardW, bottom: boardBottom },
    };
    this.stoneRadius = stoneR;
  }

  /* ============================================================
     场景美术（砖墙 / 木板 / 尖刺坑 / 国王 / 盾牌）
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
    const kx = x + w * 0.22, ky = y + h * 0.4;
    g.strokeColor = this._col('#9c6a2e', 0.65);
    g.circle(kx, -ky, Math.max(1.6, h * 0.13)); g.stroke();
    this._circle(g, x + 6, y + h * 0.5, Math.max(1.4, h * 0.1), '#6f4319');
    this._circle(g, x + w - 6, y + h * 0.5, Math.max(1.4, h * 0.1), '#6f4319');
  }

  /** 可抽离木板的局部图形（本地坐标：中心为原点，y 向上） */
  private _drawSlatFigure(g: Graphics, w: number, h: number): void {
    g.clear();
    g.fillColor = this._col('#2c1a0e', 0.5); g.roundRect(-w / 2, -h / 2 - 2.2, w, h, 3.5); g.fill();
    g.fillColor = this._col('#d9a15c'); g.strokeColor = this._col('#7c4a1e'); g.lineWidth = 2;
    g.roundRect(-w / 2, -h / 2, w, h, 3.5); g.fill(); g.stroke();
    g.fillColor = this._col('#f0c384', 0.78); g.roundRect(-w / 2 + 2, h / 2 - 2 - h * 0.34, w - 4, h * 0.34, 2.4); g.fill();
    // 木纹
    g.lineWidth = 1.2; g.strokeColor = this._col('#a8712f', 0.75);
    g.moveTo(-w * 0.28, -h * 0.08); g.lineTo(w * 0.12, -h * 0.14); g.lineTo(w * 0.3, -h * 0.06); g.stroke();
    // 两端铆钉
    g.fillColor = this._col('#6f4319');
    g.circle(-w / 2 + 5, 0, 1.9); g.fill(); g.circle(w / 2 - 5, 0, 1.9); g.fill();
    // 机关拉环（暗示可以抽离）
    g.lineWidth = 1.8; g.strokeColor = this._col('#8a5a12');
    g.circle(0, -h * 0.02, 3.2); g.stroke();
  }

  /** 棋盘背景（外框 + 每格暗底；方块由 tileLayer 逐块绘制） */
  private _drawBoardBg(): void {
    const g = this.boardGfx;
    if (!g) return;
    g.clear();
    const b = this.geo.board;
    this._rr(g, b.x - 5, b.y - 5, b.size + 10, b.size + 10, 12, '#c58a4a', '#7c4a1e', 2.2);
    this._rr(g, b.x - 3, b.y - 3, b.size + 6, b.size + 6, 9, '#2f1c26');
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = b.x + c * (b.cell + b.gap), y = b.y + r * (b.cell + b.gap);
        this._rr(g, x, y, b.cell, b.cell, 6, '#3a2634', '#1b0f16', 1, 0.95);
      }
    }
  }

  private _buildPlayGraphics(root: Node): void {
    const geo = this.geo, W = this.W, H = this.H;
    const bg = this._newGfx(root, 'playBg');
    this.bgGfx = bg;
    this._rect(bg, 0, 0, W, H, '#1d1124');
    this._rect(bg, 0, geo.roomTop, W, H - geo.roomTop, '#170e1e', undefined, 0, 0.6);

    // 房间视觉（整体抖动用独立节点，不影响物理碰撞体）
    const rv = this._newNode('roomVisual', root, 0, 0);
    this.roomVisual = rv;
    const g = this._newGfx(rv, 'roomGfx');
    this.roomGfx = g;
    const { roomL, roomR, roomTop, roomBottom, innerL, innerR, shelfY, shelfT, floorY, floorT, chamberTop, platX, spikeH, floorT: ft } = geo;

    // 外框（金色木质边框）
    this._rr(g, roomL - 3, roomTop - 3, roomR - roomL + 6, roomBottom - roomTop + 6, 10, '#c58a4a', '#6b3d18', 2.4);
    this._rr(g, roomL - 1.5, roomTop - 1.5, roomR - roomL + 3, roomBottom - roomTop + 3, 8, '#e5b170', undefined, 0, 0.55);
    // 砖墙内壁
    this._drawBrick(g, innerL, roomTop, innerR - innerL, roomBottom - roomTop, Math.max(12, Math.round(geo.roomH * 0.062)));
    // 储石槽略暗
    this._rect(g, innerL, roomTop, innerR - innerL, shelfY - roomTop, '#000000', undefined, 0, 0.16);
    // 密室略暗
    this._rect(g, innerL, chamberTop, innerR - innerL, floorY - chamberTop, '#000000', undefined, 0, 0.10);
    // 左上角金属闸条装饰
    this._rr(g, innerL + 1, roomTop + 2, 6, shelfY - roomTop - 2, 2, '#9aa2b0', '#4b525e', 1.2);
    this._rr(g, innerL + 2, roomTop + 4, 2, shelfY - roomTop - 8, 1, '#e3e9f2', undefined, 0, 0.6);
    // 木板槽阴影
    this._rect(g, innerL, shelfY + shelfT, innerR - innerL, 5, '#000000', undefined, 0, 0.26);

    // 左侧壁刺（朝右，贴着左墙）
    const spTop = chamberTop + 6, spBot = floorY - 6;
    const sn = 3;
    for (let i = 0; i < sn; i++) {
      const sy = spTop + (i + 0.5) * ((spBot - spTop) / sn);
      const len = Math.min(22, geo.innerW * 0.065);
      const hb = Math.max(5, (spBot - spTop) / sn * 0.28);
      this._rr(g, innerL, sy - hb * 0.7, 4, hb * 1.4, 1.5, '#e0a73c', '#7a4b12', 1);
      g.fillColor = this._col('#f1ead8');
      g.moveTo(innerL + 4, -(sy - hb));
      g.lineTo(innerL + 4 + len, -sy);
      g.lineTo(innerL + 4, -(sy + hb));
      g.close(); g.fill();
      g.lineWidth = 1.2; g.strokeColor = this._col('#6a5a46');
      g.moveTo(innerL + 4, -(sy - hb)); g.lineTo(innerL + 4 + len, -sy); g.lineTo(innerL + 4, -(sy + hb)); g.stroke();
      this._line(g, innerL + 6, sy - hb * 0.3, innerL + 4 + len * 0.7, sy - 0.6, '#ffffff', 1.1, 0.65);
    }

    // 底部尖刺坑（innerL..platX）
    const pitW = platX - innerL;
    this._rect(g, innerL, floorY - 4, pitW, floorT + 4, '#1b0f16');
    this._rr(g, innerL, floorY - 2.5, pitW, 4.5, 1.5, '#7a4b12');  // 尖刺底座金条
    const nSp = Math.max(4, Math.floor(pitW / (spikeH * 1.02)));
    const spStep = pitW / nSp;
    for (let i = 0; i < nSp; i++) {
      const cx = innerL + (i + 0.5) * spStep;
      const half = spStep * 0.42;
      // 尖刺主体（三角）
      g.fillColor = this._col('#ece5d4');
      g.moveTo(cx - half, -floorY);
      g.lineTo(cx, -(floorY - spikeH));
      g.lineTo(cx + half, -floorY);
      g.close(); g.fill();
      // 右侧暗面（立体感）
      g.fillColor = this._col('#b9b09c', 0.85);
      g.moveTo(cx, -floorY); g.lineTo(cx, -(floorY - spikeH)); g.lineTo(cx + half, -floorY); g.close(); g.fill();
      // 描边 + 高光
      g.lineWidth = 1.1; g.strokeColor = this._col('#5e5343');
      g.moveTo(cx - half, -floorY); g.lineTo(cx, -(floorY - spikeH)); g.lineTo(cx + half, -floorY); g.stroke();
      this._line(g, cx - half * 0.42, floorY - spikeH * 0.28, cx - half * 0.1, floorY - spikeH * 0.8, '#ffffff', 1.1, 0.75);
    }

    // 国王平台（右侧木台）
    this._drawWoodPlank(g, platX, floorY, innerR - platX, ft);

    // 可抽离木板（两块，独立节点；默认在固定木板下层，抽离时滑进固定木板下面被遮住）
    const slatLayer = this._newNode('slats', rv, 0, 0);
    this.slatLayer = slatLayer;
    const cyS = shelfY + shelfT / 2;
    const baseAX = innerL + geo.fixedW + geo.slatW / 2;
    const baseBX = innerL + geo.fixedW + geo.slatW * 1.5;
    geo.slatBaseAX = baseAX; geo.slatBaseBX = baseBX;
    this.slatNodeA = this._newNode('slatA', slatLayer, baseAX, cyS);
    this._drawSlatFigure(this.slatNodeA.addComponent(Graphics), geo.slatW, shelfT);
    this.slatNodeB = this._newNode('slatB', slatLayer, baseBX, cyS);
    this._drawSlatFigure(this.slatNodeB.addComponent(Graphics), geo.slatW, shelfT);

    // 固定木板（左 / 右，画在可抽离木板之上）
    const pg = this._newGfx(rv, 'planksG');
    this._drawWoodPlank(pg, innerL, shelfY, geo.fixedW, shelfT);
    this._drawWoodPlank(pg, innerR - geo.fixedW, shelfY, geo.fixedW, shelfT);

    // 国王
    const king = this._newNode('king', rv, geo.kingX, floorY);
    this.kingNode = king;
    const kg = this._newGfx(king, 'kingG');
    this._drawKingBody(kg, geo.kingScale);

    // 盾牌（独立节点，可倾斜抖动；物理碰撞体在 _buildPhysics 里单独建）
    const sh = this._newNode('shieldVis', rv, geo.shieldX, geo.shieldY);
    sh.angle = this.kingBaseAngle;
    this.shieldNode = sh;
    const sg = this._newGfx(sh, 'shieldG');
    this._drawShieldShape(sg, geo.shieldW + 6, geo.shieldH + 4);

    // 石头层（在房间之上）
    this.stoneLayer = this._newNode('stones', root, 0, 0);

    // 棋盘背景 + 方块层
    const bnode = this._newNode('board', root, 0, 0);
    this.boardGfx = this._newGfx(bnode, 'boardG');
    this._drawBoardBg();
    this.tileLayer = this._newNode('tiles', root, 0, 0);

    // 特效层
    this.fxGfx = this._newGfx(root, 'fxG');
  }

  /** 卡通 Q 版国王（本地坐标：脚底为原点，y 向上；S 为缩放） */
  private _drawKingBody(g: Graphics, S: number): void {
    const OUT = '#3d2136';
    const GOLD = '#ffd24a', GOLD_D = '#c8860e', GOLD_L = '#fff0a6';

    // 落地阴影
    g.fillColor = this._col('#000000', 0.26);
    g.ellipse(0, 2.2 * S, 30 * S, 5.5 * S); g.fill();

    // ===== 披风（身后）=====
    g.fillColor = this._col('#8c2b62');
    g.strokeColor = this._col('#4a1330');
    g.lineWidth = 2.2 * S;
    g.moveTo(-17 * S, 53 * S);
    g.bezierCurveTo(-30 * S, 42 * S, -35 * S, 18 * S, -31 * S, 4.5 * S);
    g.lineTo(31 * S, 4.5 * S);
    g.bezierCurveTo(35 * S, 18 * S, 30 * S, 42 * S, 17 * S, 53 * S);
    g.close(); g.fill(); g.stroke();
    // 披风亮面
    g.fillColor = this._col('#a84a80', 0.55);
    g.moveTo(-17 * S, 50 * S);
    g.bezierCurveTo(-27 * S, 40 * S, -31 * S, 20 * S, -28 * S, 9 * S);
    g.lineTo(-21 * S, 9 * S);
    g.bezierCurveTo(-23 * S, 22 * S, -21 * S, 38 * S, -13 * S, 49 * S);
    g.close(); g.fill();
    // 披风金边
    g.lineWidth = 2.6 * S; g.strokeColor = this._col(GOLD);
    g.moveTo(-30 * S, 8.2 * S); g.lineTo(30 * S, 8.2 * S); g.stroke();

    // ===== 鞋 =====
    g.fillColor = this._col('#6b3d1f'); g.strokeColor = this._col('#3d2110'); g.lineWidth = 2 * S;
    g.ellipse(-10 * S, 4.5 * S, 8.5 * S, 4.6 * S); g.fill(); g.stroke();
    g.ellipse(10 * S, 4.5 * S, 8.5 * S, 4.6 * S); g.fill(); g.stroke();

    // ===== 紫金长袍（钟形）=====
    g.fillColor = this._col('#8a63d6'); g.strokeColor = this._col(OUT); g.lineWidth = 2.4 * S;
    g.moveTo(-16 * S, 51 * S);
    g.bezierCurveTo(-23 * S, 42 * S, -28 * S, 24 * S, -26 * S, 8 * S);
    g.lineTo(26 * S, 8 * S);
    g.bezierCurveTo(28 * S, 24 * S, 23 * S, 42 * S, 16 * S, 51 * S);
    g.close(); g.fill(); g.stroke();
    // 长袍右侧阴影
    g.fillColor = this._col('#5b3ba8', 0.45);
    g.moveTo(10 * S, 50 * S);
    g.bezierCurveTo(18 * S, 38 * S, 21 * S, 22 * S, 21 * S, 8.5 * S);
    g.lineTo(25.4 * S, 8.5 * S);
    g.bezierCurveTo(27.2 * S, 24 * S, 22.6 * S, 41 * S, 15.4 * S, 50.4 * S);
    g.close(); g.fill();
    // 金下摆
    g.fillColor = this._col(GOLD); g.strokeColor = this._col(GOLD_D); g.lineWidth = 1.6 * S;
    g.roundRect(-25.6 * S, 7 * S, 51.2 * S, 5.2 * S, 2.2 * S); g.fill(); g.stroke();
    // 中襟金条
    g.roundRect(-2.4 * S, 12.2 * S, 4.8 * S, 36.5 * S, 2.2 * S); g.fill(); g.stroke();
    // 金腰带 + 宝石
    g.roundRect(-18.5 * S, 27 * S, 37 * S, 6 * S, 2.8 * S); g.fill(); g.stroke();
    g.fillColor = this._col('#e63950'); g.strokeColor = this._col(GOLD_L); g.lineWidth = 1.4 * S;
    g.circle(0, 30 * S, 3 * S); g.fill(); g.stroke();

    // ===== 左臂（叉腰）=====
    g.fillColor = this._col('#7a54c8'); g.strokeColor = this._col(OUT); g.lineWidth = 2.2 * S;
    g.roundRect(-29 * S, 32 * S, 11 * S, 17 * S, 5.5 * S); g.fill(); g.stroke();
    g.fillColor = this._col(GOLD); g.lineWidth = 1.4 * S; g.strokeColor = this._col(GOLD_D);
    g.roundRect(-29 * S, 32 * S, 11 * S, 4.2 * S, 2 * S); g.fill(); g.stroke();
    g.fillColor = this._col('#ffd9b3'); g.strokeColor = this._col(OUT); g.lineWidth = 2 * S;
    g.circle(-23.5 * S, 31.5 * S, 4.6 * S); g.fill(); g.stroke();

    // ===== 白毛领（披肩）=====
    const fur = (cx: number, cy: number, r: number) => {
      g.fillColor = this._col('#fbfbfd'); g.strokeColor = this._col('#b7b7cc'); g.lineWidth = 1.6 * S;
      g.circle(cx * S, cy * S, r * S); g.fill(); g.stroke();
    };
    fur(-17, 50.5, 5.6); fur(17, 50.5, 5.6); fur(-10.5, 52.5, 6.4); fur(10.5, 52.5, 6.4); fur(0, 51, 6.8);

    // ===== 头 =====
    g.fillColor = this._col('#ffd9b3'); g.strokeColor = this._col(OUT); g.lineWidth = 2.4 * S;
    g.circle(0, 68 * S, 17 * S); g.fill(); g.stroke();
    // 耳朵
    g.fillColor = this._col('#ffd0a4'); g.lineWidth = 2 * S;
    g.circle(-17 * S, 67 * S, 3.6 * S); g.fill(); g.stroke();
    g.circle(17 * S, 67 * S, 3.6 * S); g.fill(); g.stroke();
    // 腮红
    g.fillColor = this._col('#ff9e9e', 0.55);
    g.circle(-11.2 * S, 62.5 * S, 3.4 * S); g.fill();
    g.circle(11.2 * S, 62.5 * S, 3.4 * S); g.fill();

    // ===== 大胡子（云朵状，盖住下半张脸）=====
    const beard = (cx: number, cy: number, r: number) => {
      g.fillColor = this._col('#ffffff'); g.strokeColor = this._col('#b7b7cc'); g.lineWidth = 1.8 * S;
      g.circle(cx * S, cy * S, r * S); g.fill(); g.stroke();
    };
    beard(-10.5, 58.5, 6.4); beard(10.5, 58.5, 6.4); beard(-5.6, 55.6, 6.8); beard(5.6, 55.6, 6.8); beard(0, 52.4, 6.6);
    g.fillColor = this._col('#ffffff');
    g.circle(0, 59 * S, 8.6 * S); g.fill();
    // 八字胡
    g.fillColor = this._col('#ffffff'); g.strokeColor = this._col('#b7b7cc'); g.lineWidth = 1.8 * S;
    g.ellipse(-5 * S, 63.8 * S, 5.2 * S, 3.4 * S); g.fill(); g.stroke();
    g.ellipse(5 * S, 63.8 * S, 5.2 * S, 3.4 * S); g.fill(); g.stroke();

    // ===== 眼睛、眉毛、鼻子 =====
    g.fillColor = this._col('#2b1a12');
    g.ellipse(-6.4 * S, 69.6 * S, 2.2 * S, 2.8 * S); g.fill();
    g.ellipse(6.4 * S, 69.6 * S, 2.2 * S, 2.8 * S); g.fill();
    g.fillColor = this._col('#ffffff');
    g.circle(-5.8 * S, 70.6 * S, 0.9 * S); g.fill();
    g.circle(7.0 * S, 70.6 * S, 0.9 * S); g.fill();
    // 白眉毛
    g.lineWidth = 2.6 * S; g.strokeColor = this._col('#f4f4f8');
    g.moveTo(-9.6 * S, 73.4 * S); g.quadraticCurveTo(-6.4 * S, 75.6 * S, -3.2 * S, 73.8 * S); g.stroke();
    g.moveTo(9.6 * S, 73.4 * S); g.quadraticCurveTo(6.4 * S, 75.6 * S, 3.2 * S, 73.8 * S); g.stroke();
    // 鼻子
    g.fillColor = this._col('#ffb38a'); g.strokeColor = this._col('#c9764e'); g.lineWidth = 1.4 * S;
    g.circle(0, 66.4 * S, 3.0 * S); g.fill(); g.stroke();

    // ===== 右臂（举盾，伸向画面右侧）=====
    g.fillColor = this._col('#7a54c8'); g.strokeColor = this._col(OUT); g.lineWidth = 2.2 * S;
    g.roundRect(14 * S, 35 * S, 17 * S, 9.5 * S, 4.5 * S); g.fill(); g.stroke();
    g.fillColor = this._col(GOLD); g.strokeColor = this._col(GOLD_D); g.lineWidth = 1.4 * S;
    g.roundRect(25 * S, 35 * S, 5.5 * S, 9.5 * S, 2.4 * S); g.fill(); g.stroke();
    g.fillColor = this._col('#ffd9b3'); g.strokeColor = this._col(OUT); g.lineWidth = 2 * S;
    g.circle(33 * S, 39.8 * S, 4.6 * S); g.fill(); g.stroke();

    // ===== 金皇冠（三尖）=====
    g.fillColor = this._col(GOLD); g.strokeColor = this._col(GOLD_D); g.lineWidth = 2.2 * S;
    g.moveTo(-13.5 * S, 82 * S);
    g.lineTo(-14.5 * S, 97 * S);
    g.lineTo(-6.2 * S, 90 * S);
    g.lineTo(0, 100 * S);
    g.lineTo(6.2 * S, 90 * S);
    g.lineTo(14.5 * S, 97 * S);
    g.lineTo(13.5 * S, 82 * S);
    g.close(); g.fill(); g.stroke();
    // 冠带
    g.roundRect(-13.8 * S, 79.6 * S, 27.6 * S, 6.4 * S, 2.4 * S); g.fill(); g.stroke();
    g.fillColor = this._col(GOLD_L, 0.75); g.roundRect(-11 * S, 83.4 * S, 22 * S, 1.8 * S, 0.9 * S); g.fill();
    // 宝石
    g.fillColor = this._col('#e63950'); g.strokeColor = this._col(GOLD_L); g.lineWidth = 1.2 * S;
    g.circle(0, 85.8 * S, 2.5 * S); g.fill(); g.stroke();
    g.fillColor = this._col('#4aa3ff'); g.strokeColor = this._col('#cbe6ff'); g.lineWidth = 1.0 * S;
    g.circle(-7.5 * S, 85.6 * S, 1.5 * S); g.fill(); g.stroke();
    g.circle(7.5 * S, 85.6 * S, 1.5 * S); g.fill(); g.stroke();
    // 尖顶小球
    g.fillColor = this._col(GOLD_L); g.strokeColor = this._col(GOLD_D); g.lineWidth = 1.4 * S;
    g.circle(-14.5 * S, 97 * S, 2.2 * S); g.fill(); g.stroke();
    g.circle(0, 100 * S, 2.4 * S); g.fill(); g.stroke();
    g.circle(14.5 * S, 97 * S, 2.2 * S); g.fill(); g.stroke();
  }

  /** 盾牌（本地坐标：中心为原点，y 向上） */
  private _drawShieldShape(g: Graphics, w: number, h: number): void {
    const r = w * 0.42;
    // 外金边
    g.fillColor = this._col('#c8860e'); g.strokeColor = this._col('#8a5a12'); g.lineWidth = 2;
    g.roundRect(-w / 2, -h / 2, w, h, r); g.fill(); g.stroke();
    g.fillColor = this._col('#ffd24a');
    g.roundRect(-w / 2 + 1.8, -h / 2 + 1.8, w - 3.6, h - 3.6, r - 1.6); g.fill();
    // 紫色盾面
    g.fillColor = this._col('#6c40bd'); g.strokeColor = this._col('#ffec9e'); g.lineWidth = 1.4;
    g.roundRect(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, Math.max(2, r - 3.6)); g.fill(); g.stroke();
    // 金色十字
    g.fillColor = this._col('#ffe08a');
    g.roundRect(-1.9, -h / 2 + 8, 3.8, h - 16, 1.8); g.fill();
    g.roundRect(-w / 2 + 6, -2.2, w - 12, 4.4, 2); g.fill();
    // 中心宝石
    g.fillColor = this._col('#e63950'); g.strokeColor = this._col('#ffd1dc'); g.lineWidth = 1.3;
    g.circle(0, 0, Math.min(4.2, w * 0.22)); g.fill(); g.stroke();
    // 高光
    g.fillColor = this._col('#ffffff', 0.26);
    g.roundRect(-w / 2 + 5.5, h / 2 - 5.5 - (h - 12) * 0.26, w - 11, (h - 12) * 0.26, 3); g.fill();
  }

  /* ============================================================
     物理世界搭建（静态碰撞体 / 可抽离木板 / 传感器 / 盾牌）
     ============================================================ */
  private _addStaticBox(cx: number, cy: number, w: number, h: number, opt?: any): any {
    opt = opt || {};
    const parent = opt.parent || this.roomVisual || this.playRoot!;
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
    const { innerL, innerR, roomTop, roomBottom, shelfY, shelfT, floorY, floorT, chamberTop, platX, fixedW, slatW, spikeH } = geo;

    // 左右厚墙 + 顶棚
    this._addStaticBox(innerL - 5, (roomTop + roomBottom) / 2, 10, roomBottom - roomTop + 30, { name: 'wallL', friction: 0.12, restitution: 0.04 });
    this._addStaticBox(innerR + 5, (roomTop + roomBottom) / 2, 10, roomBottom - roomTop + 30, { name: 'wallR', friction: 0.12, restitution: 0.04 });
    this._addStaticBox(this.W / 2, roomTop - 6, innerR - innerL + 30, 10, { name: 'ceil', friction: 0.12, restitution: 0.03 });

    // 固定木板（左 / 右），储石槽的两侧底板
    const cy = shelfY + shelfT / 2;
    this._addStaticBox(innerL + fixedW / 2, cy, fixedW, shelfT + 4, { name: 'shelfL', friction: 0.22, restitution: 0.03 });
    this._addStaticBox(innerR - fixedW / 2, cy, fixedW, shelfT + 4, { name: 'shelfR', friction: 0.22, restitution: 0.03 });
    // 中间两块可抽离木板（关闭时有碰撞；抽离时关闭碰撞打开机关口）
    const boxA = this._addStaticBox(innerL + fixedW + slatW / 2, cy, slatW + 1, shelfT + 4, { name: 'slatA', friction: 0.22, restitution: 0.03 });
    const boxB = this._addStaticBox(innerL + fixedW + slatW * 1.5, cy, slatW + 1, shelfT + 4, { name: 'slatB', friction: 0.22, restitution: 0.03 });
    this.slatColA = boxA.collider;
    this.slatColB = boxB.collider;

    // 地板（整条）
    this._addStaticBox((innerL + innerR) / 2, floorY + floorT / 2, innerR - innerL, floorT + 4, { name: 'floor', friction: 0.18, restitution: 0.03 });

    // 尖刺坑传感器（覆盖尖刺齿区域）
    const pitW = platX - innerL;
    this.pitSensor = this._addStaticBox(innerL + pitW / 2, floorY - spikeH * 0.4, pitW, spikeH + 10, {
      name: 'pitSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });

    // 左侧壁刺传感器
    this.wallSpikeSensor = this._addStaticBox(innerL + 10, (chamberTop + floorY) / 2, 20, Math.max(10, floorY - chamberTop - 4), {
      name: 'wallSpikeSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });

    // 国王平台传感器（石头落到国王平台 / 盾牌区域即销毁计数）
    const platW = innerR - platX;
    this.platSensor = this._addStaticBox(platX + platW / 2, (chamberTop + floorY) / 2 + 2, platW + 2, floorY - chamberTop + 10, {
      name: 'platformSensor', sensor: true, contact: true, onContact: this._onHazardContact
    });

    // 国王盾牌（实体碰撞体，石头撞上即碎裂并计数）
    this.shieldBody = this._addStaticBox(geo.shieldX, geo.shieldY, geo.shieldW, geo.shieldH, {
      name: 'shield', angle: this.kingBaseAngle, friction: 0.05, restitution: 0.25, contact: true, onContact: this._onHazardContact
    });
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
     机关木板：震动 → 抽离开口 → 保持 → 合拢
     ============================================================ */
  private _triggerHatch(): void {
    if (this.hatchT >= 0) { if (this.hatchQueue < 4) this.hatchQueue++; return; }
    this.hatchT = 0;
    this._sStone();
    this._wakeAllStones();
  }
  /** 唤醒所有休眠刚体：Box2D 中静态挡板失效不会主动唤醒已休眠的石头，必须手动唤醒机关才会真正落石 */
  private _wakeAllStones(): void {
    for (let i = 0; i < this.stones.length; i++) {
      const rb: any = this.stones[i].body;
      if (!rb) continue;
      try { if (typeof rb.wakeUp === 'function') rb.wakeUp(); } catch (e) {}
    }
  }
  private _setHatch(k: number): void {
    const geo = this.geo;
    if (!geo || geo.slatW == null) return;
    k = Math.max(0, Math.min(1, k));
    this.hatchK = k;
    const wantOpen = k > 0.32;
    if (wantOpen !== this.hatchOpen) {
      this.hatchOpen = wantOpen;
      const en = !wantOpen;
      try { if (this.slatColA) this.slatColA.enabled = en; } catch (e) {}
      try { if (this.slatColB) this.slatColB.enabled = en; } catch (e1) {}
      this._wakeAllStones();
    }
    const dx = geo.slatW * 0.94 * k;
    try {
      if (this.slatNodeA) this.slatNodeA.setPosition(geo.slatBaseAX - dx, -(geo.shelfY + geo.shelfT / 2), 0);
      if (this.slatNodeB) this.slatNodeB.setPosition(geo.slatBaseBX + dx, -(geo.shelfY + geo.shelfT / 2), 0);
    } catch (e2) {}
  }
  private _updateHatch(dt: number): void {
    if (this.hatchT < 0) return;
    this.hatchT += dt;
    const t = this.hatchT;
    let k = 0;
    if (t < 0.07) { k = 0; this.roomShakeT = Math.max(this.roomShakeT, 0.07); }
    else if (t < 0.19) k = (t - 0.07) / 0.12;
    else if (t < 0.74) k = 1;
    else if (t < 0.90) k = 1 - (t - 0.74) / 0.16;
    else k = 0;
    this._setHatch(k);
    if (t >= 0.90) {
      this.hatchT = -1;
      this._setHatch(0);
      if (this.hatchQueue > 0 && this.state === 'playing') {
        this.hatchQueue--;
        this._triggerHatch();
      }
    }
  }

  /* ============================================================
     石头：对象池 + 动态刚体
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
    rb.linearDamping = 0.22;
    rb.angularDamping = 0.85;
    rb.fixedRotation = false;
    rb.bullet = false;
    rb.allowSleep = true;
    rb.enabledContactListener = true;

    const col: any = n.addComponent(CircleCollider2D);
    col.radius = r * 0.95;
    col.offset = new Vec2(0, 0);
    col.friction = 0.42;
    col.restitution = 0.05;
    col.density = 1.15;
    try { if (col.apply) col.apply(); } catch (e) {}

    n.active = false;
    this.stoneLayer!.addChild(n);
    const st: Stone = { node: n, body: rb, col: col, r: r, seed: seed, inWorld: false, pendingKill: false, killBy: '' };
    (n as any).__stone = st;
    return st;
  }

  /** 大块岩石（本地坐标：中心为原点，y 向上） */
  private _drawStone(g: Graphics, r: number, seed: number): void {
    const n = 11;
    const pts: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      const rad = r * (0.9 + 0.08 * Math.sin(seed * 1.37 + i * 2.1));
      pts.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    // 底影
    g.fillColor = this._col('#000000', 0.22);
    g.ellipse(0, -r * 0.78, r * 0.82, r * 0.22); g.fill();
    // 岩体
    g.fillColor = this._col('#8d909b');
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.close(); g.fill();
    // 左上受光面
    g.fillColor = this._col('#b7bbc6', 0.85);
    g.moveTo(pts[6][0] * 0.9, pts[6][1] * 0.9);
    g.lineTo(pts[7][0] * 0.88, pts[7][1] * 0.88);
    g.lineTo(pts[8][0] * 0.86, pts[8][1] * 0.86);
    g.lineTo(pts[9][0] * 0.86, pts[9][1] * 0.86);
    g.lineTo(pts[10][0] * 0.88, pts[10][1] * 0.88);
    g.lineTo(pts[0][0] * 0.9, pts[0][1] * 0.9);
    g.lineTo(pts[1][0] * 0.74, pts[1][1] * 0.74);
    g.lineTo(-r * 0.2, r * 0.35);
    g.lineTo(-r * 0.42, r * 0.1);
    g.close(); g.fill();
    // 右下暗面
    g.fillColor = this._col('#676a74', 0.65);
    g.moveTo(r * 0.15, -r * 0.72);
    g.lineTo(r * 0.72, -r * 0.42);
    g.lineTo(r * 0.8, r * 0.08);
    g.lineTo(r * 0.3, -r * 0.18);
    g.close(); g.fill();
    // 高光点
    g.fillColor = this._col('#dfe3ec', 0.7);
    g.circle(-r * 0.3, r * 0.36, r * 0.17); g.fill();
    // 描边
    g.lineWidth = Math.max(1.3, r * 0.12); g.strokeColor = this._col('#44474f');
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.close(); g.stroke();
    // 橙色裂纹（跟录屏里的石头一致）
    g.lineWidth = Math.max(1.2, r * 0.1); g.strokeColor = this._col('#e08a3c', 0.95);
    g.moveTo(r * 0.08, r * 0.62); g.lineTo(r * 0.26, r * 0.14); g.lineTo(r * 0.04, -r * 0.16); g.lineTo(r * 0.22, -r * 0.52); g.stroke();
    if (seed % 2 === 0) { g.moveTo(-r * 0.52, -r * 0.12); g.lineTo(-r * 0.22, -r * 0.34); g.stroke(); }
    else { g.moveTo(-r * 0.36, r * 0.3); g.lineTo(-r * 0.08, r * 0.1); g.stroke(); }
  }

  private _spawnOneFromTop(): boolean {
    const geo = this.geo, r = this.stoneRadius;
    let st: Stone | null = this.pool.length ? (this.pool.pop() as Stone) : null;
    if (!st) {
      if (this.createdCount >= MAX_ACTIVE_STONES) return false;
      st = this._createStone();
      this.createdCount++;
    }
    const x1 = geo.innerL + r + 2, x2 = geo.innerR - r - 2;
    const x = x1 + Math.random() * Math.max(1, x2 - x1);
    const y = geo.roomTop + r + 1.5 + Math.random() * 3;
    st.pendingKill = false;
    st.killBy = '';
    st.inWorld = true;
    try {
      st.node.setPosition(x, -y, 0);
      st.node.angle = Math.random() * 360;
      st.node.active = true;
      const b = st.body;
      b.linearVelocity = new Vec2(((Math.random() - 0.5) * 20) / PHYSICS_PTM, 0);
      b.angularVelocity = (Math.random() - 0.5) * 2.2;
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
     棋盘：标准滑动交换三消
     ============================================================ */
  private _randColor(): number {
    return Math.floor(Math.random() * NUM_COLORS);
  }
  private _cellCenter(idx: number): { x: number; y: number } {
    const b = this.geo.board;
    const r = Math.floor(idx / COLS), c = idx % COLS;
    return { x: b.x + c * (b.cell + b.gap) + b.cell / 2, y: b.y + r * (b.cell + b.gap) + b.cell / 2 };
  }
  /** 找出棋盘上所有横/竖 ≥3 连的格子下标 */
  private _findMatches(): number[] {
    const mark: any = {};
    for (let r = 0; r < ROWS; r++) {
      let start = 0;
      for (let c = 1; c <= COLS; c++) {
        const v0 = this.grid[r * COLS + start];
        const same = c < COLS && v0 >= 0 && this.grid[r * COLS + c] === v0;
        if (!same) {
          const len = c - start;
          if (len >= 3 && v0 >= 0) { for (let k = start; k < c; k++) mark[r * COLS + k] = true; }
          start = c;
        }
      }
    }
    for (let c = 0; c < COLS; c++) {
      let start = 0;
      for (let r = 1; r <= ROWS; r++) {
        const v0 = this.grid[start * COLS + c];
        const same = r < ROWS && v0 >= 0 && this.grid[r * COLS + c] === v0;
        if (!same) {
          const len = r - start;
          if (len >= 3 && v0 >= 0) { for (let k = start; k < r; k++) mark[k * COLS + c] = true; }
          start = r;
        }
      }
    }
    const out: number[] = [];
    for (const k in mark) if (mark[k]) out.push(Number(k));
    return out;
  }
  /** 某个格子是否处于 ≥3 的横/竖连线中 */
  private _wouldMatch(r: number, c: number): boolean {
    const v = this.grid[r * COLS + c];
    if (v < 0) return false;
    let cnt = 1;
    for (let k = c - 1; k >= 0 && this.grid[r * COLS + k] === v; k--) cnt++;
    for (let k = c + 1; k < COLS && this.grid[r * COLS + k] === v; k++) cnt++;
    if (cnt >= 3) return true;
    cnt = 1;
    for (let k = r - 1; k >= 0 && this.grid[k * COLS + c] === v; k--) cnt++;
    for (let k = r + 1; k < ROWS && this.grid[k * COLS + c] === v; k++) cnt++;
    return cnt >= 3;
  }
  /** 棋盘是否还有“可走步”（交换任意相邻两块后能形成三连） */
  private _hasValidMove(): boolean {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        if (c + 1 < COLS) {
          const j = i + 1;
          const t = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t;
          const ok = this._wouldMatch(r, c) || this._wouldMatch(r, c + 1);
          const t2 = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t2;
          if (ok) return true;
        }
        if (r + 1 < ROWS) {
          const j = i + COLS;
          const t = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t;
          const ok = this._wouldMatch(r, c) || this._wouldMatch(r + 1, c);
          const t2 = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t2;
          if (ok) return true;
        }
      }
    }
    return false;
  }
  /** 生成一个开局棋盘：4 色、无初始三连、保证有可走步 */
  private _createBoard(): void {
    this.grid = new Array(COLS * ROWS).fill(0);
    for (let attempt = 0; attempt < 60; attempt++) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const banned: any = {};
          if (c >= 2 && this.grid[r * COLS + c - 1] === this.grid[r * COLS + c - 2]) banned[this.grid[r * COLS + c - 1]] = true;
          if (r >= 2 && this.grid[(r - 1) * COLS + c] === this.grid[(r - 2) * COLS + c]) banned[this.grid[(r - 1) * COLS + c]] = true;
          const opts: number[] = [];
          for (let k = 0; k < NUM_COLORS; k++) if (!banned[k]) opts.push(k);
          this.grid[r * COLS + c] = opts[Math.floor(Math.random() * opts.length)];
        }
      }
      if (this._findMatches().length === 0 && this._hasValidMove()) return;
    }
    // 兜底：手工构造一个一定成立的局面
    for (let i = 0; i < COLS * ROWS; i++) this.grid[i] = (Math.floor(i / COLS) + (i % COLS) * 2) % NUM_COLORS;
    this.grid[0] = 0; this.grid[1] = 1; this.grid[2] = 0; this.grid[COLS] = 0; this.grid[COLS + 1] = 0;
    this.grid[2 * COLS + 1] = 1;
  }

  private _renderTile(t: Tile): void {
    const g = t.g;
    const s = this.geo.board.cell;
    const c = TILE_COLORS[t.color];
    g.clear();
    // 底座（下沿深色 + 主体 + 高光）
    g.fillColor = this._col('#6c819e', 0.9); g.roundRect(-s / 2, -s / 2 - 1.4, s, s, 6); g.fill();
    g.fillColor = this._col('#b9c8db'); g.roundRect(-s / 2, -s / 2, s, s, 6); g.fill();
    g.lineWidth = 1.4; g.strokeColor = this._col('#7d92ad'); g.roundRect(-s / 2, -s / 2, s, s, 6); g.stroke();
    g.fillColor = this._col('#ffffff', 0.24); g.roundRect(-s / 2 + 2, s / 2 - 2 - s * 0.36, s - 4, s * 0.36, 4); g.fill();
    // 彩色圆 + 「+」号
    const rad = s * 0.40;
    g.fillColor = this._col(c.fill); g.circle(0, 0, rad); g.fill();
    g.lineWidth = Math.max(1.4, s * 0.055); g.strokeColor = this._col(c.dark); g.circle(0, 0, rad); g.stroke();
    g.fillColor = this._col('#ffffff', 0.25); g.circle(-rad * 0.25, rad * 0.28, rad * 0.42); g.fill();
    const pl = s * 0.42, pt = Math.max(2.2, s * 0.12);
    g.fillColor = this._col('#ffffff', 0.96);
    g.roundRect(-pl / 2, -pt / 2, pl, pt, pt / 2); g.fill();
    g.roundRect(-pt / 2, -pl / 2, pt, pl, pt / 2); g.fill();
  }
  private _acquireTile(color: number): Tile {
    let t: Tile | null = this.tilePool.length ? (this.tilePool.pop() as Tile) : null;
    if (!t) {
      const node = this._newNode('tile', this.tileLayer, 0, 0);
      const g = node.addComponent(Graphics);
      t = { node: node, g: g, color: color, x: 0, y: 0 };
    } else {
      t.color = color;
      try { t.node.active = true; t.node.setScale(1, 1, 1); t.node.angle = 0; } catch (e) {}
    }
    this._renderTile(t);
    return t;
  }
  private _releaseTile(t: Tile): void {
    try { t.node.active = false; } catch (e) {}
    this.tilePool.push(t);
  }
  private _renderAllTiles(): void {
    for (let i = 0; i < this.tileAt.length; i++) {
      const old = this.tileAt[i];
      if (old) this._releaseTile(old);
    }
    this.tileAt = new Array(COLS * ROWS).fill(null);
    for (let i = 0; i < COLS * ROWS; i++) {
      const t = this._acquireTile(this.grid[i]);
      const p = this._cellCenter(i);
      t.x = p.x; t.y = p.y;
      try { t.node.setPosition(p.x, -p.y, 0); } catch (e) {}
      this.tileAt[i] = t;
    }
  }

  private _startAnim(kind: string, dur: number, moves: MoveAnim[], cb: (() => void) | null, ease: string): void {
    this.anim = { kind: kind, t: 0, dur: Math.max(0.01, dur), moves: moves, cb: cb, ease: ease };
  }
  private _updateAnim(dt: number): void {
    const a = this.anim;
    if (!a) return;
    a.t += dt;
    const moves = a.moves;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const d = m.dur || a.dur;
      const k = Math.max(0, Math.min(1, (a.t - (m.delay || 0)) / d));
      let e = k;
      if (a.ease === 'outCubic') e = 1 - Math.pow(1 - k, 3);
      else if (a.ease === 'inOut') e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      if (m.scale) {
        const sc = 0.25 + 0.75 * e;
        m.tile.x = m.x1; m.tile.y = m.y1;
        try { m.tile.node.setPosition(m.x1, -m.y1, 0); m.tile.node.setScale(sc, sc, 1); } catch (err) {}
      } else {
        const x = m.x0 + (m.x1 - m.x0) * e;
        const y = m.y0 + (m.y1 - m.y0) * e;
        m.tile.x = x; m.tile.y = y;
        try { m.tile.node.setPosition(x, -y, 0); } catch (err2) {}
      }
    }
    if (a.t >= a.dur) {
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        m.tile.x = m.x1; m.tile.y = m.y1;
        try { m.tile.node.setPosition(m.x1, -m.y1, 0); if (m.scale) m.tile.node.setScale(1, 1, 1); } catch (e0) {}
      }
      this.anim = null;
      if (a.cb) a.cb();
    }
  }

  /** 玩家滑动交换两个相邻方块 */
  private _trySwap(idx1: number, idx2: number): void {
    if (this.boardBusy || this.anim || this.state !== 'playing' || this.paused || this.modal) return;
    const t1 = this.tileAt[idx1], t2 = this.tileAt[idx2];
    if (!t1 || !t2) return;
    this.boardBusy = true;
    this._soundUnlock();
    const p1 = this._cellCenter(idx1), p2 = this._cellCenter(idx2);
    const c1 = this.grid[idx1], c2 = this.grid[idx2];
    // 逻辑交换
    this.grid[idx1] = c2; this.grid[idx2] = c1;
    this.tileAt[idx1] = t2; this.tileAt[idx2] = t1;
    this._sfx(480, 0.05, 'triangle', 0.04);
    this._startAnim('swap', 0.13, [
      { tile: t1, x0: t1.x, y0: t1.y, x1: p2.x, y1: p2.y },
      { tile: t2, x0: t2.x, y0: t2.y, x1: p1.x, y1: p1.y },
    ], () => {
      if (this.state !== 'playing') { this.boardBusy = false; return; }
      const m = this._findMatches();
      if (m.length) {
        this.chain = 0;
        this._resolveStep();
      } else {
        // 凑不成三连 → 换回原位
        this.grid[idx1] = c1; this.grid[idx2] = c2;
        this.tileAt[idx1] = t1; this.tileAt[idx2] = t2;
        this._sfx(200, 0.08, 'square', 0.035);
        this._startAnim('swap', 0.13, [
          { tile: t1, x0: t1.x, y0: t1.y, x1: p1.x, y1: p1.y },
          { tile: t2, x0: t2.x, y0: t2.y, x1: p2.x, y1: p2.y },
        ], () => {
          this.boardBusy = false;
          this._addRing(p1.x, p1.y, this.geo.board.cell * 0.4, '#ffffff', 0.2);
          this._addRing(p2.x, p2.y, this.geo.board.cell * 0.4, '#ffffff', 0.2);
          this._toast('这一步凑不成三连，已换回原位');
        }, 'inOut');
      }
    }, 'inOut');
  }

  /** 清除若干格子：特效 + 回收方块节点，返回清除数量 */
  private _clearCells(idxs: number[]): number {
    const cell = this.geo.board.cell;
    let cleared = 0;
    for (let i = 0; i < idxs.length; i++) {
      const idx = idxs[i];
      if (idx < 0 || idx >= COLS * ROWS) continue;
      const val = this.grid[idx];
      if (val < 0) continue;
      const t = this.tileAt[idx];
      const p = this._cellCenter(idx);
      const col = TILE_COLORS[val].fx;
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
      if (t) this._releaseTile(t);
      this.grid[idx] = -1;
      this.tileAt[idx] = null;
      cleared++;
    }
    return cleared;
  }

  /** 消除 → 方块下落补位 → 顶部补充 → 连锁判定（标准三消循环） */
  private _resolveStep(): void {
    if (this.state !== 'playing') { this.boardBusy = false; return; }
    const m = this._findMatches();
    if (!m.length) { this._endCascade(); return; }
    this.chain++;
    const n = this._clearCells(m);
    if (!n) { this._endCascade(); return; }
    this.clearedTiles += n;
    this._onMatchCleared(n);
    this._startAnim('wait', 0.07, [], () => {
      if (this.state !== 'playing') { this.boardBusy = false; return; }
      this._applyGravityAndRefill(() => { this._resolveStep(); });
    }, 'linear');
  }

  private _applyGravityAndRefill(done: () => void): void {
    const b = this.geo.board;
    const step = b.cell + b.gap;
    const moves: MoveAnim[] = [];
    let total = 0.1;
    for (let c = 0; c < COLS; c++) {
      let write = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) {
        const idx = r * COLS + c;
        if (this.grid[idx] >= 0) {
          const t = this.tileAt[idx];
          if (t && write !== r) {
            this.grid[write * COLS + c] = this.grid[idx];
            this.grid[idx] = -1;
            this.tileAt[write * COLS + c] = t;
            this.tileAt[idx] = null;
            const p = this._cellCenter(write * COLS + c);
            const dist = write - r;
            const dur = 0.12 + Math.min(0.16, dist * 0.035);
            moves.push({ tile: t, x0: t.x, y0: t.y, x1: p.x, y1: p.y, dur: dur, delay: 0 });
            if (dur > total) total = dur;
          }
          write--;
        }
      }
      // 顶部补充新方块（原地弹入，不越过棋盘上沿）
      const count = write + 1;
      for (let r = write; r >= 0; r--) {
        const color = this._randColor();
        const t = this._acquireTile(color);
        const p = this._cellCenter(r * COLS + c);
        this.grid[r * COLS + c] = color;
        this.tileAt[r * COLS + c] = t;
        const dur = 0.16 + Math.min(0.1, (write - r) * 0.02);
        const delay = Math.min(0.1, (write - r) * 0.02);
        moves.push({ tile: t, x0: p.x, y0: p.y, x1: p.x, y1: p.y, dur: dur, delay: delay, scale: true });
        if (dur + delay > total) total = dur + delay;
      }
      if (count > 0 && moves.length === 0) total = 0.15;
    }
    if (!moves.length) { done(); return; }
    this._startAnim('fall', total, moves, done, 'outCubic');
  }

  private _endCascade(): void {
    if (this.state === 'playing' && !this._hasValidMove()) {
      this._shuffleBoard();
      this._toast('没有可走步，棋盘已自动重排');
    }
    this.boardBusy = false;
    this._refreshHud();
  }

  /** 重排整个棋盘（保证无初始三连且一定有可走步） */
  private _shuffleBoard(): void {
    const colors: number[] = [];
    for (let i = 0; i < COLS * ROWS; i++) colors.push(this.grid[i] >= 0 ? this.grid[i] : this._randColor());
    let ok = false;
    for (let attempt = 0; attempt < 100 && !ok; attempt++) {
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = colors[i]; colors[i] = colors[j]; colors[j] = t;
      }
      for (let i = 0; i < COLS * ROWS; i++) this.grid[i] = colors[i];
      ok = this._findMatches().length === 0 && this._hasValidMove();
    }
    if (!ok) {
      this._createBoard();
      this._renderAllTiles();
      return;
    }
    for (let i = 0; i < COLS * ROWS; i++) {
      const t = this.tileAt[i];
      if (t) { t.color = this.grid[i]; this._renderTile(t); }
    }
    const b = this.geo.board;
    this._addRing(b.x + b.size / 2, b.y + b.size / 2, b.size * 0.52, '#9fd0ff', 0.32);
  }

  /** 消除后的统一反馈：飘字 / 震动 / 触发木板抽离机关 / 顶部按批补石 / 分数与进度 */
  private _onMatchCleared(n: number): void {
    const geo = this.geo;
    this._addFloater('+' + n + ' 方块', this.W / 2, geo.board.y - 10, '#fff3b0', 15);
    if (this.chain > 1) this._addFloater('连锁 ×' + this.chain + '！', this.W / 2, geo.board.y + 22, '#9fd0ff', 14);
    this._addFloater('机关震动 · 木板抽离放石！', this.W / 2, geo.shelfY - 12, '#ffd28a', 12.5);
    this._addRing(this.W / 2, geo.shelfY + geo.shelfT / 2, geo.roomW * 0.34, '#ffd28a', 0.3);
    this.roomShakeT = Math.max(this.roomShakeT, 0.24);
    this.kingPulseT = Math.max(this.kingPulseT, 0.36);
    this._triggerHatch();
    // 顶部补石：消除越多补得越多（不超过储石槽容量、不超预备队）
    if (this.reserve > 0) {
      const inflight = this.stones.length + this.spawnQueue;
      const room = Math.max(0, this.pileMax - inflight);
      const add = Math.min(this.reserve, room, Math.max(1, Math.round(n * this.spawnPerTile)));
      if (add > 0) { this.reserve -= add; this.spawnQueue += add; }
    }
    this._sPop(n);
    this._refreshHud();
  }

  /** 炸弹道具：炸掉 3×3 区域，然后进入正常的补位 / 连锁流程 */
  private _detonate(idx: number): void {
    if (this.state !== 'playing' || this.boardBusy || this.anim) return;
    const r0 = Math.floor(idx / COLS), c0 = idx % COLS;
    const idxs: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const rr = r0 + dr, cc = c0 + dc;
        if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) continue;
        const i = rr * COLS + cc;
        if (this.grid[i] >= 0) idxs.push(i);
      }
    }
    const p = this._cellCenter(idx);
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
    this.roomShakeT = Math.max(this.roomShakeT, 0.3);
    const n = this._clearCells(idxs);
    if (!n) { this.boardBusy = false; return; }
    this.boardBusy = true;
    this.clearedTiles += n;
    this.chain = 1;
    this._onMatchCleared(n);
    this._startAnim('wait', 0.07, [], () => {
      if (this.state !== 'playing') { this.boardBusy = false; return; }
      this._applyGravityAndRefill(() => { this._resolveStep(); });
    }, 'linear');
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
    if (this.boardBusy || this.anim) { this._toast('等方块落稳再用道具'); return; }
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
      this._toast('炸弹已就绪：点棋盘任意位置炸掉周围 3×3');
      this._sfx(300, 0.1, 'square', 0.04);
    } else if (key === 'shuffle') {
      this._shuffleBoard();
      this._toast('已重排棋盘，保证有可走步');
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
    this.toastLabel = this._label(root, '', 12.5, '#fff4c2', true, W / 2, geo.roomTop + geo.roomH * 0.55, W - 36, 'center', 3, '#2a0d00');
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

    const back = this.hudRects.back, help = this.hudRects.help;
    this._rr(g, back.x, back.y, back.w, back.h, 8, '#4a2f3f', '#f0b45a', 1.5);
    this._rr(g, help.x, help.y, help.w, help.h, 9, '#3b6ed6', '#bcd6ff', 1.5);
    if (this.backLabel) this.backLabel.label.string = '‹ 主界面';
    if (this.helpLabel) this.helpLabel.label.string = '?';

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

    // 目标进度条
    const tr = this.hudRects.target;
    this._rr(g, tr.x, tr.y, tr.w, row2H, 9, '#1c1328', '#6a4c3a', 1.3);
    const k = Math.max(0, Math.min(1, this.destroyedCount / Math.max(1, this.target)));
    if (k > 0) {
      const fw = Math.max(10, (tr.w - 4) * k);
      this._rr(g, tr.x + 2, tr.y + 2, fw, row2H - 4, 7, '#3fae62');
      this._rr(g, tr.x + 4, tr.y + 3, Math.max(4, fw - 4), (row2H - 4) * 0.42, 4, '#8ff0b0', undefined, 0, 0.45);
    }
    this._rr(g, W - 66, row2Y, 60, row2H, 9, '#1c1328', '#6a4c3a', 1.3);

    // 炸弹瞄准态：棋盘高亮描边
    if (this.bombMode) {
      const b = geo.board;
      this._rr(g, b.x - 7, b.y - 7, b.size + 14, b.size + 14, 14, undefined, '#ffb04a', 3);
    }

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
    this.spawnAcc += dt * SPAWN_RATE;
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
    const maxSp = MAX_SPEED_PX / PHYSICS_PTM;
    for (let i = stones.length - 1; i >= 0; i--) {
      const st = stones[i];
      if (!st || !st.inWorld) continue;
      if (st.pendingKill) {
        const pos = st.node.position;
        stones.splice(i, 1);
        this._killStone(st, this._clamp(pos.x, geo.innerL + 4, geo.innerR - 4), this._clamp(-pos.y, geo.roomTop + 6, geo.floorY - 4), st.killBy || 'pitSensor');
        if (this.state !== 'playing') return;
        continue;
      }
      // 限速（米/秒 → 按像素/秒上限换算）
      try {
        const b = st.body;
        const lv = b.linearVelocity;
        if (lv) {
          const sp = Math.sqrt(lv.x * lv.x + lv.y * lv.y);
          if (sp > maxSp) {
            const k = maxSp / sp;
            b.linearVelocity = new Vec2(lv.x * k, lv.y * k);
          }
        }
        if (b.angularVelocity && Math.abs(b.angularVelocity) > 12) {
          b.angularVelocity = b.angularVelocity > 0 ? 12 : -12;
        }
      } catch (e) {}
      const pos = st.node.position;
      const sy = -pos.y;
      if (sy > geo.roomBottom + 30 || pos.x < geo.innerL - 30 || pos.x > geo.innerR + 30 || sy < geo.roomTop - 70) {
        stones.splice(i, 1);
        this._killStone(st, this._clamp(pos.x, geo.innerL + 4, geo.innerR - 4), this._clamp(sy, geo.roomTop + 6, geo.floorY - 4), 'fall');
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
    const byShield = why === 'shield' || why === 'platformSensor';
    this._addRing(px, py, this.stoneRadius * 1.5, byShield ? '#ffe08a' : '#dfe6ef', 0.26);
    const now = Date.now();
    if (byShield) {
      this.kingPulseT = Math.max(this.kingPulseT, 0.26);
      this._sShield();
    } else if (now - this._lastKillSfx > 90) {
      this._lastKillSfx = now;
      this._sStone();
    }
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
    this.drag = null;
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
    this.drag = null;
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
      const rr = f.size * 0.33 * (1 - k * 0.35);
      const a0 = k * Math.PI * 5;
      g.lineWidth = Math.max(1.6, f.size * 0.085);
      g.strokeColor = this._col('#e7edf5', 1 - k);
      g.arc(f.x, -f.y, rr, a0, a0 + Math.PI * 1.05, false); g.stroke();
      g.arc(f.x, -f.y, rr, a0 + Math.PI, a0 + Math.PI * 2.05, false); g.stroke();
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
        const amp = Math.max(0, this.roomShakeT / 0.24) * 2.6;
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
          // 三消动画推进（交换 / 下落 / 补位 / 连锁）
          this._updateAnim(dt);
          // 机关木板开合
          this._updateHatch(dt);
          // 自动补石：储石槽里的石头被消耗后自动从预备队补充
          const inflight = this.stones.length + this.spawnQueue;
          const keep = this.pileMax - 2;
          if (this.reserve > 0 && inflight < keep) {
            const add = Math.min(this.reserve, keep - inflight);
            this.reserve -= add;
            this.spawnQueue += add;
          }
          this._updateSpawn(dt);
          this._updateStones(dt);
          // 兜底：石头全部用完还没达标 → 失败
          if (this.state === 'playing' && this.destroyedCount < this.target && this.reserve <= 0 && this.spawnQueue <= 0 && this.stones.length === 0) {
            this._fail('石头用完了，还差 ' + (this.target - this.destroyedCount) + ' 块');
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
    this.drag = null;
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
    try { if (this._offMove) this._offMove(); } catch (e1b) {}
    try { if (this._offUp) this._offUp(); } catch (e2) {}
    this._offDown = null; this._offMove = null; this._offUp = null;
    try { PhysicsSystem2D.instance.autoSimulation = false; } catch (e3) {}
    this._destroyNode(this.modalRoot); this.modalRoot = null; this.modal = null;
    this._destroyNode(this.playRoot); this.playRoot = null;
    this._destroyNode(this.menuRoot); this.menuRoot = null;
    this.stones = []; this.pool = []; this.tileAt = []; this.tilePool = []; this.anim = null;
    this.particles = []; this.rings = []; this.floaters = []; this.tileFx = [];
    try { this.root.removeSelf(); } catch (e4) {}
  }
}