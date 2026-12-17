/**
 * GameCore.ts — 两款小游戏共用的动画 / 粒子 / 飘字 / 定时器工具（迁移自 laya-games.js 顶部工具函数）
 */
import { LCK as K } from './ArtKit';
import { LNode, mkCentered, mkText } from './Lite';

export function detach(s: any): void {
  try {
    if (s && s.parent) s.parent.removeChild(s);
    else if (s && s.removeSelf) s.removeSelf();
  } catch (e) {}
}

export function addAnim(g: any, obj: any, to: any, dur: number, ease?: string, delay?: number, done?: () => void): any {
  const a: any = { obj: obj, to: to, t: 0, dur: Math.max(0.01, dur), delay: delay || 0, ease: ease || 'outCubic', done: done, from: {} };
  for (const k in to) if (Object.prototype.hasOwnProperty.call(to, k)) a.from[k] = obj[k];
  g.anims.push(a);
  return a;
}

export function updateAnims(g: any, dt: number): void {
  for (let i = g.anims.length - 1; i >= 0; i--) {
    const a = g.anims[i];
    if (!a.obj || a.obj.isValid === false) { g.anims.splice(i, 1); continue; }
    if (a.delay > 0) { a.delay -= dt; if (a.delay > 0) continue; }
    a.t += dt;
    const p = Math.min(1, a.t / a.dur);
    const e = K.ease[a.ease] ? K.ease[a.ease](p) : p;
    try {
      for (const k in a.to) if (Object.prototype.hasOwnProperty.call(a.to, k)) a.obj[k] = a.from[k] + (a.to[k] - a.from[k]) * e;
    } catch (e3) {
      // 节点已被销毁（重开/换一换时整场清理）：丢弃残留动画，避免后续每帧报错
      g.anims.splice(i, 1);
      continue;
    }
    if (p >= 1) {
      g.anims.splice(i, 1);
      if (a.done) { try { a.done(); } catch (e2) {} }
    }
  }
}

export function addParticle(g: any, tex: any, x: number, y: number, opt?: any): void {
  opt = opt || {};
  const size = opt.size || 14;
  const s: LNode = mkCentered(tex, size, size);
  s.pos(x, y);
  if (opt.rotation != null) s.rotation = opt.rotation;
  s.alpha = opt.alpha == null ? 1 : opt.alpha;
  g.fxLayer.addChild(s);
  g.particles.push({
    s: s, vx: opt.vx == null ? K.rand(-120, 120) : opt.vx, vy: opt.vy == null ? K.rand(-180, 40) : opt.vy,
    ay: opt.ay == null ? 460 : opt.ay, vr: opt.vr == null ? K.rand(-6, 6) : opt.vr,
    life: opt.life || 0.65, max: opt.life || 0.65, shrink: opt.shrink !== false, fade: opt.fade !== false
  });
}

export function updateParticles(g: any, dt: number): void {
  for (let i = g.particles.length - 1; i >= 0; i--) {
    const p = g.particles[i];
    p.life -= dt;
    if (p.life <= 0) { detach(p.s); g.particles.splice(i, 1); continue; }
    p.vy += p.ay * dt;
    p.s.x += p.vx * dt; p.s.y += p.vy * dt; p.s.rotation += p.vr * dt;
    const k = p.life / p.max;
    if (p.fade) p.s.alpha = Math.min(1, k * 1.6);
    if (p.shrink) { p.s.scaleX = p.s.scaleY = Math.max(0.15, k); }
  }
}

export function addFloater(g: any, txt: string, x: number, y: number, opt?: any): void {
  opt = opt || {};
  const t: LNode = mkText(txt, opt.size || 24, opt.color || '#ffe36e', true);
  t.align = 'center'; t.width = opt.width || 220;
  t.stroke = 3; t.strokeColor = opt.stroke || 'rgba(20,8,40,.85)';
  t.pos(x - (opt.width || 220) / 2, y);
  t.alpha = 1;
  g.fxLayer.addChild(t);
  g.floaters.push({ t: t, vy: opt.vy == null ? -74 : opt.vy, life: opt.life || 0.95, max: opt.life || 0.95, y0: y });
}

export function updateFloaters(g: any, dt: number): void {
  for (let i = g.floaters.length - 1; i >= 0; i--) {
    const f = g.floaters[i];
    f.life -= dt;
    if (f.life <= 0) { detach(f.t); g.floaters.splice(i, 1); continue; }
    const k = 1 - f.life / f.max;
    f.t.y = f.y0 + f.vy * k * f.max / 0.95 * (1 - 0.25 * k);
    f.t.alpha = k < 0.62 ? 1 : Math.max(0, (1 - k) / 0.38);
    const sc = k < 0.18 ? 0.7 + 0.55 * (k / 0.18) : (k < 0.3 ? 1.25 - 0.25 * ((k - 0.18) / 0.12) : 1);
    f.t.scaleX = f.t.scaleY = sc;
  }
}

export function updateTimers(g: any, dt: number): void {
  for (let i = g.timers.length - 1; i >= 0; i--) {
    const tm = g.timers[i];
    tm.t -= dt;
    if (tm.t <= 0) { g.timers.splice(i, 1); try { tm.fn(); } catch (e) {} }
  }
}

export function after(g: any, sec: number, fn: () => void): void {
  g.timers.push({ t: sec, fn: fn });
}