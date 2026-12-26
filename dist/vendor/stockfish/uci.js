// Stockfish speaks UCI itself; this only forwards lines to the WASM build. Its
// search pauses now and then to let the page breathe, so commands wait in line
// until the search before them has finished.
import create from './stockfish.js';

export async function createStockfish(wasm, send) {
  const queue = ['setoption name Hash value 16'];
  const next = () => {
    while (queue.length && !module._isSearching()) {
      const line = queue.shift();
      module.ccall('command', null, ['string'], [line], { async: line.startsWith('go') });
    }
  };
  const module = {
    wasmBinary: wasm,
    listener: line => { if (/^(info depth|bestmove|uciok|readyok)/.test(line)) send(line); },
    onDoneSearching: () => setTimeout(next, 0),
  };
  await create(module);
  next();
  return line => { queue.push(line); next(); };
}
