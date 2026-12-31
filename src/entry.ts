import './style.css';
import { seal } from './identity';
import { readRecovery } from './match/recovery';

const icon = document.createElement('link');
icon.rel = 'icon';
icon.href = 'data:image/svg+xml,' + encodeURIComponent(seal.replaceAll('currentColor', '#c69851'));
document.head.append(icon);

const query = new URLSearchParams(location.search);
const game = query.get('game');
if (game === 'eight' || game === 'snooker' || query.has('room')) {
  document.title = (game === 'eight' ? '中式八球' : '斯诺克') + ' · 方寸台球';
  const recovery = query.has('room') ? null : readRecovery(history.state, game);
  if (game === 'snooker' && query.get('mode') === 'career' && !query.has('room')) {
    void import('./career/hub');
  } else if (recovery) {
    void import('./main').then(m => m.restoreGame(recovery));
  } else if (
    query.has('room') ||
    (game === 'snooker' && (query.has('rack') || query.has('drill') || query.get('mode') === 'studio'))
  ) {
    void import('./main').then((m) => m.startGame());
  } else void import('./modes');
} else {
  void import('./lobby');
}
