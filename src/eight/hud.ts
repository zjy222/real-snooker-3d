import type { BallState } from '../core/types';
import type { PlayerIndex, SnookerMatchState } from '../rules/types';
import { groupOf, numberOf, palette } from './equipment';
import { live, targets } from './rules';

export function groupName(state: SnookerMatchState, p: PlayerIndex) {
  const group = state.pool!.groups[p];
  return group === 'solid' ? '全色' : group === 'stripe' ? '花色' : '待定';
}
export function objective(s: SnookerMatchState) {
  if (s.phase === 'frame_over') return s.pool?.ending ?? '本局结束';
  if (s.phase === 'break_off') return '开球 · 进球或至少四颗目标球碰库';
  if (s.phase === 'awaiting_foul_decision') return '等待开球裁决';
  if (targets(s)[0]?.id === 'p8') return '目标 · 黑 8';
  if (!s.pool?.groups[s.activePlayer]) return '开放球局 · 先碰全色或花色';
  return '目标 · ' + groupName(s, s.activePlayer);
}
function chip(b: BallState, called: boolean, enabled: boolean) {
  const n = numberOf(b);
  const color = palette[n > 8 ? n - 8 : n];
  const title = enabled ? (called ? '取消报球' : '组合球报球') : '目标球';
  return `<button class="pool-chip" data-call="${b.id}" ${enabled ? '' : 'disabled'}
    aria-pressed="${called}" title="${title} · ${n} 号"
    style="--paint:${color};--cap:${n > 8 ? '#fff6e2' : color}"><i>${n}</i></button>`;
}
export function remaining(s: SnookerMatchState, canCall: boolean) {
  if (s.phase === 'frame_over') return '';
  const active = s.pool!.groups[s.activePlayer];
  const balls = s.balls
    .filter(live)
    .filter((b) => (active ? groupOf(b) === active : b.id !== 'p8'))
    .sort((a, b) => numberOf(a) - numberOf(b));
  if (!balls.length)
    return s.balls
      .filter((b) => b.id === 'p8' && live(b))
      .map((b) => chip(b, false, false))
      .join('');
  return balls.map((b) => chip(b, b.id === s.pool?.calledBallId, canCall)).join('');
}
export function breakDialog(s: SnookerMatchState) {
  const short = s.pool?.choice === 'short';
  return `<h2>${short ? '开球不足四球碰库' : '开球犯规 · 黑 8 已重置'}</h2>
    <p>${short ? '要求对方重开后，若再次开球不足四球碰库，对方判负。' : '可以从白球原位继续，或选择线后自由球。'}</p>
    <div class="modal-actions">
      <button class="btn primary" data-dec="play_on">${short ? '接受台面 · 全台自由球' : '线后自由球'}</button>
      <button class="btn" data-dec="force_opponent_play">${short ? '由我重新开球' : '原位击球'}</button>
      ${short ? '<button class="btn" data-dec="reset_and_replay">要求对方重开</button>' : ''}
    </div>`;
}
