// Windows-only download and Authenticode verification. Nothing in this module
// executes a downloaded file; the installer is only checked and reported.
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';

const POWERSHELL_CANDIDATES = ['pwsh.exe', 'powershell.exe'];
const SIGNATURE_TIMEOUT_MS = 60_000;
/** Shell that answered a signature query, so later calls skip the probing. */
let resolvedShell;
const SIGNATURE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '$target = $env:DSH_UPDATER_TARGET',
  '$signature = Get-AuthenticodeSignature -LiteralPath $target',
  '$info = (Get-Item -LiteralPath $target).VersionInfo',
  '$subject = $null',
  'if ($signature.SignerCertificate) { $subject = $signature.SignerCertificate.Subject }',
  '[pscustomobject]@{',
  '  status = [string]$signature.Status',
  '  subject = $subject',
  '  productVersion = [string]$info.ProductVersion',
  '} | ConvertTo-Json -Compress',
].join('\n');

/**
 * Default download directory for installer downloads.
 * @returns {string}
 */
export function defaultDownloadDir() {
  return path.join(os.tmpdir(), 'dsh-version-updater');
}

/**
 * Running desktop application path, when the Host was launched from Desktop.
 * @returns {string | null}
 */
export function runningApplicationPath() {
  const executable = process.env.DSH_NODE_EXECUTABLE;
  if (typeof executable !== 'string' || executable.length === 0) return null;
  return path.join(path.dirname(executable), 'DeepSeek Harness.exe');
}

function signatureEnvironment(target) {
  const env = { ...process.env, DSH_UPDATER_TARGET: target };
  // A parent shell layer can contribute its own module paths; Windows PowerShell
  // 5.1 then fails to autoload its Security module. Let each shell pick its own.
  delete env.PSModulePath;
  return env;
}

function runOneShell(shell, target) {
  return new Promise((resolve, reject) => {
    execFile(
      shell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SIGNATURE_SCRIPT],
      {
        env: signatureEnvironment(target),
        windowsHide: true,
        timeout: SIGNATURE_TIMEOUT_MS,
        maxBuffer: 64 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const message = String(stderr || error.message).trim() || 'Authenticode 查询失败';
          const wrapped = new Error(message);
          wrapped.code = error.code;
          reject(wrapped);
          return;
        }
        try {
          resolve(JSON.parse(String(stdout).trim()));
        } catch {
          reject(new Error('Authenticode 查询返回了无法解析的内容'));
        }
      },
    );
  });
}

async function runSignatureQuery(target) {
  const shells = resolvedShell === undefined ? POWERSHELL_CANDIDATES : [resolvedShell];
  let lastError;
  for (const shell of shells) {
    try {
      const result = await runOneShell(shell, target);
      resolvedShell = shell;
      return result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('找不到可用的 PowerShell');
}

/**
 * Authenticode subject of one executable.
 * @param {string} executable - absolute executable path.
 * @returns {Promise<string | null>}
 */
export async function publisherOf(executable) {
  const result = await runSignatureQuery(executable);
  return typeof result.subject === 'string' && result.subject.length > 0 ? result.subject : null;
}

function sameSubject(left, right) {
  const normalize = value => String(value).replace(/\s+/g, ' ').trim().toLowerCase();
  return typeof left === 'string' && typeof right === 'string' && left.length > 0 && normalize(left) === normalize(right);
}

/**
 * Verify the downloaded installer's signature, publisher and product version.
 *
 * A signature that is missing, invalid, unsigned, or whose publisher differs
 * from the running application fails. The result never launches the installer.
 *
 * @param {{path: string, version: string, expectedPublisher?: string | null}} input - installer facts.
 * @returns {Promise<{ok: boolean, code?: string, message?: string, publisher?: string | null, productVersion?: string | null}>}
 */
export async function verifyAuthenticode({ path: installerPath, version, expectedPublisher = null }) {
  let result;
  try {
    result = await runSignatureQuery(installerPath);
  } catch (error) {
    return { ok: false, code: 'signature', message: String(error?.message ?? error) };
  }
  if (result.status !== 'Valid') {
    return {
      ok: false,
      code: 'signature',
      message: `签名状态为 ${String(result.status ?? '未知')}`,
      publisher: result.subject ?? null,
      productVersion: result.productVersion ?? null,
    };
  }
  if (typeof result.subject !== 'string' || result.subject.length === 0) {
    return { ok: false, code: 'publisher', message: '安装包没有可用的签名主体' };
  }
  if (typeof expectedPublisher === 'string' && expectedPublisher.length > 0 && !sameSubject(result.subject, expectedPublisher)) {
    return {
      ok: false,
      code: 'publisher',
      message: '安装包发布者与当前运行的应用不一致',
      publisher: result.subject,
      productVersion: result.productVersion ?? null,
    };
  }
  const productVersion = typeof result.productVersion === 'string' ? result.productVersion.trim() : '';
  if (productVersion.length > 0 && !productVersion.startsWith(version)) {
    return {
      ok: false,
      code: 'version',
      message: `安装包版本 ${productVersion} 与目标版本 ${version} 不一致`,
      publisher: result.subject,
      productVersion,
    };
  }
  return { ok: true, publisher: result.subject, productVersion };
}

/**
 * Download one official installer into the configured directory.
 *
 * An existing complete file is reused. A partial or mismatched file is
 * replaced. Only a completed download is renamed into place.
 *
 * @param {{version: string, url: string, dir?: string | null, expectedSize?: number | null, signal?: AbortSignal, fetch?: typeof fetch}} input
 * @returns {Promise<string>} downloaded installer path.
 */
export async function downloadInstaller({ version, url, dir = null, expectedSize = null, signal, fetch: fetchImpl = fetch }) {
  if (typeof fetchImpl !== 'function') throw new Error('当前 Host 不支持 fetch');
  const directory = typeof dir === 'string' && dir.length > 0 ? dir : defaultDownloadDir();
  await mkdir(directory, { recursive: true });
  const fileName = `deepseek-harness-${version}-win-x64.exe`;
  const target = path.join(directory, fileName);
  if (typeof expectedSize === 'number' && expectedSize > 0) {
    try {
      const existing = await stat(target);
      if (existing.isFile() && existing.size === expectedSize) return target;
    } catch {}
  } else {
    try {
      const existing = await stat(target);
      if (existing.isFile() && existing.size > 0) return target;
    } catch {}
  }
  const response = await fetchImpl(url, { signal, redirect: 'follow' });
  if (!response.ok) {
    const error = new Error(`下载失败：HTTP ${response.status}`);
    error.code = 'download';
    throw error;
  }
  if (!response.body) {
    const error = new Error('下载响应没有内容');
    error.code = 'download';
    throw error;
  }
  const partial = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    if (typeof expectedSize === 'number' && expectedSize > 0) {
      const written = await stat(partial);
      if (written.size !== expectedSize) {
        const error = new Error(`安装包大小 ${written.size} 与官方清单 ${expectedSize} 不符`);
        error.code = 'size';
        throw error;
      }
    }
    await rm(target, { force: true });
    await rename(partial, target);
    return target;
  } catch (error) {
    await rm(partial, { force: true }).catch(() => {});
    throw error;
  }
}
