import {Chess} from './vendor/chess.js';

const crcTable=Array.from({length:256},(_,n)=>{
 let c=n;for(let bit=0;bit<8;bit++)c=c&1?0xedb88320^(c>>>1):c>>>1;
 return c>>>0;
});

export function corpusKey(fen){return new Chess(fen).fen().split(' ').slice(0,4).join(' ');}
export function corpusPartition(key){
 let crc=0xffffffff;
 for(let i=0;i<key.length;i++)crc=crcTable[(crc^key.charCodeAt(i))&255]^(crc>>>8);
 return ((~crc)&255).toString(16).padStart(2,'0');
}

// Load only the shard needed for this position. Full FEN keys, not short hashes,
// identify positions inside a shard, so a partition collision is harmless.
export class GameCorpus {
 constructor({base=new URL('./data/game-corpus/',import.meta.url),fetcher=(...args)=>fetch(...args),maxCached=8,allowFile=false,requestTimeout=12000}={}){
  this.base=new URL(base);this.fetcher=fetcher;this.maxCached=Math.max(1,maxCached);
  this.allowFile=allowFile;this.cache=new Map();this.pending=new Map();this.manifestPromise=null;
  this.requestTimeout=Math.max(10,requestTimeout);
 }
 request(url,cache){return this.fetcher(url,{cache,signal:AbortSignal.timeout(this.requestTimeout)});}
 async manifest(){
  if(this.base.protocol==='file:'&&!this.allowFile)return null;
  if(!this.manifestPromise)this.manifestPromise=(async()=>{
   const response=await this.request(new URL('manifest.json',this.base),'no-store');
   if(!response.ok)throw new Error('Data partai belum tersedia.');
   const manifest=await response.json();
   if(manifest.format!==1||manifest.partition!=='crc32-ascii-low-byte-hex'||!manifest.version||!manifest.shards)throw new Error('Format data partai belum cocok.');
   return manifest;
  })();
  return this.manifestPromise;
 }
 async shard(prefix,manifest){
  if(this.cache.has(prefix)){
   const entry=this.cache.get(prefix);this.cache.delete(prefix);this.cache.set(prefix,entry);return entry;
  }
  if(this.pending.has(prefix))return this.pending.get(prefix);
  const task=(async()=>{
   const meta=manifest.shards[prefix];
   if(!meta||meta.file!==`shards/${prefix}.json.gz`)throw new Error('Bagian data partai belum tersedia.');
   const url=new URL(meta.file,this.base);url.searchParams.set('v',manifest.version);
   const response=await this.request(url,'force-cache');
   if(!response.ok)throw new Error('Bagian data partai gagal dimuat.');
   const buffer=await response.arrayBuffer();
   if(buffer.byteLength!==meta.bytes||!globalThis.crypto?.subtle)throw new Error('Data partai belum dapat diverifikasi.');
   const digest=await crypto.subtle.digest('SHA-256',buffer);
   const hash=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
   if(hash!==meta.sha256)throw new Error('Data partai tidak utuh. Salin ulang folder data.');
   if(typeof DecompressionStream!=='function')throw new Error('Browser belum mendukung data partai ini.');
   const text=await new Response(new Response(buffer).body.pipeThrough(new DecompressionStream('gzip'))).text();
   if(new TextEncoder().encode(text).byteLength!==meta.uncompressedBytes)throw new Error('Bagian data partai tidak utuh.');
   const entries=JSON.parse(text);
   this.cache.set(prefix,entries);
   while(this.cache.size>this.maxCached)this.cache.delete(this.cache.keys().next().value);
   return entries;
  })();
  this.pending.set(prefix,task);
  try{return await task;}finally{this.pending.delete(prefix);}
 }
 async lookup(fen){
  try{
   const key=corpusKey(fen),manifest=await this.manifest();
   if(!manifest)return {status:'unavailable',entries:[],totals:[0,0,0,0]};
   const shard=await this.shard(corpusPartition(key),manifest),raw=shard[key]||[];
   const entries=[],seen=new Set(),totals=[0,0,0,0];
   for(const entry of raw){
    if(!Array.isArray(entry)||entry.length!==5||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(entry[0])||seen.has(entry[0])||!entry.slice(1).every(n=>Number.isSafeInteger(n)&&n>=0))continue;
    seen.add(entry[0]);entries.push(entry);for(let i=0;i<4;i++)totals[i]+=entry[i+1];
   }
   return {status:'ready',key,version:manifest.version,entries,totals};
  }catch(error){return {status:'unavailable',entries:[],totals:[0,0,0,0],reason:error.message};}
 }
}

export const gameCorpus=new GameCorpus();

// How often people played a move in this exact position, and whether it is one
// of the rarely chosen moves that score well (see data/SOURCES.txt).
export function moveEvidence(corpus,move){
 const games=corpus?.status==='ready'?corpus.entries.reduce((n,row)=>n+row[1]+row[2]+row[3]+row[4],0):0;
 const row=games?corpus.entries.find(entry=>entry[0]===move):null;
 return {games,played:row?row[1]+row[2]+row[3]+row[4]:0,rare:Boolean(corpus?.rare?.includes(move))};
}

// A smoothed, confidence-scaled empirical prior. It never contributes a move
// that Reckless did not analyze, nor changes the allowed centipawn-loss band.
export function observedPreference(corpus,move,{skill=5,style='objective'}={}){
 if(corpus?.status!=='ready'||!corpus.entries.length)return {score:0,nakamura:0,human:0};
 const entry=corpus.entries.find(row=>row[0]===move)||[move,0,0,0,0];
 const total=corpus.totals,k=Math.max(2,corpus.entries.length),cohort=skill===0?1:skill===5?2:3;
 const humanTotal=total[cohort]||total[1]+total[2]+total[3];
 const human=total[cohort]?entry[cohort+1]:entry[2]+entry[3]+entry[4];
 const prior=(count,n)=>n?Math.log((count+.5)/(n+.5*k)*k)*(n/(n+4)):0;
 const score=.7*prior(human,humanTotal)+(style==='nakamura'?2.8*prior(entry[1],total[0]):0);
 return {score,nakamura:entry[1],human};
}
