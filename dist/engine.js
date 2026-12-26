// Every engine always plays at full strength. Lower levels choose from what it saw
// at a shallow depth, with a random handicap that shrinks as the level rises.
export function pickBySkill(candidates, skill, rng = Math.random) {
  const weakness = 120 - 2 * skill, top = candidates[0].cp;
  const spread = Math.min(100, top - candidates.at(-1).cp);
  let best = candidates[0], bestValue = -Infinity;
  for (const candidate of candidates) {
    const value = candidate.cp + (weakness * (top - candidate.cp) + spread * Math.floor(rng() * weakness)) / 128;
    if (value >= bestValue) { best = candidate; bestValue = value; }
  }
  return best.move;
}

export class Engine {
  constructor(name = 'reckless') { this.name = name; this.worker = null; this.queue = Promise.resolve(); this.ready = false; }
  // Changes the engine for all later searches. The caller waits for init().
  use(name) { this.helper?.then(helper => { if (helper !== this) helper.worker?.terminate(); }); this.helper = null; this.name = name; this.ready = false; this.queue = Promise.resolve(); }
  // The engine that decides whether a position is won. Leela overlooks forced
  // mates on a processor, so Obsidian looks after its wins.
  guard() {
    if (this.name !== 'lc0') return this;
    const helper = new Engine('obsidian');
    return this.helper ??= helper.init().then(() => helper).catch(() => { this.helper = null; return this; });
  }
  async init(onProgress) {
    this.worker?.terminate();
    this.worker = new Worker(new URL(`./vendor/${this.name}/worker.js`, import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      let timer;
      // The download may be slow, so only a stalled one counts as a failure.
      const watch = () => { clearTimeout(timer); timer = setTimeout(() => reject(new Error('Engine berhenti dimuat. Periksa koneksi, lalu muat ulang halaman.')), 60000); };
      const fail = () => { clearTimeout(timer); reject(new Error('Engine gagal dimuat. Periksa koneksi dan gunakan Chrome, Edge, Firefox, atau Safari terbaru, lalu muat ulang.')); };
      this.worker.onerror = fail;
      this.worker.onmessage = ({data}) => {
        const line = String(data);
        if (line.startsWith('progress')) { watch(); onProgress?.(Number(line.split(' ')[1])); }
        if (line.startsWith('failed')) fail();
        if (line.includes('uciok')) this.worker.postMessage('isready');
        if (line.includes('readyok')) { clearTimeout(timer); this.ready = true; resolve(); }
      };
      watch();
      this.worker.postMessage('uci');
    });
  }
  search(fen, {skill = 20, time = 700, depth = 14, initialFen, moves = [], multiPV = 1} = {}) {
    multiPV = Math.max(1, Math.min(40, Math.trunc(multiPV) || 1));
    // FEN alone has no repetition history. Rebuild the complete position from
    // its initial board and legal moves so the engine can evaluate repetitions.
    const positionCommand = initialFen && moves.length
      ? `position fen ${initialFen} moves ${moves.join(' ')}`
      : `position fen ${fen}`;
    const lines = skill < 20 ? Math.max(4, multiPV) : multiPV;
    const run = time => new Promise((resolve, reject) => {
      if (!this.ready) return reject(new Error('Engine belum siap.'));
      const result = {cp: 0, mate: null, depth: 0, pv: '', bestmove: null, candidates: []};
      const iterations = new Map();
      let hasScore = false;
      // A search of an engine that was replaced must not stop the new one.
      const worker = this.worker;
      const timer = setTimeout(() => { if (this.worker === worker) { worker.terminate(); this.ready = false; } reject(new Error('Engine berhenti merespons. Permainan tersimpan; muat ulang halaman untuk mencoba lagi.')); }, time + 15000);
      this.worker.onmessage = ({data}) => {
        for (const line of String(data).split('\n')) {
          const score = line.match(/score (cp|mate) (-?\d+)/);
          if (score && !/lowerbound|upperbound/.test(line)) {
            const index = Number(line.match(/\bmultipv (\d+)/)?.[1] || 1);
            const candidate = {
              cp: score[1] === 'cp' ? Number(score[2]) : (Number(score[2]) > 0 ? 100000 : -100000),
              mate: score[1] === 'mate' ? Number(score[2]) : null,
              depth: Number(line.match(/\bdepth (\d+)/)?.[1] || 0),
              pv: line.match(/\bpv (.+)/)?.[1] || '',
            };
            candidate.move = candidate.pv.split(' ')[0];
            if(index===1){hasScore=true;Object.assign(result,candidate);}
            if(index<=lines && candidate.move){
              if(!iterations.has(candidate.depth))iterations.set(candidate.depth,new Map());
              iterations.get(candidate.depth).set(index,candidate);
            }
          }
          if (line.startsWith('bestmove')) {
            clearTimeout(timer); result.bestmove = line.split(' ')[1];
            const completeSize = Math.max(0,...[...iterations.values()].map(group=>group.size));
            const complete = [...iterations.entries()].sort((a,b)=>b[0]-a[0]).find(([,group])=>group.size===completeSize && Array.from({length:completeSize},(_,i)=>i+1).every(index=>group.has(index)));
            const ranked = group => [...group.entries()].sort((a,b)=>a[0]-b[0]).map(([,candidate])=>candidate);
            if(complete)result.candidates=ranked(complete[1]).slice(0,multiPV);
            if(skill<20){
              const early=[...iterations.entries()].filter(([level,group])=>level<=skill+1&&group.size>1).sort((a,b)=>b[0]-a[0])[0];
              // Lc0 reports only its final search, so there may be no shallow one.
              const pool=early||complete;
              if(pool)result.bestmove=pickBySkill(ranked(pool[1]),skill);
            }
            if (!hasScore) reject(Object.assign(new Error('Engine tidak mengembalikan evaluasi. Coba analisis lagi.'), { early: /^[a-h][1-8]/.test(result.bestmove) }));
            else resolve(result);
          }
        }
      };
      this.worker.postMessage(`setoption name MultiPV value ${lines}`);
      this.worker.postMessage('ucinewgame');
      this.worker.postMessage(positionCommand);
      this.worker.postMessage(`go depth ${depth} movetime ${time}`);
    });
    // On a busy computer the time can run out before the first evaluation is
    // ready; one longer try replaces the error the player would otherwise see.
    const promise = this.queue.then(() => run(time)).catch(error => { if (error.early) return run(time * 4); throw error; }); this.queue = promise.catch(() => {}); return promise;
  }
}
