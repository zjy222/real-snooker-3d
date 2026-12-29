import type { Style } from '../ai/tacticalAI';
import type { AIDifficulty } from '../ai/types';
import type { BlackChoice, PlayerIndex } from '../rules/types';

// A fresh black always starts from the same long D-to-spot position.
// Aggressive players favour controlling the first shot, defenders often pass.
export function aiBlackChoice(style: Style, level: AIDifficulty, roll = Math.random()): BlackChoice {
  const initiative = { marksman: 0.78, flow: 0.67, balanced: 0.48, builder: 0.42, guardian: 0.24 };
  const confidence = { amateur: -0.12, club: -0.05, pro: 0, master: 0.07 };
  return roll < initiative[style] + confidence[level] ? 'play' : 'pass';
}

export function showBlackToss(
  card: HTMLElement, winner: PlayerIndex, score: number, names: [string, string],
  owner: 'local' | 'remote' | 'ai', choose: (choice: BlackChoice) => void,
) {
  card.innerHTML = `
    <section class="black-toss" role="dialog" aria-labelledby="toss-title">
      <h2 id="toss-title">争黑决胜</h2>
      <div class="toss-score">${score} <span>平分</span> ${score}</div>
      <div class="toss-stage" aria-hidden="true">
        <div class="toss-coin" data-face="${winner}">
          <i>正</i><i>反</i>
        </div>
      </div>
      <div class="toss-seats"><span></span><span></span></div>
      <strong aria-live="polite">抛币决定选择权…</strong>
      <p>先打者在 D 区自由摆放母球。<br>打进黑球即胜，犯规即负。</p>
      <div class="modal-actions">
        <button disabled class="btn primary">自己先打</button>
        <button disabled class="btn">让对手先打</button>
      </div>
    </section>`;
  const panel = card.querySelector<HTMLElement>('.black-toss')!;
  const label = panel.querySelector('strong')!;
  const seats = panel.querySelectorAll('.toss-seats span');
  seats[0].textContent = '正 · ' + names[0];
  seats[1].textContent = '反 · ' + names[1];
  const actions = panel.querySelector<HTMLElement>('.modal-actions')!;
  const buttons = actions.querySelectorAll('button');
  if (owner !== 'local') actions.remove();
  const reveal = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 150 : 1550;
  window.setTimeout(() => {
    if (!panel.isConnected) return;
    seats[winner].classList.add('won');
    label.textContent = names[winner] + (owner === 'local' ? ' 赢得选择权' : ' 正在选择先后手…');
    buttons.forEach((button, i) => {
      button.disabled = false;
      button.onclick = () => {
        buttons.forEach(b => b.disabled = true);
        choose(i === 0 ? 'play' : 'pass');
      };
    });
  }, reveal);
}
