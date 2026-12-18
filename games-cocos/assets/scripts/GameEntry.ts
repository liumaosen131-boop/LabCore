/**
 * GameEntry.ts — 挂在 Main.scene 的 Canvas 上，Cocos web-mobile 构建的启动入口。
 * 读取 iframe URL 的 ?game=popstar|panda|escape|pinball，创建对应游戏并通过 postMessage 与外层页面通信。
 */
import { _decorator, Component, view, ResolutionPolicy } from 'cc';
import { initStage, destroyStage, LNode, addToStage } from './Lite';
import { bridge } from './GameBridge';
import { PopStarGame } from './PopStarGame';
import { PandaGame } from './PandaGame';
import { EscapeGame } from './EscapeGame';
import { PinballGame } from './PinballGame';

const { ccclass } = _decorator;

@ccclass('GameEntry')
export class GameEntry extends Component {
  private impl: any = null;
  private inited = false;
  private dead = false;

  onLoad(): void {
    const W = window.innerWidth;
    const H = window.innerHeight;
    try {
      view.resizeWithBrowserSize(true);
      view.setDesignResolutionSize(W, H, ResolutionPolicy.EXACT_FIT);
    } catch (e) {
      console.warn('[GameEntry] setDesignResolution failed', e);
    }
    try {
      initStage(this.node, W, H);
    } catch (e) {
      console.error('[GameEntry] initStage failed', e);
      bridge.post({ t: 'fail', msg: '游戏初始化失败' });
      return;
    }

    let kind = 'popstar';
    try {
      const q = new URLSearchParams(window.location.search);
      const g = q.get('game');
      if (g === 'panda' || g === 'popstar' || g === 'escape' || g === 'pinball') kind = g;
    } catch (e) {}

    bridge.init(kind).then(() => {
      if (this.dead || this.inited) return;
      this.inited = true;
      try {
        const root = new LNode();
        root.node.name = 'lc_' + kind;
        addToStage(root);
        const impl: any = kind === 'panda' ? new PandaGame(root)
          : kind === 'escape' ? new EscapeGame(root)
          : kind === 'pinball' ? new PinballGame(root)
          : new PopStarGame(root);
        this.impl = impl;
        (window as any).__cocosGame = impl;
        bridge.game = {
          pause: function () { impl.pause(); },
          resume: function () { impl.resume(); },
          useProp: function (n: string) { impl.useProp(n); },
          setSound: function (on: boolean) { impl.setSound(on); },
          key: function (e: any) { if (impl.key) impl.key(e); },
          cmd: function (n: string, a: any) { impl.cmd(n, a); },
          handleBack: function () { return impl.handleBack ? !!impl.handleBack() : false; },
          isPaused: function () { return impl.isPaused ? !!impl.isPaused() : false; }
        };
      } catch (err: any) {
        console.error('[GameEntry] create game failed', err);
        bridge.post({ t: 'fail', msg: '游戏启动失败：' + (err && err.message || err) });
      }
    });
  }

  update(dt: number): void {
    if (this.dead || !this.impl) return;
    try {
      this.impl.update(dt);
    } catch (e) {
      console.error('[GameEntry] update error', e);
    }
  }

  onDestroy(): void {
    this.dead = true;
    if (this.impl) {
      try { this.impl.destroy(); } catch (e) {}
      this.impl = null;
    }
    bridge.game = null;
    try { (window as any).__cocosGame = null; } catch (e0) {}
    try { destroyStage(); } catch (e) {}
  }
}