import test from 'node:test';
import assert from 'node:assert/strict';
import { registerVersionRoutes } from '../src/routes.mjs';

function harness(operations) {
  const routes = new Map();
  const disposers = [];
  const ctx = {
    inject: (_names, callback) => callback({
      connection: {
        fetch: {
          register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); },
        },
      },
      effect(callback) { disposers.push(callback()); return disposers.at(-1); },
    }),
    logger: { warn() {} },
  };
  registerVersionRoutes(ctx, operations);
  return { routes, disposers };
}

const call = (routes, path, url = `http://127.0.0.1/${path.slice(1)}`) => routes.get(path)({ url, signal: new AbortController().signal });

test('the page routes expose state, check and install to the owner only', async () => {
  const state = { status: 'ok', current: '0.2.3-alpha.3', latest: '0.2.4-alpha.1' };
  const calls = [];
  const { routes } = harness({
    state: () => state,
    check: async options => { calls.push(['check', options]); return { ...state, status: 'checking' }; },
    install: async options => { calls.push(['install', options]); return { ...state, status: 'downloading' }; },
  });
  assert.deepEqual([...routes.keys()].sort(), [
    '/api/dsh-version-updater/check',
    '/api/dsh-version-updater/install',
    '/api/dsh-version-updater/state',
  ]);
  const stateBody = await (await call(routes, '/api/dsh-version-updater/state')).json();
  assert.deepEqual(stateBody, state);
  const checked = await (await call(routes, '/api/dsh-version-updater/check')).json();
  assert.equal(checked.status, 'checking');
  const installed = await (await call(routes, '/api/dsh-version-updater/install',
    'http://127.0.0.1/api/dsh-version-updater/install?version=0.2.4-alpha.1')).json();
  assert.equal(installed.status, 'downloading');
  assert.deepEqual(calls, [['check', {}], ['install', { version: '0.2.4-alpha.1' }]]);
});

test('a failed operation returns a readable 503 instead of throwing into the page', async () => {
  const { routes } = harness({
    state: () => ({}),
    check: async () => { throw new Error('网络请求失败'); },
    install: async () => ({}),
  });
  const response = await call(routes, '/api/dsh-version-updater/check');
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: '网络请求失败' });
});

test('route registrations are effects that dispose with the plugin', () => {
  const routes = new Map();
  const disposers = [];
  const ctx = {
    inject: (_names, callback) => callback({
      connection: { fetch: { register(route) { routes.set(route.path, route.fetch); return () => routes.delete(route.path); } } },
      effect(callback) { const disposer = callback(); disposers.push(disposer); return disposer; },
    }),
  };
  registerVersionRoutes(ctx, { state: () => ({}), check: async () => ({}), install: async () => ({}) });
  assert.equal(routes.size, 3);
  for (const dispose of disposers) dispose?.();
  assert.equal(routes.size, 0);
});
