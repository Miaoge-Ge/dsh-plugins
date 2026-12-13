// Host-side update orchestration. Every side effect is injected so the same
// logic runs in the desktop app and in offline tests.
import {
  GITHUB_RELEASES_PAGE,
  GITHUB_RELEASES_URL,
  NPM_PACKAGE_URL,
  compareVersions,
  errorLabel,
  feedUrl,
  installerUrl,
  isPrerelease,
  normalizeConfig,
  parseFeed,
  parseGitHubReleases,
  parseNpmPackage,
  parseVersion,
  platformSupport,
  selectTarget,
} from './version.mjs';

const ERROR_CODES = new Set([
  'network', 'rate-limited', 'not-found', 'invalid-json', 'fetch-unavailable', 'cancelled',
  'platform', 'signature', 'publisher', 'version', 'download', 'size', 'no-update', 'no-version', 'unknown',
]);

function normalizeError(error, fallback = 'unknown') {
  if (error && typeof error === 'object' && typeof error.code === 'string' && ERROR_CODES.has(error.code)) {
    return { code: error.code, message: String(error.message ?? errorLabel(error.code)) };
  }
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return { code: fallback, message };
}

function plainNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function readJson(fetchImpl, url, { signal, headers = {} } = {}) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: { code: 'fetch-unavailable', message: '当前 Host 不支持 fetch' } };
  }
  try {
    const response = await fetchImpl(url, { headers: { accept: 'application/json', ...headers }, signal });
    const remaining = response?.headers?.get?.('x-ratelimit-remaining');
    if (!response.ok) {
      const rateLimited = response.status === 429 || (response.status === 403 && remaining === '0');
      return {
        ok: false,
        error: {
          code: rateLimited ? 'rate-limited' : response.status === 404 ? 'not-found' : `http-${response.status}`,
          message: `HTTP ${response.status}`,
        },
      };
    }
    const text = await response.text();
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: false, error: { code: 'invalid-json', message: '响应不是 JSON' } };
    }
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, error: { code: 'cancelled', message: '操作已取消' } };
    return { ok: false, error: { code: 'network', message: describeFetchError(error) } };
  }
}

/**
 * Explain a failed fetch with the underlying cause, which undici hides behind
 * a generic "fetch failed" message.
 * @param {unknown} error - thrown fetch error.
 * @returns {string}
 */
function describeFetchError(error) {
  const parts = [String(error?.message ?? error)];
  const cause = error?.cause;
  if (cause && typeof cause === 'object') {
    const code = typeof cause.code === 'string' ? cause.code : '';
    const message = typeof cause.message === 'string' ? cause.message : '';
    const detail = [code, message].filter(part => part !== '' && part !== parts[0]).join(': ');
    if (detail !== '') parts.push(detail);
  }
  return parts.join('（').concat(parts.length > 1 ? '）' : '');
}

async function readText(fetchImpl, url, { signal } = {}) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, error: { code: 'fetch-unavailable', message: '当前 Host 不支持 fetch' } };
  }
  try {
    const response = await fetchImpl(url, { signal });
    if (!response.ok) {
      return {
        ok: false,
        error: {
          code: response.status === 404 ? 'not-found' : `http-${response.status}`,
          message: `HTTP ${response.status}`,
        },
      };
    }
    return { ok: true, value: await response.text() };
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, error: { code: 'cancelled', message: '操作已取消' } };
    return { ok: false, error: { code: 'network', message: describeFetchError(error) } };
  }
}

/**
 * Create the updater used by the tools, the command and the settings page.
 *
 * The caller injects every effect: network transport, current-version reader,
 * installer download, Authenticode verification, state persistence and time.
 * The updater itself never executes a downloaded file and never launches an
 * installer.
 *
 * @param {object} options - injected dependencies.
 * @param {typeof fetch} [options.fetch] - fetch implementation.
 * @param {string} [options.platform] - `process.platform` value.
 * @param {() => number} [options.now] - clock.
 * @param {() => object} [options.readConfig] - live plugin configuration.
 * @param {() => Promise<{version: string, file?: string} | string | null>} [options.currentVersion] - running DSH reader.
 * @param {(input: object) => Promise<string>} [options.download] - downloads one installer and returns its path.
 * @param {(input: object) => Promise<object>} [options.verify] - checks Authenticode and identity.
 * @param {() => Promise<string | null>} [options.publisher] - publisher of the running application.
 * @param {() => string} [options.downloadDir] - default download directory.
 * @param {(state: object) => void} [options.onState] - state persistence hook.
 * @param {(...args: unknown[]) => void} [options.log] - diagnostic sink.
 * @returns {{check: Function, install: Function, hydrate: Function, getState: Function, get platformInfo(): object}}
 */
export function createUpdater(options = {}) {
  const {
    fetch: fetchImpl,
    platform = 'unknown',
    now = () => Date.now(),
    readConfig = () => ({}),
    currentVersion = async () => null,
    download,
    verify,
    publisher = async () => null,
    downloadDir = () => null,
    onState = () => {},
    log = () => {},
  } = options;
  const platformInfo = platformSupport(platform);
  let state = {
    status: 'idle',
    current: null,
    latest: null,
    updateAvailable: false,
    prerelease: false,
    publishedAt: null,
    releaseUrl: null,
    channels: { stable: null, develop: null, nightly: null },
    checkedAt: 0,
    requestId: '',
    installer: null,
    /** null while unknown; false when the official host has no installer for the target. */
    installerAvailable: null,
    error: null,
    notes: [],
    platform: platformInfo,
    settings: { intervalHours: 6, includePrerelease: true, downloadDir: '' },
    targetInstallerUrl: null,
    targetSize: null,
  };

  function snapshot() {
    return JSON.parse(JSON.stringify(state));
  }

  function publish(patch) {
    state = {
      ...state,
      ...patch,
      platform: platformInfo,
      settings: { ...state.settings, ...(patch.settings ?? {}) },
    };
    if (patch.notes === undefined) state.notes = state.notes ?? [];
    const value = snapshot();
    try {
      onState(value);
    } catch (error) {
      log('publish failed', error);
    }
    return value;
  }

  async function resolveCurrent() {
    try {
      const value = await currentVersion();
      const version = typeof value === 'string' ? value : value?.version;
      return parseVersion(version) === null ? null : version;
    } catch (error) {
      log('current version unavailable', error);
      return null;
    }
  }

  // One slow endpoint must not leave the page stuck on "checking"; each source
  // is bounded, and a timed-out edge simply counts as unavailable.
  const bounded = (promise, ms = 4_000) => new Promise(resolve => {
      const timer = setTimeout(() => resolve({ ok: false, error: { code: 'network', message: '请求超时' } }), ms);
      timer.unref?.();
      promise.then(resolve, error => resolve({ ok: false, error: { code: 'network', message: String(error?.message ?? error) } }))
        .finally(() => clearTimeout(timer));
    });

  /** Resolve one promise within a deadline without inventing a success. */
  const withDeadline = (promise, ms = 4_000) => new Promise(resolve => {
    const timer = setTimeout(() => resolve({ ok: false, timedOut: true }), ms);
    timer.unref?.();
    promise.then(value => resolve({ ok: true, value }), error => resolve({ ok: false, error }))
      .finally(() => clearTimeout(timer));
  });

  /**
   * Whether the official host actually serves this version's Windows installer.
   * A missing build is common for a fresh prerelease: the release exists on
   * npm and GitHub before the desktop installer is published.
   * @returns {Promise<boolean | null>} false only for a definitive 404/410.
   */
  async function probeInstaller(url, signal) {
    if (typeof url !== 'string' || !/^https:\/\//.test(url) || typeof fetchImpl !== 'function') return null;
    const result = await withDeadline(fetchImpl(url, { method: 'HEAD', redirect: 'follow', signal }), 5_000);
    if (!result.ok) return null;
    const response = result.value;
    if (response?.ok) return true;
    return response?.status === 404 || response?.status === 410 ? false : null;
  }

  /** Publish the probe result for the target installer after a check. */
  async function attachAvailability(checked, signal) {
    const available = await probeInstaller(checked.targetInstallerUrl, signal);
    if (available === null || checked.installerAvailable === available) return checked;
    const notes = checked.notes.filter(note => note !== 'installer-missing');
    if (available === false) notes.push('installer-missing');
    return publish({ installerAvailable: available, notes });
  }

  async function fetchFeeds(signal) {
    const [stable, develop, nightly] = await Promise.all([
      bounded(readText(fetchImpl, feedUrl('stable'), { signal })),
      bounded(readText(fetchImpl, feedUrl('develop'), { signal })),
      bounded(readText(fetchImpl, feedUrl('nightly'), { signal })),
    ]);
    const feeds = {};
    const notes = [];
    for (const [channel, result] of [['stable', stable], ['develop', develop], ['nightly', nightly]]) {
      if (!result.ok) {
        notes.push(`${channel}-feed-unavailable`);
        continue;
      }
      const parsed = parseFeed(result.value);
      if (parsed === null) {
        notes.push(`${channel}-feed-invalid`);
        continue;
      }
      feeds[channel] = parsed;
    }
    return { feeds, notes };
  }

  async function fetchPrimary(signal) {
    const [npm, desktop] = await Promise.all([
      bounded(readJson(fetchImpl, NPM_PACKAGE_URL, { signal })),
      fetchFeeds(signal),
    ]);
    return { npm, ...desktop };
  }

  // The install tool may request a version before the first automatic check.
  async function installerFor(target, signal) {
    if (state.latest === target && state.targetInstallerUrl) {
      return { url: state.targetInstallerUrl, expectedSize: state.targetSize };
    }
    const { feeds } = await fetchFeeds(signal);
    const feed = Object.values(feeds).find(entry => entry.version === target && entry.url);
    return { url: feed?.url ?? installerUrl(target), expectedSize: feed?.size ?? null };
  }

  /** Optional release metadata; failure only removes the release link enrichment. */
  async function fetchReleases(signal) {
    const github = await bounded(readJson(fetchImpl, GITHUB_RELEASES_URL, {
      signal,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'dsh-version-updater',
      },
    }));
    if (github.ok) return { releases: parseGitHubReleases(github.value), note: null };
    return {
      releases: [],
      note: github.error?.code === 'rate-limited' ? 'github-rate-limited' : 'github-unavailable',
    };
  }

  /** Build and publish one check result from the sources gathered so far. */
  function composeCheck({ config, current, npm, feeds, releases, notes, requestId, trigger }) {
    if (!npm.ok) {
      // npm may be unreachable from some Hosts while GitHub and the desktop
      // feeds still answer; every remaining source can supply a candidate.
      notes.push(npm.error?.code === 'rate-limited' ? 'npm-rate-limited' : 'npm-unavailable');
    }
    const parsed = npm.ok ? parseNpmPackage(npm.value) : { tags: {}, versions: [] };
    const candidates = [];
    for (const entry of parsed.versions) {
      candidates.push({ version: entry.version, source: 'npm', publishedAt: entry.publishedAt });
    }
    for (const release of releases) {
      candidates.push({
        version: release.version,
        source: 'github',
        publishedAt: release.publishedAt,
        releaseUrl: release.releaseUrl,
        prerelease: release.prerelease,
      });
    }
    for (const [channel, feed] of Object.entries(feeds)) {
      candidates.push({
        version: feed.version,
        source: `${channel}-feed`,
        installerUrl: feed.url,
        expectedSize: feed.size,
      });
    }
    const selected = selectTarget({ running: current, candidates, includePrerelease: config.includePrerelease });
    if (selected === null) {
      if (!npm.ok && releases.length === 0 && Object.keys(feeds).length === 0) {
        return publish({
          status: 'error',
          checkedAt: now(),
          current,
          latest: null,
          updateAvailable: false,
          prerelease: false,
          publishedAt: null,
          releaseUrl: null,
          channels: { stable: null, develop: null, nightly: null },
          installer: null,
          installerAvailable: null,
          error: normalizeError(npm.error, 'network'),
          notes,
          requestId,
        });
      }
      const relaxed = selectTarget({ running: current, candidates, includePrerelease: true });
      if (relaxed !== null && isPrerelease(relaxed.version)) {
        notes.push(`prerelease-only 仅发布了预发布版本 ${relaxed.version}；如需更新请在配置中开启“包含预发布”。`);
      }
      return publish({
        status: 'ok',
        checkedAt: now(),
        current,
        latest: null,
        updateAvailable: false,
        prerelease: false,
        publishedAt: null,
        releaseUrl: null,
        channels: {
          stable: feeds.stable?.version ?? null,
          develop: feeds.develop?.version ?? null,
          nightly: feeds.nightly?.version ?? null,
        },
        installer: null,
        installerAvailable: null,
        error: null,
        notes,
        requestId,
        targetInstallerUrl: null,
        targetSize: null,
      });
    }
    const release = releases.find(entry => entry.version === selected.version);
    const publishedAt = release?.publishedAt ?? selected.candidate.publishedAt ?? null;
    const releaseUrl = release?.releaseUrl
      ?? `${GITHUB_RELEASES_PAGE}/tag/dsh-v${selected.version}`;
    return publish({
      status: 'ok',
      checkedAt: now(),
      current,
      latest: selected.version,
      updateAvailable: selected.updateAvailable,
      prerelease: isPrerelease(selected.version),
      publishedAt,
      releaseUrl,
      channels: {
        stable: feeds.stable?.version ?? null,
        develop: feeds.develop?.version ?? null,
        nightly: feeds.nightly?.version ?? null,
      },
      installer: null,
      installerAvailable: null,
      error: null,
      notes,
      requestId,
      trigger,
      targetInstallerUrl: selected.candidate.installerUrl ?? installerUrl(selected.version),
      targetSize: plainNumber(selected.candidate.expectedSize),
    });
  }

  async function check({ requestId = '', trigger = 'auto', signal, partial = false } = {}) {
    const config = normalizeConfig(readConfig());
    publish({ status: 'checking', requestId, error: null, notes: [], settings: config });
    const current = await resolveCurrent();
    const primary = await fetchPrimary(signal);
    if (partial) {
      // Resolve the page request as soon as the fast sources answer; release
      // notes arrive through a background enrichment that republishes the state.
      const first = composeCheck({ config, current, npm: primary.npm, feeds: primary.feeds,
        releases: [], notes: primary.notes, requestId, trigger });
      void fetchReleases(signal).then(result => {
        const notes = primary.notes.slice();
        if (result.note) notes.push(result.note);
        const enriched = composeCheck({ config, current, npm: primary.npm, feeds: primary.feeds,
          releases: result.releases, notes, requestId, trigger });
        void attachAvailability(enriched, signal);
      }).catch(error => log('release enrichment failed', error));
      void attachAvailability(first, signal);
      return first;
    }
    const releases = await fetchReleases(signal);
    const notes = primary.notes.slice();
    if (releases.note) notes.push(releases.note);
    const checked = composeCheck({ config, current, npm: primary.npm, feeds: primary.feeds,
      releases: releases.releases, notes, requestId, trigger });
    return attachAvailability(checked, signal);
  }

  async function install({ version, requestId = '', signal } = {}) {
    const config = normalizeConfig(readConfig());
    publish({ settings: config, requestId });
    if (!platformInfo.canDownload) {
      const target = typeof version === 'string' && parseVersion(version) !== null ? version : state.latest;
      return publish({
        status: 'error',
        requestId,
        error: {
          code: 'platform',
          message: `自动下载安装包仅支持 Windows，当前平台为 ${platformInfo.key}`,
        },
        latest: target ?? null,
        installer: null,
      });
    }
    const current = await resolveCurrent();
    let target = typeof version === 'string' && parseVersion(version) !== null ? version : state.latest;
    if (target === null || target === undefined) {
      await check({ signal });
      target = state.latest;
    }
    if (typeof target !== 'string' || parseVersion(target) === null) {
      return publish({
        status: 'error',
        requestId,
        current,
        error: { code: 'no-version', message: '没有可安装的官方版本，请先检查更新' },
        installer: null,
      });
    }
    if (typeof current === 'string' && compareVersions(target, current) <= 0) {
      return publish({
        status: 'error',
        requestId,
        current,
        error: { code: 'no-update', message: `当前版本 ${current} 已是该版本或更新，无需安装` },
        installer: null,
      });
    }
    const { url, expectedSize } = await installerFor(target, signal);
    const selected = { latest: target, targetInstallerUrl: url, targetSize: expectedSize };
    // A fresh prerelease can exist on npm/GitHub before the official host
    // publishes its Windows installer; fail with that reason instead of a
    // confusing HTTP 404 page later.
    const available = await probeInstaller(url, signal);
    if (available === false) {
      return publish({
        status: 'error',
        requestId,
        current,
        ...selected,
        updateAvailable: typeof current === 'string' ? compareVersions(target, current) > 0 : true,
        installerAvailable: false,
        installer: null,
        error: {
          code: 'installer-missing',
          message: `官方尚未发布 ${target} 的 Windows 安装包；桌面渠道当前为 stable ${state.channels?.stable ?? '未知'}、develop ${state.channels?.develop ?? '未知'}、nightly ${state.channels?.nightly ?? '未知'}`,
        },
      });
    }
    publish({ status: 'downloading', requestId, current, ...selected, error: null });
    let filePath;
    try {
      filePath = await download({
        version: target,
        url,
        dir: config.downloadDir === '' ? downloadDir() : config.downloadDir,
        expectedSize,
        signal,
      });
    } catch (error) {
      return publish({
        status: 'error',
        requestId,
        current,
        latest: target,
        error: normalizeError(error, 'download'),
        installer: null,
      });
    }
    if (typeof filePath !== 'string' || filePath.length === 0) {
      return publish({
        status: 'error',
        requestId,
        error: { code: 'download', message: '下载未返回安装包路径' },
        installer: null,
      });
    }
    publish({ status: 'verifying', requestId, current, latest: target });
    let verification;
    try {
      const expectedPublisher = await publisher();
      verification = await verify({ path: filePath, version: target, expectedPublisher, signal });
    } catch (error) {
      return publish({
        status: 'error',
        requestId,
        current,
        latest: target,
        error: normalizeError(error, 'signature'),
        installer: null,
      });
    }
    if (verification === null || verification?.ok !== true) {
      return publish({
        status: 'error',
        requestId,
        current,
        latest: target,
        error: {
          code: typeof verification?.code === 'string' ? verification.code : 'signature',
          message: typeof verification?.message === 'string' ? verification.message : '安装包未通过 Authenticode 验证',
        },
        installer: null,
      });
    }
    return publish({
      status: 'ready',
      requestId,
      checkedAt: now(),
      current,
      latest: target,
      updateAvailable: compareVersions(target, current) > 0,
      error: null,
      installer: {
        path: filePath,
        publisher: typeof verification.publisher === 'string' ? verification.publisher : null,
        productVersion: typeof verification.productVersion === 'string' ? verification.productVersion : null,
        verifiedAt: now(),
      },
      installerAvailable: true,
    });
  }

  function hydrate(stored) {
    if (!stored || typeof stored !== 'object') return snapshot();
    const merged = {
      ...state,
      ...stored,
      platform: platformInfo,
      status: stored.status === 'downloading' || stored.status === 'verifying' || stored.status === 'checking'
        ? 'idle'
        : stored.status,
      installer: stored.installer && typeof stored.installer === 'object' ? stored.installer : null,
      channels: { stable: null, develop: null, nightly: null, ...(stored.channels ?? {}) },
      notes: Array.isArray(stored.notes) ? stored.notes.slice(0, 8) : [],
      settings: { ...state.settings, ...(stored.settings ?? {}), ...normalizeConfig(readConfig()) },
    };
    state = merged;
    return snapshot();
  }

  return {
    check,
    install,
    hydrate,
    getState: snapshot,
    get platformInfo() {
      return platformInfo;
    },
  };
}
