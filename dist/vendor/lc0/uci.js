// Lc0 speaks UCI itself; this only forwards lines to the WASM build.
import create from './lc0.js';

export async function createLc0(wasm, send) {
  // Lc0 repeats its list of moves while it thinks, and the average depth in it
  // can fall. Only the last list belongs to the final choice.
  let list = [];
  const print = line => {
    if (line.startsWith('info depth')) {
      if (!/ multipv ([2-9]|\d\d)/.test(line)) list = [];
      list.push(line);
    } else if (/^(bestmove|uciok|readyok)/.test(line)) { list.forEach(send); list = []; send(line); }
  };
  const module = await create({ wasmBinary: wasm, print, printErr: () => {} });
  const run = line => module.ccall('lc0_command', null, ['string'], [line]);
  return line => {
    // With about a hundred positions per second Lc0 looks at few moves. When many
    // are asked for, every legal move gets at least one look of its own.
    const lines = line.match(/^setoption name MultiPV value (\d+)/)?.[1];
    if (lines) run(`setoption name FpuStrategyAtRoot value ${lines > 5 ? 'absolute' : 'same'}`);
    run(line);
  };
}
