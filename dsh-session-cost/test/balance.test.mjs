import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {normalizeBalance,resolveCredential,parseCustomBalance,customBalanceText,readPath,requestJson,walletText,glmText} from '../src/balance.mjs';

test('account wallets keep currencies separate and include bonuses',()=>{
  const result=normalizeBalance({ok:true,value:{status:'ready',value:[{currency:'CNY',balance:'12.50'},{currency:'USD',balance:'3'}],bonusWallets:[{currency:'CNY',balance:'2.5'}]}});
  assert.equal(result.infos.find(i=>i.currency==='CNY').totalBalance,'15');
  assert.equal(result.infos.find(i=>i.currency==='USD').totalBalance,'3');
});
test('Harness account wallets accept Platform decimal strings without treating malformed amounts as zero',()=>{
  const wallet=balance=>({currency:'CNY',balance});
  const read=balance=>normalizeBalance({ok:true,value:{status:'ready',value:[wallet('5.'),wallet('-.5')],bonusWallets:[wallet('0E-16'),wallet(balance)]}});
  assert.deepEqual(read('1.25e+2').infos,[{currency:'CNY',totalBalance:'129.5',grantedBalance:'125',toppedUpBalance:'4.5'}]);
  for(const invalid of ['', ' ', '.', '1e', '0x10', '1e999', 'Infinity', 'NaN', 0, null]) {
    assert.deepEqual(read(invalid),{ok:false,reason:'payload'});
  }
});
test('signed out, rejected and malformed balances are not displayed as zero',()=>{
  assert.equal(normalizeBalance({ok:true,value:null}).reason,'unconfigured');
  assert.equal(normalizeBalance({ok:false}).ok,false);
  assert.equal(normalizeBalance({ok:true,value:{status:'ready',value:[{currency:'CNY',balance:'invalid'}],bonusWallets:[]}}).ok,false);
});

// The mount points dsh-credentials exposes on alpha.3: resolve(ref) returns
// {value,source} or undefined, and a mounted service outranks the environment.
test('credentials resolve wins over the launch environment and reports only the reference name',async()=>{
  process.env.SC_TEST_SECRET_KEY='env-value';
  try{
    const ctx={get:name=>name==='credentials'?{resolve:async ref=>({value:'store-value',source:'file',ref})}:undefined};
    assert.deepEqual(await resolveCredential(ctx,['SC_TEST_SECRET_KEY']),{name:'SC_TEST_SECRET_KEY',value:'store-value'});
    const empty={get:()=>({resolve:async()=>undefined})};
    assert.equal(await resolveCredential(empty,['SC_TEST_SECRET_KEY']),undefined,'a mounted service is authoritative even when it holds nothing');
    const bare={get:()=>undefined};
    assert.deepEqual(await resolveCredential(bare,['SC_TEST_SECRET_KEY']),{name:'SC_TEST_SECRET_KEY',value:'env-value'});
    const broken={get:()=>({resolve:async()=>{throw new Error('store unavailable')}})};
    assert.equal(await resolveCredential(broken,['SC_TEST_SECRET_KEY']),undefined);
    assert.equal(await resolveCredential(bare,['not a ref']),undefined);
  } finally { delete process.env.SC_TEST_SECRET_KEY; }
});

test('DeepSeek wallet payload is rendered from its documented balance_infos shape',()=>{
  const body={is_available:true,balance_infos:[{currency:'CNY',total_balance:'110.00',granted_balance:'10.00',topped_up_balance:'100.00'}]};
  assert.equal(walletText(body),'可用 CNY 110.00，现金 CNY 100.00，赠送 CNY 10.00');
  assert.throws(()=>walletText({}),/balance_infos/);
  assert.throws(()=>glmText({code:401,msg:'unauthorized'}),/unauthorized/);
});

test('the custom balance endpoint is optional and validated before any request',()=>{
  assert.equal(parseCustomBalance(''),undefined);
  assert.equal(parseCustomBalance('   '),undefined);
  assert.throws(()=>parseCustomBalance('{not json'),/合法的 JSON/);
  assert.throws(()=>parseCustomBalance('[]'),/JSON 对象/);
  assert.throws(()=>parseCustomBalance('{"map":{"amount":"data.balance"}}'),/URL/);
  assert.throws(()=>parseCustomBalance('{"url":"https://relay.test/balance"}'),/map\.amount/);
  assert.throws(()=>parseCustomBalance('{"url":"https://relay.test/balance","apiKeyEnv":"NOT-A-REF","map":{"amount":"data.balance"}}'),/环境变量名/);
  assert.throws(()=>parseCustomBalance('{"url":"https://relay.test/balance","map":{"amount":"data.balance"},"scale":0}'),/正数/);
  assert.deepEqual(parseCustomBalance('{"label":"Midecode","url":"https://relay.test/api/user/self","apiKeyEnv":"MIDECODE_API_KEY","map":{"amount":"data.balance","currency":"data.currency"}}'),{
    label:'Midecode',url:'https://relay.test/api/user/self',apiKeyEnv:'MIDECODE_API_KEY',
    authHeader:'Authorization',authScheme:'Bearer ',amountPath:'data.balance',currencyPath:'data.currency',currency:undefined,scale:1,
  });
});

test('field mapping reads nested paths and refuses a missing amount instead of showing zero',()=>{
  const spec=parseCustomBalance('{"label":"Relay","url":"https://relay.test/balance","map":{"amount":"data.balance","currency":"data.currency"},"scale":10}');
  assert.equal(readPath({data:{balance:'42.5',currency:'usd'}},'data.balance'),'42.5');
  assert.equal(readPath({data:[{quota:7}]},'data[0].quota'),7);
  assert.equal(readPath({data:{}}, 'data.missing'),undefined);
  assert.equal(customBalanceText({data:{balance:'42.5',currency:'usd'}},spec),'可用 USD 4.25');
  assert.equal(customBalanceText({data:{balance:42.5}},spec),'可用 CNY 4.25');
  assert.throws(()=>customBalanceText({data:{}},spec),/没有数字字段/);
  assert.throws(()=>customBalanceText({data:{balance:'n/a'}},spec),/没有数字字段/);
});

test('the balance request sends the configured credential, parses JSON and reports HTTP failures with their detail',async()=>{
  const seen=[];
  const server=http.createServer((req,res)=>{
    seen.push({url:req.url,authorization:req.headers.authorization,apiKey:req.headers['x-api-key'],accept:req.headers.accept});
    if(req.url==='/ok'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({data:{balance:'12.5'}}));return;}
    if(req.url==='/text'){res.writeHead(200,{'content-type':'text/plain'});res.end('plain body');return;}
    res.writeHead(401,{'content-type':'application/json'});
    res.end(JSON.stringify({error:{message:'Authentication Fails'}}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try{
    assert.deepEqual(await requestJson(`${base}/ok`,{key:'sk-test',timeoutMs:4000}),{data:{balance:'12.5'}});
    assert.equal(await requestJson(`${base}/text`,{timeoutMs:4000}),'plain body');
    await assert.rejects(requestJson(`${base}/fail`,{key:'sk-test',timeoutMs:4000}),error=>{
      assert.equal(error.status,401);
      assert.match(error.message,/HTTP 401：Authentication Fails/);
      return true;
    });
    assert.equal(seen[0].authorization,'Bearer sk-test');
    assert.equal(seen[0].accept,'application/json');
    const body=await requestJson(`${base}/ok`,{key:'sk-test',authHeader:'x-api-key',authScheme:'',timeoutMs:4000});
    assert.deepEqual(body,{data:{balance:'12.5'}});
    assert.equal(seen[3].apiKey,'sk-test','a custom header with an empty scheme sends the raw key');
    assert.equal(seen[3].authorization,undefined);
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
});
