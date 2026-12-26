import { Chess } from './vendor/chess.js';

const key=board=>board.fen().split(' ').slice(0,4).join(' ');
const value=candidate=>candidate.mate>0?100000-candidate.mate*10:candidate.mate<0?-100000+Math.abs(candidate.mate)*10:candidate.cp;
const move=uci=>({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});

// Evaluate accurately first; Adaptive introduces bounded human variation when
// selecting a move, instead of weakening both the search and the selection.
export function adaptiveSearch(profile,multiPV=profile.multiPV,{fen}={}){
  let ending=false;
  if(fen){
    const army=new Chess(fen).board().flat().filter(Boolean),officers=army.filter(piece=>!['p','k'].includes(piece.type));
    ending=officers.length<=6||(!officers.some(piece=>piece.type==='q')&&officers.length<=8);
  }
  // Spend the search on calculating a finish in the endgame rather than on a
  // wide set of human-like alternatives. Selection still controls variation.
  return {skill:20,time:Math.max(ending?1200:650,profile.time),depth:Math.max(ending?22:16,profile.depth),multiPV:ending?5:Math.max(5,multiPV)};
}

function repeatsInLine(board,candidate,visits,rootKey){
  const pv=String(candidate.pv||'').trim().split(/\s+/);
  if(pv[0]!==candidate.move)return false;
  const seen=new Set([rootKey,key(board)]);
  let applied=0;
  try{
    for(const uci of pv.slice(1,8)){
      if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))break;
      board.move(move(uci));applied++;
      if(board.isCheckmate())break;
      const next=key(board);
      if(visits.has(next)||seen.has(next))return true;
      seen.add(next);
      if(board.isDraw())return true;
    }
  }catch{}finally{while(applied-->0)board.undo();}
  return false;
}

// Adaptive avoids cycling when a quality-bounded continuation exists, and
// protects a real advantage during conversion. Legal draws remain legal draws.
export function practicalCandidates(fen,result,{initialFen,moves=[],maxConcession=60,playForWin=false}={}){
  if(!result.candidates?.length)return result;
  let board=new Chess(initialFen||fen);
  const visits=new Map();
  const remember=()=>visits.set(key(board),(visits.get(key(board))||0)+1);
  remember();
  try{
    if(initialFen)for(const uci of moves){board.move(move(uci));remember();}
    if(board.fen()!==fen){board=new Chess(fen);visits.clear();remember();}
  }catch{board=new Chess(fen);visits.clear();remember();}
  const rootKey=key(board);
  const nearMoveLimit=Number(fen.split(' ')[4])>=80;
  const army=board.board().flat().filter(Boolean),officers=army.filter(piece=>!['p','k'].includes(piece.type));
  const ending=officers.length<=6||(!officers.some(piece=>piece.type==='q')&&officers.length<=8);
  const supplied=[...result.candidates];
  let refreshed=false;
  // The final search iteration may be deeper than the last completed MultiPV
  // group. Refresh its move and do not convert an ending using stale scores.
  if((ending||result.mate>0)&&Number.isFinite(result.cp)&&/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(result.bestmove||'')){
    const index=supplied.findIndex(candidate=>candidate.move===result.bestmove),previous=supplied[index];
    const same=previous&&['cp','mate','depth'].every(field=>previous[field]===result[field]);
    const final={move:result.bestmove,cp:result.cp,mate:result.mate,depth:result.depth,pv:result.pv||(same?previous.pv:undefined)};
    if(index<0){supplied.push(final);refreshed=true;}
    else if(final.depth>=previous.depth&&(!same||final.pv!==previous.pv)){supplied[index]=final;refreshed=true;}
  }
  let evaluated=[];
  for(const candidate of supplied){
    let applied=false;
    try{
      if(!Number.isFinite(candidate.cp)||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(candidate.move||''))continue;
      const played=board.move(move(candidate.move));
      applied=true;
      const mateNow=board.isCheckmate();
      evaluated.push({candidate,mateNow,draw:!mateNow&&board.isDraw(),repeat:!mateNow&&(visits.has(key(board))||repeatsInLine(board,candidate,visits,rootKey)),resetsClock:played.piece==='p'||Boolean(played.captured)});
    }catch{}finally{if(applied)board.undo();}
  }
  if(!evaluated.length)return result;
  // A legal checkmate on the board is proof, including at the fifty-move
  // boundary; it does not need a newer engine score to outrank a longer line.
  const matesNow=evaluated.filter(item=>item.mateNow).map(item=>({...item.candidate,cp:100000,mate:1,pv:item.candidate.move}));
  if(matesNow.length){
    const finish=matesNow.find(candidate=>candidate.move===result.bestmove)||matesNow[0];
    return {...result,bestmove:finish.move,cp:finish.cp,mate:1,depth:finish.depth,pv:finish.pv,candidates:matesNow,practical:{protectedConversion:true,avoidedRepetition:false,immediateMate:true}};
  }
  let updatedEvaluation=false;
  if((ending||result.mate>0)&&evaluated.some(item=>item.candidate.move===result.bestmove&&item.candidate.depth===result.depth)){
    const comparable=evaluated.filter(item=>item.candidate.depth>=result.depth);
    updatedEvaluation=comparable.length<evaluated.length||refreshed;
    if(comparable.length)evaluated=comparable;
  }
  const best=evaluated.reduce((a,b)=>value(a.candidate)>=value(b.candidate)?a:b).candidate;
  const winning=best.mate>0||(best.mate==null&&best.cp>=100);
  const closeToEqual=playForWin&&best.mate==null&&best.cp>=-15&&best.cp<=35&&result.mate==null&&result.cp>=-15&&result.cp<=35;
  const practicalMargin=closeToEqual?Math.min(25,maxConcession):0;
  let pool=evaluated,protectedConversion=false,avoidedRepetition=false,resetMoveClock=false;
  if(best.mate>0||(winning&&ending)){
    const strong=evaluated.filter(item=>best.mate>0?item.candidate.mate>0&&item.candidate.mate<=best.mate:item.candidate.mate==null&&item.candidate.cp>=Math.max(50,best.cp-maxConcession));
    if(strong.length){pool=strong;protectedConversion=strong.length<evaluated.length;}
  }
  // A player asking for winning chances can accept a small trade in an
  // approximately equal position. Keep it out of clearly defensive positions.
  const minimum=best.cp-(winning?maxConcession:practicalMargin);
  const isProgress=item=>!item.draw&&!item.repeat;
  const continuing=pool.filter(item=>isProgress(item)&&item.candidate.depth>=result.depth&&(best.mate>0?item.candidate.mate>0:item.candidate.mate==null&&item.candidate.cp>=minimum&&(!practicalMargin||item.candidate.cp>=-25)));
  if(continuing.length&&pool.some(item=>item.draw||item.repeat)){
    pool=continuing;avoidedRepetition=true;
  }
  if(playForWin&&nearMoveLimit&&winning&&best.mate==null){
    const progress=pool.filter(item=>isProgress(item)&&item.resetsClock&&item.candidate.depth>=result.depth&&item.candidate.mate==null&&item.candidate.cp>=Math.max(50,best.cp-maxConcession));
    if(progress.length&&progress.length<pool.length){pool=progress;resetMoveClock=true;}
  }
  if(!protectedConversion&&!avoidedRepetition&&!updatedEvaluation&&!resetMoveClock)return result;
  const filtered={...result,candidates:pool.map(item=>item.candidate),practical:{protectedConversion,avoidedRepetition,updatedEvaluation,resetMoveClock}};
  if(!filtered.candidates.some(candidate=>candidate.move===result.bestmove)){
    const substitute=filtered.candidates.filter(candidate=>{
      if(candidate.depth<result.depth)return false;
      if(value(candidate)>=value(result))return true;
      if(result.mate!=null||candidate.mate!=null)return false;
      if(avoidedRepetition&&practicalMargin&&candidate.cp>=Math.max(-25,result.cp-practicalMargin))return true;
      return result.cp>=100&&candidate.cp>=Math.max(50,result.cp-maxConcession);
    }).sort((a,b)=>value(b)-value(a))[0];
    if(!substitute)return result;
    Object.assign(filtered,{bestmove:substitute.move,cp:substitute.cp,mate:substitute.mate,depth:substitute.depth,pv:substitute.pv||substitute.move});
  }
  return filtered;
}
