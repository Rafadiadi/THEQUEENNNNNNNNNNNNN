// Runs a shipped engine over stdin/stdout, so tests can use the real thing in Node.
// Usage: node tests/engine-cli.mjs [reckless|obsidian]
// PION_ENGINE=obsidian picks the engine for tests that pass no argument.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const lines = createInterface({ input: process.stdin }), waiting = [];
let handle = line => waiting.push(line);
lines.on('line', line => handle(line)).on('close', () => process.exit());
const send = line => process.stdout.write(line + '\n');
const wasm = path => readFileSync(new URL(`../dist/vendor/${path}`, import.meta.url));
handle = (process.argv[2] || process.env.PION_ENGINE) === 'obsidian'
  ? await (await import('../dist/vendor/obsidian/uci.js')).createObsidian(wasm('obsidian/obsidian-720614a.wasm'), send)
  : await (await import('../dist/vendor/reckless/uci.js')).createReckless(wasm('reckless/reckless-8d7d1dd.wasm'), send);
waiting.splice(0).forEach(line => handle(line));
