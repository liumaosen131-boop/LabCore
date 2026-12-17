/**
 * EscapeGame.ts — 密室出逃 · 拯救国王 v13（Cocos Creator 3.8.6 · 内置 2D 物理 Box2D）
 *
 * 核心玩法（v12 起与抖音实录一致）：
 *  - 顶部储石槽 + 若干竖向“石井”（竖井），竖井正下方压着棋盘（10×10，每格一个静态阻挡体 = 塞子）。
 *  - 滑动交换三消（4 色：绿/橙/蓝/紫），横/竖 ≥3 连消除；消除后**不补位**，留下空洞；
 *    石子从石槽→竖井→穿过空洞一路往下漏，从棋盘底部掉出即计入「消除石头」。
 *  - 4 连 → 直线消除（横 4 清整行 / 竖 4 清整列）；5 连 → 爆炸块（中间 3×3 一起炸开）。
 *  - 少量关卡出现「冰封格」：不能移动，被同色三连波及时先破冰。
 *
 * v13 新增：
 *  - 无限随机关卡（每关随机 seed）：竖井位置/宽度（2~3 列，偶尔双竖井）、国王与密室位置/朝向、
 *    主题与压迫怪物（火龙 / 暴龙 / 独眼巨怪，带喷火 / 咆哮 / 逼进 / 红眼闪烁等动画）全部随机。
 *  - 压迫条 + 国王后退：压迫条随时间上涨，国王举盾慢慢退向墙角；消除方块、大量石子漏出可减缓压迫；
 *    压迫条走满 / 国王被逼到墙角 → 立判失败（国王被逼入死角）。
 *  - 动态难度：连胜 6 关左右逐步加难（目标石头↑、压迫更快、竖井更偏更窄、冰封格更多），
 *    失败 / 主动重开回落 1~2 档；难度档与连胜存 localStorage。
 *  - 暂停：游戏内暂停键 / 切后台自动暂停 → 冻结三消、物理、计时、国王、怪物、石子；
 *    暂停面板：继续游戏 / 重新开始本关 / 返回主菜单。
 *  - 通关/失败弹窗：下一关 / 重新开始 / 返回主菜单；localStorage 记录最高连胜与累计石子。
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
const STORE_KEY = 'lc_escape_v2';
const MAX_ACTIVE_STONES = 240;  // 同屏动态刚体上限（石子多），其余进对象池复用
const SPAWN_RATE = 60;          // 开局 / 顶部补石速度（块/秒）
const MAX_PARTICLES = 140;      // 同屏粒子上限（真机流畅）
/** Cocos 2D 物理换算：1 物理单位 = 32 像素；RigidBody2D.linearVelocity 单位为米/秒 */
const PHYSICS_PTM = 32;
const MAX_SPEED_PX = 900;       // 石子限速（像素/秒），防穿模

// 压迫怪物主题（每关随机）
const MONSTERS = [
  { key: 'dragon',  name: '火龙',     emoji: '🐉', theme: '烈焰龙窟', tint: '#3a1a1c' },
  { key: 'dino',    name: '暴龙',     emoji: '🦖', theme: '蛮荒龙谷', tint: '#1b2a1c' },
  { key: 'cyclops', name: '独眼巨怪', emoji: '👹', theme: '熔岩魔窟', tint: '#241a38' },
];
const NUM_COLORS_MIN = 4;
const MAX_DIFF = 10;

/** 可复现随机数（mulberry32）：同一 seed 生成同一关 */
function mulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Stone {
  node: Node;
  body: any;
  col: any;
  r: number;
  seed: number;
  inWorld: boolean;
  pendingKill: boolean;
  killBy: string;
  stillT?: number;   // 卡住计时（超时轻推）
  nudges?: number;
}

interface Tile {
  node: Node;
  g: Graphics;
  color: number;
  x: number;
  y: number;
  ice?: boolean;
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
    // ---- v13 动态难度 / 无限关卡 ----
    diff: 2,            // 当前难度档 0..10（2 ≈ 中等）
    streak: 0,          // 当前连胜
    bestStreak: 0,      // 历史最高连胜
    levelNo: 1,         // 当前挑战到的关数（无限）
    wins: 0,
    fails: 0,
    restarts: 0,
    avgClear: 0,        // 平均通关用时（EMA，秒）
    plays: 0,
  };

  // ---------- 关卡运行数据 ----------
  levelIdx = 0;            // 兼容字段：= levelNo - 1
  levelNo = 1;             // 第几关（无限）
  seed = 1;                // 本关随机种子
  lvl: any = null;         // 本关配置（_genLevel 生成）
  target = 60;
  timeLeft = 80;           // 派生：压迫条走满的预计剩余秒数
  pressure = 0;            // 压迫条 0..1（走满 = 国王被逼入死角）
  pressureTime = 60;       // 压迫条从 0 到满的基础秒数
  dangerOn = false;        // 是否处于危险区（红光警告）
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

  // 棋盘数据（挖洞不补位：格子颜色 0..3，-1 为空）
  grid: number[] = new Array(COLS * ROWS).fill(0);
  ice: number[] = new Array(COLS * ROWS).fill(0);   // >0 表示冰封格（层数）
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
  monsterLayer: Node | null = null;
  monsterNode: Node | null = null;
  monsterG: Graphics | null = null;
  boardGfx: Graphics | null = null;
  tileLayer: Node | null = null;
  stoneLayer: Node | null = null;
  fxGfx: Graphics | null = null;
  uiGfx: Graphics | null = null;

  // 物理对象
  stones: Stone[] = [];
  pool: Stone[] = [];
  exitSensor: any = null;  // 棋盘底部出口传感器
  tileCols: any[] = [];    // 每个方块格的静态阻挡碰撞体（消除时 disabled）

  // 表现状态
  roomShakeT = 0;
  kingPulseT = 0;
  kingBaseAngle = -7;
  kingX = 0;            // 国王当前 x（随压迫后退）
  shieldX = 0;
  dustT = 0;
  private _monAcc = 0;
  pressureGfx: Graphics | null = null;
  pressureLabel: any = null;
  warningPulse = 0;

  // HUD / 文本引用
  targetLabel: any = null;
  timerLabel: any = null;
  levelLabel: any = null;
  pauseLabel: any = null;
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
  private _onVis: (() => void) | null = null;
  private _onAppHide: (() => void) | null = null;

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
    // 切后台自动暂停（浏览器 visibilitychange + Android WebView 原生 onPause 派发的 lcapphide 事件）
    try {
      this._onVis = () => { try { if (document.hidden) this._autoPause(); } catch (e) {} };
      document.addEventListener('visibilitychange', this._onVis);
      this._onAppHide = () => { this._autoPause(); };
      window.addEventListener('lcapphide', this._onAppHide);
    } catch (e) {}
    this._buildMenu();
    bridge.post({ t: 'ready' });
  }

  /** 切后台自动暂停：只冻结，不自动恢复；回到前台后需玩家点「继续游戏」 */
  private _autoPause(): void {
    if (this.destroyed) return;
    if (this.view === 'play' && this.state === 'playing' && !this.modal && !this.paused) {
      this._pauseNow(true);
    }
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
        const num = (v: any, lo: number, hi: number, dv: number) => {
          const n = Number(v);
          if (!isFinite(n)) return dv;
          return Math.max(lo, Math.min(hi, n));
        };
        this.stats.maxClearedLevel = Math.floor(num(d.maxClearedLevel, 0, 99999, 0));
        this.stats.totalStones = Math.floor(num(d.totalStones, 0, 1e9, 0));
        this.stats.bestRunStones = Math.floor(num(d.bestRunStones, 0, 1e9, 0));
        if (Array.isArray(d.recent)) this.stats.recent = d.recent.slice(0, 8);
        if (d.props && typeof d.props === 'object') {
          ['time', 'bomb', 'shuffle'].forEach((k) => {
            this.stats.props[k] = Math.floor(num(d.props[k], 0, 99, this.stats.props[k]));
          });
        }
        // 动态难度存档
        this.stats.diff = Math.round(num(d.diff, 0, MAX_DIFF, 2) * 20) / 20;
        this.stats.streak = Math.floor(num(d.streak, 0, 9999, 0));
        this.stats.bestStreak = Math.floor(num(d.bestStreak, 0, 9999, 0));
        this.stats.levelNo = Math.floor(num(d.levelNo, 1, 99999, 1));
        this.stats.wins = Math.floor(num(d.wins, 0, 1e9, 0));
        this.stats.fails = Math.floor(num(d.fails, 0, 1e9, 0));
        this.stats.restarts = Math.floor(num(d.restarts, 0, 1e9, 0));
        this.stats.avgClear = Math.max(0, Math.min(9999, num(d.avgClear, 0, 9999, 0)));
        this.stats.plays = Math.floor(num(d.plays, 0, 1e9, 0));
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
      if (R.pause && this._inRect(x, y, R.pause)) { this._pauseNow(); return; }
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
    this.exitSensor = null; this.tileCols = [];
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
    this._label(m, '滑动三消 · 挖洞放石 · 顶住怪物救国王', Math.min(13.5, W * 0.037), '#d9c8ff', false, W / 2, sat + 136, W - 24);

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
    const curLv = Math.max(1, this.stats.levelNo || 1);
    this._label(m, '▶ 继续挑战 · 第 ' + curLv + ' 关', Math.min(19, W * 0.048), '#3a1b00', true, W / 2, by1 + bh / 2, bw - 20);
    this._label(m, '🏆 排行榜', Math.min(17, W * 0.044), '#f0e7ff', true, W / 2, by2 + bh / 2, bw - 20);
    this._label(m, '📖 玩法说明', Math.min(17, W * 0.044), '#f0e7ff', true, W / 2, by3 + bh / 2, bw - 20);

    this._label(m, '最高连胜 ' + (this.stats.bestStreak || 0) + ' 关 · 累计消除 ' + this.stats.totalStones + ' 块石头 · 难度档 ' + this._diffLabel(this.stats.diff),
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
    this.runStones = 0;
    const lv = Math.max(1, this.stats.levelNo || 1);
    this._startLevel(this._genLevel(lv, this.stats.diff));
  }

  /** 难度档中文标签 */
  private _diffLabel(d: number): string {
    const t = Math.max(0, Math.min(MAX_DIFF, Number(d) || 0));
    if (t < 1.5) return '轻松';
    if (t < 3.5) return '普通';
    if (t < 5.5) return '进阶';
    if (t < 7.5) return '困难';
    return '噩梦';
  }

  /* ============================================================
     无限随机关卡生成（seed 可复现）+ 动态难度
     ============================================================ */
  /** 依据「关卡号 + 当前难度档」程序化生成一关 */
  private _genLevel(levelNo: number, diff: number, seedIn?: number): any {
    levelNo = Math.max(1, Math.floor(levelNo || 1));
    const tier = Math.max(0, Math.min(MAX_DIFF, Number(diff) || 0));
    const seed = (seedIn != null ? (seedIn >>> 0) : ((Math.random() * 0x7fffffff) >>> 0)) || 1;
    const rng = mulberry32(seed);
    const hard = Math.max(0, Math.min(1, (tier - 1) / 8));

    // 目标石头数：难度档越高、关卡越深 → 越多
    let target = Math.round((44 + tier * 7.5 + Math.min(16, (levelNo - 1) * 1.1)) / 2) * 2;
    target = Math.max(36, Math.min(176, target));
    // 压迫条走满的基础秒数：难度越高越快（动态难度直接控制压迫速度）
    let pressureTime = 66 - tier * 3.4 - Math.min(10, (levelNo - 1) * 0.5);
    pressureTime = Math.max(30, Math.min(72, pressureTime));
    const totalStones = target + 68;

    // ---- 竖井：位置（最左/偏左/中间/偏右/最右）与宽度（2~3 列），偶尔双竖井 ----
    const shafts: any[] = [];
    const doubleP = tier >= 2.5 ? Math.min(0.22, 0.10 + (levelNo >= 5 ? 0.06 : 0) + hard * 0.06) : 0;
    if (rng() < doubleP) {
      const aSet = [0, 1];
      const bSet = [6, 7, 8];
      const a = aSet[Math.floor(rng() * aSet.length)];
      const b = bSet[Math.floor(rng() * bSet.length)];
      shafts.push({ c0: a, w: 2 }, { c0: b, w: 2 });
    } else {
      // 难度越高越偏窄（2 列概率↑）；位置越偏（边角概率↑），低难度更居中
      const narrowP = tier >= 5.5 ? 0.8 : (tier >= 3 ? 0.58 : 0.4);
      const w = rng() < narrowP ? 2 : 3;
      const edgeBias = Math.max(0.22, Math.min(0.72, 0.28 + hard * 0.46));
      let c0: number;
      const r = rng();
      if (r < edgeBias) c0 = rng() < 0.5 ? 0 : (COLS - w);
      else c0 = Math.floor(rng() * (COLS - w + 1));
      c0 = Math.max(0, Math.min(COLS - w, c0));
      shafts.push({ c0: c0, w: w });
    }

    // ---- 主题 / 压迫怪物 / 国王朝向 ----
    const theme = Math.floor(rng() * MONSTERS.length) % MONSTERS.length;
    const kingFace = rng() < 0.5 ? 1 : -1;

    // ---- 冰封格：早期/低难度不出；难度档 ≥3.5 且第 3 关以后才小概率出现 ----
    let iceCount = 0;
    if (levelNo >= 3 && tier >= 3.5) {
      const p = Math.min(0.72, 0.22 + (tier - 3.5) * 0.08);
      if (rng() < p) iceCount = 1 + Math.floor(rng() * (tier >= 6.5 ? 3 : 2));
    }

    const cfg: any = {
      levelNo: levelNo,
      seed: seed,
      seedTxt: (seed % 0xFFFFF).toString(16).toUpperCase().padStart(5, '0'),
      diff: tier,
      target: target,
      pressureTime: Math.round(pressureTime * 10) / 10,
      totalStones: totalStones,
      shafts: shafts,
      theme: theme,
      monster: MONSTERS[theme],
      iceCount: iceCount,
      kingFace: kingFace,
    };
    // 记录难度构成，供验证/调试
    cfg.meta = 'tier=' + tier.toFixed(2) + ' lv=' + levelNo + ' target=' + target + ' press=' + cfg.pressureTime + 's shafts=' +
      shafts.map((x: any) => 'c' + x.c0 + 'x' + x.w).join('+') + ' ice=' + iceCount + ' theme=' + cfg.monster.key + ' face=' + kingFace;
    return cfg;
  }

  /** 胜利后的难度推进（平滑，连胜 6 关左右开始明显加难） */
  private _applyWinDiff(clearSec: number): void {
    const st = this.stats;
    st.wins = (st.wins || 0) + 1;
    st.streak = (st.streak || 0) + 1;
    st.bestStreak = Math.max(st.bestStreak || 0, st.streak);
    st.levelNo = Math.max(1, (st.levelNo || 1) + 1);
    // 平均通关速度（EMA）：越快越稳 → 轻微加难
    const prev = st.avgClear || 0;
    st.avgClear = prev <= 0 ? clearSec : (prev * 0.7 + clearSec * 0.3);
    let up = 0.12;
    if (st.streak >= 6) up = 0.55;
    else if (st.streak >= 3) up = 0.3;
    if (st.streak >= 2 && clearSec < 26) up += 0.12;   // 通关过快：再补一点
    st.diff = Math.round(Math.max(0, Math.min(MAX_DIFF, (st.diff || 0) + up)) * 20) / 20;
    this._saveStats();
  }
  /** 失败：难度回落 1~2 档（连续失败回得更多），连胜清零 */
  private _applyFailDiff(): void {
    const st = this.stats;
    st.fails = (st.fails || 0) + 1;
    const prevStreak = st.streak || 0;
    let down = prevStreak >= 3 ? 1.5 : 1.0;
    if ((st.fails || 0) >= 3) down = 1.75;
    st.diff = Math.round(Math.max(0, Math.min(MAX_DIFF, (st.diff || 0) - down)) * 20) / 20;
    st.streak = 0;
    this._saveStats();
  }
  /** 主动重新开始：难度适度回落（1~2 档之间取 0.75），连胜清零 */
  private _applyRestartDiff(): void {
    const st = this.stats;
    st.restarts = (st.restarts || 0) + 1;
    st.diff = Math.round(Math.max(0, Math.min(MAX_DIFF, (st.diff || 0) - 0.75)) * 20) / 20;
    st.streak = 0;
    this._saveStats();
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
    else if (type === 'pause') { this._modalPause(); }
    this._syncPhysics();
    this._postMeta();
  }

  /** 暂停面板：继续游戏 / 重新开始本关 / 返回主菜单 */
  private _modalPause(): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('pause', 0.62);
    const cw = Math.min(310, W - 44), ch = 300;
    const cx = (W - cw) / 2, cy = (H - ch) / 2 - 10;
    this._rr(g, cx, cy, cw, ch, 22, '#221737', '#8f79c8', 2.2);
    this._label(root, '⏸ 已暂停', 22, '#ffe9a8', true, W / 2, cy + 36, cw - 40);
    this._label(root, '第 ' + this.levelNo + ' 关 · 消除 ' + Math.min(this.destroyedCount, this.target) + '/' + this.target + ' 块石头', 12.5, '#d9c8ff', false, W / 2, cy + 66, cw - 36);
    this._label(root, (this.lvl && this.lvl.monster ? this.lvl.monster.emoji + this.lvl.monster.name + ' · ' : '') + '压迫 ' + Math.round(Math.max(0, Math.min(1, this.pressure)) * 100) + '%', 12.5, '#ffb3a0', false, W / 2, cy + 88, cw - 36);
    const bw = cw - 44, bh = 42;
    const bx = cx + 22;
    let by = cy + ch - 16 - bh;
    this._modalButton(root, g, '▶ 继续游戏', bx, by, bw, bh, true, () => this._resumeNow());
    by -= bh + 9;
    this._modalButton(root, g, '🔄 重新开始本关', bx, by, bw, bh, false, () => this._restartLevel());
    by -= bh + 9;
    this._modalButton(root, g, '🏠 返回主菜单', bx, by, bw, bh, false, () => { this.paused = false; this._backToMenu(); });
  }

  private _modalHelp(): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('help');
    const cw = Math.min(348, W - 28), ch = Math.min(520, H - 120);
    const cx = (W - cw) / 2, cy = Math.max(this.sat + 40, (H - ch) / 2 - 10);
    this._rr(g, cx, cy, cw, ch, 20, '#2a1c44', '#ffcf5e', 2);
    this._rr(g, cx + 8, cy + 8, cw - 16, 42, 14, '#3a2a5e', undefined, 0, 0.7);
    this._label(root, '📖 玩法说明', 19, '#ffe9a8', true, W / 2, cy + 29, cw - 30);
    const lines = [
      '① 滑动交换：按住一个方块，向上/下/左/右滑到相邻方块交换；横或竖连成 ≥3 个同色即消除，凑不成三连自动换回原位；',
      '② 消除后方块消失、不补新方块，留下空洞；顶部石槽里的石子会顺着「竖井 → 空洞」往下漏，从棋盘底部掉出就计入「消除石头」；',
      '③ 4 连 → 直线消除（横 4 清整行 / 竖 4 清整列）；5 连 → 爆炸块（中间 3×3 一起炸开）；带冰壳的方块要先消掉一次解冻；',
      '④ 压迫条：怪物不断逼近，国王举盾慢慢后退。消除方块、大批石子漏出都会减缓压迫；压迫条走满（国王被逼进墙角）就失败；',
      '⑤ 无限随机关卡：竖井位置/宽度、国王与密室位置、怪物（火龙 / 暴龙 / 独眼巨怪）每关随机；连胜越多难度越高，失败或重开会回落；',
      '⑥ 道具：延时（压迫条 -22%）/ 炸弹（点棋盘炸周围 3×3）/ 换一换（重排并保证有解）；用完可看「模拟广告」补充。',
      '⑦ 暂停：右上角 ⏸ 随时暂停，切后台也会自动暂停；暂停时可继续 / 重新开始本关 / 返回主菜单。',
    ];
    const body = this._label(root, lines.join('\n'), 11.6, '#e4dcff', false, W / 2, cy + 58 + (ch - 136) / 2, cw - 32, 'left', 0, '', true);
    body.label.lineHeight = 18.2;
    const bw = Math.min(200, cw - 70), bh = 42;
    const bx = (W - bw) / 2, by = cy + ch - bh - 16;
    this._modalButton(root, g, '知道了', bx, by, bw, bh, true, () => this._closeModal());
  }

  private _modalLeaderboard(): void {
    const W = this.W, H = this.H;
    const { root, g } = this._beginModal('leaderboard');
    const cw = Math.min(342, W - 32), ch = Math.min(470, H - 130);
    const cx = (W - cw) / 2, cy = Math.max(this.sat + 42, (H - ch) / 2 - 12);
    this._rr(g, cx, cy, cw, ch, 20, '#2a1c44', '#ffcf5e', 2);
    this._rr(g, cx + 8, cy + 8, cw - 16, 42, 14, '#3a2a5e', undefined, 0, 0.7);
    this._label(root, '🏆 本机战绩', 19, '#ffe9a8', true, W / 2, cy + 29, cw - 30);
    const st = this.stats;
    const cardY = cy + 58;
    const cw3 = (cw - 32) / 3;
    const cards: any[] = [
      ['最高连胜', (st.bestStreak || 0) + ' 关'],
      ['累计消除石头', String(st.totalStones || 0) + ' 块'],
      ['当前难度', this._diffLabel(st.diff) + ' ' + (Number(st.diff) || 0).toFixed(1)],
    ];
    cards.forEach((c, i) => {
      const x = cx + 10 + i * (cw3 + 6);
      this._rr(g, x, cardY, cw3, 56, 12, '#3b2b60', '#6d5a9e', 1.4);
      this._label(root, c[0], 10.5, '#bfb2e6', false, x + cw3 / 2, cardY + 16, cw3 - 4);
      this._label(root, c[1], 15, '#ffd75e', true, x + cw3 / 2, cardY + 39, cw3 - 4);
    });

    const listY = cardY + 72;
    this._label(root, '最近战绩', 12.5, '#d8ccff', true, cx + 14, listY, 120, 'left');
    const rows = (st.recent || []).slice(0, 5);
    if (!rows.length) {
      this._label(root, '还没有战绩，快去救国王吧！', 13, '#a99cc9', false, W / 2, listY + 80, cw - 40);
    } else {
      rows.forEach((r: any, i: number) => {
        const ry = listY + 22 + i * 38;
        this._rr(g, cx + 12, ry, cw - 24, 33, 9, i % 2 === 0 ? '#352650' : '#302247', '#4c3d72', 1);
        const lvTxt = '第' + (r.level || 1) + '关';
        const res = r.win ? '✅ 通关' : '💀 未通关';
        const timeTxt = r.t ? new Date(r.t) : null;
        const dateTxt = timeTxt ? (timeTxt.getMonth() + 1) + '/' + timeTxt.getDate() + ' ' + (timeTxt.getHours() < 10 ? '0' : '') + timeTxt.getHours() + ':' + (timeTxt.getMinutes() < 10 ? '0' : '') + timeTxt.getMinutes() : '';
        this._label(root, lvTxt, 12.5, '#ffe9a8', true, cx + 42, ry + 16.5, 52, 'left');
        this._label(root, '消除 ' + (r.cleared || 0) + '/' + (r.target || 0) + ' 块', 12, '#e4dcff', false, cx + 126, ry + 16.5, 112, 'left');
        this._label(root, res, 11.5, r.win ? '#8ff0b0' : '#ffb3b3', false, cx + cw - 92, ry + 16.5, 70, 'right');
        this._label(root, dateTxt, 10, '#9b8dc0', false, cx + cw - 30, ry + 16.5, 58, 'right');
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
    const cw = Math.min(330, W - 36), ch = win ? 368 : 312;
    const cx = (W - cw) / 2, cy = (H - ch) / 2 - 10;
    this._rr(g, cx, cy, cw, ch, 22, win ? '#2a2144' : '#2a1a2e', win ? '#ffd24d' : '#b06a6a', 2.5);
    this._label(root, win ? '🏆' : '💀', 42, '#ffd24d', false, W / 2, cy + 38, 80);
    this._label(root, win ? '成功脱险！' : '营救失败', 22, win ? '#ffe9a8' : '#ffb3b3', true, W / 2, cy + 80, cw - 40);
    if (win) {
      this._label(root, '国王得救了！已解锁第 ' + this.levelNo + ' 关 · 难度档 ' + this._diffLabel(this.stats.diff), 12.5, '#d9c8ff', false, W / 2, cy + 107, cw - 36);
    } else {
      this._label(root, reason || '国王被怪物逼入了死角…', 12.5, '#e2c6c6', false, W / 2, cy + 107, cw - 36);
    }
    const statY = cy + 126;
    const sw = (cw - 36) / 3;
    const items = [
      ['第 ' + this.levelNo + ' 关', this._diffLabel(this.lvl ? this.lvl.diff : this.stats.diff)],
      [String(this.destroyedCount) + '/' + this.target, '消除石头'],
      [(this.stats.streak || 0) + ' 连胜', '最高 ' + (this.stats.bestStreak || 0)],
    ];
    items.forEach((it, i) => {
      const sx = cx + 12 + i * (sw + 6);
      this._rr(g, sx, statY, sw, 50, 11, '#3a2d5c', '#5f4d8c', 1.2);
      this._label(root, it[0], 15.5, '#ffe36e', true, sx + sw / 2, statY + 17, sw - 6);
      this._label(root, it[1], 10.5, '#b9acd8', false, sx + sw / 2, statY + 37, sw - 6);
    });
    const bw = cw - 44, bh = 42;
    const bx = cx + 22;
    let by = cy + ch - 16 - bh;
    if (win) {
      this._modalButton(root, g, '下一关 ›', bx, by, bw, bh, true, () => { this._nextLevel(); });
      by -= bh + 9;
      this._modalButton(root, g, '🔄 重新开始', bx, by, bw, bh, false, () => { this._restartLevel(); });
      by -= bh + 9;
      this._modalButton(root, g, '🏠 返回主菜单', bx, by, bw, bh, false, () => { this._backToMenu(); });
    } else {
      this._modalButton(root, g, '🔄 重新开始', bx, by, bw, bh, true, () => { this._restartLevel(); });
      by -= bh + 9;
      this._modalButton(root, g, '🏠 返回主菜单', bx, by, bw, bh, false, () => { this._backToMenu(); });
    }
  }

  private _backToMenu(): void {
    this._closeModal();
    try { this._saveAndRecord(false, true); } catch (e) {}
    this.paused = false;
    this._buildMenu();
  }

  /** 暂停（按钮 / 宿主 API / 切后台）：冻结一切，弹暂停面板 */
  private _pauseNow(silent?: boolean): void {
    if (this.view !== 'play' || this.state !== 'playing' || this.modal || this.paused) return;
    this.paused = true;
    this.drag = null;
    this.bombMode = false;
    this._syncPhysics();
    this._drawUi();
    if (!silent) this._sClick();
    this._openModal('pause');
  }
  /** 继续游戏 */
  private _resumeNow(): void {
    if (this.modal && this.modal.type === 'pause') this._closeModal();
    this.paused = false;
    this._syncPhysics();
    this._refreshHud();
    this._postMeta();
  }
  /** 重新开始本关：彻底重建（新种子）+ 动态难度适度回落 */
  private _restartLevel(): void {
    this.paused = false;
    this._applyRestartDiff();
    const cfg = this._genLevel(this.levelNo, this.stats.diff);
    this._startLevel(cfg);
  }
  /** 进入下一关（通关后） */
  private _nextLevel(): void {
    this.paused = false;
    const lv = Math.max(1, this.stats.levelNo || (this.levelNo + 1));
    const cfg = this._genLevel(lv, this.stats.diff);
    this._startLevel(cfg);
  }

  /* ============================================================
     开始一关：搭建场景 + 物理机关 + 三消棋盘
     ============================================================ */
  private _startLevel(cfg: any): void {
    this._closeModal();
    this.lvl = cfg;
    this.levelNo = cfg.levelNo;
    this.levelIdx = cfg.levelNo - 1;
    this.seed = cfg.seed;
    this.target = cfg.target;
    this.pressureTime = Math.max(10, cfg.pressureTime);
    this.pressure = 0;
    this.timeLeft = this.pressureTime;
    this.dangerOn = false;
    this.warningPulse = 0;
    this.elapsed = 0;
    this.destroyedCount = 0;
    this.totalStonesInLevel = cfg.totalStones;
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
    this.dustT = 0;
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
    this.grid = new Array(COLS * ROWS).fill(0);
    this.ice = new Array(COLS * ROWS).fill(0);
    this.anim = null;
    this.drag = null;
    this.boardBusy = false;
    this.exitSensor = null;
    this.tileCols = [];
    this.targetLabel = null;
    this.timerLabel = null;
    this.levelLabel = null;
    this.pauseLabel = null;
    this.pressureLabel = null;
    this.pressureGfx = null;
    this.propLabels = [];
    this.propCountLabels = [];
    this.levelPillLabels = [];
    this.backLabel = null;
    this.helpLabel = null;
    this.toastLabel = null;
    this.propRects = [];
    this.hudRects = {};
    this._destroyNode(this.modalRoot); this.modalRoot = null; this.modal = null;

    // 清理旧关卡节点
    this._destroyNode(this.playRoot);
    this.boardGfx = null; this.tileLayer = null; this.stoneLayer = null; this.fxGfx = null; this.uiGfx = null;
    this.roomVisual = null; this.roomGfx = null; this.slatLayer = null; this.slatNodeA = null; this.slatNodeB = null;
    this.kingNode = null; this.shieldNode = null; this.bgGfx = null;
    this.monsterLayer = null; this.monsterNode = null; this.monsterG = null;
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

    // 开局：储石槽 + 竖井堆满石子，其余作为预备队，石头滚出后从顶部自动补满
    this.pileMax = this.geo.pileMax;
    this.initialPile = Math.min(this.totalStonesInLevel, this.pileMax);
    this.reserve = this.totalStonesInLevel - this.initialPile;
    this.spawnQueue = this.initialPile;
    this.spawnAcc = 0;
    this.spawnPerTile = 0.5;
    this._drawMonster();
    this._drawPressureUi();
    this._syncPhysics();
    this._refreshHud();
    this._postMeta();
    try { this.stats.plays = (this.stats.plays || 0) + 1; this._saveStats(); } catch (e3) {}
    this._sfx(520, 0.1, 'triangle', 0.05);
    this._sfx(660, 0.12, 'triangle', 0.05, 0.09);
  }

  /** 计算竖屏自适应布局（所有坐标：左上角为原点，y 向下）；含随机竖井 / 密室 / 国王 / 怪物布局 */
  private _computeGeo(): void {
    const W = this.W, H = this.H, sat = this.sat, sab = this.sab;
    const compact = H < 760;
    const uiTop = sat + (compact ? 22 : 24);
    const hudY = uiTop + 2;
    const hudH = compact ? 66 : 72;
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

    // 自适应棋盘格：优先大格子，同时保证上方「储石槽(6行石子) + 密室 + 竖井」放得下
    let pick: any = null;
    for (let cc = Math.min(maxCellW, 34); cc >= 20; cc--) {
      const boardH = ROWS * cc + (ROWS - 1) * gap;
      const roomH = avail - boardH;
      if (roomH < 150) continue;
      const stoneD = Math.round(cc * 0.58 * 10) / 10;
      const rowH = stoneD * 0.866;
      const tankRows = 6;
      const tankH = Math.ceil(stoneD + (tankRows - 1) * rowH + 6);
      const chamberH = roomH - shelfT - tankH;
      if (chamberH < 92) continue;
      pick = { cell: cc, stoneD: stoneD, tankH: tankH, tankRows: tankRows, perRow: Math.floor(innerW / stoneD) };
      break;
    }
    if (!pick) {
      const cc = Math.max(18, Math.min(maxCellW, 22));
      const stoneD = Math.round(cc * 0.58 * 10) / 10;
      const rowH = stoneD * 0.866;
      pick = { cell: cc, stoneD: stoneD, tankH: Math.ceil(stoneD + 3 * rowH + 6), tankRows: 4, perRow: Math.floor(innerW / stoneD) };
    }
    const cell = pick.cell;
    const pitch = cell + gap;
    const boardW = cell * COLS + gap * (COLS - 1);
    const boardLeft = (W - boardW) / 2;
    const boardTop = boardBottom - boardW;
    const roomBottom = boardTop - 6;
    const roomH = roomBottom - roomTop;
    const stoneD = pick.stoneD, stoneR = stoneD / 2;
    const rowH = stoneD * 0.866;
    const shelfY = roomTop + pick.tankH;       // 储石槽底木梁顶面
    const chamberTop = shelfY + shelfT;        // 密室顶部
    const floorY = roomBottom;                 // 密室地板顶面
    const chamberH = floorY - chamberTop;

    // ---- 竖井：由本关配置的棋盘列区间换算成像素区间（clamp 进内壁） ----
    const lvl = this.lvl;
    const shaftsIn: any[] = (lvl && lvl.shafts && lvl.shafts.length) ? lvl.shafts : [{ c0: COLS - 2, w: 2 }];
    const chutes: any[] = shaftsIn.map((sh: any) => {
      let x0 = boardLeft + sh.c0 * pitch - gap / 2;
      let x1 = boardLeft + (sh.c0 + sh.w - 1) * pitch + cell + gap / 2;
      x0 = Math.max(innerL, Math.min(innerR - 44, x0));
      x1 = Math.min(innerR, Math.max(innerL + 44, x1));
      return { x0: x0, x1: x1, c0: sh.c0, w: sh.w };
    }).sort((p: any, q: any) => p.x0 - q.x0);
    // 密室 = 竖井之间的空隙
    const chambers: any[] = [];
    let curX = innerL;
    for (const c of chutes) {
      if (c.x0 - curX > 6) chambers.push({ x0: curX, x1: c.x0 });
      curX = Math.max(curX, c.x1);
    }
    if (innerR - curX > 6) chambers.push({ x0: curX, x1: innerR });
    if (!chambers.length) chambers.push({ x0: innerL, x1: Math.min(innerL + 30, innerR) });
    // 国王密室 = 最宽的密室段
    let kingChamber = chambers[0];
    for (const ch of chambers) { if (ch.x1 - ch.x0 > kingChamber.x1 - kingChamber.x0) kingChamber = ch; }
    const kcw = Math.max(40, kingChamber.x1 - kingChamber.x0);

    // ---- 国王：举盾朝威胁侧，被压迫逼退向另一侧墙角 ----
    const shieldH = Math.max(34, Math.min(76, chamberH * 0.5));
    const shieldW = Math.max(16, Math.min(28, W * 0.054));
    let face = (lvl && lvl.kingFace) ? lvl.kingFace : 1;
    if (face !== 1 && face !== -1) face = 1;
    const kingScale = Math.max(0.66, Math.min(1.5, Math.min(chamberH * 0.76 / 100, (kcw - 14) / 84)));
    const reach = 33 * kingScale + shieldW * 0.5;
    const kingStartX = face > 0 ? kingChamber.x1 - 6 - reach : kingChamber.x0 + 6 + reach;
    const kingCornerX = face > 0 ? kingChamber.x0 + 6 + 30 * kingScale : kingChamber.x1 - 6 - 30 * kingScale;

    // ---- 怪物：在密室顶部威胁侧角落探出，随压迫逼近 ----
    const monsterScale = Math.max(0.6, Math.min(1.35, kingScale * 0.82));
    const monsterDir = -face;                        // 怪物始终面向国王
    const monsterX0 = face > 0 ? kingChamber.x1 - 30 * monsterScale : kingChamber.x0 + 30 * monsterScale;
    const monsterY = chamberTop + 14 * monsterScale;
    const monsterAdv = Math.max(6, Math.min(46, kcw * 0.2));

    // ---- 石子容量估算 ----
    const chuteH = boardTop - shelfY;
    const chuteRows = Math.max(1, Math.floor(chuteH / rowH));
    let chuteCap = 0;
    for (const c of chutes) chuteCap += Math.max(1, Math.floor((c.x1 - c.x0) / stoneD)) * chuteRows;
    const cap = pick.tankRows * pick.perRow + chuteCap;
    const pileMax = Math.max(56, Math.min(136, Math.floor(cap * 0.78)));
    const spikeH = Math.max(12, Math.min(24, Math.round(chamberH * 0.17)));
    const shieldCY = floorY - shieldH / 2 + 2;

    this.geo = {
      compact: compact, uiTop: uiTop, hudY: hudY, hudH: hudH,
      propH: propH, propTop: propTop, propBottom: propBottom,
      roomL: roomL, roomR: roomR, roomW: roomW, roomTop: roomTop, roomBottom: roomBottom, roomH: roomH,
      wallT: wallT, innerL: innerL, innerR: innerR, innerW: innerW,
      shelfT: shelfT, floorT: floorT, shelfY: shelfY, floorY: floorY,
      chamberTop: chamberTop, chamberH: chamberH, chamberW: kcw,
      chutes: chutes, chambers: chambers, kingChamber: kingChamber,
      chuteL: chutes[0].x0, chuteW: chutes[0].x1 - chutes[0].x0, chuteH: chuteH, chuteRows: chuteRows,
      stoneD: stoneD, stoneR: stoneR, tankH: pick.tankH, tankRows: pick.tankRows, cap: cap,
      spikeH: spikeH, kingScale: kingScale, kingX: kingStartX,
      kingStartX: kingStartX, kingCornerX: kingCornerX, kingFace: face,
      shieldX: 0, shieldY: shieldCY, shieldW: shieldW, shieldH: shieldH,
      monsterScale: monsterScale, monsterDir: monsterDir, monsterX0: monsterX0, monsterY: monsterY, monsterAdv: monsterAdv,
      pileMax: pileMax,
      board: { x: boardLeft, y: boardTop, cell: cell, gap: gap, size: boardW, bottom: boardBottom },
    };
    this.stoneRadius = stoneR;
    this.kingX = kingStartX;
    this.shieldX = kingStartX + face * (33 * kingScale + shieldW * 0.45);
  }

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

    // 房间视觉（独立节点，不参与物理）
    const rv = this._newNode('roomVisual', root, 0, 0);
    this.roomVisual = rv;
    const g = this._newGfx(rv, 'roomGfx');
    this.roomGfx = g;
    const { roomL, roomR, roomTop, roomBottom, innerL, innerR, shelfY, shelfT, floorY, floorT, chamberTop, chutes, chambers } = geo;
    const boardTop = geo.board.y;
    const tint = (this.lvl && this.lvl.monster && this.lvl.monster.tint) || '#000000';

    // 外框（金色木质边框）
    this._rr(g, roomL - 3, roomTop - 3, roomR - roomL + 6, roomBottom - roomTop + 6, 10, '#c58a4a', '#6b3d18', 2.4);
    this._rr(g, roomL - 1.5, roomTop - 1.5, roomR - roomL + 3, roomBottom - roomTop + 3, 8, '#e5b170', undefined, 0, 0.55);
    // 砖墙内壁
    this._drawBrick(g, innerL, roomTop, innerR - innerL, roomBottom - roomTop, Math.max(12, Math.round(geo.roomH * 0.055)));
    // 储石槽略暗
    this._rect(g, innerL, roomTop, innerR - innerL, shelfY - roomTop, '#000000', undefined, 0, 0.16);
    // 密室（主题染色 + 略暗）
    for (const ch of chambers) {
      this._rect(g, ch.x0, chamberTop, ch.x1 - ch.x0, floorY - chamberTop, tint, undefined, 0, 0.55);
      this._rect(g, ch.x0, chamberTop, ch.x1 - ch.x0, floorY - chamberTop, '#000000', undefined, 0, 0.06);
    }
    // 竖井：从储石槽一直通到棋盘上沿，内部更暗显出“井”
    for (const c of chutes) {
      this._rect(g, c.x0, shelfY, c.x1 - c.x0, boardTop - shelfY, '#000000', undefined, 0, 0.28);
      this._rect(g, c.x1 - 5, shelfY, 5, boardTop - shelfY, '#000000', undefined, 0, 0.3);
      this._rr(g, c.x0 + 1.5, shelfY + shelfT, 4, Math.max(0, boardTop - shelfY - shelfT), 2, '#000000', undefined, 0, 0.24);
    }
    // 储石槽底木梁（每段密室上方）+ 梁下阴影
    for (const ch of chambers) {
      this._rect(g, ch.x0, shelfY + shelfT, ch.x1 - ch.x0, 5, '#000000', undefined, 0, 0.26);
      this._drawWoodPlank(g, ch.x0, shelfY, ch.x1 - ch.x0, shelfT);
    }
    // 左上角金属闸条装饰
    this._rr(g, innerL + 1, roomTop + 2, 6, shelfY - roomTop - 2, 2, '#9aa2b0', '#4b525e', 1.2);
    this._rr(g, innerL + 2, roomTop + 4, 2, shelfY - roomTop - 8, 1, '#e3e9f2', undefined, 0, 0.6);
    // 竖井两侧的木质隔墙（竖条，从木梁底一直通到棋盘上沿，挡住石子）
    const divTop = shelfY + shelfT;
    const divH = boardTop - divTop + 2;
    for (const c of chutes) {
      if (c.x0 > innerL + 1) {
        this._rr(g, c.x0 - 8, divTop, 8, divH, 3, '#c98a4b', '#6f4319', 1.6);
        this._rr(g, c.x0 - 6.6, divTop + 4, 2.2, divH - 8, 1, '#f0c07a', undefined, 0, 0.7);
      }
      if (c.x1 < innerR - 1) {
        this._rr(g, c.x1, divTop, 8, divH, 3, '#c98a4b', '#6f4319', 1.6);
        this._rr(g, c.x1 + 6.6, divTop + 4, 2.2, divH - 8, 1, '#f0c07a', undefined, 0, 0.7);
      }
    }

    // 壁刺：画在“国王被逼向的墙角”那一侧的墙上（朝密室内部）
    const kc = geo.kingChamber;
    const kcw = kc.x1 - kc.x0;
    const spSide = geo.kingFace > 0 ? -1 : 1;
    {
      const spN = 4, spTop = chamberTop + 8, spBot = floorY - 8;
      const spLen = Math.min(30, kcw * 0.16);
      if (spBot - spTop > 20) {
        const spHalf = Math.max(4, (spBot - spTop) / spN * 0.22);
        const bx = spSide < 0 ? kc.x0 : kc.x1;
        const tip = bx - spSide * spLen;
        for (let i = 0; i < spN; i++) {
          const cy = spTop + (i + 0.5) * ((spBot - spTop) / spN);
          g.fillColor = this._col('#d9dde4'); g.strokeColor = this._col('#6b7280'); g.lineWidth = 1.4;
          g.moveTo(bx, -(cy - spHalf)); g.lineTo(tip, -cy); g.lineTo(bx, -(cy + spHalf)); g.close();
          g.fill(); g.stroke();
          g.strokeColor = this._col('#ffffff', 0.75); g.lineWidth = 1;
          g.moveTo(bx - spSide * 2, -(cy - spHalf * 0.5)); g.lineTo(bx - spSide * spLen * 0.78, -(cy - 0.6)); g.stroke();
        }
      }
    }
    // 密室地板（每段密室一条木板）
    for (const ch of chambers) {
      this._drawWoodPlank(g, ch.x0, floorY, ch.x1 - ch.x0, floorT);
    }

    // Q 版国王（关卡内，位置随压迫后退，在 _updateKingMonster 中更新）
    const king = this._newNode('king', rv, geo.kingStartX, floorY);
    this.kingNode = king;
    const kg = this._newGfx(king, 'kingG');
    // 身体按单位尺寸绘制（100 单位高），缩放由节点在 _updateKingMonster 中按 kingScale 统一施加，避免二次放大
    this._drawKingBody(kg, 1);
    king.setScale(geo.kingFace * geo.kingScale, geo.kingScale, 1);

    // 盾牌（举在国王威胁侧）
    const sh = this._newNode('shieldVis', rv, geo.kingStartX + geo.kingFace * (33 * geo.kingScale + geo.shieldW * 0.45), geo.shieldY);
    sh.angle = geo.kingFace * this.kingBaseAngle;
    this.shieldNode = sh;
    const sg = this._newGfx(sh, 'shieldG');
    this._drawShieldShape(sg, geo.shieldW + 6, geo.shieldH + 4);

    // 棋盘背景 + 方块层
    const bnode = this._newNode('board', root, 0, 0);
    this.boardGfx = this._newGfx(bnode, 'boardG');
    this._drawBoardBg();
    this.tileLayer = this._newNode('tiles', root, 0, 0);

    // 石子层（在棋盘之上，滚落的石子看得见）
    this.stoneLayer = this._newNode('stones', root, 0, 0);

    // 压迫怪物层（在石子之上，压在密室顶部角落）
    const ml = this._newNode('monster', root, 0, 0);
    this.monsterLayer = ml;
    const mn = this._newNode('monsterBody', ml, geo.monsterX0, geo.monsterY);
    this.monsterNode = mn;
    mn.setScale(geo.monsterDir, 1, 1);
    this.monsterG = this._newGfx(mn, 'monsterG');

    // 特效层
    this.fxGfx = this._newGfx(root, 'fxG');
  }

  /* ============================================================
     压迫怪物：火龙 / 暴龙 / 独眼巨怪（全部 Graphics 手绘 + 逐帧动画）
     局部坐标：头中心为原点，y 向上，默认朝右（+x 朝向国王）
     ============================================================ */
  private _drawMonster(): void {
    const g = this.monsterG, geo = this.geo, lvl = this.lvl;
    if (!g || !lvl) return;
    g.clear();
    const t = this.elapsed;
    const p = Math.max(0, Math.min(1, this.pressure));
    const ms = geo.monsterScale || 1;
    const key = lvl.monster.key;
    const blink = Math.sin(t * 2.4 + 0.7) > 0.93;
    const mouth = Math.max(0.12, Math.min(1, 0.22 + 0.26 * Math.max(0, Math.sin(t * 2.0)) + p * 0.55));
    const shakeY = Math.sin(t * 26) * (0.5 + p * 1.8);
    g.clear();
    if (key === 'dragon') this._drawDragon(g, ms, t, p, mouth, blink);
    else if (key === 'dino') this._drawDino(g, ms, t, p, mouth, blink);
    else this._drawCyclops(g, ms, t, p, mouth, blink);
    if (this.monsterNode) {
      const mv = (geo.monsterAdv || 0) * p;
      this.monsterNode.setPosition(geo.monsterX0 - geo.kingFace * mv, -(geo.monsterY + shakeY), 0);
      this.monsterNode.setScale(geo.monsterDir, 1, 1);
    }
  }
  private _tri(g: Graphics, a: number[], b: number[], c: number[], fill: string, stroke?: string, lw?: number): void {
    g.fillColor = this._col(fill);
    if (stroke) { g.strokeColor = this._col(stroke); g.lineWidth = lw || 1.4; }
    g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(c[0], c[1]); g.close();
    g.fill(); if (stroke) g.stroke();
  }
  private _ell(g: Graphics, x: number, y: number, rx: number, ry: number, fill: string, stroke?: string, lw?: number): void {
    g.fillColor = this._col(fill);
    if (stroke) { g.strokeColor = this._col(stroke); g.lineWidth = lw || 1.6; }
    g.ellipse(x, y, rx, ry); g.fill(); if (stroke) g.stroke();
  }

  /** 火龙：红橙色龙头 + 角 + 发光眼 + 喷火 */
  private _drawDragon(g: Graphics, s: number, t: number, p: number, mouth: number, blink: boolean): void {
    const OUT = '#5a1410';
    // 脖子/身体（从上后方探出）
    g.fillColor = this._col('#a82a22'); g.strokeColor = this._col(OUT); g.lineWidth = 1.8;
    g.moveTo(-10 * s, -6 * s);
    g.bezierCurveTo(-34 * s, 4 * s, -46 * s, 26 * s, -30 * s, 46 * s);
    g.lineTo(-6 * s, 42 * s);
    g.bezierCurveTo(-16 * s, 26 * s, -4 * s, 10 * s, 4 * s, 0);
    g.close(); g.fill(); g.stroke();
    // 背刺
    for (let i = 0; i < 4; i++) {
      const bx = (-34 + i * 7) * s, by = (14 + i * 7) * s;
      this._tri(g, [bx - 5 * s, by - 4 * s], [bx + 3 * s, by + 3 * s], [bx + 6 * s, by - 8 * s], '#ffb23e', OUT, 1);
    }
    // 角
    this._tri(g, [-12 * s, 12 * s], [-4 * s, 30 * s], [-22 * s, 22 * s], '#ffe2a8', OUT, 1.6);
    this._tri(g, [-26 * s, 14 * s], [-24 * s, 28 * s], [-36 * s, 20 * s], '#ffe2a8', OUT, 1.6);
    // 头
    this._ell(g, 0, 0, 25 * s, 19 * s, '#d8432f', OUT, 1.8);
    // 上颚/鼻吻
    this._ell(g, 22 * s, 3 * s, 16 * s, 10 * s, '#d8432f', OUT, 1.8);
    // 鼻孔
    this._ell(g, 33 * s, 6 * s, 1.8 * s, 1.3 * s, '#4a0f0b');
    // 下颚（张嘴）
    const ang = mouth * 0.55;
    const jx = 6 * s + Math.cos(-ang) * 22 * s, jy = -8 * s + Math.sin(-ang) * 22 * s;
    g.fillColor = this._col('#b83424'); g.strokeColor = this._col(OUT); g.lineWidth = 1.6;
    g.moveTo(4 * s, -8 * s);
    g.lineTo(jx + 8 * s, jy - 3 * s);
    g.lineTo(jx + 6 * s, jy - 9 * s);
    g.lineTo(0, -16 * s);
    g.close(); g.fill(); g.stroke();
    // 口腔
    this._ell(g, 12 * s, (-9 - mouth * 4) * s, 11 * s, Math.max(2, mouth * 9) * s, '#5c0d14');
    // 牙
    for (let i = 0; i < 4; i++) {
      const tx = (16 + i * 5) * s;
      this._tri(g, [tx, 1 * s], [tx + 3 * s, 1 * s], [tx + 1.5 * s, -3.5 * s], '#fff6dc');
      this._tri(g, [tx, (-6 - mouth * 3) * s], [tx + 3 * s, (-6 - mouth * 3) * s], [tx + 1.5 * s, (-2.5 - mouth * 2) * s], '#fff6dc');
    }
    // 眼睛（红眼闪烁）
    const glow = 0.45 + 0.55 * Math.abs(Math.sin(t * (3 + p * 4)));
    this._ell(g, 6 * s, 8 * s, 6.2 * s, 5 * s, '#3b0d09');
    if (!blink) {
      this._ell(g, 6 * s, 8 * s, 4.6 * s, 3.8 * s, '#ffdd55');
      this._ell(g, 7.4 * s, 8 * s, 1.5 * s, 3.2 * s, '#2a0604');
      g.fillColor = this._col('#ff3b1f', 0.28 * glow);
      g.circle(6 * s, 8 * s, 10.5 * s); g.fill();
    } else {
      this._rect(g, 1 * s, 8 * s, 10 * s, 1.6 * s, '#3b0d09');
    }
    // 火焰（朝国王方向喷）
    const fire = Math.max(0, Math.min(1, (mouth - 0.35) * 1.8 + p * 0.4));
    if (fire > 0.08) {
      const fx0 = 36 * s, fy0 = (-4 - mouth * 5) * s;
      const len = (16 + 34 * fire) * s;
      for (let k = 2; k >= 0; k--) {
        const col = k === 2 ? '#ff7a1a' : (k === 1 ? '#ffb62e' : '#fff3a8');
        const w = (1 - k * 0.24) * 9 * s;
        const L = len * (1 - k * 0.22);
        for (let i = 0; i < 3; i++) {
          const ph = t * 16 + i * 2.1 + k;
          const px = fx0 + L * (i + 0.6) / 3;
          const py = fy0 + Math.sin(ph) * 5 * s - (i * 0.8 * s);
          const pr = w * (1.05 - i * 0.2) * (0.85 + 0.2 * Math.sin(ph * 1.7));
          g.fillColor = this._col(col, 0.9 - k * 0.12);
          g.circle(px, py, Math.max(1, pr)); g.fill();
        }
      }
    }
  }

  /** 暴龙：绿色大头 + 大嘴獠牙 + 红眼 + 咆哮声波 + 小短手 */
  private _drawDino(g: Graphics, s: number, t: number, p: number, mouth: number, blink: boolean): void {
    const OUT = '#173823';
    const stomp = Math.sin(t * 6) * (1.2 + p * 2.2) * s;
    // 身体/脖子
    g.fillColor = this._col('#3f8f4e'); g.strokeColor = this._col(OUT); g.lineWidth = 1.8;
    g.moveTo(-6 * s, -8 * s);
    g.bezierCurveTo(-26 * s, 2 * s, -38 * s, 26 * s, -24 * s, 46 * s + stomp);
    g.lineTo(0, 44 * s + stomp);
    g.bezierCurveTo(-10 * s, 28 * s, 0, 8 * s, 8 * s, 0);
    g.close(); g.fill(); g.stroke();
    // 背纹
    for (let i = 0; i < 3; i++) {
      this._ell(g, (-24 - i * 3) * s, (16 + i * 8) * s + stomp, 5 * s, 2.2 * s, '#2c6b39');
    }
    // 头
    this._ell(g, 0, 0, 24 * s, 19 * s, '#4fa660', OUT, 1.8);
    // 上颚/大鼻吻
    this._ell(g, 20 * s, 1 * s, 19 * s, 12 * s, '#57b36a', OUT, 1.8);
    // 上牙
    for (let i = 0; i < 5; i++) {
      const tx = (10 + i * 5.5) * s;
      this._tri(g, [tx, -8 * s], [tx + 3.6 * s, -8 * s], [tx + 1.8 * s, -13 * s], '#fffbe8');
    }
    // 下颚（张嘴咆哮）
    const ang = mouth * 0.5;
    const jx = 2 * s + Math.cos(-ang) * 26 * s, jy = -12 * s + Math.sin(-ang) * 26 * s;
    g.fillColor = this._col('#3d8a4d'); g.strokeColor = this._col(OUT); g.lineWidth = 1.6;
    g.moveTo(-2 * s, -12 * s);
    g.lineTo(jx, jy);
    g.lineTo(jx - 4 * s, jy - 7 * s);
    g.lineTo(-6 * s, -21 * s);
    g.close(); g.fill(); g.stroke();
    // 下牙
    for (let i = 0; i < 4; i++) {
      const tt = 0.18 + i * 0.2;
      const tx = -2 * s + (jx + 2 * s) * tt, ty = -12 * s + (jy + 12 * s) * tt;
      this._tri(g, [tx, ty + 1 * s], [tx + 3.4 * s, ty + 1 * s], [tx + 1.6 * s, ty + 6 * s], '#fffbe8');
    }
    // 口腔
    this._ell(g, 12 * s, (-12 - mouth * 3) * s, 14 * s, Math.max(2, mouth * 10) * s, '#7a1c2c');
    // 眼
    this._ell(g, 4 * s, 9 * s, 5.6 * s, 4.8 * s, '#1c2a14');
    if (!blink) {
      this._ell(g, 4.6 * s, 9 * s, 3.6 * s, 3 * s, '#ff4133');
      this._ell(g, 5.4 * s, 9 * s, 1.3 * s, 2.4 * s, '#220604');
      const gl = 0.4 + 0.5 * Math.abs(Math.sin(t * (3.4 + p * 4)));
      g.fillColor = this._col('#ff3b1f', 0.25 * gl); g.circle(4.6 * s, 9 * s, 9 * s); g.fill();
    } else {
      this._rect(g, 0, 9 * s, 9 * s, 1.6 * s, '#1c2a14');
    }
    // 小短手（抓动）
    const arm = Math.sin(t * 9) * 4 * s;
    g.fillColor = this._col('#4fa660'); g.strokeColor = this._col(OUT); g.lineWidth = 1.4;
    g.moveTo(-8 * s, -20 * s); g.lineTo(2 * s + arm, -26 * s); g.lineTo(4 * s + arm, -21 * s); g.lineTo(-6 * s, -15 * s); g.close();
    g.fill(); g.stroke();
    this._tri(g, [2 * s + arm, -26 * s], [6 * s + arm, -29 * s], [4 * s + arm, -23 * s], '#fffbe8');
    // 咆哮声波
    if (mouth > 0.45) {
      const a = (mouth - 0.45) * 1.4;
      g.strokeColor = this._col('#ffffff', 0.5 * a); g.lineWidth = 1.8 * s;
      for (let i = 0; i < 3; i++) {
        g.circle((30 + i * 9) * s, -10 * s, (10 + i * 6) * s); g.stroke();
      }
    }
  }

  /** 独眼巨怪：紫色圆身 + 独眼（红/绿闪烁）+ 双角 + 大嘴獠牙 + 拳头 */
  private _drawCyclops(g: Graphics, s: number, t: number, p: number, mouth: number, blink: boolean): void {
    const OUT = '#2a1550';
    const bob = Math.sin(t * 3.2) * 2 * s * (0.6 + p);
    // 手臂/拳头（随压迫挥动）
    const punch = Math.max(0, Math.sin(t * 4.6)) * (6 + p * 6) * s;
    this._ell(g, -30 * s, (-6 + bob) * s, 11 * s, 10 * s, '#6a3fc0', OUT, 1.8);
    this._ell(g, 30 * s + punch * 0.4, (-4 + bob) * s, 12 * s, 11 * s, '#7a4bd0', OUT, 1.8);
    // 角
    this._tri(g, [-18 * s, 20 * s + bob], [-12 * s, 40 * s + bob], [-30 * s, 30 * s + bob], '#ffe8b8', OUT, 1.6);
    this._tri(g, [4 * s, 22 * s + bob], [12 * s, 40 * s + bob], [-2 * s, 34 * s + bob], '#ffe8b8', OUT, 1.6);
    // 身体
    this._ell(g, 0, 4 * s + bob, 30 * s, 28 * s, '#7a4bd0', OUT, 2);
    this._ell(g, -8 * s, 14 * s + bob, 12 * s, 8 * s, '#9569e6', undefined, 0);
    // 大嘴
    const mo = Math.max(3, mouth * 14) * s;
    this._ell(g, 2 * s, (-16 + bob) * s, 14 * s, mo, '#3a0f30', OUT, 1.6);
    for (let i = 0; i < 4; i++) {
      const tx = (-8 + i * 7) * s;
      this._tri(g, [tx, (-10 + bob) * s], [tx + 4 * s, (-10 + bob) * s], [tx + 2 * s, (-4 + bob) * s], '#fff6dc');
    }
    // 独眼
    this._ell(g, 2 * s, 6 * s + bob, 14 * s, 12 * s, '#f7f0e0', OUT, 2);
    if (!blink) {
      const iris = p > 0.6 ? '#ff3b2a' : (p > 0.3 ? '#ff8a2a' : '#3fb257');
      this._ell(g, 5 * s, 6 * s + bob, 6.5 * s, 6.5 * s, iris);
      this._ell(g, 6.4 * s, 6 * s + bob, 2.8 * s, 3 * s, '#160a10');
      this._ell(g, 2.8 * s, 9 * s + bob, 2 * s, 1.6 * s, '#ffffff', undefined, 0);
      const gl = 0.3 + 0.55 * Math.abs(Math.sin(t * (3 + p * 4)));
      g.fillColor = this._col(p > 0.55 ? '#ff3b1f' : '#ffd24a', 0.26 * gl);
      g.circle(4 * s, 6 * s + bob, 13 * s); g.fill();
    } else {
      this._rect(g, -10 * s, (6 + bob) * s, 26 * s, 2.4 * s, '#2a1550');
    }
    // 耳朵
    this._tri(g, [-30 * s, 6 * s + bob], [-40 * s, 12 * s + bob], [-29 * s, -4 * s + bob], '#6a3fc0', OUT, 1.4);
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
    const { innerL, innerR, roomTop, shelfY, shelfT, floorY, floorT, chutes, chambers } = geo;
    const boardTop = geo.board.y, boardBottom = geo.board.bottom;

    // 左右厚墙（覆盖 储石槽 + 密室/竖井 + 棋盘两侧）+ 顶棚
    const wallTop = roomTop - 10, wallBot = boardBottom + 40;
    this._addStaticBox(innerL - 5, (wallTop + wallBot) / 2, 10, wallBot - wallTop, { name: 'wallL', friction: 0.1, restitution: 0.03 });
    this._addStaticBox(innerR + 5, (wallTop + wallBot) / 2, 10, wallBot - wallTop, { name: 'wallR', friction: 0.1, restitution: 0.03 });
    this._addStaticBox(this.W / 2, roomTop - 6, innerR - innerL + 40, 10, { name: 'ceil', friction: 0.1, restitution: 0.02 });

    // 每段密室：上方储石槽底木梁（把石子托在槽里，竖井口留空）+ 下方地板
    for (let i = 0; i < chambers.length; i++) {
      const ch = chambers[i];
      this._addStaticBox((ch.x0 + ch.x1) / 2, shelfY + shelfT / 2, ch.x1 - ch.x0, shelfT, { name: 'tankBeam' + i, friction: 0.2, restitution: 0.02 });
      this._addStaticBox((ch.x0 + ch.x1) / 2, floorY + floorT / 2, ch.x1 - ch.x0, floorT, { name: 'floor' + i, friction: 0.18, restitution: 0.02 });
    }
    // 每个竖井两侧的木质隔墙（从木梁一直通到棋盘上沿；双竖井各 2 列、中间至少隔 1 列不会重叠）
    const chMidY = (shelfY + boardTop) / 2, chH = boardTop - shelfY;
    for (let i = 0; i < chutes.length; i++) {
      const c = chutes[i];
      if (c.x0 > innerL + 1) this._addStaticBox(c.x0 - 4.5, chMidY, 9, chH, { name: 'chuteWallL' + i, friction: 0.1, restitution: 0.02 });
      if (c.x1 < innerR - 1) this._addStaticBox(c.x1 + 4.5, chMidY, 9, chH, { name: 'chuteWallR' + i, friction: 0.1, restitution: 0.02 });
    }

    // 棋盘：每个还存在的方块 = 一个静态阻挡碰撞体（消除后关闭 → 石子就能流过去）
    this.tileCols = new Array(COLS * ROWS).fill(null);
    for (let i = 0; i < COLS * ROWS; i++) {
      if (this.grid[i] < 0) continue;
      const p = this._cellCenter(i);
      const box = this._addStaticBox(p.x, p.y, geo.board.cell, geo.board.cell, { name: 'tile' + i, friction: 0.22, restitution: 0.02 });
      this.tileCols[i] = box.collider;
    }

    // 棋盘底部出口传感器：石子掉出棋盘底边 → 计入「已消除石头」
    this.exitSensor = this._addStaticBox(this.W / 2, boardBottom + 16, geo.board.size + 24, 10, {
      name: 'exitSensor', sensor: true, contact: true, onContact: this._onExitContact
    });
  }

  /** 唤醒所有休眠刚体：Box2D 中静态挡板/方块失效不会主动唤醒已休眠的石子，必须手动唤醒才会真的滚落 */
  private _wakeAllStones(): void {
    for (let i = 0; i < this.stones.length; i++) {
      const rb: any = this.stones[i].body;
      if (!rb) continue;
      try { if (typeof rb.wakeUp === 'function') rb.wakeUp(); } catch (e) {}
    }
  }

  /** 出口传感器回调：只打标记，真正的计数/回收放到 update 里做 */
  private _onExitContact(self: Collider2D, other: Collider2D): void {
    if (!other || !other.node) return;
    const st: any = (other.node as any).__stone;
    if (!st || !st.inWorld || st.pendingKill) return;
    st.pendingKill = true;
    st.killBy = 'exit';
  }

  /* ============================================================
     石头：对象池 + 动态刚体
     ============================================================ */
  private _createStone(): Stone {
    const rbNode = new Node('stone');
    rbNode.layer = UI_LAYER;
    this.stoneLayer.addChild(rbNode);
    const rb: any = rbNode.addComponent(RigidBody2D);
    rb.type = ERigidBody2DType.Dynamic;
    rb.gravityScale = 1;
    rb.linearDamping = 0.12;
    rb.angularDamping = 0.55;
    rb.allowSleep = true;
    rb.fixedRotation = false;
    rb.enabledContactListener = true;
    rb.bullet = false;
    const r = this.stoneRadius;
    const col: any = rbNode.addComponent(CircleCollider2D);
    col.radius = r * 0.98;
    col.density = 1.25;
    col.friction = 0.26;
    col.restitution = 0.03;
    try { if (col.apply) col.apply(); } catch (e) {}
    const g = rbNode.addComponent(Graphics);
    const seed = (Math.random() * 1000) | 0;
    this._drawStone(g, r, seed);
    const st: Stone = { node: rbNode, body: rb, col: col, r: r, seed: seed, inWorld: false, pendingKill: false, killBy: '' };
    (rbNode as any).__stone = st;
    return st;
  }

  /** 灰色圆石子（本地坐标：中心为原点，y 向上；半径 r 约 0.29 个棋盘格） */
  private _drawStone(g: Graphics, r: number, seed: number): void {
    g.clear();
    const shades = ['#9aa0ad', '#a4a9b6', '#9096a4', '#a0a6b3'];
    const lit = shades[seed % shades.length];
    // 暗面主体
    g.fillColor = this._col('#6e737e'); g.circle(0, 0, r); g.fill();
    // 受光面（左上偏移）
    g.fillColor = this._col(lit);
    g.circle(-r * 0.13, r * 0.15, r * 0.86); g.fill();
    // 右下暗部
    g.fillColor = this._col('#52565f', 0.38);
    g.circle(r * 0.2, -r * 0.22, r * 0.62); g.fill();
    // 顶部高光
    g.fillColor = this._col('#dde2ec', 0.8);
    g.ellipse(-r * 0.34, r * 0.42, r * 0.34, r * 0.2); g.fill();
    // 描边
    g.lineWidth = Math.max(1.1, r * 0.14); g.strokeColor = this._col('#3c3f47');
    g.circle(0, 0, r * 0.97); g.stroke();
  }

  /** 从储石槽顶部放一颗石子（开局堆满 + 后续自动补充都走这里） */
  private _spawnOneFromTop(): boolean {
    if (this.destroyed || this.stones.length >= MAX_ACTIVE_STONES) return false;
    const geo = this.geo, r = this.stoneRadius;
    let st: Stone | null = null;
    for (let i = this.pool.length - 1; i >= 0; i--) {
      const p = this.pool.pop()!;
      if (p && p.node && p.node.isValid) { st = p; break; }
    }
    if (!st) st = this._createStone();
    st.pendingKill = false; st.killBy = ''; st.inWorld = true;
    st.stillT = 0; st.nudges = 0;
    const x1 = geo.innerL + r + 1.5, x2 = geo.innerR - r - 1.5;
    const x = x1 + Math.random() * Math.max(1, x2 - x1);
    const y = geo.roomTop + r + 2 + Math.random() * 4;
    st.node.active = true;
    st.node.setPosition(x, -y, 0);
    st.node.angle = Math.random() * 360;
    try {
      const b: any = st.body;
      b.enabled = true;
      b.linearVelocity = new Vec2(((Math.random() - 0.5) * 18) / PHYSICS_PTM, 0);
      b.angularVelocity = (Math.random() - 0.5) * 3;
      b.wakeUp();
    } catch (e) {}
    this.stones.push(st);
    return true;
  }

  private _recycleStone(st: Stone): void {
    st.inWorld = false;
    st.pendingKill = false;
    st.stillT = 0;
    st.nudges = 0;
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
  /** 分析棋盘：所有横/竖 ≥3 连的格子 + 4 连（直线消除）/ ≥5 连（爆炸块） */
  private _analyzeMatches(): any {
    const mark: any = {};
    const lines4: any[] = [];
    const boom: number[] = [];
    for (let r = 0; r < ROWS; r++) {
      let start = 0;
      for (let c = 1; c <= COLS; c++) {
        const v0 = this.grid[r * COLS + start];
        const same = c < COLS && v0 >= 0 && this.grid[r * COLS + c] === v0;
        if (!same) {
          const len = c - start;
          if (len >= 3 && v0 >= 0) {
            for (let k = start; k < c; k++) mark[r * COLS + k] = true;
            if (len === 4) lines4.push({ dir: 'h', r: r, c: start, len: len });
            else if (len >= 5) boom.push(r * COLS + start + Math.floor(len / 2));
          }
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
          if (len >= 3 && v0 >= 0) {
            for (let k = start; k < r; k++) mark[k * COLS + c] = true;
            if (len === 4) lines4.push({ dir: 'v', r: start, c: c, len: len });
            else if (len >= 5) boom.push((start + Math.floor(len / 2)) * COLS + c);
          }
          start = r;
        }
      }
    }
    const cells: number[] = [];
    for (const k in mark) if (mark[k]) cells.push(Number(k));
    return { cells: cells, lines4: lines4, boom: boom };
  }
  /** 找出棋盘上所有横/竖 ≥3 连的格子下标 */
  private _findMatches(): number[] {
    return this._analyzeMatches().cells;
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
  /** 棋盘是否还有“可走步”（交换任意两块相邻且都存在的方块后能形成三连；空洞格不能交换） */
  private _hasValidMove(): boolean {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        if (this.grid[i] < 0) continue;
        if (this.ice[i] > 0) continue;   // 冰封格不能移动
        if (c + 1 < COLS && this.grid[i + 1] >= 0 && !(this.ice[i + 1] > 0)) {
          const j = i + 1;
          const t = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t;
          const ok = this._wouldMatch(r, c) || this._wouldMatch(r, c + 1);
          const t2 = this.grid[i]; this.grid[i] = this.grid[j]; this.grid[j] = t2;
          if (ok) return true;
        }
        if (r + 1 < ROWS && this.grid[i + COLS] >= 0 && !(this.ice[i + COLS] > 0)) {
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
  /** 生成一个开局棋盘：4 色、无初始三连、保证有可走步；按关卡配置随机放置「冰封格」 */
  private _createBoard(): void {
    const rng = mulberry32(((this.seed || 1) ^ 0x9e3779b9) >>> 0);
    this.grid = new Array(COLS * ROWS).fill(0);
    this.ice = new Array(COLS * ROWS).fill(0);
    let ok = false;
    for (let attempt = 0; attempt < 60 && !ok; attempt++) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const banned: any = {};
          if (c >= 2 && this.grid[r * COLS + c - 1] === this.grid[r * COLS + c - 2]) banned[this.grid[r * COLS + c - 1]] = true;
          if (r >= 2 && this.grid[(r - 1) * COLS + c] === this.grid[(r - 2) * COLS + c]) banned[this.grid[(r - 1) * COLS + c]] = true;
          const opts: number[] = [];
          for (let k = 0; k < NUM_COLORS; k++) if (!banned[k]) opts.push(k);
          this.grid[r * COLS + c] = opts[Math.floor(rng() * opts.length)];
        }
      }
      ok = this._findMatches().length === 0 && this._hasValidMove();
    }
    if (!ok) {
      // 兜底：手工构造一个一定成立的局面
      for (let i = 0; i < COLS * ROWS; i++) this.grid[i] = (Math.floor(i / COLS) + (i % COLS) * 2) % NUM_COLORS;
      this.grid[0] = 0; this.grid[1] = 1; this.grid[2] = 0; this.grid[COLS] = 0; this.grid[COLS + 1] = 0;
      this.grid[2 * COLS + 1] = 1;
    }
    // 冰封格（少量，早期/低难度不出现；不挨在一起，不放在第 1 行）
    const wantIce = Math.max(0, Math.min(4, (this.lvl && this.lvl.iceCount) || 0));
    if (wantIce > 0) {
      for (let round = 0; round < 3; round++) {
        this.ice.fill(0);
        let placed = 0, tries = 0;
        while (placed < wantIce && tries < 120) {
          tries++;
          const idx = Math.floor(rng() * COLS * ROWS);
          const rr = Math.floor(idx / COLS), cc = idx % COLS;
          if (rr < 1) continue;
          if (this.ice[idx] > 0) continue;
          if (cc > 0 && this.ice[idx - 1] > 0) continue;
          if (cc < COLS - 1 && this.ice[idx + 1] > 0) continue;
          if (rr > 0 && this.ice[idx - COLS] > 0) continue;
          if (rr < ROWS - 1 && this.ice[idx + COLS] > 0) continue;
          this.ice[idx] = 1; placed++;
        }
        if (placed >= wantIce && this._hasValidMove()) break;
        if (round === 2) this.ice.fill(0);
      }
    }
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
    if (t.ice) {
      // 冰封层：半透明冰壳 + 雪花裂纹 + 白边
      g.fillColor = this._col('#bfe6ff', 0.52); g.roundRect(-s / 2, -s / 2, s, s, 6); g.fill();
      g.fillColor = this._col('#ffffff', 0.16); g.roundRect(-s / 2 + 2, s / 2 - 2 - s * 0.3, s - 4, s * 0.3, 4); g.fill();
      g.lineWidth = Math.max(1.6, s * 0.07); g.strokeColor = this._col('#eaf8ff', 0.95); g.roundRect(-s / 2 + 1.4, -s / 2 + 1.4, s - 2.8, s - 2.8, 5); g.stroke();
      g.lineWidth = Math.max(1, s * 0.05); g.strokeColor = this._col('#ffffff', 0.9);
      g.moveTo(-s * 0.3, 0); g.lineTo(s * 0.3, 0); g.stroke();
      g.moveTo(0, -s * 0.3); g.lineTo(0, s * 0.3); g.stroke();
      g.moveTo(-s * 0.21, -s * 0.21); g.lineTo(s * 0.21, s * 0.21); g.stroke();
      g.moveTo(-s * 0.21, s * 0.21); g.lineTo(s * 0.21, -s * 0.21); g.stroke();
    }
  }
  private _acquireTile(color: number, ice?: boolean): Tile {
    let t: Tile | null = this.tilePool.length ? (this.tilePool.pop() as Tile) : null;
    if (!t) {
      const node = this._newNode('tile', this.tileLayer, 0, 0);
      const g = node.addComponent(Graphics);
      t = { node: node, g: g, color: color, x: 0, y: 0, ice: !!ice };
    } else {
      t.color = color; t.ice = !!ice;
      try { t.node.active = true; t.node.setScale(1, 1, 1); t.node.angle = 0; } catch (e) {}
    }
    this._renderTile(t);
    return t;
  }
  private _releaseTile(t: Tile): void {
    t.ice = false;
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
      const t = this._acquireTile(this.grid[i], this.ice[i] > 0);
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
    if (this.ice[idx1] > 0 || this.ice[idx2] > 0) {
      this._toast('❄ 冰封方块不能移动，先消掉同色方块帮它破冰');
      this._sfx(260, 0.08, 'square', 0.03);
      return;
    }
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

  /** 清除若干格子：特效 + 回收方块节点，返回清除数量（冰封格只破冰不清除） */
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
      if (this.ice[idx] > 0) {
        // 冰封格：破冰（保留方块与碰撞体，不下漏）
        this.ice[idx] = 0;
        if (t) { t.ice = false; this._renderTile(t); }
        this.tileFx.push({ x: p.x, y: p.y, size: cell, color: '#bfe6ff', t: 0, dur: 0.26 });
        if (this.particles.length < MAX_PARTICLES) {
          for (let k = 0; k < 6; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 50 + Math.random() * 130;
            this.particles.push({
              x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70, ay: 480,
              r: 1.5 + Math.random() * 2.4, life: 0.26 + Math.random() * 0.2, max: 0.46,
              color: k % 2 === 0 ? '#eaf8ff' : '#9fd8ff', square: true
            });
          }
        }
        this._addRing(p.x, p.y, cell * 0.52, '#bfe6ff', 0.22);
        this._addFloater('破冰！', p.x, p.y - 8, '#bfe6ff', 12);
        continue;
      }
      const col = TILE_COLORS[val].fx;
      this.tileFx.push({ x: p.x, y: p.y, size: cell, color: col, t: -Math.min(0.08, cleared * 0.006), dur: 0.34 });
      if (this.particles.length < MAX_PARTICLES) {
        for (let k = 0; k < 5; k++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 60 + Math.random() * 150;
          this.particles.push({
            x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70, ay: 480,
            r: 1.7 + Math.random() * cell * 0.07, life: 0.28 + Math.random() * 0.2, max: 0.48,
            color: k % 3 === 0 ? '#ffffff' : col, square: false
          });
        }
      }
      if (t) this._releaseTile(t);
      this.grid[idx] = -1;
      this.tileAt[idx] = null;
      this.ice[idx] = 0;
      // 关闭该格阻挡碰撞体：石子穿过这个空洞往下漏
      const tc = this.tileCols[idx];
      if (tc) {
        try { tc.enabled = false; } catch (eC) {}
        this.tileCols[idx] = null;
      }
      cleared++;
    }
    if (cleared > 0) this._wakeAllStones();
    return cleared;
  }

  /** 消除判定：交换后横/竖 ≥3 连 → 清除（挖洞不补位）；4 连 → 直线消除；≥5 连 → 爆炸块 */
  private _resolveStep(): void {
    if (this.state !== 'playing') { this.boardBusy = false; return; }
    const an = this._analyzeMatches();
    const m = an.cells;
    if (!m.length) { this._endCascade(); return; }
    this.chain++;
    // 特效范围扩展
    const ext: any = {};
    for (let i = 0; i < m.length; i++) ext[m[i]] = true;
    for (let i = 0; i < an.lines4.length; i++) {
      const L = an.lines4[i];
      if (L.dir === 'h') {
        for (let c = 0; c < COLS; c++) if (this.grid[L.r * COLS + c] >= 0) ext[L.r * COLS + c] = true;
      } else {
        for (let r = 0; r < ROWS; r++) if (this.grid[r * COLS + L.c] >= 0) ext[r * COLS + L.c] = true;
      }
    }
    for (let i = 0; i < an.boom.length; i++) {
      const ctr = an.boom[i], rr0 = Math.floor(ctr / COLS), cc0 = ctr % COLS;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = rr0 + dr, cc = cc0 + dc;
          if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) continue;
          if (this.grid[rr * COLS + cc] >= 0) ext[rr * COLS + cc] = true;
        }
      }
    }
    let special = '';
    if (an.boom.length) special = '💥 爆炸块！5 连炸 3×3';
    else if (an.lines4.length) special = an.lines4[0].dir === 'h' ? '➖ 直线消除 · 清整行！' : '❘ 直线消除 · 清整列！';
    const all: number[] = [];
    for (const k in ext) if (ext[k]) all.push(Number(k));
    const n = this._clearCells(all);
    if (!n) { this._endCascade(); return; }
    this.clearedTiles += n;
    if (special) {
      const b = this.geo.board;
      this._addFloater(special, this.W / 2, b.y + b.size * 0.46, '#ffe36e', 16);
      this._sfx(740, 0.12, 'triangle', 0.055); this._sfx(990, 0.14, 'sine', 0.05, 0.07);
      this.kingPulseT = Math.max(this.kingPulseT, 0.4);
    }
    this._onMatchCleared(n);
    this._startAnim('wait', 0.12, [], () => {
      if (this.state !== 'playing') { this.boardBusy = false; return; }
      this._endCascade();
    }, 'linear');
  }

  private _endCascade(): void {
    if (this.state === 'playing') {
      let left = 0;
      for (let i = 0; i < this.grid.length; i++) if (this.grid[i] >= 0) left++;
      if (left >= 6 && !this._hasValidMove()) {
        this._shuffleBoard();
        this._toast('没有可走步，棋盘已自动重排');
      }
    }
    this.boardBusy = false;
    this._refreshHud();
  }

  /** 重排剩余方块的颜色（空洞不动；保证无三连且尽量有可走步） */
  private _shuffleBoard(): void {
    const pos: number[] = [];
    const colors: number[] = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      if (this.grid[i] >= 0 && !(this.ice[i] > 0)) { pos.push(i); colors.push(this.grid[i]); }
    }
    if (pos.length < 3) return;
    let ok = false;
    for (let attempt = 0; attempt < 240 && !ok; attempt++) {
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = colors[i]; colors[i] = colors[j]; colors[j] = t;
      }
      for (let k = 0; k < pos.length; k++) this.grid[pos[k]] = colors[k];
      ok = this._findMatches().length === 0 && this._hasValidMove();
    }
    // 兜底：逐格贪心着色（只避开会和自己已定色邻居凑成三连的颜色），空洞保持
    for (let attempt = 0; attempt < 40 && !ok; attempt++) {
      for (let i = 0; i < COLS * ROWS; i++) if (this.grid[i] >= 0 && !(this.ice[i] > 0)) this.grid[i] = -2; // -2 = 待定
      let filled = true;
      for (let idx = pos.length - 1; idx > 0; idx--) {
        const j = Math.floor(Math.random() * (idx + 1));
        const t = pos[idx]; pos[idx] = pos[j]; pos[j] = t;
      }
      const stock: number[] = [0, 0, 0, 0];
      for (let k = 0; k < colors.length; k++) stock[colors[k]]++;
      for (let k = 0; k < pos.length; k++) {
        const i = pos[k], r = Math.floor(i / COLS), c = i % COLS;
        const banned: any = {};
        const gAt = (rr: number, cc: number): number => {
          if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) return -1;
          return this.grid[rr * COLS + cc];
        };
        if (gAt(r, c - 1) >= 0 && gAt(r, c - 1) === gAt(r, c - 2)) banned[gAt(r, c - 1)] = true;
        if (gAt(r, c + 1) >= 0 && gAt(r, c + 1) === gAt(r, c + 2)) banned[gAt(r, c + 1)] = true;
        if (gAt(r - 1, c) >= 0 && gAt(r - 1, c) === gAt(r - 2, c)) banned[gAt(r - 1, c)] = true;
        if (gAt(r + 1, c) >= 0 && gAt(r + 1, c) === gAt(r + 2, c)) banned[gAt(r + 1, c)] = true;
        const opts: number[] = [];
        let tot = 0;
        for (let q = 0; q < NUM_COLORS; q++) if (!banned[q] && stock[q] > 0) { opts.push(q); tot += stock[q]; }
        if (!opts.length) { filled = false; break; }
        // 按剩余存量加权随机抽色（保证颜色多重集与洗牌前一致）
        let pickR = Math.random() * tot;
        let chosen = opts[0];
        for (let o = 0; o < opts.length; o++) { pickR -= stock[opts[o]]; if (pickR <= 0) { chosen = opts[o]; break; } }
        this.grid[i] = chosen;
        stock[chosen]--;
      }
      if (!filled) continue;
      ok = this._findMatches().length === 0 && this._hasValidMove();
    }
    for (let k = 0; k < pos.length; k++) {
      const i = pos[k];
      if (this.grid[i] < 0) this.grid[i] = colors[k % colors.length];
      const t = this.tileAt[i];
      if (t) { t.color = this.grid[i]; this._renderTile(t); }
    }
    const b = this.geo.board;
    this._addRing(b.x + b.size / 2, b.y + b.size / 2, b.size * 0.52, '#9fd0ff', 0.32);
  }

  /** 消除后的统一反馈：飘字 / 提示缺口 / 国王举盾 / 唤醒石子 / 进度 */
  private _onMatchCleared(n: number): void {
    const geo = this.geo;
    this._addFloater('+' + n + ' 方块', this.W / 2, geo.board.y - 10, '#fff3b0', 15);
    if (this.chain > 1) this._addFloater('连锁 ×' + this.chain + '！', this.W / 2, geo.board.y + 22, '#9fd0ff', 14);
    this._addFloater(n >= 4 ? '开了个大口子 · 石子往下漏！' : '缺口打开 · 石子往下漏！', this.W / 2, geo.chamberTop + 24, '#ffd28a', 13);
    this._addRing(this.W / 2, geo.board.y + geo.board.size * 0.16, geo.roomW * 0.3, '#ffd28a', 0.28);
    this.kingPulseT = Math.max(this.kingPulseT, 0.36);
    // 消除（含连锁/多格）减缓压迫
    const relief = 0.008 * n + (n >= 5 ? 0.02 : 0) + Math.max(0, this.chain - 1) * 0.01;
    this._relieve(relief, true);
    this._wakeAllStones();
    this._sPop(n);
    this._refreshHud();
  }

  /** 减缓压迫：压迫条回退 r（0..1）；回到安全区自动解除危险警告 */
  private _relieve(r: number, show?: boolean): void {
    if (this.state !== 'playing' || !(r > 0)) return;
    const before = this.pressure;
    this.pressure = Math.max(0, this.pressure - r);
    const d = before - this.pressure;
    if (show && d > 0.004 && this.view === 'play') {
      this._addFloater('压迫 -' + Math.max(1, Math.round(d * 100)) + '%', this.W / 2, this.geo.chamberTop + 46, '#9dffb0', 12);
    }
    if (this.dangerOn && this.pressure < 0.72) this.dangerOn = false;
    this.timeLeft = Math.max(0, (1 - this.pressure) * this.pressureTime);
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
    const n = this._clearCells(idxs);
    if (!n) { this.boardBusy = false; return; }
    this.boardBusy = true;
    this.clearedTiles += n;
    this.chain = 1;
    this._onMatchCleared(n);
    this._startAnim('wait', 0.12, [], () => {
      if (this.state !== 'playing') { this.boardBusy = false; return; }
      this._endCascade();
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
    if (this.boardBusy || this.anim) { this._toast('稍等一下再用道具'); return; }
    this.stats.props[key] = n - 1;
    this._saveStats();
    this._activateProp(key);
  }
  private _activateProp(key: string): void {
    if (this.state !== 'playing') return;
    if (key === 'time') {
      this.pressure = Math.max(0, this.pressure - 0.22);
      this.timeLeft = Math.max(0, (1 - this.pressure) * this.pressureTime);
      if (this.dangerOn && this.pressure < 0.72) this.dangerOn = false;
      this._lastSecShown = -1;
      this._addFloater('⏳ 压迫 -22%', this.W / 2, this.geo.roomTop + 22, '#9dffb0', 18);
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
     HUD：道具栏 + 顶部（暂停 / 关卡·种子 / 帮助 / 消除石头进度 / 剩余秒数 / 压迫条）
     ============================================================ */
  private _buildHud(root: Node): void {
    const geo = this.geo, W = this.W;
    this.uiGfx = this._newGfx(root, 'uiGfx');

    const row1Y = geo.hudY + 4;
    const row1H = geo.compact ? 21 : 23;
    const row2Y = row1Y + row1H + 3;
    const row2H = geo.compact ? 18 : 20;
    const row3Y = row2Y + row2H + 3;
    const row3H = geo.compact ? 10 : 12;

    this.hudRects = {
      pause: { x: 7, y: row1Y, w: 46, h: row1H },
      help: { x: W - 33, y: row1Y, w: 26, h: row1H },
      target: { x: 7, y: row2Y, w: W - 80, h: row2H },
      timer: { x: W - 70, y: row2Y, w: 64, h: row2H },
      pressure: { x: 8, y: row3Y, w: W - 16, h: row3H },
    };
    this.levelPillLabels = [];
    this.levelLabel = this._label(root, '', geo.compact ? 11.8 : 13, '#ffe9a8', true, W / 2, row1Y + row1H / 2, W - 130, 'center', 2.5, '#2a1308');
    const pz = this.hudRects.pause, hp = this.hudRects.help;
    this.pauseLabel = this._label(root, '⏸', geo.compact ? 14 : 15.5, '#ffe9c4', true, pz.x + pz.w / 2, pz.y + pz.h / 2 + 1, pz.w - 4);
    this.helpLabel = this._label(root, '?', 14.5, '#ffffff', true, hp.x + hp.w / 2, hp.y + hp.h / 2 + 1, hp.w - 4);
    const tr = this.hudRects.target;
    this.targetLabel = this._label(root, '', geo.compact ? 11.8 : 13, '#ffffff', true, tr.x + tr.w / 2, tr.y + tr.h / 2, tr.w - 8, 'center', 2.5, '#2a1308');
    const tm = this.hudRects.timer;
    this.timerLabel = this._label(root, '', geo.compact ? 11.8 : 13, '#ffe08a', true, tm.x + tm.w / 2, tm.y + tm.h / 2, tm.w - 6, 'center', 2.5, '#2a1308');

    // 压迫条动态层（逐帧重画：填充 / 危险红光）
    this.pressureGfx = this._newGfx(root, 'pressureGfx');
    this.pressureLabel = this._label(root, '', geo.compact ? 8.6 : 9.6, '#ffe9c4', true, W / 2, row3Y + row3H / 2 + 0.5, W - 30, 'center', 2, '#140a08');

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
    this._drawPressureUi();
  }

  private _drawUi(): void {
    const g = this.uiGfx;
    if (!g || this.view !== 'play') return;
    const geo = this.geo, W = this.W;
    g.clear();
    const row1Y = geo.hudY + 4;
    const row1H = geo.compact ? 21 : 23;
    const row2Y = row1Y + row1H + 3;
    const row2H = geo.compact ? 18 : 20;

    // 顶部 HUD 底板
    this._rr(g, 4, geo.hudY - 1, W - 8, geo.hudH + 2, 12, '#120b20', '#4a3350', 1.3, 0.9);

    const pz = this.hudRects.pause, help = this.hudRects.help;
    if (pz) this._rr(g, pz.x, pz.y, pz.w, pz.h, 8, '#4a2f3f', '#f0b45a', 1.5);
    if (help) this._rr(g, help.x, help.y, help.w, help.h, 9, '#3b6ed6', '#bcd6ff', 1.5);
    if (this.pauseLabel) this.pauseLabel.label.string = '⏸';
    if (this.helpLabel) this.helpLabel.label.string = '?';
    if (this.levelLabel) {
      const lv = this.lvl;
      const m = lv && lv.monster;
      this.levelLabel.label.string = (m ? m.emoji + ' ' : '') + '第 ' + this.levelNo + ' 关 · 种子 ' + (lv ? lv.seedTxt : '-----');
    }

    // 目标进度条（消除石头）
    const tr = this.hudRects.target;
    this._rr(g, tr.x, tr.y, tr.w, row2H, 9, '#1c1328', '#6a4c3a', 1.3);
    const k = Math.max(0, Math.min(1, this.destroyedCount / Math.max(1, this.target)));
    if (k > 0) {
      const fw = Math.max(10, (tr.w - 4) * k);
      this._rr(g, tr.x + 2, tr.y + 2, fw, row2H - 4, 7, '#3fae62');
      this._rr(g, tr.x + 4, tr.y + 3, Math.max(4, fw - 4), (row2H - 4) * 0.42, 4, '#8ff0b0', undefined, 0, 0.45);
    }
    const tm = this.hudRects.timer;
    this._rr(g, tm.x, tm.y, tm.w, row2H, 9, '#1c1328', '#6a4c3a', 1.3);

    // 压迫条底（动态填充在 pressureGfx 里画）
    const pr = this.hudRects.pressure;
    if (pr) this._rr(g, pr.x, pr.y, pr.w, pr.h, 6, '#1c1328', '#6a4c3a', 1.2);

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

  /** 压迫条动态绘制（逐帧）：填充条 + 危险红光警告 + 文字 */
  private _drawPressureUi(): void {
    const g = this.pressureGfx;
    if (!g || this.view !== 'play') return;
    const geo = this.geo, W = this.W, H = this.H;
    g.clear();
    const pr = this.hudRects && this.hudRects.pressure;
    if (!pr) return;
    const p = Math.max(0, Math.min(1, this.pressure));
    const danger = p >= 0.72;
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 9);
    // 填充
    const fw = (pr.w - 4) * p;
    if (fw > 1) {
      const col = p >= 0.72 ? '#ff4a3a' : (p >= 0.45 ? '#ff9a3c' : '#f0c24a');
      this._rr(g, pr.x + 2, pr.y + 2, Math.max(4, fw), pr.h - 4, 4, col, undefined, 0, danger ? (0.72 + 0.28 * pulse) : 0.95);
    }
    if (danger) {
      this._rr(g, pr.x - 1, pr.y - 1, pr.w + 2, pr.h + 2, 7, undefined, '#ff5a4a', 1.6 + pulse * 1.4, 0.6 + 0.4 * pulse);
      // 全屏红光警告边框
      const a = 0.09 + 0.15 * pulse;
      const bw = 9 + 8 * pulse;
      this._rect(g, 0, 0, W, bw, '#ff2a1a', undefined, 0, a);
      this._rect(g, 0, H - bw, W, bw, '#ff2a1a', undefined, 0, a);
      this._rect(g, 0, 0, bw, H, '#ff2a1a', undefined, 0, a);
      this._rect(g, W - bw, 0, bw, H, '#ff2a1a', undefined, 0, a);
    }
    if (this.pressureLabel) {
      const m = this.lvl && this.lvl.monster;
      this.pressureLabel.label.string = (m ? m.emoji + ' ' + m.name + '压迫 ' : '压迫 ') + Math.round(p * 100) + '%';
      this.pressureLabel.label.color = this._col(danger ? '#fff2ec' : '#ffe9c4');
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
      this.timerLabel.label.string = '⏳ ' + sec + 's';
      this.timerLabel.label.color = this._col(sec <= 12 ? '#ff6b5c' : '#ffe08a');
    }
    this._drawUi();
    this._drawPressureUi();
    this._postHud(this.runStones, '第' + this.levelNo + '关 · 消除石头 ' + shown + '/' + this.target);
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
    while (this.spawnAcc >= 1 && this.spawnQueue > 0 && guard < 8) {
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
      const pos = st.node.position;
      const sy = -pos.y;
      if (st.pendingKill) {
        stones.splice(i, 1);
        this._killStone(st, this._clamp(pos.x, geo.board.x + 6, geo.board.x + geo.board.size - 6), this._clamp(sy, geo.shelfY, geo.board.bottom), 'exit');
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
        if (b.angularVelocity && Math.abs(b.angularVelocity) > 14) {
          b.angularVelocity = b.angularVelocity > 0 ? 14 : -14;
        }
        // 卡石处理：竖井/棋盘里几乎不动的石子，超时轻推一下（只推不计数）
        const spd = Math.sqrt(lv.x * lv.x + lv.y * lv.y) * PHYSICS_PTM;
        if (sy > geo.shelfY + 4 && spd < 10) {
          st.stillT = (st.stillT || 0) + dt;
          if (st.stillT > 4.5 && (st.nudges || 0) < 3) {
            st.stillT = 0; st.nudges = (st.nudges || 0) + 1;
            b.wakeUp();
            const dir = Math.random() < 0.5 ? -1 : 1;
            b.linearVelocity = new Vec2((dir * (26 + Math.random() * 24)) / PHYSICS_PTM, (-14) / PHYSICS_PTM);
          }
        } else {
          st.stillT = 0;
          if (sy <= geo.shelfY + 4) st.nudges = 0;
        }
      } catch (e) {}
      // 兜底：掉出棋盘底边（传感器没抓到）/ 异常越界 → 同样算消除并回收
      if (sy > geo.board.bottom + 26 || pos.x < geo.innerL - 26 || pos.x > geo.innerR + 26 || sy < geo.roomTop - 60) {
        stones.splice(i, 1);
        this._killStone(st, this._clamp(pos.x, geo.board.x + 6, geo.board.x + geo.board.size - 6), this._clamp(sy, geo.shelfY, geo.board.bottom + 2), 'exit');
        if (this.state !== 'playing') return;
      }
    }
  }

  private _killStone(st: Stone, px: number, py: number, why: string): void {
    if (this.destroyed) return;
    this.destroyedCount++;
    this.runStones++;
    // 大批石子漏出也能减缓压迫
    this._relieve(0.003);
    // 碎裂粒子（石屑，受同屏粒子上限保护）
    if (this.particles.length < MAX_PARTICLES) {
      for (let k = 0; k < 8; k++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 50 + Math.random() * 150;
        this.particles.push({
          x: px, y: py, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, ay: 520,
          r: 1.6 + Math.random() * 2.6, life: 0.24 + Math.random() * 0.22, max: 0.46,
          color: k % 3 === 0 ? '#ffd98a' : (k % 3 === 1 ? '#b9bcc4' : '#8f929c'), square: true
        });
      }
    }
    this._addRing(px, py, this.stoneRadius * 1.8, '#ffe6a8', 0.24);
    const now = Date.now();
    if (now - this._lastKillSfx > 110) {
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
    this._refreshHud();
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
    this._refreshHud();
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
    const lvlNo = this.levelNo || 1;
    if (win) {
      if (!silent) {
        st.maxClearedLevel = Math.max(st.maxClearedLevel || 0, lvlNo);
        this._applyWinDiff(this.elapsed);     // 连胜 +1、难度平滑上调、进入下一关
      } else {
        st.wins = (st.wins || 0) + 1;
        st.levelNo = Math.max(1, lvlNo + 1);
      }
    } else if (!silent) {
      this._applyFailDiff();                 // 失败：难度回落 1~2 档、连胜清零
    }
    if (!silent) {
      st.recent = st.recent || [];
      st.recent.unshift({
        level: lvlNo,
        cleared: this.destroyedCount,
        target: this.target,
        stones: this.runStones,
        win: !!win,
        diff: st.diff,
        t: Date.now(),
      });
      st.recent = st.recent.slice(0, 8);
    }
    this._saveStats();
    try {
      if (!silent) api.addScore('escape', (win ? lvlNo * 1000 : 0) + this.runStones);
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
  /** 国王随压迫后退（盾牌震动 / 脚步烟尘）+ 怪物逼近动画；仅游戏运行时调用 */
  private _updateKingMonster(dt: number): void {
    const geo = this.geo;
    if (!geo) return;
    const face = geo.kingFace;
    const ks = geo.kingScale;
    const p = Math.max(0, Math.min(1, this.pressure));
    // 国王位置：压迫越大越靠近墙角（线性后退）
    const kx = geo.kingStartX + (geo.kingCornerX - geo.kingStartX) * p;
    const moved = Math.abs(kx - this.kingX);
    this.kingX = kx;
    // 抬盾脉冲（消除方块时）
    const pulseK = this.kingPulseT > 0 ? Math.sin(Math.max(0, 1 - this.kingPulseT / 0.36) * Math.PI) : 0;
    if (this.kingPulseT > 0) this.kingPulseT = Math.max(0, this.kingPulseT - dt);
    // 盾牌震动（压迫越大抖得越凶）
    const shiver = (0.5 + p * 2.6) * Math.sin(this.elapsed * 34) * (0.45 + 0.55 * Math.abs(Math.sin(this.elapsed * 7.3)));
    const baseA = face * (this.kingBaseAngle - pulseK * 16);
    if (this.kingNode) {
      const s = ks * (1 + pulseK * 0.05);
      this.kingNode.setPosition(kx, -geo.floorY + Math.abs(shiver) * 0.28, 0);
      this.kingNode.setScale(face * s, s, 1);
    }
    const sx = kx + face * (33 * ks + geo.shieldW * 0.45);
    this.shieldX = sx;
    if (this.shieldNode) {
      this.shieldNode.setPosition(sx + Math.sin(this.elapsed * 41) * (0.35 + p * 1.5), -(geo.shieldY + Math.abs(shiver) * 0.3), 0);
      this.shieldNode.angle = baseA + shiver;
    }
    // 后退脚步烟尘
    this.dustT -= dt;
    if (this.dustT <= 0 && moved > 0.02) {
      this.dustT = Math.max(0.09, 0.4 - p * 0.24);
      const fx = kx - face * 10 * ks + (Math.random() - 0.5) * 14;
      const fy = geo.floorY - 2;
      if (this.particles.length < MAX_PARTICLES) {
        this.particles.push({
          x: fx, y: fy, vx: -face * (10 + Math.random() * 26), vy: -(6 + Math.random() * 22), ay: 26,
          r: 2 + Math.random() * 3.4, life: 0.34 + Math.random() * 0.2, max: 0.54, color: '#c9b7a4', square: false
        });
      }
    }
    // 怪物动画（约 20fps 重绘，省性能）
    this._monAcc = (this._monAcc || 0) + dt;
    if (this._monAcc >= 0.045) {
      this._monAcc = 0;
      this._drawMonster();
    }
  }

  /* ============================================================
     帧更新（由 GameEntry 驱动）
     ============================================================ */
  update(dt: number): void {
    if (this.destroyed) return;
    dt = Math.min(0.05, Math.max(0, dt));
    // 广告播放倒计时（不受暂停影响：此时 modal 类型为 adplaying）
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
    const frozenAll = this.paused || (this.modal && this.modal.type === 'pause');
    if (this.view === 'play') {
      if (this.state === 'playing' && !this.paused && !this.modal) {
        this.elapsed += dt;
        // 压迫条上涨（压迫速度由 pressureTime 决定，受动态难度控制）
        this.pressure += dt / Math.max(8, this.pressureTime);
        this.timeLeft = Math.max(0, (1 - this.pressure) * this.pressureTime);
        const sec = Math.max(0, Math.ceil(this.timeLeft));
        if (sec !== this._lastSecShown) {
          this._lastSecShown = sec;
          if (this.timerLabel) {
            this.timerLabel.label.string = '⏳ ' + sec + 's';
            this.timerLabel.label.color = this._col(sec <= 12 ? '#ff6b5c' : '#ffe08a');
          }
          if (sec <= 12 && sec > 0) this._sfx(880, 0.05, 'square', 0.025);
        }
        const wasDanger = this.dangerOn;
        this.dangerOn = this.pressure >= 0.72;
        if (this.dangerOn && !wasDanger) {
          this._toast('⚠️ 压迫危险！快消除方块放石头减缓压迫！');
          this._sfx(220, 0.22, 'sawtooth', 0.05);
        }
        if (this.pressure >= 1) {
          // 压迫条走满 = 国王被挤到墙角 → 立即判负
          this.pressure = 1;
          this.timeLeft = 0;
          this._drawPressureUi();
          this._refreshHud();
          this._fail('国王被' + ((this.lvl && this.lvl.monster && this.lvl.monster.name) || '怪物') + '逼进了死角！');
        } else {
          // 三消动画推进（交换 / 清除）
          this._updateAnim(dt);
          // 自动补石：石槽里的石子漏掉后，从预备队从顶部补满
          const inflight = this.stones.length + this.spawnQueue;
          if (this.reserve > 0 && inflight < this.pileMax) {
            const add = Math.min(this.reserve, this.pileMax - inflight);
            this.reserve -= add;
            this.spawnQueue += add;
          }
          this._updateSpawn(dt);
          this._updateStones(dt);
          // 兜底：石头全部用完还没达标 → 失败
          if (this.state === 'playing' && this.destroyedCount < this.target && this.reserve <= 0 && this.spawnQueue <= 0 && this.stones.length === 0) {
            this._fail('石头用完了，还差 ' + (this.target - this.destroyedCount) + ' 块');
          }
          if (this.state === 'playing') this._updateKingMonster(dt);
        }
      }
      this._drawPressureUi();
    }
    if (!frozenAll) {
      this._updateFx(dt);
      this._drawFx();
    }
  }

  /* ============================================================
     生命周期 / 外桥接口
     ============================================================ */
  canPause(): boolean { return this.view === 'play' && this.state === 'playing' && !this.paused; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.view === 'play' && this.state === 'playing') { this._pauseNow(true); return; }
    if (this.paused) return;
    this.paused = true;
    this.drag = null;
    this._syncPhysics();
  }
  resume(): void {
    if (this.modal && this.modal.type === 'pause') { this._resumeNow(); return; }
    if (!this.paused) return;
    this.paused = false;
    this.drag = null;
    this._syncPhysics();
  }
  /** Android 返回键：暂停面板 → 继续；弹窗 → 关弹窗；关卡内 → 弹暂停面板；主界面 → 交给宿主返回小游戏大厅 */
  handleBack(): boolean {
    if (this.destroyed) return false;
    if (this.modal) {
      const t = this.modal.type;
      if (t === 'pause') { this._resumeNow(); return true; }
      if (t === 'result') { this._closeModal(); this._backToMenu(); return true; }
      if (t === 'adplaying') return true;
      this._closeModal();
      return true;
    }
    if (this.view === 'play') {
      if (this.state === 'playing') { this._pauseNow(); return true; }
      this._backToMenu();
      return true;
    }
    return false;
  }
  useProp(name: string): void {
    const map: any = { time: 'time', delay: 'time', bomb: 'bomb', shuffle: 'shuffle', '换一换': 'shuffle', '延时': 'time', '炸弹': 'bomb' };
    const k = map[name] || map[name && name.toLowerCase ? name.toLowerCase() : name];
    if (k) this._onPropTap(k);
  }
  cmd(name: string): void {
    if (name === 'escStart') this._startFromMenu();
    else if (name === 'escRetry') { if (this.view === 'play' && this.lvl) this._restartLevel(); else this._startFromMenu(); }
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
    try { if (this._onVis) document.removeEventListener('visibilitychange', this._onVis); } catch (eV) {}
    try { if (this._onAppHide) window.removeEventListener('lcapphide', this._onAppHide); } catch (eV2) {}
    this._onVis = null; this._onAppHide = null;
    try { PhysicsSystem2D.instance.autoSimulation = false; } catch (e3) {}
    this._destroyNode(this.modalRoot); this.modalRoot = null; this.modal = null;
    this._destroyNode(this.playRoot); this.playRoot = null;
    this._destroyNode(this.menuRoot); this.menuRoot = null;
    this.stones = []; this.pool = []; this.tileAt = []; this.tilePool = []; this.anim = null;
    this.particles = []; this.rings = []; this.floaters = []; this.tileFx = [];
    try { this.root.removeSelf(); } catch (e4) {}
  }
}