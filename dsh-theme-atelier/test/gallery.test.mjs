import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {themes} from '../catalog.js';
import {compileTheme} from '../src/tokens.mjs';

// Capture the actual registered setting and exercise its callbacks; no DOM or host profile is needed.
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const ids = ['native', 'obsidian', 'paper', 'aurora', 'celadon', 'bauhaus', 'terminal', 'moss', 'lavender', 'rose', 'amber'];
function setup({writable = true, accept = true} = {}) {
  const fields = {theme:'paper', signature:true};
  const writes = [], state = [];
  let cursor, descriptor, seat, actions;
  const react = {
    createElement: (type, props, ...children) => ({type, props: props ?? {}, children:children.flat()}),
    useSyncExternalStore: (_subscribe, get) => get(),
    useState(value) {
      const i = cursor++;
      if (!(i in state)) state[i] = value;
      return [state[i], next => { state[i] = next; }];
    },
  };
  vm.runInNewContext(source, {window:{__ModuleLoader__:{load: d => { descriptor = d; }}}});
  descriptor.factory(() => react).apply({
    theme:{overrideTokens() {}}, effect() {},
    configForms:{get: key => ({getSnapshot:() => ({status:'ready',writable,value:fields}), set: async (field, value) => {
      writes.push([key,field,value]);
      if (accept) fields[field] = value;
      return accept;
    }})},
    slots:{inject:(_key, fn) => fn(), register:(options, component) => {
      if (options.name === 'settings.section') { actions = options.inject(); seat = component; }
    }},
  });
  const render = () => {
    cursor = 0;
    const nodes = [];
    const visit = node => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.type === 'function') {visit(node.type(node.props)); return;}
      nodes.push(node);
      node.children.forEach(visit);
    };
    visit(seat({...actions, t: key => key, useTheme: select => select({preference:'system', active:{colorScheme:'light'}})}));
    return nodes;
  };
  const find = (tag, cb) => render().find(n => n.type === tag && cb(n));
  const radio = id => find('input', n => n.props.value === id);
  const apply = () => find('button', n => n.props.className === 'at-apply');
  const previewMode = key => find('div', n => n.props['aria-label'] === 'previewMode').children.find(n => n.props['aria-label'] === key);
  const back = () => find('button', n => n.props.className === 'at-back');
  const specimen = () => find('div', n => n.props.className === 'at-specimen');
  return {render,find,radio,apply,previewMode,back,specimen,writes};
}

test('one responsive swatch grid shows all themes with the native option first', () => {
  const page = setup(), nodes = page.render();
  assert.deepEqual(nodes.filter(n => n.props.type === 'radio').map(n => n.props.value), ids);
  assert.equal(nodes.filter(n => n.type === 'select').length, 0);
  assert.equal(nodes.filter(n => n.props.className === 'at-swatch').length, ids.length);
  assert.equal(nodes.filter(n => n.props.className === 'at-check').length, 1);
  assert.equal(nodes.filter(n => n.props.className === 'at-specimen').length, 1);
  assert.equal(nodes.filter(n => n.props.className === 'at-print').length, ids.length + 1);
  assert.equal(page.radio('paper').props.checked, true);
  assert.equal(page.apply().props.disabled, true);
});

test('the preview reflects the actual sidebar, input and heading treatment in both modes', () => {
  const page = setup();
  for (const theme of themes) {
    page.radio(theme.id).props.onChange();
    const tokens = compileTheme(theme);
    for (const scheme of ['light', 'dark']) {
      page.previewMode(scheme).props.onClick();
      const style = page.specimen().props.style;
      assert.equal(style['--pv-sidebar'], tokens['--dsw-specific-sidebar-fill'][scheme]);
      assert.equal(style['--pv-input'], tokens['--dsw-specific-input-major'][scheme]);
      assert.equal(style['--pv-font'], tokens['--dsw-font-markdown-h2-font-family']?.[scheme] ?? 'inherit');
      assert.equal(style['--pv-shadow'], tokens['--dsw-shadow-lv1'][scheme]);
    }
  }
  assert.deepEqual(page.writes, []);
});

test('the selected print matches its swatch, including warm paper and charcoal surfaces', () => {
  const page = setup();
  for (const id of ['paper', 'terminal']) {
    const theme = themes.find(t => t.id === id);
    page.radio(id).props.onChange();
    for (const scheme of ['light', 'dark']) {
      page.previewMode(scheme).props.onClick();
      const [preview, ...swatches] = page.render().filter(n => n.props.className === 'at-print');
      const colors = preview.children.map(n => n.props.fill);
      assert.deepEqual(colors, swatches[ids.indexOf(id)].children.map(n => n.props.fill));
      assert.equal(colors[0], scheme === 'dark' ? theme.dark.raised : id === 'paper' ? theme.light.bg : theme.light.sidebar);
    }
  }
});

test('returning to the applied swatch discards only the theme draft', () => {
  const page = setup();
  assert.equal(page.back(), undefined);
  page.radio('moss').props.onChange();
  page.previewMode('dark').props.onClick();
  assert.match(page.radio('paper').props['aria-label'], /applied/);
  assert.equal(page.radio('moss').props.checked, true);
  assert.equal(page.radio('paper').props.checked, false);
  page.back().props.onClick();
  assert.equal(page.back(), undefined);
  assert.equal(page.radio('paper').props.checked, true);
  assert.equal(page.previewMode('dark').props['aria-pressed'], true);
  assert.equal(page.apply().props.disabled, true);
  assert.deepEqual(page.writes, []);
});

test('browsing theme and preview lighting is local until Apply is pressed', async () => {
  const page = setup();
  page.radio('amber').props.onChange();
  page.previewMode('dark').props.onClick();
  assert.deepEqual(page.writes, []);
  assert.match(page.find('div', n => n.props.className === 'at-specimen').props['aria-label'], /amber.name, dark/);
  await page.apply().props.onClick();
  assert.deepEqual(page.writes, [['theme-atelier','theme','amber']]);
  assert.equal(page.apply().props.disabled, true);
});

test('global appearance uses the native preference queue, while design details stay in the plugin form', async () => {
  const page = setup();
  const modes = page.find('div', n => n.props['aria-label'] === 'appearance').children;
  assert.equal(modes.find(n => n.children.includes('system')).props['aria-pressed'], true);
  await modes.find(n => n.children.includes('dark')).props.onClick();
  await page.find('button', n => n.props.role === 'switch').props.onClick();
  assert.deepEqual(page.writes, [['ui-theme', 'preference', 'dark'], ['theme-atelier', 'signature', false]]);
});

test('keyboard Home and End browse without saving and a rejected write can be retried', async () => {
  const page = setup({accept:false});
  let focused;
  for (const [key,id] of [['End','amber'],['Home','native']]) {
    const currentTarget = {form:{elements:ids.map(value => ({type:'radio',value,focus(){focused=value;}}))}};
    page.radio('paper').props.onKeyDown({key,currentTarget,preventDefault(){}});
    assert.equal(focused,id);
    assert.equal(page.radio(id).props.checked,true);
  }
  assert.deepEqual(page.writes, []);
  await page.apply().props.onClick();
  assert.ok(page.find('p', n => n.props.role === 'alert').children.includes('saveError'));
  assert.equal(page.radio('native').props.checked,true);
  assert.equal(page.apply().props.disabled,false);
});

test('read-only users can still browse swatches and switch the preview to dark', async () => {
  const page = setup({writable:false});
  assert.equal(page.find('fieldset', () => true).props.disabled,false);
  page.radio('rose').props.onChange();
  page.previewMode('dark').props.onClick();
  assert.match(page.specimen().props['aria-label'], /rose.name, dark/);
  assert.equal(page.radio('rose').props.checked,true);
  assert.equal(page.apply().props.disabled,true);
  await page.apply().props.onClick();
  assert.deepEqual(page.writes, []);
});
