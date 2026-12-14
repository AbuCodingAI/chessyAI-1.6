// Focus mode and theatre mode, the keyboard help, and "your move" alerts.
import { settings, save } from './store.js';

const MODES = {
  focusMode: { label: 'Exit focus mode', css: 'focus' },
  theatreMode: { label: 'Exit theatre mode', css: 'theatre' },
};

export function applyModes() {
  for (const [key, { css }] of Object.entries(MODES)) document.body.classList.toggle(css, !!settings[key]);
  const active = Object.entries(MODES).find(([key]) => settings[key]);
  const button = document.getElementById('mode-exit');
  button.hidden = !active || !document.body.classList.contains('gameview');
  if (active) button.textContent = `✕ ${active[1].label}`;
  for (const box of document.querySelectorAll('[data-setting="focusMode"],[data-setting="theatreMode"]')) {
    box.checked = !!settings[box.dataset.setting];
  }
}

// Focus and theatre do not combine: turning one on turns the other off
export function toggleMode(key) {
  const turnOn = !settings[key];
  for (const other of Object.keys(MODES)) settings[other] = false;
  settings[key] = turnOn;
  save();
  applyModes();
}

export function initModes() {
  document.getElementById('mode-exit').onclick = () => {
    for (const key of Object.keys(MODES)) settings[key] = false;
    save();
    applyModes();
  };
  const help = document.getElementById('shortcuts');
  document.getElementById('shortcuts-open')?.addEventListener('click', () => help.showModal());
  applyModes();
}

export function showShortcuts() {
  const help = document.getElementById('shortcuts');
  if (!help.open) help.showModal();
}

// Alert the player when it is their turn and the page is not in front
const baseTitle = document.title;
export function notifyTurn(text) {
  if (settings.notifyTurn && document.hidden) document.title = `● ${text}`;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = baseTitle; });

// Copies text; falls back for pages without clipboard access
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(box);
    box.select();
    const ok = document.execCommand?.('copy');
    box.remove();
    return !!ok;
  }
}
