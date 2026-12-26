import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { LiveCoach } from '../dist/hints.js';
import { chooseCounterattack } from '../dist/counterplay.js';

const fen='4r1k1/5pp1/8/8/8/8/5PPP/4R1K1 w - - 0 1';
const candidates=[{move:'g1f1',cp:40,mate:null,depth:12},{move:'e1e8',cp:25,mate:null,depth:12}];
const result={bestmove:'g1f1',cp:40,mate:null,depth:12,candidates};
const dynamic=chooseCounterattack(fen,result,{skill:20});
assert.equal(dynamic.uci,'e1e8');
assert.match(dynamic.reason,/Menangkap penyerang/);
assert.equal(dynamic.loss,15);
const unsound={...result,candidates:[candidates[0],{...candidates[1],cp:-500}]};
assert.equal(chooseCounterattack(fen,unsound,{skill:20}).uci,'g1f1');
const casual={...result,candidates:[candidates[0],{...candidates[1],cp:-60}]};
assert.equal(chooseCounterattack(fen,casual,{skill:0}).uci,'e1e8');
assert.equal(chooseCounterattack(fen,casual,{skill:20}).uci,'g1f1');
console.log('PASS: counterattacks are preferred within the strength budget; unsound attacks are rejected at maximum strength.');

const black='4r1k1/5ppp/8/8/8/8/5PP1/4R1K1 b - - 0 1';
assert.equal(chooseCounterattack(black,{candidates:[{move:'g8f8',cp:40,depth:12},{move:'e8e1',cp:25,depth:12}]},{skill:20}).uci,'e8e1');
const checked='4r1k1/8/8/1B6/8/8/8/4K3 w - - 0 1';
assert.equal(new Chess(checked).isCheck(),true);
assert.equal(chooseCounterattack(checked,{candidates:[{move:'b5c6',cp:2000},{move:'e1d1',cp:30},{move:'b5e8',cp:10}]},{skill:20}).uci,'b5e8');
const forcedWin={candidates:[{move:'e1d1',cp:100000,mate:3},{move:'b5e8',cp:1000}]};
assert.equal(chooseCounterattack(checked,forcedWin,{skill:20}).uci,'e1d1');
const forcedLoss={candidates:[{move:'e1d1',cp:-100000,mate:-6},{move:'b5e8',cp:-100000,mate:-2}]};
assert.equal(chooseCounterattack(checked,forcedLoss,{skill:20}).uci,'e1d1');
console.log('PASS: both colors support active defense, check must be answered, and known mating outcomes take priority.');

const searchOptions=[];
const coach=new LiveCoach({search:async(_fen,options)=>{searchOptions.push(options);return result;}});
await coach.update(fen,{style:'counterattack',skill:20});
assert.equal(searchOptions[0].multiPV,5);
assert.equal(coach.state.move.from,'e1');
assert.equal(coach.state.move.to,'e8');
assert.equal(coach.state.white,25);
await coach.update(fen,{style:'objective',skill:20});
assert.equal(searchOptions[1].multiPV,1);
assert.equal(coach.state.move.san,'Kf1');
console.log('PASS: changing style recomputes advice and reports the chosen candidate evaluation.');

const commands=[];
globalThis.Worker=class{
  postMessage(command){
    commands.push(command);
    if(command==='uci')queueMicrotask(()=>this.onmessage({data:'uciok'}));
    if(command==='isready')queueMicrotask(()=>this.onmessage({data:'readyok'}));
    if(command.startsWith('setoption name MultiPV value '))this.multiPV=Number(command.split(' ').at(-1));
    if(command.startsWith('go '))queueMicrotask(()=>{
      this.onmessage({data:'info depth 10 multipv 1 score cp 40 pv g1f1'});
      if(this.multiPV>1)this.onmessage({data:'info depth 10 multipv 2 score cp 25 pv e1e8'});
      this.onmessage({data:'info depth 11 multipv 1 score cp 50 pv g1f1'});
      this.onmessage({data:'bestmove g1f1'});
    });
  }
  terminate(){}
};
const fake=new Engine();await fake.init();
const parsed=await fake.search(fen,{multiPV:5});
assert.equal(parsed.candidates.length,2);
assert.ok(parsed.candidates.every(candidate=>candidate.depth===10),'different search depths must not be compared');
const objective=await fake.search(fen);
assert.equal(objective.candidates.length,1);
assert.equal(objective.candidates[0].depth,11);
assert.ok(commands.includes('setoption name MultiPV value 1'));
console.log('PASS: MultiPV compares candidates from one completed iteration and resets for ordinary bot/analysis searches.');

let child;
globalThis.Worker=class{
  constructor(){
    child=this.child=spawn(process.execPath,['tests/engine-cli.mjs']);
    let buffer='';
    this.child.stdout.on('data',chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf('\n'))>=0){const data=buffer.slice(0,end);buffer=buffer.slice(end+1);this.onmessage?.({data});}});
    this.child.on('error',error=>this.onerror?.(error));
  }
  postMessage(command){this.child.stdin.write(command+'\n');}
  terminate(){this.child.kill();}
};
try{
  const engine=new Engine();await engine.init();
  const actual=await engine.search(fen,{skill:20,time:700,depth:14,multiPV:5});
  assert.ok(actual.candidates.length>=2);
  assert.ok(actual.candidates.every(candidate=>candidate.depth===actual.candidates[0].depth));
  const selected=chooseCounterattack(fen,actual,{skill:20});
  const played=new Chess(fen).move({from:selected.uci.slice(0,2),to:selected.uci.slice(2,4),promotion:selected.uci[4]||'q'});
  assert.ok(played);
  assert.ok(selected.loss<=35);
  console.log(`PASS: real Reckless produced ${actual.candidates.length} candidates; dynamic advice ${played.san} is legal within the maximum-strength evaluation budget.`);
}finally{child?.kill();}
