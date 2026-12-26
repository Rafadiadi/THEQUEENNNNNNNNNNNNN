import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { pickBySkill } from '../dist/engine.js';
import { moveAccuracy, whiteScore } from '../dist/analysis.js';
{
 // Higher levels must find the best of four moves more often, and level 0 still less than always.
 const options=[0,-30,-60,-100].map((cp,i)=>({cp,move:'m'+i}));
 const share=skill=>Array.from({length:4000},()=>pickBySkill(options,skill)).filter(move=>move==='m0').length/4000;
 const [low,middle,high]=[0,5,12].map(share);
 assert.ok(low<middle&&middle<high&&low>.2&&high<1,`${low} ${middle} ${high}`);
 console.log(`PASS: weaker levels pick the best move less often (${[low,middle,high].map(x=>Math.round(x*100)+'%').join(', ')}).`);
}
const child=spawn(process.execPath,['tests/engine-cli.mjs',process.argv[2]||'reckless']);
let buffer='', listeners=[];
child.stdout.on('data',data=>{buffer+=data;let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);for(const fn of [...listeners])fn(line);}});
const waitFor=(test)=>new Promise((resolve,reject)=>{const fn=line=>{if(test(line)){clearTimeout(timer);listeners=listeners.filter(x=>x!==fn);resolve(line);}};const timer=setTimeout(()=>reject(new Error('Engine timed out')),20000);listeners.push(fn);});
const send=text=>child.stdin.write(text+'\n');
try{
 const initialized=waitFor(line=>line==='uciok');send('uci');await initialized;
 const ready=waitFor(line=>line==='readyok');send('isready');await ready;
 const game=new Chess();
 for(let ply=0;ply<8;ply++){
  send('ucinewgame');send(`position fen ${game.fen()}`);
  const result=waitFor(line=>line.startsWith('bestmove '));send('go depth 10 movetime 80');const uci=(await result).split(' ')[1];
  const move=game.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]||'q'});assert.ok(move);
 }
 console.log(`PASS: real WASM engine (${process.argv[2]||'reckless'}) initialized and played 8 legal plies.`);
 const mate=new Chess('7k/8/5KQ1/8/8/8/8/8 w - - 0 1');
 send('ucinewgame');send(`position fen ${mate.fen()}`);
 const result=waitFor(line=>line.startsWith('bestmove '));send('go depth 10 movetime 200');const uci=(await result).split(' ')[1];mate.move({from:uci.slice(0,2),to:uci.slice(2,4)});assert.ok(mate.isCheckmate());console.log('PASS: engine found mate in one.');
 const copy=new Chess();copy.loadPgn(game.pgn());assert.equal(copy.fen(),game.fen());console.log('PASS: PGN round trip preserved game state.');
 assert.equal(whiteScore({cp:100},'b'),-100);assert.equal(moveAccuracy(0,0,'w').accuracy,100);assert.ok(moveAccuracy(0,-500,'w').accuracy<50);assert.ok(moveAccuracy(0,500,'b').accuracy<50);assert.equal(moveAccuracy(0,500,'w').accuracy,100);console.log('PASS: score orientation and accuracy penalize the correct player.');
 const check=new Chess();for(const san of ['f3','e5','g4','Qh4#'])check.move(san);assert.ok(check.isCheckmate());
 const castle=new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');assert.equal(castle.move('O-O').san,'O-O');
 const promotion=new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');assert.equal(promotion.move({from:'a7',to:'a8',promotion:'n'}).promotion,'n');console.log('PASS: checkmate, castling and underpromotion.');
} finally{child.kill();}
