import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createUsageIndex, registerUsageIndex} from '../src/usage-index.mjs';

async function profile(t) {
  const dir=await mkdtemp(join(tmpdir(),'dsh-billing-index-test-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  return dir;
}
function history() {
  let pages=0;
  const items=[{sessionId:'demo',ledgerRevision:'file-revision-1',ledgerCreatedAt:1}];
  const events=[
    {type:'request/context',data:{provider:'demo',model:'model'}},
    {type:'assistant/message',data:{turn:1,step:1,message:{content:'PRIVATE-PROMPT'},usage:{inputTokens:1,outputTokens:3,extra:'PRIVATE-USAGE'}}},
    {type:'tool/call',data:{callId:'PRIVATE-CALL',name:'web_search',arguments:'{"queries":["PRIVATE-QUERY"]}'}},
    {type:'tool/result',data:{message:{toolCallId:'PRIVATE-CALL',content:'https://PRIVATE-URL.test'}}},
  ].map((e,seq)=>({...e,time:1000+seq,seq}));
  const remote={
    list:async()=>({ok:true,value:{items}}),
    events:async request=>{
      pages++;
      const cursor=request.throughSeq??events.length-1;
      return {ok:true,value:{cursor,hasMore:false,records:events.filter(e=>e.seq<=cursor && e.seq<(request.beforeSeq??Infinity)).map(event=>({event}))}};
    },
  };
  return {items,events,remote,get pages(){return pages;}};
}
const shards=dir=>join(dir,'.session-cost','index-v1');

test('a fresh Host reuses the private checkpoint without reading any unchanged JSONL body',async t=>{
  const dir=await profile(t), data=history();
  const first=await createUsageIndex(dir).read(data.remote);
  assert.equal(first.records.length,2);
  assert.equal(first.stats.pages,1);
  const [name]=await readdir(shards(dir));
  assert.match(name,/^[a-f0-9]{64}\.json$/);
  const file=join(shards(dir),name), text=await readFile(file,'utf8');
  for (const denied of ['PRIVATE','https://','"cost"','"title"','"cwd"']) assert.ok(!text.includes(denied));
  const mtime=(await stat(file)).mtimeMs;
  const next=await createUsageIndex(dir).read(data.remote);
  assert.deepEqual(first.records,next.records);
  assert.equal(next.stats.pages,0); assert.equal(next.stats.probed,0); assert.equal(next.stats.reused,1);
  assert.equal(data.pages,1); assert.equal((await stat(file)).mtimeMs,mtime);
});

test('isolated profiles rebuild independently and concurrent windows coalesce scans',async t=>{
  const first=await profile(t), second=await profile(t), data=history();
  const capability=createUsageIndex(first);
  const [a,b]=await Promise.all([capability.read(data.remote),capability.read(data.remote)]);
  assert.deepEqual(a,b); assert.equal(data.pages,1);
  await createUsageIndex(second).read(data.remote);
  assert.equal(data.pages,2);
});

test('a truncated index rebuilds and a deleted session loses its disk cache',async t=>{
  const dir=await profile(t), data=history();
  const initial=await createUsageIndex(dir).read(data.remote);
  const [name]=await readdir(shards(dir)); await writeFile(join(shards(dir),name),'partial');
  const instance=createUsageIndex(dir);
  assert.deepEqual((await instance.read(data.remote)).records,initial.records);
  assert.equal(data.pages,2);
  data.items.length=0;
  assert.deepEqual((await instance.read(data.remote)).records,[]);
  assert.deepEqual(await readdir(shards(dir)),[]);
});

test('a new tail joins the persisted web call using the same opaque identifier',async t=>{
  const dir=await profile(t), data=history();
  const result=data.events.pop();
  assert.equal((await createUsageIndex(dir).read(data.remote)).records.length,1);
  data.items[0].ledgerRevision='change'; data.events.push(result);
  const appended=await createUsageIndex(dir).read(data.remote);
  assert.equal(appended.records.filter(r=>r.kind==='web').length,1);
  assert.equal(appended.stats.pages,1);
});

test('the Host uses the authenticated exact GET carrier, never accepting data from the client',async t=>{
  const dir=await profile(t), data=history(); let route;
  const child={get:()=>undefined,effect:fn=>fn(),connection:{fetch:{register:r=>{route=r;return ()=>{};}}},sessionController:{
    list:async()=>({items:data.items}),events:async req=>(await data.remote.events(req)).value,
  }};
  registerUsageIndex({get:()=>({dir}),inject:(_deps,fn)=>fn(child)});
  assert.deepEqual(route.methods,['GET']); assert.equal(route.path,'/api/session-cost/ledger');
  const response=await route.fetch(new Request('http://localhost:10203/api/session-cost/ledger?amount=1234'));
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const result=await response.json(); assert.equal(result.records.length,2); assert.equal(result.stats.pages,1);
});
