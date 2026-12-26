import { Chess } from './vendor/chess.js';

const values = {p:1,n:3,b:3,r:5,q:9,k:0};
const names = {p:'pion',n:'kuda',b:'gajah',r:'benteng',q:'menteri',k:'raja'};
const budgets = {0:220,5:110,12:60,20:35};
const penalties = {0:80,5:40,12:22,20:15};
const pieces = board => board.board().flat().filter(Boolean);
const uciMove = uci => ({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});
function scoreValue(candidate) {
  if(candidate.mate>0)return 100000-candidate.mate*10;
  if(candidate.mate<0)return -100000+Math.abs(candidate.mate)*10;
  return candidate.cp;
}
function threats(board,color) {
  return pieces(board).filter(piece=>piece.color!==color && values[piece.type]>=3 && board.isAttacked(piece.square,color));
}
function pressure(board,color) {
  const king=pieces(board).find(piece=>piece.type==='k'&&piece.color!==color);
  if(!king)return 0;
  const file=king.square.charCodeAt(0)-97,rank=Number(king.square[1]);
  let count=0;
  for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++){
    const f=file+x,r=rank+y;
    if(f>=0&&f<8&&r>=1&&r<=8&&board.isAttacked(String.fromCharCode(97+f)+r,color))count++;
  }
  return count;
}
function activity(board,color) {
  return ['c4','d4','e4','f4','c5','d5','e5','f5',...(color==='w'?['c6','d6','e6','f6']:['c3','d3','e3','f3'])].filter(square=>board.isAttacked(square,color)).length;
}

// Prefer initiative among engine-evaluated legal candidates. The evaluation
// budget limits stylistic concessions; known mating lines take precedence.
export function chooseCounterattack(fen,result,{skill=20}={}) {
  const before=new Chess(fen),color=before.turn(),enemy=color==='w'?'b':'w';
  const oldThreats=new Set(threats(before,color).map(piece=>piece.square));
  const oldPressure=pressure(before,color),oldActivity=activity(before,color);
  const attackers=new Set(pieces(before).filter(piece=>piece.color===color).flatMap(piece=>before.attackers(piece.square,enemy)));
  const candidates=[];
  for(const candidate of result.candidates || []){
    try{
      if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(candidate.move)||!Number.isFinite(candidate.cp))continue;
      const board=new Chess(fen),move=board.move(uciMove(candidate.move));
      candidates.push({...candidate,board,played:move,value:scoreValue(candidate)});
    }catch{}
  }
  if(!candidates.length)return {uci:result.bestmove,cp:result.cp,mate:result.mate,depth:result.depth,reason:'Saran engine untuk menjaga peluang serangan balik.',loss:0};
  const best=candidates.reduce((a,b)=>a.value>=b.value?a:b);
  const budget=budgets[skill]??budgets[20];
  let eligible=candidates.filter(candidate=>{
    if(best.mate>0)return candidate.mate>0&&candidate.mate<=best.mate;
    if(best.mate<0)return candidate.mate<0&&candidate.value===best.value;
    return candidate.mate==null&&best.cp-candidate.cp<=budget;
  });
  if(!eligible.length)eligible=[best];
  for(const candidate of eligible){
    const {board,played:move}=candidate;
    const freshThreats=threats(board,color).filter(piece=>!oldThreats.has(piece.square));
    const kingPressure=Math.max(0,pressure(board,color)-oldPressure);
    const activeSquares=Math.max(0,activity(board,color)-oldActivity);
    const capturesAttacker=Boolean(move.captured&&attackers.has(move.to));
    const check=move.san.includes('+')||move.san.includes('#');
    const threatScore=freshThreats.reduce((sum,piece)=>sum+(piece.type==='q'?2.8:piece.type==='r'?1.8:1),0);
    const activeDefense=(before.isCheck()||before.isAttacked(move.from,enemy))&&(check||move.captured||freshThreats.length)?1.5:0;
    candidate.loss=Math.max(0,best.cp-candidate.cp);
    candidate.preference=(check?3.5:0)+(move.captured?1:0)+(capturesAttacker?3:0)+threatScore+kingPressure*.8+activeSquares*.35+activeDefense-candidate.loss/(penalties[skill]??15);
    if(move.san.includes('#'))candidate.reason='Menuntaskan serangan dengan skakmat.';
    else if(capturesAttacker)candidate.reason='Menangkap penyerang sambil membalas tekanan.';
    else if(check)candidate.reason='Memberi skak untuk merebut tempo dan inisiatif.';
    else if(freshThreats.length)candidate.reason=`Menciptakan ancaman balik ke ${names[freshThreats.sort((a,b)=>values[b.type]-values[a.type])[0].type]} lawan.`;
    else if(kingPressure)candidate.reason='Menambah tekanan di sekitar raja lawan.';
    else if(activeSquares)candidate.reason='Mengaktifkan bidak untuk menyiapkan serangan balik.';
    else candidate.reason='Menjaga posisi agar peluang serangan balik tetap layak.';
  }
  eligible.sort((a,b)=>b.preference-a.preference||b.value-a.value);
  const selected=eligible[0];
  return {uci:selected.move,cp:selected.cp,mate:selected.mate,depth:selected.depth,reason:selected.reason,loss:selected.loss};
}
