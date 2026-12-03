import test from 'node:test';
import assert from 'node:assert/strict';
import {dateKey,isPeak,tariffFor,normalizeUsage,compactEvent,foldEvents,summarize,toCSV,parseRates,monthText,dayText,shortDay,dayAxis,addDays,dailyWindow,hostVersion,pricingStatus,mergeRates,effectiveRates,priceRecord,knownModelRate,DEFAULT_RATES} from '../src/accounting.mjs';
import {loadLedger} from '../src/loader.mjs';
const time=Date.parse('2026-11-06T01:00:00Z');
const usage={inputTokens:1e6,outputTokens:1e6,cacheReadTokens:1e6,cacheWriteTokens:0};
const event=(type,seq,data,t=time)=>({type,seq,time:t,data});
const sample=(seq,model='deepseek-flash',step=1)=>compactEvent(event('assistant/message',seq,{turn:1,step,usage,message:{source:{provider:'deepseek-account',model}}}));
test('TPS aggregates timed output and cache hit is available per model',()=>{
  const events=[
    event('request/context',1,{provider:'qwen',model:'qwen3.8-flash'}),
    event('step/start',2,{turn:1,step:1},1000),
    compactEvent(event('assistant/message',3,{turn:1,step:1,usage:{inputTokens:100,cacheReadTokens:300,cacheWriteTokens:0,outputTokens:50,totalTokens:450},stream:[{time:1500},{time:2500}]},5000)),
  ];
  const [row]=foldEvents(events,'s');
  assert.equal(row.durationMs,1000);
  const summary=summarize([row],{}, {'qwen/qwen3.8-flash':{input:.8,cacheRead:.1,cacheWrite:.8,output:2.7}});
  assert.equal(summary.models[0].tps,50);
  assert.equal(summary.tps,50);
  assert.ok(Math.abs(summary.models[0].cacheRate-.75)<1e-9);
});
test('the account client version follows the running host release',()=>{
  assert.equal(hostVersion({release:{version:'0.2.2-rc.2'}}),'0.2.2-rc.2');
  assert.equal(hostVersion({release:{version:'0.2.2-rc.3'}}),'0.2.2-rc.3');
  assert.equal(hostVersion({release:{version:'0.2.2-rc.5'}}),'0.2.2-rc.5');
  assert.equal(hostVersion({release:{version:'0.2.3-alpha.3'}}),'0.2.3-alpha.3');
  assert.throws(()=>hostVersion(undefined),/client version/);
  assert.throws(()=>hostVersion({release:{}}),/client version/);
});
test('Shanghai day/month boundaries and peak windows do not depend on device timezone',()=>{
  assert.equal(dateKey(Date.parse('2026-10-31T16:00:00Z')),'2026-11-01');
  for(const [iso,peak] of [['2026-11-06T00:59:00Z',false],['2026-11-06T01:00:00Z',true],['2026-11-06T04:00:00Z',false],['2026-11-06T06:00:00Z',true],['2026-11-06T10:00:00Z',false],['2026-11-07T02:00:00Z',false],['2026-10-01T02:00:00Z',false]])assert.equal(isPeak(Date.parse(iso)),peak,iso);
});
test('date labels keep month and day ranges instead of producing NaN',()=>{
  assert.equal(monthText('2026-11'),'2026年11月');
  assert.equal(dayText('2026-11-08'),'11月8日');
  assert.equal(dayText('2026-01-05'),'1月5日');
  assert.equal(shortDay('2026-11-06'),'11-06');
  assert.equal(shortDay('2026-01-05'),'01-05');
  assert.equal(dayAxis('2026-11-06'),'11/6');
  assert.equal(dayAxis('2026-01-05'),'1/5');
  assert.equal(addDays('2026-11-01',-1),'2026-10-31');
  assert.equal(addDays('2026-12-31',1),'2027-01-01');
  assert.equal(addDays('2024-02-28',1),'2024-02-29');
  assert.deepEqual(dailyWindow([]),{days:[],truncated:false});
  assert.deepEqual(dailyWindow(['2026-11-01','2026-11-03']),{days:['2026-11-01','2026-11-02','2026-11-03'],truncated:false});
  const long=Array.from({length:61},(_,index)=>addDays('2026-09-01',index));
  const window=dailyWindow(long);
  assert.equal(window.days.length,60);
  assert.equal(window.days[0],'2026-09-02');
  assert.equal(window.days.at(-1),'2026-10-31');
  assert.equal(window.truncated,true);
});
test('aliases work while unrelated providers and model substrings stay unpriced',()=>{
  assert.ok(tariffFor('deepseek-v4-flash-vision-exp','deepseek-account'));
  assert.ok(tariffFor('deepseek-v4.1-flash','deepseek-account'));
  assert.ok(tariffFor('deepseek-v4.1-flash-1017','deepseek-official'));
  assert.equal(tariffFor('other-pro'),undefined);assert.equal(tariffFor('deepseek-v4-pro','third-party'),undefined);
});
test('invalid and inconsistent counters are not silently charged as zero',()=>{
  assert.equal(normalizeUsage({...usage,inputTokens:-1}),undefined);
  assert.equal(normalizeUsage({...usage,totalTokens:2}),undefined);
  assert.equal(normalizeUsage({}),undefined);
});
test('mixed models preserve their own tariff and cost buckets',()=>{
  const result=summarize(foldEvents([sample(1),sample(2,'deepseek-v4-pro',2)],'s'));
  assert.equal(result.calls,2);assert.equal(result.models.length,2);assert.equal(result.totalTokens,6e6);
  assert.ok(Math.abs(result.cost-46.34)<1e-9);assert.equal(result.costs.output,35);
});
test('attempt final sample replaces partial usage, retries add another call',()=>{
  const partial=compactEvent(event('assistant/attempt',1,{turn:1,step:1,stream:[{type:'chunk',chunk:{type:'usage',usage}}]}));
  let rows=foldEvents([partial,sample(2),sample(2),event('llm/retry-started',3,{turn:1,step:1}),sample(4)],'s');
  assert.equal(rows.length,2);assert.equal(summarize(rows).totalTokens,6e6);
});
test('fork-inherited records are excluded; inherited routing remains available',()=>{
  const rows=foldEvents([event('request/context',0,{provider:'deepseek-account',model:'deepseek-flash'}),sample(1),event('session/end-seed',2,{inherited:true}),event('step/start',3,{turn:2,step:1}),compactEvent(event('assistant/attempt',4,{turn:2,step:1,usage}))],'fork');
  assert.equal(rows.length,1);assert.equal(rows[0].model,'deepseek-flash');
});
test('request started before midnight stays on its request date',()=>{
  const start=Date.parse('2026-11-06T15:59:00Z');const final=sample(2);final.time=start+120000;
  const rows=foldEvents([event('step/start',1,{turn:1,step:1},start),final],'s');
  assert.equal(summarize(rows,{day:'2026-11-06'}).calls,1);assert.equal(summarize(rows,{day:'2026-11-07'}).calls,0);
});
test('unknown models retain tokens but expose incomplete totals',()=>{
  const summary=summarize(foldEvents([sample(1,'unknown-model')],'s'));
  assert.equal(summary.unpriced,1);assert.equal(summary.cost,0);assert.equal(summary.totalTokens,3e6);
  assert.match(toCSV(summary),/cost_cny/);assert.match(toCSV({...summary,models:[{...summary.models[0],model:'=1+2'}]}),/'=1\+2/);
});
test('records without a usable usage sample keep their recorded route',()=>{
  const attempt=compactEvent(event('assistant/attempt',2,{turn:1,step:1,stream:[{type:'chunk',chunk:{type:'finish'}}]}));
  const resumed=foldEvents([event('request/context',1,{provider:'deepseek-account',model:'deepseek-flash'}),attempt],'s');
  assert.equal(resumed.length,1);assert.equal(resumed[0].invalid,true);
  assert.equal(resumed[0].provider,'deepseek-account');assert.equal(resumed[0].model,'deepseek-flash');
  const summary=summarize(resumed);
  assert.equal(summary.invalid,1);assert.equal(summary.calls,1);
  assert.deepEqual(summary.models.map(m=>`${m.provider}/${m.model}`),['deepseek-account/deepseek-flash']);
  const interrupted=compactEvent(event('assistant/message',4,{turn:2,step:1,message:{source:{provider:'xiaomi',model:'mimo-v2.6-pro'}}}));
  const rows=foldEvents([interrupted],'s');
  assert.equal(rows[0].invalid,true);assert.equal(rows[0].model,'mimo-v2.6-pro');assert.equal(rows[0].provider,'xiaomi');
});
test('custom prices persist as validated CNY rates and do not inherit peak discounts',()=>{
  const rates=parseRates('{"deepseek-account/unknown-model":{"input":1,"cacheRead":0.1,"cacheWrite":1,"output":2}}');
  const record=sample(1,'unknown-model');record.time=Date.parse('2026-11-07T02:00:00Z');
  const summary=summarize(foldEvents([record],'s'),{},rates);
  assert.equal(summary.unpriced,0);assert.equal(summary.cost,3.1);
  for(const text of ['null','[]','{"bad":{}}','{"a/b":{"input":-1}}'])assert.throws(()=>parseRates(text));
});
test('rc.5 web outcomes preserve successful calls and distinct queries without inferring their provider',()=>{
  const call=(seq,callId,name,args)=>compactEvent(event('tool/call',seq,{callId,name,arguments:JSON.stringify(args)}));
  const result=(seq,callId,isError=false)=>compactEvent(event('tool/result',seq,{message:{toolCallId:callId,isError}}));
  const search=call(1,'a','web_search',{queries:['PRIVATE','PRIVATE','second']});
  const fetch=call(5,'c','web_fetch',{url:'https://PRIVATE.example'});
  assert.ok(!JSON.stringify([search,fetch]).includes('PRIVATE'));
  const summary=summarize(foldEvents([search,result(2,'a'),call(3,'b','web_search',{queries:['failed']}),result(4,'b',true),fetch,result(6,'c'),call(7,'d','web_search',{}),result(8,'d')],'s'));
  assert.equal(pricingStatus(summary),'unknown');
  assert.deepEqual(summary.web,{requests:3,search:2,fetch:1,queries:2,unknownBatches:1});
  assert.equal(summary.cost,0);assert.equal(summary.calls,0);
  assert.match(toCSV(summary),/"provider-unknown","web_search","2","","","","","","","2","0","2","1"/);
  assert.match(toCSV(summary),/"provider-unknown","web_fetch","1","","","","","","","1"/);
});
test('separate Messages attempts retain only model metadata and never turn limits into usage or request fees',()=>{
  const aux=seq=>compactEvent(event('web/deepseek-search-llm-request',seq,{endpoint:'SECRET',apiVersion:'v',body:{model:'deepseek-v4-flash',max_tokens:4096,messages:[{content:'SECRET'}],tools:[{max_uses:5}]}}));
  assert.deepEqual(aux(3).data,{model:'deepseek-v4-flash'});
  const call=compactEvent(event('tool/call',3,{callId:'a',name:'web_search',arguments:'{"queries":["q1","q2"]}'}));
  const result=compactEvent(event('tool/result',6,{message:{toolCallId:'a',isError:false}}));
  const summary=summarize(foldEvents([aux(1),event('session/end-seed',2,{inherited:true}),call,aux(4),aux(4),aux(5),result,sample(7)],'fork'));
  assert.equal(pricingStatus(summary),'partial');
  assert.equal(pricingStatus(summarize(foldEvents([sample(7)],'s'))),'complete');
  assert.equal(summary.invalid,2);assert.equal(summary.calls,3);assert.equal(summary.totalTokens,3e6);
  assert.equal(summary.web.queries,2);assert.equal(summary.cost,summarize(foldEvents([sample(7)],'s')).cost);
  assert.ok(!toCSV(summary).includes('SECRET'));
});
test('pending and cancelled web calls are not billed before successful settlement',()=>{
  const pending=compactEvent(event('tool/call',1,{callId:'pending',name:'web_search'}));
  assert.equal(summarize(foldEvents([pending],'s')).cost,0);
  const failed=compactEvent(event('tool/result',2,{message:{toolCallId:'pending',isError:true}}));
  assert.equal(summarize(foldEvents([pending,failed],'s')).cost,0);
});
test('incremental cache reads only the newest page and removes deleted sessions',async()=>{
  const cache=new Map();let reads=0,removed=false;
  const remote={list:async()=>({ok:true,value:{items:removed?[]:[{sessionId:'s'}]}}),events:async()=>{reads++;return{ok:true,value:{cursor:5,hasMore:reads>1,records:[{event:sample(5)}]}};}};
  await loadLedger(remote,{cache});const second=await loadLedger(remote,{cache});assert.equal(second.records.length,1);assert.equal(reads,2);
  removed=true;await loadLedger(remote,{cache});assert.equal(cache.size,0);
});
test('compaction metadata never retains prompts or replay payloads',()=>{
  const e=event('assistant/message',1,{usage,message:{content:'SECRET',source:{provider:'deepseek',model:'deepseek-flash',replayState:'SECRET'}},stream:[]});
  assert.ok(!JSON.stringify(compactEvent(e)).includes('SECRET'));assert.equal(compactEvent(event('user/message',2,{text:'SECRET'})),null);
});
test('loader pins history cut and reads every page; failed sessions are disclosed',async()=>{
  const requests=[];const remote={list:async()=>({ok:true,value:{items:[{sessionId:'s'},{sessionId:'bad',formatStatus:'migration-required'}]}}),events:async request=>{requests.push(request);return {ok:true,value:request.beforeSeq===undefined?{cursor:5,hasMore:true,records:[{event:sample(5,'deepseek-v4-pro',2)}]}:{cursor:5,hasMore:false,records:[{event:sample(1)}]}};}};
  const result=await loadLedger(remote);
  assert.equal(result.records.length,2);assert.equal(result.failures.length,1);assert.equal(requests[1].throughSeq,5);assert.equal(requests[1].beforeSeq,5);
});
test('loader never turns a failed connection into an empty successful ledger',async()=>{
  await assert.rejects(loadLedger({list:async()=>({ok:false,error:{message:'offline'}})}),/offline/);
  const controller=new AbortController();controller.abort();await assert.rejects(loadLedger({list:async()=>({ok:true,value:{items:[{sessionId:'s'}]}})},{signal:controller.signal}));
});
test('the three GPT relay models are priced from the built-in defaults without a peak discount',()=>{
  for(const [model,expected] of [
    ['gpt-6.2-astra',{input:.9792,cacheRead:.049,cacheWrite:1.224,output:4.896}],
    ['gpt-6.1-terra',{input:.17,cacheRead:.0085,cacheWrite:.2125,output:.85}],
    ['gpt-6.2-sol',{input:.2448,cacheRead:.0122,cacheWrite:.306,output:1.224}],
  ]){
    assert.equal(isPeak(time),true,'the fixture time is inside the DeepSeek peak window');
    const rows=foldEvents([compactEvent(event('assistant/message',1,{turn:1,step:1,usage:{inputTokens:1e6,cacheReadTokens:0,cacheWriteTokens:0,outputTokens:1e6},message:{source:{provider:'midecode',model}}}))],'s');
    const rates=mergeRates({});
    const peak=summarize(rows,{},rates), idle=summarize(rows,{},rates);
    assert.equal(peak.cost,idle.cost,'a third-party tariff must not take the peak multiplier');
    assert.ok(Math.abs(peak.cost-(expected.input+expected.output))<1e-9,model);
    assert.equal(peak.unpriced,0);
    assert.equal(peak.models[0].provider,'midecode');
  }
});
test('a saved rates string from an older release keeps the new built-in prices and user overrides win',()=>{
  // The exact string this profile stored before the GPT tariffs shipped.
  const saved='{"qwen/qwen3.8-flash":{"input":0.8,"cacheRead":0.1,"cacheWrite":0.8,"output":2.7},"minimax/MiniMax-M3.1-Flash":{"input":1,"cacheRead":0.1,"cacheWrite":1,"output":4}}';
  const rates=effectiveRates(saved);
  assert.deepEqual(rates['midecode/gpt-6.2-astra'],{input:.9792,cacheRead:.049,cacheWrite:1.224,output:4.896});
  assert.deepEqual(rates['midecode/gpt-6.2-sol'],{input:.2448,cacheRead:.0122,cacheWrite:.306,output:1.224});
  assert.equal(rates['qwen/qwen3.8-flash'].input,.8);
  assert.equal(rates['minimax/MiniMax-M3.1-Flash'].output,4);
  const overridden=effectiveRates('{"midecode/gpt-6.2-astra":{"input":1,"cacheRead":0,"cacheWrite":1,"output":2}}');
  assert.equal(overridden['midecode/gpt-6.2-astra'].input,1);
  assert.equal(overridden['midecode/gpt-6.1-terra'].input,.17);
  // Clearing custom prices still falls back to the built-in list.
  assert.deepEqual(effectiveRates('{}'),DEFAULT_RATES);
  assert.deepEqual(effectiveRates(undefined)['midecode/gpt-6.1-terra'],{input:.17,cacheRead:.0085,cacheWrite:.2125,output:.85});
});
test('a renamed relay route uses an exact model-name tariff while unrelated models stay unpriced',()=>{
  const row=(model,provider='midecode-relay')=>({provider,model,time,invalid:false,tokens:{input:1e6,cacheRead:0,cacheWrite:0,output:1e6}});
  assert.ok(priceRecord(row('gpt-6.2-sol')));
  assert.equal(priceRecord(row('gpt-6.2-sol-extended')),null);
  assert.equal(priceRecord(row('gpt-6.2-sol','deepseek-account')),null);
  assert.equal(priceRecord(row('other-pro')),null);
  assert.equal(knownModelRate('GPT-6.1-TERRA').input,.17);
});
