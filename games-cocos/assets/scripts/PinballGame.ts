/**
 * PinballGame.ts — 三维弹珠（Cocos Creator 3.8.6 真实 3D 渲染 + 2D 自研物理）
 *
 * 设计说明：
 *  - 没有搬运任何带版权的原版素材：球台几何体全部用 Cocos 内置 primitive 程序化生成，
 *    物理碰撞在二维台面坐标（x 向右、y 向上）里用解析线段/圆碰撞计算，再同步到 3D 节点。
 *  - 玩法参考经典桌面弹珠：右侧发球道 → 顶部斜挡回球 → 3 个弹力保险杠 / 3 个掉落靶 /
 *    2 个弹弓 / 顶部金星，左右挡板 + 发射按钮，3 颗球，全部掉出结算最高分。
 */
import {
  Camera, Color, Material, MeshRenderer, Node, Vec3,
  director, primitives, utils
} from 'cc';
import { LCK as K } from './ArtKit';
import { LNode, onPointer } from './Lite';
import { bridge, api } from './GameBridge';

const LAYER3D = 1 << 21;

/* 台面物理坐标：x 向右、y 向上，单位与世界坐标 1:1；台面中心 x = CX */
const CX = -0.225;
const BALL_R = 0.145;
const PHYS_G = 3.80;
const MAX_SPEED = 13.2;

const WALL_L = -2.10;      // 外墙中心线
const WALL_R = 2.10;
const TOP_Y = 6.30;
const LANE_X = 1.60;       // 发球道内侧隔墙
const LANE_CX = 1.835;     // 发球道中心
const LANE_FLOOR = 0.34;   // 发球道底
const WORLD_Z0 = 3.1;      // 物理 y=0 对应的世界 z
const TABLE_LEN = 6.30;

function wz(y: number): number { return WORLD_Z0 - y; }
function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }

function hexColor(hex: string, a = 255): Color {
  const h = hex.replace('#', '');
  return new Color(
    parseInt(h.substring(0, 2), 16) || 0,
    parseInt(h.substring(2, 4), 16) || 0,
    parseInt(h.substring(4, 6), 16) || 0,
    a
  );
}

interface HitInfo { nx: number; ny: number; cx: number; cy: number; vn: number; }

export class PinballGame {
  root: LNode;
  api: any = api;
  W: number;
  H: number;
  sound: any;
  state = 'intro';           // intro | playing | over
  paused = false;
  destroyed = false;

  /* 3D 场景对象 */
  scene: any = null;
  world: any = null;
  camNode: any = null;
  camera: any = null;
  mats: any = {};
  matMeta: any = new Map();
  walls: any[] = [];
  slings: any[] = [];
  bumpers: any[] = [];
  targets: any[] = [];
  topStar: any = null;
  flippers: any[] = [];
  flipperNodes: any[] = [];
  ballNode: any = null;
  ballShadow: any = null;
  ballLight: any = null;

  /* 物理与玩法状态 */
  ball: any = { x: LANE_CX, y: LANE_FLOOR + BALL_R + 0.11, vx: 0, vy: 0, has: false, inLane: true, launched: false };
  score = 0;
  best = 0;
  ballsLeft = 3;
  combo = 0;
  comboTimer = 0;
  bumperHits = 0;
  t = 0;
  serveTimer = 0;
  stuckTimer = 0;
  targetResetTimer = 0;
  drainCooldown = 0;

  /* 输入状态（按钮 / 键盘 / 屏幕触摸分别记录，任一按下即视为按住） */
  btnL = false;
  btnR = false;
  keyL = false;
  keyR = false;
  touchL = false;
  touchR = false;
  private _offP1: any = null;
  private _offP2: any = null;
  private _hudKey = '';

  constructor(root: LNode) {
    this.root = root;
    this.W = window.innerWidth || 375;
    this.H = window.innerHeight || 667;
    this.sound = new K.SoundKit(() => { try { return api.state().sound !== false; } catch (e) { return true; } });
    this.best = 0;
    try { this.best = api.best('pinball') || 0; } catch (e0) { this.best = 0; }

    try {
      this._buildWorld();
      this._bindTouch();
    } catch (err: any) {
      console.error('[pinball] build failed', err);
      bridge.post({ t: 'fail', msg: '三维弹珠初始化失败：' + (err && err.message || err) });
      return;
    }
    this._showIntro();
    bridge.post({ t: 'ready' });
  }

  /* ============================================================
     3D 场景搭建
     ============================================================ */
  /**
   * 只用构建产物里一定存在的 builtin-unlit 着色器（内置 builtin-standard 只有在
   * 编辑器场景引用过才会打进 web-mobile 包，运行时新建会缺 pass）。
   * 立体感通过给每个顶点烘焙「法线方向光照」写入顶点色实现：
   *   flat=true  → 霓虹灯/高光条，不受光照影响；
   *   flat=false → 普通实体，按法线与主光方向做明暗过渡。
   */
  _mat(hex: string, flat = false, _rough?: number, _metal?: number): Material {
    const key = hex + '|' + (flat ? 'f' : 's');
    if (this.mats[key]) return this.mats[key];
    const m = new Material();
    m.initialize({ effectName: 'builtin-unlit', defines: { USE_VERTEX_COLOR: true } });
    m.setProperty('mainColor', new Color(255, 255, 255, 255));
    this.mats[key] = m;
    this.matMeta.set(m, { hex: hex, flat: !!flat });
    return m;
  }

  _paintGeometry(geometry: any, mat: Material): any {
    const meta: any = this.matMeta.get(mat) || { hex: '#ffffff', flat: true };
    const base = hexColor(meta.hex);
    const pos = geometry.positions || [];
    const nor = geometry.normals || [];
    const n = Math.floor(pos.length / 3);
    const colors: number[] = new Array(n * 4);
    /* 主光从左上前方打下来（世界坐标 y 向上、z 朝向镜头） */
    const lx = -0.36, ly = 0.80, lz = 0.48;
    const ll = Math.sqrt(lx * lx + ly * ly + lz * lz);
    const Lx = lx / ll, Ly = ly / ll, Lz = lz / ll;
    for (let i = 0; i < n; i++) {
      let k = 1;
      if (!meta.flat && nor.length >= n * 3) {
        const nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
        const d = nx * Lx + ny * Ly + nz * Lz;
        /* 环境光 + 平行光，底面再压暗一点 */
        k = 0.50 + 0.56 * Math.max(0, d);
        if (ny < -0.15) k = Math.min(k, 0.43);
        if (k > 1) k = 1;
        if (k < 0.4) k = 0.4;
      }
      colors[i * 4] = (base.r / 255) * k;
      colors[i * 4 + 1] = (base.g / 255) * k;
      colors[i * 4 + 2] = (base.b / 255) * k;
      colors[i * 4 + 3] = 1;
    }
    geometry.colors = colors;
    return geometry;
  }

  _meshNode(name: string, geometry: any, mat: Material, parent?: any): any {
    const n = new Node(name);
    n.layer = LAYER3D;
    const mr = n.addComponent(MeshRenderer);
    mr.mesh = utils.MeshUtils.createMesh(this._paintGeometry(geometry, mat));
    mr.setSharedMaterial(mat, 0);
    (parent || this.world).addChild(n);
    return n;
  }

  _box(name: string, w: number, h: number, d: number, mat: Material, parent?: any): any {
    return this._meshNode(name, primitives.box({ width: w, height: h, length: d }), mat, parent);
  }

  _cyl(name: string, rTop: number, rBot: number, h: number, mat: Material, parent?: any, seg = 28): any {
    return this._meshNode(name, primitives.cylinder(rTop, rBot, h, { radialSegments: seg }), mat, parent);
  }

  _sphere(name: string, radius: number, mat: Material, parent?: any, seg = 24): any {
    return this._meshNode(name, primitives.sphere(radius, { segments: seg }), mat, parent);
  }

  /* 沿物理线段 (ax,ay)->(bx,by) 放一个长条盒子，盒子局部 X 轴对齐线段 */
  _segmentBox(name: string, ax: number, ay: number, bx: number, by: number,
              thick: number, height: number, mat: Material, baseY = 0, parent?: any): any {
    const dx = bx - ax, dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    const dz = -dy;
    const n = this._box(name, len, height, thick, mat, parent || this.world);
    n.setPosition((ax + bx) / 2, baseY + height / 2, wz((ay + by) / 2));
    n.setRotationFromEuler(0, -Math.atan2(dz, dx) * 180 / Math.PI, 0);
    return n;
  }

  _buildWorld(): void {
    const scene = director.getScene();
    if (!scene) throw new Error('场景尚未就绪');
    this.scene = scene;
    this.world = new Node('pinballWorld');
    this.world.layer = LAYER3D;
    scene.addChild(this.world);

    /* 透视相机：只渲染 3D 层，优先于 2D UI 相机清屏 */
    this.camNode = new Node('pinballCamera');
    this.camNode.layer = LAYER3D;
    scene.addChild(this.camNode);
    const cam = this.camNode.addComponent(Camera);
    cam.projection = Camera.ProjectionType.PERSPECTIVE;
    cam.fov = 42;
    cam.near = 0.2;
    cam.far = 80;
    cam.visibility = LAYER3D;
    cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    cam.clearColor = hexColor('#05081b');
    cam.priority = 5;
    this.camera = cam;
    this._layoutCamera();

    this._buildTable();
    this._buildWalls();
    this._buildBumpers();
    this._buildTargets();
    this._buildFlippers();
    this._buildBall();
  }

  _layoutCamera(): void {
    if (!this.camNode) return;
    const aspect = this.W / Math.max(1, this.H);
    /* 竖屏按近端（台面下沿）宽度来留边距，避免底部两个角被屏幕裁掉 */
    const fit = Math.max(1, 0.66 / aspect);
    const tx = 0, ty = 0, tz = -0.08;
    /* 目标点在世界中心，相机在台面正前上方俯视（约 54° 俯角） */
    this.camNode.setPosition(tx, ty + 9.0 * fit, tz + 6.5 * fit);
    this.camNode.lookAt(new Vec3(tx, ty, tz));
    this.camera.fov = 42;
  }

  _buildTable(): void {
    const zMid = wz(TABLE_LEN / 2);
    /* 台面主体 */
    const slab = this._box('tableSlab', 4.55, 0.34, 6.66, this._mat('#111b3f', false, 0.82, 0.05));
    slab.setPosition(0, -0.17, zMid);
    /* 台面下方霓虹底托，形成悬浮发光边 */
    const glow = this._box('tableGlow', 4.74, 0.09, 6.86, this._mat('#4b3bd9', true));
    glow.setPosition(0, -0.40, zMid);
    const glow2 = this._box('tableGlow2', 4.20, 0.08, 6.30, this._mat('#18a8d8', true));
    glow2.setPosition(0, -0.47, zMid);

    /* 台面内嵌装饰面（略高于台面，避免 z-fight） */
    const field = this._box('fieldInset', 3.92, 0.012, 5.86, this._mat('#18275c', false, 0.9, 0.02));
    field.setPosition(CX, 0.006, wz(3.18));

    /* 左右霓虹边条 */
    const cyan = this._mat('#35e6ff', true);
    const pink = this._mat('#ff4fa3', true);
    const violet = this._mat('#8d7bff', true);
    const yellow = this._mat('#ffe06a', true);

    const leftStrip = this._box('leftStrip', 0.045, 0.014, 4.3, cyan);
    leftStrip.setPosition(-1.92, 0.016, wz(3.75));
    const laneStrip = this._box('laneStrip', 0.045, 0.014, 4.35, pink);
    laneStrip.setPosition(1.52, 0.016, wz(3.15));
    const laneGuide = this._box('laneGuide', 0.035, 0.014, 3.2, yellow);
    laneGuide.setPosition(LANE_CX, 0.016, wz(2.8));

    /* 顶部弧线灯带（两段斜线模拟弧形） */
    this._segmentBox('topNeonL', -1.86, 5.88, -0.55, 6.05, 0.05, 0.014, violet, 0.01);
    this._segmentBox('topNeonR', 0.05, 6.05, 1.02, 5.86, 0.05, 0.014, violet, 0.01);

    /* 中央圆形徽章 */
    const disc = this._cyl('centerDisc', 0.62, 0.62, 0.012, this._mat('#2b2470', true), this.world, 36);
    disc.setPosition(CX, 0.02, wz(2.55));
    const disc2 = this._cyl('centerDisc2', 0.48, 0.48, 0.014, this._mat('#121b45', true), this.world, 36);
    disc2.setPosition(CX, 0.024, wz(2.55));
    const ring = this._cyl('centerRing', 0.55, 0.55, 0.01, pink, this.world, 36);
    ring.setPosition(CX, 0.018, wz(2.55));
    /* 徽章上的四个朝向箭头 */
    for (let i = 0; i < 4; i++) {
      const ang = i * Math.PI / 2 + Math.PI / 4;
      const a = this._box('discArrowA' + i, 0.26, 0.012, 0.06, cyan);
      a.setPosition(CX + Math.cos(ang) * 0.22, 0.036, wz(2.55) + Math.sin(ang) * 0.22);
      a.setRotationFromEuler(0, -(ang + 0.7) * 180 / Math.PI, 0);
    }

    /* 台面中下部的小箭头引导（3 组 V 形） */
    for (let i = 0; i < 3; i++) {
      const zy = 1.55 + i * 0.32;
      const a1 = this._box('arrowL' + i, 0.20, 0.012, 0.05, yellow);
      a1.setPosition(CX - 0.10, 0.02, wz(zy));
      a1.setRotationFromEuler(0, 138, 0);
      const a2 = this._box('arrowR' + i, 0.20, 0.012, 0.05, yellow);
      a2.setPosition(CX + 0.10, 0.02, wz(zy));
      a2.setRotationFromEuler(0, -138, 0);
    }

    /* 四角银色装饰柱 */
    const steel = this._mat('#9fb2e6', false, 0.35, 0.55);
    const corners = [[-2.0, 0.55], [-2.0, 5.95]];
    for (let i = 0; i < corners.length; i++) {
      const p = corners[i];
      const post = this._cyl('cornerPost' + i, 0.11, 0.13, 0.42, steel, this.world, 16);
      post.setPosition(p[0], 0.21, wz(p[1]));
      const cap = this._sphere('cornerCap' + i, 0.14, i % 2 ? pink : cyan, this.world, 16);
      cap.setPosition(p[0], 0.48, wz(p[1]));
    }

    /* 弹珠台后墙（让透视远处有结构感） */
    const back = this._box('backBoard', 4.6, 1.25, 0.14, this._mat('#101735', false, 0.8, 0.05));
    back.setPosition(0, 0.62, wz(6.55));
    const backNeon = this._box('backNeon', 3.4, 0.06, 0.05, violet);
    backNeon.setPosition(0, 1.14, wz(6.47));
  }

  _addWall(ax: number, ay: number, bx: number, by: number, th: number, height: number,
           mat: Material, rest = 0.76, name = 'wall'): void {
    this._segmentBox(name, ax, ay, bx, by, th * 2, height, mat, 0.02);
    this.walls.push({ ax: ax, ay: ay, bx: bx, by: by, th: th, rest: rest });
  }

  _buildWalls(): void {
    const steel = this._mat('#6679c9', false, 0.38, 0.45);
    const dark = this._mat('#2d3a75', false, 0.55, 0.25);
    const neon = this._mat('#35e6ff', true);

    /* 外框：左 / 右 / 顶 / 顶部斜挡 / 发球道隔墙 / 发球道底 */
    this._addWall(WALL_L, 0.18, WALL_L, TOP_Y, 0.06, 0.46, steel, 0.76, 'wallLeft');
    this._addWall(WALL_R, 0.18, WALL_R, 5.80, 0.06, 0.46, steel, 0.76, 'wallRight');
    this._addWall(WALL_L, TOP_Y, 1.30, TOP_Y, 0.06, 0.46, steel, 0.76, 'wallTop');
    /* 顶部斜挡：发球打上来后把球导向左侧主台面 */
    this._addWall(WALL_R, 5.80, 1.30, TOP_Y, 0.06, 0.46, this._mat('#7a8cf0', false, 0.35, 0.5), 0.82, 'wallTopSlant');
    this._addWall(LANE_X, LANE_FLOOR, LANE_X, 5.25, 0.05, 0.44, dark, 0.72, 'laneSep');
    /* 发球道底挡做成低矮门槛，避免从俯视相机角度挡住停在发球位上的白色弹珠 */
    this._addWall(LANE_X, LANE_FLOOR, WALL_R, LANE_FLOOR, 0.05, 0.08, dark, 0.55, 'laneFloor');

    /* 左右底部导流墙：把球收拢到挡板 */
    this._addWall(WALL_L, 1.32, -1.225, 0.90, 0.055, 0.40, steel, 0.70, 'guideLeft');
    this._addWall(LANE_X, 1.32, 0.775, 0.90, 0.055, 0.40, steel, 0.70, 'guideRight');

    /* 霓虹墙顶装饰条 */
    this._segmentBox('railNeonL', WALL_L + 0.06, 0.35, WALL_L + 0.06, 5.95, 0.025, 0.03, neon, 0.48);
    this._segmentBox('railNeonR', WALL_R - 0.06, 0.35, WALL_R - 0.06, 5.55, 0.025, 0.03, neon, 0.48);

    /* 发射道底部弹簧柱 */
    const springMat = this._mat('#ffcf5a', false, 0.4, 0.5);
    const spring = this._cyl('spring', 0.10, 0.13, 0.22, springMat, this.world, 16);
    spring.setPosition(LANE_CX, 0.12, wz(LANE_FLOOR - 0.12));

    /* 两个弹弓（碰撞线段 + 发光底座） */
    const slingMat = this._mat('#ff7a45', false, 0.45, 0.2);
    const slingNeon = this._mat('#ffd75e', true);
    const defs = [
      { a: [-1.78, 2.15], b: [-1.28, 1.58], node: this._mat('#ff7a45') },
      { a: [1.33, 2.15], b: [0.83, 1.58], node: this._mat('#ff7a45') }
    ];
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      this._segmentBox('sling' + i, d.a[0], d.a[1], d.b[0], d.b[1], 0.16, 0.24, slingMat, 0.025);
      this._segmentBox('slingNeon' + i, d.a[0], d.a[1], d.b[0], d.b[1], 0.045, 0.03, slingNeon, 0.27);
      /* 两个端柱 */
      const p1 = this._cyl('slingPost' + i + 'a', 0.085, 0.095, 0.32, steel, this.world, 16);
      p1.setPosition(d.a[0], 0.16, wz(d.a[1]));
      const p2 = this._cyl('slingPost' + i + 'b', 0.085, 0.095, 0.32, steel, this.world, 16);
      p2.setPosition(d.b[0], 0.16, wz(d.b[1]));
      const p1c = this._sphere('slingCap' + i + 'a', 0.10, slingNeon, this.world, 14);
      p1c.setPosition(d.a[0], 0.35, wz(d.a[1]));
      const p2c = this._sphere('slingCap' + i + 'b', 0.10, slingNeon, this.world, 14);
      p2c.setPosition(d.b[0], 0.35, wz(d.b[1]));
      this.slings.push({
        ax: d.a[0], ay: d.a[1], bx: d.b[0], by: d.b[1],
        th: 0.08, cd: 0, pulse: 0,
        mat: slingMat
      });
    }
  }

  _buildBumperNode(name: string, x: number, y: number, radius: number, bodyHex: string, glowHex: string, isStar = false): any {
    const g = new Node(name);
    g.layer = LAYER3D;
    g.setPosition(x, 0, wz(y));
    this.world.addChild(g);

    const body = this._mat(bodyHex, false, 0.38, 0.3);
    const glow = this._mat(glowHex, true);
    const dark = this._mat('#131c3e', false, 0.7, 0.1);
    const white = this._mat('#fff8e8', true);

    const base = this._cyl(name + 'base', radius + 0.05, radius + 0.07, 0.09, dark, g, 28);
    base.setPosition(0, 0.045, 0);
    const bodyN = this._cyl(name + 'body', radius * 0.9, radius, 0.30, body, g, 28);
    bodyN.setPosition(0, 0.24, 0);
    const cap = this._cyl(name + 'cap', radius * 0.80, radius * 0.86, 0.08, body, g, 28);
    cap.setPosition(0, 0.43, 0);
    const ring = this._sphere(name + 'ring', radius * 0.78, glow, g, 16);
    ring.setPosition(0, 0.46, 0);
    ring.setScale(1, 0.34, 1);
    const dot = this._sphere(name + 'dot', radius * 0.34, white, g, 16);
    dot.setPosition(0, 0.50, 0);
    dot.setScale(1, 0.45, 1);

    if (isStar) {
      /* 顶部金星：周围一圈小尖角球 */
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        const tip = this._sphere(name + 'spike' + i, 0.085, glow, g, 10);
        tip.setPosition(Math.cos(a) * (radius + 0.12), 0.40, Math.sin(a) * (radius + 0.12));
      }
    }
    return g;
  }

  _buildBumpers(): void {
    const defs = [
      { x: CX - 0.88, y: 4.12, r: 0.34, body: '#ff3f8e', glow: '#ffd1e8' },
      { x: CX, y: 4.88, r: 0.35, body: '#36d8ff', glow: '#d2f8ff' },
      { x: CX + 0.88, y: 4.12, r: 0.34, body: '#ffb53c', glow: '#fff0b8' }
    ];
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const node = this._buildBumperNode('bumper' + i, d.x, d.y, d.r, d.body, d.glow);
      this.bumpers.push({ x: d.x, y: d.y, r: d.r, cd: 0, pulse: 0, node: node });
    }
    /* 顶部金星 */
    this.topStar = { x: CX, y: 5.66, r: 0.25, cd: 0, pulse: 0, node: this._buildBumperNode('topStar', CX, 5.66, 0.25, '#ffd23c', '#fff7c4', true) };
  }

  _buildTargets(): void {
    const xs = [CX - 0.72, CX, CX + 0.72];
    const colors = ['#5cf2b0', '#59d8ff', '#c89bff'];
    const gold = this._mat('#ffe06a', true);
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i], y = 3.08;
      const g = new Node('dropTarget' + i);
      g.layer = LAYER3D;
      g.setPosition(x, 0.02, wz(y));
      this.world.addChild(g);
      const base = this._cyl('dtBase' + i, 0.20, 0.22, 0.06, this._mat('#1a2450', false, 0.7, 0.2), g, 20);
      base.setPosition(0, 0.03, 0);
      const body = this._cyl('dtBody' + i, 0.15, 0.17, 0.32, this._mat(colors[i], false, 0.35, 0.25), g, 20);
      body.setPosition(0, 0.22, 0);
      const glow = this._cyl('dtGlow' + i, 0.16, 0.16, 0.035, gold, g, 20);
      glow.setPosition(0, 0.40, 0);
      this.targets.push({ x: x, y: y, r: 0.17, up: true, pulse: 0, node: g });
    }
    /* 靶子后方装饰栏 */
    const deck = this._box('targetDeck', 1.95, 0.05, 0.22, this._mat('#2a3270', false, 0.6, 0.3));
    deck.setPosition(CX, 0.028, wz(3.08) - 0.03);
  }

  _buildFlippers(): void {
    const defs = [
      { px: -1.225, py: 0.90, len: 0.78, rest: -0.34, up: 0.55, name: 'flipL', hex: '#ff4f8f' },
      { px: 0.775, py: 0.90, len: 0.78, rest: Math.PI + 0.34, up: Math.PI - 0.55, name: 'flipR', hex: '#3fd8ff' }
    ];
    const steel = this._mat('#7586cf', false, 0.35, 0.5);
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      /* 枢轴基座 */
      const base = this._cyl(d.name + 'Base', 0.17, 0.20, 0.34, steel, this.world, 20);
      base.setPosition(d.px, 0.17, wz(d.py));
      const cap = this._sphere(d.name + 'BaseCap', 0.13, this._mat('#eef4ff', true), this.world, 16);
      cap.setPosition(d.px, 0.36, wz(d.py));
      /* 挡板本体：沿局部 X 的盒子 + 顶面高光条 */
      const g = new Node(d.name + 'Node');
      g.layer = LAYER3D;
      this.world.addChild(g);
      const bodyMat = this._mat(d.hex, false, 0.32, 0.25);
      const body = this._box(d.name + 'Body', d.len, 0.16, 0.15, bodyMat, g);
      body.setPosition(d.len / 2, 0, 0);
      /* 下端小圆头，让挡板轮廓更圆润（不再在挡板尖端放球状装饰，避免误看成弹珠） */
      const tail = this._cyl(d.name + 'Tail', 0.085, 0.085, 0.16, bodyMat, g, 16);
      tail.setPosition(0.02, 0, 0);
      tail.setRotationFromEuler(0, 0, 90);
      const strip = this._box(d.name + 'Strip', d.len * 0.78, 0.03, 0.055, this._mat('#fff1f7', true), g);
      strip.setPosition(d.len * 0.48, 0.095, 0);
      this.flipperNodes.push(g);
      this.flippers.push({
        px: d.px, py: d.py, len: d.len, rest: d.rest, up: d.up,
        angle: d.rest, omega: 0, active: false, th: 0.07, cd: 0
      });
    }
  }

  _buildBall(): void {
    this.ballNode = this._sphere('pinball', BALL_R, this._mat('#f6f8ff', false, 0.22, 0.25), this.world, 28);
    this.ballNode.setPosition(LANE_CX, BALL_R + 0.02, wz(LANE_FLOOR + BALL_R + 0.11));
    /* 小球下面的暗色影子盘 */
    this.ballShadow = this._cyl('ballShadow', 0.165, 0.185, 0.008, this._mat('#030616', true), this.world, 20);
    this.ballShadow.setPosition(LANE_CX, 0.012, wz(LANE_FLOOR + BALL_R + 0.11));
    /* 小球顶上的小高光点（让球在不同角度都能看见） */
    this.ballLight = this._sphere('ballGlint', 0.055, this._mat('#ffffff', true), this.world, 12);
    this.ballLight.setPosition(LANE_CX, BALL_R + 0.11, wz(LANE_FLOOR + BALL_R + 0.11));
    /* 发球位的蓝绿色光圈，提醒玩家球停在这里等待发射 */
    const pad = this._cyl('launchPad', 0.25, 0.25, 0.012, this._mat('#35e6ff', true), this.world, 24);
    pad.setPosition(LANE_CX, 0.016, wz(LANE_FLOOR + 0.05 + BALL_R));
    this.ballNode.active = false;
    this.ballShadow.active = false;
    this.ballLight.active = false;
  }

  /* ============================================================
     输入绑定
     ============================================================ */
  _bindTouch(): void {
    const self = this;
    this._offP1 = onPointer('down', function (x: number, y: number) {
      if (self.state !== 'playing' || self.paused) return;
      if (x < self.W * 0.5) self.touchL = true; else self.touchR = true;
    });
    const rel = function () { self.touchL = false; self.touchR = false; };
    this._offP2 = onPointer('up', rel);
    const rel2 = onPointer('cancel', rel);
    const oldOff = this._offP2;
    this._offP2 = function () { try { oldOff && oldOff(); } catch (e) {} try { rel2 && rel2(); } catch (e) {} };
  }

  /* ============================================================
     流程控制 / 弹层
     ============================================================ */
  _overlay(html: string): void { bridge.post({ t: 'overlay', html: html }); }
  _hideOverlay(): void { bridge.post({ t: 'hideOverlay' }); }

  _showIntro(): void {
    this.state = 'intro';
    this.paused = false;
    this.ball.has = false;
    bridge.post({ t: 'meta', canPause: false });
    this._postHud(true, 0, '3 颗球 · 击打保险杠和靶子得分');
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🎱</div>' +
      '<h3>三维弹珠</h3>' +
      '<p class="g-ovlead">真 3D 透视弹珠台：按住左右挡板把球打回去，撞亮保险杠、掉落靶和顶部金星拿高分。一共 3 颗球，全部掉出后结算。</p>' +
      '<div class="g-ovlist">' +
      '<div><i>🕹️</i><span>按住底部「左挡板 / 右挡板」控制弹板，也可以点屏幕左右半边</span></div>' +
      '<div><i>🚀</i><span>球在右侧发球道时，点「发射」把球打进场内</span></div>' +
      '<div><i>💥</i><span>保险杠 100 分、弹弓 50 分、掉落靶 250 分，一排 3 个靶全打掉奖励 2000 分</span></div>' +
      '</div>' +
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPinStart" onclick="LCGame.engineCmd(\'pinStart\')">开始弹珠 ›</button></div>' +
      '</div>'
    );
  }

  _startRun(): void {
    if (this.destroyed) return;
    this._hideOverlay();
    try { this.sound.unlock(); this.sound.click(); } catch (e) {}
    this.score = 0;
    this.best = Math.max(this.best, 0);
    try { this.best = Math.max(this.best, api.best('pinball') || 0); } catch (e1) {}
    this.ballsLeft = 3;
    this.combo = 0;
    this.comboTimer = 0;
    this.bumperHits = 0;
    this.serveTimer = 0;
    this.stuckTimer = 0;
    this.targetResetTimer = 0;
    this.drainCooldown = 0;
    this._resetTargets();
    this.state = 'playing';
    this.paused = false;
    this.btnL = this.btnR = this.keyL = this.keyR = this.touchL = this.touchR = false;
    bridge.post({ t: 'meta', canPause: true });
    this._serveBall();
    try { this.sound.startMusic('pop'); } catch (e2) {}
    this._postHud(true);
  }

  _serveBall(): void {
    const b = this.ball;
    b.has = true;
    b.inLane = true;
    b.launched = false;
    b.x = LANE_CX;
    b.y = LANE_FLOOR + 0.05 + BALL_R;
    b.vx = 0;
    b.vy = 0;
    this.stuckTimer = 0;
    this.serveTimer = 0;
    this.drainCooldown = 0.15;
    this._syncBall();
    this._postHud(true);
  }

  _drainBall(): void {
    if (!this.ball.has) return;
    this.ball.has = false;
    this.ball.launched = false;
    this.ball.inLane = false;
    this.ball.vx = 0; this.ball.vy = 0;
    this.ballsLeft = Math.max(0, this.ballsLeft - 1);
    this.combo = 0;
    this.comboTimer = 0;
    this._syncBall();
    try {
      this.sound.miss();
      this.sound.noise(0.16, 0.06, 0, 420, 0.7);
    } catch (e) {}
    if (this.ballsLeft <= 0) {
      this.serveTimer = 0.75;
      this._postHud(true, this.score, '最后一颗球掉落了…');
    } else {
      this.serveTimer = 0.95;
      this._postHud(true, this.score, '球掉了 · 还有 ' + this.ballsLeft + ' 球');
    }
  }

  _gameOver(): void {
    if (this.state !== 'playing') return;
    this.state = 'over';
    this.paused = false;
    this.btnL = this.btnR = this.keyL = this.keyR = this.touchL = this.touchR = false;
    const newBest = this.score > this.best && this.score > 0;
    const hadScore = this.score > 0;
    if (this.score > this.best) this.best = this.score;
    try { api.addScore('pinball', this.score); } catch (e) {}
    try { this.sound.stopMusic(); this.sound.fail(); } catch (e1) {}
    bridge.post({ t: 'meta', canPause: false });
    this._postHud(true);
    const leadText = !hadScore ? '这局还没开张！先点「发射」把球打上桌，球落向挡板时按住左右挡板把它打回去。'
      : (newBest ? '刷新最高分！新纪录就是这一局。' : '本局得分已经记入排行榜，再来一局冲更高分。');
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🏁</div>' +
      '<h3>弹珠游戏结束</h3>' +
      '<p class="g-ovlead">' + leadText + '</p>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.score + '</b><small>本局得分</small></div>' +
      '<div><b>' + this.best + '</b><small>历史最高</small></div>' +
      '<div><b>' + this.bumperHits + '</b><small>命中次数</small></div>' +
      '</div>' +
      '<p style="color:#ffd98a;font-size:11.5px">小技巧：先轻点一次发射把球打上桌，球落向挡板时提前按住挡板，更容易把球送回保险杠区。</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPinRetry" onclick="LCGame.engineCmd(\'pinRetry\')">再来一局</button>' +
      '<button class="btn g-bigbtn" id="gPinHub" onclick="LCGame.engineCmd(\'pinHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  _launch(): void {
    if (this.state !== 'playing' || this.paused) return;
    const b = this.ball;
    if (!b.has || !b.inLane || b.launched) { try { this.sound.click(); } catch (e) {} return; }
    b.inLane = false;
    b.launched = true;
    b.vx = 0.22;
    b.vy = 10.8;
    this.stuckTimer = 0;
    try {
      this.sound.unlock();
      this.sound.tone(150, 0.2, { type: 'sawtooth', vol: 0.09, to: 760 });
      this.sound.noise(0.10, 0.05, 0, 1600, 0.8);
    } catch (e1) {}
    this._postHud(true);
  }

  _resetTargets(): void {
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      t.up = true;
      t.pulse = 0;
      t.node.active = true;
      t.node.setScale(1, 1, 1);
    }
    this.targetResetTimer = 0;
  }

  _allTargetsDown(): boolean {
    for (let i = 0; i < this.targets.length; i++) if (this.targets[i].up) return false;
    return true;
  }

  _addScore(n: number): void {
    this.score += n;
    this._postHud(false);
  }

  _hitScore(base: number, opts?: any): void {
    this.combo++;
    this.comboTimer = 2.1;
    let pts = base;
    if (this.combo >= 2) pts += Math.min(500, this.combo * 10);
    this.bumperHits++;
    this.score += pts;
    this._postHud(false);
  }

  _postHud(force = false, score?: number, subOverride?: string): void {
    const sc = score == null ? this.score : score;
    let sub = subOverride;
    if (sub == null) {
      if (this.state === 'intro') sub = '3 颗球 · 击打保险杠和靶子得分';
      else if (this.state === 'over') sub = '本局得分 ' + this.score + ' · 最高 ' + this.best;
      else if (this.serveTimer > 0 || !this.ball.has) sub = this.ballsLeft > 0 ? ('准备第 ' + Math.max(1, 3 - this.ballsLeft + 1) + ' 球…') : '最后一球结束';
      else if (this.ball.inLane && !this.ball.launched) sub = '按「发射」把球打上桌';
      else if (this.combo >= 2) sub = '连击 ×' + this.combo + ' · 第 ' + (4 - this.ballsLeft) + ' 球';
      else sub = '第 ' + (4 - this.ballsLeft) + ' 球 · 剩 ' + this.ballsLeft + ' 球';
    }
    const key = sc + '|' + sub;
    if (!force && key === this._hudKey) return;
    this._hudKey = key;
    bridge.post({ t: 'hud', score: sc, sub: sub });
  }

  /* ============================================================
     物理更新
     ============================================================ */
  _flipperActive(side: number): boolean {
    if (side === 0) return this.btnL || this.keyL || this.touchL;
    return this.btnR || this.keyR || this.touchR;
  }

  _updateFlippers(dt: number): void {
    for (let i = 0; i < this.flippers.length; i++) {
      const f = this.flippers[i];
      const on = this.state === 'playing' && !this.paused && this._flipperActive(i);
      f.active = on;
      const target = on ? f.up : f.rest;
      const speed = on ? 24 : 13;
      let delta = target - f.angle;
      const maxD = speed * dt;
      if (delta > maxD) delta = maxD;
      else if (delta < -maxD) delta = -maxD;
      f.angle += delta;
      f.omega = dt > 0 ? delta / dt : 0;
      /* 更新 3D 挡板位置与朝向：节点固定在枢轴处，绕枢轴旋转（子网格从 0 延伸到 +X 长度） */
      const node = this.flipperNodes[i];
      const cos = Math.cos(f.angle), sin = Math.sin(f.angle);
      node.setPosition(f.px, 0.26, wz(f.py));
      const wdx = cos, wdz = -sin;
      node.setRotationFromEuler(0, -Math.atan2(wdz, wdx) * 180 / Math.PI, 0);
    }
  }

  _substep(h: number): void {
    const b = this.ball;
    if (!b.has || !b.launched || b.inLane) return;

    /* 重力 + 轻微阻尼 + 速度上限 */
    b.vy -= PHYS_G * h;
    const damp = 1 - 0.045 * h;
    b.vx *= damp; b.vy *= damp;
    let sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (sp > MAX_SPEED) { const k = MAX_SPEED / sp; b.vx *= k; b.vy *= k; }

    b.x += b.vx * h;
    b.y += b.vy * h;

    /* 1. 固定墙 / 导轨 / 发球道隔墙 */
    for (let i = 0; i < this.walls.length; i++) {
      const w = this.walls[i];
      const hit = this._collideSeg(b, w.ax, w.ay, w.bx, w.by, w.th, w.rest, 0, 0);
      if (hit && hit.vn < -0.8) {
        /* 球撞墙音效做一下节流 */
        if ((this.t * 60 | 0) % 3 === 0) {
          try { this.sound.tone(210, 0.045, { type: 'triangle', vol: 0.035, to: 150 }); } catch (e) {}
        }
      }
    }

    /* 2. 弹弓（线段碰撞 + 额外弹射） */
    for (let i = 0; i < this.slings.length; i++) {
      const s = this.slings[i];
      const hit = this._collideSeg(b, s.ax, s.ay, s.bx, s.by, s.th, 0.82, 0, 0);
      if (hit && hit.vn < -0.7 && s.cd <= 0) {
        s.cd = 0.12;
        s.pulse = 1;
        b.vx += hit.nx * 3.2;
        b.vy += hit.ny * 3.2;
        this._hitScore(50);
        try {
          this.sound.tone(390, 0.09, { type: 'square', vol: 0.055, to: 620 });
          this.sound.noise(0.05, 0.04, 0, 1400, 0.8);
        } catch (e) {}
      }
    }

    /* 3. 左右挡板（运动线段碰撞，接触点带切向速度） */
    for (let i = 0; i < this.flippers.length; i++) {
      const f = this.flippers[i];
      const tipx = f.px + Math.cos(f.angle) * f.len;
      const tipy = f.py + Math.sin(f.angle) * f.len;
      const hit = this._collideFlipper(b, f, tipx, tipy);
      if (hit && hit.vn < -0.6 && f.cd <= 0) {
        f.cd = 0.08;
        try {
          this.sound.tone(f.active ? 170 : 130, 0.05, { type: 'square', vol: 0.05, to: 110 });
        } catch (e) {}
      }
    }

    /* 4. 保险杠 */
    for (let i = 0; i < this.bumpers.length; i++) {
      const bm = this.bumpers[i];
      if (bm.cd > 0) { /* 仍要碰撞，只是不重复计分 */ }
      const hit = this._collideCircle(b, bm.x, bm.y, bm.r, 0.88, 5.1);
      if (hit && bm.cd <= 0) {
        bm.cd = 0.11;
        bm.pulse = 1;
        this._hitScore(100);
        try {
          const base = 520 + i * 120;
          this.sound.tone(base, 0.10, { type: 'triangle', vol: 0.085, to: base * 1.5 });
          this.sound.tone(base * 1.5, 0.13, { type: 'sine', vol: 0.065, delay: 0.045 });
          this.sound.noise(0.05, 0.04, 0, 2600, 1.1);
        } catch (e) {}
      }
    }

    /* 5. 顶部金星 */
    if (this.topStar) {
      const st = this.topStar;
      const hit = this._collideCircle(b, st.x, st.y, st.r, 0.90, 5.5);
      if (hit && st.cd <= 0) {
        st.cd = 0.2;
        st.pulse = 1;
        this._hitScore(500);
        try {
          this.sound.tone(880, 0.12, { type: 'triangle', vol: 0.085, to: 1320 });
          this.sound.tone(1320, 0.2, { type: 'sine', vol: 0.07, delay: 0.07 });
        } catch (e) {}
      }
    }

    /* 6. 掉落靶 */
    for (let i = 0; i < this.targets.length; i++) {
      const tg = this.targets[i];
      if (!tg.up) continue;
      const hit = this._collideCircle(b, tg.x, tg.y, tg.r, 0.82, 3.0);
      if (hit) {
        tg.up = false;
        tg.node.active = false;
        this._hitScore(250);
        try {
          this.sound.tone(660 + i * 90, 0.10, { type: 'square', vol: 0.06, to: 990 + i * 90 });
          this.sound.noise(0.06, 0.035, 0, 2200, 0.9);
        } catch (e) {}
        if (this._allTargetsDown()) {
          this.score += 2000;
          this.targetResetTimer = 1.5;
          this.bumperHits += 3;
          try { this.sound.bonus(); } catch (e2) {}
          this._postHud(true);
        }
      }
    }
    if (this.targetResetTimer > 0 && this._allTargetsDown()) {
      /* 在 update 中推进重置计时，这里只做数值保护 */
    }

    /* 7. 掉球判定 / 回到发球道底部可再次发射 */
    if (b.y < -0.35 || (b.y < 0.07 && b.x < 1.50)) {
      this._drainBall();
      return;
    }
    if (b.y > 6.8 || b.x < -2.8 || b.x > 2.8) {
      this._drainBall();
      return;
    }
    if (b.launched && b.x > 1.68 && b.y < LANE_FLOOR + 0.05 + BALL_R + 0.10 && b.vy < 0.9 && this.drainCooldown <= 0) {
      /* 球没翻过顶部又落回发球道：回到待发射状态 */
      if (Math.abs(b.vy) < 0.8) {
        b.x = LANE_CX;
        b.y = LANE_FLOOR + 0.05 + BALL_R;
        b.vx = 0; b.vy = 0;
        b.launched = false;
        b.inLane = true;
        this.stuckTimer = 0;
        try { this.sound.tone(260, 0.07, { type: 'triangle', vol: 0.05, to: 180 }); } catch (e3) {}
        this._postHud(true);
      }
    }
  }

  _collideSeg(b: any, ax: number, ay: number, bx: number, by: number,
              th: number, rest: number, svx: number, svy: number): HitInfo | null {
    const abx = bx - ax, aby = by - ay;
    const l2 = abx * abx + aby * aby;
    let t = l2 > 0 ? ((b.x - ax) * abx + (b.y - ay) * aby) / l2 : 0;
    t = clamp(t, 0, 1);
    const cx = ax + abx * t, cy = ay + aby * t;
    let dx = b.x - cx, dy = b.y - cy;
    let d = Math.sqrt(dx * dx + dy * dy);
    const minD = BALL_R + th;
    if (d >= minD) return null;
    if (d < 1e-6) { dx = 0; dy = 1; d = 1; }
    const nx = dx / d, ny = dy / d;
    const pen = minD - d;
    b.x += nx * pen; b.y += ny * pen;
    const rvx = b.vx - svx, rvy = b.vy - svy;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      const j = -(1 + rest) * vn;
      b.vx += nx * j; b.vy += ny * j;
    }
    return { nx: nx, ny: ny, cx: cx, cy: cy, vn: vn };
  }

  _collideFlipper(b: any, f: any, tipx: number, tipy: number): HitInfo | null {
    const px = f.px, py = f.py;
    const abx = tipx - px, aby = tipy - py;
    const l2 = abx * abx + aby * aby;
    let t = l2 > 0 ? ((b.x - px) * abx + (b.y - py) * aby) / l2 : 0;
    t = clamp(t, 0, 1);
    const cx = px + abx * t, cy = py + aby * t;
    let dx = b.x - cx, dy = b.y - cy;
    let d = Math.sqrt(dx * dx + dy * dy);
    const minD = BALL_R + f.th;
    if (d >= minD) return null;
    if (d < 1e-6) { dx = 0; dy = 1; d = 1; }
    const nx = dx / d, ny = dy / d;
    const pen = minD - d;
    b.x += nx * pen; b.y += ny * pen;
    /* 旋转挡板在接触点的线速度 v = ω × r */
    const rx = cx - px, ry = cy - py;
    const svx = -f.omega * ry, svy = f.omega * rx;
    const rvx = b.vx - svx, rvy = b.vy - svy;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) {
      const rest = 0.42;
      const j = -(1 + rest) * vn;
      b.vx += nx * j; b.vy += ny * j;
      /* 主动抬板时再补一点向上的力，手感更爽脆 */
      if (f.active && f.omega > 2) {
        b.vx += nx * 0.85; b.vy += ny * 0.85;
      }
    }
    /* 防止球卡在挡板根部边缘 */
    if (t < 0.05 && Math.abs(b.vy) < 0.2) b.x += nx * 0.02;
    return { nx: nx, ny: ny, cx: cx, cy: cy, vn: vn };
  }

  _collideCircle(b: any, cx: number, cy: number, rad: number, rest: number, kick: number): HitInfo | null {
    let dx = b.x - cx, dy = b.y - cy;
    let d = Math.sqrt(dx * dx + dy * dy);
    const minD = BALL_R + rad;
    if (d >= minD) return null;
    if (d < 1e-6) { dx = 0; dy = 1; d = 1; }
    const nx = dx / d, ny = dy / d;
    const pen = minD - d;
    b.x += nx * pen; b.y += ny * pen;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      const j = -(1 + rest) * vn;
      b.vx += nx * j; b.vy += ny * j;
    }
    const out = b.vx * nx + b.vy * ny;
    if (kick > out) {
      /* 加一点随机切向偏转，避免球在保险杠与边墙之间陷入固定周期循环 */
      const jit = (Math.random() * 2 - 1) * 0.16;
      const cj = Math.cos(jit), sj = Math.sin(jit);
      const kx = nx * cj - ny * sj, ky = nx * sj + ny * cj;
      b.vx += kx * (kick - out);
      b.vy += ky * (kick - out);
    }
    return { nx: nx, ny: ny, cx: cx, cy: cy, vn: vn };
  }

  _syncBall(): void {
    const b = this.ball;
    const show = b.has && this.state === 'playing';
    if (this.ballNode) this.ballNode.active = show;
    if (this.ballShadow) this.ballShadow.active = show;
    if (this.ballLight) this.ballLight.active = show;
    if (!show) return;
    const wx = b.x, wy = BALL_R + 0.018, wzv = wz(b.y);
    this.ballNode.setPosition(wx, wy, wzv);
    this.ballLight.setPosition(wx - 0.035, wy + 0.10, wzv + 0.045);
    this.ballShadow.setPosition(wx, 0.013, wzv);
    /* 球速越快影子略小、越淡的感觉用缩放近似 */
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    const sc = clamp(1 + sp * 0.012, 1, 1.12);
    this.ballShadow.setScale(sc, 1, sc);
  }

  /* ============================================================
     帧更新
     ============================================================ */
  update(dt: number): void {
    if (this.destroyed) return;
    dt = clamp(dt, 0, 0.05);
    this.t += dt;

    /* 冷却与视觉特效计时（暂停时也冻结动画） */
    if (!this.paused) {
      this.drainCooldown = Math.max(0, this.drainCooldown - dt);
      for (let i = 0; i < this.slings.length; i++) {
        if (this.slings[i].cd > 0) this.slings[i].cd -= dt;
        if (this.slings[i].pulse > 0) this.slings[i].pulse = Math.max(0, this.slings[i].pulse - dt * 4.5);
      }
      for (let i = 0; i < this.bumpers.length; i++) {
        if (this.bumpers[i].cd > 0) this.bumpers[i].cd -= dt;
        if (this.bumpers[i].pulse > 0) this.bumpers[i].pulse = Math.max(0, this.bumpers[i].pulse - dt * 4.0);
      }
      if (this.topStar) {
        if (this.topStar.cd > 0) this.topStar.cd -= dt;
        if (this.topStar.pulse > 0) this.topStar.pulse = Math.max(0, this.topStar.pulse - dt * 3.6);
      }
      for (let i = 0; i < this.targets.length; i++) {
        if (this.targets[i].pulse > 0) this.targets[i].pulse = Math.max(0, this.targets[i].pulse - dt * 5);
      }
      for (let i = 0; i < this.flippers.length; i++) {
        if (this.flippers[i].cd > 0) this.flippers[i].cd -= dt;
      }
    }

    this._updateFlippers(dt);
    this._updateFx();

    if (this.paused) return;
    if (this.state !== 'playing') return;

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) { this.combo = 0; this._postHud(false); }
    }

    if (this.targetResetTimer > 0) {
      this.targetResetTimer -= dt;
      if (this.targetResetTimer <= 0) {
        this._resetTargets();
        try { this.sound.tone(720, 0.1, { type: 'triangle', vol: 0.06 }); } catch (e) {}
        this._postHud(true);
      }
    }

    if (this.serveTimer > 0) {
      this.serveTimer -= dt;
      if (this.serveTimer <= 0) {
        if (this.ballsLeft <= 0) this._gameOver();
        else this._serveBall();
      }
      return;
    }

    const b = this.ball;
    if (b.has && b.launched && !b.inLane) {
      /* 固定步长子步进：防止高速穿透 */
      let remain = dt;
      const H = 1 / 120;
      let guard = 0;
      while (remain > 1e-5 && guard++ < 10) {
        const s = Math.min(H, remain);
        this._substep(s);
        remain -= s;
        if (!b.has || !b.launched || b.inLane) break;
      }
      /* 卡死保护：低速持续 2.5 秒就轻推一下 */
      const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (sp < 0.14) {
        this.stuckTimer += dt;
        if (this.stuckTimer > 2.4) {
          b.vx += (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 0.5);
          b.vy += 0.7;
          this.stuckTimer = 0;
        }
      } else this.stuckTimer = 0;
    }
    this._syncBall();
  }

  _updateFx(): void {
    for (let i = 0; i < this.bumpers.length; i++) {
      const bm = this.bumpers[i];
      const s = 1 + bm.pulse * 0.22;
      bm.node.setScale(s, 1 + bm.pulse * 0.34, s);
    }
    if (this.topStar) {
      const s = 1 + this.topStar.pulse * 0.26;
      this.topStar.node.setScale(s, 1 + this.topStar.pulse * 0.38, s);
      /* 金星缓慢自转，增加立体感 */
      this.topStar.node.setRotationFromEuler(0, this.t * 40, 0);
    }
    for (let i = 0; i < this.slings.length; i++) {
      /* 弹弓用轻微缩放做反馈，但这两个没有独立节点，交给碰撞视觉由顶条高亮替代 */
    }
  }

  /* ============================================================
     外层控制接口（GameBridge cmd / key / pause 等）
     ============================================================ */
  cmd(name: string, arg?: any): void {
    if (this.destroyed) return;
    if (name === 'pinStart') { if (this.state === 'intro') this._startRun(); }
    else if (name === 'pinRetry') { if (this.state === 'over' || this.state === 'intro') this._startRun(); }
    else if (name === 'pinHub') { try { api.exit(); } catch (e) {} }
    else if (name === 'pinLeft') { this.btnL = true; }
    else if (name === 'pinLeftUp') { this.btnL = false; }
    else if (name === 'pinRight') { this.btnR = true; }
    else if (name === 'pinRightUp') { this.btnR = false; }
    else if (name === 'pinLaunch') { this._launch(); }
  }

  key(e: any): void {
    if (!e) return;
    const down = e.type === 'keydown';
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') this.keyL = down;
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') this.keyR = down;
    else if (down && (k === ' ' || k === 'Enter' || k === 'ArrowUp' || k === 'w' || k === 'W')) {
      if (this.state === 'intro') this._startRun();
      else if (this.state === 'over') this._startRun();
      else if (this.state === 'playing') this._launch();
    }
  }

  canPause(): boolean { return this.state === 'playing'; }
  isPaused(): boolean { return this.paused; }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.btnL = this.btnR = this.keyL = this.keyR = this.touchL = this.touchR = false;
    try { this.sound.stopMusic(); } catch (e) {}
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.btnL = this.btnR = this.keyL = this.keyR = this.touchL = this.touchR = false;
    if (this.state === 'playing') {
      try { this.sound.unlock(); this.sound.startMusic('pop'); } catch (e) {}
    }
  }

  setSound(on: boolean): void {
    try {
      this.sound.setEnabled(on);
      if (on && this.state === 'playing' && !this.paused) {
        this.sound.unlock();
        this.sound.startMusic('pop');
      }
    } catch (e) {}
  }

  useProp(name: string): void {
    if (this.state !== 'playing' || this.paused) return;
    try { K.toast('三维弹珠不需要道具，全靠挡板手感！'); } catch (e) {}
  }

  destroy(): void {
    this.destroyed = true;
    try { this.sound.haltMusic(); } catch (e) {}
    try { if (this._offP1) this._offP1(); } catch (e1) {}
    try { if (this._offP2) this._offP2(); } catch (e2) {}
    try {
      if (this.world && this.world.isValid) this.world.destroy();
    } catch (e3) {}
    try { if (this.camNode && this.camNode.isValid) this.camNode.destroy(); } catch (e4) {}
    try { this.root.removeSelf(); } catch (e6) {}
  }
}