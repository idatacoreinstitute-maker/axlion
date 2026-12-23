import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planCloudflarePagesWebsite, cloudflarePagesManifest, AXLION_PLACEHOLDER_HTML } from '../shared/cloudflarePages.mjs';
import { extractWebsiteHtml } from '../shared/dextramPublish.mjs';
import { blake3Hex } from '../netlify/lib/blake3.mjs';
import { pagesAssetHash, publishCloudflarePages } from '../netlify/lib/cloudflarePages.mjs';
import { planLightningComputerLane } from '../shared/lightningRestart.mjs';
import { CLUSTER_CONDUCTOR, CLUSTER_GROLO_CELL, CLUSTER_ROW_DEFS, planClusterGroloCell, tidyClusterText, conductorMerge } from '../shared/clusterOrchestration.mjs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');

test('blake3 official vectors',()=>{
  assert.equal(blake3Hex(''),'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
  assert.equal(blake3Hex('abc'),'6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85');
  assert.match(pagesAssetHash({path:'index.html',content:'<h1>hi</h1>'}),/^[0-9a-f]{32}$/);
});
test('cloudflare pages plan approval gated free pages.dev, backend refused',()=>{
  const p=planCloudflarePagesWebsite({name:'My Site',html:'<title>x</title><h1>hi</h1>'});
  assert.equal(p.status,'awaiting-approval'); assert.equal(p.action,null);
  assert.equal(p.domain.host,'my-site.pages.dev');
  const ok=planCloudflarePagesWebsite({name:'My Site',html:'<h1>hi</h1>',approved:true});
  assert.equal(ok.status,'ready'); assert.equal(ok.action.url,'https://my-site.pages.dev');
  assert.ok(ok.files.some(f=>f.path==='_headers'));
  const bad=planCloudflarePagesWebsite({name:'x',files:[{path:'index.html',content:'hi'},{path:'api/a.mjs',content:'process.env.X'}],approved:true});
  assert.equal(bad.status,'invalid'); assert.equal(bad.action,null);
  const secret=planCloudflarePagesWebsite({name:'x',html:'gsk_abcdefghijklmnopqrstuvwxyz0123',approved:true});
  assert.equal(secret.status,'invalid');
});
test('manifest excludes _headers, leading slash keys',()=>{
  const m=cloudflarePagesManifest([{path:'index.html',content:'hi'},{path:'_headers',content:'/*\n'}],pagesAssetHash);
  assert.deepEqual(Object.keys(m.manifest),['/index.html']); assert.ok(m.fields._headers);
});
test('publish flow mocked: project, jwt upload, upsert, deployment, verify',async()=>{
  const calls=[];
  const fetchImpl=async(url,init={})=>{calls.push([url,init.method||'GET',init.headers?.authorization]);
    const j=(result)=>({ok:true,status:200,json:async()=>({success:true,result})});
    if(url.endsWith('/pages/projects'))return j({name:'my-site'});
    if(url.endsWith('/upload-token'))return j({jwt:'jwt-test'});
    if(url.endsWith('/pages/assets/upload'))return j({});
    if(url.endsWith('/pages/assets/upsert-hashes'))return j({});
    if(url.endsWith('/deployments')){assert.ok(init.body instanceof FormData);assert.match(init.body.get('manifest'),/\/index\.html/);return j({id:'dep1',url:'https://my-site.pages.dev'});}
    if(url==='https://my-site.pages.dev')return{ok:true,status:200,json:async()=>({}),text:async()=>'<h1>hi</h1>'};
    throw new Error('unexpected '+url);};
  const out=await publishCloudflarePages({slug:'my-site',files:[{path:'index.html',content:'<h1>hi</h1>'},{path:'_headers',content:'/*\n'}],
    env:{CLOUDFLARE_API_TOKEN:'tok',CLOUDFLARE_ACCOUNT_ID:'acct'},fetchImpl});
  assert.equal(out.verified,true); assert.equal(calls.length,6);
  // Exact Direct Upload method+URL sequence. Regression: upload-token is
  // GET (wrangler protocol); POST there returned Cloudflare HTTP 405.
  assert.deepEqual(calls.map(([u,m])=>[m,u]),[
    ['POST','https://api.cloudflare.com/client/v4/accounts/acct/pages/projects'],
    ['GET','https://api.cloudflare.com/client/v4/accounts/acct/pages/projects/my-site/upload-token'],
    ['POST','https://api.cloudflare.com/client/v4/pages/assets/upload'],
    ['POST','https://api.cloudflare.com/client/v4/pages/assets/upsert-hashes'],
    ['POST','https://api.cloudflare.com/client/v4/accounts/acct/pages/projects/my-site/deployments'],
    ['GET','https://my-site.pages.dev'],
  ]);
  assert.equal(calls[0][2],'Bearer tok'); assert.equal(calls[1][2],'Bearer tok');
  assert.equal(calls[2][2],'Bearer jwt-test'); assert.equal(calls[3][2],'Bearer jwt-test');
  assert.equal(calls[4][2],'Bearer tok');
  await assert.rejects(publishCloudflarePages({slug:'x',files:[],env:{},fetchImpl}),/Pages: Edit/);
});
test('publish error names the exact step that failed (405 debugging)',async()=>{
  const fetchImpl=async(url,init={})=>{
    if(url.endsWith('/pages/projects'))return{ok:true,status:200,json:async()=>({success:true,result:{}})};
    return{ok:false,status:405,json:async()=>({success:false,errors:[{message:'Method Not Allowed'}]})};};
  await assert.rejects(
    publishCloudflarePages({slug:'my-site',files:[{path:'index.html',content:'hi'}],
      env:{CLOUDFLARE_API_TOKEN:'tok',CLOUDFLARE_ACCOUNT_ID:'acct'},fetchImpl}),
    /GET \/accounts\/acct\/pages\/projects\/my-site\/upload-token: Method Not Allowed/);
});
test('conductor roles neat fixed, tidy merge dedupes',()=>{
  assert.deepEqual(CLUSTER_ROW_DEFS.map(r=>r.role),['Scouts','Builders','Checkers']);
  assert.equal(CLUSTER_CONDUCTOR.label,'Conductor');
  assert.equal(tidyClusterText('A\n\n\nA\nB  \nB'),'A\n\nB');
  const m=conductorMerge([{row:2,col:4,lens:'Final answer',status:'done',output:'Done\nDone\nNext'}]);
  assert.equal(m.text,'Done\nNext');
});
test('grolo cell approval gated, 20s cap exact',()=>{
  assert.equal(CLUSTER_GROLO_CELL.label,'Grolo Macher 1.0');
  assert.equal(planClusterGroloCell({prompt:'cat walks'}).status,'awaiting-approval');
  assert.equal(planClusterGroloCell({prompt:'cat',durationSeconds:25,approved:true}).errors[0],'Grolo clips are limited to 20 seconds for now.');
  const ok=planClusterGroloCell({prompt:'cat walks',durationSeconds:10,approved:true});
  assert.equal(ok.action.type,'queue-grolo'); assert.equal(ok.action.preview240,true);
});
test('ui wiring: grolo cell, pages cell, conductor, white minimal',()=>{
  const c=read('../src/ClusterOrchestration.tsx'), a=read('../src/App.tsx'), css=read('../src/styles.css');
  assert.match(c,/Grolo Macher 1\.0|CLUSTER_GROLO_CELL/); assert.match(c,/Ironits website/); assert.doesNotMatch(c,/<strong>Cloudflare/);
  assert.match(c,/Approve — publish free/); assert.match(c,/Conductor — final answer/);
  assert.match(a,/onQueueGrolo=/); assert.match(css,/\.cluster-orchestration \{ background: #fff/);
  assert.match(read('../api/[name].mjs'),/'cloudflare-pages': cloudflarePages/);
});

test('lightning computer lane approval gated manual restart only',()=>{
  const p=planLightningComputerLane({task:'train'}); assert.equal(p.status,'awaiting-approval'); assert.equal(p.action,null); assert.equal(p.autoClick,false);
  const ok=planLightningComputerLane({task:'train',approved:true}); assert.equal(ok.action.type,'open-lightning-manual'); assert.match(ok.note,/never auto-clicks/);
  assert.match(read('../src/ClusterOrchestration.tsx'),/Lightning computer lane/);
});

test('regression: generated HTML (not placeholder) exact bytes/hash in manifest+upload', async()=>{
  const generated='<!doctype html><html><head><title>Cat Site</title></head><body><h1>Real generated cat site</h1></body></html>';
  const extracted=extractWebsiteHtml('Here:\n```html\n'+generated+'\n```');
  assert.equal(extracted,generated);
  const plan=planCloudflarePagesWebsite({name:'Cat Site',html:extracted,approved:true});
  assert.equal(plan.status,'ready');
  assert.equal(plan.files.find(f=>f.path==='index.html').content,generated);
  const ask=planCloudflarePagesWebsite({name:'Cat Site',html:extracted});
  assert.match(ask.approvalQuestion,new RegExp(generated.length+' bytes'));
  assert.match(ask.approvalQuestion,/Cat Site/);
  // placeholder can never publish, even approved
  const ph=planCloudflarePagesWebsite({name:'x',html:AXLION_PLACEHOLDER_HTML,approved:true});
  assert.equal(ph.status,'invalid'); assert.match(ph.errors.join(' '),/placeholder/);
  // secret refusal preserved
  assert.equal(planCloudflarePagesWebsite({name:'x',html:generated+' gsk_abcdefghijklmnopqrstuvwxyz0123',approved:true}).status,'invalid');
  let uploaded=null, manifest=null;
  const fetchImpl=async(url,init={})=>{
    const j=(result)=>({ok:true,status:200,json:async()=>({success:true,result})});
    if(url.endsWith('/pages/projects'))return j({});
    if(url.endsWith('/upload-token'))return j({jwt:'jwt-test'});
    if(url.endsWith('/pages/assets/upload')){uploaded=JSON.parse(init.body);return j({});}
    if(url.endsWith('/pages/assets/upsert-hashes'))return j({});
    if(url.endsWith('/deployments')){manifest=JSON.parse(init.body.get('manifest'));return j({id:'d',url:'https://cat-site.pages.dev'});}
    if(url==='https://cat-site.pages.dev')return{ok:true,status:200,json:async()=>({})};
    throw new Error('unexpected '+url);};
  await publishCloudflarePages({slug:'cat-site',files:plan.files,env:{CLOUDFLARE_API_TOKEN:'tok',CLOUDFLARE_ACCOUNT_ID:'acct'},fetchImpl});
  const asset=uploaded.find(a=>Buffer.from(a.value,'base64').toString('utf8')===generated);
  assert.ok(asset,'uploaded asset must be exact generated bytes');
  assert.equal(manifest['/index.html'],asset.key);
  assert.equal(asset.key,pagesAssetHash({path:'index.html',content:generated}));
  const c=read('../src/ClusterOrchestration.tsx');
  assert.doesNotMatch(c,/useState\('<!doctype html><title>My site/);
  assert.match(c,/extractWebsiteHtml/); assert.match(c,/setSiteHtml\(generated\)/);
  assert.match(c,/Generated website loaded/);
});
