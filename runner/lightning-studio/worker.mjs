// Lightning Studio heavy worker — runs INSIDE the Studio.
// Protocol: POST /heavy {job, checkpoint, sessionDeadlineAt}
// -> {status:'checkpoint'|'restart'|'done'|'failed', checkpoint?, output?}
// Checkpoint is stored by Axlion (Supabase), so the 4h free-Studio
// restart resumes from checkpoint, not zero. Restart itself must
// use official Lightning SDK/API (studio.start/stop) from Render
// or Afraz — never UI auto-click. NOT verified live.
// This base worker only plans/checkpoints; plug a model/tool
// adapter via HEAVY_ADAPTER_MODULE exporting runHeavy(job,cp).
import { createServer } from 'node:http';
const PORT=Number(process.env.PORT||10001), TOKEN=process.env.LIGHTNING_WORKER_TOKEN||'';
export async function handleHeavy(body,deps={}){
  const job=body?.job, cp=body?.checkpoint??job?.checkpoint??null;
  if(!job?.id||job.tool!=='heavy.task') return {status:'failed',error:'Not a heavy.task job.'};
  const deadline=Number(body.sessionDeadlineAt)||0;
  if(deadline && Date.now()>deadline-5*60*1000)
    return {status:'restart',checkpoint:{seq:(cp?.seq||0)+1,step:'session-boundary',summary:cp?.summary||'Checkpoint before 4h restart.',next:cp?.next||job.args.prompt}};
  if(deps.adapter) return deps.adapter(job,cp);
  if(!cp) return {status:'checkpoint',checkpoint:{seq:1,step:'planned',summary:`Heavy task "${job.args.title}" received. No model/tool adapter configured in Studio yet — honest checkpoint, no fake work.`,next:job.args.prompt}};
  return {status:'checkpoint',checkpoint:{seq:cp.seq+1,step:'waiting-adapter',summary:cp.summary,next:cp.next}};
}
const server=createServer(async(req,res)=>{
  if(req.url!=='/heavy'||req.method!=='POST'){res.writeHead(404,{'content-type':'application/json'});return res.end('{"error":"POST /heavy only"}');}
  if(TOKEN && req.headers.authorization!==`Bearer ${TOKEN}`){res.writeHead(401,{'content-type':'application/json'});return res.end('{"error":"unauthorized"}');}
  let raw=''; for await(const c of req) raw+=c;
  try{const out=await handleHeavy(JSON.parse(raw||'{}'));res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(out));}
  catch(e){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({status:'failed',error:String(e?.message||e)}));}
});
if(import.meta.url===`file://${process.argv[1]}`) server.listen(PORT,()=>console.log(`[lightning-heavy] ${PORT}`));
export {server};
