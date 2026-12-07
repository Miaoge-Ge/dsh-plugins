import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_RELEASES_PAGE,
  compareVersions,
  errorLabel,
  feedUrl,
  formatCheckText,
  formatInstallText,
  installerFileName,
  installerUrl,
  isPrerelease,
  normalizeConfig,
  parseFeed,
  parseGitHubReleases,
  parseNpmPackage,
  parseRequest,
  parseState,
  platformSupport,
  requestFresh,
  selectTarget,
  tagToVersion,
} from '../src/version.mjs';

const NPM = {
  'dist-tags': { latest: '0.2.2-rc.5', alpha: '0.2.3-alpha.3' },
  versions: { '0.1.0': {}, '0.2.2-rc.5': {}, '0.2.3-alpha.2': {}, '0.2.3-alpha.3': {} },
  time: {
    '0.2.2-rc.5': '2026-11-18T10:15:27.912Z',
    '0.2.3-alpha.2': '2026-11-22T11:00:39Z',
    '0.2.3-alpha.3': '2026-11-28T12:36:49Z',
  },
};

const RELEASES = [
  { tag_name: 'dsh-v0.2.3-alpha.3', prerelease: true, published_at: '2026-11-28T12:36:49Z', html_url: `${GITHUB_RELEASES_PAGE}/tag/dsh-v0.2.3-alpha.3` },
  { tag_name: 'dsh-v0.2.2-rc.5', prerelease: true, published_at: '2026-11-18T12:51:39Z', html_url: `${GITHUB_RELEASES_PAGE}/tag/dsh-v0.2.2-rc.5` },
  { tag_name: 'website-update', prerelease: false, published_at: '2026-11-20T00:00:00Z', html_url: `${GITHUB_RELEASES_PAGE}/tag/website-update` },
];

const STABLE_FEED = `version: 0.2.2-rc.5
files:
  - url: >-
      https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.2-rc.5-win-x64.exe
    sha512: >-
      abc
    size: 299593552
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.2-rc.5-win-x64.exe
sha512: >-
  abc
releaseDate: '2026-11-18T11:35:49.720Z'
stagingPercentage: 100
`;

test('semver precedence follows SemVer, including prerelease ordering', () => {
  assert.equal(compareVersions('0.2.3', '0.2.2'), 1);
  assert.equal(compareVersions('0.2.10', '0.2.9'), 1);
  assert.equal(compareVersions('0.2.3-alpha.3', '0.2.3-alpha.2'), 1);
  assert.equal(compareVersions('0.2.3-alpha.3', '0.2.2-rc.5'), 1);
  assert.equal(compareVersions('0.2.3', '0.2.3-rc.9'), 1);
  assert.equal(compareVersions('0.2.3-alpha', '0.2.3-alpha.1'), -1);
  assert.equal(compareVersions('0.2.3-alpha.1', '0.2.3-alpha.beta'), -1);
  assert.equal(compareVersions('1.0.0+build.2', '1.0.0+build.1'), 0);
  assert.equal(compareVersions('0.2.3', '0.2.3'), 0);
  assert.throws(() => compareVersions('latest', '0.2.3'), /无法解析/);
});

test('version helpers recognize prereleases, tags and official URLs', () => {
  assert.equal(isPrerelease('0.2.3-alpha.3'), true);
  assert.equal(isPrerelease('0.2.2'), false);
  assert.equal(isPrerelease('not-a-version'), false);
  assert.equal(tagToVersion('dsh-v0.2.3-alpha.3'), '0.2.3-alpha.3');
  assert.equal(tagToVersion('v1.2.3'), null);
  assert.equal(tagToVersion(undefined), null);
  assert.equal(
    installerUrl('0.2.3-alpha.3'),
    'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.3-alpha.3-win-x64.exe',
  );
  assert.equal(installerFileName('0.2.3-alpha.3'), 'deepseek-harness-0.2.3-alpha.3-win-x64.exe');
  assert.equal(feedUrl('nightly'), 'https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml');
  assert.deepEqual(platformSupport('win32'), { key: 'win32', canDownload: true, reason: null });
  assert.deepEqual(platformSupport('darwin'), { key: 'darwin', canDownload: false, reason: 'windows-only' });
});

test('target selection prefers the newest version and can exclude prereleases', () => {
  const npm = parseNpmPackage(NPM);
  const releases = parseGitHubReleases(RELEASES);
  const candidates = [
    ...npm.versions.map(entry => ({ version: entry.version, source: 'npm', publishedAt: entry.publishedAt })),
    ...releases.map(entry => ({ version: entry.version, source: 'github', releaseUrl: entry.releaseUrl })),
  ];
  const withPrerelease = selectTarget({ running: '0.2.2-rc.5', candidates, includePrerelease: true });
  assert.equal(withPrerelease.version, '0.2.3-alpha.3');
  assert.equal(withPrerelease.updateAvailable, true);
  const withoutPrerelease = selectTarget({ running: '0.2.2-rc.5', candidates, includePrerelease: false });
  assert.equal(withoutPrerelease.version, '0.1.0');
  assert.equal(withoutPrerelease.updateAvailable, false);
  const onlyPrereleases = candidates.filter(candidate => candidate.version === '0.2.3-alpha.3');
  assert.equal(selectTarget({ running: '0.2.2-rc.5', candidates: onlyPrereleases, includePrerelease: false }), null);
  const upToDate = selectTarget({ running: '0.2.3-alpha.3', candidates, includePrerelease: true });
  assert.equal(upToDate.updateAvailable, false);
  assert.equal(selectTarget({ running: '0.2.2-rc.5', candidates: [] }), null);
  assert.equal(selectTarget({ running: '0.2.2-rc.5', candidates: ['garbage', '0.2.4-beta.1'] }).version, '0.2.4-beta.1');
});

test('release sources parse npm, GitHub and desktop channel feeds', () => {
  const npm = parseNpmPackage(NPM);
  assert.equal(npm.tags.alpha, '0.2.3-alpha.3');
  assert.equal(npm.versions.length, 4);
  assert.equal(npm.versions.find(entry => entry.version === '0.2.3-alpha.3').publishedAt, '2026-11-28T12:36:49Z');

  const releases = parseGitHubReleases(RELEASES);
  assert.equal(releases.length, 2);
  assert.equal(releases[0].version, '0.2.3-alpha.3');
  assert.equal(releases[0].prerelease, true);
  assert.equal(releases[0].releaseUrl, `${GITHUB_RELEASES_PAGE}/tag/dsh-v0.2.3-alpha.3`);

  assert.deepEqual(parseFeed(STABLE_FEED), {
    version: '0.2.2-rc.5',
    url: 'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.2-rc.5-win-x64.exe',
    size: 299593552,
  });
  assert.equal(parseFeed('not: a feed'), null);
  assert.equal(parseFeed(''), null);
});

test('configuration normalization keeps only supported values', () => {
  assert.deepEqual(normalizeConfig(undefined), { intervalHours: 6, includePrerelease: true, downloadDir: '' });
  assert.deepEqual(
    normalizeConfig({ intervalHours: 0, includePrerelease: false, downloadDir: '  C:\\Temp  ' }),
    { intervalHours: 0, includePrerelease: false, downloadDir: 'C:\\Temp' },
  );
  assert.equal(normalizeConfig({ intervalHours: -3 }).intervalHours, 6);
  assert.equal(normalizeConfig({ intervalHours: 'x' }).intervalHours, 6);
  assert.equal(normalizeConfig({ downloadDir: 42 }).downloadDir, '');
});

test('one-shot requests and stored state survive a round trip', () => {
  const request = parseRequest(JSON.stringify({ id: 'check-abc123', action: 'check', at: 1_000 }));
  assert.deepEqual(request, { id: 'check-abc123', action: 'check', at: 1_000 });
  assert.equal(parseRequest(JSON.stringify({ id: 'x', action: 'check', at: 1 })), null);
  assert.equal(parseRequest(JSON.stringify({ id: 'install-abc', action: 'nuke', at: 1 })), null);
  assert.equal(parseRequest('{oops'), null);
  assert.equal(parseRequest(''), null);
  assert.equal(parseRequest(JSON.stringify({ id: 'install-abc', action: 'install', at: 1, version: '0.2.3-alpha.3' })).version, '0.2.3-alpha.3');
  assert.equal(parseRequest(JSON.stringify({ id: 'install-abc', action: 'install', at: 1, version: 'latest' })).version, undefined);

  assert.equal(requestFresh(request, 2_000), true);
  assert.equal(requestFresh(request, 1_000 + 10 * 60 * 1000), false);
  assert.equal(requestFresh(request, 500), false);
  assert.equal(requestFresh(null), false);

  const state = { status: 'ok', latest: '0.2.3-alpha.3', channels: { stable: '1', nightly: '2' } };
  assert.deepEqual(parseState(JSON.stringify(state)), state);
  assert.equal(parseState('[]'), null);
  assert.equal(parseState('nope'), null);
});

test('tool and command text reports versions, channels, errors and next steps', () => {
  const text = formatCheckText({
    status: 'ok', current: '0.2.2-rc.5', latest: '0.2.3-alpha.3', prerelease: true,
    publishedAt: '2026-11-28T12:36:49Z', releaseUrl: `${GITHUB_RELEASES_PAGE}/tag/dsh-v0.2.3-alpha.3`,
    channels: { stable: '0.2.2-rc.5', develop: '0.2.3-alpha.4', nightly: '0.2.3-alpha.3' },
    updateAvailable: true, notes: [], platform: platformSupport('win32'),
  });
  assert.match(text, /当前版本：0\.2\.2-rc\.5/);
  assert.match(text, /最新版本：0\.2\.3-alpha\.3（预发布）/);
  assert.match(text, /发布日期：2026-11-28/);
  assert.match(text, /stable 0\.2\.2-rc\.5 · develop 0\.2\.3-alpha\.4 · nightly 0\.2\.3-alpha\.3/);
  assert.match(text, /有新版本/);
  assert.match(text, /不会自动安装/);

  const upToDate = formatCheckText({
    status: 'ok', current: '0.2.3-alpha.3', latest: '0.2.3-alpha.3', updateAvailable: false,
    channels: {}, notes: [], platform: platformSupport('darwin'),
  });
  assert.match(upToDate, /已是最新版本/);
  assert.match(upToDate, /仅支持 Windows/);

  const missing = formatCheckText({
    status: 'ok', current: '0.2.3-alpha.3', latest: '0.2.3-alpha.4', updateAvailable: true,
    installerAvailable: false, channels: {}, notes: ['installer-missing'], platform: platformSupport('win32'),
  });
  assert.match(missing, /官方尚未发布该版本的 Windows 安装包/);
  assert.doesNotMatch(missing, /可在“设置 → DSH 版本”下载/);
  assert.match(missing, /提示：该版本还没有官方 Windows 安装包/);

  const failed = formatCheckText({
    status: 'error', current: '0.2.3', error: { code: 'rate-limited', message: 'HTTP 403' },
    channels: {}, notes: [], platform: platformSupport('win32'),
  });
  assert.match(failed, /检查失败/);
  assert.match(failed, /请求被限流/);

  const ready = formatInstallText({
    status: 'ready', current: '0.2.2-rc.5', latest: '0.2.3-alpha.3',
    installer: { path: 'C:\\Temp\\deepseek-harness-0.2.3-alpha.3-win-x64.exe', productVersion: '0.2.3-alpha.3', publisher: 'CN=DeepSeek' },
    error: null, platform: platformSupport('win32'),
  });
  assert.match(ready, /C:\\Temp\\deepseek-harness-0\.2\.3-alpha\.3-win-x64\.exe/);
  assert.match(ready, /系统托盘/);
  assert.match(ready, /不会自动运行安装程序/);

  const rejected = formatInstallText({
    status: 'error', latest: '0.2.3-alpha.3', error: { code: 'signature', message: '签名状态为 NotSigned' },
    platform: platformSupport('win32'),
  });
  assert.match(rejected, /失败/);
  assert.match(rejected, /签名验证失败/);

  assert.equal(errorLabel('network'), '网络请求失败');
  assert.equal(errorLabel('http-502'), '接口返回 HTTP 502');
  assert.equal(errorLabel('something-new'), '未知错误');
});
