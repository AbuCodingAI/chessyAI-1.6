// A stand-in for Lichess, for trying the Live and Review pages without an
// account or a connection. It follows the documented sign-in (OAuth with PKCE)
// and Board API, and plays a random-moving opponent.
//
//   node test/mock-lichess.mjs [port]      then, in the browser console on this
//   site (only works on localhost):        localStorage.lichessHost = 'http://127.0.0.1:4010'
import crypto from 'node:crypto';
import http from 'node:http';
import { Chess } from 'chess.js';
import { VariantGame } from '../public/js/variants/rules.js';

const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Origin, Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'OPTIONS, GET, POST, PUT, DELETE',
};
const base64url = buffer => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const VARIANT_KEYS = { standard: 'standard', antichess: 'antichess', crazyhouse: 'crazyhouse', threeCheck: 'threeCheck' };
const OURS = { threeCheck: 'threecheck' };

// A short game for the TV feed and the review page
const TV_MOVES = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Nc3 Nxe4 O-O Bxc3 d5 Bf6 Re1 Ne7 Rxe4 d6'.split(' ');
const tvFens = (() => {
  const game = new Chess();
  return TV_MOVES.map(san => { const m = game.move(san); return { fen: game.fen(), lm: m.from + m.to }; });
})();

export function startMock(port = 4010) {
  const state = { codes: new Map(), tokens: new Set(), revoked: 0, seeks: 0, cancelledSeeks: 0, games: new Map(), events: null, log: [] };

  const readBody = request => new Promise(resolve => {
    let text = '';
    request.on('data', chunk => { text += chunk; });
    request.on('end', () => resolve(new URLSearchParams(text)));
  });
  const send = (response, status, body, type = 'application/json') => {
    response.writeHead(status, { ...CORS, 'Content-Type': type });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const line = (response, object) => response.write(JSON.stringify(object) + '\n');
  const authorised = request => state.tokens.has((request.headers.authorization || '').replace('Bearer ', ''));

  function newGame(variant, myColor) {
    const id = `Mock${String(state.games.size + 1).padStart(4, '0')}`;
    const game = {
      id, variant, myColor, ucis: [], status: 'started', winner: null, opponentDraw: false, streams: new Set(),
      board: variant === 'standard' ? new Chess() : new VariantGame(OURS[variant] ?? variant), wtime: 300000, btime: 300000,
    };
    state.games.set(id, game);
    return game;
  }

  const stateLine = game => ({
    type: 'gameState', moves: game.ucis.join(' '), wtime: game.wtime, btime: game.btime, winc: 0, binc: 0, status: game.status,
    ...(game.winner ? { winner: game.winner } : {}),
    ...(game.opponentDraw ? { [game.myColor === 'white' ? 'bdraw' : 'wdraw']: true } : {}),
  });
  const push = game => { for (const stream of game.streams) line(stream, stateLine(game)); };

  const turn = game => game.board.turn();
  const legalUcis = game => game.variant === 'standard' ?
    game.board.moves({ verbose: true }).map(m => m.lan) : game.board.moves().map(m => m.lan);

  function play(game, uci) {
    if (game.variant === 'standard') game.board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    else if (uci[1] === '@') game.board.move({ from: `@${uci[0].toLowerCase()}`, to: uci.slice(2) });
    else game.board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    game.ucis.push(uci);
    game.wtime -= 1500;
    game.btime -= 1500;
    const over = game.variant === 'standard' ?
      (game.board.isCheckmate() ? { winner: turn(game) === 'w' ? 'black' : 'white', status: 'mate' } :
        game.board.isGameOver() ? { winner: null, status: 'draw' } : null) :
      (() => { const o = game.board.outcome(); return o ? { winner: o.winner === 'w' ? 'white' : o.winner === 'b' ? 'black' : null, status: o.winner ? 'variantEnd' : 'draw' } : null; })();
    if (over) Object.assign(game, over);
  }

  function opponentMove(game) {
    if (game.status !== 'started') return;
    const mine = game.myColor === 'white' ? 'w' : 'b';
    if (turn(game) === mine) return;
    const options = legalUcis(game);
    if (!options.length) return;
    play(game, options[Math.floor(Math.random() * options.length)]);
    // after a few moves, the opponent offers a draw once
    if (game.ucis.length === 6 && !game.offered) { game.offered = true; game.opponentDraw = true; }
    push(game);
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    const path = url.pathname;
    if (request.method === 'OPTIONS') { response.writeHead(204, { ...CORS, 'Access-Control-Max-Age': 86400 }); return response.end(); }
    state.log.push(`${request.method} ${path}`);

    if (path === '/oauth') {
      const q = url.searchParams;
      if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') ||
          !q.get('redirect_uri') || !q.get('client_id') || q.get('scope') !== 'board:play') return send(response, 400, 'bad request', 'text/plain');
      const code = `mock-${crypto.randomUUID()}`;
      state.codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), client: q.get('client_id') });
      response.writeHead(302, { Location: `${q.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(q.get('state'))}` });
      return response.end();
    }
    if (path === '/api/token' && request.method === 'POST') {
      const form = await readBody(request);
      const entry = state.codes.get(form.get('code'));
      state.codes.delete(form.get('code'));
      const good = entry && entry.redirect === form.get('redirect_uri') && entry.client === form.get('client_id') &&
        base64url(crypto.createHash('sha256').update(form.get('code_verifier') || '').digest()) === entry.challenge;
      if (!good) return send(response, 400, { error: 'invalid_grant', error_description: 'bad code or verifier' });
      const token = `lip_${crypto.randomUUID()}`;
      state.tokens.add(token);
      return send(response, 200, { token_type: 'Bearer', access_token: token, expires_in: 31536000 });
    }
    if (path === '/api/token' && request.method === 'DELETE') {
      state.tokens.delete((request.headers.authorization || '').replace('Bearer ', ''));
      state.revoked++;
      return send(response, 204, '');
    }

    // ----- public -----
    if (path === '/api/tv/channels') {
      return send(response, 200, { best: { user: { name: 'TopPlayer' }, rating: 2800, gameId: 'MockTv01' }, blitz: { user: { name: 'BlitzFan' }, rating: 2500, gameId: 'MockTv01' }, antichess: { user: { name: 'Anti' }, rating: 2200, gameId: 'MockTv02' } });
    }
    if (/^\/api\/tv\/(.+\/)?feed$/.test(path) || /^\/api\/stream\/game\/\w{8}$/.test(path)) {
      const feed = path.includes('/tv/');
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/x-ndjson' });
      if (feed) line(response, { t: 'featured', d: { id: 'MockTv01', orientation: 'white', players: [{ color: 'white', user: { name: 'TopPlayer', title: 'GM' }, rating: 2800 }, { color: 'black', user: { name: 'Rival' }, rating: 2750 }], fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' } });
      else line(response, { id: path.slice(-8), players: { white: { user: { name: 'TopPlayer', title: 'GM' }, rating: 2800 }, black: { user: { name: 'Rival' }, rating: 2750 } }, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', status: 'started' });
      let i = 0;
      const timer = setInterval(() => {
        const { fen, lm } = tvFens[i % tvFens.length];
        line(response, feed ? { t: 'fen', d: { fen, lm, wc: 180 - i, bc: 178 - i } } : { fen, lm, wc: 180 - i, bc: 178 - i });
        i++;
      }, 400);
      response.on('close', () => clearInterval(timer));
      return;
    }
    if (/^\/api\/user\/\w+$/.test(path)) return send(response, 200, { username: path.split('/').pop(), playing: 'https://lichess.org/MockTv01/white' });
    if (/^\/api\/games\/user\/\w+$/.test(path)) {
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/x-ndjson' });
      line(response, { id: 'MockTv01', variant: 'standard', speed: 'blitz', status: 'resign', winner: 'white', players: { white: { user: { name: 'TopPlayer' }, rating: 2800 }, black: { user: { name: 'Rival' }, rating: 2750 } }, opening: { name: 'Italian Game' } });
      line(response, { id: 'MockHrd01', variant: 'horde', speed: 'blitz', status: 'mate', winner: 'black', players: { white: { user: { name: 'TopPlayer' }, rating: 2800 }, black: { user: { name: 'Rival' }, rating: 2750 } } });
      return response.end();
    }
    if (/^\/game\/export\/\w{8}$/.test(path)) {
      const id = path.slice(-8);
      if (id === 'MockNone') return send(response, 404, { error: 'Not found' });
      return send(response, 200, { id, variant: 'standard', speed: 'blitz', rated: true, status: 'resign', winner: 'white', createdAt: 1700000000000, moves: TV_MOVES.join(' '), players: { white: { user: { name: 'TopPlayer' }, rating: 2800 }, black: { user: { name: 'Rival' }, rating: 2750 } }, opening: { name: 'Italian Game', eco: 'C54' } });
    }

    // ----- signed in -----
    if (!authorised(request)) return send(response, 401, { error: 'No such token' });
    if (path === '/api/account') return send(response, 200, { id: 'tester', username: 'Tester' });
    if (path === '/api/stream/event') {
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/x-ndjson' });
      state.events = response;
      response.on('close', () => { if (state.events === response) state.events = null; });
      return;
    }
    if (path === '/api/board/seek' && request.method === 'POST') {
      const form = await readBody(request);
      const variant = VARIANT_KEYS[form.get('variant')] ?? 'standard';
      state.seeks++;
      state.lastSeek = Object.fromEntries(form);
      // as Lichess does: random opponents from outside apps only for rapid and slower
      if (Number(form.get('time')) * 60 + 40 * Number(form.get('increment')) < 480) {
        response.writeHead(400, { ...CORS, 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { global: ['Invalid time control'] } }));
        return;
      }
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/x-ndjson' });
      let waiting = true;
      const timer = setTimeout(() => {
        waiting = false;
        const color = form.get('color') === 'black' ? 'black' : form.get('color') === 'white' ? 'white' : 'white';
        const game = newGame(variant, color);
        state.events?.write(JSON.stringify({ type: 'gameStart', game: { gameId: game.id, fullId: `${game.id}abcd`, color, variant: { key: variant }, opponent: { username: 'MockBot', rating: 1500 } } }) + '\n');
        response.end();
      }, 1200);
      response.on('close', () => { if (waiting) { clearTimeout(timer); state.cancelledSeeks++; } });
      return;
    }
    let match = /^\/api\/board\/game\/stream\/(\w{8})$/.exec(path);
    if (match) {
      const game = state.games.get(match[1]);
      if (!game) return send(response, 404, { error: 'Not found' });
      response.writeHead(200, { ...CORS, 'Content-Type': 'application/x-ndjson' });
      const player = (name, rating) => ({ id: name.toLowerCase(), name, rating, provisional: false });
      const me = player('Tester', 1500), bot = player('MockBot', 1500);
      line(response, { type: 'gameFull', id: game.id, variant: { key: game.variant, name: game.variant }, speed: 'blitz', perf: { name: 'Blitz' }, rated: false, createdAt: Date.now(), white: game.myColor === 'white' ? me : bot, black: game.myColor === 'white' ? bot : me, initialFen: 'startpos', clock: { initial: 300000, increment: 0 }, state: stateLine(game) });
      game.streams.add(response);
      response.on('close', () => game.streams.delete(response));
      if (game.myColor === 'black' && !game.ucis.length) setTimeout(() => opponentMove(game), 600);
      return;
    }
    match = /^\/api\/board\/game\/(\w{8})\/(move|resign|abort|draw)(?:\/([^/]+))?$/.exec(path);
    if (match && request.method === 'POST') {
      const game = state.games.get(match[1]);
      if (!game) return send(response, 404, { error: 'Not found' });
      const [, , action, argument] = match;
      if (game.status !== 'started') return send(response, 400, { error: 'Game is over' });
      const mine = game.myColor === 'white' ? 'w' : 'b';
      if (action === 'move') {
        const uci = decodeURIComponent(argument);
        if (turn(game) !== mine) return send(response, 400, { error: 'Not your turn' });
        if (!legalUcis(game).includes(uci)) return send(response, 400, { error: `Piece on ${uci.slice(0, 2)} cannot move to ${uci.slice(2, 4)}` });
        game.opponentDraw = false;
        play(game, uci);
        push(game);
        send(response, 200, { ok: true });
        if (game.status === 'started') setTimeout(() => opponentMove(game), 350);
        return;
      }
      if (action === 'resign') { game.status = 'resign'; game.winner = game.myColor === 'white' ? 'black' : 'white'; }
      else if (action === 'abort') game.status = 'aborted';
      else if (action === 'draw') {
        if (argument === 'yes' && game.opponentDraw) game.status = 'draw';
        else { game.opponentDraw = false; state.drawAnswer = argument; }
      }
      send(response, 200, { ok: true });
      push(game);
      return;
    }
    send(response, 404, { error: 'Not found' });
  });

  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${port}`, state, dropGameStreams() { for (const g of state.games.values()) for (const r of [...g.streams]) r.end(); },
    close: () => { server.closeAllConnections?.(); server.close(); },
  })));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const mock = await startMock(Number(process.argv[2]) || 4010);
  console.log(`Stand-in Lichess at ${mock.url}`);
}
