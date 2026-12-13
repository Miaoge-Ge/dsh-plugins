import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdater } from '../src/service.mjs';
import { installerUrl } from '../src/version.mjs';

const NPM_URL = 'registry.npmjs.org';
const GITHUB_URL = 'api.github.com';
const STABLE_URL = 'stable.yml';
const DEVELOP_URL = 'develop.yml';
const NIGHTLY_URL = 'nightly.yml';
const INSTALLER_URL = 'deepseek-harness-';

const NPM_BODY = {
  'dist-tags': { latest: '0.2.2-rc.5', alpha: '0.2.3-alpha.3' },
  versions: { '0.2.2-rc.5': {}, '0.2.3-alpha.3': {} },
  time: { '0.2.2-rc.5': '2026-11-18T10:15:27.912Z', '0.2.3-alpha.3': '2026-11-28T12:36:49Z' },
};

const GITHUB_BODY = [
  {
    tag_name: 'dsh-v0.2.3-alpha.3',
    prerelease: true,
    published_at: '2026-11-28T12:36:49Z',
    html_url: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3',
  },
  {
    tag_name: 'dsh-v0.2.2-rc.5',
    prerelease: true,
    published_at: '2026-11-18T12:51:39Z',
    html_url: 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.5',
  },
];

const STABLE_BODY = `version: 0.2.2-rc.5
files:
  - url: >-
      https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.2-rc.5-win-x64.exe
    size: 299593552
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.2-rc.5-win-x64.exe
`;

const NIGHTLY_BODY = `version: 0.2.3-alpha.3
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.3-alpha.3-win-x64.exe
`;

function jsonResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function textResponse(body, status = 200) {
  return new Response(body, { status });
}

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [needle, route] of Object.entries(routes)) {
      if (!String(url).includes(needle)) continue;
      if (typeof route === 'function') return route(url, init);
      return route;
    }
    throw new Error(`unexpected request: ${url}`);
  };
  return { fetchImpl, calls };
}

function defaultRoutes(overrides = {}) {
  return {
    [NPM_URL]: () => jsonResponse(NPM_BODY),
    [GITHUB_URL]: () => jsonResponse(GITHUB_BODY),
    [STABLE_URL]: () => textResponse(STABLE_BODY),
    [DEVELOP_URL]: () => textResponse(NIGHTLY_BODY),
    [NIGHTLY_URL]: () => textResponse(NIGHTLY_BODY),
    ...overrides,
  };
}

function newUpdater({ routes = defaultRoutes(), ...options } = {}) {
  const published = [];
  const downloads = [];
  const verifications = [];
  const { fetchImpl } = fakeFetch(routes);
  const updater = createUpdater({
    fetch: fetchImpl,
    platform: 'win32',
    now: () => 1_700_000_000_000,
    currentVersion: async () => '0.2.2-rc.5',
    download: async input => {
      downloads.push(input);
      return 'C:\\Temp\\deepseek-harness-0.2.3-alpha.3-win-x64.exe';
    },
    verify: async input => {
      verifications.push(input);
      return { ok: true, publisher: 'CN=DeepSeek', productVersion: '0.2.3-alpha.3' };
    },
    publisher: async () => 'CN=DeepSeek',
    downloadDir: () => 'C:\\Temp',
    onState: state => published.push(state),
    ...options,
  });
  return { updater, published, downloads, verifications };
}

test('check aggregates npm, GitHub and all three desktop channels without downloading anything', async () => {
  const { updater, published, downloads, verifications } = newUpdater();
  const state = await updater.check({});
  assert.equal(state.status, 'ok');
  assert.equal(state.current, '0.2.2-rc.5');
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.equal(state.updateAvailable, true);
  assert.equal(state.prerelease, true);
  assert.equal(state.publishedAt, '2026-11-28T12:36:49Z');
  assert.equal(state.releaseUrl, 'https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.3');
  assert.deepEqual(state.channels, { stable: '0.2.2-rc.5', develop: '0.2.3-alpha.3', nightly: '0.2.3-alpha.3' });
  assert.equal(state.checkedAt, 1_700_000_000_000);
  assert.equal(state.error, null);
  assert.deepEqual(state.notes, []);
  assert.equal(downloads.length, 0);
  assert.equal(verifications.length, 0);
  assert.equal(published.at(-1).status, 'ok');
});

test('a release without a published Windows installer is reported and never downloaded', async () => {
  const { updater, downloads } = newUpdater({
    routes: defaultRoutes({ [INSTALLER_URL]: () => new Response(null, { status: 404 }) }),
  });
  const checked = await updater.check({});
  assert.equal(checked.installerAvailable, false);
  assert.ok(checked.notes.includes('installer-missing'));
  const state = await updater.install({ version: '0.2.3-alpha.3' });
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'installer-missing');
  assert.match(state.error.message, /尚未发布 0\.2\.3-alpha\.3 的 Windows 安装包/);
  assert.equal(downloads.length, 0, 'a missing build must not start a download');
});

test('an available installer probes clean and keeps the download action usable', async () => {
  const { updater } = newUpdater({
    routes: defaultRoutes({ [INSTALLER_URL]: () => new Response(null, { status: 200 }) }),
  });
  const state = await updater.check({});
  assert.equal(state.installerAvailable, true);
  assert.equal(state.notes.includes('installer-missing'), false);
});

test('the develop channel supplies the installer for its newer build', async () => {
  const alpha4Feed = `version: 0.2.3-alpha.4
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/develop/deepseek-harness-0.2.3-alpha.4-win-x64.exe
`;
  const installer = 'https://download.deepseek.com/dsh-desk/bin/win-x64/develop/deepseek-harness-0.2.3-alpha.4-win-x64.exe';
  const { updater, downloads } = newUpdater({
    routes: defaultRoutes({
      [DEVELOP_URL]: () => textResponse(alpha4Feed),
      [INSTALLER_URL]: url => String(url).includes('develop/')
        ? new Response(null, { status: 200 })
        : new Response(null, { status: 404 }),
    }),
  });
  const checked = await updater.check({});
  assert.equal(checked.latest, '0.2.3-alpha.4');
  assert.equal(checked.channels.develop, '0.2.3-alpha.4');
  assert.equal(checked.installerAvailable, true);
  assert.equal(checked.targetInstallerUrl, installer);
  const state = await updater.install({ version: '0.2.3-alpha.4' });
  assert.equal(state.status, 'ready');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].url, installer);
});

test('an explicit 0.3 version before the first check uses the channel URL and its own size', async () => {
  const version = '0.3.0-rc.1';
  const stable = installerUrl(version).replace('/win-x64/', '/win-x64/stable/');
  const develop = installerUrl(version).replace('/win-x64/', '/win-x64/develop/');
  const { updater, downloads } = newUpdater({
    currentVersion: async () => '0.3.0-alpha.1',
    routes: defaultRoutes({
      [STABLE_URL]: () => textResponse(`version: ${version}\npath: ${stable}\nsize: 311474648`),
      [DEVELOP_URL]: () => textResponse(`version: ${version}\npath: ${develop}\nsize: 311475512`),
      [INSTALLER_URL]: url => new Response(null, { status: url === stable ? 200 : 404 }),
    }),
  });
  const state = await updater.install({ version });
  assert.equal(state.status, 'ready');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].url, stable);
  assert.equal(downloads[0].expectedSize, 311474648);
});

test('matching version numbers do not mix the stable URL with a develop-only size', async () => {
  const version = '0.3.0-rc.1';
  const stable = installerUrl(version).replace('/win-x64/', '/win-x64/stable/');
  const develop = installerUrl(version).replace('/win-x64/', '/win-x64/develop/');
  const { updater } = newUpdater({
    routes: defaultRoutes({
      [STABLE_URL]: () => textResponse(`version: ${version}\npath: ${stable}`),
      [DEVELOP_URL]: () => textResponse(`version: ${version}\npath: ${develop}\nsize: 311475512`),
    }),
  });
  const checked = await updater.check();
  assert.equal(checked.targetInstallerUrl, stable);
  assert.equal(checked.targetSize, null);
});

test('a failing GitHub request keeps the npm result and records a readable note', async () => {
  const { updater } = newUpdater({
    routes: defaultRoutes({
      [GITHUB_URL]: () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
    }),
  });
  const state = await updater.check({});
  assert.equal(state.status, 'ok');
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.ok(state.notes.includes('github-rate-limited'));
  assert.match(state.releaseUrl, /dsh-v0\.2\.3-alpha\.3$/);
});

test('a failing npm request falls back to GitHub and the desktop feeds', async () => {
  const { updater } = newUpdater({
    routes: defaultRoutes({ [NPM_URL]: () => { throw new TypeError('fetch failed'); } }),
  });
  const state = await updater.check({});
  assert.equal(state.status, 'ok');
  assert.equal(state.error, null);
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.ok(state.notes.includes('npm-unavailable'));
  assert.equal(state.current, '0.2.2-rc.5');
  assert.deepEqual(state.channels, { stable: '0.2.2-rc.5', develop: '0.2.3-alpha.3', nightly: '0.2.3-alpha.3' });
});

test('every source failing is the only case that reports a network error', async () => {
  const { updater } = newUpdater({
    routes: {
      [NPM_URL]: () => { throw new TypeError('fetch failed'); },
      [GITHUB_URL]: () => { throw new TypeError('fetch failed'); },
      [STABLE_URL]: () => { throw new TypeError('fetch failed'); },
      [DEVELOP_URL]: () => { throw new TypeError('fetch failed'); },
      [NIGHTLY_URL]: () => { throw new TypeError('fetch failed'); },
    },
  });
  const state = await updater.check({});
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'network');
  assert.ok(state.notes.includes('npm-unavailable'));
});

test('an unavailable feed becomes a note and does not fail the check', async () => {
  const { updater } = newUpdater({
    routes: defaultRoutes({ [NIGHTLY_URL]: () => new Response('', { status: 503 }) }),
  });
  const state = await updater.check({});
  assert.equal(state.status, 'ok');
  assert.ok(state.notes.includes('nightly-feed-unavailable'));
  assert.equal(state.channels.nightly, null);
  assert.equal(state.channels.stable, '0.2.2-rc.5');
});

test('a hanging source is bounded instead of leaving the check running', async () => {
  const { updater } = newUpdater({
    routes: defaultRoutes({ [NPM_URL]: () => new Promise(() => {}) }),
  });
  const state = await updater.check({});
  assert.equal(state.status, 'ok');
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.ok(state.notes.includes('npm-unavailable'));
});

test('a page check resolves from the fast sources before GitHub answers, then enriches', async () => {
  let release;
  const enriched = [{
    tag_name: 'dsh-v0.2.3-alpha.3',
    prerelease: true,
    published_at: '2026-12-01T00:00:00Z',
    html_url: 'https://example.test/enriched-release',
  }];
  const { updater } = newUpdater({
    routes: defaultRoutes({
      [GITHUB_URL]: () => new Promise(resolve => { release = () => resolve(jsonResponse(enriched)); }),
    }),
  });
  const state = await updater.check({ partial: true });
  assert.equal(state.status, 'ok');
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.notEqual(state.releaseUrl, 'https://example.test/enriched-release');
  release();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(updater.getState().publishedAt, '2026-12-01T00:00:00Z');
  assert.equal(updater.getState().releaseUrl, 'https://example.test/enriched-release');
});

test('excluding prereleases reports prerelease-only instead of inventing a stable version', async () => {
  const { updater } = newUpdater({ readConfig: () => ({ includePrerelease: false, intervalHours: 6, downloadDir: '' }) });
  const state = await updater.check({});
  assert.equal(state.latest, null);
  assert.equal(state.updateAvailable, false);
  assert.ok(state.notes.some(note => note.startsWith('prerelease-only')));
});

test('install is refused off Windows without downloading anything', async () => {
  const { updater, downloads, verifications } = newUpdater({ platform: 'darwin' });
  const state = await updater.install({ version: '0.2.3-alpha.3' });
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'platform');
  assert.equal(downloads.length, 0);
  assert.equal(verifications.length, 0);
});

test('install on Windows downloads the official URL and reports a verified installer without executing it', async () => {
  const { updater, downloads, verifications, published } = newUpdater();
  const state = await updater.install({ version: '0.2.3-alpha.3' });
  assert.equal(state.status, 'ready');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].url, installerUrl('0.2.3-alpha.3'));
  assert.equal(downloads[0].dir, 'C:\\Temp');
  assert.equal(verifications.length, 1);
  assert.equal(verifications[0].path, 'C:\\Temp\\deepseek-harness-0.2.3-alpha.3-win-x64.exe');
  assert.equal(verifications[0].expectedPublisher, 'CN=DeepSeek');
  assert.equal(state.installer.path, 'C:\\Temp\\deepseek-harness-0.2.3-alpha.3-win-x64.exe');
  assert.equal(state.installer.publisher, 'CN=DeepSeek');
  assert.equal(state.installer.productVersion, '0.2.3-alpha.3');
  assert.ok(published.some(entry => entry.status === 'downloading'));
  assert.ok(published.some(entry => entry.status === 'verifying'));
});

test('a rejected signature keeps the installer out of the ready state', async () => {
  const { updater } = newUpdater({
    verify: async () => ({ ok: false, code: 'signature', message: '签名状态为 NotSigned' }),
  });
  const state = await updater.install({ version: '0.2.3-alpha.3' });
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'signature');
  assert.equal(state.installer, null);
  assert.match(state.error.message, /NotSigned/);
});

test('a download failure is classified and never reaches verification', async () => {
  const { updater, verifications } = newUpdater({
    download: async () => {
      const error = new Error('安装包大小与官方清单不符');
      error.code = 'size';
      throw error;
    },
  });
  const state = await updater.install({ version: '0.2.3-alpha.3' });
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'size');
  assert.equal(verifications.length, 0);
});

test('install refuses a target that is not newer, and reports a missing target', async () => {
  const { updater } = newUpdater();
  const same = await updater.install({ version: '0.2.2-rc.5' });
  assert.equal(same.status, 'error');
  assert.equal(same.error.code, 'no-update');
  const ahead = newUpdater({ currentVersion: async () => '9.9.9' }).updater;
  const missing = await ahead.install({});
  assert.equal(missing.status, 'error');
  assert.equal(missing.error.code, 'no-update');
});

test('a pending 0.3 update does not authorize downloading an older target', async () => {
  const { updater, downloads } = newUpdater({
    currentVersion: async () => '0.3.0-alpha.1',
    routes: defaultRoutes({ [DEVELOP_URL]: () => textResponse('version: 0.3.0-rc.1') }),
  });
  const checked = await updater.check();
  assert.equal(checked.updateAvailable, true);
  const refused = await updater.install({ version: '0.2.3-alpha.4' });
  assert.equal(refused.error.code, 'no-update');
  assert.equal(refused.latest, '0.3.0-rc.1');
  assert.equal(refused.targetInstallerUrl, checked.targetInstallerUrl);
  assert.equal(downloads.length, 0);
});

test('hydrate restores the stored state and never leaves a stale working status', () => {
  const { updater } = newUpdater();
  const state = updater.hydrate({
    status: 'downloading',
    current: '0.2.2-rc.5',
    latest: '0.2.3-alpha.3',
    updateAvailable: true,
    installer: { path: 'C:\\Temp\\old.exe' },
  });
  assert.equal(state.status, 'idle');
  assert.equal(state.latest, '0.2.3-alpha.3');
  assert.equal(state.installer.path, 'C:\\Temp\\old.exe');
  assert.deepEqual(state.channels, { stable: null, develop: null, nightly: null });
  assert.equal(state.platform.canDownload, true);
});
