import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// The browser artefact registers a lazy factory; loading it must not touch the
// document or the host services. Only building the element tree may do that.
test('client bundle registers a side-effect-free factory and the expected services', async () => {
  let descriptor;
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {window:{__ModuleLoader__:{load(value){descriptor=value;}}}});
  assert.equal(descriptor.id, '@local/session-cost');
  const imports = [];
  const client = descriptor.factory(name => {
    imports.push(name);
    return {createElement(){}};
  });
  assert.deepEqual(imports, ['react', 'react-dom']);
  assert.deepEqual(Array.from(client.inject), ['slots', 'locale', 'remote', 'remote.session', 'configForms']);
  assert.equal(typeof client.apply, 'function');
});

test('the stylesheet pairs primary buttons with the palette-flipping foreground token', async () => {
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.dsc-btn--primary\{[^}]*label-primary-foreground/);
  assert.equal(/label-on-color/.test(css), false,
    'label-on-color stays light in dark mode where the brand accent is light too');
});

test('the billing seat uses the account UI metadata of the running host', async () => {
  let descriptor, seat, received;
  vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {window:{__ModuleLoader__:{load(value){descriptor=value;}}}});
  const metadata={version:'0.2.3-alpha.3',locale:'zh',timezoneOffsetSeconds:28800};
  descriptor.factory(()=>({createElement(){}})).apply({
    remote:{session:{}}, configForms:{get:()=>({getSnapshot:()=>({value:{}})})}, locale:{getSnapshot:()=>({active:'zh'})},
    get(name){
      if(name==='accountUi')return {clientMetadata(locale){assert.equal(locale,'zh');return metadata;}};
      if(name==='remote.account')return {getBalance(client){received=client;return {ok:true,value:null};}};
    },
    effect(){}, slots:{inject:(_name,register)=>register(),register:options=>{if(options.name==='settings.section')seat=options;}},
  });
  await seat.inject().readAccountBalance();
  assert.equal(received,metadata);
});

test('the open dock renders its popover through the mount document portal', async () => {
  let descriptor, dock;
  const ownerDocument={body:{},defaultView:{}};
  const source=await readFile(new URL('../client.js', import.meta.url),'utf8');
  vm.runInNewContext(source,{window:{__ModuleLoader__:{load:d=>{descriptor=d;}}}});
  const react={createElement:(tag,props,...children)=>({tag,props,children}),useRef:()=>({current:{ownerDocument}}),
    useState:initial=>[initial===false?true:initial===null?{left:1,width:320,top:2,maxHeight:200}:typeof initial==='function'?initial():initial,()=>{}],
    useSyncExternalStore:(_sub,get)=>get(),useEffect(){},useLayoutEffect(){},useCallback:f=>f};
  const reactDom={createPortal:(body,target)=>({target,body})};
  descriptor.factory(name=>name==='react'?react:reactDom).apply({
    remote:{session:{}},configForms:{get:()=>({getSnapshot:()=>({value:{}})})},effect(){},
    slots:{inject:(_name,register)=>register(),register:(o,c)=>{if(o.name==='conversation.composer.dock')dock=c;}},
  });
  const ledger={getSnapshot:()=>({updatedAt:0}),summary:()=>({calls:0,cost:0,invalid:0,unpriced:0,web:{requests:0}})};
  const props={ledger,sessionId:'s',useProjection:()=>undefined};
  function Portal() {}
  let viewportReads=0;
  const hooks={useDocumentPortal:()=>Portal,useDocumentViewport:()=>{viewportReads++;return {width:640,height:480};}};
  const current=dock({...props,...hooks}).children[1];
  assert.equal(current.tag(current.props).tag,Portal);
  assert.equal(viewportReads,1);
  const legacy=dock(props).children[1];
  assert.equal(legacy.tag(legacy.props).target,ownerDocument.body);
});

test('the composer dock distinguishes unknown, partial and fully priced sessions', async () => {
  let descriptor, dock;
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {window:{__ModuleLoader__:{load(value){descriptor=value;}}}});
  const react = {
    createElement:(tag,props,...children)=>({tag,props,children}), useRef:()=>({}),
    useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],
    useSyncExternalStore:(_sub,get)=>get(), useEffect(){}, useCallback:f=>f,
  };
  descriptor.factory(()=>react).apply({
    remote:{session:{}}, configForms:{get:()=>({getSnapshot:()=>({value:{}})})},
    effect(){}, slots:{inject:(_name,register)=>register(),register:(seat,component)=>{
      if(seat.name==='conversation.composer.dock')dock=component;
    }},
  });
  for(const [calls,requests,expected] of [[0,1,'待核对'],[1,1,'已计价 ¥2.00'],[1,0,'¥2.00']]) {
    const ledger={getSnapshot:()=>({updatedAt:1}),summary:()=>({calls,invalid:0,unpriced:0,cost:calls*2,web:{requests}})};
    const tree=dock({ledger,sessionId:'s',useProjection:()=>undefined});
    const button=tree.children[0].children[0];
    assert.equal(button.children[1].children[0],expected);
    assert.ok(button.props.title.includes(expected));
  }
});

// The settings page must still render after the custom-balance editor was added;
// this catches a hook-order or config-shape error without a browser.
test('ledger sheets preserve editors and limit the session trend to the active session', async () => {
  let descriptor, section;
  let selectedSheet='overview', selectedPeriod='today';
  vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {window:{__ModuleLoader__:{load(value){descriptor=value;}}}});
  const react = {
    createElement:(tag,props,...children)=>({tag,props,children}),
    useRef:()=>({current:{}}),
    useState:initial=>initial==='overview'?[selectedSheet,value=>{selectedSheet=value;}]
      :initial==='today'?[selectedPeriod,value=>{selectedPeriod=value;}]
      :[typeof initial==='function'?initial():initial,()=>{}],
    useId:()=>':ledger:',
    useSyncExternalStore:(_sub,get)=>get(), useMemo:fn=>fn(), useCallback:fn=>fn(),
    useEffect(){}, useLayoutEffect(){},
  };
  const write={set:async()=>true,subscribe:()=>()=>{}};
  const form={getSnapshot:()=>({value:{
    rates:'{"qwen/qwen3.8-flash":{"input":0.8,"cacheRead":0.1,"cacheWrite":0.8,"output":2.7}}',
    balances:JSON.stringify({updatedAt:1,providers:[
      {id:'custom',label:'Midecode',detail:'可用 CNY 12.50',status:'ok'},
      {id:'deepseek',label:'DeepSeek',detail:'查询失败：HTTP 401：Authentication Fails。请检查 DEEPSEEK_API_KEY 是否有效。',status:'error'},
    ]}),
    customBalance:JSON.stringify({label:'Midecode',url:'https://relay.test/api/user/self',map:{amount:'data.balance'}}),
  }}),subscribe:write.subscribe,set:write.set};
  descriptor.factory(()=>react).apply({
    remote:{session:{}}, configForms:{get:()=>form}, locale:{getSnapshot:()=>({active:'zh'}),register(){},bind:()=>()=>'用量计费'},
    get:()=>(undefined), effect(){},
    slots:{inject:(_name,register)=>register(),register:(options,component)=>{if(options.name==='settings.section')section=component;}},
  });
  const summary={cost:0,input:0,cacheRead:0,cacheWrite:0,output:0,totalTokens:0,calls:0,unpriced:0,invalid:0,durationMs:0,tpsOutput:0,tps:null,cacheRate:0,costs:{input:0,cacheRead:0,cacheWrite:0,output:0},web:{search:0,fetch:0,requests:0,queries:0,unknownBatches:0},models:[],days:[]};
  // The real client fills rates from effectiveRates(form value); mirror one merged key.
  const rates={'midecode/gpt-6.2-astra':{input:.9792,cacheRead:.049,cacheWrite:1.224,output:4.896}};
  const filters=[];
  const ledger={getSnapshot:()=>({records:[],failures:[],sessions:0,updatedAt:1,rates,status:'ready',progress:null}),summary:filter=>{
    filters.push(filter);
    return filter?.sessionId?{...summary,days:[{day:'2026-11-28'}]}:summary;
  },subscribe:()=>()=>{},refresh:async()=>{}};
  const texts=[];
  const walk=node=>{
    if(node===null||node===undefined||node===false||typeof node==='boolean')return;
    if(typeof node==='string'){texts.push(node);return;}
    if(Array.isArray(node)){node.forEach(walk);return;}
    if(typeof node.tag==='function'){walk(node.tag({...node.props,children:node.children}));return;}
    if(node.children)node.children.forEach(walk);
  };
  const render=()=>section({ledger,sessionId:'s',rateForm:form,readAccountBalance:async()=>({ok:true,value:null})});
  const page=render();
  assert.ok(filters.every(filter=>filter?.day!==undefined),'opening Today must not query monthly or lifetime totals');
  walk(page);
  assert.doesNotMatch(texts.join('\n'),/本月累计|全部累计/);
  const tabs=page.children.find(child=>child?.props?.role==='tablist').children[0];
  const panels=tree=>tree.children.filter(child=>child?.props?.role==='tabpanel');
  assert.deepEqual(Array.from(tabs,t=>t.children[0]),['总览','模型明细','余额','单价']);
  assert.equal(panels(page).filter(p=>!p.props.hidden).length,1);
  assert.equal(panels(page).find(p=>!p.props.hidden).props.id,tabs[0].props['aria-controls']);
  let focused=false;
  tabs[0].props.onKeyDown({key:'End',preventDefault(){},currentTarget:{parentElement:{querySelectorAll:()=>[null,null,null,{focus(){focused=true;}}]}}});
  assert.ok(focused);
  const prices=render();
  assert.equal(panels(prices).find(p=>!p.props.hidden).props.id,tabs[3].props['aria-controls']);
  assert.equal(panels(page).find(p=>p.props.id===tabs[3].props['aria-controls']).children.at(-1).tag,
    panels(prices).find(p=>p.props.id===tabs[3].props['aria-controls']).children.at(-1).tag);
  tabs[0].props.onClick(); selectedPeriod='session'; filters.length=0; render();
  const hourly=filters.filter(filter=>filter?.hour!==undefined);
  assert.equal(hourly.length,24);
  assert.ok(hourly.every(filter=>filter.sessionId==='s'));
  walk(page);
  const all=texts.join('\n');
  assert.match(all,/自定义余额接口/);
  assert.match(all,/已配置/,'the saved endpoint is reported as configured');
  assert.match(all,/Midecode/);
  assert.match(all,/HTTP 401/,'a failed provider keeps its reason instead of showing 0');
  assert.match(all,/midecode\/gpt-6\.2-astra/,'built-in GPT prices appear in the rate editor');
});
