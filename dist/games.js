import { Chess } from './vendor/chess.js';

// A finished game as PGN: complete headers, and after a review the evaluation of
// every move in the notation Lichess and other programs read.
const clean = text => String(text ?? '').replace(/[\r\n"\\]/g, ' ').slice(0, 80);
// The review does not keep the length of a mate, so a won position is a large number.
const evalText = white => Math.max(-99.9, Math.min(99.9, white / 100)).toFixed(2);

export function resultOf(game) {
  if (game.isCheckmate()) return game.turn() === 'w' ? '0-1' : '1-0';
  return game.isDraw() ? '1/2-1/2' : '*';
}

export function buildPgn(source, { white, black, date = new Date(), analysis = null, setup = '' } = {}) {
  const moves = source.history({ verbose: true }), start = moves[0]?.before ?? source.fen();
  const game = new Chess(start);
  const day = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}`;
  const tags = { Event: 'Crescendo Training', Site: 'Crescendo', Date: day, Round: '-', White: clean(white), Black: clean(black), Result: resultOf(source) };
  if (setup) tags.Annotator = clean(setup);
  for (const [name, value] of Object.entries(tags)) game.setHeader(name, value);
  const reviewed = analysis?.evaluations?.length === moves.length + 1;
  moves.forEach((move, index) => {
    game.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (reviewed && !game.isCheckmate()) game.setComment(`[%eval ${evalText(analysis.evaluations[index + 1].white)}]`);
  });
  return game.pgn({ maxWidth: 80 }).trim() + '\n';
}

export function fileName({ white, black, date = new Date(), result = '*' }) {
  const two = value => String(value).padStart(2, '0');
  const word = text => clean(text).normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'Pemain';
  const score = { '1-0': '1-0', '0-1': '0-1', '1/2-1/2': 'remis' }[result] ?? 'belum-selesai';
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}_${word(white)}-vs-${word(black)}_${score}.pgn`;
}
