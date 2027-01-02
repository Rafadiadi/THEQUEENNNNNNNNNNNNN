// Builds the Windows installer: builds the Next.js + TypeScript frontend (`web/out`),
// merges the runtime chess engines, 3D board, pieces, fonts, and game archives into
// `desktop/site`, then lets Tauri pack and sign the NSIS installer.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
const webDir = resolve(root, 'web');
const webOut = resolve(webDir, 'out');
const rootDist = resolve(root, 'dist');
const site = resolve(here, 'site');

// 1. Build Next.js static export
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const nextBuild = spawnSync(npmCmd, ['run', 'build'], { cwd: webDir, stdio: 'inherit', shell: process.platform === 'win32' });
if ((nextBuild.status ?? 1) !== 0) process.exit(nextBuild.status ?? 1);

// 2. Assemble desktop/site from Next.js export + /core engines & archives
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
cpSync(webOut, site, { recursive: true });
cpSync(rootDist, resolve(site, 'core'), { recursive: true, filter: p => !/[\\/]\.(vercel|env)/.test(p) });
cpSync(resolve(rootDist, 'pieces'), resolve(site, 'pieces'), { recursive: true });
cpSync(resolve(rootDist, 'fonts'), resolve(site, 'fonts'), { recursive: true });
cpSync(resolve(rootDist, 'obsidian.svg'), resolve(site, 'obsidian.svg'));
cpSync(resolve(rootDist, 'icon.svg'), resolve(site, 'icon.svg'));

// 3. Build & sign Tauri Windows installer
const cli = fileURLToPath(new URL('./node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
process.exit(spawnSync(process.execPath, [cli, 'build', ...process.argv.slice(2)], { cwd: here, stdio: 'inherit' }).status ?? 1);
