/**
 * PinballGame.ts — 三维弹珠 · 太空军校生（Space Cadet）v16，Cocos Creator 3.8.6 纯代码实现
 *
 * 复刻 Windows 自带《三维弹珠》(3D Pinball for Windows – Space Cadet) 的台面与玩法：
 *  - 右侧弹簧发射道（按住蓄力、松开弹射）→ 顶部环绕拱道 → 左上出球 → 左侧环绕轨道 → 左挡板进道；
 *  - 三枚圆形缓冲器（pop bumper）、顶部 3 盏航道灯（全亮升奖励倍数）、左右两组 3 连活动靶（drop target）、
 *    3 枚立靶（standup）、右下「发射坡道」入口（触发后球沿升高轨道飞越台面落回左侧）；
 *  - 左右挡板（左/右半屏点按）、弹片（slingshot）、掉球（drain）判定，每局 3 球；
 *  - 太空军校生军衔晋升任务链（航道灯→左靶→缓冲器→坡道→右靶→立靶 → 晋升下一军衔），
 *    每球结束结算奖励分（奖励值 × 倍数），最高分/最高军衔写入 localStorage。
 *  - 顶部：暂停按钮 + 标题；底部：液晶风格计分板（军衔 / 球数 / 最高分 / 分数 / 任务 / 奖励）。
 *  - 暂停面板（继续 / 重新开始 / 返回大厅）；切后台自动暂停；Android 返回键处理。
 *
 * 物理：自研 2D 刚体（圆球 vs 线段/圆弧/圆/旋转挡板胶囊），固定步长 1/240s，子步进防穿模。
 * 全部画面由 Graphics + Label 程序化绘制，无任何外部资源。
 */
import { Node, UITransform, Graphics, Label, Color, Layers, input, Input, sys } from 'cc';
import { LNode, parseColor } from './Lite';
import { bridge, api } from './GameBridge';

const UI_LAYER = Layers.Enum.UI_2D;

/* ---------------- 台面几何（台面坐标系：x 向右 0..360，y 向上 0..640） ---------------- */
const TW = 360;
const TH = 640;
const BALL_R = 8.2;
const GRAV = -620;          // 台面倾斜带来的“向下”重力（单位/秒²）
const ROLL_FRIC = 1.8;      // 贴面滚动阻尼（1/s）：球在墙面/坡道上滚动时减速，手感更接近原版慢速台面
const MAX_V = 1400;         // 球速上限（防穿模）
const FIXED = 1 / 240;      // 固定物理步长
const FLIP_R = 6.5;
const FLIP_LEN = 52;
const FLIP_SPEED = 26;      // 挡板角速度 rad/s
const ARC_CX = 180, ARC_CY = 470, ARC_RO = 160, ARC_RI = 132;   // 顶部外拱 / 发射道内拱
const LANE_X0 = 312, LANE_X1 = 340;
const LANE_ANG = 152 * Math.PI / 180;   // 内拱终点（放球出口）
const CHUTE_X = ARC_CX + ARC_RI * Math.cos(LANE_ANG);
const CHUTE_Y = ARC_CY + ARC_RI * Math.sin(LANE_ANG);
const PLUNGER_X = 326, PLUNGER_Y = 44;
const RAMP_SPEED = 560;
const RAMP_ENTRY = { x: 294, y: 204, r: 15 };
const ORBIT_SENSOR = { x: 34, y: 300, r: 12 };
const RAMP_PATH: number[][] = [
  [292, 214], [282, 262], [250, 300], [208, 318], [160, 314], [112, 290], [82, 258], [70, 226],
];
const STORE_KEY = 'lc_pinball_v1';
const RANKS = ['太空军校生', '少尉', '中尉', '上尉', '少校', '中校', '上校', '准将', '少将', '中将', '上将'];
const MAX_BALLS = 3;
const BONUS_MULT_MAX = 5;

/** 军衔任务链（按顺序逐条完成；整轮完成后晋升军衔并进入下一轮，需求数递增） */
const MISSIONS = [
  { kind: 'lanes', text: '点亮 3 盏顶部航道灯', base: 3 },
  { kind: 'bankA', text: '击倒左侧 3 个活动靶', base: 3 },
  { kind: 'bumpers', text: '撞击中央缓冲器', base: 6 },
  { kind: 'ramp', text: '冲上发射坡道', base: 2 },
  { kind: 'bankB', text: '击倒右侧 3 个活动靶', base: 3 },
  { kind: 'standups', text: '击中立靶', base: 4 },
];

function segClosest(px: number, py: number, ax: number, ay: number, bx: number, by: number): { x: number; y: number } {
  const ex = bx - ax, ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 0 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return { x: ax + ex * t, y: ay + ey * t };
}

interface Ball {
  x: number; y: number; vx: number; vy: number;
  mode: 'lane' | 'free' | 'ramp' | 'drained';
  rampD: number;
  trail: number[][];
  vis: boolean;
}
interface Flipper { px: number; py: number; len: number; r: number; rest: number; up: number; a: number; omega: number; pressed: boolean; }
interface Wall { ax: number; ay: number; bx: number; by: number; r: number; e: number; kind: string; flash: number; }
interface ArcW { cx: number; cy: number; R: number; a0: number; a1: number; r: number; e: number; }
interface Post { x: number; y: number; r: number; e: number; }
interface Bumper { x: number; y: number; r: number; flash: number; cool: number; hits: number; }
interface DropTarget { x: number; y: number; down: boolean; flash: number; bank: string; }
interface Standup { x: number; y: number; r: number; flash: number; cool: number; }
interface LaneLight { x: number; y: number; lit: boolean; glow: number; }
interface Popup { x: number; y: number; text: string; life: number; max: number; size: number; color: string; node: any; lbl: any; }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; r: number; }

export class PinballGame {
  root: LNode;
  api: any = api;
  W = 390;
  H = 844;
  sat = 0;
  sab = 0;
  destroyed = false;
  soundOn = true;

  // 视图 / 状态
  view: 'menu' | 'play' = 'menu';
  state: 'idle' | 'ready' | 'playing' | 'drained' | 'over' = 'idle';
  paused = false;
  overlayOpen = false;
  overlayKind = '';

  // 布局
  ts = 1; tw = 360; th = 640; tx = 0; ty = 0; topH = 48; botH = 108; botTop = 0;

  // 局内数据
  score = 0;
  bestScore = 0;
  bestRankIdx = 0;
  ballsLeft = MAX_BALLS;
  ballNo = 0;
  rankIdx = 0;
  round = 1;
  mIdx = 0;
  mProg = 0;
  mult = 1;
  bonusBank = 0;
  charge = 0;
  plungerHeld = false;
  acc = 0;
  stuckT = 0;
  touchNow = false;
  drainT = 0;
  rampCool = 0;
  orbitCool = 0;
  bankTimerA = 0;
  bankTimerB = 0;
  lastBonus = 0;
  newRecord = false;
  time = 0;
  toastT = 0;

  // 实体
  ball: Ball = { x: PLUNGER_X, y: PLUNGER_Y, vx: 0, vy: 0, mode: 'lane', rampD: 0, trail: [], vis: true };
  flippers: Flipper[] = [];
  walls: Wall[] = [];
  arcs: ArcW[] = [];
  posts: Post[] = [];
  bumpers: Bumper[] = [];
  targets: DropTarget[] = [];
  standups: Standup[] = [];
  lights: LaneLight[] = [];
  sparks: Spark[] = [];
  popups: Popup[] = [];
  buttons: { x: number; y: number; w: number; h: number; fn: () => void }[] = [];

  // 节点
  private tableNode: Node | null = null;
  private bgG: Graphics | null = null;
  private dynG: Graphics | null = null;
  private hudG: Graphics | null = null;
  private overlayG: Graphics | null = null;
  private overlayRoot: Node | null = null;
  private staticLabels: any[] = [];
  private hudLabels: any = {};
  private lblToast: any = null;
  private lblHint: any = null;
  private cache: any = {};

  // 输入
  private touchRole: any = {};
  private kbL = false; private kbR = false;
  private _offT: Array<() => void> = [];
  private _onVis: (() => void) | null = null;
  private _onAppHide: (() => void) | null = null;
  // 音频
  private _audio: any = null;

  constructor(root: LNode) {
    this.root = root;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    const si = bridge.insets || {};
    this.sat = si.sat || 0;
    this.sab = si.sab || 0;
    try { this.soundOn = !bridge.state || bridge.state.sound !== false; } catch (e) {}
    this._loadStats();
    this._buildWorld();
    this._computeLayout();
    this._buildTable();
    this._buildHud();
    this._bindInput();
    try {
      this._onVis = () => { try { if (document.hidden) this._autoPause(); } catch (e) {} };
      document.addEventListener('visibilitychange', this._onVis);
      this._onAppHide = () => { this._autoPause(); };
      window.addEventListener('lcapphide', this._onAppHide);
    } catch (e) {}
    this._goMenu();
    bridge.post({ t: 'ready' });
  }

  private _autoPause(): void {
    if (this.destroyed) return;
    if (this.view === 'play' && (this.state === 'ready' || this.state === 'playing' || this.state === 'drained') && !this.overlayOpen && !this.paused) {
      this._openPause();
    }
  }

  /* ============================================================
     基础工具
     ============================================================ */
  private _col(css: string, alpha?: number): Color {
    const c = parseColor(css);
    if (alpha != null) c.a = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    return c;
  }
  private _newNode(name: string, parent: Node | null, x?: number, yScreen?: number): Node {
    const n = new Node(name);
    n.layer = UI_LAYER;
    n.addComponent(UITransform);
    if (x != null && yScreen != null) n.setPosition(x, -yScreen, 0);
    if (parent) parent.addChild(n);
    return n;
  }
  private _newGfx(parent: Node | null, name?: string): Graphics {
    const n = this._newNode(name || 'g', parent, 0, 0);
    return n.addComponent(Graphics);
  }
  private _label(parent: Node, text: string, size: number, color: string, bold: boolean, cx: number, cy: number,
                 width: number, align?: string, stroke?: number, strokeColor?: string, parentUsesUpCoords?: boolean): any {
    const n = this._newNode('lbl', null);
    const ui = n.getComponent(UITransform)!;
    if (align === 'left') ui.setAnchorPoint(0, 0.5);
    else if (align === 'right') ui.setAnchorPoint(1, 0.5);
    else ui.setAnchorPoint(0.5, 0.5);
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
    l.enableWrapText = false;
    l.overflow = Label.Overflow.SHRINK;
    if (stroke && stroke > 0) {
      l.enableOutline = true;
      l.outlineWidth = stroke;
      l.outlineColor = this._col(strokeColor || '#000000');
    } else {
      l.enableOutline = false;
    }
    l.string = text;
    if (parent) parent.addChild(n);
    if (parentUsesUpCoords) n.setPosition(cx, cy, 0); else n.setPosition(cx, -cy, 0);
    return { node: n, label: l, ui: ui };
  }
  private _lblSet(o: any, text: string): void {
    if (o && o.label && o.label.string !== text) o.label.string = text;
  }
  private _destroyNode(n: Node | null): void {
    if (!n) return;
    try { if (n.isValid) n.destroy(); } catch (e) {}
  }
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
  /** 台面本地坐标（y 向上，y 为底边）专用矩形 */
  private _rectU(g: Graphics, x: number, y: number, w: number, h: number, fill?: string, stroke?: string, lw?: number, alpha?: number): void {
    if (fill) {
      g.fillColor = this._col(fill, alpha);
      g.rect(x, y, w, h);
      g.fill();
    }
    if (stroke) {
      g.lineWidth = lw || 1.5;
      g.strokeColor = this._col(stroke, alpha);
      g.rect(x, y, w, h);
      g.stroke();
    }
  }
  /** 台面本地坐标（y 向上）专用圆 */
  private _circleU(g: Graphics, cx: number, cy: number, r: number, fill?: string, stroke?: string, lw?: number, alpha?: number): void {
    if (fill) {
      g.fillColor = this._col(fill, alpha);
      g.circle(cx, cy, r);
      g.fill();
    }
    if (stroke) {
      g.lineWidth = lw || 1.5;
      g.strokeColor = this._col(stroke, alpha);
      g.circle(cx, cy, r);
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
  private _clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }
  private _fmt(n: number): string {
    const s = String(Math.max(0, Math.floor(n)));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  private _inRect(x: number, y: number, r: any): boolean {
    return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  /* ============================================================
     存档
     ============================================================ */
  private _loadStats(): void {
    try {
      const raw = sys.localStorage.getItem(STORE_KEY);
      if (raw) {
        const o = JSON.parse(raw) || {};
        this.bestScore = Math.max(0, Math.floor(Number(o.bestScore) || 0));
        this.bestRankIdx = Math.max(0, Math.min(RANKS.length - 1, Math.floor(Number(o.bestRankIdx) || 0)));
      }
    } catch (e) {}
  }
  private _saveStats(): void {
    try { sys.localStorage.setItem(STORE_KEY, JSON.stringify({ bestScore: this.bestScore, bestRankIdx: this.bestRankIdx })); } catch (e) {}
  }

  /* ============================================================
     音频（WebAudio 合成）
     ============================================================ */
  setSound(on: boolean): void { this.soundOn = !!on; }
  private _sfx(freq: number, dur: number, type?: string, vol?: number, delay?: number, freq2?: number): void {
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
      o.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (freq2) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq2), t0 + dur);
      gn.gain.setValueAtTime(0.0001, t0);
      gn.gain.exponentialRampToValueAtTime(vol || 0.05, t0 + 0.01);
      gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(gn); gn.connect(ac.destination);
      o.start(t0); o.stop(t0 + dur + 0.04);
    } catch (e) {}
  }
  private _unlockAudio(): void {
    try { if (this._audio && this._audio.state === 'suspended') this._audio.resume(); } catch (e) {}
  }
  private _sClick(): void { this._sfx(620, 0.05, 'triangle', 0.05); }
  private _sFlip(): void { this._sfx(190, 0.035, 'square', 0.035, 0, 130); }
  private _sPlunger(p: number): void { this._sfx(110 + p * 60, 0.16, 'triangle', 0.06, 0, 320 + p * 220); }
  private _sBumper(): void { this._sfx(660, 0.07, 'square', 0.05, 0, 990); }
  private _sSling(): void { this._sfx(320, 0.05, 'triangle', 0.05, 0, 220); }
  private _sTarget(): void { this._sfx(740, 0.05, 'square', 0.045); }
  private _sStandup(): void { this._sfx(520, 0.06, 'sine', 0.05, 0, 780); }
  private _sLane(): void { this._sfx(880, 0.08, 'sine', 0.05, 0, 1320); }
  private _sRamp(): void { [440, 660, 880, 1320].forEach((f, i) => this._sfx(f, 0.09, 'triangle', 0.05, i * 0.07)); }
  private _sDrain(): void { [330, 240, 150].forEach((f, i) => this._sfx(f, 0.16, 'sawtooth', 0.05, i * 0.1)); }
  private _sMission(): void { [659, 784, 988, 1318].forEach((f, i) => this._sfx(f, 0.12, 'triangle', 0.055, i * 0.08)); }
  private _sRank(): void { [523, 659, 784, 1046, 1318, 1568].forEach((f, i) => this._sfx(f, 0.14, 'triangle', 0.06, i * 0.09)); }
  private _sOver(): void { [392, 330, 262, 196].forEach((f, i) => this._sfx(f, 0.22, 'sawtooth', 0.05, i * 0.15)); }

  /* ============================================================
     世界搭建（墙 / 弧 / 柱 / 缓冲器 / 靶 / 立靶 / 航道灯 / 挡板）
     ============================================================ */
  private _buildWorld(): void {
    this.walls = [];
    this.arcs = [];
    this.posts = [];
    this.bumpers = [];
    this.targets = [];
    this.standups = [];
    this.lights = [];
    const W = (ax: number, ay: number, bx: number, by: number, kind?: string) => {
      this.walls.push({ ax: ax, ay: ay, bx: bx, by: by, r: 2.5, e: 0.45, kind: kind || 'wall', flash: 0 });
    };
    // 外框
    W(20, 150, 20, 470);                                 // 左外墙
    // 左进料道弧线：从外墙顺滑弯到左挡板根部（球滚上去不弹跳）
    W(20, 150, 21, 128); W(21, 128, 27, 108); W(27, 108, 40, 90); W(40, 90, 60, 77);
    W(60, 77, 85, 67); W(85, 67, 105, 60.5); W(105, 60.5, 127, 56);
    W(340, 30, 340, 470);                                // 右外墙（发射道右壁）
    W(312, 30, 312, 470);                                // 发射道左壁
    W(312, 30, 340, 30);                                 // 发射道底
    // 右进料道弧线：从发射道左壁顺滑弯到右挡板根部
    W(312, 150, 311, 128); W(311, 128, 305, 108); W(305, 108, 293, 91); W(293, 91, 275, 78);
    W(275, 78, 255, 69); W(255, 69, 240, 60);
    // 左侧环绕轨道（ORBIT）
    W(48, 205, 48, 418);
    W(48, 418, 80, 468);
    // 出球口导流唇
    W(CHUTE_X, CHUTE_Y, 50, 506);
    // 左弹片（slingshot）：三角形，斜边朝右下（朝台面中心）
    W(62, 150, 62, 196);
    W(62, 150, 112, 140);
    W(62, 196, 112, 140, 'sling');
    // 右弹片（略偏内，给右侧留出"挡板 → 坡道口"的射击通道）
    W(250, 150, 250, 196);
    W(250, 150, 200, 140);
    W(250, 196, 200, 140, 'sling');
    // 顶部外拱 / 发射道内拱
    this.arcs.push({ cx: ARC_CX, cy: ARC_CY, R: ARC_RO, a0: 0, a1: Math.PI, r: 2.5, e: 0.45 });
    this.arcs.push({ cx: ARC_CX, cy: ARC_CY, R: ARC_RI, a0: 0, a1: LANE_ANG, r: 2.5, e: 0.45 });
    // 接缝小柱
    const P = (x: number, y: number, r: number) => { this.posts.push({ x: x, y: y, r: r, e: 0.4 }); };
    P(340, 470, 3.2); P(20, 470, 3.2); P(312, 470, 3.2); P(CHUTE_X, CHUTE_Y, 3.2); P(20, 150, 3.2); P(312, 150, 3.2);
    // 缓冲器（pop bumpers）
    this.bumpers = [
      { x: 122, y: 472, r: 17, flash: 0, cool: 0, hits: 0 },
      { x: 180, y: 512, r: 17, flash: 0, cool: 0, hits: 0 },
      { x: 238, y: 472, r: 17, flash: 0, cool: 0, hits: 0 },
    ];
    // 活动靶（drop targets）：A 组（左侧横排 3 个）/ B 组（右侧横排 3 个）
    for (let i = 0; i < 3; i++) this.targets.push({ x: 100 + i * 32, y: 352, down: false, flash: 0, bank: 'A' });
    for (let i = 0; i < 3; i++) this.targets.push({ x: 236 + i * 28, y: 300, down: false, flash: 0, bank: 'B' });
    // 立靶（standups）
    this.standups = [
      { x: 110, y: 262, r: 8, flash: 0, cool: 0 },
      { x: 180, y: 252, r: 8, flash: 0, cool: 0 },
      { x: 250, y: 262, r: 8, flash: 0, cool: 0 },
    ];
    // 顶部航道灯（rollover）
    this.lights = [
      { x: 120, y: 562, lit: false, glow: 0 },
      { x: 162, y: 578, lit: false, glow: 0 },
      { x: 204, y: 576, lit: false, glow: 0 },
    ];
    // 挡板
    this.flippers = [
      { px: 118, py: 56, len: FLIP_LEN, r: FLIP_R, rest: -28 * Math.PI / 180, up: 30 * Math.PI / 180, a: -28 * Math.PI / 180, omega: 0, pressed: false },
      { px: 242, py: 56, len: FLIP_LEN, r: FLIP_R, rest: 208 * Math.PI / 180, up: 150 * Math.PI / 180, a: 208 * Math.PI / 180, omega: 0, pressed: false },
    ];
    this.ball = { x: PLUNGER_X, y: PLUNGER_Y, vx: 0, vy: 0, mode: 'lane', rampD: 0, trail: [], vis: true };
    this.sparks = [];
    this.popups = [];
  }

  /* ============================================================
     布局
     ============================================================ */
  private _computeLayout(): void {
    this.topH = 42 + this.sat;
    this.botH = 104 + this.sab;
    const availH = this.H - this.topH - this.botH - 4;
    const availW = this.W - 4;
    const s = Math.min(availW / TW, availH / TH);
    this.ts = s;
    this.tw = TW * s;
    this.th = TH * s;
    this.tx = (this.W - this.tw) / 2;
    this.ty = this.topH + 2 + Math.max(0, (availH - this.th) / 2);
    this.botTop = this.H - this.botH;
  }
  /** 屏幕坐标（左上原点，y 向下）→ 台面坐标（y 向上） */
  private _toTable(x: number, y: number): { x: number; y: number } {
    return { x: (x - this.tx) / this.ts, y: TH - (y - this.ty) / this.ts };
  }

  /* ============================================================
     静态台面美术
     ============================================================ */
  private _polyline(g: Graphics, pts: number[][], lw: number, color: string, alpha: number): void {
    g.lineWidth = lw;
    g.strokeColor = this._col(color, alpha);
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.stroke();
  }
  private _arcPts(cx: number, cy: number, R: number, a0: number, a1: number): number[][] {
    const out: number[][] = [];
    const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 90)));
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]); }
    return out;
  }
  private _drawArcWallStatic(g: Graphics, cx: number, cy: number, R: number, a0: number, a1: number): void {
    const pts = this._arcPts(cx, cy, R, a0, a1);
    this._polyline(g, pts, 9, '#060b26', 0.9);
    this._polyline(g, pts, 5.5, '#3f66c8', 1);
    this._polyline(g, pts, 2, '#b8d4ff', 0.95);
  }
  private _drawWallStatic(g: Graphics, ax: number, ay: number, bx: number, by: number): void {
    const pts = [[ax, ay], [bx, by]];
    this._polyline(g, pts, 9, '#060b26', 0.9);
    this._polyline(g, pts, 5.5, '#3f66c8', 1);
    this._polyline(g, pts, 2, '#b8d4ff', 0.95);
  }
  private _buildTable(): void {
    // 台面节点原点 = 台面左下角（屏幕坐标 y 向下，ty + TH*ts 为台面底边）；本地坐标 y 向上
    const tn = this._newNode('pbTable', this.root.node, this.tx, this.ty + TH * this.ts);
    tn.setScale(this.ts, this.ts, 1);
    this.tableNode = tn;
    const bg = this._newGfx(tn, 'pbBg');
    this.bgG = bg;
    this._drawTableStatic(bg);
    const dyn = this._newGfx(tn, 'pbDyn');
    this.dynG = dyn;

    // 弹片三角形底色（静态）+ 文字装饰
    const L = (text: string, size: number, color: string, bold: boolean, x: number, y: number, alpha?: number) => {
      const o = this._label(tn, text, size, color, bold, x, y, 220, 'center', 0, undefined, true);
      if (alpha != null) o.label.color = this._col(color, alpha);
      this.staticLabels.push(o);
      return o;
    };
    L('SPACE CADET', 15, '#3858d8', true, 180, 412, 0.9);
    L('发射坡道', 10, '#a99bff', true, 166, 340, 0.95);
    L('ORBIT', 8, '#4a90ff', true, 34, 300, 0.0);
    L('▲ 按住蓄力 · 松开弹射 ▲', 10, '#ffd98a', true, 326, 520, 0.0);

    // 弹片三角填充
    bg.fillColor = this._col('#3b2a86', 0.92);
    bg.moveTo(62, 150); bg.lineTo(62, 196); bg.lineTo(112, 140); bg.close(); bg.fill();
    bg.strokeColor = this._col('#ffd24a', 0.95); bg.lineWidth = 2.2;
    bg.moveTo(62, 196); bg.lineTo(112, 140); bg.stroke();
    bg.fillColor = this._col('#3b2a86', 0.92);
    bg.moveTo(250, 150); bg.lineTo(250, 196); bg.lineTo(200, 140); bg.close(); bg.fill();
    bg.strokeColor = this._col('#ffd24a', 0.95); bg.lineWidth = 2.2;
    bg.moveTo(250, 196); bg.lineTo(200, 140); bg.stroke();
    // 坡道口指示箭头
    bg.fillColor = this._col('#ffd24a', 0.85);
    bg.moveTo(RAMP_ENTRY.x - 6, RAMP_ENTRY.y - 8); bg.lineTo(RAMP_ENTRY.x + 6, RAMP_ENTRY.y - 8); bg.lineTo(RAMP_ENTRY.x, RAMP_ENTRY.y - 20); bg.close(); bg.fill();
    // 底部出球口装饰
    this._rectU(bg, 150, 20, 60, 12, '#02040e', undefined, 0, 0.9);
  }
  private _drawTableStatic(g: Graphics): void {
    this._rectU(g, 0, 0, TW, TH, '#060a20');
    this._circleU(g, 180, 470, 250, '#0c1a4a', undefined, 0, 0.55);
    this._circleU(g, 90, 585, 170, '#152a78', undefined, 0, 0.45);
    this._circleU(g, 270, 470, 150, '#0a2a52', undefined, 0, 0.55);
    this._circleU(g, 180, 200, 210, '#0a1440', undefined, 0, 0.5);
    // 星星
    let sd = 12345;
    const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
    for (let i = 0; i < 100; i++) {
      const x = 8 + rnd() * 344, y = 24 + rnd() * 608, r = 0.5 + rnd() * 1.5;
      this._circleU(g, x, y, r, rnd() > 0.72 ? '#ffe9a8' : '#cfe2ff', undefined, 0, 0.3 + rnd() * 0.55);
    }
    // 发射道 / 环绕道 / 坡道底纹
    this._rectU(g, LANE_X0, 30, LANE_X1 - LANE_X0, 440, '#0a1230', undefined, 0, 0.6);
    this._rectU(g, 22, 205, 26, 265, '#0d1c4e', undefined, 0, 0.55);
    const rampPts = RAMP_PATH.map((p) => [p[0], p[1]]);
    this._polyline(g, rampPts, 16, '#6a5cff', 0.22);
    this._polyline(g, rampPts, 3, '#a79dff', 0.55);
    // 底部 apron
    this._rectU(g, 0, 0, TW, 62, '#04071a', undefined, 0, 0.55);
    // 台面外框
    this._rectU(g, 2, 2, TW - 4, TH - 4, undefined, '#1c3476', 3, 0.9);
    // 墙：先画普通墙，再画弹片（弹片三角已在上层填充）
    for (const s of this.walls) this._drawWallStatic(g, s.ax, s.ay, s.bx, s.by);
    this._drawArcWallStatic(g, ARC_CX, ARC_CY, ARC_RO, 0, Math.PI);
    this._drawArcWallStatic(g, ARC_CX, ARC_CY, ARC_RI, 0, LANE_ANG);
  }

  /* ============================================================
     HUD（顶部栏 + 底部计分板）
     ============================================================ */
  private _buildHud(): void {
    const rootNode = this.root.node;
    const g = this._newGfx(rootNode, 'pbHud');
    this.hudG = g;
    const W = this.W, topH = this.topH, botTop = this.botTop, botH = this.botH;
    // 顶部栏
    this._rect(g, 0, 0, W, topH, '#050916');
    this._line(g, 0, topH, W, topH, '#2a4a9a', 1.5, 0.9);
    // 暂停按钮（圆）
    const pbx = 26, pby = topH / 2 + 1;
    this._circle(g, pbx, pby, 15, '#16234e', '#6fb4ff', 1.8);
    this._rect(g, pbx - 5, pby - 6, 3.5, 12, '#eaf3ff');
    this._rect(g, pbx + 1.5, pby - 6, 3.5, 12, '#eaf3ff');
    // 底部计分板
    this._rr(g, 5, botTop + 2, W - 10, botH - 5, 12, '#061426', '#2a86b8', 2);
    // 屏幕扫线装饰
    for (let i = 0; i < 6; i++) this._line(g, 12, botTop + 12 + i * 15, W - 12, botTop + 12 + i * 15, '#5fd0ff', 1, 0.05);

    const cx = W / 2;
    // 顶部标题
    this._label(rootNode, '三维弹珠 · 太空军校生', 16, '#eaf3ff', true, cx + 10, topH / 2 + 1, W - 110, 'center', 1, '#081a3a');
    // 底部：军衔 / 球数 / 最高分
    this.hudLabels.rank = this._label(rootNode, '军衔 太空军校生', 12, '#ffd166', true, 16, botTop + 17, 150, 'left');
    this.hudLabels.balls = this._label(rootNode, '●●●', 12, '#ff7b7b', true, cx + 30, botTop + 17, 90, 'center');
    this.hudLabels.best = this._label(rootNode, '最高 0', 11, '#7fe3c0', true, W - 16, botTop + 17, 130, 'right');
    // 分数（大号）
    this.hudLabels.score = this._label(rootNode, '0', 32, '#ffd45c', true, cx, botTop + 44, W - 36, 'center', 2, '#5a3600');
    // 任务
    this.hudLabels.mission = this._label(rootNode, '', 12.5, '#9fe8ff', true, cx, botTop + 70, W - 24, 'center');
    // 奖励 / 倍数
    this.hudLabels.bonus = this._label(rootNode, '', 11, '#c9b3ff', false, cx, botTop + 89, W - 24, 'center');
    // 浮动提示（台面底部上方）
    this.lblToast = this._label(rootNode, '', 15, '#fff2b0', true, cx, botTop - 20, W - 30, 'center', 2, '#1b0f3a');
    this.lblToast.node.active = false;
    // 蓄力 / 状态提示
    this.lblHint = this._label(rootNode, '', 12, '#ffe9a8', true, cx, botTop - 40, W - 30, 'center', 1.5, '#101030');
    this.lblHint.node.active = false;
  }
  private _refreshHud(force?: boolean): void {
    const rankTxt = '军衔 ' + RANKS[this.rankIdx] + (this.round > 1 ? ' 第' + this.round + '轮' : '');
    this._lblSet(this.hudLabels.rank, rankTxt);
    const bl = this.ballsLeft;
    this._lblSet(this.hudLabels.balls, (bl >= 1 ? '●'.repeat(bl) : '') + (bl < MAX_BALLS ? '○'.repeat(MAX_BALLS - bl) : '') + ' ' + MAX_BALLS + '球');
    this._lblSet(this.hudLabels.best, '最高 ' + this._fmt(this.bestScore));
    this._lblSet(this.hudLabels.score, this._fmt(this.score));
    const def = MISSIONS[this.mIdx] || MISSIONS[0];
    const need = this._missionNeed(this.mIdx);
    this._lblSet(this.hudLabels.mission, '任务 ' + (this.mIdx + 1) + '/' + MISSIONS.length + '：' + def.text + '  (' + Math.min(this.mProg, need) + '/' + need + ')');
    this._lblSet(this.hudLabels.bonus, '奖励 ' + this._fmt(this.bonusBank) + ' ×' + this.mult + '   ·   本轮通关奖励 ' + this._fmt(this.lastBonus));
    // 提示行
    let hint = '';
    if (this.view === 'play' && !this.overlayOpen) {
      if (this.state === 'ready') hint = '按住屏幕蓄力 · 松开弹射（球飞行时：左半屏 = 左挡板，右半屏 = 右挡板）';
      else if (this.state === 'drained') hint = '掉球！结算本球奖励…';
    }
    if (hint) {
      this._lblSet(this.lblHint, hint);
      if (!this.lblHint.node.active) this.lblHint.node.active = true;
    } else if (this.lblHint.node.active) {
      this.lblHint.node.active = false;
    }
    // toast
    if (this.toastT > 0) {
      if (!this.lblToast.node.active) this.lblToast.node.active = true;
      const a = Math.min(1, this.toastT / 0.35);
      this.lblToast.label.color = this._col('#fff2b0', a);
    } else if (this.lblToast.node.active) {
      this.lblToast.node.active = false;
    }
  }
  private _toast(msg: string, dur?: number): void {
    this._lblSet(this.lblToast, msg);
    this.toastT = dur || 1.9;
  }

  /* ============================================================
     输入
     ============================================================ */
  private _bindInput(): void {
    const on = (type: any, fn: (e: any) => void) => {
      const h = (e: any) => { try { fn(e); } catch (err) { console.warn('[pinball input]', err); } };
      input.on(type, h);
      this._offT.push(() => { try { input.off(type, h); } catch (e0) {} });
    };
    let lastTouch = 0;
    const loc = (e: any) => { const p = e.getUILocation(); return { x: p.x, y: this.H - p.y }; };
    const tid = (e: any) => { try { const v = (typeof e.getID === 'function') ? e.getID() : 0; return v == null ? 0 : v; } catch (err) { return 0; } };
    on(Input.EventType.TOUCH_START, (e: any) => { lastTouch = Date.now(); const p = loc(e); this._onDown(tid(e) + 100, p.x, p.y); });
    on(Input.EventType.TOUCH_END, (e: any) => { lastTouch = Date.now(); this._onUp(tid(e) + 100); });
    on(Input.EventType.TOUCH_CANCEL, (e: any) => { lastTouch = Date.now(); this._onUp(tid(e) + 100); });
    on(Input.EventType.MOUSE_DOWN, (e: any) => { if (Date.now() - lastTouch < 600) return; const p = loc(e); this._onDown(1, p.x, p.y); });
    on(Input.EventType.MOUSE_UP, (e: any) => { if (Date.now() - lastTouch < 600) return; this._onUp(1); });
  }
  private _roleHeld(role: string): boolean {
    for (const k in this.touchRole) if (this.touchRole[k] === role) return true;
    return false;
  }
  private _inPauseBtn(x: number, y: number): boolean {
    const px = 26, py = this.topH / 2 + 1;
    return (x - px) * (x - px) + (y - py) * (y - py) <= 20 * 20;
  }
  private _onDown(id: number, x: number, y: number): void {
    if (this.destroyed) return;
    this._unlockAudio();
    if (this.overlayOpen) {
      for (const b of this.buttons) {
        if (this._inRect(x, y, b)) { this._sClick(); b.fn(); return; }
      }
      return;
    }
    if (this.view !== 'play') return;
    if (this._inPauseBtn(x, y)) { this._openPause(); return; }
    if (this.state === 'ready') {
      this.touchRole[id] = 'P';
      this.plungerHeld = true;
      this.charge = 0;
      return;
    }
    if (this.state !== 'playing') return;
    if (x < this.W * 0.5) {
      this.touchRole[id] = 'L';
      this.flippers[0].pressed = true;
      this._sFlip();
    } else {
      this.touchRole[id] = 'R';
      this.flippers[1].pressed = true;
      this._sFlip();
    }
  }
  private _onUp(id: number): void {
    if (this.destroyed) return;
    const role = this.touchRole[id];
    if (!role) return;
    delete this.touchRole[id];
    if (role === 'P') {
      delete this.touchRole[id];
      this.plungerHeld = false;
      if (this.state === 'ready') {
        const p = Math.max(0.3, this.charge);
        this._launch(p);
      } else this.charge = 0;
    } else if (role === 'L') {
      if (!this._roleHeld('L') && !this.kbL) this.flippers[0].pressed = false;
    } else if (role === 'R') {
      if (!this._roleHeld('R') && !this.kbR) this.flippers[1].pressed = false;
    }
  }

  /* ============================================================
     游戏流程
     ============================================================ */
  private _goMenu(): void {
    this.view = 'menu';
    this.state = 'idle';
    this.overlayOpen = false;
    this.paused = false;
    this.charge = 0;
    this.plungerHeld = false;
    this.flippers[0].pressed = false;
    this.flippers[1].pressed = false;
    this.touchRole = {};
    this.ball.mode = 'lane'; this.ball.x = PLUNGER_X; this.ball.y = PLUNGER_Y; this.ball.vx = 0; this.ball.vy = 0; this.ball.vis = true; this.ball.trail = [];
    this._openOverlay('menu');
    this._drawDynamic();
    this._refreshHud();
  }
  private _startGame(): void {
    this._closeOverlay();
    this.view = 'play';
    this.score = 0;
    this.ballsLeft = MAX_BALLS;
    this.ballNo = 0;
    this.rankIdx = 0;
    this.round = 1;
    this.mIdx = 0;
    this.mProg = 0;
    this.lastBonus = 0;
    this.newRecord = false;
    this.time = 0;
    this.bankTimerA = 0; this.bankTimerB = 0;
    for (const t of this.targets) { t.down = false; t.flash = 0; }
    for (const l of this.lights) { l.lit = false; l.glow = 0; }
    for (const b of this.bumpers) { b.flash = 0; b.cool = 0; }
    this._newBall();
    this._toast('按住屏幕蓄力，松开弹射！', 2.2);
    this._refreshHud(true);
  }
  private _newBall(): void {
    this.ballNo++;
    const b = this.ball;
    b.mode = 'lane'; b.x = PLUNGER_X; b.y = PLUNGER_Y; b.vx = 0; b.vy = 0; b.rampD = 0; b.trail = []; b.vis = true;
    this.state = 'ready';
    this.charge = 0;
    this.plungerHeld = false;
    this.mult = 1;
    this.bonusBank = 0;
    this.acc = 0;
    this.stuckT = 0;
    this.rampCool = 0;
    this.orbitCool = 0;
    this.touchRole = {};
    this.flippers[0].pressed = false; this.flippers[1].pressed = false;
    this.flippers[0].a = this.flippers[0].rest; this.flippers[1].a = this.flippers[1].rest;
    this.flippers[0].omega = 0; this.flippers[1].omega = 0;
    this._refreshHud(true);
  }
  private _launch(power: number): void {
    const b = this.ball;
    if (this.state !== 'ready' || b.mode !== 'lane') return;
    const p = this._clamp(power, 0.3, 1);
    b.mode = 'free';
    b.vx = (Math.random() * 2 - 1) * 6;
    b.vy = 620 + 640 * p;
    this.state = 'playing';
    this.charge = 0;
    this.plungerHeld = false;
    this.acc = 0;
    this.stuckT = 0;
    this._sPlunger(p);
    this._spark(b.x, b.y + 8, 8, '#ffd45c', 140);
    this._refreshHud();
  }
  private _drainBall(): void {
    if (this.state !== 'playing') return;
    this.state = 'drained';
    this.drainT = 0.95;
    const b = this.ball;
    b.mode = 'drained';
    b.vx = 0; b.vy = 0; b.vis = false;
    this.flippers[0].pressed = false; this.flippers[1].pressed = false;
    this.touchRole = {};
    // 结算本球奖励分：奖励值 × 倍数
    const bonus = this.bonusBank * this.mult;
    this.lastBonus = bonus;
    this.score += bonus;
    this.ballsLeft = Math.max(0, this.ballsLeft - 1);
    this._sDrain();
    this._toast(bonus > 0 ? ('掉球！本球奖励 ' + this._fmt(this.bonusBank) + ' ×' + this.mult + ' = +' + this._fmt(bonus)) : '掉球！', 2.0);
    this._refreshHud(true);
  }
  private _afterDrain(): void {
    if (this.ballsLeft <= 0) { this._gameOver(); return; }
    this._newBall();
    this._toast('第 ' + this.ballNo + ' 球 · 按住屏幕蓄力，松开弹射！', 1.8);
    this._refreshHud(true);
  }
  private _gameOver(): void {
    this.state = 'over';
    this.newRecord = this.score > this.bestScore;
    if (this.score > this.bestScore) this.bestScore = this.score;
    if (this.rankIdx > this.bestRankIdx) this.bestRankIdx = this.rankIdx;
    this._saveStats();
    try { api.addScore('pinball', this.score); } catch (e) {}
    this._sOver();
    this._openOverlay('over');
    this._refreshHud(true);
  }

  /* ============================================================
     计分 / 任务
     ============================================================ */
  private _addScore(n: number): void {
    if (n > 0) this.score += n;
  }
  private _missionNeed(idx: number): number {
    const def = MISSIONS[idx] || MISSIONS[0];
    if (def.kind === 'lanes' || def.kind === 'bankA' || def.kind === 'bankB') return def.base;
    return def.base + (this.round - 1) * 2;
  }
  private _missionEvent(kind: string): void {
    if (this.view !== 'play' || this.state !== 'playing') return;
    const def = MISSIONS[this.mIdx];
    if (!def || def.kind !== kind) return;
    this.mProg++;
    const need = this._missionNeed(this.mIdx);
    if (this.mProg >= need) this._completeMission();
  }
  private _completeMission(): void {
    const reward = 5000 + this.round * 1000 + this.mIdx * 500;
    this.score += reward;
    this._popup(180, this.botTop ? 520 : 520, '任务完成 +' + this._fmt(reward), '#ffe36e', 15);
    this._sMission();
    this.mIdx++;
    this.mProg = 0;
    if (this.mIdx >= MISSIONS.length) {
      // 一整轮任务完成 → 晋升级军衔
      this.round++;
      this.mIdx = 0;
      if (this.rankIdx < RANKS.length - 1) this.rankIdx++;
      this.score += 20000;
      this._toast('🎖 军衔晋升：' + RANKS[this.rankIdx] + '！奖励 +20,000', 2.6);
      this._sRank();
      this._spark(180, 500, 26, '#ffe36e', 260);
    } else {
      this._toast('✔ 任务完成！下一任务：' + MISSIONS[this.mIdx].text, 2.2);
    }
    this._refreshHud(true);
  }
  private _onBumper(i: number): void {
    const b = this.bumpers[i];
    if (b.cool > 0) return;
    b.cool = 0.09;
    b.flash = 1;
    b.hits++;
    this._addScore(100 * this.mult);
    this.bonusBank += 50;
    this._sfx(620 + i * 80, 0.07, 'square', 0.05, 0, 930 + i * 120);
    this._spark(b.x, b.y, 7, '#9fe8ff', 170);
    this._popup(b.x, b.y + 22, '+' + (100 * this.mult), '#9fe8ff', 12);
    this._missionEvent('bumpers');
  }
  private _onSling(s: Wall): void {
    this._addScore(50);
    this.bonusBank += 20;
    this._sSling();
    const mx = (s.ax + s.bx) / 2, my = (s.ay + s.by) / 2;
    this._spark(mx, my, 4, '#ffd45c', 120);
  }
  private _onTarget(t: DropTarget): void {
    t.down = true;
    t.flash = 1;
    this._addScore(1000 * this.mult);
    this.bonusBank += 150;
    this._sTarget();
    this._spark(t.x, t.y, 8, t.bank === 'A' ? '#ff9a4c' : '#ff6fae', 160);
    this._popup(t.x, t.y + 18, '+' + this._fmt(1000 * this.mult), '#ffcf8a', 12);
    this._missionEvent(t.bank === 'A' ? 'bankA' : 'bankB');
    // 整组击倒 → 奖励 & 1.5 秒后复位
    let all = true;
    for (const q of this.targets) if (q.bank === t.bank && !q.down) all = false;
    if (all) {
      this._addScore(3000);
      this._toast((t.bank === 'A' ? '左侧' : '右侧') + '靶组清空！+3,000', 1.8);
      this._sMission();
      if (t.bank === 'A') this.bankTimerA = 1.6; else this.bankTimerB = 1.6;
    }
  }
  private _onStandup(s: Standup): void {
    if (s.cool > 0) return;
    s.cool = 0.12;
    s.flash = 1;
    this._addScore(500 * this.mult);
    this.bonusBank += 60;
    this._sStandup();
    this._spark(s.x, s.y, 5, '#c9a6ff', 130);
    this._popup(s.x, s.y + 16, '+' + (500 * this.mult), '#d9c2ff', 12);
    this._missionEvent('standups');
  }
  private _onLane(l: LaneLight): void {
    if (l.lit) return;
    l.lit = true;
    l.glow = 1;
    this._addScore(500 * this.mult);
    this.bonusBank += 100;
    this._sLane();
    this._spark(l.x, l.y, 6, '#ffe066', 130);
    this._missionEvent('lanes');
    let all = true;
    for (const q of this.lights) if (!q.lit) all = false;
    if (all) {
      // 三盏全亮 → 奖励倍数 +1（最高 ×5）并熄灯重置
      this.mult = Math.min(BONUS_MULT_MAX, this.mult + 1);
      this._addScore(2000);
      for (const q of this.lights) { q.lit = false; q.glow = 1; }
      this._toast('🚀 三盏航道全亮！奖励倍数 ×' + this.mult + '  (+2,000)', 2.2);
      this._sMission();
    }
  }
  private _onOrbitPass(): void {
    this._addScore(500);
    this._popup(44, 300, '环绕轨道 +500', '#8fd0ff', 12);
    this._sfx(700, 0.08, 'sine', 0.04, 0, 1000);
  }
  private _startRamp(): void {
    const b = this.ball;
    if (b.mode !== 'free' || this.rampCool > 0) return;
    b.mode = 'ramp';
    b.rampD = 0;
    b.x = RAMP_PATH[0][0]; b.y = RAMP_PATH[0][1];
    this.rampCool = 0.5;
    this._addScore(5000 * this.mult);
    this.bonusBank += 300;
    this._sfx(440, 0.3, 'sawtooth', 0.04, 0, 1320);
    this._sRamp();
    this._popup(250, 330, '发射坡道 +' + this._fmt(5000 * this.mult), '#d0c4ff', 14);
    this._missionEvent('ramp');
    this._refreshHud();
  }
  private _rampLen(): number { return 0; }
  private _rampPoint(d: number): { x: number; y: number; dx: number; dy: number; done: boolean } {
    let rem = d;
    for (let i = 0; i < RAMP_PATH.length - 1; i++) {
      const ax = RAMP_PATH[i][0], ay = RAMP_PATH[i][1], bx = RAMP_PATH[i + 1][0], by = RAMP_PATH[i + 1][1];
      const ex = bx - ax, ey = by - ay;
      const l = Math.hypot(ex, ey) || 1;
      if (rem <= l) return { x: ax + ex * rem / l, y: ay + ey * rem / l, dx: ex / l, dy: ey / l, done: false };
      rem -= l;
    }
    const n = RAMP_PATH.length - 1;
    const ax = RAMP_PATH[n - 1][0], ay = RAMP_PATH[n - 1][1], bx = RAMP_PATH[n][0], by = RAMP_PATH[n][1];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    return { x: bx, y: by, dx: (bx - ax) / l, dy: (by - ay) / l, done: true };
  }
  private _rampTotal(): number {
    let t = 0;
    for (let i = 0; i < RAMP_PATH.length - 1; i++) t += Math.hypot(RAMP_PATH[i + 1][0] - RAMP_PATH[i][0], RAMP_PATH[i + 1][1] - RAMP_PATH[i][1]);
    return t;
  }
  private _updateRamp(h: number): void {
    const b = this.ball;
    b.rampD += RAMP_SPEED * h;
    const p = this._rampPoint(b.rampD);
    b.x = p.x; b.y = p.y;
    b.vx = p.dx * 200; b.vy = p.dy * 200;
    if (p.done) {
      // 离开坡道：沿出口方向落回左侧
      b.mode = 'free';
      b.vx = p.dx * 230; b.vy = p.dy * 230;
      b.rampD = 0;
      this.rampCool = 0.5;
    }
  }

  /* ============================================================
     物理
     ============================================================ */
  private _physicsStep(h: number): void {
    // 挡板转动
    for (const f of this.flippers) {
      const tgt = f.pressed ? f.up : f.rest;
      const prev = f.a;
      const sp = FLIP_SPEED * h;
      if (f.a < tgt) f.a = Math.min(tgt, f.a + sp);
      else if (f.a > tgt) f.a = Math.max(tgt, f.a - sp);
      f.omega = (f.a - prev) / h;
    }
    if (this.rampCool > 0) this.rampCool -= h;
    if (this.orbitCool > 0) this.orbitCool -= h;
    for (const b of this.bumpers) if (b.cool > 0) b.cool -= h;
    for (const s of this.standups) if (s.cool > 0) s.cool -= h;

    const b = this.ball;
    if (!b || !b.vis) return;
    if (b.mode === 'ramp') { this._updateRamp(h); return; }
    if (b.mode === 'lane') return;

    b.vy += GRAV * h;
    const drag = 1 - 0.04 * h;
    b.vx *= drag; b.vy *= drag;
    b.x += b.vx * h;
    b.y += b.vy * h;

    this.touchNow = false;
    this._collideWalls(b);
    this._collideArcs(b);
    this._collidePosts(b);
    this._collideBumpers(b);
    this._collideStandups(b);
    this._collideTargets(b);
    this._collideFlippers(b);
    this._sensors(b);
    if (this.touchNow) { const rf = Math.max(0, 1 - ROLL_FRIC * h); b.vx *= rf; b.vy *= rf; }

    // 限速
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > MAX_V) { b.vx *= MAX_V / sp; b.vy *= MAX_V / sp; }

    // 轨迹
    if (sp > 40) {
      const tr = b.trail;
      const last = tr[tr.length - 1];
      if (!last || Math.abs(last[0] - b.x) + Math.abs(last[1] - b.y) > 5) {
        tr.push([b.x, b.y]);
        if (tr.length > 7) tr.shift();
      }
    }

    // 掉球 / 出界保护
    if (b.mode === 'free' && b.y < 14) { this._drainBall(); return; }
    if (b.x < 4 || b.x > TW - 4 || b.y > TH + 6) {
      // 极小概率穿墙：放回发射道重新发球
      this._toast('球飞出台面，重新发球', 1.4);
      b.mode = 'lane'; b.x = PLUNGER_X; b.y = PLUNGER_Y; b.vx = 0; b.vy = 0;
      this.state = 'ready'; this.charge = 0;
      return;
    }
    // 发射道回落 → 重新蓄力
    if (b.mode === 'free' && b.x > LANE_X0 + 2 && b.y < 62 && b.vy < 0) {
      b.mode = 'lane'; b.x = PLUNGER_X; b.y = PLUNGER_Y; b.vx = 0; b.vy = 0;
      this.state = 'ready'; this.charge = 0; this.plungerHeld = false;
      this._toast('力度不够，球滚回来了，再蓄力一次！', 1.6);
      return;
    }
    // 卡死检测（球几乎静止）→ 轻推
    if (sp < 9) {
      this.stuckT += h;
      if (this.stuckT > 2.2) {
        this.stuckT = 0;
        b.vx += (Math.random() * 2 - 1) * 120;
        b.vy += 160;
        this._popup(b.x, b.y + 18, '轻推', '#aef4ff', 11);
        this._sfx(120, 0.08, 'triangle', 0.05);
      }
    } else this.stuckT = 0;
  }

  private _collideWalls(b: Ball): void {
    for (const s of this.walls) {
      const cp = segClosest(b.x, b.y, s.ax, s.ay, s.bx, s.by);
      const dx = b.x - cp.x, dy = b.y - cp.y;
      const rr = BALL_R + s.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      this.touchNow = true;
      let d = Math.sqrt(d2), nx: number, ny: number;
      if (d < 1e-4) {
        const ex = s.bx - s.ax, ey = s.by - s.ay; const el = Math.hypot(ex, ey) || 1;
        nx = -ey / el; ny = ex / el;
        if (nx * b.vx + ny * b.vy > 0) { nx = -nx; ny = -ny; }
        d = 0;
      } else { nx = dx / d; ny = dy / d; }
      const pen = rr - d;
      b.x += nx * pen; b.y += ny * pen;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const e = s.kind === 'sling' ? 0.5 : s.e;
        const j = -(1 + e) * vn;
        b.vx += j * nx; b.vy += j * ny;
        if (s.kind === 'sling') {
          b.vx += nx * 310; b.vy += ny * 310;
          s.flash = 1;
          this._onSling(s);
        }
      }
    }
  }
  private _collideArcs(b: Ball): void {
    for (const a of this.arcs) {
      const dx = b.x - a.cx, dy = b.y - a.cy;
      const d = Math.hypot(dx, dy);
      if (d < 1e-4) continue;
      let ang = Math.atan2(dy, dx);
      if (ang < 0) ang += Math.PI * 2;
      const eps = 0.02;
      if (ang < a.a0 - eps || ang > a.a1 + eps) continue;
      const diff = d - a.R;
      const rr = BALL_R + a.r;
      if (Math.abs(diff) >= rr) continue;
      this.touchNow = true;
      // 球在圆内(d<R)：墙在外侧 → 法线朝圆心；球在圆外：法线背离圆心
      const inside = d < a.R;
      const nx = (inside ? -dx : dx) / d, ny = (inside ? -dy : dy) / d;
      const depth = rr - Math.abs(diff);
      b.x += nx * depth; b.y += ny * depth;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const j = -(1 + a.e) * vn;
        b.vx += j * nx; b.vy += j * ny;
      }
    }
  }
  private _collidePosts(b: Ball): void {
    for (const p of this.posts) {
      const dx = b.x - p.x, dy = b.y - p.y;
      const rr = BALL_R + p.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      b.x = p.x + nx * rr; b.y = p.y + ny * rr;
      this.touchNow = true;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { const j = -(1 + p.e) * vn; b.vx += j * nx; b.vy += j * ny; }
    }
  }
  private _collideBumpers(b: Ball): void {
    for (let i = 0; i < this.bumpers.length; i++) {
      const p = this.bumpers[i];
      const dx = b.x - p.x, dy = b.y - p.y;
      const rr = BALL_R + p.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      b.x = p.x + nx * rr; b.y = p.y + ny * rr;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { const j = -(1 + 0.5) * vn; b.vx += j * nx; b.vy += j * ny; }
      // 弹射：保证沿法线至少 300 的速度弹出
      const vn2 = b.vx * nx + b.vy * ny;
      if (vn2 < 300) { b.vx += (300 - vn2) * nx; b.vy += (300 - vn2) * ny; }
      this._onBumper(i);
    }
  }
  private _collideStandups(b: Ball): void {
    for (const p of this.standups) {
      const dx = b.x - p.x, dy = b.y - p.y;
      const rr = BALL_R + p.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr || d2 < 1e-8) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      b.x = p.x + nx * rr; b.y = p.y + ny * rr;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { const j = -(1 + 0.55) * vn; b.vx += j * nx; b.vy += j * ny; }
      const vn2 = b.vx * nx + b.vy * ny;
      if (vn2 < 150) { b.vx += (150 - vn2) * nx; b.vy += (150 - vn2) * ny; }
      this._onStandup(p);
    }
  }
  private _collideTargets(b: Ball): void {
    for (const t of this.targets) {
      if (t.down) continue;
      const cp = segClosest(b.x, b.y, t.x - 13, t.y, t.x + 13, t.y);
      const dx = b.x - cp.x, dy = b.y - cp.y;
      const rr = BALL_R + 4.5;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      let d = Math.sqrt(d2), nx: number, ny: number;
      if (d < 1e-4) { nx = 0; ny = b.vy > 0 ? -1 : 1; d = 0; } else { nx = dx / d; ny = dy / d; }
      b.x += nx * (rr - d); b.y += ny * (rr - d);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) { const j = -(1 + 0.5) * vn; b.vx += j * nx; b.vy += j * ny; }
      this._onTarget(t);
    }
  }
  private _collideFlippers(b: Ball): void {
    for (const f of this.flippers) {
      const tx = f.px + f.len * Math.cos(f.a), ty = f.py + f.len * Math.sin(f.a);
      const cp = segClosest(b.x, b.y, f.px, f.py, tx, ty);
      const dx = b.x - cp.x, dy = b.y - cp.y;
      const rr = BALL_R + f.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      let d = Math.sqrt(d2), nx: number, ny: number;
      if (d < 1e-4) {
        nx = -Math.sin(f.a); ny = Math.cos(f.a);
        if (nx * b.vx + ny * b.vy > 0) { nx = -nx; ny = -ny; }
        d = 0;
      } else { nx = dx / d; ny = dy / d; }
      b.x += nx * (rr - d); b.y += ny * (rr - d);
      this.touchNow = true;
      const rx = cp.x - f.px, ry = cp.y - f.py;
      const vcx = -f.omega * ry, vcy = f.omega * rx;
      const rel = (b.vx - vcx) * nx + (b.vy - vcy) * ny;
      if (rel < 0) {
        const e = 0.32;
        const j = -(1 + e) * rel;
        b.vx += j * nx; b.vy += j * ny;
        // 轻微切向摩擦（按时间缩放，避免每子步累积）：让球在静止挡板上缓慢滚向板尖，给玩家留出拍板时间
        const txv = -ny, tyv = nx;
        const relT = (b.vx - vcx) * txv + (b.vy - vcy) * tyv;
        const fT = 2.2 * FIXED;   // 每物理子步施加的切向阻尼（等效 2.2/s）
        b.vx -= relT * fT * txv; b.vy -= relT * fT * tyv;
      }
    }
  }
  private _sensors(b: Ball): void {
    if (b.mode !== 'free') return;
    // 顶部航道灯
    for (const l of this.lights) {
      if (l.lit) continue;
      const dx = b.x - l.x, dy = b.y - l.y;
      if (dx * dx + dy * dy < 13 * 13) this._onLane(l);
    }
    // 发射坡道入口
    if (this.rampCool <= 0) {
      const dx = b.x - RAMP_ENTRY.x, dy = b.y - RAMP_ENTRY.y;
      if (dx * dx + dy * dy < RAMP_ENTRY.r * RAMP_ENTRY.r && Math.hypot(b.vx, b.vy) > 60) this._startRamp();
    }
    // 左侧环绕轨道（被动加分）
    if (this.orbitCool <= 0) {
      const dx = b.x - ORBIT_SENSOR.x, dy = b.y - ORBIT_SENSOR.y;
      if (dx * dx + dy * dy < ORBIT_SENSOR.r * ORBIT_SENSOR.r) { this.orbitCool = 1.2; this._onOrbitPass(); }
    }
  }

  /* ============================================================
     特效（火花 / 飘字）
     ============================================================ */
  private _spark(x: number, y: number, n: number, color: string, speed: number): void {
    for (let i = 0; i < n; i++) {
      if (this.sparks.length >= 70) break;
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      const life = 0.25 + Math.random() * 0.25;
      this.sparks.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life, max: life, color: color, r: 1.2 + Math.random() * 1.6 });
    }
  }
  private _popup(x: number, y: number, text: string, color: string, size: number): void {
    // 复用池：最多 8 个
    let p: Popup | null = null;
    for (const q of this.popups) if (q.life <= 0) { p = q; break; }
    if (!p) {
      if (this.popups.length < 8 && this.tableNode) {
        const o = this._label(this.tableNode, '', size, color, true, x, y, 180, 'center', 1.5, '#0a0a20', true);
        p = { x: x, y: y, text: text, life: 0, max: 1, size: size, color: color, node: o.node, lbl: o };
        this.popups.push(p);
      } else {
        p = this.popups[0];
        for (const q of this.popups) if (q.life < p.life) p = q;
      }
    }
    p.x = x; p.y = y; p.text = text; p.size = size; p.color = color;
    p.life = 0.95; p.max = 0.95;
    p.node.active = true;
    p.lbl.label.string = text;
    p.lbl.label.fontSize = size;
    p.lbl.label.color = this._col(color, 1);
    p.lbl.label.horizontalAlign = Label.HorizontalAlign.CENTER;
    p.lbl.ui.setContentSize(180, Math.ceil(size * 1.5));
    p.node.setPosition(x, y, 0);
  }
  private _updateFx(dt: number): void {
    if (this.toastT > 0) this.toastT = Math.max(0, this.toastT - dt);
    for (const s of this.walls) if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 5);
    for (const b of this.bumpers) if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * 4.5);
    for (const t of this.targets) if (t.flash > 0) t.flash = Math.max(0, t.flash - dt * 4);
    for (const s of this.standups) if (s.flash > 0) s.flash = Math.max(0, s.flash - dt * 5);
    for (const l of this.lights) if (l.glow > 0) l.glow = Math.max(0, l.glow - dt * 2.5);
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) { this.sparks.splice(i, 1); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt; s.vy -= 300 * dt;
    }
    for (const p of this.popups) {
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) { p.node.active = false; continue; }
        const k = p.life / p.max;
        p.node.setPosition(p.x, p.y + (1 - k) * 26, 0);
        p.lbl.label.color = this._col(p.color, Math.min(1, k * 2.2));
        if (p.life <= 0) p.node.active = false;
      }
    }
  }

  /* ============================================================
     动态绘制（每帧重绘：缓冲器 / 灯 / 靶 / 立靶 / 挡板 / 球 / 弹簧 / 火花 / 弹片闪光）
     ============================================================ */
  private _drawDynamic(): void {
    const g = this.dynG;
    if (!g) return;
    g.clear();

    // 弹片闪光
    for (const s of this.walls) {
      if (s.kind === 'sling' && s.flash > 0) {
        const right = s.ax > 180;
        g.fillColor = this._col('#fff3b0', s.flash * 0.6);
        if (!right) { g.moveTo(62, 150); g.lineTo(62, 196); g.lineTo(112, 140); }
        else { g.moveTo(250, 150); g.lineTo(250, 196); g.lineTo(200, 140); }
        g.close(); g.fill();
      }
    }
    // 航道灯
    for (const l of this.lights) {
      if (l.lit) {
        g.fillColor = this._col('#ffe066', 0.22); g.circle(l.x, l.y, 13); g.fill();
        g.fillColor = this._col('#ffe066'); g.circle(l.x, l.y, 7.5); g.fill();
        g.lineWidth = 2; g.strokeColor = this._col('#fff7c2'); g.circle(l.x, l.y, 7.5); g.stroke();
      } else {
        g.fillColor = this._col('#10264e'); g.circle(l.x, l.y, 7.5); g.fill();
        g.lineWidth = 2; g.strokeColor = this._col('#3f7bd6'); g.circle(l.x, l.y, 7.5); g.stroke();
      }
      if (l.glow > 0) {
        g.lineWidth = 3; g.strokeColor = this._col('#fff2a8', l.glow);
        g.circle(l.x, l.y, 10 + (1 - l.glow) * 12); g.stroke();
      }
    }
    // 活动靶
    for (const t of this.targets) {
      const col = t.bank === 'A' ? '#ff8a4c' : '#ff5fa8';
      if (!t.down) {
        g.fillColor = this._col(col, 1); g.roundRect(t.x - 13, t.y - 4.5, 26, 9, 4); g.fill();
        g.lineWidth = 1.8; g.strokeColor = this._col('#ffe6c4', 0.95); g.roundRect(t.x - 13, t.y - 4.5, 26, 9, 4); g.stroke();
        g.fillColor = this._col('#ffffff', 0.4); g.roundRect(t.x - 9, t.y + 1.2, 18, 2, 1); g.fill();
      } else {
        g.fillColor = this._col('#1a1436', 0.9); g.roundRect(t.x - 13, t.y - 2, 26, 4, 2); g.fill();
      }
      if (t.flash > 0) {
        g.lineWidth = 3; g.strokeColor = this._col('#fff3c4', t.flash);
        g.roundRect(t.x - 16 - (1 - t.flash) * 6, t.y - 7.5 - (1 - t.flash) * 6, 32 + (1 - t.flash) * 12, 15 + (1 - t.flash) * 12, 7); g.stroke();
      }
    }
    // 立靶
    for (const s of this.standups) {
      g.fillColor = this._col(s.flash > 0 ? '#ffe36e' : '#8a5cf0'); g.circle(s.x, s.y, s.r); g.fill();
      g.lineWidth = 2; g.strokeColor = this._col('#e6d9ff', 0.95); g.circle(s.x, s.y, s.r); g.stroke();
      g.fillColor = this._col('#ffffff', 0.35); g.circle(s.x - 2.5, s.y + 2.5, s.r * 0.32); g.fill();
      if (s.flash > 0) {
        g.lineWidth = 2.5; g.strokeColor = this._col('#fff3c4', s.flash);
        g.circle(s.x, s.y, s.r + 3 + (1 - s.flash) * 10); g.stroke();
      }
    }
    // 缓冲器
    for (const p of this.bumpers) {
      g.fillColor = this._col('#101d52'); g.circle(p.x, p.y, p.r); g.fill();
      g.lineWidth = 2.4; g.strokeColor = this._col('#6fd0ff'); g.circle(p.x, p.y, p.r); g.stroke();
      g.fillColor = this._col(p.flash > 0 ? '#9fe8ff' : '#2b57c9'); g.circle(p.x, p.y, p.r * 0.64); g.fill();
      g.lineWidth = 1.6; g.strokeColor = this._col('#bfeeff', 0.9); g.circle(p.x, p.y, p.r * 0.64); g.stroke();
      g.fillColor = this._col('#e9fbff'); g.circle(p.x, p.y, p.r * 0.28); g.fill();
      if (p.flash > 0) {
        g.fillColor = this._col('#bfefff', p.flash * 0.4); g.circle(p.x, p.y, p.r + 5); g.fill();
        g.lineWidth = 4; g.strokeColor = this._col('#aef4ff', p.flash); g.circle(p.x, p.y, p.r + 5 + (1 - p.flash) * 8); g.stroke();
      }
    }
    // 发射道：弹簧 / 蓄力条
    {
      const plateY = 40 - this.charge * 12;
      g.lineWidth = 2; g.strokeColor = this._col('#9fb4d8', 0.9);
      for (let i = 0; i < 3; i++) {
        const y0 = 31 + i * 3.4, y1 = y0 + 1.7;
        g.moveTo(LANE_X0 + 6, y0); g.lineTo(LANE_X1 - 6, y1);
      }
      g.stroke();
      g.fillColor = this._col('#cfd9ee'); g.roundRect(LANE_X0 + 5, plateY - 3, LANE_X1 - LANE_X0 - 10, 6, 3); g.fill();
      g.lineWidth = 1.5; g.strokeColor = this._col('#54688e'); g.roundRect(LANE_X0 + 5, plateY - 3, LANE_X1 - LANE_X0 - 10, 6, 3); g.stroke();
      if (this.state === 'ready') {
        const cw = 8, cx0 = LANE_X0 + 4, cy0 = 64;
        g.fillColor = this._col('#0a1030', 0.85); g.roundRect(cx0, cy0, cw, 78, 3); g.fill();
        const hh = Math.round(78 * this.charge);
        if (hh > 0) {
          const cc = this.charge > 0.78 ? '#ff5d5d' : (this.charge > 0.45 ? '#ffd24a' : '#7fe3c0');
          g.fillColor = this._col(cc); g.roundRect(cx0, cy0, cw, hh, 3); g.fill();
        }
        g.lineWidth = 1.5; g.strokeColor = this._col('#6fb4ff', 0.9); g.roundRect(cx0, cy0, cw, 78, 3); g.stroke();
      }
    }
    // 球
    const b = this.ball;
    if (b && b.vis) {
      const inRamp = b.mode === 'ramp';
      const r = inRamp ? BALL_R * 1.18 : BALL_R;
      // 轨迹
      if (b.trail.length > 1 && !inRamp) {
        for (let i = 0; i < b.trail.length; i++) {
          const t = b.trail[i];
          const a = (i + 1) / b.trail.length * 0.22;
          g.fillColor = this._col('#9fd0ff', a); g.circle(t[0], t[1], BALL_R * (0.3 + 0.5 * (i + 1) / b.trail.length)); g.fill();
        }
      }
      const sh = inRamp ? 6 : 3;
      g.fillColor = this._col('#000000', 0.45); g.circle(b.x + sh, b.y - sh - (inRamp ? 4 : 0), r * 0.95); g.fill();
      g.fillColor = this._col(inRamp ? '#eaf2ff' : '#c8d2e6'); g.circle(b.x, b.y, r); g.fill();
      g.lineWidth = 1.6; g.strokeColor = this._col('#6c7a96'); g.circle(b.x, b.y, r); g.stroke();
      g.fillColor = this._col('#ffffff', 0.9); g.circle(b.x - r * 0.32, b.y + r * 0.34, r * 0.28); g.fill();
    }
    // 挡板
    for (const f of this.flippers) {
      const tx = f.px + f.len * Math.cos(f.a), ty = f.py + f.len * Math.sin(f.a);
      g.lineWidth = f.r * 2; g.strokeColor = this._col('#ff8a2c');
      g.moveTo(f.px, f.py); g.lineTo(tx, ty); g.stroke();
      g.fillColor = this._col('#ff8a2c'); g.circle(f.px, f.py, f.r); g.fill(); g.circle(tx, ty, f.r); g.fill();
      g.lineWidth = f.r * 0.75; g.strokeColor = this._col('#ffdc96', 0.95);
      g.moveTo(f.px + (tx - f.px) * 0.14, f.py + (ty - f.py) * 0.14); g.lineTo(f.px + (tx - f.px) * 0.9, f.py + (ty - f.py) * 0.9); g.stroke();
      g.fillColor = this._col('#7a3b12'); g.circle(f.px, f.py, f.r * 0.5); g.fill();
      g.fillColor = this._col('#ffd98a'); g.circle(f.px, f.py, f.r * 0.26); g.fill();
    }
    // 火花
    for (const s of this.sparks) {
      const k = s.life / s.max;
      g.fillColor = this._col(s.color, Math.min(1, k * 1.4)); g.circle(s.x, s.y, s.r * (0.5 + k * 0.7)); g.fill();
    }
  }

  /* ============================================================
     覆盖层（主菜单 / 暂停 / 游戏结束）
     ============================================================ */
  private _closeOverlay(silent?: boolean): void {
    if (this.overlayRoot) { this._destroyNode(this.overlayRoot); this.overlayRoot = null; }
    this.overlayG = null;
    this.overlayOpen = false;
    this.overlayKind = '';
    this.buttons = [];
    if (!silent) this.paused = false;
  }
  private _ovBtn(root: Node, g: Graphics, text: string, y: number, primary: boolean, fn: () => void): number {
    const w = Math.min(252, this.W - 92), h = 46, x = (this.W - w) / 2;
    this._rr(g, x, y, w, h, 14, primary ? '#ffb53c' : '#1b2f5e', primary ? '#ffe3a3' : '#4f7fd6', 1.6, 1);
    this._label(root, text, 16, primary ? '#2a1600' : '#dfe9ff', true, this.W / 2, y + h / 2, w - 16, 'center');
    this.buttons.push({ x: x, y: y, w: w, h: h, fn: fn });
    return y + h;
  }
  private _openOverlay(kind: string): void {
    this._closeOverlay(true);
    this.overlayOpen = true;
    this.overlayKind = kind;
    this.buttons = [];
    const root = this._newNode('pbOverlay', this.root.node, 0, 0);
    this.overlayRoot = root;
    const g = this._newGfx(root, 'pbOvG');
    this.overlayG = g;
    const W = this.W, H = this.H;
    this._rect(g, 0, 0, W, H, '#02040e', undefined, 0, kind === 'menu' ? 0.78 : 0.7);
    const pw = Math.min(326, W - 32), px = (W - pw) / 2;
    const cx = W / 2;

    if (kind === 'menu') {
      const ph = 438, py = Math.max(this.topH + 10, (H - ph) / 2 - 6);
      this._rr(g, px, py, pw, ph, 22, '#0b1e44', '#3f8cff', 2.2, 0.97);
      this._label(root, '三维弹珠', 34, '#ffe08a', true, cx, py + 44, pw - 20, 'center', 2, '#5a3600');
      this._label(root, '太空军校生 · SPACE CADET', 13, '#7fd0ff', true, cx, py + 80, pw - 30, 'center');
      this._label(root, '最高分 ' + this._fmt(this.bestScore) + '   ·   最高军衔 ' + RANKS[this.bestRankIdx], 12.5, '#7fe3c0', true, cx, py + 108, pw - 24, 'center');
      const rules = [
        '· 球在发射道：按住屏幕蓄力，松开弹射',
        '· 左半屏点按 = 左挡板，右半屏 = 右挡板',
        '· 点亮 3 盏航道灯 → 奖励倍数 +1（最高 ×5）',
        '· 完成底部任务链晋升军衔，每局 3 球',
      ];
      for (let i = 0; i < rules.length; i++) {
        this._label(root, rules[i], 12.5, '#c9d8f6', false, px + 22, py + 142 + i * 26, pw - 40, 'left');
      }
      let y = py + 262;
      y = this._ovBtn(root, g, '▶  开 始 游 戏', y, true, () => { this._sClick(); this._startGame(); }) + 10;
      y = this._ovBtn(root, g, '🏠  返回大厅', y, false, () => { this._sClick(); try { api.exit(); } catch (e) {} }) + 10;
    } else if (kind === 'pause') {
      const ph = 330, py = Math.max(this.topH + 16, (H - ph) / 2);
      this._rr(g, px, py, pw, ph, 22, '#0b1e44', '#3f8cff', 2.2, 0.97);
      this._label(root, '⏸ 已暂停', 26, '#ffe08a', true, cx, py + 44, pw - 20, 'center', 2, '#5a3600');
      this._label(root, '得分 ' + this._fmt(this.score) + '  ·  军衔 ' + RANKS[this.rankIdx] + '  ·  剩余 ' + this.ballsLeft + ' 球', 12.5, '#c9d8f6', false, cx, py + 92, pw - 24, 'center');
      this._label(root, '先歇口气，球还在发射道等你。', 12, '#7fd0ff', false, cx, py + 118, pw - 24, 'center');
      let y = py + 146;
      y = this._ovBtn(root, g, '▶  继续游戏', y, true, () => { this._sClick(); this._resumeFromPause(); }) + 10;
      y = this._ovBtn(root, g, '↻  重新开始', y, false, () => { this._sClick(); this._closeOverlay(); this.paused = false; this._startGame(); }) + 10;
      y = this._ovBtn(root, g, '🏠  返回大厅', y, false, () => { this._sClick(); this.paused = false; try { api.exit(); } catch (e) {} }) + 10;
    } else {
      const ph = 372, py = Math.max(this.topH + 14, (H - ph) / 2);
      this._rr(g, px, py, pw, ph, 22, '#0b1e44', '#3f8cff', 2.2, 0.97);
      this._label(root, '游 戏 结 束', 28, '#ffe08a', true, cx, py + 46, pw - 20, 'center', 2, '#5a3600');
      this._label(root, this.newRecord ? '🎉 新纪录！' : '本局得分', 13, this.newRecord ? '#ff8fb0' : '#9fc6ff', true, cx, py + 86, pw - 24, 'center');
      this._label(root, this._fmt(this.score), 34, '#ffd45c', true, cx, py + 124, pw - 24, 'center', 2, '#5a3600');
      this._label(root, '军衔 ' + RANKS[this.rankIdx] + ' · 第 ' + this.round + ' 轮   ·   最高分 ' + this._fmt(this.bestScore), 12.5, '#c9d8f6', false, cx, py + 166, pw - 24, 'center');
      let y = py + 196;
      y = this._ovBtn(root, g, '↻  再来一局', y, true, () => { this._sClick(); this._closeOverlay(); this._startGame(); }) + 10;
      y = this._ovBtn(root, g, '🏠  返回大厅', y, false, () => { this._sClick(); try { api.exit(); } catch (e) {} }) + 10;
    }
  }
  private _openPause(): void {
    if (this.view !== 'play' || this.overlayOpen) return;
    this.paused = true;
    this.plungerHeld = false;
    this.flippers[0].pressed = false; this.flippers[1].pressed = false;
    this.touchRole = {};
    this._openOverlay('pause');
    this._postMeta();
  }
  private _resumeFromPause(): void {
    this._closeOverlay();
    this.paused = false;
    this.touchRole = {};
    this._postMeta();
  }
  private _postMeta(): void {
    try {
      const back = this.overlayOpen ? (this.overlayKind === 'menu' ? 'menu' : 'modal') : (this.view === 'play' ? 'play' : 'menu');
      bridge.post({ t: 'meta', canPause: this.canPause(), back: back });
    } catch (e) {}
  }

  /* ============================================================
     帧更新
     ============================================================ */
  update(dt: number): void {
    if (this.destroyed) return;
    dt = Math.min(0.05, Math.max(0, dt));
    if (this.paused) return;
    if (this.overlayOpen) { this._updateFx(0); this._refreshHud(); return; }
    if (this.view !== 'play') { this._updateFx(dt); return; }

    this.time += dt;
    this._updateFx(dt);

    if (this.state === 'ready') {
      if (this.plungerHeld) this.charge = Math.min(1, this.charge + dt * 1.15);
    } else if (this.state === 'playing') {
      // 靶组复位计时
      if (this.bankTimerA > 0) { this.bankTimerA -= dt; if (this.bankTimerA <= 0) this._resetBank('A'); }
      if (this.bankTimerB > 0) { this.bankTimerB -= dt; if (this.bankTimerB <= 0) this._resetBank('B'); }
      this.acc += dt;
      let n = 0;
      while (this.acc >= FIXED && n < 16) {
        this._physicsStep(FIXED);
        this.acc -= FIXED;
        n++;
        if (this.state !== 'playing' || this.paused) break;
      }
      if (n >= 16) this.acc = 0;
    } else if (this.state === 'drained') {
      this.drainT -= dt;
      if (this.drainT <= 0) this._afterDrain();
    }
    this._drawDynamic();
    this._refreshHud();
  }
  private _resetBank(bank: string): void {
    for (const t of this.targets) if (t.bank === bank) { t.down = false; t.flash = 0.8; }
    this._sfx(520, 0.09, 'triangle', 0.04, 0, 780);
  }

  /* ============================================================
     生命周期 / 外桥接口
     ============================================================ */
  canPause(): boolean { return this.view === 'play' && !this.overlayOpen && !this.paused; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.view === 'play' && !this.overlayOpen) { this._openPause(); return; }
    this.paused = true;
    this.touchRole = {};
    this.flippers[0].pressed = false; this.flippers[1].pressed = false;
  }
  resume(): void {
    if (this.overlayKind === 'pause') { this._resumeFromPause(); return; }
    this.paused = false;
  }
  handleBack(): boolean {
    if (this.destroyed) return false;
    if (this.overlayOpen) {
      const k = this.overlayKind;
      if (k === 'pause') { this._resumeFromPause(); return true; }
      if (k === 'over') { this._closeOverlay(); this._goMenu(); return true; }
      if (k === 'menu') return false;   // 交给宿主退回大厅
      return true;
    }
    if (this.view === 'play') { this._openPause(); return true; }
    return false;
  }
  useProp(): void {}
  cmd(name: string): void {
    if (name === 'pinStart') { this._closeOverlay(); this._startGame(); }
    else if (name === 'pinRetry') { this._closeOverlay(); this.paused = false; this._startGame(); }
    else if (name === 'pinMenu') { this.paused = false; this._goMenu(); }
    else if (name === 'back') this.handleBack();
  }
  key(e: any): void {
    if (this.destroyed || !e) return;
    const down = e.type === 'keydown';
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A' || k === 'z' || k === 'Z') {
      this.kbL = down;
      this.flippers[0].pressed = down || this._roleHeld('L');
      if (down) this._sFlip();
      return;
    }
    if (k === 'ArrowRight' || k === 'd' || k === 'D' || k === 'x' || k === 'X' || k === '/') {
      this.kbR = down;
      this.flippers[1].pressed = down || this._roleHeld('R');
      if (down) this._sFlip();
      return;
    }
    if (k === ' ' || k === 'Spacebar' || k === 'ArrowDown' || k === 's' || k === 'S') {
      if (this.overlayOpen || this.view !== 'play') return;
      if (this.state === 'ready') {
        if (down) { if (!this.plungerHeld) { this.plungerHeld = true; this.charge = 0; } }
        else if (this.plungerHeld) {
          this.plungerHeld = false;
          if (this.state === 'ready') {
            const p = Math.max(0.3, this.charge);
            this._launch(p);
          } else this.charge = 0;
        }
      }
      return;
    }
    if (down && (k === 'Escape' || k === 'p' || k === 'P')) {
      if (this.overlayOpen && this.overlayKind === 'pause') this._resumeFromPause();
      else if (this.view === 'play' && !this.overlayOpen) this._openPause();
    }
  }
  destroy(): void {
    this.destroyed = true;
    for (const off of this._offT) { try { off(); } catch (e) {} }
    this._offT = [];
    try { if (this._onVis) document.removeEventListener('visibilitychange', this._onVis); } catch (e1) {}
    try { if (this._onAppHide) window.removeEventListener('lcapphide', this._onAppHide); } catch (e2) {}
    this._onVis = null; this._onAppHide = null;
    this._destroyNode(this.overlayRoot); this.overlayRoot = null;
    this._destroyNode(this.tableNode); this.tableNode = null;
    this.staticLabels = []; this.popups = []; this.sparks = [];
    try { this.root.removeSelf(); } catch (e3) {}
  }
}