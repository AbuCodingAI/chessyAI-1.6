// For screen readers: moves are spoken through a live region that is not drawn on the page.
const NAMES = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

// "Nxf3+" becomes "knight takes f3, check"
export function speakSan(san, color) {
  const who = color === 'w' ? 'White' : 'Black';
  if (/^[O0]-[O0]-[O0]/.test(san)) return `${who} castles queenside${/[+#]/.test(san) ? (san.includes('#') ? ', checkmate' : ', check') : ''}`;
  if (/^[O0]-[O0]/.test(san)) return `${who} castles kingside${/[+#]/.test(san) ? (san.includes('#') ? ', checkmate' : ', check') : ''}`;
  const match = /^([KQRBN])?([a-h])?([1-8])?(x)?([a-h][1-8])(?:=([QRBN]))?([+#])?/.exec(san);
  if (!match) return `${who} plays ${san}`;
  const [, piece, file, rank, capture, to, promotion, mark] = match;
  const from = `${file ?? ''}${rank ?? ''}`;
  const mover = piece ? NAMES[piece] : 'pawn';
  const origin = piece ? (from ? ` from ${from}` : '') : (capture && file ? ` from ${file}` : '');
  return `${who}: ${mover}${origin} ${capture ? 'takes' : 'to'} ${to}` +
    `${promotion ? `, promotes to ${NAMES[promotion]}` : ''}${mark === '#' ? ', checkmate' : mark === '+' ? ', check' : ''}`;
}

export function announce(text) {
  const live = document.getElementById('sr-live');
  if (!live) return;
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 30); // a change is what gets read out
}
