// The end of a game: confetti for a win (if it is switched on) and a box with the result, the rating change and what next.
import { settings } from './store.js';

const $ = id => document.getElementById(id);

export function celebrate() {
  if (!settings.confetti) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 60; i++) {
    const bit = document.createElement('i');
    bit.className = 'confetti';
    bit.style.left = `${Math.random() * 100}vw`;
    bit.style.background = `hsl(${Math.random() * 360} 80% 60%)`;
    bit.style.animationDelay = `${Math.random() * 0.6}s`;
    document.body.append(bit);
    setTimeout(() => bit.remove(), 3200);
  }
}

// outcome: 'win' | 'lose' | 'draw'. change/rating: null for a game that did not count.
// onRematch may be null (no rematch is possible); onNew leaves for the menu.
export function showResult({ outcome, detail = '', change = null, rating = null, label = '', onRematch = null, onNew }) {
  const box = $('result-dialog');
  $('rb-title').textContent = outcome === 'win' ? 'You win' : outcome === 'lose' ? 'You lose' : 'Draw';
  box.dataset.outcome = outcome;
  $('rb-detail').textContent = detail;
  const change$ = $('rb-change');
  if (change === null) {
    change$.textContent = 'This game did not change your rating.';
    change$.className = 'rb-change none';
    $('rb-rating').textContent = '';
  } else {
    change$.textContent = `${change > 0 ? '+' : change < 0 ? '−' : '±'}${Math.abs(change)} rating ${change < 0 ? 'lost' : change > 0 ? 'gained' : 'change'}`;
    change$.className = `rb-change ${change > 0 ? 'gain' : change < 0 ? 'loss' : 'none'}`;
    $('rb-rating').textContent = `Your new rating: ${rating}${label ? ` (${label})` : ''}`;
  }
  $('rb-rematch').hidden = !onRematch;
  $('rb-rematch').onclick = () => { box.close(); onRematch(); };
  $('rb-new').onclick = () => { box.close(); onNew(); };
  $('rb-close').onclick = () => box.close();
  if (!box.open) box.showModal();
}
