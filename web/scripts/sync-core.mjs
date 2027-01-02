// Manages lightweight links from web/public to ../dist assets so `next dev`
// serves engines/pieces/data instantly while `next build` stays fast (<5s).
import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] || 'link';
const webDir = fileURLToPath(new URL('..', import.meta.url));
const rootDist = resolve(webDir, '..', 'dist');
const pubDir = resolve(webDir, 'public');
mkdirSync(pubDir, { recursive: true });

const linkTargets = [
  ['core', rootDist],
  ['pieces', resolve(rootDist, 'pieces')],
  ['fonts', resolve(rootDist, 'fonts')],
];
const copyFiles = ['obsidian.svg', 'icon.svg'];

function removeEntry(target) {
  try {
    const stat = lstatSync(target);
    if (stat.isSymbolicLink() || stat.isDirectory() || stat.isFile()) {
      rmSync(target, { recursive: true, force: true });
    }
  } catch {}
}

if (mode === 'unlink') {
  for (const [name] of linkTargets) removeEntry(resolve(pubDir, name));
  for (const file of copyFiles) cpSync(resolve(rootDist, file), resolve(pubDir, file));
  console.log('sync-core: unlinked heavy junctions for fast static export');
} else {
  for (const [name, src] of linkTargets) {
    const dst = resolve(pubDir, name);
    removeEntry(dst);
    symlinkSync(src, dst, process.platform === 'win32' ? 'junction' : 'dir');
  }
  for (const file of copyFiles) cpSync(resolve(rootDist, file), resolve(pubDir, file));
  console.log('sync-core: linked web/public/{core,pieces,fonts} -> ../dist');
}
