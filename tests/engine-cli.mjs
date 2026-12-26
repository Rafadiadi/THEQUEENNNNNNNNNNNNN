// Runs a shipped engine over stdin/stdout, so tests can use the real thing in Node.
// Usage: node tests/engine-cli.mjs [reckless|stockfish|plentychess|obsidian|lc0]
// PION_ENGINE=obsidian picks the engine for tests that pass no argument.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { knownEngine } from '../dist/engines.js';

const lines = createInterface({ input: process.stdin }), waiting = [];
let handle = line => waiting.push(line);
lines.on('line', line => handle(line)).on('close', () => process.exit());
const send = line => process.stdout.write(line + '\n');

// The browser's worker file names the engine file, its size and its start function.
const folder = new URL(`../dist/vendor/${knownEngine(process.argv[2] || process.env.PION_ENGINE)}/`, import.meta.url);
const [, file, size, create] = readFileSync(new URL('worker.js', folder), 'utf8').match(/new URL\('(.+?)'.*?href, (\d+), (\w+)\)/);
const wasm = readFileSync(new URL(file, folder));
if (wasm.length !== Number(size)) throw new Error(`worker.js expects ${size} bytes, ${file} has ${wasm.length}`);
handle = await (await import(new URL('uci.js', folder)))[create](wasm, send);
waiting.splice(0).forEach(line => handle(line));
