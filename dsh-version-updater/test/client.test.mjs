import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const NS = 'dsh.version.updater';

function flatten(node, out = []) {
  if (node === null || node === undefined || node === false) return out;
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const child of node) flatten(child, out); return out; }
  for (const child of node.children ?? []) flatten(child, out);
  return out;
}

function collect(node, predicate, out = []) {
  if (node === null || node === undefined || node === false) return out;
  if (Array.isArray(node)) { for (const child of node) collect(child, predicate, out); return out; }
  if (typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) collect(child, predicate, out);
  return out;
}

function makeReact() {
  const states = [];
  const refs = [];
  const effects = [];
  let index = 0;
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
    Fragment: Symbol('fragment'),
    useCallback: callback => callback,
    useRef(initial) {
      const slot = index++;
      if (!(slot in refs)) refs[slot] = { current: initial };
      return refs[slot];
    },
    useState(initial) {
      const slot = index++;
      if (!(slot in states)) states[slot] = typeof initial === 'function' ? initial() : initial;
      return [states[slot], next => { states[slot] = typeof next === 'function' ? next(states[slot]) : next; }];
    },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useEffect(effect) {
      index += 1; // effects do not consume state slots in this harness, but keep the hook order stable
      const cleanup = effect();
      if (typeof cleanup === 'function') effects.push(cleanup);
    },
  };
  react.__begin = () => { index = 0; };
  react.__cleanup = () => { while (effects.length) effects.pop()?.(); };
  return react;
}

async function loadClient() {
  let descriptor;
  const sandbox = {
    window: {
      __ModuleLoader__: { load(value) { descriptor = value; } },
      __DSH_TRANSPORT__: { fetch: async () => Response.json({}) },
    },
  };
  vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), sandbox);
  return { descriptor, sandbox };
}

async function loadDictionary() {
  const parsed = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'));
  return { ...parsed.ui };
}

function makeForm(value, { writable = true } = {}) {
  const calls = [];
  return {
    calls,
    subscribe: () => () => {},
    getSnapshot: () => ({ value, writable }),
    set: async (field, next) => { calls.push({ field, next }); return true; },
  };
}

async function setup() {
  const styleTags = [];
  const { descriptor: client, sandbox } = await loadClient();
  sandbox.document = {
    createElement() {
      return {
        dataset: {},
        textContent: '',
        removed: false,
        remove() { this.removed = true; },
      };
    },
    head: {
      appendChild(node) { styleTags.push(node); },
    },
  };
  const react = makeReact();
  const dictionary = await loadDictionary();
  const t = key => dictionary[key] ?? key;
  const registrations = [];
  const localeCalls = [];
  let form;
  const ctx = {
    configForms: { get: id => { assert.equal(id, 'dsh-version-updater'); return form; } },
    locale: {
      register: (namespace, values) => { localeCalls.push({ namespace, values }); },
      bind: namespace => key => `${namespace}:${key}`,
    },
    effect: callback => { const disposer = callback(); return typeof disposer === 'function' ? disposer : undefined; },
    slots: {
      inject: (_name, register) => register(),
      register: (options, component) => { registrations.push({ options, component }); },
    },
  };
  const instance = client.factory(() => react);
  return { client, instance, ctx, registrations, localeCalls, dictionary, t, react, sandbox, styleTags, setForm: value => { form = value; } };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const baseState = {
  status: 'ok',
  current: '0.2.3-alpha.3',
  latest: '0.2.3-alpha.3',
  updateAvailable: false,
  prerelease: true,
  channels: { stable: '0.2.2-rc.5', develop: '0.2.3-alpha.4', nightly: '0.2.2-rc.5' },
  checkedAt: 1_700_000_000_000,
  publishedAt: '2026-11-28T12:36:49Z',
  releaseUrl: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3',
  platform: { key: 'win32', canDownload: true },
  notes: [],
  installer: null,
  error: null,
};

async function mount(component, t, react, sandbox, { value = {}, writable = true, fetch }) {
  const form = makeForm(value, { writable });
  const calls = [];
  sandbox.window.__DSH_TRANSPORT__ = {
    fetch: async (path, init) => { calls.push({ path, init }); return fetch(path, init); },
  };
  let tree;
  const draw = () => {
    react.__begin();
    tree = component({ t, form, useTheme: selector => selector({ active: { colorScheme: 'dark' } }) });
    return tree;
  };
  draw();
  await flush();
  draw();
  await flush();
  draw();
  return { form, calls, draw, tree: () => tree, texts: () => flatten(tree) };
}

test('the client bundle registers one lazy factory with the expected injections', async () => {
  const { descriptor: client } = await loadClient();
  const instance = client.factory(() => makeReact());
  assert.deepEqual(Array.from(instance.inject), ['slots', 'locale', 'configForms', 'theme']);
  assert.equal(typeof instance.apply, 'function');
});

test('apply registers the settings section, its icon and both locale dictionaries', async () => {
  const { instance, ctx, registrations, localeCalls, styleTags, setForm } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const section = registrations.find(entry => entry.options.name === 'settings.section');
  const icon = registrations.find(entry => entry.options.name === 'settings.section.icon');
  assert.ok(section, 'settings.section must be registered');
  assert.equal(section.options.id, 'dsh-version-updater');
  assert.equal(section.options.locale, NS);
  assert.equal(section.options.label(), `${NS}:title`);
  assert.ok(icon, 'settings.section.icon must be registered');
  assert.equal(icon.options.id, 'dsh-version-updater');
  assert.equal(localeCalls.length, 1);
  assert.equal(localeCalls[0].namespace, NS);
  assert.equal(localeCalls[0].values.zh.check, '检查更新');
  assert.equal(localeCalls[0].values.en.check, 'Check for updates');
  assert.equal(styleTags.length, 1);
  assert.match(styleTags[0].textContent, /\.vu-page/);
});

test('the panel loads its state from the owner route and renders styled content', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const { calls, texts } = await mount(component, t, react, sandbox, { fetch: async () => Response.json(baseState) });
  assert.equal(calls[0].path, 'api/dsh-version-updater/state');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.ok(texts().includes('当前版本'));
  assert.ok(texts().includes('0.2.3-alpha.3'));
  assert.ok(texts().includes('已是最新版本'));
  const { tree } = await mount(component, t, react, sandbox, { fetch: async () => Response.json(baseState) });
  assert.equal(collect(tree(), node => node.tag === 'style').length, 0, 'styles are installed once by apply, not per render');
});

test('re-rendering with a fresh locale binding does not refetch the host state', async () => {
  const { instance, ctx, registrations, setForm, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  let fetches = 0;
  sandbox.window.__DSH_TRANSPORT__ = {
    fetch: async () => { fetches += 1; return Response.json(baseState); },
  };
  const draw = label => {
    react.__begin();
    return component({
      t: key => `${label}:${key}`,
      form: makeForm({}),
      useTheme: selector => selector({ active: { colorScheme: 'dark' } }),
    });
  };
  draw('first');
  await flush();
  for (let pass = 0; pass < 5; pass += 1) {
    draw(`pass-${pass}`);
    await flush();
  }
  assert.equal(fetches, 1, 'the mount load must run once regardless of locale re-binding');
});

test('checking calls the check route once and shows the returned state', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const next = { ...baseState, latest: '0.2.4-alpha.1', updateAvailable: true };
  let checks = 0;
  const app = await mount(component, t, react, sandbox, {
    fetch: async path => {
      if (path === 'api/dsh-version-updater/state') return Response.json(baseState);
      checks += 1;
      assert.equal(path, 'api/dsh-version-updater/check');
      return Response.json(next);
    },
  });
  const buttons = collect(app.tree(), node => node.tag === 'button' && String(node.props.className ?? '').includes('vu-button'));
  await buttons[0].props.onClick();
  await flush();
  app.draw();
  assert.equal(checks, 1);
  assert.ok(app.texts().includes('有新版本可用'));
  assert.ok(app.texts().includes('0.2.4-alpha.1'));
});

test('a failed action reports the reason', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const app = await mount(component, t, react, sandbox, {
    fetch: async path => path.endsWith('/check') ? new Response(null, { status: 503 }) : Response.json(baseState),
  });
  const buttons = collect(app.tree(), node => node.tag === 'button' && String(node.props.className ?? '').includes('vu-button'));
  await buttons[0].props.onClick();
  await flush();
  app.draw();
  assert.ok(app.texts().some(text => text.includes('503')), 'the failure reason stays visible');
});

test('opening the page during the host startup check recovers without running a second check', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const timers = new Set();
  sandbox.setInterval = callback => { timers.add(callback); return callback; };
  sandbox.clearInterval = callback => timers.delete(callback);
  let reads = 0;
  const app = await mount(component, t, react, sandbox, {
    fetch: async path => {
      assert.equal(path, 'api/dsh-version-updater/state');
      return Response.json(++reads === 1 ? { status: 'checking' } : { ...baseState, current: '0.3.0-alpha.1' });
    },
  });
  assert.ok(timers.size > 0);
  timers.values().next().value();
  await flush();
  app.draw();
  assert.ok(app.texts().includes('0.3.0-alpha.1'));
  assert.equal(reads, 2);
  react.__cleanup();
  assert.equal(timers.size, 0);
});

test('settings controls write through the settings form, never the request channel', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const app = await mount(component, t, react, sandbox, { fetch: async () => Response.json(baseState) });
  const select = collect(app.tree(), node => node.tag === 'select')[0];
  select.props.onChange({ target: { value: '12' } });
  const switcher = collect(app.tree(), node => node.props.role === 'switch')[0];
  switcher.props.onClick();
  await flush();
  assert.deepEqual(app.form.calls.map(call => call.field), ['intervalHours', 'includePrerelease']);
  assert.equal(app.form.calls[0].next, 12);
  assert.equal(app.form.calls[1].next, false);
  assert.ok(app.calls.every(call => call.path === 'api/dsh-version-updater/state' || call.path.startsWith('api/dsh-version-updater/')));
});

test('a version without a published installer explains why download is unavailable', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const state = { ...baseState, latest: '0.2.3-alpha.4', updateAvailable: true, installerAvailable: false, notes: ['installer-missing'] };
  const app = await mount(component, t, react, sandbox, { fetch: async () => Response.json(state) });
  const buttons = collect(app.tree(), node => node.tag === 'button' && String(node.props.className ?? '').includes('vu-button'));
  assert.equal(buttons[1].props.disabled, true, 'download must be disabled when no installer exists');
  assert.ok(app.texts().some(text => text.includes('官方尚未发布这个版本的 Windows 安装包')));
  assert.ok(app.texts().some(text => text.includes('该版本还没有官方 Windows 安装包')));
});

test('a read-only snapshot disables the action buttons', async () => {
  const { instance, ctx, registrations, setForm, t, react, sandbox } = await setup();
  setForm(makeForm({}, { writable: false }));
  instance.apply(ctx);
  const component = registrations.find(entry => entry.options.name === 'settings.section').component;
  const app = await mount(component, t, react, sandbox, { writable: false, fetch: async () => Response.json(baseState) });
  const buttons = collect(app.tree(), node => node.tag === 'button' && String(node.props.className ?? '').includes('vu-button'));
  for (const button of buttons) assert.equal(button.props.disabled, true);
});
