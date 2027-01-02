import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { Chess } from '../dist/vendor/chess.js';

// Exercise the actual app handlers in a DOM. Engine replies are held explicitly
// so a reply can arrive after the user has switched to controlling both colors.
const dom = new JSDOM(await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'), { url: 'https://pion.test/' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;
dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
dom.window.HTMLAnchorElement.prototype.click = function () {};
let exportBlob;
URL.createObjectURL = blob => { exportBlob = blob; return 'blob:pion-test'; };
URL.revokeObjectURL = () => {};
localStorage.setItem('pion-hints-enabled', 'false');
localStorage.setItem('pion-hint-level', '0');
// A level that no longer exists must fall back to a real one.
localStorage.setItem('pion-bot-level', 'wild');
// These checks cover ordinary strength settings, not the weakened top side.
localStorage.setItem('pion-favor-bottom', 'false');
// An old saved game must now face a maximum-strength bot as well.
localStorage.setItem('pion-session-v1', JSON.stringify({ fen: new Chess().fen(), pgn: '', human: 'w', skill: 0 }));
const requests = [], requestedSkills = [];
// The engine applies the level itself, so the level is read from the app's request.
const { Engine } = await import('../dist/engine.js');
const search = Engine.prototype.search;
Engine.prototype.search = function (fen, options = {}) { requestedSkills.push(options.skill ?? 20); return search.call(this, fen, options); };
const workers = [];
globalThis.Worker = class {
  constructor(url) { workers.push(String(url).match(/vendor\/(\w+)\/worker/)[1]); }
  postMessage(command) {
    if (command === 'uci') queueMicrotask(() => this.onmessage?.({ data: 'uciok' }));
    else if (command === 'isready') queueMicrotask(() => this.onmessage?.({ data: 'readyok' }));
    else if (command.startsWith('setoption name MultiPV value ')) this.multiPV = Number(command.split(' ').at(-1));
    else if (command.startsWith('position fen ')) {
      this.positionCommand = command;
      const [initial, played] = command.slice(13).split(' moves ');
      const board = new Chess(initial);
      for (const uci of played?.split(' ') || []) board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});
      this.fen = board.fen();
    }
    else if (command.startsWith('go ')) {
      const request = {
        fen: this.fen, positionCommand: this.positionCommand, skill: requestedSkills.shift(), multiPV: this.multiPV, command, done: false,
        reply: uci => {
          request.done = true;
          this.onmessage({ data: `info depth 12 score cp 20 pv ${uci}` });
          this.onmessage({ data: `bestmove ${uci}` });
        },
      };
      requests.push(request);
    }
  }
  terminate() {}
};
const $ = id => document.getElementById(id);
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
const change = (id, value) => { $(id).value = value; $(id).dispatchEvent(new dom.window.Event('change', { bubbles: true })); };
const move = (from, to) => {
  document.querySelector(`[data-square="${from}"]`).click();
  document.querySelector(`[data-square="${to}"]`).click();
};
const start = mode => {
  document.querySelector('.new-trigger').click();
  change('newMode', mode); $('difficulty').value = '0'; $('color').value = 'w';
  $('newForm').dispatchEvent(new dom.window.SubmitEvent('submit', { submitter: $('startBtn'), bubbles: true, cancelable: true }));
  $('newDialog').close();
};
const saved = () => JSON.parse(localStorage.getItem('pion-session-v1'));
const pending = () => requests.find(request => !request.done);

await import('../dist/app.js');
await flush();
assert.equal($('botLevel').textContent, 'Maksimal');
assert.equal($('hintLevel').value, '0');

start('manual');
await flush();
move('e7', 'e5');
assert.equal($('moveCount').textContent, '0 langkah', 'the other side cannot move out of turn');
move('e2', 'e4'); move('e7', 'e5');
await flush();
assert.equal($('moveCount').textContent, '2 langkah');
assert.equal(requests.length, 0, 'manual mode must not request any automatic opponent moves');
$('undoBtn').click();
assert.equal($('moveCount').textContent, '1 langkah', 'manual undo removes exactly one ply');
assert.equal(saved().playMode, 'manual');
console.log('PASS: both colors can be moved manually in legal turn order, without automatic bot moves; undo removes one move.');

$('hintToggle').click();
await flush();
assert.equal(pending().skill, 0);
assert.ok(pending().multiPV >= 5);
assert.match(pending().positionCommand, / moves e2e4$/);
pending().reply('e7e5');
await flush();
assert.match($('hintStatus').textContent, /hitam/);
assert.equal($('hintArrow').hasAttribute('hidden'), false);
assert.equal($('moveCount').textContent, '1 langkah', 'a recommendation must not make the move');
assert.ok($('hintReason').textContent);
change('hintStyle','objective');
await flush();
assert.ok(pending().multiPV >= 10);
pending().reply('e7e5');
await flush();
assert.match($('hintReason').textContent,/prioritas evaluasi/);
assert.equal(localStorage.getItem('pion-hint-style'),'objective');
change('hintLevel','20');
await flush();
assert.equal(pending().multiPV,1);
pending().reply('e7e5');
await flush();
change('hintLevel','0');
await flush();
pending().reply('e7e5');
await flush();
$('hintToggle').click();
assert.equal($('hintArrow').hasAttribute('hidden'), true);
console.log('PASS: manual mode recommends a move for the side to move at the selected recommendation level.');

const beforeImportRequests = requests.length;
$('importText').value = '7k/8/8/8/8/8/p7/7K b - - 0 1';
$('confirmImport').click();
move('a2', 'a1');
assert.equal($('promotionChoices').querySelectorAll('img').length, 4);
for (const img of $('promotionChoices').querySelectorAll('img')) assert.match(img.getAttribute('src'), /pieces\/b/);
$('promotionChoices').querySelector('[aria-label="benteng"]').click();
assert.equal(new Chess(saved().fen).get('a1').type, 'r');
assert.equal(requests.length, beforeImportRequests);
console.log('PASS: FEN import and black promotion work while controlling both colors.');

start('bot');
move('e2', 'e4');
await flush();
assert.equal(pending().skill, 20);
assert.match(pending().positionCommand, / moves e2e4$/);
assert.match(pending().command, /depth 20 movetime 1200/);
assert.equal($('hintLevel').value, '0', 'casual recommendations must not reduce the opponent strength');
pending().reply('e7e5');
await flush();
assert.equal($('moveCount').textContent, '2 langkah');
console.log('PASS: bot always requests maximum strength even with Santai recommendations selected.');

move('g1', 'f3');
await flush();
const previousBotReply = pending();
change('playMode', 'manual');
move('b8', 'c6');
assert.equal($('moveCount').textContent, '4 langkah');
previousBotReply.reply('d7d5');
await flush();
assert.equal($('moveCount').textContent, '4 langkah', 'a late bot reply must not change a manual-mode game');
assert.equal(new Chess(saved().fen).get('c6').type, 'n');
assert.equal(new Chess(saved().fen).get('d7').type, 'p');
assert.equal(saved().playMode, 'manual');
console.log('PASS: switching modes during engine search ignores the old bot reply and preserves the manually played position.');

const reviewStart = requests.length;
$('analyzeBtn').click(); $('confirmAnalyze').click();
for (let i = 0; i < 15; i++) {
  await flush();
  const request = pending();
  if (!request) break;
  const candidate = new Chess(request.fen).moves({ verbose: true })[0];
  request.reply(candidate.from + candidate.to + (candidate.promotion || ''));
}
await flush();
assert.match($('analysisStatus').textContent, /4 langkah ditinjau/);
assert.doesNotMatch(requests[reviewStart].positionCommand, / moves /);
assert.match(requests.at(-1).positionCommand, / moves e2e4 e7e5 g1f3 b8c6$/);
assert.equal($('humanAccuracyLabel').textContent, 'PUTIH');
assert.equal($('botAccuracyLabel').textContent, 'HITAM');
$('exportBtn').click();
const pgn = await exportBlob.text();
assert.match(pgn, /\[White "Pemain Putih"\]/);
assert.match(pgn, /\[Black "Pemain Hitam"\]/);
assert.doesNotMatch(pgn, /\[(White|Black) "[^"]*Reckless/);
assert.match(pgn, /\[Date "\d{4}\.\d\d\.\d\d"\]/);
assert.match(pgn, /\[%eval -?\d/, "a reviewed game carries its evaluations");
console.log('PASS: manual analysis reports White/Black accuracy and exported PGN labels both sides as player controlled.');
start('manual');
for (const [from,to] of [['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8'],['g1','f3'],['g8','f6'],['f3','g1'],['f6','g8']]) move(from,to);
assert.match($('resultTitle').textContent, /pengulangan posisi/);
assert.match($('resultReason').textContent, /tiga kali/);
for (let i = 0; i < 15; i++) {
  await flush();
  const request = pending();
  if (!request) break;
  const candidate = new Chess(request.fen).moves({verbose:true})[0];
  request.reply(candidate.from + candidate.to + (candidate.promotion || ''));
}
await flush();
assert.match($('analysisStatus').textContent, /8 langkah ditinjau/);
assert.equal(saved().analysis.evaluations.at(-1).white, 0, 'post-game review must preserve the repetition draw');
console.log('PASS: bot, coach and review receive move histories; a threefold draw is explained and scored as drawn.');

document.querySelector('.new-trigger').click();
change('newMode', 'bot');
$('botDifficulty').value = '0';
$('difficulty').value = '0';
$('color').value = 'w';
$('newForm').dispatchEvent(new dom.window.SubmitEvent('submit', { submitter: $('startBtn'), bubbles: true, cancelable: true }));
$('newDialog').close();
await flush();
assert.equal($('botLevel').textContent, 'Santai');
assert.equal($('botLevelSelect').value, '0');
move('e2', 'e4');
await flush();
assert.equal(pending().skill, 0);
assert.ok(pending().multiPV >= 10);
assert.match(pending().command, /depth 12 movetime 350/);
pending().reply('e7e5');
await flush();
assert.equal($('moveCount').textContent, '2 langkah');
change('botLevelSelect', '20');
assert.equal($('botLevel').textContent, 'Maksimal');
change('botLevelSelect', 'adaptive');
assert.equal($('botLevel').textContent, 'Adaptif');
change('hintLevel', 'adaptive');
assert.equal($('hintLevel').value, 'adaptive');
console.log('PASS: bot level selector supports Santai through Maksimal and Adaptive independently.');

// Drag-and-drop piece movement check (White plays d2 -> d4 by dragging).
$('board').getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 });
const d2Button = document.querySelector('[data-square="d2"]');
d2Button.getBoundingClientRect = () => ({ left: 150, top: 300, right: 200, bottom: 350, width: 50, height: 50 });
const pointerEvent = (type, clientX, clientY) => {
  const ev = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
  ev.pointerId = 1;
  return ev;
};
d2Button.dispatchEvent(pointerEvent('pointerdown', 175, 325));
dom.window.dispatchEvent(pointerEvent('pointermove', 175, 225));
assert.ok(document.querySelector('.drag-piece'), 'dragging beyond threshold shows floating piece');
dom.window.dispatchEvent(pointerEvent('pointerup', 175, 225));
assert.equal(document.querySelector('.drag-piece'), null, 'dropping cleans up floating piece');
assert.equal(new Chess(saved().fen).get('d4').type, 'p', 'drag-and-drop moved d2 pawn to d4');
await flush();
pending().reply('d7d5');
await flush();
console.log('PASS: drag-and-drop moves legal pieces cleanly.');

// Settings take effect at once and survive damaged storage.
const { Settings, DEFAULTS, resetPreferences } = await import('../dist/settings.js');
const toggle = (id, value) => { $(id).checked = value; $(id).dispatchEvent(new dom.window.Event('change')); };
$('settingsBtn').click();
assert.ok($('settingsDialog').hasAttribute('open'));
assert.equal($('appSettings').hidden, true, 'update settings belong to the Windows app');
// The engine is chosen here, and only here.
const { ENGINES } = await import('../dist/engines.js');
const radios = [...document.querySelectorAll('[name=engine]')];
assert.deepEqual(radios.map(radio => radio.value), Object.keys(ENGINES));
assert.equal(document.querySelector('.header [name=engine], .header [data-engine]'), null);
assert.equal(radios.find(radio => radio.checked).value, 'reckless');
assert.equal(document.querySelectorAll('option[value="wild"]').length, 0);
const pick = async name => { const radio = radios.find(item => item.value === name); assert.equal(radio.disabled, false); radio.checked = true; radio.dispatchEvent(new dom.window.Event('change')); await flush(); };
// A second choice while the first is still loading wins.
radios.find(item => item.value === 'lc0').onchange(); await pick('stockfish');
assert.equal(workers.at(-1), 'stockfish');
assert.equal(localStorage.getItem('pion-engine'), 'stockfish');
assert.equal($('topPlayerName').textContent, 'Stockfish');
assert.match($('engineStatus').textContent, /Stockfish siap/);
// Automatic: Reckless first, then the others; leaving it stops the whole crew.
await pick('auto');
for (let i = 0; i < 6; i++) await flush();
assert.deepEqual(workers.slice(-5), ['reckless', 'obsidian', 'plentychess', 'stockfish', 'lc0']);
assert.equal($('topPlayerName').textContent, 'Otomatis');
assert.match($('engineStatus').textContent, /5 engine/);
const { PlayEngine, crewFor, pickEngine } = await import('../dist/auto-engine.js');
assert.deepEqual(crewFor({ userAgent: 'iPhone Mobile' }), ['obsidian', 'lc0'], 'phones only load the light ones');
const crewNames = ['reckless', 'obsidian', 'plentychess', 'stockfish', 'lc0'], opening = new Chess().fen();
const share = options => { const seen = {}; for (let i = 0; i < 500; i++) { const name = pickEngine(crewNames, { fen: opening, rng: () => (i + 0.5) / 500, ...options }); seen[name] = (seen[name] || 0) + 1; } return seen; };
assert.equal(Object.keys(share({})).length, 5, 'every engine gets turns');
assert.ok(share({ last: 'obsidian' }).obsidian < 40, 'rarely twice in a row');
assert.ok(share({ rival: { mean: 92, count: 9 } }).stockfish > share({ rival: { mean: 70, count: 9 } }).stockfish, 'accurate opponents meet stronger engines');
assert.equal(share({ full: true }).lc0, undefined);
const auto = new PlayEngine('auto'); await auto.init(); for (let i = 0; i < 6; i++) await flush();
const first = auto.turn({ fen: opening, moves: [] });
assert.equal(auto.turn({ fen: opening, moves: [] }), first, 'one position keeps its engine');
assert.equal(auto.crew.get('lc0').guard(), auto.lead);
const { withIdeas } = await import('../dist/auto-engine.js');
const moveOf = (move, cp) => ({ move, cp, mate: null });
const leela = withIdeas({ search: async () => ({ bestmove: 'a2a3', candidates: [moveOf('a2a3', 90), moveOf('g1f3', 10)] }) }, { name: 'reckless', search: async () => ({ bestmove: 'e2e4', cp: 30, candidates: [moveOf('e2e4', 30), moveOf('g1f3', 20), moveOf('d2d4', 15), moveOf('a2a3', -80)] }) });
const leelaRes = await leela.search(opening, { multiPV: 40 });
assert.deepEqual(leelaRes.candidates.map(({ move, cp }) => [move, cp]), [['e2e4', 30], ['g1f3', 20], ['a2a3', -80]], 'her ideas carry the lead scores');
assert.equal(leelaRes.candidates.find(c => c.move === 'a2a3').leelaRank, 0, 'withIdeas keeps Leela intuition rank');
assert.equal(leelaRes.candidates.find(c => c.move === 'g1f3').leelaRank, 1);
const lc0Hybrid = new PlayEngine('lc0'); await lc0Hybrid.init(); await flush();
assert.equal(lc0Hybrid.paired?.name, 'reckless', 'direct lc0 pairs Reckless in the background');
assert.equal(lc0Hybrid.scale, 'reckless');
assert.equal(lc0Hybrid.guard(), lc0Hybrid.paired);
lc0Hybrid.use('obsidian');
assert.equal(lc0Hybrid.paired, null, 'leaving lc0 cleans up paired lead engine');
auto.use('obsidian'); assert.equal(auto.turn({ fen: opening }), auto);
// Heaven: everyone proposes, the calculating engines judge, Leela's numbers never count.
const { holdCouncil } = await import('../dist/council.js');
const e4 = new Chess(); e4.move('e4'); const d4 = new Chess(); d4.move('d4');
const thinker = (name, bestmove, e4Reply, d4Reply) => ({ name, search: async fen => (fen === opening ? { bestmove, cp: 30, mate: null, depth: 20 } : { bestmove: 'g8f6', cp: fen === e4.fen() ? e4Reply : d4Reply, mate: null, depth: 20 }) });
const divided = await holdCouncil([thinker('reckless', 'd2d4', -40, -10), thinker('stockfish', 'd2d4', -45, -15), thinker('lc0', 'e2e4', 900, -900)], opening);
assert.equal(divided.uci, 'e2e4', 'the better move wins even with fewer votes');
assert.deepEqual([divided.council, divided.loss], [3, 0]);
assert.ok(divided.cp === 40 || divided.cp === 45);
const broken = { name: 'obsidian', search: async () => { throw new Error('x'); } };
assert.match((await holdCouncil([broken, thinker('reckless', 'd2d4', 0, 0), thinker('stockfish', 'd2d4', 0, 0)], opening)).reason, /Semua 2 engine sepakat/);
const killer = { name: 'plentychess', search: async () => ({ bestmove: 'g1f3', cp: 100000, mate: 5, depth: 20 }) };
assert.equal((await holdCouncil([thinker('reckless', 'd2d4', 0, 0), killer], opening)).uci, 'g1f3', 'one proven mate is enough');
const plan = new Map(), mateIn = (name, bestmove, mate, pv) => ({ name, search: async () => ({ bestmove, cp: 100000, mate, depth: 20, pv }) });
assert.equal((await holdCouncil([mateIn('reckless', 'd2d4', 6, 'd2d4 d7d5'), mateIn('stockfish', 'e2e4', 3, 'e2e4 e7e5 f1c4 a7a6 d1h5')], opening, { plan })).uci, 'e2e4', 'the shortest mate is played');
const later = new Chess(); later.move('e4'); later.move('e5');
const kept = await holdCouncil([mateIn('reckless', 'g1f3', 8, 'g1f3 a7a6')], later.fen(), { initialFen: opening, moves: ['e2e4', 'e7e5'], plan });
assert.deepEqual([kept.uci, kept.mate], ['f1c4', 2], 'a mate never gets longer when the opponent follows it');
console.log('PASS: the automatic choice loads the crew, follows the opponent and rotates.');
await pick('reckless');
change('hintLevel', 'heaven'); await flush();
assert.equal($('hintStyle').value, 'god');
assert.equal($('hintStyle').disabled, true);
change('hintLevel', '0'); await flush();
assert.equal($('hintStyle').disabled, false);
if (radios.find(radio => radio.checked).value !== 'reckless') await pick('reckless');
toggle('setSound', true);
assert.equal($('soundBtn').getAttribute('aria-pressed'), 'true');
assert.equal($('setVolume').disabled, false);
$('soundBtn').click();
assert.equal(JSON.parse(localStorage.getItem('pion-settings')).sound, false);
toggle('setShowMoves', false);
$('confirmImport').onclick && ($('importText').value = '7k/8/8/8/8/8/p7/7K b - - 0 1', $('confirmImport').click());
document.querySelector('[data-square="a2"]').click();
assert.equal(document.querySelectorAll('.dot').length, 0);
document.querySelector('[data-square="a2"]').click();
toggle('setShowMoves', true);
document.querySelector('[data-square="a2"]').click();
assert.ok(document.querySelectorAll('.dot').length > 0);
document.querySelector('[data-square="a2"]').click();
toggle('setAutoQueen', true);
change('playMode', 'manual');
move('a2', 'a1');
assert.equal(new Chess(saved().fen).get('a1').type, 'q', 'promotion without a question');
localStorage.setItem('pion-settings', '{"volume":"loud","sound":7,"celebrate":false}');
const repaired = new Settings(localStorage);
assert.deepEqual([repaired.volume, repaired.sound, repaired.celebrate], [DEFAULTS.volume, DEFAULTS.sound, false]);
$('resetSettings').click();
assert.ok(localStorage.getItem('pion-settings'), 'one click does not reset');
const session = localStorage.getItem('pion-session-v1');
resetPreferences(localStorage);
assert.equal(localStorage.getItem('pion-settings'), null);
assert.equal(localStorage.getItem('pion-session-v1'), session, 'the game stays');
console.log('PASS: settings apply at once, repair damaged values and reset without touching the game.');
await flush();

// One press plays the advised move, promotion included, and only for the
// position on the board.
change('playMode', 'manual');
if ($('hintToggle').getAttribute('aria-pressed') !== 'true') $('hintToggle').click();
change('hintLevel', '20');
$('importText').value = '7k/P7/8/8/8/8/8/K7 w - - 0 1'; $('confirmImport').click();
await flush();
assert.equal($('playHintBtn').disabled, true, 'nothing to play while the coach thinks');
$('playHintBtn').click();
assert.equal(new Chess(saved().fen).turn(), 'w');
for (let i = 0; i < 5 && $('playHintBtn').disabled; i++) { pending()?.reply('a7a8q'); await flush(); }
assert.equal($('playHintBtn').disabled, false);
$('playHintBtn').click();
assert.equal(new Chess(saved().fen).get('a8').type, 'q', 'the advised move is played');
$('playHintBtn').click();
assert.equal(new Chess(saved().fen).turn(), 'b', 'a second press does not play again');
console.log('PASS: one button plays the advised move.');
$('hintToggle').click();
await flush();
dom.window.close();
