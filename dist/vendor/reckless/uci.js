// Speaks the subset of UCI that engine.js needs, on top of the Reckless WASM build.
import init, { Engine } from './reckless.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export async function createReckless(wasm, send) {
  await init({ module_or_path: wasm });
  const engine = new Engine();
  let multiPV = 1;
  return line => {
    const [command, ...args] = line.trim().split(/\s+/);
    if (command === 'uci') { send('id name Reckless'); send('uciok'); }
    else if (command === 'isready') send('readyok');
    else if (command === 'ucinewgame') engine.reset();
    else if (command === 'setoption') {
      if (args[1] === 'MultiPV') multiPV = Math.max(1, Number(args[3]) || 1);
    } else if (command === 'position') {
      const at = args.indexOf('moves');
      const moves = at < 0 ? [] : args.slice(at + 1);
      engine.set_position(args[0] === 'fen' ? args.slice(1, at < 0 ? undefined : at).join(' ') : START);
      for (const move of moves) engine.make_move(move);
    } else if (command === 'go') {
      const value = name => Number(args[args.indexOf(name) + 1]) || 0;
      const depth = args.includes('depth') ? value('depth') : 60;
      const time = args.includes('movetime') ? value('movetime') : 60000;
      engine.go_depth_time(depth, time, multiPV, send);
      engine.take_output();
      send(`bestmove ${engine.last_bestmove()}`);
    }
  };
}
