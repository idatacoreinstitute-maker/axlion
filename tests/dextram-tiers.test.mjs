import test from 'node:test'; import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEXTRAM_TIERS, runDextram, dextramStepPrompt } from '../shared/dextramTiers.mjs';
import { lightningDeployPlan } from '../shared/lightningDeploy.mjs';
import { brandedModelById, brandedOptionLabel } from '../shared/modelPicker.mjs';
test('Forge/Ship/Deep ladders honest engines + calls',()=>{
 assert.deepEqual(DEXTRAM_TIERS.map(t=>[t.label,t.calls]),[['Dextram Forge 3.2',3],['Dextram Ship 3.2',4],['Dextram Deep 3.2',4]]);
 assert.deepEqual(DEXTRAM_TIERS[2].steps.map(s=>s.model),['qwen/qwen3.8-27b','openai/gpt-oss-120b','qwen/qwen3.8-27b','qwen/qwen3.8-27b']);
 for(const t of DEXTRAM_TIERS){assert.match(brandedOptionLabel(brandedModelById(t.id)),new RegExp(t.label));assert.equal(brandedModelById(t.id).availability,'ready');}
 assert.match(brandedModelById('dextram-ship').note,/never deploys/);
 assert.match(dextramStepPrompt('dextram-ship',{key:'deploy-plan'},'app'),/Do NOT deploy/);
 assert.match(dextramStepPrompt('dextram-forge',{key:'check'},'app'),/never claim tests passed/);
});
test('runDextram sequences + degraded final fallback',async()=>{
 const seen=[];const out=await runDextram({tierId:'dextram-deep',task:'build x',callStep:async(s)=>{seen.push(s.key);return{output:s.key+' out',actualModel:s.model};}});
 assert.deepEqual(seen,['draft','review','patch','gate']);assert.equal(out.callsMade,4);assert.equal(out.text,'gate out');
 const deg=await runDextram({tierId:'dextram-forge',task:'x',callStep:async(s)=>{if(s.key==='fix')throw new Error('429');return{output:s.key};}});
 assert.equal(deg.text,'check');assert.match(deg.degraded,/degraded/);
 await assert.rejects(runDextram({tierId:'dextram-forge',task:'x',callStep:async()=>{throw new Error('down');}}),/draft failed/);
});
test('Lightning shared deploy button manual, one in panel',()=>{
 const p=lightningDeployPlan();assert.equal(p.shared,true);assert.equal(p.autoClick,false);assert.match(p.command,/worker\.mjs/);assert.match(p.note,/all Arkons/);
 const panel=readFileSync(new URL('../src/NeoiCloud.tsx',import.meta.url),'utf8');
 assert.equal((panel.match(/<LightningDeployButton/g)||[]).length,1);
 const btn=readFileSync(new URL('../src/LightningDeployButton.tsx',import.meta.url),'utf8');
 assert.match(btn,/Deploy Lightning worker \(shared\)/);assert.doesNotMatch(btn,/\.click\(\)/);
 const chat=readFileSync(new URL('../netlify/functions/chat.mjs',import.meta.url),'utf8');
 assert.match(chat,/mode === 'dextram'/);assert.match(chat,/handleDextram/);
 const picker=readFileSync(new URL('../src/ModelPicker.tsx',import.meta.url),'utf8');
 assert.match(picker,/Dextram codes/);
});
