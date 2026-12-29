import { cover } from './cover';
import './lobby.css';

import { seal } from './identity';

function card(pool: boolean) {
  const name = pool ? '中式八球' : '斯诺克';
  return `<a class="club-card ${pool ? 'pool' : 'snooker'}" href="?game=${pool ? 'eight' : 'snooker'}" aria-label="进入${name}">
    <canvas aria-hidden="true"></canvas>
    <div class="club-copy">
      <div><small>${pool ? 'CHINESE EIGHT-BALL' : 'SNOOKER'}</small>
      <h2>${name}</h2>
      <p>${pool ? '9 英尺球台　·　16 颗球' : '12 英尺球台　·　22 颗球'}</p></div>
      <span class="club-play">选择模式 <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 12h19m-8-8 8 8-8 8"/></svg></span>
    </div>
  </a>`;
}
document.querySelector('#app')!.innerHTML = `
<main class="club">
<header><div class="brand">${seal}<div>方寸台球<small>FANGCUN BILLIARDS</small></div></div>
<button id="instructions"><svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none" aria-hidden="true"><path d="M12 6Q8 3 2 5V19Q8 17 12 20Q16 17 22 19V5Q16 3 12 6V20"/></svg>操作指南</button></header>
<section>
<h1>选择球种</h1>
<div class="club-modes">人机对战 <i></i> 本地双人 <i></i> 好友联机</div>
<div class="club-games">${card(false)}${card(true)}</div>
</section>
<footer><span></span><b>◆</b><span></span></footer>
<dialog>
<form method="dialog"><button aria-label="关闭">×</button></form>
<h2>操作指南</h2>
<p>先选球种与模式，再完成开赛设置。好友联机时，由房主复制邀请链接发给对手。</p>
<dl>
<dt>摆放母球</dt><dd>移动鼠标选位，单击左键放置</dd>
<dt>瞄准</dt><dd>点击球台，左右移动鼠标调方向</dd>
<dt>精瞄</dt><dd>按住 Shift 移动鼠标，或配合 A / D</dd>
<dt>加塞</dt><dd>按住左键选击球点，松开确认。X 归中后上下拖动可打纯高低杆。要加微量侧塞，先按住 Shift 再按左键。</dd>
<dt>扎杆</dt><dd>按住 E 上下移动鼠标调杆尾，松开保留角度。配合左右塞打弧线，E + 左键复位杆角</dd>
<dt>出杆</dt><dd>按住 Ctrl，鼠标先后拉再向前推。两球靠近时，触球即停或立刻向后收，避免皮头追上白球。</dd>
<dt>俯视 / 退出瞄准</dt><dd>空格 / Esc 或 Tab，右键拖动不退出瞄准</dd>
<dt>斯诺克职业赛</dt><dd>选赛制、球风、出场曲与自动瞄向</dd>
<dt>走台 / 回放</dt><dd>Q 进入或返回。点球锁定，拖动绕看，滚轮升降。WASD 解除锁定并移动，Shift 慢走。回放可拖动进度条</dd>
<dt>球桌礼仪</dt><dd>T 拍桌赞赏，G 举手致意</dd>
<dt>自由摆球</dt><dd>进入斯诺克练球房，选择自由摆球</dd>
</dl>
<p>中式八球开球进球后仍为开放球局。定组后清完本组球，再单独打进黑 8 即获胜，无需报袋。</p>
<p>打组合球前按 Esc，点击要进袋的球或记分牌上的球号。例如用 2 传 1，要报 1 号。再点取消。漏报或报错且组合球进袋，对手获全台自由球。</p>
</dialog>
</main>`;
const guide = document.querySelector('dialog')!;
document.querySelector('#instructions')!.addEventListener('click', () => guide.showModal());
document.querySelectorAll<HTMLCanvasElement>('.club canvas').forEach((c, i) => cover(c, i === 1));
