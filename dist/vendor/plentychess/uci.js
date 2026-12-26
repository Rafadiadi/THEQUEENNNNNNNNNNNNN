// PlentyChess speaks UCI itself; this only forwards lines to the WASM build.
import create from './plentychess.js';

export async function createPlentyChess(wasm, send) {
  const module = await create({ wasmBinary: wasm, print: line => { if (/^(info|bestmove|uciok|readyok)/.test(line)) send(line.trimEnd()); } });
  const run = line => module.ccall('plenty_command', null, ['string'], [line]);
  run('setoption name Hash value 16');
  return run;
}
