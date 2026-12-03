import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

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
  const previewMode = key => find('div', n => n.props['aria-label'] === 'previewMode').children.find(n => n.children.includes(key));
  return {render,find,radio,apply,previewMode,writes};
}

test('the full catalog begins with native and retains the same order in narrow selection', () => {
  const page = setup(), nodes = page.render();
  assert.deepEqual(nodes.filter(n => n.props.type === 'radio').map(n => n.props.value), ids);
  assert.deepEqual(nodes.filter(n => n.type === 'option').map(n => n.props.value), ids);
  assert.equal(nodes.filter(n => n.props.className === 'at-specimen').length, 1);
  assert.equal(page.radio('paper').props.checked, true);
  assert.equal(page.apply().props.disabled, true);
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

test('read-only users can preview with the compact picker', () => {
  const page = setup({writable:false});
  const select = page.find('select', () => true);
  assert.equal(select.props.disabled,false);
  select.props.onChange({target:{value:'rose'}});
  assert.equal(page.radio('rose').props.checked,true);
  assert.equal(page.apply().props.disabled,true);
  assert.deepEqual(page.writes, []);
});
