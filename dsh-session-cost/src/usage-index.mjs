import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readdir, readFile, rename, rm, stat} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {loadLedger} from './loader.mjs';

const ROUTE = '/api/session-cost/ledger';
const VERSION = 1;
const MAX_BYTES = 32 * 1024 * 1024;
const CACHE_FILE = /^[a-f0-9]{64}\.json$/;
const COUNT_FIELDS = ['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens'];
const hash = value => createHash('sha256').update(value).digest('hex');
const fileName = id => `${hash(id)}.json`;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const routeName = name => typeof name === 'string' && /^[\p{L}\p{N}_.@:/+-]{1,200}$/u.test(name) && !name.includes('://') ? name : undefined;

// Positive projection of compactEvent's billing fields. Nested usage/footer additions
// in a future provider cannot introduce messages, credentials or request bodies.
function safeEvent(e) {
  if (!integer(e?.seq) || !Number.isFinite(e.time) || !e.data) throw Error('Invalid usage index event');
  const d=e.data;
  let data;
  switch (e.type) {
    case 'request/context': data={provider:routeName(d.provider),model:routeName(d.model)}; break;
    case 'step/start': case 'llm/retry-started': data={turn:d.turn,step:d.step}; break;
    case 'session/end-seed': data={inherited:d.inherited===true}; break;
    case 'web/deepseek-search-llm-request': data={model:routeName(d.model)}; break;
    case 'tool/call': case 'tool/result':
      if (typeof d.callId !== 'string' || !/^[a-f0-9]{64}$/.test(d.callId)) throw Error('Invalid usage association');
      if (e.type==='tool/call' && !['search','fetch'].includes(d.tool)) throw Error('Invalid web tool');
      data=e.type==='tool/call' ? {callId:d.callId,tool:d.tool,queries:integer(d.queries)?d.queries:null}
        : {callId:d.callId,failed:d.failed===true};
      break;
    case 'assistant/message': case 'assistant/attempt': {
      const usage=d.usage && Object.fromEntries(COUNT_FIELDS.filter(k=>Object.hasOwn(d.usage,k)).map(k=>[k,integer(d.usage[k])?d.usage[k]:-1]));
      data={turn:d.turn,step:d.step,usage,source:d.source && {provider:routeName(d.source.provider),model:routeName(d.source.model)},
        streamMs:Number.isFinite(d.streamMs)?d.streamMs:undefined};
      break;
    }
    default: throw Error('Unknown usage index event');
  }
  if (Object.hasOwn(data,'turn') && (!integer(data.turn)||!integer(data.step))) throw Error('Invalid step identity');
  return {type:e.type,seq:e.seq,time:e.time,data};
}

function diskEntry(entry) {
  if (!Number.isSafeInteger(entry?.cursor) || entry.cursor < -1 || !Number.isFinite(entry.checkedAt) || !Array.isArray(entry.events)) throw Error('Invalid usage index');
  const stamp=JSON.parse(entry.stamp);
  if (!Array.isArray(stamp)||stamp.length!==9 || !stamp.every(v=>v===null||typeof v==='boolean'||typeof v==='number'||(typeof v==='string' && v.length<=256))) throw Error('Invalid usage revision');
  return {stamp:entry.stamp,cursor:entry.cursor,checkedAt:entry.checkedAt,events:entry.events.map(safeEvent)};
}

// HTTP/list rows and API responses stay on the Host. Hash the transient tool-call
// identity before folding so old and new events still join across a restart.
function privatizePage(page) {
  return {...page,records:page.records.map(record=>{
    const e=record.event, d=e.data;
    if (e.type==='tool/call' && typeof d.callId==='string') return {event:{...e,data:{...d,callId:hash(d.callId)}}};
    if (e.type==='tool/result') {
      const callId=d.message?.toolCallId ?? d.message?.source?.callId;
      return {event:{...e,data:{message:{toolCallId:hash(String(callId)),isError:d.message?.isError===true}}}};
    }
    return record;
  })};
}

// One file per session keeps a one-turn refresh from rewriting years of history.
// Reads/writes are scheduled only for enumerated sessions of this profile.
export function createUsageIndex(profileDir) {
  const directory=join(profileDir,'.session-cost','index-v1');
  const cache=new Map();
  const previous=new Map();
  let flight;

  async function restore(ids) {
    const names=new Set(await readdir(directory).catch(()=>[]));
    for (const id of ids) {
      const name=fileName(id);
      if (!names.delete(name) || cache.has(id)) continue;
      try {
        const path=join(directory,name);
        if ((await stat(path)).size>MAX_BYTES) continue;
        const raw=JSON.parse(await readFile(path,'utf8'));
        if (raw.version!==VERSION || raw.idHash!==name.slice(0,-5)) continue;
        const entry=diskEntry(raw.entry); cache.set(id,entry); previous.set(id,entry);
      } catch { /* Rebuild a malformed or superseded checkpoint from the session. */ }
    }
    for (const name of names) if (CACHE_FILE.test(name)) await rm(join(directory,name),{force:true}).catch(()=>{});
    for (const id of previous.keys()) if (!ids.has(id)) previous.delete(id);
  }

  async function flush() {
    await mkdir(directory,{recursive:true,mode:0o700});
    for (const [id,entry] of cache) {
      if (entry===previous.get(id)) continue;
      const name=fileName(id), target=join(directory,name), tmp=join(directory,`${name}.${randomUUID()}.tmp`);
      try {
        const text=JSON.stringify({version:VERSION,idHash:name.slice(0,-5),entry:diskEntry(entry)});
        if (Buffer.byteLength(text)>MAX_BYTES) { await rm(target,{force:true}); continue; }
        const handle=await open(tmp,'wx',0o600);
        try { await handle.writeFile(text); } finally { await handle.close(); }
        await rename(tmp,target); previous.set(id,entry);
      } finally { await rm(tmp,{force:true}).catch(()=>{}); }
    }
    for (const id of previous.keys()) if (!cache.has(id)) {
      await rm(join(directory,fileName(id)),{force:true}); previous.delete(id);
    }
  }

  async function scan(remote,options) {
    const result=await remote.list({},options.signal);
    if (!result.ok || !Array.isArray(result.value?.items)) throw Error('Session list unavailable');
    await restore(new Set(result.value.items.map(row=>row.sessionId)));
    const ledger=await loadLedger({list:async()=>result,events:async(req,signal)=>{
      const page=await remote.events(req,signal);
      return page.ok ? {ok:true,value:privatizePage(page.value)} : page;
    }},{...options,cache,ownerScope:true});
    try { await flush(); } catch { ledger.stats.diskWriteFailed=true; }
    return ledger;
  }

  return {read(remote,options={}) {
    // Every renderer shares the active read. A forced verification queued behind a
    // normal refresh still receives its requested consistency level.
    if (flight && options.forceVerify && !flight.force) return flight.work.catch(()=>{}).then(()=>this.read(remote,options));
    if (!flight) {
      const work=scan(remote,options).finally(()=>{flight=undefined;});
      flight={work,force:options.forceVerify===true};
    }
    return flight.work;
  }};
}

/** DSH's exact Fetch routes return 403 for every non-owner before this code runs. */
export function registerUsageIndex(ctx) {
  const profile=ctx.get('profileContext');
  if (!profile?.dir || !isAbsolute(profile.dir)) return;
  ctx.inject(['connection','sessionController'], child=>{
    if (!child.connection.fetch?.register) return;
    const index=createUsageIndex(profile.dir), lifetime=new AbortController();
    child.effect(()=>()=>lifetime.abort());
    const sessions=child.sessionController;
    const remote={
      async list(request,signal) {
        const value=await sessions.list(request,signal);
        const storage=child.get('sessionPersistence');
        const disk=storage ? await storage.list({signal}) : [];
        const revisions=new Map(disk.map(s=>[s.header.id,s]));
        return {ok:true,value:{items:value.items.map(row=>{
          const snap=revisions.get(row.sessionId);
          return {...row,ledgerCreatedAt:snap?.header.createdAt,ledgerRevision:typeof snap?.revision==='string' && snap.location?.kind==='jsonl' ? hash(JSON.stringify([snap.location.path,snap.revision])) : undefined};
        })}};
      },
      async events(request,signal) { return {ok:true,value:await sessions.events(request,signal)}; },
    };
    child.effect(()=>child.connection.fetch.register({path:ROUTE,methods:['GET'],requestBody:'buffered',async fetch(request) {
      const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
      try {
        request.signal.throwIfAborted();
        return Response.json(await index.read(remote,{forceVerify:new URL(request.url).searchParams.get('verify')==='1',signal:lifetime.signal}),{headers});
      } catch { return Response.json({error:'Usage index unavailable'},{status:503,headers}); }
    }}));
  });
}
