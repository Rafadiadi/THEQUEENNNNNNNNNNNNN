// The engines a player can choose in Settings. Each key is also the folder in
// vendor/ (except `auto`, see auto-engine.js) and the value stored in `pion-engine`. `mb` is the first download.
export const ENGINES = {
  auto: { label: 'Otomatis', about: 'Berganti engine tiap langkah mengikuti lawan · unduhan 244 MB', mb: 244 },
  reckless: { label: 'Reckless', note: '0.10 dev', mb: 64 },
  stockfish: { label: 'Stockfish', note: '19', mb: 99 },
  plentychess: { label: 'PlentyChess', note: '8.0.0', mb: 45 },
  obsidian: { label: 'Obsidian', note: '16', mb: 29 },
  lc0: { label: 'Leela (Lc0)', note: '0.32.1, jaringan kecil, dibantu Obsidian', mb: 36 },
};
export const DEFAULT_ENGINE = 'reckless';
export const knownEngine = name => (Object.hasOwn(ENGINES, name ?? '') ? name : DEFAULT_ENGINE);
