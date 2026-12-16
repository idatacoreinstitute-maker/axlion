import test from 'node:test'; import assert from 'node:assert/strict';
import {createSharedComputer,registerNeois,proposeJob,approveJob,rejectJob,claimHeavyJob,checkpointHeavyJob,requeueHeavyJob,completeHeavyJob,stateToRows,rowsToState,NEOI_HEAVY_SESSION_MS} from '../shared/neoiCloud.mjs';
import {runOneHeavyJob} from '../runner/neoi-runner/server.mjs';
import {handleHeavy} from '../runner/lightning-studio/worker.mjs';
const base=()=>registerNeois(createSharedComputer('o'),[{id:'webi',name:'Webi'}]).state;
const prop=(s)=>proposeJob(s,{neoiId:'webi',tool:'heavy.task',lane:'heavy',args:{title:'Big',prompt:'Do it'}});
test('heavy propose lane gate + approve/reject',()=>{
 assert.match(proposeJob(base(),{neoiId:'webi',tool:'heavy.task',lane:'route1',args:{title:'x',prompt:'y'}}).error,/heavy lane/);
 assert.match(proposeJob(base(),{neoiId:'webi',tool:'web.search',lane:'heavy',args:{query:'x'}}).error,/only for heavy/);
 const p=prop(base()); assert.equal(p.job.status,'pending-approval');
 assert.equal(rejectJob(p.state,p.job.id).job.status,'rejected');
 assert.equal(approveJob(p.state,p.job.id).job.status,'approved');
});
test('checkpoint/queue 4h restart resume',()=>{
 const p=prop(base()); let s=approveJob(p.state,p.job.id,1000).state;
 const c=claimHeavyJob(s,'render-heavy',2000); s=c.state;
 assert.equal(c.job.sessionDeadlineAt,2000+NEOI_HEAVY_SESSION_MS); assert.equal(c.job.attempts,1);
 assert.match(checkpointHeavyJob(s,p.job.id,'other',{seq:1}).error,/not running/);
 s=checkpointHeavyJob(s,p.job.id,'render-heavy',{seq:1,step:'half',summary:'half done',next:'rest'},3000).state;
 assert.match(checkpointHeavyJob(s,p.job.id,'render-heavy',{seq:1}).error,/seq/);
 s=requeueHeavyJob(s,p.job.id,'render-heavy','lightning-4h-session-restart',4000).state;
 assert.equal(s.jobs[0].status,'approved'); assert.equal(s.jobs[0].checkpoint.summary,'half done');
 const c2=claimHeavyJob(s,'render-heavy',5000); assert.equal(c2.job.attempts,2); assert.equal(c2.job.checkpoint.seq,1);
 s=completeHeavyJob(c2.state,p.job.id,'render-heavy',{output:'done'},6000).state;
 assert.equal(s.jobs[0].status,'done');
 // lease expiry reclaim
 const p2=prop(base()); let s2=approveJob(p2.state,p2.job.id,0).state; s2=claimHeavyJob(s2,'w1',0).state;
 assert.equal(claimHeavyJob(s2,'w2',1000).job,null);
 assert.equal(claimHeavyJob(s2,'w2',NEOI_HEAVY_SESSION_MS+1).job.claimedBy,'w2');
});
test('rows roundtrip checkpoint',()=>{
 const p=prop(base()); let s=approveJob(p.state,p.job.id,1000).state; s=claimHeavyJob(s,'render-heavy',2000).state;
 s=checkpointHeavyJob(s,p.job.id,'render-heavy',{seq:2,step:'s',summary:'sum',next:'n'},3000).state;
 const back=rowsToState(stateToRows(s,'o'),'o');
 assert.equal(back.jobs[0].checkpoint.summary,'sum'); assert.equal(back.jobs[0].lane,'heavy');
});
test('render dispatch restart requeues, worker boundary',async()=>{
 const calls=[]; const job={id:'j1',tool:'heavy.task',checkpoint:{seq:1}};
 const cloud=async(a,b)=>{calls.push(a); return a==='heavy-claim'?{job}:{job};};
 const r=await runOneHeavyJob({cloud,dispatch:async()=>({status:'restart',checkpoint:{seq:2,summary:'cp'}})});
 assert.equal(r.status,'restart'); assert.deepEqual(calls,['heavy-claim','heavy-checkpoint','heavy-requeue']);
 const w=await handleHeavy({job:{id:'j',tool:'heavy.task',args:{title:'T',prompt:'P'}},sessionDeadlineAt:Date.now()+1000});
 assert.equal(w.status,'restart');
 const w2=await handleHeavy({job:{id:'j',tool:'heavy.task',args:{title:'T',prompt:'P'}}});
 assert.equal(w2.status,'checkpoint'); assert.match(w2.checkpoint.summary,/No model/);
});
