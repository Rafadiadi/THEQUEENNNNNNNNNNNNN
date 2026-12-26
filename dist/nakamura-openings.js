import { Chess } from './vendor/chess.js';

// Illustrative motifs from public repertoire samples and annotated games.
// They are preferences among engine candidates, never forced book moves.
const lines = [
  { side:'w', name:'Réti–Larsen', san:'Nf3 d5 b3 Nf6 Bb2 e6 e3' },
  { side:'w', name:'Catalan', san:'d4 Nf6 c4 e6 Nf3 d5 g3 Be7 Bg2 O-O O-O' },
  { side:'w', name:'Ruy López', san:'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O' },
  { side:'w', name:'Open Sicilian', san:'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Nc3 b5 Bd3 Bb7 O-O' },
  { side:'b', name:'Berlin', san:'e4 e5 Nf3 Nc6 Bb5 Nf6' },
  { side:'b', name:'King’s Indian', san:'d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5' },
  { side:'b', name:'Modern', san:'e4 g6 d4 Bg7 Nc3 d6' },
];
const key = board => board.fen().split(' ').slice(0,4).join(' ');
const motifs = new Map();
for (const line of lines) {
  const board = new Chess();
  for (const san of line.san.split(' ')) {
    const position=key(board), turn=board.turn(), move=board.move(san);
    if (turn!==line.side) continue;
    if (!motifs.has(position)) motifs.set(position,new Map());
    motifs.get(position).set(move.from+move.to+(move.promotion||''),line.name);
  }
}
export function openingMotif(board,uci) { return motifs.get(key(board))?.get(uci) || null; }
