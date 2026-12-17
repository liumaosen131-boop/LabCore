/**
 * Lite.ts — Cocos Creator 3.8.6 上的轻量 2D 节点适配层
 *
 * 目标：让原 LayaAir 版的游戏逻辑（laya-games.js）可以几乎逐行迁移，
 * 所有坐标仍以"左上角为原点、y 向下、单位=CSS 像素"书写，
 * 内部转换为 Cocos 节点（原点在屏幕中心、y 向上）。
 */
import { Node, UITransform, Sprite, SpriteFrame, Label, Layers, Color, Graphics, UIOpacity, input, Input, EventTouch, EventMouse } from 'cc';

const UI_LAYER = Layers.Enum.UI_2D;

export function parseColor(css: string): Color {
  css = String(css || '').trim();
  if (css.charAt(0) === '#') {
    let h = css.slice(1);
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    if (h.length >= 6) {
      return new Color(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255);
    }
  }
  const m = css.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(',').map(function (s) { return parseFloat(s); });
    return new Color(
      Math.round(p[0] || 0), Math.round(p[1] || 0), Math.round(p[2] || 0),
      Math.round((p.length > 3 ? p[3] : 1) * 255)
    );
  }
  return new Color(255, 255, 255, 255);
}

export class LNode {
  static W = 375;
  static H = 667;
  static stageNode: Node | null = null;

  node: Node;
  ui: UITransform;
  op: UIOpacity;
  parent: LNode | null = null;
  children: LNode[] = [];

  private _sprite: Sprite | null = null;
  private _label: Label | null = null;
  private _gfx: Graphics | null = null;
  private _gobj: any = null;

  private _x = 0;
  private _y = 0;
  private _alpha = 1;
  private _sx = 1;
  private _sy = 1;
  private _rot = 0; // 弧度，顺时针为正（Laya 语义）
  private _ax = 0;  // Laya 锚点：0=左/上，1=右/下
  private _ay = 0;
  private _w = 0;
  private _h = 0;
  private _visible = true;

  // 文本相关
  private _text = '';
  private _fontSize = 14;
  private _color = '#ffffff';
  private _bold = false;
  private _align = 'left';
  private _valign = 'top';
  private _stroke = 0;
  private _strokeColor = '#000000';
  private _wordWrap = false;
  private _leading = 0;
  private _hasLabel = false;

  constructor() {
    this.node = new Node('ln');
    this.node.layer = UI_LAYER;
    this.ui = this.node.addComponent(UITransform);
    this.ui.setAnchorPoint(0, 1);
    this.op = this.node.addComponent(UIOpacity);
    this.op.opacity = 255;
  }

  /* ---------- 坐标 ---------- */
  private applyPos(): void {
    let px: number;
    let py: number;
    if (this.parent) {
      const p = this.parent;
      px = -p._ax * p._w + this._x;
      py = p._ay * p._h - this._y;
    } else {
      px = this._x - LNode.W / 2;
      py = LNode.H / 2 - this._y;
    }
    this.node.setPosition(px, py, 0);
  }

  get x(): number { return this._x; }
  set x(v: number) { this._x = v; this.applyPos(); }
  get y(): number { return this._y; }
  set y(v: number) { this._y = v; this.applyPos(); }
  pos(x: number, y: number): this { this._x = x; this._y = y; this.applyPos(); return this; }

  /* ---------- 尺寸 / 锚点 ---------- */
  size(w: number, h: number): this {
    this._w = w;
    this._h = h;
    this.ui.setContentSize(w, h);
    this.reflowChildren();
    return this;
  }
  get width(): number { return this._w; }
  set width(v: number) { this._w = v; if (this._hasLabel) this.applyLabel(); else { this.ui.setContentSize(this._w, this._h); this.reflowChildren(); } }
  get height(): number { return this._h; }
  set height(v: number) { this._h = v; if (!this._hasLabel) { this.ui.setContentSize(this._w, this._h); this.reflowChildren(); } }

  get anchorX(): number { return this._ax; }
  set anchorX(v: number) { this._ax = v; this.applyAnchor(); }
  get anchorY(): number { return this._ay; }
  set anchorY(v: number) { this._ay = v; this.applyAnchor(); }
  private applyAnchor(): void {
    this.ui.setAnchorPoint(this._ax, 1 - this._ay);
    this.reflowChildren();
  }
  private reflowChildren(): void {
    for (let i = 0; i < this.children.length; i++) this.children[i].applyPos();
  }

  /* ---------- 显示属性 ---------- */
  get alpha(): number { return this._alpha; }
  set alpha(v: number) {
    v = v < 0 ? 0 : (v > 1 ? 1 : v);
    this._alpha = v;
    this.op.opacity = Math.round(v * 255);
  }
  get visible(): boolean { return this._visible; }
  set visible(v: boolean) { this._visible = !!v; this.node.active = this._visible; }
  get rotation(): number { return this._rot; }
  set rotation(v: number) { this._rot = v; this.node.angle = -v * 180 / Math.PI; }
  get scaleX(): number { return this._sx; }
  set scaleX(v: number) { this._sx = v; this.node.setScale(this._sx, this._sy, 1); }
  get scaleY(): number { return this._sy; }
  set scaleY(v: number) { this._sy = v; this.node.setScale(this._sx, this._sy, 1); }

  /* ---------- 纹理 ---------- */
  set texture(sf: SpriteFrame | null) {
    if (!this._sprite) {
      this._sprite = this.node.addComponent(Sprite);
      this._sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      this._sprite.trim = false;
    }
    this._sprite.spriteFrame = sf;
    if (this._w > 0 && this._h > 0) this.ui.setContentSize(this._w, this._h);
  }
  get texture(): SpriteFrame | null { return this._sprite ? this._sprite.spriteFrame : null; }

  /* ---------- 文本 ---------- */
  private ensureLabel(): Label {
    if (!this._label) {
      this._label = this.node.addComponent(Label);
      this._label.useSystemFont = true;
      this._label.fontFamily = 'Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      this._label.verticalAlign = Label.VerticalAlign.TOP;
      this._label.horizontalAlign = Label.HorizontalAlign.LEFT;
      this._label.overflow = Label.Overflow.CLAMP;
      this._label.enableWrapText = false;
      this._hasLabel = true;
    }
    return this._label;
  }
  private applyLabel(): void {
    const l = this.ensureLabel();
    l.string = this._text;
    l.fontSize = this._fontSize;
    l.lineHeight = Math.round(this._fontSize * 1.32 + (this._leading || 0));
    l.color = parseColor(this._color);
    l.isBold = this._bold;
    l.horizontalAlign = this._align === 'center' ? Label.HorizontalAlign.CENTER
      : (this._align === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.LEFT);
    l.verticalAlign = this._valign === 'middle' ? Label.VerticalAlign.CENTER : Label.VerticalAlign.TOP;
    l.enableWrapText = this._wordWrap;
    l.overflow = this._wordWrap ? Label.Overflow.RESIZE_HEIGHT : Label.Overflow.CLAMP;
    if (this._stroke > 0) {
      l.enableOutline = true;
      l.outlineWidth = this._stroke;
      l.outlineColor = parseColor(this._strokeColor);
    } else {
      l.enableOutline = false;
    }
    const w = this._w > 0 ? this._w : Math.max(10, this._text.length * this._fontSize);
    const h = this._wordWrap ? Math.max(this._h, Math.ceil(this._fontSize * 1.5)) : Math.ceil(this._fontSize * 1.5);
    this.ui.setContentSize(w, h);
  }
  get text(): string { return this._text; }
  set text(v: string) { this._text = v == null ? '' : String(v); this.applyLabel(); }
  get fontSize(): number { return this._fontSize; }
  set fontSize(v: number) { this._fontSize = v; if (this._hasLabel) this.applyLabel(); }
  get color(): string { return this._color; }
  set color(v: string) { this._color = v; if (this._hasLabel) this.applyLabel(); }
  get bold(): boolean { return this._bold; }
  set bold(v: boolean) { this._bold = !!v; if (this._hasLabel) this.applyLabel(); }
  get align(): string { return this._align; }
  set align(v: string) { this._align = v; if (this._hasLabel) this.applyLabel(); }
  get valign(): string { return this._valign; }
  set valign(v: string) { this._valign = v; if (this._hasLabel) this.applyLabel(); }
  get stroke(): number { return this._stroke; }
  set stroke(v: number) { this._stroke = v; if (this._hasLabel) this.applyLabel(); }
  get strokeColor(): string { return this._strokeColor; }
  set strokeColor(v: string) { this._strokeColor = v; if (this._hasLabel) this.applyLabel(); }
  get wordWrap(): boolean { return this._wordWrap; }
  set wordWrap(v: boolean) { this._wordWrap = !!v; if (this._hasLabel) this.applyLabel(); }
  get leading(): number { return this._leading; }
  set leading(v: number) { this._leading = v; if (this._hasLabel) this.applyLabel(); }

  /* ---------- 矢量绘制 ---------- */
  private ensureGfx(): Graphics {
    if (!this._gfx) {
      this._gfx = this.node.addComponent(Graphics);
    }
    return this._gfx;
  }
  get graphics(): any {
    if (!this._gobj) {
      const self = this;
      this._gobj = {
        clear: function () { self.ensureGfx().clear(); },
        drawRect: function (x: number, y: number, w: number, h: number, color: string) {
          const g = self.ensureGfx();
          g.fillColor = parseColor(color);
          g.rect(x, -(y + h), w, h);
          g.fill();
        }
      };
    }
    return this._gobj;
  }

  /* ---------- 层级 ---------- */
  addChild(child: LNode): LNode {
    if (!child) return child;
    if (child.parent) child.parent.removeChild(child);
    this.children.push(child);
    child.parent = this;
    this.node.addChild(child.node);
    child.applyPos();
    return child;
  }
  addChildAt(child: LNode, idx: number): LNode {
    if (!child) return child;
    if (child.parent) child.parent.removeChild(child);
    this.children.splice(idx, 0, child);
    child.parent = this;
    this.node.insertChild(child.node, idx);
    child.applyPos();
    return child;
  }
  removeChild(child: LNode): void {
    if (!child) return;
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    if (child.parent === this) child.parent = null;
    if (child.node && child.node.isValid) {
      child.node.removeFromParent();
      child.node.destroy();
    }
  }
  removeSelf(): void {
    if (this.parent) this.parent.removeChild(this);
    else if (this.node && this.node.isValid) { this.node.removeFromParent(); this.node.destroy(); }
  }
  destroy(): void {
    if (this.node && this.node.isValid) this.node.destroy();
    this.children.length = 0;
  }
}

/* ---------- 工厂方法（对应原 game-kit.js 的 mkSprite / mkCentered / mkText） ---------- */
export function mkSprite(sf: SpriteFrame | null, w: number, h: number): LNode {
  const s = new LNode();
  if (sf) s.texture = sf;
  s.size(w, h);
  return s;
}
export function mkCentered(sf: SpriteFrame | null, w: number, h: number): LNode {
  const s = mkSprite(sf, w, h);
  s.anchorX = 0.5;
  s.anchorY = 0.5;
  return s;
}
export function mkText(content: string, size: number, color: string, bold: boolean): LNode {
  const t = new LNode();
  t.fontSize = size;
  t.color = color;
  t.bold = !!bold;
  t.text = content;
  return t;
}

/* ---------- 指针输入（触摸 + 鼠标，自动去重），返回解绑函数 ---------- */
let lastTouchTs = 0;
function touchPoint(e: EventTouch): { x: number; y: number } {
  const p = e.getUILocation();
  return { x: p.x, y: LNode.H - p.y };
}
function mousePoint(e: EventMouse): { x: number; y: number } {
  const p = e.getUILocation();
  return { x: p.x, y: LNode.H - p.y };
}
export type PointerType = 'down' | 'move' | 'up' | 'cancel';
export function onPointer(type: PointerType, cb: (x: number, y: number) => void): () => void {
  const touchMap: any = {
    down: Input.EventType.TOUCH_START,
    move: Input.EventType.TOUCH_MOVE,
    up: Input.EventType.TOUCH_END,
    cancel: Input.EventType.TOUCH_CANCEL
  };
  const mouseMap: any = {
    down: Input.EventType.MOUSE_DOWN,
    move: Input.EventType.MOUSE_MOVE,
    up: Input.EventType.MOUSE_UP,
    cancel: Input.EventType.MOUSE_UP
  };
  const onTouch = function (e: EventTouch) {
    lastTouchTs = Date.now();
    const p = touchPoint(e);
    cb(p.x, p.y);
  };
  const onMouse = function (e: EventMouse) {
    if (Date.now() - lastTouchTs < 600) return; // 触摸后的模拟鼠标事件，忽略
    const p = mousePoint(e);
    cb(p.x, p.y);
  };
  input.on(touchMap[type], onTouch);
  input.on(mouseMap[type], onMouse);
  return function () {
    input.off(touchMap[type], onTouch);
    input.off(mouseMap[type], onMouse);
  };
}

/* ---------- 舞台初始化 / 清理 ---------- */
export function initStage(canvasNode: Node, w: number, h: number): void {
  LNode.W = w;
  LNode.H = h;
  const root = new Node('LiteStage');
  root.layer = UI_LAYER;
  canvasNode.addChild(root);
  root.setPosition(0, 0, 0);
  LNode.stageNode = root;
}
export function addToStage(n: LNode): void {
  if (!LNode.stageNode) return;
  LNode.stageNode.addChild(n.node);
  n.parent = null;
  n.pos(0, 0);
}
export function destroyStage(): void {
  if (LNode.stageNode && LNode.stageNode.isValid) {
    LNode.stageNode.removeFromParent();
    LNode.stageNode.destroy();
  }
  LNode.stageNode = null;
}