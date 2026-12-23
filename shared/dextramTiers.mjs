import {sanitizeProviderText} from './providerLabel.mjs';
// Dextram tier ladder: effort presets on real engines, not new models.
// Forge Qwen draft->check->fix (3), Ship Forge+deploy plan (4, approval
// gated, never deploys), Deep Qwen->120B review->Qwen patch->gate (4).
export const DEXTRAM_MODELS={coder:'qwen/qwen3.8-27b',reviewer:'openai/gpt-oss-120b'};
export const DEXTRAM_TIERS=[
 {id:'dextram-forge',label:'Dextram Forge 3.2',strategy:'forge',oneLiner:'Codes + self-check + fix · Dextram ×3 calls',calls:3,steps:[
  {key:'draft',label:'Draft code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'check',label:'Check code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'fix',label:'Fix + final code (Dextram)',model:DEXTRAM_MODELS.coder}]},
 {id:'dextram-ship',label:'Dextram Ship 3.2',strategy:'ship',oneLiner:'Forge + deploy plan · Dextram ×4 calls, approval-gated',calls:4,steps:[
  {key:'draft',label:'Draft code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'check',label:'Check code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'fix',label:'Fix + final code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'deploy-plan',label:'Deploy plan (Dextram)',model:DEXTRAM_MODELS.coder}]},
 {id:'dextram-deep',label:'Dextram Deep 3.2',strategy:'deep',oneLiner:'Ironits coding · Dextram → Nemo review → Dextram patch + gate (4 calls)',calls:4,steps:[
  {key:'draft',label:'Draft code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'review',label:'Review architecture (Nemo)',model:DEXTRAM_MODELS.reviewer},
  {key:'patch',label:'Patch code (Dextram)',model:DEXTRAM_MODELS.coder},
  {key:'gate',label:'Test gate + final (Dextram)',model:DEXTRAM_MODELS.coder}]},
];
export const dextramTier=(id)=>DEXTRAM_TIERS.find(t=>t.id===id)??null;
const trim=(s,n)=>{s=String(s??'').trim();return s.length<=n?s:s.slice(0,n-10).trimEnd()+' [trimmed]';};
export function dextramStepPrompt(tierId,step,task,prior=[]){
 const head=`You are ${dextramTier(tierId)?.label??'Dextram'} in Axlion, a coding tier. Be precise, never invent test/deploy results.`;
 const jobs={draft:'Write the code for the task. Complete, runnable, minimal.',
  check:'Statically check the draft: bugs, edge cases, security, missing tests. List concrete fixes only. You did not run it — never claim tests passed.',
  fix:'Apply every valid check fix. Output final code first, then a short change list and exact test commands to run.',
  review:'Review architecture, correctness, security and edge cases. Concrete patch instructions only.',
  patch:'Apply the review. Output patched code first, then changes.',
  gate:'Final gate: verify patch addresses review, list remaining risks and exact test commands. Output final code. Never claim tests were run.',
  'deploy-plan':'Append a deploy plan only: secret scan checklist, publish target is Cloudflare Pages (same route as Ironits, free name.pages.dev) for static websites, exact Afraz approval question, verify-live step. The Publish button under your reply does it after his approval tap. Do NOT deploy or claim deployed; secrets only in host env.'};
 return [head,'',`Task:\n${trim(task,6000)}`,...prior.flatMap(p=>['',`${p.label}:\n${trim(p.output,3500)}`]),'',jobs[step.key]??'Continue.'].join('\n');
}
export async function runDextram({tierId,task,callStep}={}){
 const tier=dextramTier(tierId); if(!tier) throw new Error(`Unknown Dextram tier "${tierId}".`);
 if(!String(task??'').trim()) throw new Error('Dextram needs a coding task.');
 if(typeof callStep!=='function') throw new Error('Dextram runner needs a callStep function.');
 const steps=[]; let degraded='';
 for(const step of tier.steps){
  try{
   const out=await callStep(step,dextramStepPrompt(tierId,step,task,steps.filter(s=>s.status==='done')));
   const output=trim(out?.output,9000); if(!output) throw new Error('empty output');
   steps.push({key:step.key,label:step.label,model:step.model,actualModel:out.actualModel||step.model,providerLabel:out.providerLabel||'',status:'done',output});
  }catch(e){
   steps.push({key:step.key,label:step.label,model:step.model,status:'failed',error:sanitizeProviderText(e?.message||e),output:''});
   if(step.key==='draft') throw new Error(`${tier.label} draft failed: ${sanitizeProviderText(e?.message||e)}`);
   degraded=`${step.label} failed (${sanitizeProviderText(e?.message||e)}); result is degraded/unverified for that step.`;
   // Final step failure: fall back to last good output, labelled.
   if(step===tier.steps[tier.steps.length-1]) break;
  }
 }
 const done=steps.filter(s=>s.status==='done'); const last=done[done.length-1];
 return {tier:tier.id,label:tier.label,strategy:tier.strategy,text:last.output,degraded,callsMade:steps.length,model:last.actualModel,providerLabel:last.providerLabel,steps:steps.map(({output,...s})=>s)};
}
