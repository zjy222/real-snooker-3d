import './style.css';

const query = new URLSearchParams(location.search);
const game = query.get('game');
if (game === 'eight' || game === 'snooker' || query.has('room')) {
  document.title = (game === 'eight' ? '中式八球' : '斯诺克') + ' · 方寸台球';
  void import('./main');
} else {
  void import('./lobby');
}
