// Dependency-free version logic shared by the Host plugin, its tools and the
// browser bundle. Every function here is pure so it can be tested offline.
export const NPM_PACKAGE_URL = 'https://registry.npmjs.org/@deepseek-ai/dsh';
export const GITHUB_RELEASES_URL = 'https://api.github.com/repos/deepseek-ai/deepseek-harness/releases?per_page=40';
export const GITHUB_RELEASES_PAGE = 'https://github.com/deepseek-ai/deepseek-harness/releases';
export const FEED_BASE = 'https://download.deepseek.com/dsh-desk/feeds/win-x64';
export const INSTALLER_BASE = 'https://download.deepseek.com/dsh-desk/bin/win-x64';
export const REQUEST_TTL_MS = 10 * 60 * 1000;
export const RELEASES_PAGE_LABEL = 'GitHub Releases';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parse one version into comparable parts.
 * @param {unknown} text - candidate version string.
 * @returns {{text: string, major: number, minor: number, patch: number, prerelease: string[]} | null}
 */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const match = SEMVER.exec(trimmed);
  if (!match) return null;
  return {
    text: trimmed,
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0;
  // A release outranks any prerelease of the same numeric version.
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b);
      if (difference !== 0) return difference < 0 ? -1 : 1;
      continue;
    }
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

/**
 * Compare two versions with SemVer precedence.
 * @param {string} left - first version.
 * @param {string} right - second version.
 * @returns {number} negative, zero, or positive.
 */
export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new Error(`记录中存在无法解析的版本：${String(left)} / ${String(right)}`);
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

/**
 * Whether a version carries a prerelease suffix.
 * @param {unknown} text - candidate version.
 * @returns {boolean}
 */
export function isPrerelease(text) {
  const parsed = parseVersion(text);
  return parsed !== null && parsed.prerelease.length > 0;
}

/**
 * Convert a release tag such as `dsh-v0.2.3-alpha.3` into its version.
 * @param {unknown} tag - release tag.
 * @returns {string | null}
 */
export function tagToVersion(tag) {
  if (typeof tag !== 'string') return null;
  const match = /^dsh-v?(.+)$/.exec(tag.trim());
  return match === null ? null : match[1];
}

/**
 * Official Windows installer URL for one version.
 * @param {string} version - target version.
 * @returns {string}
 */
export function installerUrl(version) {
  return `${INSTALLER_BASE}/deepseek-harness-${version}-win-x64.exe`;
}

/**
 * Downloaded installer file name.
 * @param {string} version - target version.
 * @returns {string}
 */
export function installerFileName(version) {
  return `deepseek-harness-${version}-win-x64.exe`;
}

/**
 * Channel update feed URL.
 * @param {'stable' | 'develop' | 'nightly'} channel - release channel.
 * @returns {string}
 */
export function feedUrl(channel) {
  return `${FEED_BASE}/${channel}.yml`;
}

/**
 * Whether this platform can download and verify the official installer.
 * @param {string} platform - `process.platform` value.
 * @returns {{key: string, canDownload: boolean, reason: string | null}}
 */
export function platformSupport(platform) {
  const key = typeof platform === 'string' && platform.length > 0 ? platform : 'unknown';
  return key === 'win32'
    ? { key, canDownload: true, reason: null }
    : { key, canDownload: false, reason: 'windows-only' };
}

/**
 * Parse one desktop update feed, which is a small YAML document.
 * @param {unknown} text - feed body.
 * @returns {{version: string, url: string | null, size: number | null} | null}
 */
export function parseFeed(text) {
  if (typeof text !== 'string') return null;
  const version = /^\s*version:\s*([0-9][0-9A-Za-z.+-]*)\s*$/m.exec(text)?.[1];
  if (!version || parseVersion(version) === null) return null;
  const blockUrl = /^\s*(?:url|path):\s*>-?\s*\r?\n\s*(\S+)\s*$/m.exec(text)?.[1];
  const inlineUrl = /^\s*(?:url|path):\s*(\S+)\s*$/m.exec(text)?.[1];
  const anyInstaller = /(https?:\/\/[^\s"']+\.exe)/.exec(text)?.[1];
  const size = /^\s*size:\s*(\d+)\s*$/m.exec(text)?.[1];
  return {
    version,
    url: blockUrl ?? inlineUrl ?? anyInstaller ?? null,
    size: size === undefined ? null : Number(size),
  };
}

/**
 * Read the npm manifest of `@deepseek-ai/dsh`.
 * @param {unknown} json - registry response.
 * @returns {{tags: Record<string, string>, versions: {version: string, publishedAt: string | null}[]}}
 */
export function parseNpmPackage(json) {
  const tags = {};
  const versions = [];
  const table = json?.versions;
  const times = json?.time;
  if (table && typeof table === 'object') {
    for (const version of Object.keys(table)) {
      if (parseVersion(version) === null) continue;
      versions.push({
        version,
        publishedAt: typeof times?.[version] === 'string' ? times[version] : null,
      });
    }
  }
  const distTags = json?.['dist-tags'];
  if (distTags && typeof distTags === 'object') {
    for (const [tag, version] of Object.entries(distTags)) {
      if (typeof version === 'string' && parseVersion(version) !== null) tags[tag] = version;
    }
  }
  return { tags, versions };
}

/**
 * Read the GitHub releases of the official repository, keeping `dsh-v*` tags.
 * @param {unknown} json - REST response.
 * @returns {{version: string, tag: string, prerelease: boolean, publishedAt: string | null, releaseUrl: string}[]}
 */
export function parseGitHubReleases(json) {
  const releases = [];
  for (const entry of Array.isArray(json) ? json : []) {
    const tag = typeof entry?.tag_name === 'string' ? entry.tag_name : '';
    const version = tagToVersion(tag);
    if (version === null || parseVersion(version) === null) continue;
    releases.push({
      version,
      tag,
      prerelease: entry?.prerelease === true || isPrerelease(version),
      publishedAt: typeof entry?.published_at === 'string' ? entry.published_at : null,
      releaseUrl: typeof entry?.html_url === 'string' ? entry.html_url : `${GITHUB_RELEASES_PAGE}/tag/${tag}`,
    });
  }
  return releases;
}

function mergeCandidate(existing, next) {
  if (existing === undefined) return next;
  // Stable and develop can publish different binaries for the same version.
  const installer = existing.installerUrl ? existing : next;
  return {
    ...existing,
    ...next,
    releaseUrl: existing.releaseUrl ?? next.releaseUrl ?? null,
    publishedAt: existing.publishedAt ?? next.publishedAt ?? null,
    installerUrl: installer.installerUrl ?? null,
    expectedSize: installer.installerUrl ? installer.expectedSize ?? null : null,
  };
}

/**
 * Decide the newest official version offered by every source.
 * @param {{running?: string | null, candidates?: unknown[], includePrerelease?: boolean}} input - candidate versions from npm, GitHub and the feeds.
 * @returns {{version: string, candidate: object, updateAvailable: boolean} | null}
 */
export function selectTarget({ running = null, candidates = [], includePrerelease = true } = {}) {
  const unique = new Map();
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    const version = typeof candidate === 'string' ? candidate : candidate?.version;
    const parsed = parseVersion(version);
    if (parsed === null) continue;
    if (!includePrerelease && parsed.prerelease.length > 0) continue;
    const value = typeof candidate === 'string'
      ? { version: parsed.text }
      : { ...candidate, version: parsed.text };
    unique.set(parsed.text, mergeCandidate(unique.get(parsed.text), value));
  }
  const list = [...unique.values()];
  if (list.length === 0) return null;
  let best = list[0];
  for (const candidate of list.slice(1)) {
    if (compareVersions(candidate.version, best.version) > 0) best = candidate;
  }
  const updateAvailable = parseVersion(running) !== null && compareVersions(best.version, running) > 0;
  return { version: best.version, candidate: best, updateAvailable };
}

/**
 * Normalize the stored plugin configuration into effective values.
 * @param {unknown} config - raw config object.
 * @returns {{intervalHours: number, includePrerelease: boolean, downloadDir: string}}
 */
export function normalizeConfig(config) {
  const intervalHours = Number(config?.intervalHours);
  return {
    intervalHours: Number.isFinite(intervalHours) && intervalHours >= 0 ? intervalHours : 6,
    includePrerelease: config?.includePrerelease !== false,
    downloadDir: typeof config?.downloadDir === 'string' ? config.downloadDir.trim() : '',
  };
}

/**
 * Parse one browser-requested action.
 * @param {unknown} text - stored request JSON.
 * @returns {{id: string, action: 'check' | 'install', version?: string, at: number} | null}
 */
export function parseRequest(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(value.id)) return null;
  if (value.action !== 'check' && value.action !== 'install') return null;
  if (!Number.isFinite(value.at) || value.at <= 0) return null;
  const request = { id: value.id, action: value.action, at: value.at };
  if (typeof value.version === 'string' && parseVersion(value.version) !== null) request.version = value.version;
  return request;
}

/**
 * Whether a stored request is still worth running.
 * @param {object | null} request - parsed request.
 * @param {number} now - current time.
 * @returns {boolean}
 */
export function requestFresh(request, now = Date.now()) {
  if (!request) return false;
  const age = now - request.at;
  return age >= 0 && age < REQUEST_TTL_MS;
}

/**
 * Parse the Host-published state JSON.
 * @param {unknown} text - stored state JSON.
 * @returns {object | null}
 */
export function parseState(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const ERROR_LABELS = {
  network: '网络请求失败',
  'rate-limited': '请求被限流',
  'not-found': '接口返回 404',
  'invalid-json': '接口返回的内容无法解析',
  'fetch-unavailable': '当前 Host 不支持网络请求',
  cancelled: '操作已取消',
  platform: '当前平台不支持',
  signature: '安装包签名验证失败',
  publisher: '安装包发布者与当前应用不一致',
  version: '安装包版本与目标版本不一致',
  download: '下载安装包失败',
  size: '安装包大小与官方清单不符',
  'no-update': '当前已是最新版本',
  'no-version': '没有可安装的版本',
  'installer-missing': '该版本尚未提供 Windows 安装包',
  unknown: '未知错误',
};

/**
 * Human-readable label for one error code.
 * @param {string | undefined} code - error code.
 * @returns {string}
 */
export function errorLabel(code) {
  return ERROR_LABELS[code] ?? (typeof code === 'string' && code.startsWith('http-') ? `接口返回 HTTP ${code.slice(5)}` : ERROR_LABELS.unknown);
}

function errorText(error) {
  if (!error || typeof error !== 'object') return '未知错误';
  const label = errorLabel(error.code);
  return typeof error.message === 'string' && error.message.length > 0 ? `${label}：${error.message}` : label;
}

function releaseDateText(publishedAt) {
  if (typeof publishedAt !== 'string' || publishedAt.length < 10) return '—';
  return publishedAt.slice(0, 10);
}

const NOTE_TEXT = {
  'github-rate-limited': 'GitHub Releases 查询被限流',
  'github-unavailable': 'GitHub Releases 查询失败',
  'npm-rate-limited': 'npm 版本列表查询被限流',
  'npm-unavailable': 'npm 版本列表不可访问',
  'stable-feed-unavailable': '稳定渠道清单暂时不可用',
  'develop-feed-unavailable': '开发版渠道清单暂时不可用',
  'nightly-feed-unavailable': '每日构建渠道清单暂时不可用',
  'stable-feed-invalid': '稳定渠道清单格式无法识别',
  'develop-feed-invalid': '开发版渠道清单格式无法识别',
  'nightly-feed-invalid': '每日构建渠道清单格式无法识别',
  'installer-missing': '该版本还没有官方 Windows 安装包，桌面渠道更新后可下载',
};

/**
 * Render one check result for a tool or command result.
 * @param {object} state - published updater state.
 * @returns {string}
 */
export function formatCheckText(state) {
  const lines = ['DeepSeek Harness 版本检查'];
  if (state.current) lines.push(`当前版本：${state.current}`);
  if (state.latest) lines.push(`最新版本：${state.latest}${state.prerelease ? '（预发布）' : ''}`);
  if (state.publishedAt) lines.push(`发布日期：${releaseDateText(state.publishedAt)}`);
  if (state.releaseUrl) lines.push(`发布说明：${state.releaseUrl}`);
  const stable = state.channels?.stable;
  const develop = state.channels?.develop;
  const nightly = state.channels?.nightly;
  if (stable || develop || nightly) {
    lines.push(`桌面渠道：stable ${stable ?? '未知'} · develop ${develop ?? '未知'} · nightly ${nightly ?? '未知'}`);
  }
  if (state.status === 'error') {
    lines.push(`状态：检查失败（${errorText(state.error)}）`);
  } else if (state.updateAvailable) {
    if (state.installerAvailable === false) {
      lines.push(`状态：有新版本 ${state.latest}，但官方尚未发布该版本的 Windows 安装包，暂时无法下载。可等待桌面渠道更新，或先查看发布说明。`);
    } else {
      lines.push(`状态：有新版本 ${state.latest}。可在“设置 → DSH 版本”下载并校验 Windows 安装包；本工具不会自动安装。`);
    }
  } else if (state.latest) {
    lines.push(`状态：已是最新版本（${state.latest}）。`);
  } else {
    lines.push('状态：没有找到可比较的官方版本。');
  }
  for (const note of Array.isArray(state.notes) ? state.notes : []) {
    if (note.startsWith('prerelease-only')) { lines.push(`提示：${note}`); continue; }
    lines.push(`提示：${NOTE_TEXT[note] ?? note}`);
  }
  const platform = state.platform;
  if (platform && !platform.canDownload) lines.push(`说明：自动下载安装包仅支持 Windows；当前平台为 ${platform.key}。`);
  return lines.join('\n');
}

/**
 * Render one install result for a tool or command result.
 * @param {object} state - published updater state.
 * @returns {string}
 */
export function formatInstallText(state) {
  if (state.status === 'ready' && state.installer?.path) {
    return [
      `官方安装包已下载并验证：${state.installer.path}`,
      state.installer.productVersion ? `安装包版本：${state.installer.productVersion}` : null,
      state.installer.publisher ? `发布者：${state.installer.publisher}` : null,
      '验证：Authenticode 签名有效，发布者与当前应用一致。',
      '下一步：保存工作，在系统托盘右键 DeepSeek Harness 并选择“退出”，然后运行该安装包。',
      '本工具不会自动运行安装程序。',
    ].filter(Boolean).join('\n');
  }
  const lines = ['DeepSeek Harness 安装包准备'];
  lines.push(`状态：${state.status === 'error' ? `失败（${errorText(state.error)}）` : '未完成'}`);
  if (state.latest) lines.push(`目标版本：${state.latest}`);
  if (state.current) lines.push(`当前版本：${state.current}`);
  const platform = state.platform;
  if (platform && !platform.canDownload) lines.push(`说明：自动下载安装包仅支持 Windows；当前平台为 ${platform.key}。`);
  return lines.join('\n');
}
