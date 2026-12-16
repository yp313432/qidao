import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/cloud-autonomy.ts', import.meta.url), 'utf8');
const key = 'test-only-key-not-real-test-only-key';
const origin = 'https://yisle-push-test.3504692367.workers.dev';
function runtime({enabled=false, allowed=true, ready=true, fid='test-fid', rejectEnable=false}={}) {
  const vars=new Map([['qidao:cloud-autonomy','production untouched']]), trace=[];
  const googlePush={
    status: async()=>({enabled,notificationAllowed:allowed,fid:enabled?fid:undefined}),
    setEnabled: async({enabled:next})=>{trace.push(['native',next]); if(next&&rejectEnable) throw Error('mock'); enabled=next; return googlePush.status();}
  };
  const useCloudAutonomy={setState(){throw Error('production state must not be touched');}};
  const sandbox={exports:{},IS_APP:true,googlePushAvailable:()=>true,googlePush,useCloudAutonomy,enqueue:op=>op(),
    setTimeout:resolve=>resolve(),localStorage:{getItem:k=>vars.get(k),setItem:(k,v)=>vars.set(k,v),removeItem:k=>vars.delete(k)},
    request:async (connection,path,method='GET',payload)=>{assert.equal(connection.endpoint,origin);assert.equal(connection.key,key);trace.push([method,path,payload&&{...payload}]);return path==='/v1/status'?{fcmReady:ready}:{result:'pushed'};}
  };
  const includes=source.slice(source.indexOf('const GOOGLE_PUSH_TEST_MODE'),source.indexOf('const ID ='))+
    source.slice(source.indexOf('async function syncGooglePush'),source.indexOf('export function connectCloudAutonomy'))+
    '\nexports.syncGooglePush=syncGooglePush; exports.disableGooglePush=disableGooglePush;\n';
  runInNewContext(ts.transpileModule(includes,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,sandbox);
  return {api:sandbox.exports,vars,trace};
}
test('test only checks readiness, registers FID, sends one push and tears down',async()=>{
  const {api,vars,trace}=runtime();assert.equal((await api.sendIsolatedGooglePushTest(key)).result,'pushed');
  assert.deepEqual(trace,[['GET','/v1/status',undefined],['native',true],['PUT','/v1/push/device',{fcmFid:'test-fid'}],['POST','/v1/push/test',undefined]]);
  assert.equal(await api.syncGooglePush({endpoint:'https://production.invalid'}),'unavailable');
  await api.disableGooglePush({endpoint:'https://production.invalid'});
  assert.equal(trace.length,4); assert.equal(vars.get('qidao:cloud-autonomy'),'production untouched');
  assert.equal((await api.stopIsolatedGooglePushTest(key)).removed,true);
  assert.deepEqual(trace.slice(4),[['native',false],['PUT','/v1/push/device',{fcmFid:null,expectedFid:'test-fid'}]]);
  assert.equal(vars.has('qidao:google-push-test-active'),false);
});
test('no opt-in or request on short key, missing permission, or enabled production delivery',async()=>{
  const a=runtime();await assert.rejects(a.api.sendIsolatedGooglePushTest('bad'));assert.equal(a.trace.length,0);
  const b=runtime({allowed:false});assert.equal((await b.api.sendIsolatedGooglePushTest(key)).result,'notifications_disabled');assert.equal(b.trace.length,0);
  const c=runtime({enabled:true});await assert.rejects(c.api.sendIsolatedGooglePushTest(key));assert.equal(c.trace.length,0);
});
test('unready Worker, or unknown FID, cannot send',async()=>{
  const a=runtime({ready:false});assert.equal((await a.api.sendIsolatedGooglePushTest(key)).result,'not_configured');assert.equal(a.trace.length,1);
  const b=runtime({fid:null});assert.equal((await b.api.sendIsolatedGooglePushTest(key)).result,'not_registered');assert.equal(b.trace.length,2);
});
test('failed native opt-in rolls back mode; local stop does not need the credential',async()=>{
  const a=runtime({rejectEnable:true});await assert.rejects(a.api.sendIsolatedGooglePushTest(key));assert.equal(a.vars.has('qidao:google-push-test-active'),false);
  const b=runtime();await b.api.sendIsolatedGooglePushTest(key);await b.api.stopIsolatedGooglePushTest('');
  assert.deepEqual(b.trace.at(-1),['native',false]);assert.equal(b.vars.has('qidao:google-push-test-active'),false);
});
