import { _decorator, Component, Node, Label, Color, UITransform, Layers, view, ResolutionPolicy, Graphics } from 'cc';
const { ccclass } = _decorator;

@ccclass('GameEntry')
export class GameEntry extends Component {
  onLoad() {
    const W = window.innerWidth, H = window.innerHeight;
    view.setDesignResolutionSize(W, H, ResolutionPolicy.EXACT_FIT);
    const n = new Node('bg'); n.layer = Layers.Enum.UI_2D; this.node.addChild(n);
    const ui = n.addComponent(UITransform); ui.setContentSize(W, H);
    const g = n.addComponent(Graphics); g.fillColor = new Color(7, 10, 28, 255); g.rect(-W / 2, -H / 2, W, H); g.fill();
    const t = new Node('t'); t.layer = Layers.Enum.UI_2D; this.node.addChild(t);
    const l = t.addComponent(Label); l.string = 'Cocos Creator 3.8.6 · ' + W + 'x' + H; l.fontSize = 28; l.lineHeight = 36; l.color = new Color(255, 227, 110, 255);
  }
}
