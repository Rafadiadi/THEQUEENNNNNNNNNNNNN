import {chooseHumanMove,getLevelProfile} from './humanize.js';
import {patternContext,movePatterns,PATTERN_NAMES} from './human-patterns.js';
import {observedPreference} from './game-corpus.js';

const uciPattern=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
const roll=rng=>Math.max(0,Math.min(.999999,Number(rng())||0));

// Human-inspired selection is restricted to Reckless-evaluated candidates.
// This is an offline heuristic, not a Maia neural network or a calibrated Elo.
export function chooseAdaptiveMove(fen,result,{skill=20,ply=0,moves=[],lastCapture=null,tracker=null,rng=Math.random,preferredMove=null,style='objective',corpus=null}={}){
 const base=chooseHumanMove(fen,result,{skill,ply,tracker,rng,preferredMove,preferAggressive:!['objective','petrosian'].includes(style)});
 if(skill===20||result.mate!=null||base.mate!=null)return base;
 const profile=getLevelProfile(skill),context=patternContext(fen,{ply,moves,lastCapture});
 const candidates=[];
 for(const candidate of result.candidates||[]){
  if(!uciPattern.test(candidate.move||'')||!Number.isFinite(candidate.cp)||candidate.mate!=null)continue;
  try{candidates.push({...candidate,patterns:movePatterns(context,candidate.move)});}catch{}
 }
 if(!candidates.length)return base;
 const bestCp=Math.max(result.cp,...candidates.map(c=>c.cp));
 const loss=candidate=>Math.max(0,bestCp-candidate.cp);
 const baseLoss=Math.max(0,bestCp-base.cp),mistake=base.mistakeType!=='none';
 const upper=mistake?(base.mistakeType==='bad'?profile.maxLossCp:Math.max(baseLoss,profile.missRange[1])):Math.min(profile.maxLossCp,Math.max(25,baseLoss));
 const lower=mistake?(base.mistakeType==='bad'?profile.badRange[0]:Math.min(25,profile.missRange[0])):0;
 const pool=candidates.filter(candidate=>loss(candidate)>=lower&&loss(candidate)<=upper&&loss(candidate)<=profile.maxLossCp);
 if(pool.length<2)return base;
 // A per-side disposition persists for the session; it does not change persona
 // every turn. History-based cues still take priority over this small bias.
 let disposition=tracker?.adaptiveDisposition?.[context.color];
 if(!disposition){
  disposition={initiative:.8+roll(rng)*.4,structure:.8+roll(rng)*.4};
  if(tracker){tracker.adaptiveDisposition??={w:null,b:null};tracker.adaptiveDisposition[context.color]=disposition;}
 }
 for(const candidate of pool){
  const scores=candidate.patterns.scores;
  const initiative=['check','doubleCheck','counterCapture','activeDefense','doubleAttack','discoveredAttack','counterplay'].reduce((n,tag)=>n+(scores[tag]||0),0);
  const structure=['development','centerPawn','fianchetto','castling','passedPush','kingActivity','rookBehindPasser'].reduce((n,tag)=>n+(scores[tag]||0),0);
  candidate.preference=candidate.patterns.score+initiative*(disposition.initiative-1)+structure*(disposition.structure-1)-loss(candidate)/(mistake?85:24)+(candidate.move===base.uci?1.2:0)+(candidate.move===preferredMove?.uci?(style==='petrosian'?3:1.5):0);
  candidate.observed=observedPreference(corpus,candidate.move,{skill,style});
  candidate.preference+=candidate.observed.score;
 }
 pool.sort((a,b)=>b.preference-a.preference||b.cp-a.cp||a.move.localeCompare(b.move));
 const temperature=skill===0 ? .9 : skill===5 ? .75 : .55,top=pool[0].preference;
 const weights=pool.map(c=>Math.exp((c.preference-top)/temperature));
 let pick=roll(rng)*weights.reduce((n,w)=>n+w,0),selected=pool.at(-1);
 for(let i=0;i<pool.length;i++){pick-=weights[i];if(pick<=0){selected=pool[i];break;}}
 const positive=selected.patterns.tags.filter(tag=>selected.patterns.scores[tag]>0).sort((a,b)=>selected.patterns.scores[b]-selected.patterns.scores[a]);
 const explanation=positive.slice(0,2).map(tag=>PATTERN_NAMES[tag]).join(' dan ');
 const styleName=style==='nakamura'?' bergaya Nakamura':style==='petrosian'?' bergaya Petrosian':style==='counterattack'||style==='sabotage-top'?' dengan serangan balik':'';
 let reason=`Adaptif${styleName}: ${explanation||'pilihan posisi yang masuk akal'}${selected.patterns.opening?` (${selected.patterns.opening})`:''}.`;
 if(style==='petrosian'&&selected.move===preferredMove?.uci)reason=preferredMove.reason;
 if(style==='nakamura'&&selected.observed.nakamura)reason+=` Tercatat ${selected.observed.nakamura} observasi langkah Nakamura pada posisi ini.`;
 else if(selected.observed.human)reason+=` Tercatat ${selected.observed.human} observasi manusia pada kelompok referensi posisi ini.`;
 return {uci:selected.move,cp:selected.cp,mate:selected.mate,depth:selected.depth,loss:loss(selected),mistakeType:base.mistakeType,reason:mistake?`${reason} Variasi manusiawi dengan ${base.mistakeType==='bad'?'kesalahan':'ketidakakuratan'} terukur.`:reason,humanPatterns:selected.patterns.tags,opening:selected.patterns.opening,observed:selected.observed};
}
