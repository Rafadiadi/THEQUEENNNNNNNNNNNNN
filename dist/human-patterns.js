import {Chess} from './vendor/chess.js';
import {OPENING_BOOK} from './data/human-openings.js';
import {detectPhase,isPassedPawn} from './nakamura.js';

const value={p:1,n:3,b:3,r:5,q:9,k:0};
const pieces=board=>board.board().flat().filter(Boolean);
const file=square=>square.charCodeAt(0)-97;
const rank=square=>Number(square[1]);
const centerDistance=square=>Math.abs(file(square)-3.5)+Math.abs(rank(square)-4.5);
const positionKey=fen=>fen.split(' ').slice(0,4).join(' ');
const center=['c4','d4','e4','f4','c5','d5','e5','f5'];
const control=(board,color)=>center.filter(square=>board.isAttacked(square,color)).length;
const nearKing=(board,color)=>{
 const king=pieces(board).find(p=>p.color===color&&p.type==='k');
 if(!king)return 0;
 let attacked=0;
 for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
  const x=file(king.square)+dx,y=rank(king.square)+dy;
  if(x>=0&&x<8&&y>=1&&y<=8&&board.isAttacked(String.fromCharCode(97+x)+y,color==='w'?'b':'w'))attacked++;
 }
 return attacked;
};

// These are interpretable, one-move cues, not proof of a tactical combination.
// Reckless remains responsible for evaluating their consequences.
export const PATTERN_NAMES={
 theory:'jalur opening yang dikenal',development:'pengembangan perwira',centerPawn:'pion pusat',
 centerControl:'kontrol pusat',fianchetto:'setup fianchetto',castling:'rokade',
 earlyQueen:'menteri keluar terlalu awal',earlyRepeat:'perwira yang sama bergerak lagi',
 check:'langkah skak',doubleCheck:'skak ganda',recapture:'tangkap balik',
 hangingCapture:'menangkap bidak tanpa penjaga',counterCapture:'menangkap penyerang',
 activeDefense:'pertahanan aktif',doubleAttack:'ancaman ganda oleh bidak yang bergerak',
 discoveredAttack:'membuka serangan bidak lain',pawnBreak:'kontak pada struktur pion',
 safeRetreat:'menyelamatkan perwira',quietImprovement:'perbaikan posisi tanpa skak',
 passedPush:'mendorong pion bebas',supportedPasser:'pion bebas yang ditopang pion',
 promotion:'promosi',kingActivity:'raja aktif di endgame',opposition:'oposisi langsung',
 rookOpen:'benteng di file terbuka',rookSemiOpen:'benteng di file semi-terbuka',
 rookSeventh:'benteng di baris ketujuh',rookBehindPasser:'benteng di belakang pion bebas',
 blockade:'menghalangi pion bebas lawan',simplification:'menyederhanakan saat unggul',
 counterplay:'menjaga ancaman saat tertinggal',loosePiece:'bidak maju tanpa penjaga',
 kingExposure:'tekanan di sekitar raja bertambah',planContinuation:'melanjutkan aktivitas di sayap yang sama',
 backtracking:'kembali ke petak sebelumnya',
};

export function patternContext(fen,{ply=0,moves=[],lastCapture=null}={}){
 const board=new Chess(fen),color=board.turn(),enemy=color==='w'?'b':'w',all=pieces(board);
 const phase=detectPhase(board,ply);
 const material=all.reduce((sum,p)=>sum+(p.color===color?1:-1)*value[p.type],0);
 const absolutePly=(Number(fen.split(' ')[5])-1)*2+(color==='b'?1:0);
 const book=phase==='opening'&&absolutePly<24?OPENING_BOOK[positionKey(fen)]||[]:[];
 const targets=all.filter(p=>p.color===enemy&&(value[p.type]>=3||p.type==='k'));
 const attackers=new Set(all.filter(p=>p.color===color&&value[p.type]>=3).flatMap(p=>board.attackers(p.square,enemy)));
 return {board,color,enemy,all,phase,material,book,targets,attackers,
  center:control(board,color),kingRisk:nearKing(board,color),last:moves.at(-1),ownLast:moves.at(-2),lastCapture};
}

export function movePatterns(context,uci){
 const {board:before,color,enemy,all,phase,material,book,targets,attackers,last,ownLast,lastCapture}=context;
 const board=new Chess(before.fen());
 const played=board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});
 const tags=[],scores={};
 const add=(tag,weight)=>{tags.push(tag);scores[tag]=weight;};
 const check=played.san.includes('+')||played.san.includes('#');
 const captured=Boolean(played.captured),enemyKing=pieces(board).find(p=>p.type==='k'&&p.color===enemy);
 const theory=book.find(([move])=>move===uci);
 const threatened=before.isAttacked(played.from,enemy);
 const safe=!board.isAttacked(played.to,enemy);
 if(theory)add('theory',2.1);
 if(phase==='opening'){
  if(['n','b'].includes(played.piece)&&rank(played.from)===(color==='w'?1:8))add('development',1.5);
  if(played.piece==='p'&&['d','e'].includes(played.to[0]))add('centerPawn',.8);
  if((played.piece==='b'&&(color==='w'?['b2','g2']:['b7','g7']).includes(played.to))||(played.piece==='p'&&(color==='w'?['b3','g3']:['b6','g6']).includes(played.to)))add('fianchetto',.8);
  if(played.piece==='q'&&!captured&&!check)add('earlyQueen',-1.4);
  if(['n','b'].includes(played.piece)&&rank(played.from)!==(color==='w'?1:8)&&!captured&&!check)add('earlyRepeat',-.8);
 }
 if(played.san.startsWith('O-O'))add('castling',1.6);
 const centerGain=control(board,color)-context.center;
 if(centerGain>0)add('centerControl',Math.min(1.2,centerGain*.3));
 if(check)add('check',.8);
 if(enemyKing&&board.attackers(enemyKing.square,color).length>=2)add('doubleCheck',1.2);
 if(captured&&lastCapture&&last?.slice(2,4)===played.to)add('recapture',1.6);
 if(captured&&!before.isAttacked(played.to,enemy))add('hangingCapture',1.8);
 if(captured&&attackers.has(played.to))add('counterCapture',1.5);
 const fresh=targets.filter(target=>{
  const surviving=board.get(target.square);
  return surviving?.color===enemy&&board.attackers(target.square,color).includes(played.to);
 });
 if(fresh.length>=2)add('doubleAttack',1.4);
 const discovered=targets.some(target=>{
  if(board.get(target.square)?.color!==enemy)return false;
  const old=before.attackers(target.square,color);
  return board.attackers(target.square,color).some(square=>square!==played.to&&!old.includes(square));
 });
 if(discovered)add('discoveredAttack',1.1);
 if(attackers.size&&(check||fresh.length)&&safe)add('activeDefense',1.2);
 if(threatened&&safe&&value[played.piece]>=3)add('safeRetreat',.9);
 if(!check&&!captured&&centerGain>0&&safe)add('quietImprovement',.6);
 if(played.piece==='p'&&(played.captured==='p'||pieces(board).some(p=>p.type==='p'&&p.color===enemy&&board.attackers(played.to,enemy).includes(p.square))))add('pawnBreak',.6);
 if(played.promotion)add('promotion',2.8);
 const passer=played.piece==='p'&&!played.promotion&&isPassedPawn(board,played.to,color);
 if(passer){
  add('passedPush',phase==='endgame'?1.7:.6);
  if(board.attackers(played.to,color).some(square=>board.get(square)?.type==='p'))add('supportedPasser',.7);
 }
 if(phase==='endgame'){
  const queens=all.some(p=>p.type==='q');
  if(played.piece==='k'&&!queens&&centerDistance(played.to)<centerDistance(played.from))add('kingActivity',1.2);
  if(played.piece==='k'&&!queens&&enemyKing&&((file(played.to)===file(enemyKing.square)&&Math.abs(rank(played.to)-rank(enemyKing.square))===2)||(rank(played.to)===rank(enemyKing.square)&&Math.abs(file(played.to)-file(enemyKing.square))===2)))add('opposition',.7);
  if(played.piece==='r'){
   const pawns=pieces(board).filter(p=>p.type==='p'&&p.square[0]===played.to[0]);
   if(!pawns.length)add('rookOpen',.9);
   else if(!pawns.some(p=>p.color===color))add('rookSemiOpen',.7);
   if(rank(played.to)===(color==='w'?7:2))add('rookSeventh',1.3);
   const ownPasser=pawns.find(p=>p.color===color&&isPassedPawn(board,p.square,color)&&(color==='w'?rank(p.square)>rank(played.to):rank(p.square)<rank(played.to)));
   if(ownPasser){
    const low=Math.min(rank(ownPasser.square),rank(played.to)),high=Math.max(rank(ownPasser.square),rank(played.to));
    let clear=true;for(let r=low+1;r<high;r++)if(board.get(played.to[0]+r))clear=false;
    if(clear)add('rookBehindPasser',1.1);
   }
  }
  if(played.piece!=='p'&&pieces(board).some(p=>p.type==='p'&&p.color===enemy&&isPassedPawn(board,p.square,enemy)&&p.square[0]===played.to[0]&&rank(played.to)===rank(p.square)+(enemy==='w'?1:-1)))add('blockade',1.1);
 }
 if(material>=2&&captured&&value[played.captured]>=3)add('simplification',.8);
 if(material<=-1&&(check||fresh.length))add('counterplay',.7);
 if(!safe&&!board.isAttacked(played.to,color)&&value[played.piece]>=3)add('loosePiece',-1.2);
 if(phase!=='endgame'&&nearKing(board,color)>context.kingRisk)add('kingExposure',-.8);
 if(ownLast&&!captured&&!check){
  if(ownLast.slice(0,2)===played.to&&ownLast.slice(2,4)===played.from)add('backtracking',-1.5);
  else if(phase!=='opening'&&Math.abs(file(ownLast.slice(2,4))-file(played.to))<=1)add('planContinuation',.25);
 }
 return {uci,tags,scores,score:Object.values(scores).reduce((sum,n)=>sum+n,0),opening:theory?`${theory[1]} · ${theory[2]}`:null};
}
