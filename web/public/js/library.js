// The Learn page's other tabs: Search (find a game on Lichess), Games database (strong players'
// games by position) and Blog (the Lichess blogs).
import { nameNodes, titled } from './titles.js';
import * as lichess from './lichess.js';
import { Board } from './board.js';
import { parsePgn, variantOf } from './pgn.js';
import { pending } from './store.js';
import { initInsights, showInsights } from './insights.js';
import { initOpenings, showOpenings } from './openings-page.js';
import { Chess } from '/vendor/chess.js';

const $ = id => document.getElementById(id);
const TABS = ['lessons', 'search', 'games', 'openings', 'insights', 'blog'];
let tab = 'lessons';
let board = null;
let line = []; // the moves (UCI) of the position shown in the games database
let blogLoaded = {};

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export function initLibrary() {
  initInsights();
  initOpenings();
  $('search-go').onclick = search;
  for (const id of ['search-player', 'search-vs']) $(id).onkeydown = event => { if (event.key === 'Enter') search(); };
  $('db-back').onclick = () => { line.pop(); loadPosition(); };
  $('db-reset').onclick = () => { line = []; loadPosition(); };
  for (const button of document.querySelectorAll('[data-blog]')) {
    button.onclick = () => { for (const b of document.querySelectorAll('[data-blog]')) b.setAttribute('aria-pressed', b === button); loadBlog(button.dataset.blog); };
  }
}

// Called by the router with what follows "#learn/"
export function showTab(name) {
  tab = TABS.includes(name) ? name : 'lessons';
  for (const link of document.querySelectorAll('#learn-tabs a')) link.setAttribute('aria-selected', String(link.dataset.tab === tab));
  const studying = !$('drill').hidden || !$('lesson').hidden;
  $('lesson-list').hidden = tab !== 'lessons' || studying;
  for (const id of ['search', 'games', 'openings', 'insights', 'blog']) $(`learn-${id}`).hidden = tab !== id;
  if (tab !== 'insights') $('ins-drill').hidden = true;
  else showInsights();
  if (tab === 'openings') showOpenings();
  if (tab === 'games') { board ||= new Board($('db-board'), () => {}); loadPosition(); }
  if (tab === 'blog' && !blogLoaded.official) loadBlog('official');
  return tab === 'lessons';
}

function openReview(record) {
  pending.review = record;
  location.hash = '#review';
}

// ---------- search ----------

const RESULTS = { white: '1-0', black: '0-1' };
const sideName = side => side?.user ? titled(side.user.title, side.user.name) : side?.aiLevel ? `Stockfish ${side.aiLevel}` : 'Anonymous';

function gameRow(game) {
  const button = el('button', { type: 'button', className: 'found-game' });
  const players = el('b');
  players.append(...nameNodes(sideName(game.players.white)), ` (${game.players.white.rating ?? '?'}) – `, ...nameNodes(sideName(game.players.black)), ` (${game.players.black.rating ?? '?'})`);
  const when = new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const info = el('small', { textContent: `${RESULTS[game.winner] ?? (game.status === 'started' ? 'in progress' : '½–½')} · ${game.speed}${game.rated ? '' : ' casual'}${game.variant !== 'standard' ? ' ' + game.variant : ''} · ${game.opening?.name ?? ''} · ${when}`.replace(/ · +·/, ' ·') });
  button.append(players, info);
  button.onclick = () => { location.hash = `#review/lichess/${game.id}`; };
  return button;
}

async function search() {
  const results = $('search-results');
  const message = text => results.replaceChildren(el('p', { className: 'muted', textContent: text }));
  const player = $('search-player').value.trim();
  const vs = $('search-vs').value.trim();
  if (!player) return message('Type a game link or ID, or a player name.');
  message('Searching…');
  try {
    // A link, or an ID: look for that game first. (An 8-letter name could also be a player.)
    const isLink = /lichess\.org\//.test(player);
    const id = isLink || (!vs && /^[A-Za-z0-9]{8,12}$/.test(player)) ? lichess.gameIdFrom(player) : null;
    if (id) {
      try {
        results.replaceChildren(gameRow(await lichess.gameInfo(id)));
        return;
      } catch (error) {
        if (isLink || error.status !== 404) return message(error.status === 404 ? 'Lichess has no game with that link.' : error.message);
      }
    }
    const games = await lichess.searchGames({ player, vs: vs || null, speed: $('search-speed').value || null });
    if (!games.length) return message(vs ? `No games found between ${player} and ${vs}.` : `No games found for ${player}.`);
    results.replaceChildren(el('p', { className: 'muted', textContent: `${games.length} most recent game${games.length === 1 ? '' : 's'}. Click one to review it.` }), ...games.map(gameRow));
  } catch (error) {
    message(error.status === 404 ? 'Lichess does not know that player.' : error.message);
  }
}

// ---------- games database (masters) ----------

function replayLine() {
  const game = new Chess();
  let last = null;
  for (const uci of line) last = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return { game, last };
}

let positionRequest = 0;
async function loadPosition() {
  const request = ++positionRequest;
  const { game, last } = replayLine();
  board.show({ game, orientation: 'w', movable: null, lastMove: last ? { from: last.from, to: last.to } : null });
  $('db-back').disabled = !line.length;
  $('db-reset').disabled = !line.length;
  $('db-line').textContent = line.length ? game.history().map((san, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${san}`).join(' ') : 'Starting position';
  $('db-note').textContent = 'Loading…';
  try {
    const data = await lichess.mastersPosition(line);
    if (request !== positionRequest) return;
    const total = data.white + data.draws + data.black;
    $('db-note').textContent = total ? `${data.opening ? data.opening.name + ' · ' : ''}${total.toLocaleString()} games between strong players` : 'No games reached this position.';
    $('db-moves').replaceChildren(...data.moves.slice(0, 12).map(move => {
      const games = move.white + move.draws + move.black;
      const bar = el('span', { className: 'resultbar' });
      for (const [kind, n] of [['w', move.white], ['d', move.draws], ['b', move.black]]) bar.append(el('i', { className: kind, style: `width:${(100 * n / games).toFixed(1)}%`, title: `${kind === 'w' ? 'White wins' : kind === 'b' ? 'Black wins' : 'Draws'}: ${Math.round(100 * n / games)}%` }));
      const button = el('button', { type: 'button', className: 'db-move' }, el('b', { textContent: move.san }), el('small', { textContent: `${games.toLocaleString()} · avg ${move.averageRating}` }), bar);
      button.onclick = () => { line.push(move.uci); loadPosition(); };
      return button;
    }));
    $('db-games').replaceChildren(...data.topGames.map(game => {
      const button = el('button', { type: 'button', className: 'found-game' },
        el('b', { textContent: `${game.white.name} (${game.white.rating}) – ${game.black.name} (${game.black.rating})` }),
        el('small', { textContent: `${RESULTS[game.winner] ?? '½–½'} · ${game.year}` }));
      button.onclick = () => openMasterGame(game.id, button);
      return button;
    }));
    $('db-games-title').hidden = !data.topGames.length;
  } catch (error) {
    if (request === positionRequest) $('db-note').textContent = error.message;
  }
}

async function openMasterGame(id, button) {
  button.disabled = true;
  try {
    const parsed = parsePgn(await lichess.mastersGame(id));
    const variant = variantOf(parsed.headers);
    if (!parsed.sans.length || !variant) throw new Error('That game could not be read.');
    openReview({ variant, startFen: parsed.headers.FEN || null, sans: parsed.sans, headers: parsed.headers, result: parsed.result, source: 'Lichess masters database' });
  } catch (error) {
    $('db-note').textContent = error.message;
    button.disabled = false;
  }
}

// ---------- blog ----------

const shorten = (text, max) => text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, '')}…`;

// Only the title, date, a short text and the picture are used, never the post's own HTML
export function parseFeed(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return [...doc.getElementsByTagName('entry')].map(entry => {
    const text = tag => entry.getElementsByTagName(tag)[0]?.textContent ?? '';
    const html = new DOMParser().parseFromString(text('content'), 'text/html');
    html.querySelectorAll('p, br, li, h1, h2, h3, div').forEach(node => node.after(' ')); // keep paragraphs apart
    const image = html.querySelector('img')?.getAttribute('src') ?? '';
    const link = [...entry.getElementsByTagName('link')].find(l => l.getAttribute('rel') === 'alternate')?.getAttribute('href') ?? '';
    return {
      title: text('title'), date: text('published'), author: entry.getElementsByTagName('author')[0]?.getElementsByTagName('name')[0]?.textContent ?? '',
      summary: shorten(html.body.textContent.trim().replace(/\s+/g, ' '), 240),
      image: /^https:\/\/image\.lichess\.org\//.test(image) ? image : '',
      link: /^https:\/\/lichess\.org\//.test(link) ? link : '',
    };
  }).filter(post => post.title && post.link);
}

async function loadBlog(source) {
  const list = $('blog-posts');
  list.replaceChildren(el('p', { className: 'muted', textContent: 'Loading…' }));
  try {
    const response = await fetch(`/api/blog/${source}`);
    if (!response.ok) throw new Error('The Lichess blog could not be reached right now.');
    const posts = parseFeed(await response.text());
    blogLoaded[source] = true;
    if (!posts.length) return list.replaceChildren(el('p', { className: 'muted', textContent: 'No posts found.' }));
    list.replaceChildren(...posts.map(post => {
      const card = el('a', { className: 'blog-post', href: post.link, target: '_blank', rel: 'noopener noreferrer' });
      if (post.image) card.append(el('img', { src: post.image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror() { this.remove(); } }));
      card.append(el('div', {}, el('b', { textContent: post.title }),
        el('small', { textContent: `${post.author ? post.author + ' · ' : ''}${new Date(post.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}` }),
        el('p', { textContent: post.summary })));
      return card;
    }));
  } catch (error) {
    list.replaceChildren(el('p', { className: 'feedback bad', textContent: error.message }));
  }
}
