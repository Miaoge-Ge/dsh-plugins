import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { parseDocument } from 'yaml';
import { apply, Config } from '../index.js';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('the manifest declares the bundle, client half and compatible engines', async () => {
  const manifest = JSON.parse(await read('package.json'));
  assert.equal(manifest.name, '@local/dsh-version-updater');
  assert.equal(manifest.version, '0.1.8');
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.engines.dsh, '^0.2.3-alpha.3 || ^0.3.0-alpha.1');
  assert.equal(manifest.engines.node, '>=20');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.ok(manifest.dsh.client.inject.length >= 2);
  assert.equal(manifest.repository.url, 'https://github.com/Miaoge-Ge/dsh-plugins.git');
  assert.equal(manifest.repository.directory, 'dsh-version-updater');
  assert.ok(manifest.files.includes('src'));
  assert.ok(manifest.files.includes('docs'));
  assert.ok(manifest.files.includes('locale'));
  assert.ok(Config !== undefined, 'Config schema must be exported');
  assert.ok(['function', 'object'].includes(typeof Config));
  assert.equal(apply.length, 2);
});

test('every exported entry exists and the icon is a bounded SVG', async () => {
  const manifest = JSON.parse(await read('package.json'));
  const exports = manifest.exports;
  assert.equal(exports['.'], './index.js');
  assert.equal(exports['./client'], './client.js');
  assert.equal(exports['./icon'], './icon.svg');
  for (const file of ['index.js', 'client.js', 'icon.svg', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json', 'src/version.mjs', 'src/service.mjs', 'src/platform.mjs', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg', 'README.md', 'LICENSE']) {
    assert.ok((await stat(new URL(file, root))).isFile(), `${file} must exist`);
  }
  const icon = await read('icon.svg');
  assert.match(icon, /^<svg[^>]+viewBox="0 0 36 36"/);
  assert.ok(Buffer.byteLength(icon) < 256 * 1024);
  const preview = await read('docs/preview.svg');
  assert.match(preview, /^<svg[^>]+viewBox="0 0 640 300"/);
});

test('the bundle patch parses and inserts exactly the Host plugin row', async () => {
  const patch = parseDocument(await read('cordis.patch.yml'));
  assert.deepEqual(patch.errors, []);
  const entries = patch.toJS();
  const rows = entries.flatMap(entry => entry.insert ?? []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'dsh-version-updater');
  assert.equal(rows[0].name, '@local/dsh-version-updater');
});

test('both locales carry the display metadata and resolve to their detail documents', async () => {
  for (const language of ['zh', 'en']) {
    const locale = JSON.parse(await read(`locale/${language}.json`));
    assert.ok(locale.meta.title.length > 0);
    assert.ok(locale.meta.description.length > 20);
    assert.equal(typeof locale.ui.check, 'string');
    assert.equal(typeof locale.ui['error.network'], 'string');
    assert.equal(typeof locale.ui['note.github-rate-limited'], 'string');
    for (const reason of ['unavailable', 'invalid']) {
      const messages = ['stable', 'develop', 'nightly'].map(channel => locale.ui[`note.${channel}-feed-${reason}`]);
      assert.ok(messages.every(message => typeof message === 'string' && message.length > 0));
      assert.equal(new Set(messages).size, 3);
    }
    const detail = locale.meta.detail;
    assert.match(detail, /^docs\/DETAIL(\.zh)?\.md$/);
    const document = await read(detail);
    const imageLines = document.trim().split(/\r?\n/).filter(line => line.trim() !== '');
    assert.equal(imageLines.length, 1, `${detail} must contain exactly one image line`);
    const match = /^!\[[^\]]+\]\(([^)]+)\)$/.exec(imageLines[0]);
    assert.ok(match, `${detail} must be one Markdown image`);
    assert.equal(match[1], 'preview.svg');
    assert.ok((await stat(new URL(`docs/${match[1]}`, root))).isFile());
  }
  assert.notEqual(
    JSON.parse(await read('locale/zh.json')).meta.detail,
    JSON.parse(await read('locale/en.json')).meta.detail,
  );
});

test('the generated client bundle is current, self-contained and free of host client imports', async () => {
  const source = await read('client.js');
  assert.match(source, /__ModuleLoader__\.load/);
  assert.match(source, /id: '@local\/dsh-version-updater'/);
  assert.match(source, /settings\.section/);
  assert.match(source, /const dictionaries = \{/);
  assert.match(source, /dsh-version-updater/);
  assert.equal(source.includes('@deepseek-ai/dsh-client-ui-primitives'), false);
  assert.equal(source.includes('/*__LOCALES__*/'), false);
  assert.equal(source.includes('/*__CSS__*/'), false);
  const locale = JSON.parse(await read('locale/zh.json'));
  for (const key of Object.keys(locale.ui)) {
    assert.ok(source.includes(JSON.stringify(key)), `generated bundle must include zh key ${key}`);
  }
});

test('styles use theme tokens rather than literal palette colors', async () => {
  const css = await read('src/style.css');
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'CSS must not hardcode hex colors');
  assert.match(css, /var\(--dsw-alias-label-primary\)/);
  assert.match(css, /var\(--dsw-alias-brand-primary\)/);
  // Host dark palettes make brand-primary near-white while label-on-color stays
  // white, so a primary button must use the foreground token that flips.
  assert.match(css, /\.vu-button\.is-primary[^}]*--dsw-alias-label-primary-foreground/);
  assert.equal(/label-on-color/.test(css), false, 'primary buttons need the palette-flipping foreground pair');
});

test('the Host never executes a downloaded installer', async () => {
  const index = await read('index.js');
  const platform = await read('src/platform.mjs');
  for (const source of [index, platform]) {
    assert.equal(/\bspawn\(|\bexec\(|Start-Process/.test(source), false);
  }
  assert.match(platform, /Get-AuthenticodeSignature/);
  assert.match(platform, /redirect: 'follow'/);
  assert.match(index, /dsh_update_check/);
  assert.match(index, /dsh_update_install/);
  assert.match(index, /name: 'dsh-version'/);
  assert.match(index, /registerVersionRoutes/);
  assert.match(index, /settings\.configure/);
  assert.match(index, /tools\.register/);
  assert.match(index, /fetch: typeof globalThis\.fetch/);
  assert.match(index, /setInterval/);
  assert.equal(/configEditor|loader\/volatile-update/.test(index), false,
    'status and actions must not travel through the profile patch');
});
