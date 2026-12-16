import test from 'node:test';
import assert from 'node:assert/strict';
import {planStockChange} from '../src/stock.js';
import {SheetEventHub} from '../src/worker.js';

test('incoming stock increases warehouse without a person',()=>{
  assert.deepEqual(planStockChange({currentSpares:4,expectedSpares:'4',delta:3}),{before:4,after:7,delta:3});
});
test('disposal decreases only unallocated stock',()=>{
  assert.deepEqual(planStockChange({currentSpares:4,expectedSpares:'4',delta:-2}),{before:4,after:2,delta:-2});
  assert.throws(()=>planStockChange({currentSpares:1,expectedSpares:'1',delta:-2}),/残り1点/);
});
test('stale counts reject with conflict status',()=>{
  assert.throws(()=>planStockChange({currentSpares:'5',expectedSpares:'6',delta:-1}),err=>err.status===409);
});
test('invalid and oversized stock changes are rejected',()=>{
  for (const delta of [0,1.5,100000,NaN]) assert.throws(()=>planStockChange({currentSpares:1,expectedSpares:1,delta}));
  assert.throws(()=>planStockChange({currentSpares:99999,expectedSpares:99999,delta:1}),/99999/);
});
test('stock path requires live Sheets configuration',async()=>{
  const res=await (await import('../src/worker.js')).default.fetch(new Request('https://test.example/api/stock',{method:'POST',headers:{Origin:'https://test.example','Content-Type':'application/json'},body:JSON.stringify({sheetRow:3,delta:1})}),{DEMO_MODE:'false'});
  assert.equal(res.status,503);
});

test('two concurrent stock receipts serialize; stale second is rejected and only G is written',async()=>{
  const originalFetch=globalThis.fetch;
  const {SheetEventHub}=await import('../src/worker.js');
  let current=3,revision='',writes=0;
  const key=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  const pk=await crypto.subtle.exportKey('pkcs8',key.privateKey);
  const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(pk).toString('base64')+'\n-----END PRIVATE KEY-----';
  const env={SHEET_TAB:'機材管理',SPREADSHEET_ID:'unit-test',SERVICE_ACCOUNT_EMAIL:`stock-test-${crypto.randomUUID()}@example.com`,SERVICE_ACCOUNT_PRIVATE_KEY:pem};
  const state={storage:{get:async()=>revision,put:async(k,r)=>{revision=r}},getWebSockets:()=>[],acceptWebSocket:()=>{}};
  globalThis.fetch=async(url,options={})=>{
    const path=new URL(url).pathname;
    if(path==='/token')return Response.json({access_token:'unused'});
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'fake',expires_in:3600});
    if(path.includes('/values/')&&!path.includes('batchUpdate')&&!path.includes(':append'))return Response.json({values:[['作業環境','HDMI','', '', '', '',current]]});
    if(path.endsWith('/values:batchUpdate')){
      const data=JSON.parse(options.body).data;
      assert.equal(data.length,1);assert.match(data[0].range,/!G3$/);
      writes++;current=data[0].values[0][0];return Response.json({totalUpdatedCells:1});
    }
    if(path.includes(':append'))return Response.json({updates:{updatedCells:9}});
    throw new Error(`unexpected fetch ${url}`);
  };
  const hub=new SheetEventHub(state,env);
  const send=()=>hub.fetch(new Request('https://events.internal/stock',{method:'POST',body:JSON.stringify({sheetRow:3,expectedName:'HDMI',expectedSpares:'3',delta:-2,actor:'未指定'})}));
  try{
    const responses=await Promise.all([send(),send()]);
    assert.deepEqual(responses.map(r=>r.status),[200,409]);
    assert.equal(current,1);assert.equal(writes,1);assert.ok(revision);
  } finally{globalThis.fetch=originalFetch;}
});
