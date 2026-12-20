// Page backgrounds: a few chess ones to pick from, or your own picture.
// The picture is shrunk and kept in this browser, never sent anywhere.
import { settings, save, toast } from './store.js';

const KEY = 'chessBackgroundImage';
const diamond = (a, b) => [135, 225, 315, 45].map((deg, i) =>
  `linear-gradient(${deg}deg, ${a} 25%, transparent 25%) ${i < 2 ? '-60px' : '0'} 0 / 120px 120px`).join(', ') + `, ${b}`;

export const BACKGROUNDS = [
  { id: 'pieces', name: 'Pieces', css: 'url(backgrounds/pieces.svg) 0 0 / 320px 220px, linear-gradient(var(--bg), var(--bg))' },
  { id: 'checker', name: 'Checkerboard', css: 'repeating-conic-gradient(#d9c8a6 0 25%, #c5b08a 0 50%) 0 0 / 140px 140px' },
  { id: 'inlay', name: 'Inlay', css: diamond('#26364d', '#1d2b3f') },
  { id: 'walnut', name: 'Walnut', css: 'repeating-linear-gradient(92deg, rgb(0 0 0 / .07) 0 2px, transparent 2px 8px), repeating-linear-gradient(88deg, rgb(255 255 255 / .05) 0 3px, transparent 3px 13px), linear-gradient(135deg, #6b4226, #8a5a34 50%, #583420)' },
  { id: 'chalk', name: 'Chalkboard', css: 'repeating-linear-gradient(0deg, rgb(255 255 255 / .05) 0 1px, transparent 1px 90px), repeating-linear-gradient(90deg, rgb(255 255 255 / .05) 0 1px, transparent 1px 90px), radial-gradient(ellipse at 30% 20%, #3f6150, #1d3128 75%)' },
  { id: 'night', name: 'Night', css: 'radial-gradient(1.5px 1.5px at 20% 30%, #fff9, transparent), radial-gradient(1px 1px at 70% 60%, #fff8, transparent), radial-gradient(1.5px 1.5px at 45% 80%, #fff9, transparent), radial-gradient(1px 1px at 85% 15%, #fff8, transparent), linear-gradient(#070b1a, #17254f)' },
  { id: 'dawn', name: 'Dawn', css: 'linear-gradient(170deg, #ffd9b8 0%, #f6a6b5 40%, #7b6fc4 100%)' },
  { id: 'aurora', name: 'Aurora', css: 'url(backgrounds/aurora.jpg) center / cover no-repeat' },
  { id: 'prism', name: 'Prism', css: 'radial-gradient(circle at 20% 15%, #22d3ee, transparent 55%), radial-gradient(circle at 85% 80%, #a855f7, transparent 55%), linear-gradient(135deg, #38bdf8, #fbbf24 60%, #f472b6)' },
  { id: 'nebula', name: 'Nebula', css: 'radial-gradient(circle at 18% 28%, #ff2ea6 0, transparent 34%), radial-gradient(circle at 80% 18%, #21e6ff 0, transparent 32%), radial-gradient(circle at 70% 82%, #7c3bff 0, transparent 42%), radial-gradient(circle at 28% 88%, #ffb02e 0, transparent 28%), radial-gradient(circle at 48% 50%, #3355ff 0, transparent 45%), radial-gradient(1.5px 1.5px at 20% 40%, #fff, transparent), radial-gradient(1.5px 1.5px at 62% 34%, #fff, transparent), radial-gradient(1px 1px at 88% 64%, #fff, transparent), radial-gradient(1px 1px at 40% 14%, #fff, transparent), linear-gradient(140deg, #0b0630, #150a45 55%, #05031c)' },
  { id: 'marble', name: 'Marble', css: 'radial-gradient(ellipse at 20% 10%, #ffffff, transparent 55%), radial-gradient(ellipse at 90% 80%, #cfd3d8, transparent 60%), linear-gradient(120deg, #e9ebee, #c7ccd2 50%, #eceef1)' },
];

const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function applyBackground() {
  const choice = settings.background ?? 'none';
  const custom = choice === 'custom' ? saved() : null;
  const preset = BACKGROUNDS.find(b => b.id === choice);
  const art = custom ? `linear-gradient(rgb(0 0 0 / .08), rgb(0 0 0 / .08)), url("${custom}") center / cover no-repeat` : preset?.css;
  const body = document.body;
  if (art) { body.style.setProperty('--bg-art', art); body.dataset.bg = custom ? 'custom' : choice; }
  else { body.style.removeProperty('--bg-art'); delete body.dataset.bg; }
  document.querySelector('.bg-tile.upload')?.setAttribute('aria-pressed', String(!!custom));
  for (const tile of document.querySelectorAll('[data-bg-choice]')) tile.setAttribute('aria-pressed', String(tile.dataset.bgChoice === (art ? body.dataset.bg : 'none')));
}

export function chooseBackground(choice) {
  settings.background = choice;
  save();
  applyBackground();
}

// Shrinks a picture to at most 2400 pixels wide, so it fits in the browser's storage
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / bitmap.width);
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export async function uploadBackground(file) {
  if (!file?.type.startsWith('image/')) return toast('⚠️', 'Background', 'That file is not a picture.');
  try {
    const url = await shrink(file);
    localStorage.setItem(KEY, url);
    chooseBackground('custom');
    toast('🖼️', 'Background set', 'Right-click the background to change it.');
  } catch (error) {
    toast('⚠️', 'Background', error.name === 'QuotaExceededError' ? 'That picture is too big to keep in this browser.' : 'Could not read that picture.');
  }
}

export function initBackgrounds() {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
  input.onchange = () => { uploadBackground(input.files[0]); input.value = ''; };
  document.body.append(input);
  const pick = () => input.click();

  // Settings: a tile for each background
  const tiles = document.getElementById('bg-tiles');
  const make = (id, name, css) => {
    const tile = document.createElement('button');
    tile.type = 'button'; tile.className = 'bg-tile'; tile.dataset.bgChoice = id; tile.title = name;
    if (css) tile.style.background = css;
    tile.innerHTML = '<span></span>';
    tile.firstChild.textContent = name;
    tile.onclick = () => chooseBackground(id);
    return tile;
  };
  const upload = Object.assign(document.createElement('button'), { type: 'button', className: 'bg-tile upload', title: 'Upload a picture' });
  upload.innerHTML = '<span>Upload…</span>';
  upload.onclick = pick;
  tiles.replaceChildren(make('none', 'Plain'), ...BACKGROUNDS.map(b => make(b.id, b.name, b.css)), upload);

  // Right-clicking the empty page opens a small menu
  const menu = document.getElementById('bg-menu');
  const close = () => { menu.hidden = true; };
  document.addEventListener('contextmenu', event => {
    if (!event.target.matches('html, body, main, .view, .game, .page')) return;
    event.preventDefault();
    menu.hidden = false;
    menu.querySelector('[data-act="reset"]').hidden = (settings.background ?? 'none') === 'none';
    menu.style.left = `${Math.min(event.clientX, innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${Math.min(event.clientY, innerHeight - menu.offsetHeight - 8)}px`;
  });
  menu.onclick = event => {
    const act = event.target.closest('button')?.dataset.act;
    close();
    if (act === 'upload') pick();
    else if (act === 'choose') location.hash = '#settings';
    else if (act === 'reset') chooseBackground('none');
  };
  document.addEventListener('click', event => { if (!menu.contains(event.target)) close(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  addEventListener('scroll', close, { passive: true });
  addEventListener('resize', close);
}
