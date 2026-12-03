import z from '@deepseek-ai/schemastery';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createUpdater } from './src/service.mjs';
import { downloadInstaller, defaultDownloadDir, publisherOf, runningApplicationPath, verifyAuthenticode } from './src/platform.mjs';
import {
  formatCheckText,
  formatInstallText,
  normalizeConfig,
} from './src/version.mjs';
import { registerVersionRoutes } from './src/routes.mjs';

/** Delay before the first automatic check, so startup is not contended. */
const INITIAL_CHECK_DELAY_MS = 3_000;
/** Reserved technical timeout for one installer download. */
const DOWNLOAD_TIMEOUT_MS = 45 * 60 * 1000;

// User-editable preferences only. Check results and page actions travel over
// the plugin's owner-only Host routes, never through the profile patch: writing
// a status field there would reload the profile and close the settings page.
export const Config = z.object({
  intervalHours: z.number().default(6).volatile()
    .description('自动检查间隔（小时），0 表示关闭自动检查'),
  includePrerelease: z.boolean().default(true).volatile()
    .description('检查时包含预发布版本（alpha / beta / rc）'),
  downloadDir: z.string().default('').volatile()
    .description('安装包下载目录，留空使用系统临时目录'),
  // Legacy 0.1.x fields. Earlier versions stored the last status and a
  // one-shot page request here; existing profiles keep those keys, so the
  // schema still accepts them. The current version reads neither field.
  state: z.string().default('{}').volatile(),
  request: z.string().default('').volatile(),
});

function readField(field, fallback) {
  try {
    const value = typeof field?.get === 'function' ? field.get() : field;
    return value === undefined || value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function manifestCandidates(ctx) {
  const files = [];
  const installDir = process.env.DSH_INSTALL_DIR;
  if (typeof installDir === 'string' && installDir.length > 0) {
    files.push(path.join(installDir, 'package.json'));
  }
  try {
    const anchor = ctx.get('profileContext')?.installAnchor;
    if (typeof anchor === 'string' && anchor.length > 0) {
      files.push(createRequire(anchor).resolve('@deepseek-ai/dsh/package.json'));
    }
  } catch {}
  const executable = process.env.DSH_NODE_EXECUTABLE;
  if (typeof executable === 'string' && executable.length > 0) {
    files.push(path.join(
      path.dirname(executable),
      'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json',
    ));
  }
  return files;
}

async function readRunningVersion(ctx) {
  for (const file of manifestCandidates(ctx)) {
    try {
      const manifest = JSON.parse(await readFile(file, 'utf8'));
      if (manifest?.name === '@deepseek-ai/dsh' && typeof manifest.version === 'string') {
        return { version: manifest.version, file };
      }
    } catch {}
  }
  return null;
}

function withTimeout(promise, timeoutMs, signal) {
  if (signal?.aborted) return Promise.reject(new Error('操作已取消'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('下载超时'), { code: 'download' })), timeoutMs);
    timer.unref?.();
    const abort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('操作已取消'), { code: 'cancelled' }));
    };
    signal?.addEventListener('abort', abort, { once: true });
    promise.then(
      value => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

function toolOutput(text) {
  return {
    schema: {
      type: 'object',
      properties: { text: { type: 'string', description: '检查或安装结果，供模型转述给用户' } },
      required: ['text'],
      additionalProperties: false,
    },
    render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
  };
}

function checkTool(updater) {
  return {
    name: 'dsh_update_check',
    description: '检查 DeepSeek Harness 是否有官方新版本：返回当前版本、最新版本、桌面渠道版本、发布日期与发布说明链接。只查询，不下载、不安装。',
    parameters: { type: 'object', properties: {} },
    output: toolOutput(),
    async execute(_args, exec) {
      const state = await updater.check({ signal: exec?.signal, trigger: 'tool' });
      return { text: formatCheckText(state) };
    },
  };
}

function installTool(updater) {
  return {
    name: 'dsh_update_install',
    description: '下载并校验官方 Windows 安装包（Authenticode 签名与发布者），返回安装包路径和手动退出 DSH 后安装的步骤。只在 Windows 上可用；本工具不会运行安装程序，也不会静默安装。',
    parameters: {
      type: 'object',
      properties: {
        version: {
          type: 'string',
          description: '目标官方版本，例如 0.2.3-alpha.3；省略则使用检查到的最新版本',
        },
      },
      additionalProperties: false,
    },
    output: toolOutput(),
    async execute(args, exec) {
      const version = typeof args?.version === 'string' && args.version.trim() !== '' ? args.version.trim() : undefined;
      const state = await updater.install({ version, signal: exec?.signal });
      return { text: formatInstallText(state) };
    },
  };
}

export function apply(ctx, config) {
  const readConfig = () => normalizeConfig({
    intervalHours: readField(config.intervalHours, 6),
    includePrerelease: readField(config.includePrerelease, true),
    downloadDir: readField(config.downloadDir, ''),
  });
  // The latest state lives in memory and is served to the settings page by the
  // plugin's owner-only routes. It is never written into the profile patch:
  // such a write reloads the profile and closes the settings page mid-action.
  let latest = null;
  const updater = createUpdater({
    platform: process.platform,
    fetch: typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined,
    readConfig,
    currentVersion: () => readRunningVersion(ctx),
    download: input => withTimeout(
      downloadInstaller({ ...input, fetch: input.fetch ?? globalThis.fetch }),
      DOWNLOAD_TIMEOUT_MS,
      input.signal,
    ),
    downloadDir: () => defaultDownloadDir(),
    verify: input => verifyAuthenticode(input),
    publisher: async () => {
      const application = runningApplicationPath();
      if (application === null) return null;
      try {
        return await publisherOf(application);
      } catch (error) {
        ctx.logger?.warn?.('dsh-version-updater: 无法读取当前应用发布者', error);
        return null;
      }
    },
    onState: state => { latest = state; },
    log: (...args) => ctx.logger?.debug?.(...args),
  });
  latest = updater.getState();

  // One check or install at a time: a second caller joins the running operation
  // instead of starting a competing network read or download.
  let checking, installing;
  const runCheck = options => {
    checking ??= updater.check(options).finally(() => { checking = undefined; });
    return checking;
  };
  const runInstall = options => {
    installing ??= updater.install(options).finally(() => { installing = undefined; });
    return installing;
  };

  let timer;
  let scheduledInterval = -1;
  let firstRun = true;
  let disposed = false;

  const syncSchedule = () => {
    if (disposed) return;
    const { intervalHours } = readConfig();
    if (!(intervalHours > 0)) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      scheduledInterval = 0;
      return;
    }
    if (timer !== undefined && scheduledInterval === intervalHours) return;
    if (timer !== undefined) clearTimeout(timer);
    scheduledInterval = intervalHours;
    const delay = firstRun ? Math.min(INITIAL_CHECK_DELAY_MS, intervalHours * 3_600_000) : intervalHours * 3_600_000;
    firstRun = false;
    timer = setTimeout(() => {
      timer = undefined;
      void runAutomaticCheck();
    }, delay);
    timer.unref?.();
  };

  const runAutomaticCheck = async () => {
    if (disposed) return;
    try {
      await runCheck({ trigger: 'auto' });
    } catch (error) {
      ctx.logger?.warn?.('dsh-version-updater: 自动检查失败', error);
    } finally {
      firstRun = false;
      syncSchedule();
    }
  };

  // Volatile preference edits may arrive without a notification this fiber can
  // observe, so the schedule re-reads them on a slow poll.
  ctx.effect(() => {
    syncSchedule();
    const poll = setInterval(syncSchedule, 30_000);
    poll.unref?.();
    return () => {
      disposed = true;
      clearInterval(poll);
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
  });

  registerVersionRoutes(ctx, {
    state: () => latest,
    check: options => runCheck({ trigger: 'page', partial: true, ...options }),
    install: options => runInstall(options),
  });

  ctx.inject(['settings'], child => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
  });

  ctx.inject(['tools'], child => {
    child.effect(() => {
      const check = child.tools.register(checkTool(updater));
      const install = child.tools.register(installTool(updater));
      return () => {
        if (typeof install === 'function') install();
        if (typeof check === 'function') check();
      };
    });
  });

  ctx.inject(['commands'], child => {
    child.effect(() => child.commands.register({
      name: 'dsh-version',
      description: '检查并准备 DeepSeek Harness 官方更新',
      input: { hint: '[check|install]' },
      handler: async invocation => {
        const action = String(invocation?.rawInput ?? '').trim().toLowerCase();
        if (action === 'install' || action === '下载') {
          const state = await updater.install({});
          return { kind: state.status === 'ready' ? 'success' : 'error', text: formatInstallText(state) };
        }
        const state = await updater.check({ trigger: 'command' });
        return { kind: state.status === 'error' ? 'error' : 'success', text: formatCheckText(state) };
      },
    }));
  });
}
