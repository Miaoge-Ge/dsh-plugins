import test from 'node:test';
import assert from 'node:assert/strict';
import {loadLedger} from '../src/loader.mjs';

const durable = (seq, type = 'misc', data = {}) => ({seq, time:1000 + seq, type, data});
const answer = seq => durable(seq, 'assistant/message', {turn:0, step:seq, usage:{inputTokens:5, outputTokens:1},
  message:{source:{provider:'example', model:'test'}}});
function fixture() {
  const items = [], logs = new Map(), denied = new Set(), calls = [], cache = new Map();
  let clock = 100;
  function add(sessionId, count, kind = 'sequenced', props = {}) {
    const item = {sessionId, formatStatus:'current', updatedAt:20, running:false,
      projections:{kind, asOfSeq:count-1, values:{title:'DO_NOT_CACHE_TITLE'}}, ...props};
    items.push(item);
    logs.set(sessionId, Array.from({length:count}, (_, i) => answer(i)));
    return item;
  }
  const remote = {
    list:async () => ({ok:true, value:{items}}),
    async events(request) {
      calls.push(request);
      const id = request.address.childSessionId ?? request.address.sessionId;
      if (denied.has(id)) return {ok:false, error:{message:'no history access'}};
      const log = logs.get(id), cursor = request.throughSeq ?? log.length - 1;
      const end = Math.min(request.beforeSeq ?? Infinity, cursor + 1);
      const begin = Math.max(0, end-request.maxMessages);
      return {ok:true, value:{cursor, hasMore:begin>0, records:log.slice(begin, end).map(event => ({event}))}};
    },
  };
  return {items, logs, denied, calls, cache, add, advance:ms=>{clock+=ms;},
    load:options=>loadLedger(remote, {ownerScope:true, cache, now:()=>clock, ...options})};
}

test('a warm owner refresh skips every unchanged history and reuses folded record objects', async () => {
  const f = fixture();
  const live = f.add('live', 1), disk = f.add('disk', 2, 'cached', {ledgerRevision:'abc'});
  f.add('child', 1, 'sequenced', {origin:'subagent', parentSessionId:'live'});
  const first = await f.load();
  f.calls.length = 0;
  const warm = await f.load();
  assert.deepEqual(warm.stats, {indexed:0, reused:3, probed:0, pages:0});
  await f.load({forceVerify:true}); // Even manual refresh trusts a matching authoritative revision.
  assert.equal(f.calls.length,0);
  assert.equal(warm.records[0], first.records[0]);
  assert.doesNotMatch(f.cache.get('live').stamp, /DO_NOT_CACHE_TITLE/);
  f.logs.get('live').push(answer(1)); live.projections.asOfSeq++;
  const changed = await f.load();
  assert.equal(changed.records.length, 5);
  assert.deepEqual(changed.stats, {indexed:1, reused:2, probed:1, pages:1});
  assert.ok(f.calls.every(c=>c.address.sessionId===live.sessionId));
  assert.equal(f.calls.at(-1).maxMessages, 1);
  assert.equal(changed.records.find(r=>r.sessionId===disk.sessionId), warm.records.find(r=>r.sessionId===disk.sessionId));
});

test('restored compact events fold once per process, with zero history I/O for a matching disk revision', async () => {
  const f = fixture(); f.add('disk', 2, 'cached', {ledgerRevision:'rev1'});
  await f.load(); f.calls.length = 0;
  const {records:ignored, ...serialized} = f.cache.get('disk');
  f.cache.set('disk', structuredClone(serialized));
  const restored = await f.load(), next = await f.load();
  assert.equal(restored.records.length, 2);
  assert.equal(restored.records[0], next.records[0]);
  assert.equal(f.calls.length, 0);
});

test('cached projection age is bounded and manual refresh verifies it without rereading unchanged bodies', async () => {
  const f = fixture(); f.add('cold',1,'cached'); await f.load();
  f.calls.length = 0; f.logs.get('cold').push(answer(1));
  assert.equal((await f.load()).records.length,1); assert.equal(f.calls.length,0);
  f.advance(300001);
  const after = await f.load(); assert.equal(after.records.length, 2);
  assert.equal(f.calls[0].beforeSeq, 0); assert.equal(f.calls.at(-1).throughSeq, 1);
  f.calls.length = 0;
  assert.equal((await f.load({forceVerify:true})).records[1], after.records[1]);
  assert.deepEqual(f.calls.map(c=>c.beforeSeq), [0]);
});

test('a restricted peer rechecks events rights even for an authoritative unchanged list row', async () => {
  const f = fixture(); f.add('s', 2);
  await f.load(); f.calls.length = 0;
  await f.load({ownerScope:false});
  assert.deepEqual(f.calls.map(c=>c.beforeSeq), [0]);
  f.denied.add('s');
  const revoked = await f.load({ownerScope:false});
  assert.equal(revoked.records.length,0); assert.equal(revoked.failures.length,1); assert.equal(f.cache.size,0);
});

test('a failed incremental page never publishes partially scanned new rows', async () => {
  const f = fixture(); const item = f.add('s',1);
  await f.load(); f.logs.get('s').push(answer(1)); item.projections.asOfSeq=1;
  f.denied.add('s');
  const failed = await f.load(); assert.deepEqual(failed.records,[]); assert.equal(failed.failures.length,1);
  f.denied.clear(); assert.equal((await f.load()).records.length,2);
});

test('rollback, equal-length replacement, migration and deletion invalidate old totals', async () => {
  const f = fixture(); const row = f.add('s',3,'cached',{ledgerRevision:'r1'});
  await f.load(); f.logs.get('s').splice(1); row.ledgerRevision='r2';
  assert.equal((await f.load()).records.length,1);
  f.logs.set('s',[durable(0)]); row.ledgerRevision='r3';
  assert.equal((await f.load()).records.length,0);
  row.formatStatus='migration-required'; assert.equal((await f.load()).failures.length,1);assert.equal(f.cache.size,0);
  row.formatStatus='current'; await f.load(); f.items.length=0; await f.load(); assert.equal(f.cache.size,0);
});

test('subagent address changes rebuild the ledger and a seed marker deduplicates inherited usage', async () => {
  const f = fixture(); const child = f.add('child', 2,'sequenced',{origin:'subagent',parentSessionId:'one'});
  await f.load();
  f.logs.get('child').push(durable(2,'session/end-seed',{inherited:true}),answer(3)); child.projections.asOfSeq=3;
  const appended=await f.load(); assert.deepEqual(appended.records.map(r=>r.time),[1003]);
  f.logs.set('child',[durable(0),durable(1),durable(2),answer(3)]); child.parentSessionId='two'; f.calls.length=0;
  assert.equal((await f.load()).records.length,1);
  assert.equal(f.calls[0].beforeSeq,undefined);
  assert.deepEqual(f.calls[0].address,{kind:'subagent',parentSessionId:'two',childSessionId:'child',mode:'unknown'});
});
