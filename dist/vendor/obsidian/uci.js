// Obsidian speaks UCI itself; this only forwards lines to the WASM build.
import create from './obsidian.js';

export async function createObsidian(wasm, send) {
  const module = await create({ wasmBinary: wasm, print: line => { if (/^(info|bestmove|uciok|readyok)/.test(line)) send(line); } });
  const run = line => module.ccall('obsidian_command', null, ['string'], [line]);
  run('setoption name Hash value 16');
  return run;
}
