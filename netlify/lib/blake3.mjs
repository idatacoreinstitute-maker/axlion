// Pure-JS BLAKE3 (unkeyed, 32-byte output) for Cloudflare Pages asset
// hashes: blake3(base64(bytes)+extension).slice(0,32). No dependency.
// Verified against official vectors in tests/cloudflare-pages.test.mjs.
const IV=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const PERM=[2,6,3,10,7,0,4,13,1,11,12,5,9,14,15,8];
const CHUNK_START=1,CHUNK_END=2,PARENT=4,ROOT=8;
const rotr=(x,n)=>((x>>>n)|(x<<(32-n)))>>>0;
function g(s,a,b,c,d,x,y){s[a]=(s[a]+s[b]+x)>>>0;s[d]=rotr(s[d]^s[a],16);s[c]=(s[c]+s[d])>>>0;s[b]=rotr(s[b]^s[c],12);s[a]=(s[a]+s[b]+y)>>>0;s[d]=rotr(s[d]^s[a],8);s[c]=(s[c]+s[d])>>>0;s[b]=rotr(s[b]^s[c],7);}
function roundFn(s,m){g(s,0,4,8,12,m[0],m[1]);g(s,1,5,9,13,m[2],m[3]);g(s,2,6,10,14,m[4],m[5]);g(s,3,7,11,15,m[6],m[7]);g(s,0,5,10,15,m[8],m[9]);g(s,1,6,11,12,m[10],m[11]);g(s,2,7,8,13,m[12],m[13]);g(s,3,4,9,14,m[14],m[15]);}
function permute(m){return PERM.map(i=>m[i]);}
function compress(cv,block,counter,blockLen,flags){
  const m=[];for(let i=0;i<16;i++)m.push((block[i*4]|(block[i*4+1]<<8)|(block[i*4+2]<<16)|(block[i*4+3]<<24))>>>0);
  const s=[...cv,...IV.slice(0,4),counter>>>0,Math.floor(counter/2**32)>>>0,blockLen,flags];
  let msg=m;for(let r=0;r<7;r++){roundFn(s,msg);msg=permute(msg);}
  const out=[];for(let i=0;i<8;i++)out.push((s[i]^s[i+8])>>>0);for(let i=0;i<8;i++)out.push((s[i+8]^cv[i])>>>0);return out;
}
const wordsToBytes=w=>{const b=new Uint8Array(w.length*4);w.forEach((x,i)=>{b[i*4]=x&255;b[i*4+1]=(x>>>8)&255;b[i*4+2]=(x>>>16)&255;b[i*4+3]=(x>>>24)&255;});return b;};
// Output object: {cv, block, counter, blockLen, flags}
function outputChaining(o){return compress(o.cv,o.block,o.counter,o.blockLen,o.flags).slice(0,8);}
function chunkOutput(data,start,len,counter){
  let cv=[...IV];const blocks=Math.max(1,Math.ceil(len/64));
  for(let i=0;i<blocks;i++){
    const off=start+i*64, bl=Math.min(64,len-i*64);
    const block=new Uint8Array(64);block.set(data.subarray(off,off+Math.max(0,bl)));
    const flags=(i===0?CHUNK_START:0)|(i===blocks-1?CHUNK_END:0);
    if(i===blocks-1)return{cv,block,counter,blockLen:Math.max(0,bl),flags};
    cv=compress(cv,block,counter,64,flags).slice(0,8);
  }
}
function parentOutput(leftCv,rightCv){
  const block=new Uint8Array(64);block.set(wordsToBytes(leftCv));block.set(wordsToBytes(rightCv),32);
  return{cv:[...IV],block,counter:0,blockLen:64,flags:PARENT};
}
export function blake3Hex(input){
  const data=typeof input==='string'?new TextEncoder().encode(input):input;
  const chunks=Math.max(1,Math.ceil(data.length/1024));
  let outs=[];
  for(let c=0;c<chunks;c++){
    const len=Math.min(1024,data.length-c*1024);
    outs.push(chunkOutput(data,c*1024,Math.max(0,len),c));
  }
  // Largest power of two tree reduction, root flag on final output.
  while(outs.length>1){
    const next=[];
    for(let i=0;i<outs.length;i+=2){
      if(i+1<outs.length)next.push(parentOutput(outputChaining(outs[i]),outputChaining(outs[i+1])));
      else next.push(outs[i]);
    }
    outs=next;
  }
  const root=outs[0];
  const words=compress(root.cv,root.block,root.counter,root.blockLen,root.flags|ROOT);
  return [...wordsToBytes(words.slice(0,8))].map(b=>b.toString(16).padStart(2,'0')).join('');
}
