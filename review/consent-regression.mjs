// Dependency-free source-bound regression. No production adapters are imported.
import test, {after} from 'node:test';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {readFileSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {Assistant} from '../server/assistant.ts';
import {Transcriber} from '../server/transcriber.ts';
import {usesNotes,noteQuery,checkSources} from '../src/ai/prompts.ts';
import {HttpError} from '../server/errors.ts';
const root = new URL('.',import.meta.url);
const generated = [];
after(() => { for (const dir of generated) rmSync(dir,{recursive:true,force:true}); });
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
const message={id:'7',text:'',mine:false,at:0,author:'Synthetic',media:{kind:'voice',duration:1}};
function setup(history=async()=>[]) {
 const dir=mkdtempSync(join(tmpdir(),'buendel-synthetic-')); generated.push(dir);
 const observers=[];const calls=[];
 const telegram={observe(fn){observers.push(fn);},chat(id){return {id,name:'Synthetic',last:message};},history,
  media:async()=>({stream:Readable.from([Buffer.from('synthetic-not-audio')]),mime:'audio/ogg',size:19})};
 const transcriber=new Transcriber({telegram,recognize:async(recording,signal)=>{calls.push({aborted:signal.aborted});return 'SYNTHETIC TRANSCRIPT';},file:join(dir,'transcripts.json')});
 const assistant=new Assistant({telegram,transcriber,ask:async()=>{throw Error('unexpected automatic request');},file:join(dir,'assistant.json')});
 assistant.configure({ai:true,autoReply:false,hidden:false,tone:'neutral',timeZone:'Europe/Berlin'});
 return {assistant,transcriber,telegram,calls,emit:e=>observers.forEach(fn=>fn(e)),flush:async()=>{await assistant.flush();await transcriber.flush();},dir};
}
// Evaluate the exact upstream createAsk expression, excluding SDK imports and askClaude.
// This is not a test of SDK validation or a real model.
const aiSource=stripTypeScriptTypes(readFileSync(new URL('../server/ai.ts',root),'utf8'));
const expression=aiSource.slice(aiSource.indexOf('export const createAsk = ')).replace('export const createAsk = ','');
const createAsk=vm.runInNewContext('('+expression.replace(/;\s*$/,'')+')',{usesNotes,noteQuery,checkSources,console,askClaude:()=>{throw Error('external model forbidden');}});
// Exact manual-route function body, with schema parsing deliberately outside scope.
const appSource=stripTypeScriptTypes(readFileSync(new URL('../server/app.ts',root),'utf8'));
const routeSource=appSource.slice(appSource.indexOf("'/api/ai': (b) => {")+"'/api/ai': ".length,appSource.indexOf("  '/api/ai/chat':" )).trim().replace(/,$/,'');
function manualRoute(assistant,ask){return vm.runInNewContext('('+routeSource+')',{parse:(_schema,b)=>b,Request:{},isTelegram:id=>id.startsWith('tg'),assistant,ask,HttpError,NO_AI:'not authorized'});}
test('control: without revocation, prepared history is transcribed',async()=>{
 const h=setup(async()=>[message]);h.assistant.patch('tg11',{consent:true});
 for(let i=0;i<5;i++)await tick();assert.equal(h.calls.length,1);await h.flush();
});
test('SAFETY #2: delayed prepare must not start recognition after revocation',async()=>{
 const gate=deferred();const h=setup(()=>gate.promise);
 h.assistant.patch('tg11',{consent:true});h.assistant.patch('tg11',{consent:false});
 assert.equal(h.assistant.allows('tg11'),false);gate.resolve([message]);
 for(let i=0;i<5;i++)await tick();await h.flush();
 assert.equal(h.calls.length,0,'recognition started AFTER revocation: '+JSON.stringify(h.calls));
});
test('control: request begun after revocation is refused',async()=>{
 const h=setup();let calls=0;const route=manualRoute(h.assistant,async()=>++calls);
 assert.throws(()=>route({chatId:'tg11'}),e=>e.status===403);assert.equal(calls,0);await h.flush();
});
test('SAFETY #3: in-flight manual request must not dispatch after revocation',async()=>{
 const h=setup();const gate=deferred();const started=deferred();let modelCalls=0;
 const ask=createAsk({find:()=>{started.resolve();return gate.promise;}},async()=>{modelCalls++;return {suggestions:['synthetic'],sources:[]};});
 h.assistant.patch('tg11',{consent:true});
 const route=manualRoute(h.assistant,ask);
 const pending=route({task:'suggest',chatId:'tg11',chatName:'Synthetic',tone:'neutral',today:'2026-12-26',context:'',messages:[{from:'Synthetic',text:'synthetic',date:'2026-12-26'}]});
 await started.promise;h.assistant.patch('tg11',{consent:false});gate.resolve([]);await pending;
 await h.flush();assert.equal(modelCalls,0,'model spy called AFTER revocation');
});
for(const chatId of ['tg11','tg-1000000000022']){
 test('control: scoped delete clears persisted transcript '+chatId,async()=>{
  const h=setup();await h.transcriber.complete(chatId,[message]);assert.equal(h.telegram.transcriptOf(chatId,'7').text,'SYNTHETIC TRANSCRIPT');
  h.emit({type:'delete',chatId,ids:['7']});await h.flush();assert.equal(h.telegram.transcriptOf(chatId,'7'),undefined);
 });
}
test('SAFETY #4: chatless delete must clear private transcript but preserve channel transcript',async()=>{
 const h=setup();await h.transcriber.complete('tg11',[message]);await h.transcriber.complete('tg-1000000000022',[message]);
 h.emit({type:'delete',ids:['7']});await h.flush();
 assert.equal(h.telegram.transcriptOf('tg-1000000000022','7').text,'SYNTHETIC TRANSCRIPT');
 const stored=JSON.parse(readFileSync(join(h.dir,'transcripts.json'),'utf8'));
 assert.equal(stored.texts.tg11?.['7'],undefined,'private transcript still on disk');
 assert.equal(h.telegram.transcriptOf('tg11','7'),undefined);
});
