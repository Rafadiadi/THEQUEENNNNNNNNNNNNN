import { PHASES } from './experience.js';

const phaseNames = { opening: 'Pembukaan', middlegame: 'Tengah permainan', endgame: 'Endgame' };
const element = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
const percent = value => (value == null ? '—' : `${value.toFixed(0)}%`);
const outcome = game => (game.finished ? { 1: 'Menang', 0.5: 'Remis', 0: 'Kalah' }[game.result] : { 1: 'Unggul', 0.5: 'Seimbang', 0: 'Tertinggal' }[game.result]) ?? '—';

// The dialog about earlier games: how each phase goes, what the coach changes
// because of it, and the games themselves.
export function renderHistory(experience, { onOpen }) {
  const { games, lessons, phases } = experience.summary();
  document.getElementById('historyIntro').textContent = games
    ? `${games} partai dipelajari, ${lessons} langkah gagal diingat.`
    : 'Belum ada partai. Selesaikan satu partai, lalu Crescendo mulai belajar dari kesalahan di dalamnya.';
  document.getElementById('historyBody').hidden = !games;
  const rows = PHASES.map(phase => {
    const { accuracy, care } = phases[phase], row = element('div', 'phase-row');
    const bar = element('div', 'phase-bar'), fill = element('div');
    fill.style.width = `${accuracy ?? 0}%`; bar.append(fill);
    row.append(element('span', 'phase-name', phaseNames[phase]), bar, element('strong', '', percent(accuracy)));
    if (care >= 1) row.append(element('small', '', 'Partai lama sering lepas di sini. Saran sekarang lebih hati-hati.'));
    return row;
  });
  document.getElementById('historyPhases').replaceChildren(...rows);
  const list = [...experience.games].reverse().slice(0, 60).map(game => {
    const item = element('button', 'game-item'), top = element('span', 'game-top'), when = new Date(game.date);
    top.append(element('strong', '', outcome(game)), element('span', '', `${percent(game.accuracy)} akurat`));
    const lesson = game.worst ? ` · paling mahal: langkah ${Math.floor(game.worst.ply / 2) + 1}, ${phaseNames[game.worst.phase].toLowerCase()}` : '';
    item.append(top, element('small', '', `${Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })} · ${game.title || 'Partai'}${lesson}`));
    item.onclick = () => onOpen(game);
    return item;
  });
  document.getElementById('historyGames').replaceChildren(...list);
}
