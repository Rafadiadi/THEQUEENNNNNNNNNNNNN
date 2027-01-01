import { Chess } from './vendor/chess.js';
import { PlayEngine } from './auto-engine.js';
import { LiveCoach } from './hints.js';
import { drawReason } from './draw-reason.js';
import { whiteScore, moveAccuracy, quality, displayScore } from './analysis.js';
import { MistakeTracker, chooseHumanMove, chooseWorstMove, getLevelProfile, parseSkill, resolveAdaptiveSkill } from './humanize.js';
import { isWeakenedSide, weakSideSearch } from './side-policy.js';
import { adaptiveSearch, practicalCandidates } from './practical-play.js';
import { chooseAdaptiveMove } from './adaptive-choice.js';
import { gameCorpus } from './game-corpus.js';
import { SacrificeJudge, isBrilliant, sacrificeFinder } from './sacrifice.js';
import { chooseTal, talHistory } from './tal.js';
import { LineMemory } from './line-memory.js';
import { ENGINES, knownEngine } from './engines.js';
import { Settings, setupSettings } from './settings.js';
import { Experience, turnsFromReview } from './experience.js';
import { buildPgn, fileName, resultOf } from './games.js';
import { renderHistory } from './history-view.js';
const $ = id => document.getElementById(id);
let savedEngine = null;
try { savedEngine = localStorage.getItem('pion-engine'); } catch {}
const engine = new PlayEngine(knownEngine(savedEngine));
const engineName = () => ENGINES[engine.name].label;
const botTracker = new MistakeTracker();
const browserStorage = (() => { try { return localStorage; } catch { return null; } })();
let game = new Chess(), human = 'w', orientation = 'w', playMode = 'bot', selected = null, position = 0;
let busy = false, ended = false, analyzing = false, analysis = null, evaluations = [], gameToken = 0, pendingPromotion = null;
let dragState = null, suppressClick = false, droppedByHand = false;
const settings = new Settings(browserStorage);
let audio = null, customInitial = false;
let hintsEnabled = true;
let view3d = null, view3dLoading = null, shownPosition = null;
const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
let boardView = 'WebGL2RenderingContext' in window ? '3d' : '2d';
try { if (localStorage.getItem('pion-board-view') === '2d') boardView = '2d'; } catch {}
let botSkill = 20;
let hintSkill = 20;
let hintStyle = 'counterattack';
let favorBottom = false, sidePolicyRevision = 0;
try {
  hintsEnabled = localStorage.getItem('pion-hints-enabled') !== 'false';
  favorBottom = localStorage.getItem('pion-favor-bottom') === 'true';
  botSkill = parseSkill(localStorage.getItem('pion-bot-level') ?? 20, 20);
  hintSkill = parseSkill(localStorage.getItem('pion-hint-level') ?? 20, 20);
  const savedStyle = localStorage.getItem('pion-hint-style');
  if(['objective', 'nakamura', 'petrosian', 'tal', 'sabotage-top'].includes(savedStyle))hintStyle=savedStyle;
} catch {}
const judge = new SacrificeJudge(engine);
const brilliantMoves = new Set();
const experience = new Experience(browserStorage);
const invoke = window.__TAURI__?.core?.invoke;
// Identity of the game on the board: when it began, how much of it was loaded
// from elsewhere, and the judged turns that survive a restart.
const freshRecord = (loaded = 0, id = null) => ({ id: id ?? `g${Date.now().toString(36)}`, date: new Date().toISOString(), loaded, turns: [] });
let record = freshRecord();
const lineMemory = new LineMemory(browserStorage);
// Reading old games takes a moment, so it waits until the board is up.
setTimeout(() => lineMemory.seed(experience.games), 1500).unref?.();
const coach = new LiveCoach(engine, () => { renderBoard(); renderHint(); }, { judge, experience, lineMemory });
const levels = {0:['Santai',1],5:['Menengah',2],12:['Menantang',3],20:['Maksimal',4],adaptive:['Adaptif',5],sacrifice:['Sacrifice',6],heaven:['Heaven',7]};
const pieceNames = {p:'pion',n:'kuda',b:'gajah',r:'benteng',q:'menteri',k:'raja'};
function history() { return game.history({verbose:true}); }
function initialFen() { return history()[0]?.before || game.fen(); }
function fenAt(index) { const moves = history(); return index === 0 ? initialFen() : moves[index-1]?.after || game.fen(); }
function positionContext(index = history().length) {
  const played=history();
  return {initialFen:played[0]?.before || game.fen(),moves:played.slice(0,index).map(move=>move.from+move.to+(move.promotion||'')),lastCapture:played[index-1]?.captured||null};
}
function notify(message = '') { $('notice').textContent = message; }
function controlsTurn() { return playMode==='manual' || game.turn()===human; }
function colorName(color) { return color==='w'?'Putih':'Hitam'; }
function persist() {
  record.turns=judgedTurns();
  try { localStorage.setItem('pion-session-v1',JSON.stringify({record,pgn:game.pgn(),fen:game.fen(),human,playMode,ended,analysis,customInitial})); } catch {}
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem('pion-session-v1'));
    if (!saved) return;
    const restored = new Chess();
    if (saved.pgn) restored.loadPgn(saved.pgn); else restored.load(saved.fen);
    game=restored; human=saved.human==='b'?'b':'w';orientation=human;playMode=saved.playMode==='manual'?'manual':'bot';
    ended=Boolean(saved.ended);customInitial=Boolean(saved.customInitial);
    if(saved.analysis?.historyAware && saved.analysis.evaluations?.length === history().length+1) {analysis=saved.analysis;evaluations=analysis.evaluations;}
    record=typeof saved.record?.id==='string'&&Array.isArray(saved.record.turns)?saved.record:freshRecord();
    position=history().length;
  } catch {}
}
// The side that learns: you against the bot, otherwise the colour at the bottom.
function learner() { return playMode==='manual'?orientation:human; }
function judgedTurns() {
  const played=history(),fens=[initialFen(),...played.map(move=>move.after)],now=coach.pace.turns(positionContext().moves,fens,learner());
  const known=new Set(now.map(turn=>turn.ply));
  return [...record.turns.filter(turn=>!known.has(turn.ply)&&played[turn.ply]?.lan===turn.played&&played[turn.ply].before===turn.fen&&played[turn.ply].color===learner()),...now].sort((a,b)=>a.ply-b.ply);
}
function playerNames() {
  const bot=`${engineName()} (${levels[botSkill][0]})`;
  return playMode==='manual'?{white:'Pemain Putih',black:'Pemain Hitam'}:human==='w'?{white:'Kamu',black:bot}:{white:bot,black:'Kamu'};
}
function currentPgn() {
  const setup=hintsEnabled?`Saran ${levels[hintSkill][0]}, engine ${engineName()}`:'';
  return buildPgn(game,{...playerNames(),date:new Date(record.date),analysis,setup});
}
// Called when a game is over, reviewed, or left for another one: stores its PGN
// and lets the coach learn from it. Doing it twice only refreshes the file.
function archiveGame() {
  const played=history();
  if(played.length<10)return;
  const color=learner(),result=resultOf(game);
  if(invoke&&settings.savePgn&&played.length>record.loaded){
    const name=record.file??=fileName({...playerNames(),date:new Date(record.date),result});
    invoke('save_game',{name,pgn:currentPgn()}).catch(()=>notify('PGN partai ini gagal disimpan ke folder.'));
  }
  if(!settings.learn)return;
  const turns=analysis?.evaluations?turnsFromReview(played,analysis.evaluations,color):judgedTurns();
  if(turns.length<5)return;
  const points={'1-0':color==='w'?1:0,'0-1':color==='b'?1:0,'1/2-1/2':0.5}[result]??null;
  experience.learn({id:record.id,date:record.date,turns,result:points,pgn:currentPgn(),color,title:playMode==='manual'?'Kontrol penuh':`Lawan ${engineName()} (${levels[botSkill][0]})`});
}
function openEarlierGame(entry) {
  try{const next=new Chess();next.loadPgn(entry.pgn);archiveGame();gameToken++;coach.clear();coach.resetTracker();botTracker.reset();game=next;busy=false;selected=null;ended=true;analysis=null;evaluations=[];
    record={...freshRecord(history().length,entry.id),date:entry.date};if(playMode==='bot')human=entry.color;orientation=entry.color;position=history().length;
    $('reviewIntro').hidden=false;$('reviewContent').hidden=true;$('historyDialog').close();switchTab('review');persist();render();notify('Partai lama dibuka. Pilih Analisis permainan untuk meninjaunya.');
  }catch{notify('Partai itu tidak bisa dibuka.');}
}
function status() {
  if (analyzing) return `${engineName()} meninjau permainan…`;
  if (game.isCheckmate()) return 'Skakmat · '+resultTitle();
  const draw=drawReason(game);
  if (draw) return draw.title;
  if (game.isDraw()) return 'Remis';
  if (ended) return 'Sesi latihan selesai';
  if (!engine.ready && playMode==='bot') return 'Menyiapkan engine…';
  if (busy) return `${engineName()} sedang berpikir…`;
  if (position !== history().length) return 'Meninjau posisi · kembali ke langkah terakhir untuk bermain';
  if(playMode==='manual') return `Giliran ${colorName(game.turn()).toLowerCase()} · kamu kendalikan${game.isCheck()?' · skak':''}`;
  return game.turn()===human ? `Giliranmu${game.isCheck()?' · Rajamu dalam skak':''}` : `Giliran ${engineName()}`;
}
function renderBoard() {
  const view = new Chess(fenAt(position));
  const moves = history();
  const last = position>0 ? moves[position-1] : null;
  const hint = currentHint();
  let legal=[];
  if(selected) legal=game.moves({square:selected,verbose:true});
  const fragment = document.createDocumentFragment();
  for(let row=0;row<8;row++) for(let col=0;col<8;col++) {
    const file=orientation==='w'?col:7-col;
    const rank=orientation==='w'?8-row:row+1;
    const square=String.fromCharCode(97+file)+rank;
    const piece=view.get(square);
    const button=document.createElement('button');
    button.className='square'+((file+rank)%2===1?' dark':'');
    button.dataset.square=square;
    button.setAttribute('aria-label',`${square}${piece?`, ${piece.color==='w'?'putih':'hitam'} ${pieceNames[piece.type]}`:''}`);
    button.setAttribute('aria-pressed',String(selected===square));
    if(last && (last.from===square || last.to===square)) button.classList.add('last');
    if(selected===square) button.classList.add('selected');
    if(dragState?.active && dragState.from===square) button.classList.add('dragging');
    if(hint && (hint.move.from===square || hint.move.to===square)) button.classList.add('suggested');
    if(piece?.type==='k'&&piece.color===view.turn()&&view.isCheck())button.classList.add('check');
    if(piece) { const img=document.createElement('img');img.src=`pieces/${piece.color}${piece.type.toUpperCase()}.svg`;img.alt='';img.draggable=false;button.append(img); }
    if(settings.showMoves&&legal.some(m=>m.to===square)) {const dot=document.createElement('span');dot.className=piece?'capture-dot':'dot';button.append(dot);}
    if(col===0){const label=document.createElement('span');label.className='rank';label.textContent=rank;button.append(label);}
    if(row===7){const label=document.createElement('span');label.className='file';label.textContent=String.fromCharCode(97+file);button.append(label);}
    button.addEventListener('pointerdown',event=>startDrag(square,button,event));
    button.onclick=()=>onSquare(square);
    fragment.append(button);
  }
  const focused=$('board').contains(document.activeElement)?document.activeElement.dataset.square:null;
  $('board').replaceChildren(fragment);
  if(focused)$('board').querySelector(`[data-square="${focused}"]`)?.focus({preventScroll:true});
  drawHintArrow(hint);
  if(!view3d)slideLastMove(last);
  shownPosition=position;
  view3d?.update({
    fen:view.fen(),ply:position,orientation,selected,mate:view.isCheckmate(),
    last:last&&{from:last.from,to:last.to,promotion:last.promotion,captureSquare:last.isEnPassant?.()?last.to[0]+last.from[1]:last.to},
    targets:!settings.showMoves?[]:legal.map(move=>({square:move.to,capture:Boolean(move.captured)})),
    check:view.isCheck()?view.findPiece({type:'k',color:view.turn()})[0]:null,
    hint:hint&&{from:hint.move.from,to:hint.move.to},
    canMove:square=>canInteractBoard()&&position===history().length&&Boolean(square)&&(game.get(square)?.color===game.turn()||legal.some(move=>move.to===square)),
  });
  const score=evaluations[position]?.white ?? hint?.white;
  $('evalFill').style.height=score==null?'50%':`${Math.max(3,Math.min(97,50+score/20))}%`;
  $('evalText').textContent=score==null?'—':displayScore(score);
}
// 2D board: the piece slides from its old square after a move or a step forward.
function slideLastMove(last) {
  if(reducedMotion||!last||shownPosition===null||position!==shownPosition+1||droppedByHand)return;
  const img=$('board').querySelector(`[data-square="${last.to}"] img`),size=$('board').clientWidth/8;
  if(!img?.animate||!size)return;
  const flip=orientation==='w'?1:-1;
  const dx=(last.from.charCodeAt(0)-last.to.charCodeAt(0))*size*flip,dy=(last.to[1]-last.from[1])*size*flip;
  img.closest('.square').style.zIndex=6;
  img.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:220,easing:'cubic-bezier(.2,.7,.2,1)'});
}
function renderBoardView() {
  $('boardSurface').classList.toggle('is-3d',Boolean(view3d));
  $('view3dBtn').setAttribute('aria-pressed',String(boardView==='3d'));
  $('view2dBtn').setAttribute('aria-pressed',String(boardView==='2d'));
}
async function showBoardView(next) {
  boardView=next;renderBoardView();
  if(next==='2d'){view3d?.dispose();view3d=null;renderBoardView();renderBoard();return;}
  if(view3d||view3dLoading)return;
  view3dLoading=(async()=>{
    const [{createBoard3d}]=await Promise.all([import('./board3d.js'),document.fonts?.load('600 40px "Atkinson Hyperlegible Next"').catch(()=>{}),document.fonts?.load('700 40px "Bricolage Grotesque"').catch(()=>{})]);
    if(boardView!=='3d')return;
    view3d=createBoard3d($('boardSurface'),{reducedMotion,onPick:onSquare,onPress:(square,canvas,event)=>{if(square)startDrag(square,canvas,event);return Boolean(dragState);}});
    view3d.nameplate(engineName());
    view3d.canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();if(view3d?.canvas===event.target){notify('Tampilan 3D terhenti oleh perangkat. Papan beralih ke 2D.');showBoardView('2d');}});
  })();
  try{await view3dLoading;}
  catch(error){console.error(error);boardView='2d';view3d=null;notify('Papan 3D tidak didukung di perangkat ini. Papan 2D dipakai.');}
  finally{view3dLoading=null;}
  renderBoardView();renderBoard();
}
function chooseBoardView(next) {
  try{localStorage.setItem('pion-board-view',next);}catch{}
  showBoardView(next);
}
function renderMoves() {
  const moves=history();
  if(moves.length) {
    const fragment=document.createDocumentFragment();
    let row=null, rowNumber=null;
    for(let i=0;i<moves.length;i++) {
      const move=moves[i];const num=Number(move.before.split(' ')[5]);
      if(rowNumber!==num){rowNumber=num;row=document.createElement('div');row.className='move-row';const label=document.createElement('span');label.className='move-number';label.textContent=num+'.';row.append(label);if(move.color==='b')row.append(document.createElement('span'));fragment.append(row);}
      const button=document.createElement('button');button.className='move-cell'+(position===i+1?' active':'');button.textContent=move.san;button.onclick=()=>navigate(i+1);if(brilliantMoves.has(moveKey(move,i))){button.classList.add('brilliant');button.title='Brilliant';}row.append(button);
    }
    $('moves').replaceChildren(fragment);
  } else $('moves').innerHTML='<div class="empty-moves"><p>Belum ada langkah.</p><small>Gerakkan bidakmu untuk memulai.</small></div>';
  $('moveCount').textContent=`${moves.length} langkah`;
  $('positionLabel').textContent=position===0?'Posisi awal':`${position} / ${moves.length}`;
  for (const id of ['firstBtn','prevBtn']) $(id).disabled=position===0;
  for (const id of ['lastBtn','nextBtn']) $(id).disabled=position===moves.length;
}
function render() {
  renderBoard();renderMoves();renderHint();
  $('turnText').textContent=status();
  const manual=playMode==='manual';
  $('playMode').value=playMode;
  $('playMode').disabled=analyzing;
  $('topPlayerName').textContent=manual?colorName(orientation==='w'?'b':'w'):`${engineName()}`;
  $('bottomPlayerName').textContent=manual?colorName(orientation):'Kamu';
  $('yourColor').textContent=manual?'Kamu kendalikan':colorName(human);
  $('botLevel').textContent=manual?'Kamu kendalikan':levels[botSkill][0];
  $('botDetail').textContent=manual?'Mode kontrol penuh':(botSkill==='heaven'?'God · semua engine bersama':botSkill===20?'Engine maksimal · tanpa kesalahan sengaja':botSkill==='sacrifice'?'Sacrifice nekat · sering blunder tak terduga':botSkill==='adaptive'?'Adaptif · ritme manusia campuran':`Gaya manusia · Level ${levels[botSkill][1]}`);
  $('botLevelSelect').value=String(botSkill);
  $('botLevelSelect').closest('.bot-level-row').hidden=manual;
  $('botLevelSelect').disabled=busy||analyzing;
  renderEngineChoice();
  $('humanAccuracyLabel').textContent=manual?'PUTIH':'KAMU';
  $('botAccuracyLabel').textContent=manual?'HITAM':engineName().toUpperCase();
  $('turnIndicator').style.background=!ended&&controlsTurn()?'var(--accent)':'var(--line)';
  $('turnIndicator').classList.toggle('loading',busy||analyzing);
  $('engineBadge').innerHTML=engine.ready?'Engine siap':'Memuat engine…';
  $('undoBtn').disabled=busy||analyzing||ended||!history().length;
  $('analyzeBtn').disabled=busy||analyzing||!engine.ready||!history().length;
  $('reviewStart').disabled=$('analyzeBtn').disabled;
  $('analyzeBtn').textContent=analysis?'Lihat laporan analisis':ended?'Analisis permainan':'Akhiri & analisis';
  document.querySelectorAll('.new-trigger').forEach(b=>b.disabled=analyzing);
  $('importBtn').disabled=busy||analyzing;
  if(analysis)renderReviewDetail();
}
function currentHint() {
  return hintsEnabled && !busy && !ended && !analyzing && controlsTurn() && position===history().length && coach.state.status==='ready' && coach.state.fen===game.fen() && coach.state.skill===hintSkill && coach.state.style===hintStyle && coach.state.orientation===orientation && coach.state.favorBottom===favorBottom ? coach.state : null;
}
function drawHintArrow(hint) {
  const arrow=$('hintArrow');
  arrow.toggleAttribute('hidden',!hint);
  if(!hint){arrow.replaceChildren();return;}
  const center=square=>{
    const file=square.charCodeAt(0)-97,rank=Number(square[1]);
    return [(orientation==='w'?file:7-file)*100+50,(orientation==='w'?8-rank:rank-1)*100+50];
  };
  const [x1,y1]=center(hint.move.from),[x2,y2]=center(hint.move.to);
  const length=Math.hypot(x2-x1,y2-y1),inset=22;
  const endX=x2-(x2-x1)/length*inset,endY=y2-(y2-y1)/length*inset;
  arrow.innerHTML=`<defs><marker id="hintArrowHead" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 Z" fill="#d98a12"/></marker></defs><line x1="${x1}" y1="${y1}" x2="${endX}" y2="${endY}" stroke="#f7e8c8" stroke-width="15" stroke-linecap="round" opacity=".7"/><line x1="${x1}" y1="${y1}" x2="${endX}" y2="${endY}" stroke="#d98a12" stroke-width="9" stroke-linecap="round" marker-end="url(#hintArrowHead)" opacity=".9"/>`;
}
function renderHint() {
  const hint=currentHint();
  $('hintLevel').value=String(hintSkill);
  const heaven=hintSkill==='heaven';
  $('hintStyle').value=heaven?'god':hintStyle;$('hintStyle').disabled=heaven;
  $('favorBottom').checked=favorBottom;
  const topColor=orientation==='w'?'b':'w';
  $('favorBottomNote').textContent=(favorBottom||hintStyle==='sabotage-top')?`${colorName(orientation)} di bawah: mengikuti gaya dan level pilihanmu. ${colorName(topColor)} di atas: rekomendasi dilemahkan.${!favorBottom?' Aktif melalui gaya Asimetris.':''}`:'Latihan normal: kedua warna mengikuti pengaturan gaya dan level.';
  $('hintStyleDescription').textContent=hintStyle==='counterattack'?'Dynamic counterattacking player · active defense':hintStyle==='nakamura'?'Opening fleksibel, komplikasi taktis, swindle & endgame praktis.':hintStyle==='petrosian'?'Menutup jalur serangan, menjaga raja, dan memblokade pion bebas.':hintStyle==='tal'?'Mikhail Tal (2.431 partai): opening tajam & pengorbanan intuitif demi serangan raja.':hintStyle==='sabotage-top'?'Saran menyesuaikan sudut pandang papan.':`Prioritas evaluasi posisi ${engineName()}.`;
  if(hintSkill==='adaptive')$('hintStyleDescription').textContent+=' Adaptif mengukur akurasi lawan selama partai: saran menguat saat lawan bermain bagus dan melonggar saat lawan sering salah.';
  if(hintSkill==='sacrifice')$('hintStyleDescription').textContent='Level Sacrifice: selalu mengambil pengorbanan yang sehat, tidak melepas skakmat atau keunggulan besar, akurasi rata-rata 80-an persen, langkah berganti-ganti tiap partai, dan serius saat tertinggal.';
  if(heaven)$('hintStyleDescription').textContent='Gaya God: semua engine berpikir bersama, lalu tiap usulan diuji ulang dan yang terkuat dipilih. Kalau ada skakmat, yang tercepat dicari. Tanpa kesalahan sengaja. Butuh beberapa detik per langkah.';
  $('hintToggle').setAttribute('aria-pressed',String(hintsEnabled));
  $('hintToggle').textContent=hintsEnabled?'Aktif':'Nonaktif';
  $('hintToggle').setAttribute('aria-label',hintsEnabled?'Nonaktifkan rekomendasi langkah':'Aktifkan rekomendasi langkah');
  $('hintResult').hidden=!hint;
  $('selectHintBtn').disabled=$('playHintBtn').disabled=!hint;
  $('retryHintBtn').hidden=true;
  $('hintCard').classList.toggle('hint-ready',Boolean(hint));
  $('hintCard').classList.toggle('hint-brilliant',Boolean(hint?.brilliant));
  let message='Rekomendasi otomatis saat giliranmu.';
  if(!hintsEnabled) message='Saran dimatikan. Aktifkan untuk melihat langkah terbaik.';
  else if(ended||game.isGameOver()||analyzing) message='Sesi selesai. Lihat rekomendasi tiap langkah di tab Analisis.';
  else if(position!==history().length) message='Kembali ke posisi terkini (›|) untuk melihat saran.';
  else if(!engine.ready) message='Menunggu engine siap…';
  else if(busy||!controlsTurn()) message=`Saran diperbarui setelah ${engineName()} bergerak.`;
  else if(coach.state.status==='loading') message=heaven?'Semua engine sedang berpikir bersama…':`Mencari saran level ${levels[hintSkill][0]}…`;
  else if(coach.state.status==='error') {message='Saran belum tersedia. '+coach.state.message;$('retryHintBtn').hidden=false;}
  else if(hint) {
    const levelLabel=hintSkill==='adaptive' && hint.effectiveSkill!=null ? (hint.adapted ? `Adaptif (lawan ${hint.adapted.rival}%)` : 'Adaptif') : levels[hintSkill][0];
    message=hintSkill===20?'Pilihan terkuat engine untukmu':`Saran level ${levelLabel} untukmu`;
    if(hintStyle==='counterattack')message=`Serangan balik · ${levelLabel}`;
    if(hintStyle==='petrosian')message=`Gaya Petrosian · ${levelLabel}`;
    if(hintStyle==='nakamura')message=`Gaya Nakamura · ${levelLabel}`;
    if(hintStyle==='tal')message=`Gaya Mikhail Tal · ${levelLabel}`;
    if(hintSkill==='sacrifice')message=`Saran level ${levelLabel} untukmu`;
    if(playMode==='manual') message=`Saran untuk ${colorName(game.turn()).toLowerCase()} · ${levelLabel}`;
    if(hint.weakened)message=`Saran untuk ${colorName(game.turn()).toLowerCase()} di atas · Dilemahkan · ${levelLabel}`;
    if(heaven&&!hint.weakened)message='Heaven · gaya God';
    if($('hintMove').textContent!==hint.move.san&&!reducedMotion)$('hintMove').animate?.([{transform:'rotateX(-90deg)',opacity:0},{transform:'none',opacity:1}],{duration:320,easing:'cubic-bezier(.2,.8,.2,1)'});
    $('hintMove').textContent=hint.move.san;
    $('hintDetail').textContent=`${pieceNames[hint.move.piece]} ${hint.move.from} → ${hint.move.to}${hint.move.promotion?' · promosi '+pieceNames[hint.move.promotion]:''}`;
    $('hintMeta').textContent=`Posisi putih ${displayScore(hint.white)} · Depth ${hint.depth}${hint.council?` · ${hint.council} engine`:engine.name==='auto'?` · ${ENGINES[hint.engine].label}`:''}`;
    if(hintSkill==='adaptive'&&!hint.weakened&&hint.corpus?.status==='unavailable')$('hintMeta').textContent+=' · Data partai belum tersedia; pola posisi aktif.';
    $('hintReason').textContent=hint.reason;
    if(['nakamura','petrosian','tal'].includes(hintStyle)&&hint.phase){const phaseName={opening:'Opening',middlegame:'Middlegame',endgame:'Endgame'}[hint.phase];$('hintReason').textContent=`${phaseName}: ${hint.reason}`;}
  }
  $('hintStatus').textContent=message;
}
function refreshHint() {
  if(hintsEnabled&&engine.ready&&hintSkill==='heaven'&&summonCrew())return;
  if(!hintsEnabled||!engine.ready||busy||ended||analyzing||game.isGameOver()||!controlsTurn()){coach.clear();renderHint();return;}
  coach.update(game.fen(),{skill:hintSkill,style:hintStyle,orientation,favorBottom,...positionContext()});
}
function moveKey(move,index) {return `${index} ${move.before} ${move.san}`;}
// Judges the move just played, by either side. Only real sacrifices cost an
// engine search; every other move returns at once.
async function celebrateBrilliant() {
  const played=history(),index=played.length-1,move=played[index];
  if(!move||!engine.ready)return;
  const uci=move.from+move.to+(move.promotion||''),token=gameToken,key=moveKey(move,index);
  if(sacrificeFinder(move.before)(uci)<2)return;
  try{if(!await judge.confirm(move.before,uci,positionContext(index)))return;}catch{return;}
  const now=history();
  if(token!==gameToken||!now[index]||moveKey(now[index],index)!==key)return;
  brilliantMoves.add(key);renderMoves();
  if(position===index+1)showBrilliant(move);
}
function showBrilliant(move) {
  if(!settings.celebrate)return;
  document.querySelector('.brilliant-banner')?.remove();
  const own=move.color===human,who=playMode==='manual'?colorName(move.color):own?'Kamu':engineName();
  const banner=document.createElement('div'),title=document.createElement('strong'),text=document.createElement('span');
  banner.className='brilliant-banner';banner.setAttribute('role','status');
  // The banner takes the half of the board away from the piece.
  const low=(orientation==='w')===(Number(move.to[1])<=4);
  banner.classList.toggle('at-top',low);
  title.textContent='Brilliant!!';text.textContent=`${who} berkorban dengan ${move.san}`;
  banner.append(title,text);$('boardSurface').append(banner);
  setTimeout(()=>banner.remove(),2600);
  if(view3d)view3d.celebrate(move.to);
  else if(!reducedMotion){const square=$('board').querySelector(`[data-square="${move.to}"]`);square?.classList.add('brilliant-square');setTimeout(()=>document.querySelector('.brilliant-square')?.classList.remove('brilliant-square'),1700);}
  playFanfare();
}
function playFanfare() {
  if(!settings.sound||!audio)return;
  try{[659,831,988,1319].forEach((pitch,i)=>{const osc=audio.createOscillator(),gain=audio.createGain(),at=audio.currentTime+i*.09;osc.type='triangle';osc.frequency.value=pitch;gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(Math.max(.0002,.0018*settings.volume),at+.02);gain.gain.exponentialRampToValueAtTime(.001,at+.5);osc.connect(gain);gain.connect(audio.destination);osc.start(at);osc.stop(at+.5);});}catch{}
}
function navigate(index) {position=Math.max(0,Math.min(history().length,index));selected=null;render();}
function playTone(capture=false) {
  if(!settings.sound)return;
  try{audio??=new (window.AudioContext||window.webkitAudioContext)();audio.resume();const osc=audio.createOscillator(),gain=audio.createGain();osc.type='sine';osc.frequency.setValueAtTime(capture?330:540,audio.currentTime);gain.gain.setValueAtTime(Math.max(.0011,.0016*settings.volume),audio.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.1);osc.connect(gain);gain.connect(audio.destination);osc.start();osc.stop(audio.currentTime+.1);}catch{}
}
function canInteractBoard() {
  return !busy && !ended && !analyzing && (playMode !== 'bot' || engine.ready) && controlsTurn() && !game.isGameOver();
}
function tryPlayMove(from, to) {
  const candidates = game.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!candidates.length) return false;
  if (settings.autoQueen && candidates.some(m => m.promotion)) { makeHumanMove({ from, to, promotion: 'q' }); return true; }
  if (candidates.some(m => m.promotion)) {
    pendingPromotion = { from, to };
    $('promotionChoices').replaceChildren();
    for (const type of ['q', 'r', 'b', 'n']) {
      const b = document.createElement('button');
      b.setAttribute('aria-label', pieceNames[type]);
      b.innerHTML = `<img src="pieces/${game.turn()}${type.toUpperCase()}.svg" alt="${pieceNames[type]}">`;
      b.onclick = () => {
        const move = { ...pendingPromotion, promotion: type };
        pendingPromotion = null;
        $('promotionDialog').close();
        makeHumanMove(move);
      };
      $('promotionChoices').append(b);
    }
    $('promotionDialog').showModal();
    return true;
  }
  makeHumanMove({ from, to });
  return true;
}
function squareAtPoint(clientX, clientY) {
  if (view3d) return view3d.squareAt(clientX, clientY);
  const el = document.elementFromPoint?.(clientX, clientY)?.closest?.('.square');
  if (el?.dataset?.square) return el.dataset.square;
  const rect = $('board').getBoundingClientRect?.();
  if (!rect || !rect.width || !rect.height) return null;
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
  const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
  const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
  const file = orientation === 'w' ? col : 7 - col;
  const rank = orientation === 'w' ? 8 - row : row + 1;
  return String.fromCharCode(97 + file) + rank;
}
function clearDragVisuals(state = dragState) {
  if (state?.ghost) state.ghost.remove();
  view3d?.endDrag();
  document.querySelectorAll('.square.drag-over,.square.dragging').forEach(el => el.classList.remove('drag-over', 'dragging'));
}
function startDrag(square, button, event) {
  if ((event.button !== undefined && event.button !== 0) || !canInteractBoard() || position !== history().length) return;
  const piece = game.get(square);
  if (!piece || piece.color !== game.turn()) return;
  clearDragVisuals();
  const rect = button.getBoundingClientRect();
  dragState = {
    from: square,
    src: `pieces/${piece.color}${piece.type.toUpperCase()}.svg`,
    size: rect.width || 64,
    startX: event.clientX,
    startY: event.clientY,
    pointerId: event.pointerId,
    active: false,
    ghost: null,
  };
}
function onDragMove(event) {
  if (!dragState || (event.pointerId !== undefined && dragState.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
  if (!dragState.active) {
    if (Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) < 6) return;
    dragState.active = true;
    selected = dragState.from;
    renderBoard();
    if (view3d) { view3d.dragTo(dragState.from, event.clientX, event.clientY); return; }
    const ghost = document.createElement('img');
    ghost.className = 'drag-piece';
    ghost.src = dragState.src;
    ghost.alt = '';
    ghost.draggable = false;
    ghost.style.width = `${dragState.size * 0.9}px`;
    ghost.style.height = `${dragState.size * 0.9}px`;
    document.body.append(ghost);
    dragState.ghost = ghost;
  }
  if (view3d) { view3d.dragTo(dragState.from, event.clientX, event.clientY); return; }
  dragState.ghost.style.left = `${event.clientX}px`;
  dragState.ghost.style.top = `${event.clientY}px`;
  const target = squareAtPoint(event.clientX, event.clientY);
  document.querySelectorAll('.square.drag-over').forEach(el => el.classList.remove('drag-over'));
  if (target && game.moves({ square: dragState.from, verbose: true }).some(m => m.to === target)) {
    $('board').querySelector(`[data-square="${target}"]`)?.classList.add('drag-over');
  }
}
function finishDrag(event, canceled = false) {
  if (!dragState || (event.pointerId !== undefined && dragState.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
  const state = dragState;
  dragState = null;
  clearDragVisuals(state);
  if (!state.active) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  if (canceled) {
    selected = null;
    renderBoard();
    return;
  }
  const target = squareAtPoint(event.clientX, event.clientY);
  if (!target || target === state.from) {
    selected = state.from;
    renderBoard();
    return;
  }
  droppedByHand = true;
  if (!tryPlayMove(state.from, target)) {
    selected = null;
    renderBoard();
  }
  droppedByHand = false;
}
window.addEventListener('pointermove', onDragMove);
window.addEventListener('pointerup', event => finishDrag(event, false));
window.addEventListener('pointercancel', event => finishDrag(event, true));
function onSquare(square) {
  if (suppressClick) { suppressClick = false; return; }
  if (!canInteractBoard()) return;
  if(position!==history().length){notify('Kembali ke langkah terakhir (›|) untuk melanjutkan permainan.');return;}
  const piece=game.get(square);
  if(selected===square){selected=null;renderBoard();return;}
  if(selected && tryPlayMove(selected, square)) return;
  selected=piece?.color===game.turn()?square:null;renderBoard();
}
function makeHumanMove(move) {
  try{const played=game.move(move);coach.clear();selected=null;position=history().length;notify();playTone(Boolean(played.captured));persist();render();$('moves').scrollTop=$('moves').scrollHeight;celebrateBrilliant();if(game.isGameOver())finishAutomatic();else playBot();}catch{notify('Langkah tidak legal. Pilih petak yang ditandai.');}
}
// Heaven needs every engine, so it moves the engine choice to Otomatis.
function summonCrew() {
  if(engine.name==='auto'||busy||analyzing||!(hintSkill==='heaven'||(playMode==='bot'&&botSkill==='heaven')))return false;
  chooseEngine('auto');notify('Level Heaven memakai semua engine, jadi engine dipindah ke Otomatis.');
  return true;
}
async function playBot() {
  if(busy||ended||analyzing||game.isGameOver())return;
  if(playMode==='manual'||game.turn()===human){refreshHint();return;}
  if(!engine.ready||summonCrew())return;
  coach.clear();
  busy=true;render();const token=gameToken,policyRevision=sidePolicyRevision;
  let retryPolicy=false;
  try {
    const effectiveSkill=botSkill==='adaptive'?resolveAdaptiveSkill(game.fen(),{ply:history().length,tracker:botTracker}):botSkill;
    const profile=getLevelProfile(effectiveSkill);
    const engineSkill=typeof effectiveSkill==='number'?effectiveSkill:(profile.engineSkill??5);
    const sacrificeMode=botSkill==='sacrifice';
    const heaven=botSkill==='heaven';
    const weakened=!sacrificeMode&&!heaven&&isWeakenedSide(game.turn(),orientation,{favorBottom});
    const search=weakened?weakSideSearch(profile):botSkill==='adaptive'?adaptiveSearch(profile,profile.multiPV,{fen:game.fen()}):{skill:engineSkill,time:profile.time,depth:profile.depth,multiPV:profile.multiPV};
    const [result,corpus,talMoves]=await Promise.all([heaven?engine.council(game.fen(),positionContext()):engine.turn({fen:game.fen(),moves:positionContext().moves,full:effectiveSkill===20}).search(game.fen(),{...search,...positionContext()}),botSkill==='adaptive'&&!weakened?gameCorpus.lookup(game.fen()):null,sacrificeMode?talHistory(game.fen()):[]]);
    if(token!==gameToken)return;
    if(policyRevision!==sidePolicyRevision){retryPolicy=true;return;}
    const practical=botSkill==='adaptive'&&!weakened?practicalCandidates(game.fen(),result,{...positionContext(),maxConcession:effectiveSkill===20?0:60,playForWin:false}):result;
    const choose=botSkill==='adaptive'?chooseAdaptiveMove:chooseHumanMove;
    const preferredMove=sacrificeMode?chooseTal(game.fen(),practical,{skill:'sacrifice',ply:history().length,history:talMoves}):null;
    const selectedMove=heaven?result:weakened?chooseWorstMove(game.fen(),result):choose(game.fen(),practical,{skill:effectiveSkill,ply:history().length,...positionContext(),tracker:botTracker,corpus,preferredMove,preferAggressive:sacrificeMode});
    if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(selectedMove.uci||''))throw new Error('Engine tidak mengembalikan langkah yang valid.');
    const m=selectedMove.uci;const played=game.move({from:m.slice(0,2),to:m.slice(2,4),promotion:m[4]||'q'});
    position=history().length;playTone(Boolean(played.captured));persist();
  }catch(error){if(token===gameToken)notify(error.message);}
  finally{if(token===gameToken){busy=false;render();$('moves').scrollTop=$('moves').scrollHeight;if(!retryPolicy)celebrateBrilliant();if(game.isGameOver())finishAutomatic();else if(retryPolicy)playBot();else refreshHint();}}
}
function newGame() {
  if(!analyzing)archiveGame();
  record=freshRecord();
  coach.clear();coach.resetTracker();botTracker.reset();brilliantMoves.clear();
  gameToken++;game=new Chess();customInitial=false;playMode=$('newMode').value==='manual'?'manual':'bot';human=$('color').value; if(human==='random')human=Math.random()<.5?'w':'b';orientation=human;
  botSkill=parseSkill($('botDifficulty').value,20);
  hintSkill=parseSkill($('difficulty').value,20);
  try{localStorage.setItem('pion-bot-level',String(botSkill));localStorage.setItem('pion-hint-level',String(hintSkill));}catch{}position=0;selected=null;busy=false;ended=false;analysis=null;evaluations=[];
  $('reviewIntro').hidden=false;$('reviewContent').hidden=true;switchTab('game');notify();persist();render();playBot();
}
function changePlayMode(mode) {
  if(analyzing||mode===playMode)return;
  gameToken++;coach.clear();busy=false;selected=null;
  playMode=mode==='manual'?'manual':'bot';
  if(playMode==='bot'){human=game.turn();orientation=human;}
  persist();render();if(analysis)completeReview();
  notify(playMode==='manual'?'Kontrol penuh aktif. Kamu menggerakkan putih dan hitam secara bergantian.':`Mode lawan bot aktif. Kamu memainkan ${colorName(human).toLowerCase()}; bot memakai level ${levels[botSkill][0]}.`);
  playBot();
}
function renderNewMode() {
  const manual=$('newMode').value==='manual';
  $('botDifficulty').disabled=manual;
  $('colorLabel').textContent=manual?'Sudut pandang papan':'Main sebagai';
  $('color').options[0].textContent=manual?'Putih di bawah':'Putih · kamu mulai';
  $('color').options[1].textContent=manual?'Hitam di bawah':'Hitam · bot mulai';
  $('newModeNote').textContent=manual?'Kamu menggerakkan kedua warna sesuai giliran. Saran tersedia untuk putih maupun hitam.':'Level 1–3 meniru permainan manusia (Santai sering miss/bad, Menengah lebih jarang, Menantang lebih konsisten) dengan batas evaluasi & jeda antarkesalahan; Maksimal mempertahankan pilihan akhir engine.';
}
function switchTab(tab) {$('gamePanel').hidden=tab!=='game';$('reviewPanel').hidden=tab!=='review';$('gameTab').classList.toggle('active',tab==='game');$('reviewTab').classList.toggle('active',tab==='review');}
function requestAnalysis() {if(!history().length){notify('Mainkan setidaknya satu langkah terlebih dahulu.');return;}if(analysis){switchTab('review');return;}if(ended||game.isGameOver())analyzeGame();else $('endDialog').showModal();}
function finishAutomatic() {if(ended||analyzing)return;ended=true;persist();render();if(engine.ready)analyzeGame();}
function resultTitle() {if(game.isCheckmate())return playMode==='manual'?`${colorName(game.turn()==='w'?'b':'w')} menang`:game.turn()===human?`${engineName()} menang`:'Kamu menang';if(game.isDraw())return drawReason(game)?.title || 'Permainan remis';return 'Sesi latihan selesai';}
function renderDrawReason() {const draw=drawReason(game);$('resultReason').textContent=draw?.explanation || '';$('resultReason').hidden=!draw;}
function terminalEval(chess) {if(chess.isCheckmate())return {white:chess.turn()==='w'?-100000:100000,depth:0,bestmove:null};if(chess.isDraw())return {white:0,depth:0,bestmove:null};return null;}
function brilliantMove(move,before,after) {
  const sign=move.color==='w'?1:-1;
  return isBrilliant(2,before*sign,after*sign)&&sacrificeFinder(move.before)(move.from+move.to+(move.promotion||''))>=2;
}
async function analyzeGame() {
  if(analyzing||busy||!engine.ready)return;
  coach.clear();
  ended=true;analyzing=true;selected=null;analysis=null;evaluations=[];persist();switchTab('review');$('reviewIntro').hidden=true;$('reviewContent').hidden=false;$('reviewMoves').replaceChildren();$('humanAccuracy').textContent='—';$('botAccuracy').textContent='—';$('resultTitle').textContent=resultTitle();render();
  renderDrawReason();
  const reviewedMoves=history();
  const positions=Array.from({length:reviewedMoves.length+1},(_,i)=>fenAt(i));
  const reviewBoard=new Chess(initialFen());
  try {
    for(let i=0;i<positions.length;i++) {
      $('analysisStatus').textContent=`Menganalisis posisi ${i+1} dari ${positions.length}…`;
      const board=reviewBoard;
      let evaluation=terminalEval(board);
      if(!evaluation){const result=await engine.search(positions[i],{skill:20,time:700,depth:14,...positionContext(i)});evaluation={...result,white:whiteScore(result,board.turn())};}
      evaluations.push(evaluation);$('analysisProgress').style.width=`${100*(i+1)/positions.length}%`;drawChart();if(position===i)renderBoard();
      const next=reviewedMoves[i];if(next)reviewBoard.move({from:next.from,to:next.to,promotion:next.promotion});
    }
    const details=history().map((move,i)=>({...moveAccuracy(evaluations[i].white,evaluations[i+1].white,move.color),color:move.color,san:move.san,bestmove:evaluations[i].bestmove,brilliant:brilliantMove(move,evaluations[i].white,evaluations[i+1].white)}));
    analysis={historyAware:true,evaluations,details};completeReview();archiveGame();persist();
  }catch(error){$('analysisStatus').textContent=error.message;$('moveReview').innerHTML='<p>Analisis belum selesai. Pilih Analisis permainan untuk mencoba lagi.</p>';notify(error.message);}
  finally{analyzing=false;render();}
}
function meanAccuracy(color){const values=analysis.details.filter(m=>m.color===color);return values.length?(values.reduce((sum,m)=>sum+m.accuracy,0)/values.length).toFixed(1)+'%':'—';}
function completeReview() {
  $('reviewIntro').hidden=true;$('reviewContent').hidden=false;$('resultTitle').textContent=resultTitle();$('analysisProgress').style.width='100%';
  renderDrawReason();
  $('humanAccuracy').textContent=meanAccuracy(playMode==='manual'?'w':human);$('botAccuracy').textContent=meanAccuracy(playMode==='manual'?'b':human==='w'?'b':'w');
  const depths=analysis.evaluations.filter(e=>e.depth>0).map(e=>e.depth);
  const brilliants=analysis.details.filter(detail=>detail.brilliant).length;
  $('analysisStatus').textContent=`${analysis.details.length} langkah ditinjau${brilliants?` · ${brilliants} brilliant`:''} · Depth ${depths.length?Math.min(...depths)+'–'+Math.max(...depths):'terminal'}`;
  $('reviewMoves').replaceChildren();history().forEach((move,i)=>{const button=document.createElement('button');const q=quality(analysis.details[i].loss,analysis.details[i].brilliant);button.className=q.className;button.dataset.index=i+1;button.textContent=`${move.before.split(' ')[5]}${move.color==='w'?'.':'…'} ${move.san}`;button.title=q.label;button.onclick=()=>navigate(i+1);$('reviewMoves').append(button);});drawChart();renderReviewDetail();
}
function renderReviewDetail() {
  document.querySelectorAll('#reviewMoves button').forEach(b=>b.classList.toggle('active',Number(b.dataset.index)===position));
  const index=position-1,move=history()[index],detail=analysis?.details[index];
  if(!move||!detail){$('moveReview').innerHTML='<p>Posisi awal. Pilih langkah di bawah untuk melihat ulasan.</p>';return;}
  const q=quality(detail.loss,detail.brilliant);let best='—';
  try {const board=new Chess(move.before),uci=detail.bestmove;if(uci&&uci!=='(none)')best=board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'}).san;}catch{}
  $('moveReview').replaceChildren();const title=document.createElement('strong');title.textContent=`${move.san} · ${q.label}`;
  const text=document.createElement('p');text.textContent=`Evaluasi ${displayScore(evaluations[position].white)} · Akurasi langkah ${detail.accuracy.toFixed(1)}%`;
  const small=document.createElement('small');small.textContent=`Pilihan terbaik engine: ${best} · ${playMode==='manual'?'Langkah '+colorName(move.color).toLowerCase():move.color===human?'Langkahmu':`Langkah ${engineName()}`}`;
  $('moveReview').append(title,text,small);
}
function drawChart() {
  if(!evaluations.length)return;
  const width=360,height=90,pad=7,denom=Math.max(1,history().length);
  const points=evaluations.map((e,i)=>[pad+i*(width-2*pad)/denom,height/2-Math.tanh(e.white/500)*(height/2-pad)]);
  const path=points.map((p,i)=>`${i?'L':'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  $('evalChart').innerHTML=`<path d="M0 45H360" stroke="#3b5f63" stroke-dasharray="3 4"/><path d="${path} L${points.at(-1)[0]},90 L7,90 Z" fill="#8fd0c4" opacity=".12"/><path d="${path}" fill="none" stroke="#8fd0c4" stroke-width="2" stroke-linejoin="round"/>`;
}
$('newForm').addEventListener('submit',event=>{if(event.submitter?.value==='start')newGame();});
document.querySelectorAll('.new-trigger').forEach(button=>button.onclick=()=>{$('newMode').value=playMode;$('botDifficulty').value=String(botSkill);$('difficulty').value=String(hintSkill);$('color').value=human;renderNewMode();$('newDialog').showModal();});
$('newMode').onchange=renderNewMode;
$('playMode').onchange=()=>changePlayMode($('playMode').value);
$('botLevelSelect').onchange=()=>{botSkill=parseSkill($('botLevelSelect').value,20);try{localStorage.setItem('pion-bot-level',String(botSkill));}catch{}botTracker.reset();render();};
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
$('gameTab').onclick=()=>switchTab('game');$('reviewTab').onclick=()=>switchTab('review');
$('helpBtn').onclick=()=>$('helpDialog').showModal();$('aboutBtn').onclick=()=>$('aboutDialog').showModal();
$('flipBtn').onclick=()=>{orientation=orientation==='w'?'b':'w';sidePolicyRevision++;coach.clear();render();refreshHint();};
$('view3dBtn').onclick=()=>chooseBoardView('3d');$('view2dBtn').onclick=()=>chooseBoardView('2d');
$('board').addEventListener('focusin',event=>{if(event.target.matches(':focus-visible'))view3d?.focus(event.target.dataset.square);});
$('board').addEventListener('focusout',()=>view3d?.focus(null));
$('undoBtn').onclick=()=>{if(busy||ended||analyzing)return;coach.clear();coach.resetTracker();botTracker.reset();game.undo();if(playMode==='bot'&&game.turn()!==human&&history().length)game.undo();position=history().length;selected=null;persist();render();playBot();};
$('hintToggle').onclick=()=>{hintsEnabled=!hintsEnabled;try{localStorage.setItem('pion-hints-enabled',String(hintsEnabled));}catch{}coach.clear();renderBoard();renderHint();refreshHint();};
$('hintLevel').onchange=()=>{hintSkill=parseSkill($('hintLevel').value,20);try{localStorage.setItem('pion-hint-level',String(hintSkill));}catch{}coach.clear();renderBoard();renderHint();refreshHint();};
$('hintStyle').onchange=()=>{const v=$('hintStyle').value;hintStyle=['objective','nakamura','petrosian','tal','sabotage-top'].includes(v)?v:'counterattack';try{localStorage.setItem('pion-hint-style',hintStyle);}catch{}coach.clear();renderBoard();renderHint();refreshHint();};
$('favorBottom').onchange=()=>{favorBottom=$('favorBottom').checked;sidePolicyRevision++;try{localStorage.setItem('pion-favor-bottom',String(favorBottom));}catch{}coach.clear();render();refreshHint();};
// Plays the advised move at once, promotion included.
$('playHintBtn').onclick=()=>{const hint=currentHint();if(hint)makeHumanMove({from:hint.move.from,to:hint.move.to,promotion:hint.move.promotion});};
$('selectHintBtn').onclick=()=>{const hint=currentHint();if(!hint)return;selected=hint.move.from;renderBoard();$('board').querySelector(`[data-square="${hint.move.from}"]`)?.focus();};
$('retryHintBtn').onclick=()=>refreshHint();
function renderSound() {$('soundBtn').setAttribute('aria-pressed',String(settings.sound));$('soundBtn').setAttribute('aria-label',settings.sound?'Matikan suara langkah':'Aktifkan suara langkah');}
$('soundBtn').onclick=()=>{settings.set('sound',!settings.sound);renderSound();playTone();};
renderSound();
setupSettings({
  settings, storage: browserStorage, invoke, currentView: () => boardView, onView: chooseBoardView,
  onChange: name => { renderSound(); if(name==='sound'||name==='volume')playTone(); else renderBoard(); },
  forgetLines: () => { coach.lineMemory.played.clear(); coach.lineMemory.save(); },
  forgetLessons: () => experience.clear(),
  reload: () => window.location.reload(),
});
$('firstBtn').onclick=()=>navigate(0);$('prevBtn').onclick=()=>navigate(position-1);$('nextBtn').onclick=()=>navigate(position+1);$('lastBtn').onclick=()=>navigate(history().length);
$('analyzeBtn').onclick=requestAnalysis;$('reviewStart').onclick=requestAnalysis;$('confirmAnalyze').onclick=()=>{$('endDialog').close();analyzeGame();};
$('exportBtn').onclick=()=>{
  const url=URL.createObjectURL(new Blob([currentPgn()],{type:'application/x-chess-pgn'}));const a=document.createElement('a');a.href=url;a.download=fileName({...playerNames(),date:new Date(record.date),result:resultOf(game)});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notify('PGN permainan diekspor.');
};
// The same imported game always gets the same name, so it teaches only once.
function hashMoves(text){let hash=5381;for(const letter of text)hash=(hash*33^letter.charCodeAt(0))>>>0;return hash.toString(36);}
$('historyBtn').onclick=()=>{renderHistory(experience,{onOpen:openEarlierGame});$('historyDialog').showModal();};
$('exportAll').onclick=()=>{
  const url=URL.createObjectURL(new Blob([experience.games.map(entry=>entry.pgn).filter(Boolean).join('\n')],{type:'application/x-chess-pgn'}));const a=document.createElement('a');a.href=url;a.download='crescendo-semua-partai.pgn';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$('importBtn').onclick=()=>{$('importError').textContent='';$('importDialog').showModal();};
$('confirmImport').onclick=()=>{try{const text=$('importText').value.trim();if(!text)throw new Error('Tempel FEN atau PGN terlebih dahulu.');const next=new Chess();if(text.split(/\s+/).length===6&&text.includes('/'))next.load(text);else next.loadPgn(text);if(!analyzing)archiveGame();coach.clear();coach.resetTracker();botTracker.reset();gameToken++;game=next;record=freshRecord(next.history().length,next.history().length?`m${hashMoves(next.history().join(' '))}`:null);if(playMode==='bot'){human=game.turn();orientation=human;}position=history().length;selected=null;ended=game.isGameOver();analysis=null;evaluations=[];customInitial=true;$('reviewIntro').hidden=false;$('reviewContent').hidden=true;switchTab('game');persist();render();$('importDialog').close();notify(playMode==='manual'?'Posisi dimuat. Kamu mengendalikan kedua warna.':'Posisi berhasil dimuat. Kamu memainkan sisi yang mendapat giliran.');if(ended&&history().length)analyzeGame();else refreshHint();}catch(error){$('importError').textContent='Posisi tidak bisa dimuat. '+error.message;}};
document.addEventListener('keydown',event=>{if(document.querySelector('dialog[open]')||['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName))return;if(event.key==='ArrowLeft'){event.preventDefault();navigate(position-1);}if(event.key==='ArrowRight'){event.preventDefault();navigate(position+1);}});
restore();render();if(analysis)completeReview();
if(boardView==='3d')showBoardView('3d');else renderBoardView();
engine.onCrew=size=>{$('engineStatus').textContent=`Otomatis siap dipakai dengan ${size} engine.`;};
let engineToken=0;
async function startEngine() {
  // Another engine may be chosen while this one is still downloading.
  const name=engine.name,token=++engineToken,current=()=>token===engineToken;
  const progress=text=>{$('engineBadge').textContent=text;$('engineStatus').textContent=text;};
  renderEngineChoice();progress(`Menyiapkan ${ENGINES[name].label}…`);
  try{
    await engine.init(percent=>{if(current())progress(percent<100?`Mengunduh ${ENGINES[name].label} ${percent}%`:`Menyiapkan ${ENGINES[name].label}…`);});
    if(!current())return;
    notify();$('engineStatus').textContent=name==='auto'?'Otomatis siap dipakai. Engine lain menyusul di latar belakang.':`${ENGINES[name].label} siap dipakai.`;
    render();if(!ended&&game.isGameOver())finishAutomatic();else playBot();
  }catch(error){if(!current())return;progress('Engine gagal dimuat');$('turnText').textContent=playMode==='manual'?status():'Muat ulang untuk mencoba kembali';notify(error.message);}
}
function renderEngineChoice() {
  const locked=busy||analyzing;
  for(const input of document.querySelectorAll('[name=engine]')){input.checked=input.value===engine.name;input.disabled=locked&&!input.checked;}
  $('engineLocked').hidden=!locked;
  view3d?.nameplate(engineName());
}
function chooseEngine(name) {
  if(name===engine.name||busy||analyzing)return;
  coach.clear();engine.use(name);
  try{localStorage.setItem('pion-engine',name);}catch{}
  render();startEngine();
}
// The radios exist before the first engine starts.
$('engineChoice').append(...Object.entries(ENGINES).map(([name,{label,note,mb,about}])=>{
  const row=document.createElement('label'),input=document.createElement('input'),text=document.createElement('span'),small=document.createElement('small');
  row.className='pref';input.type='radio';input.name='engine';input.value=name;input.onchange=()=>chooseEngine(name);
  small.textContent=about??`Versi ${note} · unduhan ${mb} MB`;text.append(label,small);row.append(text,input);return row;
}));
startEngine();
