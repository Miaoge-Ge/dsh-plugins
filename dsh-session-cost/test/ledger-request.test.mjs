import test from 'node:test';
import assert from 'node:assert/strict';
import {readLedgerSnapshot} from '../src/ledger-request.mjs';

test('desktop refresh uses one authenticated index request and passes manual verification', async () => {
  const snapshot = {records:[], failures:[], sessions:7, updatedAt:1, stats:{reused:7,indexed:0}};
  const controller = new AbortController();
  const fetchIndex = async (url, options) => {
    assert.equal(url,'api/session-cost/ledger?verify=1');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.signal,controller.signal);
    assert.equal(options.cache,'no-store');
    return Response.json(snapshot);
  };
  const result = await readLedgerSnapshot(fetchIndex,() => assert.fail('unexpected history read'),{forceVerify:true,signal:controller.signal});
  assert.deepEqual(result,snapshot);
});

test('peers and legacy hosts use their existing authorized session reader', async () => {
  for (const status of [403,404]) {
    const result = await readLedgerSnapshot(async () => new Response(null,{status}),async () => 'scoped view');
    assert.equal(result,'scoped view');
  }
});

test('a failing index response does not trigger a second full scan', async () => {
  const readSessions = () => assert.fail('unexpected history read');
  await assert.rejects(readLedgerSnapshot(async () => new Response(null,{status:503}),readSessions),/503/);
  await assert.rejects(readLedgerSnapshot(async () => Response.json({records:[]}),readSessions),/响应无效/);
});
