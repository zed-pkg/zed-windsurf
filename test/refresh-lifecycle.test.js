'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
function makeHost(source, nativeRequire) {
  let next=0;const callbacks=new Map();
  const timers={set:(fn)=>{callbacks.set(++next,fn);return next},clear:id=>callbacks.delete(id),run(){const current=[...callbacks.values()];callbacks.clear();for(const fn of current)fn()}};
  const host={workspace:{getConfiguration(){return {get:(key,fallback)=>fallback}}},EventEmitter:class {event=()=>({dispose(){}});fire(){}dispose(){}}};
  const module={exports:{}};
  const req=name=>name==="vscode"?host:nativeRequire(name);
  new Function("require","module","setTimeout","clearTimeout",source+"\nmodule.exports.ProjectStore = ProjectStore;")(req,module,timers.set,timers.clear);
  return {ProjectStore:module.exports.ProjectStore,timers};
}
async function runRefreshRegression(ProjectStore, assert, timers) {
  const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
  const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve()};
  const published=[],scans=[],logs=[];
  const store=new ProjectStore({appendLine:s=>logs.push(s)},{clear(){}});
  store.collectSnapshot=()=>{const scan=defer();scans.push(scan);return scan.promise};
  store.publishDiagnostics=()=>published.push({root:store.projects[0]?.root,cli:store.cli.version});
  const snapshot=name=>({projects:[{root:name}],cli:{available:true,version:name}});
  const a=store.refresh();await flush();assert.equal(scans.length,1);
  const b=store.refresh(),c=store.refresh();assert.equal(a,b);assert.equal(b,c);scans[0].resolve(snapshot("old"));await flush();
  assert.equal(scans.length,2);assert.deepEqual(published,[]);
  scans[1].resolve(snapshot("new"));await c;assert.deepEqual(published,[{root:"new",cli:"new"}]);
  const d=store.refresh();await flush();store.scheduleRefresh(100);scans[2].resolve(snapshot("before-edit"));await d;
  assert.deepEqual(published,[{root:"new",cli:"new"}]);assert.deepEqual(store.projects,[]);assert.equal(store.cli.available,false);
  timers.run();await flush();assert.equal(scans.length,4);scans[3].resolve(snapshot("after-edit"));await flush();assert.equal(published.at(-1).root,"after-edit");
  const e=store.refresh();await flush();const g=store.refresh();scans[4].reject(Error("superseded scan"));await flush();assert.equal(scans.length,6);scans[5].resolve(snapshot("recovered"));await g;await e;assert.equal(published.at(-1).root,"recovered");
  const failure=store.refresh();await flush();scans[6].reject(Error("current scan failed"));await assert.rejects(failure,/current scan failed/);
  const h=store.refresh();await flush();scans[7].resolve(snapshot("retry"));await h;assert.equal(published.at(-1).root,"retry");
  const i=store.refresh();await flush();store.dispose();scans[8].resolve(snapshot("disposed"));await i;
  await store.refresh();store.scheduleRefresh();timers.run();await flush();assert.equal(scans.length,9);
  assert.deepEqual(published.map(x=>x.root),["new","after-edit","recovered","retry"]);
  assert.equal(logs.length,4);
  return {scans:scans.length,published:published.length};
}
test('observed changes supersede scans; disposal and failures do not publish obsolete work', async () => {
  const sourcePath = path.join(__dirname, '..', 'src', 'extension.js');
  const host = makeHost(fs.readFileSync(sourcePath, 'utf8'), createRequire(sourcePath));
  await runRefreshRegression(host.ProjectStore, assert, host.timers);
});
