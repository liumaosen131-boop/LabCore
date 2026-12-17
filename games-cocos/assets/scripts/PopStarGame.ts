/**
 * PopStarGame.ts — 消灭星星（Cocos Creator 3.8.6 迁移版）
 * 逻辑/数值/文案与 laya-games.js 中的 PopStarGame 保持一致。
 */
import { LCK as K } from './ArtKit';
import { LNode, mkSprite, mkCentered, mkText, onPointer, addToStage } from './Lite';
import { bridge, api } from './GameBridge';
import { detach, addAnim, updateAnims, addParticle, updateParticles, addFloater, updateFloaters, updateTimers, after } from './GameCore';

const POP_STORE_KEY = 'lc_pop_v4';

export class PopStarGame {
  root: LNode;
  api: any = api;
  W: number;
  H: number;
  sat = 0;
  sab = 0;
  state = 'loading';
  paused = false;
  destroyed = false;
  busy = false;
  pendingProp = '';
  sel: any = null;
  selKey = '';
  level = 1;
  banked = 0;
  levelScore = 0;
  t = 0;
  anims: any[] = [];
  particles: any[] = [];
  floaters: any[] = [];
  timers: any[] = [];
  stars: any[] = [];
  grid: any = null;
  sound: any;
  layout: any;
  tex: any;
  texMap: any = {};

  bg: any; boardPanel: any; glowLayer: any; starLayer: any; fxLayer: any; hudLayer: any;
  pill: any; lvText: any; targetText: any; barBg: any; barFill: any; barShine: any; progText: any;
  bottomPanel: any; mascot: any; bubbleTitle: any; bubbleTip: any; bubbleFoot: any;
  lblScore: any; scoreText: any; needText: any; remainText: any; hintText: any;
  twinkles: any[] = [];
  compact = false;
  tx = 0; tw = 0;
  private _offDown: (() => void) | null = null;

  constructor(root: LNode) {
    this.root = root;
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    const si = bridge.insets || {};
    this.sat = si.sat || 0;
    this.sab = si.sab || 0;
    this.sound = new K.SoundKit(() => { try { return api.state().sound !== false; } catch (e) { return true; } });
    this._loadProg();
    this._build();
  }

  targetFor(lv: number): number { return 1000 + (lv - 1) * 600; }

  /* ---------- 无限关卡进度保存（localStorage：当前关卡 + 已过关累计分） ---------- */
  _loadProg(): void {
    try {
      const raw = window.localStorage.getItem(POP_STORE_KEY);
      if (raw) {
        const o = JSON.parse(raw) || {};
        this.level = Math.max(1, Math.min(99999, Math.floor(Number(o.lv) || 1)));
        this.banked = Math.max(0, Math.floor(Number(o.bank) || 0));
      }
    } catch (e) { this.level = 1; this.banked = 0; }
  }
  _saveProg(): void {
    try { window.localStorage.setItem(POP_STORE_KEY, JSON.stringify({ lv: Math.max(1, this.level), bank: Math.max(0, this.banked) })); } catch (e) {}
  }

  computeLayout(): any {
    const W = this.W, H = this.H, sat = this.sat || 0, sab = this.sab || 0;
    const cell = Math.max(24, Math.min(40, (Math.min(W, 430) - 14) / 10));
    const bw = cell * 10;
    const bx = Math.round((W - bw) / 2);
    const topSafe = 54 + sat, bottomReserve = 56 + sab;
    let boardTop = topSafe + 64;
    const panelX = Math.max(8, Math.round(W * 0.028)), panelW = W - panelX * 2;
    const panelBottom = H - bottomReserve - 6;
    const maxBoardTop = panelBottom - 62 - 8 - bw;
    if (boardTop > maxBoardTop) boardTop = Math.max(topSafe + 54, maxBoardTop);
    const panelY = boardTop + bw + 10;
    const panelH = Math.max(54, panelBottom - panelY);
    const showBubble = panelH >= 200;
    this.layout = {
      cell: cell, bw: bw, bx: bx, by: boardTop, sat: sat, sab: sab,
      panelX: panelX, panelY: panelY, panelW: panelW, panelH: panelH,
      barX: bx, barY: 92 + sat, barW: W - bx * 2, barH: 14,
      showBubble: showBubble,
      bubbleX: panelX + 116, bubbleY: panelY + 68, bubbleW: panelW - 128, bubbleH: panelH - 68 - 40
    };
    return this.layout;
  }

  _build(): void {
    const self = this;
    const L = this.computeLayout();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const items: any[] = [];
    function add(key: string, url: any) { items.push({ key: key, url: url }); }
    add('bg', K.getURL('pop_bg_' + this.W + '_' + this.H, function () { return K.makePopBgURL(self.W, self.H, dpr); }));
    add('mascot', K.getURL('pop_mascot', K.makeMascotURL));
    add('whiteSpark', K.getURL('pop_white_spark', K.makeWhiteSparkURL));
    for (let i = 0; i < 5; i++) {
      (function (idx) {
        add('star' + idx, K.getURL('pop_star_' + idx, function () { return K.makeStarURL(K.STAR_COLORS[idx]); }));
        add('spark' + idx, K.getURL('pop_spark_' + idx, function () { return K.makeSparkURL(K.STAR_COLORS[idx]); }));
      })(i);
    }
    add('boardPanel', K.getURL('pop_board_' + Math.round(L.bw), function () { return K.makePanelURL(L.bw + 8, L.bw + 8, { r: 20, top: 'rgba(21,26,80,.80)', bottom: 'rgba(8,12,44,.88)', border: 'rgba(160,180,255,.24)' }); }));
    add('bottomPanel', K.getURL('pop_bottom_' + this.W + '_' + Math.round(L.panelH), function () { return K.makePanelURL(L.panelW, Math.round(L.panelH), { r: 18, top: 'rgba(25,31,88,.88)', bottom: 'rgba(10,15,50,.90)', border: 'rgba(160,180,255,.22)' }); }));
    add('pill', K.getURL('pop_pill', function () { return K.makePanelURL(96, 28, { r: 14, top: 'rgba(38,44,112,.92)', bottom: 'rgba(18,22,70,.92)', border: 'rgba(255,220,130,.42)', shadowBlur: 6, shadowY: 2 }); }));
    add('barBg', K.getURL('pop_barbg_' + Math.round(L.barW), function () { return K.makePanelURL(L.barW, 14, { r: 7, top: 'rgba(9,12,40,.9)', bottom: 'rgba(15,20,58,.9)', border: 'rgba(255,255,255,.18)', shadowBlur: 0, shadowY: 0 }); }));
    if (L.showBubble) add('bubblePanel', K.getURL('pop_bubble_' + Math.round(L.bubbleW) + '_' + Math.round(L.bubbleH), function () { return K.makePanelURL(L.bubbleW, L.bubbleH, { r: 14, top: 'rgba(45,52,126,.86)', bottom: 'rgba(25,31,92,.9)', border: 'rgba(180,198,255,.3)', shadowBlur: 8, shadowY: 3 }); }));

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
    const L = this.layout, T = this.tex, W = this.W, H = this.H;

    this.bg = mkSprite(T.bg, W, H);
    this.bg.pos(0, 0);
    this.root.addChild(this.bg);

    this.twinkles = [];
    for (let i = 0; i < 14; i++) {
      const ts = mkCentered(T.whiteSpark, 10 + Math.random() * 12, 10 + Math.random() * 12);
      ts.pos(K.rand(10, W - 10), K.rand(90, H * 0.86));
      ts.alpha = 0.25 + Math.random() * 0.4;
      this.root.addChild(ts);
      this.twinkles.push({ s: ts, ph: Math.random() * 6.28, sp: 0.8 + Math.random() * 1.6, base: 0.3 + Math.random() * 0.35 });
    }

    this.boardPanel = mkSprite(T.boardPanel, L.bw + 8, L.bw + 8);
    this.boardPanel.pos(L.bx - 4, L.by - 4);
    this.root.addChild(this.boardPanel);

    this.glowLayer = new LNode(); this.root.addChild(this.glowLayer);
    this.starLayer = new LNode(); this.root.addChild(this.starLayer);
    this.fxLayer = new LNode(); this.root.addChild(this.fxLayer);
    this.hudLayer = new LNode(); this.root.addChild(this.hudLayer);

    const sat = L.sat || 0;
    this.pill = mkSprite(T.pill, 96, 28); this.pill.pos(L.bx, 56 + sat); this.hudLayer.addChild(this.pill);
    this.lvText = mkText('第 1 关', 15, '#fff3c4', true);
    this.lvText.align = 'center'; this.lvText.width = 96; this.lvText.pos(L.bx, 61 + sat); this.hudLayer.addChild(this.lvText);
    this.targetText = mkText('目标 1000', 13, '#ffe0a0', true);
    this.targetText.align = 'right'; this.targetText.width = 160; this.targetText.pos(W - L.bx - 160, 61 + sat); this.hudLayer.addChild(this.targetText);

    this.barBg = mkSprite(T.barBg, L.barW, L.barH); this.barBg.pos(L.barX, L.barY); this.hudLayer.addChild(this.barBg);
    this.barFill = new LNode(); this.barFill.pos(L.barX, L.barY); this.hudLayer.addChild(this.barFill);
    this.barShine = mkCentered(T.whiteSpark, 22, 22); this.barShine.alpha = 0; this.hudLayer.addChild(this.barShine);
    this.progText = mkText('0 / 1000', 10, '#ffffff', true);
    this.progText.align = 'center'; this.progText.width = L.barW; this.progText.pos(L.barX, L.barY + 1); this.hudLayer.addChild(this.progText);

    this.bottomPanel = mkSprite(T.bottomPanel, L.panelW, L.panelH); this.bottomPanel.pos(L.panelX, L.panelY); this.hudLayer.addChild(this.bottomPanel);
    const compact = L.panelH < 108;
    this.compact = compact;
    this.mascot = mkCentered(T.mascot, compact ? 46 : 84, compact ? 46 : 84);
    if (!compact) {
      this.mascot.pos(L.panelX + 50, L.panelY + L.panelH * 0.46);
      this.hudLayer.addChild(this.mascot);
    }
    const tx = compact ? L.panelX + 16 : L.panelX + 96;
    const tw = compact ? L.panelW - 32 : L.panelW - 104;
    this.tx = tx; this.tw = tw;
    if (L.showBubble) {
      this.mascot.x = L.panelX + 60;
      this.mascot.y = L.panelY + L.panelH * 0.45;
      const bub = mkSprite(T.bubblePanel, L.bubbleW, L.bubbleH);
      bub.pos(L.bubbleX, L.bubbleY); this.hudLayer.addChild(bub);
      this.bubbleTitle = mkText('', 14, '#fff3c4', true); this.bubbleTitle.width = L.bubbleW - 24; this.bubbleTitle.pos(L.bubbleX + 12, L.bubbleY + 11); this.hudLayer.addChild(this.bubbleTitle);
      this.bubbleTip = mkText('', 11.5, '#c9d6ff', false); this.bubbleTip.width = L.bubbleW - 24; this.bubbleTip.pos(L.bubbleX + 12, L.bubbleY + 36); this.bubbleTip.wordWrap = true; this.bubbleTip.leading = 5; this.hudLayer.addChild(this.bubbleTip);
      this.bubbleFoot = mkText('', 10.5, '#9fb2ea', true); this.bubbleFoot.width = L.bubbleW - 24; this.bubbleFoot.pos(L.bubbleX + 12, L.bubbleY + L.bubbleH - 26); this.hudLayer.addChild(this.bubbleFoot);
    }
    this.lblScore = mkText('本关得分', 11, '#aebcf0', true); this.lblScore.pos(tx, L.panelY + (compact ? 7 : 12)); this.hudLayer.addChild(this.lblScore);
    this.scoreText = mkText('0', compact ? 26 : 34, '#ffe36e', true); this.scoreText.pos(tx, L.panelY + (compact ? 19 : 25)); this.hudLayer.addChild(this.scoreText);
    this.needText = mkText('', 11, '#d7e1ff', true); this.needText.align = 'right'; this.needText.width = compact ? 200 : tw;
    this.needText.pos(compact ? L.panelX + L.panelW - 16 - 200 : tx, L.panelY + (compact ? 17 : 32)); this.hudLayer.addChild(this.needText);
    this.remainText = mkText('', 11, '#9fb0e8', false); this.remainText.align = 'right'; this.remainText.width = compact ? 200 : tw;
    this.remainText.pos(compact ? L.panelX + L.panelW - 16 - 200 : tx, L.panelY + (compact ? 33 : 50)); this.hudLayer.addChild(this.remainText);
    this.hintText = mkText('', 12, '#ffe08a', true); this.hintText.align = 'center'; this.hintText.width = L.panelW - 20;
    this.hintText.pos(L.panelX + 10, L.panelY + L.panelH - (compact ? 23 : 30)); this.hudLayer.addChild(this.hintText);

    this._newBoard(false);
    this._refreshHud();
    this._bindInput();
    this._showIntro();
  }

  _bindInput(): void {
    const self = this;
    this._offDown = onPointer('down', function (x: number, y: number) {
      if (self.destroyed || self.state !== 'playing' || self.paused) return;
      self.sound.unlock();
      if (self.busy || self.anims.length) return;
      self._onTap(x, y);
    });
  }

  _xFor(c: number): number { return this.layout.bx + this.layout.cell * (c + 0.5); }
  _yFor(r: number): number { return this.layout.by + this.layout.cell * (r + 0.5); }

  _emptyGrid(): any[][] {
    const g: any[][] = [];
    for (let r = 0; r < 10; r++) { g.push([]); for (let c = 0; c < 10; c++) g[r].push(null); }
    return g;
  }

  _clearStars(): void {
    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      detach(st.sprite); detach(st.glow);
    }
    this.stars = [];
    this.sel = null; this.selKey = '';
  }

  _makeStar(color: number, r: number, c: number, appear: boolean): any {
    const L = this.layout;
    const st: any = { color: color, r: r, c: c };
    const size = L.cell * 0.92;
    st.glow = mkCentered(this.tex.whiteSpark, L.cell * 1.5, L.cell * 1.5);
    st.glow.pos(this._xFor(c), this._yFor(r));
    st.glow.alpha = 0; st.glow.visible = false;
    this.glowLayer.addChild(st.glow);
    st.sprite = mkCentered(this.tex['star' + color], size, size);
    st.sprite.pos(this._xFor(c), this._yFor(r));
    this.starLayer.addChild(st.sprite);
    if (appear) {
      st.sprite.scaleX = st.sprite.scaleY = 0.1; st.sprite.alpha = 0;
      const delay = (9 - r) * 0.018 + c * 0.008;
      addAnim(this, st.sprite, { scaleX: 1, scaleY: 1, alpha: 1 }, 0.26, 'outBack', delay);
    }
    st.id = this.stars.length + Math.random();
    this.stars.push(st);
    return st;
  }

  _newBoard(withAppear: boolean): void {
    this._clearStars();
    this.grid = this._emptyGrid();
    let tries = 0, ok = false, arr: number[] = [];
    while (!ok && tries < 12) {
      tries++;
      arr = [];
      for (let r = 0; r < 10; r++) {
        this.grid[r] = [];
        for (let c = 0; c < 10; c++) {
          const col = K.rnd(0, 4);
          arr.push(col);
        }
      }
      const tmp = this._gridFromColors(arr);
      this.grid = tmp;
      ok = this._hasMoves();
    }
    this.grid = this._gridFromColors(arr);
    this.stars = [];
    for (let rr = 9; rr >= 0; rr--) {
      for (let cc = 0; cc < 10; cc++) {
        const color = arr[rr * 10 + cc];
        const st = this._makeStar(color, rr, cc, withAppear);
        this.grid[rr][cc] = st;
      }
    }
    this.busy = false; this.pendingProp = '';
    this._refreshHud();
  }

  _gridFromColors(arr: number[]): any[][] {
    const g = this._emptyGrid();
    for (let r = 9; r >= 0; r--) for (let c = 0; c < 10; c++) g[r][c] = { color: arr[r * 10 + c], r: r, c: c };
    return g;
  }

  _hasMoves(): boolean {
    const g = this.grid;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const st = g[r][c]; if (!st) continue;
      if (c < 9 && g[r][c + 1] && g[r][c + 1].color === st.color) return true;
      if (r < 9 && g[r + 1][c] && g[r + 1][c].color === st.color) return true;
    }
    return false;
  }

  _findGroup(r: number, c: number): any[] {
    const g = this.grid, start = g[r][c];
    if (!start) return [];
    const color = start.color, seen: any = {}, out: any[] = [], q: any[] = [[r, c]];
    seen[r + ',' + c] = 1;
    while (q.length) {
      const cur = q.pop(), cr = cur[0], cc = cur[1], st = g[cr][cc];
      if (!st || st.color !== color) continue;
      out.push(st);
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let i = 0; i < 4; i++) {
        const nr = cr + dirs[i][0], nc = cc + dirs[i][1];
        if (nr < 0 || nr > 9 || nc < 0 || nc > 9) continue;
        const key = nr + ',' + nc;
        if (!seen[key] && g[nr][nc] && g[nr][nc].color === color) { seen[key] = 1; q.push([nr, nc]); }
      }
    }
    return out;
  }

  _clearSelVisual(): void {
    if (this.sel) {
      for (let i = 0; i < this.sel.length; i++) {
        const st = this.sel[i];
        if (st.glow) { st.glow.visible = false; st.glow.alpha = 0; }
        if (st.sprite) { st.sprite.scaleX = 1; st.sprite.scaleY = 1; }
      }
    }
    this.sel = null; this.selKey = '';
  }

  _selectGroup(group: any[]): void {
    this._clearSelVisual();
    this.sel = group;
    this.selKey = groupKey(group);
    this.pendingProp = ''; this.api.setPropActive(null, false);
    for (let i = 0; i < group.length; i++) {
      const st = group[i];
      st.glow.visible = true; st.glow.alpha = 0.6;
    }
    this.sound.select(group.length);
    this._refreshHint();
  }

  _refreshHint(): void {
    if (!this.hintText) return;
    let bt = '', bp = '';
    if (this.pendingProp === 'hammer') { this.hintText.text = '🔨 点一颗星星，用锤子把它砸掉'; this.hintText.color = '#ffd166'; bt = '锤子已就绪'; bp = '点一颗星星，把它砸掉！'; }
    else if (this.pendingProp === 'bomb') { this.hintText.text = '💣 点一颗星星，炸掉周围 3×3'; this.hintText.color = '#ff9b8a'; bt = '炸弹已就绪'; bp = '点一颗星星，炸掉周围 3×3 的范围！'; }
    else if (this.sel && this.sel.length >= 2) {
      const n = this.sel.length, pts = n * n * 5;
      this.hintText.text = '已选 ' + n + ' 颗星星 · 再点一次消除 +' + pts + ' 分';
      this.hintText.color = '#ffe36e';
      bt = '已选中 ' + n + ' 颗星星'; bp = '再点一下同一组，就能消除并拿到 +' + pts + ' 分！';
    } else {
      this.hintText.text = '点选相邻同色星星（2 颗以上）';
      this.hintText.color = '#c9d5ff';
      const target = this.targetFor(this.level), diff = target - this.levelScore;
      if (diff > 0) { bt = '还差 ' + diff + ' 分就过关！'; bp = '优先消掉零散的小颜色，把同色大组留到最后连爆，分数翻倍涨。'; }
      else { bt = '已经达标啦！'; bp = '继续消除冲高分：一次消 10 颗以上有连消加成，剩余 10 颗内还有清盘奖励。'; }
    }
    if (this.bubbleTitle) {
      this.bubbleTitle.text = bt; this.bubbleTip.text = bp;
      const target2 = this.targetFor(this.level), best = 0;
      let bestVal = 0;
      try { bestVal = this.api.best('popstar') || 0; } catch (e) {}
      if (this.sel && this.sel.length >= 2) {
        this.bubbleFoot.text = '参考：一次消 10 颗 = 250 分 · 15 颗 = 1125 分';
        this.bubbleFoot.color = '#ffd98a';
      } else {
        this.bubbleFoot.text = '本机最高 ' + bestVal + ' 分 · 三星目标 ' + Math.ceil(target2 * 1.8) + ' 分';
        this.bubbleFoot.color = '#9fb2ea';
      }
      void best;
    }
  }

  _refreshHud(): void {
    if (!this.hudLayer) return;
    const total = this.banked + this.levelScore;
    const target = this.targetFor(this.level);
    const pct = K.clamp(this.levelScore / target, 0, 1);
    const L = this.layout;
    this.lvText.text = '第 ' + this.level + ' 关';
    this.targetText.text = '目标 ' + target;
    this.progText.text = this.levelScore + ' / ' + target;
    this.scoreText.text = String(this.levelScore);
    const diff = target - this.levelScore;
    this.needText.text = diff > 0 ? ('还差 ' + diff + ' 达标') : '已达标 · 继续拿高分';
    this.needText.color = diff > 0 ? '#d7e1ff' : '#9ff0b8';
    this.remainText.text = '剩余 ' + this.stars.length + ' 颗星星';
    this.barFill.graphics.clear();
    const fw = Math.max(0, L.barW * pct);
    if (fw > 2) {
      this.barFill.graphics.drawRect(0, 0, fw, L.barH, pct >= 1 ? '#7cf2a6' : '#ffd75e');
      this.barFill.graphics.drawRect(0, 0, fw, 4, 'rgba(255,255,255,.35)');
    }
    if (fw > 4) { this.barShine.visible = true; this.barShine.alpha = 0.75; this.barShine.x = L.barX + fw; this.barShine.y = L.barY + L.barH / 2; }
    else { this.barShine.visible = false; }
    bridge.post({ t: 'hud', score: total, sub: '第 ' + this.level + ' 关 · 目标 ' + target + ' 分' });
    this._refreshHint();
  }

  _onTap(x: number, y: number): void {
    const L = this.layout;
    const c = Math.floor((x - L.bx) / L.cell), r = Math.floor((y - L.by) / L.cell);
    if (r < 0 || r > 9 || c < 0 || c > 9) { if (this.pendingProp) { this._cancelPendingProp(); } else if (this.sel) { this._clearSelVisual(); this._refreshHint(); } return; }
    const st = this.grid[r][c];
    if (this.pendingProp) {
      if (!st) { K.toast('请点一颗有星星的格子'); return; }
      this._applyPendingProp(st);
      return;
    }
    if (!st) { if (this.sel) { this._clearSelVisual(); this._refreshHint(); } return; }
    const group = this._findGroup(r, c);
    if (group.length < 2) {
      if (this.sel) { this._clearSelVisual(); this._refreshHint(); }
      this.sound.miss();
      const sp = st.sprite, self = this;
      addAnim(this, sp, { scaleX: 0.86, scaleY: 0.86 }, 0.07, 'outQuad', 0, function () {
        addAnim(self, sp, { scaleX: 1, scaleY: 1 }, 0.12, 'outBack');
      });
      return;
    }
    const key = groupKey(group);
    if (this.sel && this.selKey === key) {
      this._eliminate(group, true);
    } else {
      this._selectGroup(group);
    }
  }

  _cancelPendingProp(): void {
    this.pendingProp = '';
    this.api.setPropActive(null, false);
    this._refreshHint();
  }

  _applyPendingProp(st: any): void {
    const prop = this.pendingProp;
    if (!prop) return;
    if (!this.api.consume(prop)) { K.toast('道具不足，签到或竹币兑换'); this._cancelPendingProp(); return; }
    this.pendingProp = '';
    this.api.setPropActive(null, false);
    const cells: any[] = [], r = st.r, c = st.c;
    if (prop === 'hammer') {
      if (this.grid[r][c]) cells.push(this.grid[r][c]);
    } else {
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 9 && this.grid[rr][cc]) cells.push(this.grid[rr][cc]);
      }
    }
    if (!cells.length) { this._refreshHint(); return; }
    this._clearSelVisual();
    this.busy = true;
    this.sound.unlock();
    if (prop === 'hammer') this.sound.pop(3); else this.sound.boom();
    addFloater(this, prop === 'hammer' ? '🔨 锤子！' : '💥 炸弹！', this._xFor(c), this._yFor(r) - 8, { size: 22, color: prop === 'hammer' ? '#ffe08a' : '#ff9f8a', width: 180 });
    for (let i = 0; i < cells.length; i++) {
      const cs = cells[i];
      for (let k = 0; k < 6; k++) {
        addParticle(this, this.tex['spark' + cs.color], this._xFor(cs.c), this._yFor(cs.r), { size: K.rand(8, 16), vx: K.rand(-180, 180), vy: K.rand(-230, 30), life: K.rand(0.4, 0.75) });
      }
    }
    for (let j = 0; j < cells.length; j++) {
      const s2 = cells[j];
      if (this.grid[s2.r][s2.c] === s2) this.grid[s2.r][s2.c] = null;
      const idx = this.stars.indexOf(s2); if (idx >= 0) this.stars.splice(idx, 1);
      const self = this;
      (function (star: any) {
        detach(star.glow);
        addAnim(self, star.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-2, 2), alpha: 0 }, 0.18, 'inQuad', 0, function () { detach(star.sprite); });
      })(s2);
    }
    this._refreshHud();
    const self = this;
    after(this, 0.2, function () { self._applyGravityAndContinue(); });
  }

  _eliminate(group: any[], allowBonus: boolean): void {
    const n = group.length, pts = n * n * 5;
    let cx = 0, cy = 0;
    for (let i = 0; i < group.length; i++) { cx += this._xFor(group[i].c); cy += this._yFor(group[i].r); }
    cx /= n; cy /= n;
    this._clearSelVisual();
    this.busy = true;
    this.levelScore += pts;
    this.sound.unlock();
    this.sound.pop(n);
    for (let j = 0; j < group.length; j++) {
      const s = group[j];
      if (this.grid[s.r][s.c] === s) this.grid[s.r][s.c] = null;
      const idx = this.stars.indexOf(s); if (idx >= 0) this.stars.splice(idx, 1);
      const pn = Math.min(5, 2 + Math.floor(n / 4));
      for (let k = 0; k < pn; k++) {
        addParticle(this, this.tex['spark' + s.color], this._xFor(s.c), this._yFor(s.r), {
          size: K.rand(7, 15), vx: K.rand(-170, 170), vy: K.rand(-220, 20), life: K.rand(0.4, 0.8), vr: K.rand(-8, 8)
        });
      }
      addParticle(this, this.tex.whiteSpark, this._xFor(s.c), this._yFor(s.r), { size: K.rand(10, 18), vx: K.rand(-60, 60), vy: K.rand(-140, -20), life: 0.42 });
      const self = this;
      const delay = Math.random() * 0.04;
      addAnim(this, s.sprite, { scaleX: 1.32, scaleY: 1.32, alpha: 1 }, 0.07, 'outQuad', delay, function () {
        addAnim(self, s.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-1.6, 1.6), alpha: 0 }, 0.17, 'inQuad', 0, function () { detach(s.sprite); });
      });
      detach(s.glow);
    }
    addFloater(this, '+' + pts, cx, cy - 10, { size: n >= 10 ? 32 : 26, color: '#ffe36e', stroke: 'rgba(40,10,60,.9)' });
    if (n >= 8) {
      const cheer = n >= 15 ? '太厉害了！' : (n >= 10 ? '超棒连消！' : '漂亮！');
      addFloater(this, cheer, cx, cy - 48, { size: 18, color: '#ffb3c9', width: 200, life: 1.05, vy: -56 });
    }
    const self = this;
    this.scoreText.scaleX = this.scoreText.scaleY = 1.28;
    addAnim(this, this.scoreText, { scaleX: 1, scaleY: 1 }, 0.22, 'outBack');
    this._refreshHud();
    after(this, 0.2, function () { self._applyGravityAndContinue(); });
  }

  _applyGravityAndContinue(): void {
    if (this.destroyed) return;
    const g = this.grid, W = 10, H = 10;
    const finalGrid = this._emptyGrid();
    for (let c = 0; c < W; c++) {
      let write = H - 1;
      for (let r = H - 1; r >= 0; r--) {
        if (g[r][c]) { finalGrid[write][c] = g[r][c]; write--; }
      }
    }
    const shifted = this._emptyGrid();
    let tc = 0;
    for (let cc = 0; cc < W; cc++) {
      let has = false;
      for (let rr = 0; rr < H; rr++) if (finalGrid[rr][cc]) { has = true; break; }
      if (has) {
        for (let rr2 = 0; rr2 < H; rr2++) shifted[rr2][tc] = finalGrid[rr2][cc];
        tc++;
      }
    }
    this.grid = shifted;
    let moving = 0;
    const self = this;
    const stepStar = (star: any) => {
      let nr = star.r, nc = star.c, found = false;
      for (let rr3 = 0; rr3 < H && !found; rr3++) for (let cc3 = 0; cc3 < W; cc3++) {
        if (shifted[rr3][cc3] === star) { nr = rr3; nc = cc3; found = true; break; }
      }
      if (!found) return;
      const tx = self._xFor(nc), ty = self._yFor(nr);
      const dx = tx - star.sprite.x, dy = ty - star.sprite.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        star.r = nr; star.c = nc;
        const dist = Math.abs(dy) / self.layout.cell + Math.abs(dx) / self.layout.cell * 0.35;
        const dur = Math.min(0.46, 0.18 + dist * 0.032);
        moving++;
        star.sprite.scaleX = 1; star.sprite.scaleY = 1;
        if (star.glow) star.glow.pos(tx, ty);
        addAnim(self, star.sprite, { x: tx, y: ty }, dur, dist > 2 ? 'outCubic' : 'outQuad', 0, function () { moving--; if (moving === 0) self._afterGravity(); });
      } else { star.r = nr; star.c = nc; }
    };
    for (let i = 0; i < this.stars.length; i++) stepStar(this.stars[i]);
    if (moving === 0) { this._afterGravity(); }
    else { if (this.sound.on) this.sound.tone(300, 0.12, { type: 'sine', vol: 0.03, to: 180 }); }
  }

  _afterGravity(): void {
    if (this.destroyed) return;
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      const st = this.grid[r][c];
      if (st) { st.r = r; st.c = c; st.sprite.x = this._xFor(c); st.sprite.y = this._yFor(r); st.sprite.scaleX = 1; st.sprite.scaleY = 1; st.sprite.alpha = 1; }
    }
    this.busy = false;
    this._refreshHud();
    if (this.state !== 'playing') return;
    if (this._hasMoves()) { this.busy = false; return; }
    this._settleLevel();
  }

  _settleLevel(): void {
    if (this.state !== 'playing') return;
    this.busy = true;
    this.state = 'settling';
    bridge.post({ t: 'meta', canPause: false });
    const self = this;
    const remain = this.stars.length;
    const bonus = remain <= 10 ? Math.max(0, 2000 - remain * remain * 20) : 0;
    if (bonus > 0) {
      this.levelScore += bonus;
      this.sound.bonus();
      addFloater(this, '清盘奖励 +' + bonus, this.W / 2, this.layout.by + this.layout.bw * 0.45, { size: 26, color: '#9ff0b8', width: 300, life: 1.3, vy: -40 });
      for (let i = 0; i < 26; i++) {
        addParticle(this, this.tex['spark' + K.rnd(0, 4)], K.rand(this.layout.bx, this.layout.bx + this.layout.bw), K.rand(this.layout.by, this.layout.by + this.layout.bw), { size: K.rand(10, 18), vx: K.rand(-100, 100), vy: K.rand(-220, -40), life: K.rand(0.6, 1.1) });
      }
      this._refreshHud();
    }
    const passed = this.levelScore >= this.targetFor(this.level);
    this.api.addScore('popstar', this.banked + this.levelScore);
    this.sound.stopMusic();
    after(this, bonus > 0 ? 0.95 : 0.45, function () {
      if (self.destroyed) return;
      if (passed) self._showWin(); else self._showFail();
    });
  }

  _overlay(html: string): void {
    bridge.post({ t: 'overlay', html: html });
  }
  _hideOverlay(): void {
    bridge.post({ t: 'hideOverlay' });
  }

  _showIntro(): void {
    this.state = 'intro';
    bridge.post({ t: 'meta', canPause: false });
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🌟</div>' +
      '<h3>消灭星星</h3>' +
      '<p class="g-ovlead">点一下选中相邻同色的星星，再点一下把它们消掉。关卡无限，一关比一关目标更高！进度自动保存，关掉再进可接着打第 ' + this.level + ' 关。</p>' +
      '<div class="g-ovlist">' +
      '<div><i>👆</i><span>相邻同色 2 颗以上才能消除，一次消得越多分越高</span></div>' +
      '<div><i>🏆</i><span>无星可消时结算，达到目标分数进入下一关</span></div>' +
      '<div><i>🔨</i><span>锤子、炸弹、洗牌道具：每日签到领竹币兑换</span></div>' +
      '</div>' +
      '<div class="g-ovbtns"><button class="btn primary g-bigbtn" id="gPopStart" onclick="LCGame.engineCmd(\'popStart\')">' + (this.level > 1 ? '继续摘星 · 第 ' + this.level + ' 关 ›' : '开始摘星 ›') + '</button>' +
      (this.level > 1 ? '<button class="btn g-bigbtn" id="gPopRestart" onclick="LCGame.engineCmd(\'popRestart\')">从第 1 关重新开始</button>' : '') +
      '</div>' +
      '</div>'
    );
  }

  _startRun(): void {
    this._hideOverlay();
    this.sound.unlock();
    this.sound.click();
    this.levelScore = 0;   // level / banked 为持久化进度（_loadProg 读取），首次进入为第 1 关 0 分
    this.state = 'playing'; this.paused = false; this.busy = false;
    bridge.post({ t: 'meta', canPause: true });
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  }

  _showWin(): void {
    this.state = 'win';
    bridge.post({ t: 'meta', canPause: false });
    const target = this.targetFor(this.level), ratio = this.levelScore / target;
    const stars = ratio >= 1.8 ? 3 : (ratio >= 1.35 ? 2 : 1);
    let medals = '';
    for (let i = 0; i < 3; i++) medals += '<span class="' + (i < stars ? '' : 'off') + '">⭐</span>';
    this.sound.fanfare();
    for (let k = 0; k < 34; k++) {
      addParticle(this, this.tex['spark' + K.rnd(0, 4)], K.rand(this.layout.bx, this.layout.bx + this.layout.bw), K.rand(this.layout.by, this.layout.by + this.layout.bw * 0.7), { size: K.rand(12, 20), vx: K.rand(-160, 160), vy: K.rand(-320, -80), life: K.rand(0.8, 1.4), ay: 240 });
    }
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">🎉</div>' +
      '<div class="g-ovmedals">' + medals + '</div>' +
      '<h3>第 ' + this.level + ' 关通过！</h3>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + (this.banked + this.levelScore) + '</b><small>累计总分</small></div>' +
      '<div><b>' + target + '</b><small>本关目标</small></div>' +
      '</div>' +
      '<p class="g-ovnext">下一关：第 ' + (this.level + 1) + ' 关 · 目标 ' + this.targetFor(this.level + 1) + ' 分</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPopNext" onclick="LCGame.engineCmd(\'popNext\')">进入第 ' + (this.level + 1) + ' 关 ›</button>' +
      '<button class="btn g-bigbtn" id="gPopHub" onclick="LCGame.engineCmd(\'popHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  _nextLevel(): void {
    this._hideOverlay();
    this.sound.unlock(); this.sound.click();
    this.level++;
    this.banked += this.levelScore;
    this.levelScore = 0;
    this._saveProg();
    this.state = 'playing'; this.paused = false; this.busy = false;
    bridge.post({ t: 'meta', canPause: true });
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  }

  _showFail(): void {
    this.state = 'fail';
    bridge.post({ t: 'meta', canPause: false });
    const target = this.targetFor(this.level);
    this.sound.fail();
    this._overlay(
      '<div class="g-ovcard g-ovpremium">' +
      '<div class="g-ovemoji">💫</div>' +
      '<h3>差一点点过关</h3>' +
      '<p>本关目标 <b style="color:#ffe36e">' + target + '</b> 分，你拿到了 <b style="color:#ffe36e">' + this.levelScore + '</b> 分。</p>' +
      '<div class="g-ovstat">' +
      '<div><b>' + this.levelScore + '</b><small>本关得分</small></div>' +
      '<div><b>' + target + '</b><small>目标分数</small></div>' +
      '<div><b>' + (this.banked + this.levelScore) + '</b><small>累计总分</small></div>' +
      '</div>' +
      '<p style="color:#ffd98a;font-size:11.5px">小技巧：多攒大组星星，一次消得越多分越高；剩余 10 颗以内还有清盘奖励。</p>' +
      '<div class="g-ovbtns">' +
      '<button class="btn primary g-bigbtn" id="gPopRetry" onclick="LCGame.engineCmd(\'popRetry\')">再试一次</button>' +
      '<button class="btn g-bigbtn" id="gPopHub2" onclick="LCGame.engineCmd(\'popHub\')">返回大厅</button>' +
      '</div></div>'
    );
  }

  _retry(): void {
    this._hideOverlay();
    this.sound.unlock(); this.sound.click();
    this._saveProg();
    this.levelScore = 0;
    this.state = 'playing'; this.paused = false; this.busy = false;
    bridge.post({ t: 'meta', canPause: true });
    this.pendingProp = ''; this.api.setPropActive(null, false);
    this._newBoard(true);
    this._refreshHud();
    this.sound.startMusic('pop');
  }

  _shuffle(): void {
    if (this.state !== 'playing' || this.paused || this.busy) return;
    if (this.pendingProp) this._cancelPendingProp();
    this._clearSelVisual();
    if (!this.api.consume('shuffle')) { K.toast('洗牌道具不足，签到或竹币兑换'); return; }
    this.busy = true;
    this.sound.unlock(); this.sound.shuffle();
    const self = this;
    const colors = this.stars.map(function (s: any) { return s.color; });
    const old = this.stars.slice();
    this._clearStars();
    this.stars = [];
    for (let i = 0; i < old.length; i++) {
      (function (st: any) {
        addAnim(self, st.sprite, { scaleX: 0.05, scaleY: 0.05, rotation: K.rand(-2, 2), alpha: 0 }, 0.16, 'inQuad', 0, function () { detach(st.sprite); detach(st.glow); });
      })(old[i]);
    }
    this._refreshHint();
    after(this, 0.2, function () {
      if (self.destroyed) return;
      let arr = colors.slice();
      if (arr.length < 12) { arr = []; for (let n = 0; n < 100; n++) arr.push(K.rnd(0, 4)); }
      let grid: any = null, tries = 0;
      while (tries < 18) {
        tries++;
        for (let s1 = arr.length - 1; s1 > 0; s1--) { const j = Math.floor(Math.random() * (s1 + 1)); const tmp = arr[s1]; arr[s1] = arr[j]; arr[j] = tmp; }
        grid = self._emptyGrid();
        let idx = 0;
        for (let r = 9; r >= 0 && idx < arr.length; r--) for (let c = 0; c < 10 && idx < arr.length; c++) {
          grid[r][c] = { color: arr[idx++], r: r, c: c };
        }
        self.grid = grid;
        if (self._hasMoves()) break;
        grid = null;
      }
      if (!grid) {
        arr = []; for (let n2 = 0; n2 < 100; n2++) arr.push(K.rnd(0, 4));
        grid = self._emptyGrid();
        for (let r2 = 0; r2 < 10; r2++) for (let c2 = 0; c2 < 10; c2++) grid[r2][c2] = { color: arr[r2 * 10 + c2], r: r2, c: c2 };
      }
      self.grid = grid;
      self.stars = [];
      for (let rr = 9; rr >= 0; rr--) for (let cc = 0; cc < 10; cc++) {
        const cell = self.grid[rr][cc];
        if (!cell) continue;
        const star = self._makeStar(cell.color, rr, cc, true);
        self.grid[rr][cc] = star;
      }
      self.busy = false;
      self._refreshHud();
    });
  }

  useProp(name: string): void {
    if (this.state !== 'playing' || this.paused) { K.toast('开始游戏后再使用道具'); return; }
    if (this.busy) { K.toast('稍等一下再用道具'); return; }
    if (name === 'shuffle') { this._shuffle(); return; }
    if (name !== 'hammer' && name !== 'bomb') return;
    const stt = this.api.state();
    if ((stt.props[name] || 0) <= 0) { K.toast('道具不足，签到或竹币兑换'); return; }
    if (this.pendingProp === name) { this._cancelPendingProp(); return; }
    this._clearSelVisual();
    this.pendingProp = name;
    this.api.setPropActive(name, true);
    this.sound.unlock(); this.sound.click();
    this._refreshHint();
  }

  key(e: any): void {
    if (!e || e.type !== 'keydown') return;
    if (e.key === 'Escape' && this.pendingProp) { this._cancelPendingProp(); }
    if (e.key === ' ' || e.key === 'Enter') {
      if (this.state === 'intro') { this._startRun(); }
    }
  }

  cmd(name: string): void {
    if (name === 'popStart') { if (this.state === 'intro') this._startRun(); }
    else if (name === 'popRestart') { if (this.state === 'intro') { this.level = 1; this.banked = 0; this.levelScore = 0; this._saveProg(); this._startRun(); } }
    else if (name === 'popNext') { if (this.state === 'win') this._nextLevel(); }
    else if (name === 'popRetry') { if (this.state === 'fail') this._retry(); }
    else if (name === 'popHub') { this.api.exit(); }
  }

  canPause(): boolean { return this.state === 'playing'; }
  isPaused(): boolean { return this.paused; }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.sound.stopMusic();
  }
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.state === 'playing') { this.sound.unlock(); this.sound.startMusic('pop'); }
  }
  setSound(on: boolean): void {
    this.sound.setEnabled(on);
    if (on && this.state === 'playing' && !this.paused) { this.sound.unlock(); this.sound.startMusic('pop'); }
  }

  update(dt: number): void {
    if (this.destroyed) return;
    dt = Math.min(0.05, Math.max(0, dt));
    if (!this.paused) {
      this.t += dt;
      updateTimers(this, dt);
      updateAnims(this, dt);
      updateParticles(this, dt);
      updateFloaters(this, dt);
      if (this.sel) {
        for (let i = 0; i < this.sel.length; i++) {
          const st = this.sel[i];
          const pl = 1.12 + 0.055 * Math.sin(this.t * 9 + i * 0.5);
          if (st.sprite && st.sprite.alpha > 0.5) { st.sprite.scaleX = pl; st.sprite.scaleY = pl; }
          if (st.glow) st.glow.alpha = 0.55 + 0.25 * Math.sin(this.t * 7 + i * 0.6);
        }
      }
      if (this.mascot) {
        const baseY = this.layout.showBubble ? this.layout.panelY + this.layout.panelH * 0.45 : this.layout.panelY + this.layout.panelH * 0.46;
        this.mascot.y = baseY + Math.sin(this.t * 2.4) * 4;
        this.mascot.rotation = Math.sin(this.t * 1.8) * 0.06;
      }
      for (let k = 0; k < this.twinkles.length; k++) {
        const tw = this.twinkles[k];
        tw.s.alpha = tw.base + 0.28 * Math.sin(this.t * tw.sp + tw.ph);
      }
      if (this.barShine && this.barShine.visible) this.barShine.rotation = this.t * 0.8;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.sound.haltMusic();
    if (this._offDown) { try { this._offDown(); } catch (e) {} this._offDown = null; }
    try { this._hideOverlay(); } catch (e2) {}
    try { this.root.removeSelf(); } catch (e4) {}
  }
}

function groupKey(list: any[]): string {
  return list.map(function (s) { return s.r + ':' + s.c; }).sort().join(',');
}