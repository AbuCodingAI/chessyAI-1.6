// Titled players get their title in a coloured, rounded square: GM purple, IM blue, FM red, CM green.
// The women's titles share the colour of their open counterpart.
const KINDS = { GM: 'gm', WGM: 'gm', IM: 'im', WIM: 'im', FM: 'fm', WFM: 'fm', CM: 'cm', WCM: 'cm', NM: 'other', WNM: 'other', LM: 'other', BOT: 'bot' };
const LEADING = new RegExp(`^(${Object.keys(KINDS).join('|')}) `);

export const titleKind = title => KINDS[title] ?? null;

// "GM Hikaru (3200)" -> ['GM', 'Hikaru (3200)']. A Lichess name has no spaces, so a title cannot be mistaken for one.
export function splitTitle(text) {
  const match = LEADING.exec(text ?? '');
  return match ? [match[1], text.slice(match[0].length)] : [null, text ?? ''];
}

// The name as page nodes: the badge (when there is a title) and the rest
export function nameNodes(text) {
  const [title, rest] = splitTitle(text);
  if (!title) return [rest];
  const badge = document.createElement('span');
  badge.className = `title-badge title-${KINDS[title]}`;
  badge.textContent = title;
  return [badge, rest];
}

export const setName = (element, text) => element.replaceChildren(...nameNodes(text));

// "GM Name" from a title and a name, either of which may be missing
export const titled = (title, name) => (title && KINDS[title] ? `${title} ${name}` : name);
