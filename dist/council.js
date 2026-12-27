import { Chess } from './vendor/chess.js';
import { winPercent } from './analysis.js';
import { ENGINES } from './engines.js';

// The Heaven level: every engine thinks about the position, then the strong
// ones judge each proposed move one move later, and the best average wins.
// Nothing is ever given away on purpose.
const moveFromUci = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const legalMove = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
// The small extra term keeps a won game moving: there every move is near 100%.
const chance = ({ cp, mate }) => (mate > 0 ? 101 - Math.min(mate, 100) / 100 : mate < 0 ? -1 + Math.min(-mate, 100) / 100 : winPercent(cp) + cp / 1e5);

export async function holdCouncil(members, fen, { initialFen = fen, moves = [], time = 2500, plan = null } = {}) {
  const context = { skill: 20, initialFen, moves: [...moves] };
  const answers = (await Promise.all(members.map(async member => {
    try {
      const think = member.think ?? member.search.bind(member);
      const answer = await think(fen, { ...context, time, depth: 40 });
      return legalMove.test(answer.bestmove || '') ? { ...answer, name: member.name } : null;
    } catch { return null; }
  }))).filter(Boolean);
  if (!answers.length) throw new Error('Engine belum menemukan langkah.');
  // Leela proposes moves; the numbers come from the engines that calculate.
  const sure = answers.filter(answer => answer.name !== 'lc0');
  const judges = members.filter(member => member.name !== 'lc0');
  const votes = new Map();
  for (const { bestmove, name } of answers) votes.set(bestmove, [...(votes.get(bestmove) || []), name]);
  const decide = (uci, value, reason) => ({ uci, cp: value.cp, mate: value.mate ?? null, depth: value.depth, loss: 0, mistakeType: 'none', council: answers.length, reason });
  const labels = uci => votes.get(uci).map(name => ENGINES[name]?.label ?? name).join(', ');

  // The shortest mate wins. Once one is known the engines look again for a
  // quicker one, and a plan the opponent follows is never made longer.
  const mating = list => list.filter(answer => answer?.mate > 0);
  let mates = mating(sure);
  const planned = plan?.get(moves.join(' '));
  if (planned) mates.push(planned);
  if (mates.length && Math.min(...mates.map(answer => answer.mate)) > 1) {
    mates.push(...mating(await Promise.all(judges.map(judge => judge.search(fen, { ...context, time: time * 1.4, depth: 60 }).catch(() => null)))));
  }
  if (mates.length) {
    const quickest = mates.reduce((a, b) => (b.mate < a.mate ? b : a));
    const line = (quickest.pv || '').split(' ');
    if (plan && quickest.mate > 1 && line.length > 2 && line[0] === quickest.bestmove) {
      plan.set([...moves, line[0], line[1]].join(' '), { bestmove: line[2], cp: quickest.cp, mate: quickest.mate - 1, depth: quickest.depth, pv: line.slice(2).join(' ') });
    }
    return decide(quickest.bestmove, quickest, quickest.mate === 1 ? 'Skakmat!' : `Skakmat tercepat yang ditemukan: ${quickest.mate} langkah.`);
  }
  const own = uci => (sure.length ? sure : answers).filter(answer => answer.bestmove === uci).sort((a, b) => b.depth - a.depth)[0] ?? sure[0] ?? answers[0];
  if (votes.size === 1 || !judges.length) {
    const [uci] = [...votes].sort((a, b) => b[1].length - a[1].length)[0];
    return decide(uci, own(uci), answers.length > 1 ? `Semua ${answers.length} engine sepakat.` : 'Pilihan terkuat engine.');
  }

  const verdicts = new Map([...votes.keys()].map(uci => [uci, []]));
  await Promise.all(judges.map(async judge => {
    for (const uci of votes.keys()) {
      const board = new Chess(fen); board.move(moveFromUci(uci));
      if (board.isCheckmate()) { verdicts.get(uci).push({ cp: 100000, mate: 1, depth: 1 }); continue; }
      if (board.isDraw()) { verdicts.get(uci).push({ cp: 0, mate: null, depth: 1 }); continue; }
      try {
        const reply = await judge.search(board.fen(), { ...context, moves: [...moves, uci], time: time / 2, depth: 40 });
        verdicts.get(uci).push({ cp: -reply.cp, mate: reply.mate == null ? null : -reply.mate, depth: reply.depth });
      } catch {}
    }
  }));
  // A judge that failed on one move must not shift the comparison.
  const average = uci => { const list = verdicts.get(uci); return list.length ? list.reduce((sum, verdict) => sum + chance(verdict), 0) / list.length : -2; };
  const [best] = [...votes.keys()].sort((a, b) => average(b) - average(a) || votes.get(b).length - votes.get(a).length);
  const deepest = verdicts.get(best).sort((a, b) => b.depth - a.depth)[0] ?? own(best);
  return decide(best, deepest, `Usulan ${labels(best)}, terpilih setelah ${votes.size} usulan dari ${answers.length} engine diuji ulang.`);
}
