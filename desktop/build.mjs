// Builds the Windows installer: copies the website without its deployment
// settings, then lets Tauri pack it. Extra arguments go to `tauri build`.
// Signing needs TAURI_SIGNING_PRIVATE_KEY (see README.md).
import { cpSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const site = fileURLToPath(new URL('./site/', import.meta.url));
rmSync(site, { recursive: true, force: true });
cpSync(fileURLToPath(new URL('../dist/', import.meta.url)), site, { recursive: true, filter: path => !/[\\/]\.(vercel|env)/.test(path) });
const cli = fileURLToPath(new URL('./node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
process.exit(spawnSync(process.execPath, [cli, 'build', ...process.argv.slice(2)], { cwd: here, stdio: 'inherit' }).status ?? 1);
