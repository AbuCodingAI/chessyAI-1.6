// Languages. English is what the page says; another language is a file in /lang/ that maps an English
// sentence to its translation ("Play": "Jugar"). Text that has no entry stays in English, so a language can
// be added a few lines at a time. To add one: copy lang/es.json, translate the right-hand sides, and add
// the language to LANGUAGES below and to the choice in Settings.
export const LANGUAGES = { en: 'English', es: 'Español' };

let table = {};
const original = new WeakMap(); // the English of a node, so a language can be switched back
const ATTRIBUTES = ['placeholder', 'aria-label', 'title'];

const translate = text => {
  const trimmed = text.trim();
  const found = trimmed && table[trimmed];
  return found ? text.replace(trimmed, found) : text;
};

function node(target) {
  if (target.nodeType === Node.TEXT_NODE) {
    if (/^(SCRIPT|STYLE|TEXTAREA)$/.test(target.parentElement?.tagName ?? '')) return;
    const english = original.get(target) ?? target.data;
    const result = translate(english);
    if (result !== target.data) { original.set(target, english); target.data = result; }
  } else if (target.nodeType === Node.ELEMENT_NODE) {
    for (const name of ATTRIBUTES) {
      const value = target.getAttribute(name);
      if (value && table[value.trim()]) target.setAttribute(name, translate(value));
    }
    for (const child of target.childNodes) node(child);
  }
}

// t("Play") for text that script writes: the translation, or the English when there is none
export const t = text => table[text] ?? text;

export async function initLanguage(code) {
  document.documentElement.lang = LANGUAGES[code] ? code : 'en';
  if (!LANGUAGES[code] || code === 'en') return;
  try { table = await (await fetch(`/lang/${code}.json`)).json(); } catch { return; }
  node(document.body);
  // Text that script puts on the page later is translated as it arrives
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') node(record.target);
      for (const added of record.addedNodes) node(added);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
}
