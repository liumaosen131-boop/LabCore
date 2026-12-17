/**
 * GameBridge.ts — Cocos 小游戏 iframe 与外层计算器页面（cocos-games.js / games.js）的 postMessage 桥
 * 协议：所有消息带 __lc: 1
 *  child → parent: hello / ready / hud / overlay / hideOverlay / meta / consume / addScore / propActive / toast / exit
 *  parent → child: init / state / cmd(pause,resume,useProp,setSound,key,<overlay按钮命令>)
 */

export class GameBridge {
  kind = 'popstar';
  state: any = { sound: true, props: { shield: 0, hammer: 0, shuffle: 0, bomb: 0 } };
  best: any = { popstar: 0, panda: 0 };
  insets: any = { sat: 0, sab: 0 };
  game: any = null;

  private resolved = false;
  private initCbs: Array<() => void> = [];

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('message', (ev: MessageEvent) => {
        const m: any = ev.data;
        if (!m || m.__lc !== 1) return;
        this.onMessage(m);
      });
    }
  }

  init(kind: string): Promise<void> {
    this.kind = kind;
    return new Promise((resolve) => {
      const done = () => {
        if (this.resolved) return;
        this.resolved = true;
        this.initCbs.forEach((f) => { try { f(); } catch (e) {} });
        this.initCbs.length = 0;
        resolve();
      };
      this.initCbs.push(done);
      this.post({ t: 'hello', game: kind });
      setTimeout(done, 1500);
    });
  }

  onInit(cb: () => void): void {
    if (this.resolved) { try { cb(); } catch (e) {} } else this.initCbs.push(cb);
  }

  post(obj: any): void {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ __lc: 1 }, obj), '*');
      } else {
        // 独立打开调试时打印
        (window as any).__lcLog = (window as any).__lcLog || [];
        (window as any).__lcLog.push(obj);
      }
    } catch (e) {}
  }

  private onMessage(m: any): void {
    if (m.t === 'init') {
      if (m.state) this.state = m.state;
      if (m.best) this.best = m.best;
      if (m.insets) this.insets = m.insets;
      if (this.state && this.state.props == null) this.state.props = { shield: 0, hammer: 0, shuffle: 0, bomb: 0 };
      if (this.resolved) {
        if (this.game && this.game.setSound) this.game.setSound(this.state.sound !== false);
      }
      this.resolved = true;
      const cbs = this.initCbs.slice();
      this.initCbs.length = 0;
      cbs.forEach((f) => { try { f(); } catch (e) {} });
      return;
    }
    if (m.t === 'state') {
      if (m.state) this.state = m.state;
      return;
    }
    if (m.t === 'cmd') {
      const g = this.game;
      if (!g) return;
      const cmd = m.cmd;
      try {
        if (cmd === 'pause') { if (g.pause) g.pause(); }
        else if (cmd === 'resume') { if (g.resume) g.resume(); }
        else if (cmd === 'useProp') { if (g.useProp) g.useProp(m.name); }
        else if (cmd === 'setSound') {
          const on = !!m.on;
          if (this.state) this.state.sound = on;
          if (g.setSound) g.setSound(on);
        } else if (cmd === 'key') {
          if (g.key) g.key({ type: m.evtType || 'keydown', key: m.key, preventDefault: function () {} });
        } else if (g.cmd) {
          g.cmd(cmd, m.arg);
        }
      } catch (e) {
        console.warn('[gamebridge cmd]', cmd, e);
      }
    }
  }
}

export const bridge = new GameBridge();

export const api: any = {
  state: function () { return bridge.state; },
  best: function (k: string) { return (bridge.best && bridge.best[k]) || 0; },
  consume: function (k: string): boolean {
    const props = bridge.state.props || (bridge.state.props = {});
    const n = props[k] || 0;
    if (n <= 0) return false;
    props[k] = n - 1;
    bridge.post({ t: 'consume', k: k });
    return true;
  },
  addScore: function (k: string, s: number) { bridge.post({ t: 'addScore', k: k, s: s }); },
  setPropActive: function (k: string | null, on: boolean) { bridge.post({ t: 'propActive', k: k, on: !!on }); },
  toast: function (msg: string) { bridge.post({ t: 'toast', msg: msg }); },
  exit: function () { bridge.post({ t: 'exit' }); }
};

if (typeof window !== 'undefined') {
  (window as any).__lcToast = api.toast;
  (window as any).__lcBridge = bridge;
}