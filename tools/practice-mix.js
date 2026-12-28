// Re-mixes a disc's real songs Muzak-style (next song enters as the last one fades) and stores what the listener hears + true starts
// usage: node tools/practice-mix.js disc.bin name outfolder   (needs a disc with an index; writes features, loudness and true starts, no music)
const P=__dirname+'/../core/',fs=require('fs'),scan=require(P+'scan');let buf=null;const orig=scan.decodeRange;
scan.decodeRange=(img,p,a,b)=>p.fake?buf.subarray(Math.round(a),Math.min(buf.length,Math.round(b))):orig(img,p,a,b);
const {Session}=require(P+'session'),nov=require(P+'novelty');const R=37800,H=1890;
let seed=11;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
(async()=>{const [,,f,name,out]=process.argv,s=await Session.open(f);
s.programs.forEach((p,i)=>{buf=new Int16Array(Math.ceil((p.seconds+30)*R));let pos=0,end=0;const tr=[];
for(const g of s.splits[i].segs){const [a,b]=s.trimmed(i,g.from,g.to);const {pcm,channels:c}=s.pcm(i,a,b),n=Math.floor(pcm.length/c),x=new Int16Array(n);for(let k=0;k<n;k++)x[k]=c===2?(pcm[2*k]+pcm[2*k+1])>>1:pcm[k];
const lv=[];for(let k=0;k+H<=n;k+=H){let e=0;for(let j=0;j<H;j+=3)e+=x[k+j]**2;lv.push(10*Math.log10(e/(H/3)+1))}const med=[...lv].sort((u,v)=>u-v)[lv.length>>1];
const DROP=5+rnd()*22;let q=lv.length-1;while(q>0&&lv[q]<med-DROP)q--; // where the final fade has dropped 14 dB
if(pos)tr.push(pos/R);for(let k=0;k<n&&pos+k<buf.length;k++)buf[pos+k]=Math.max(-32768,Math.min(32767,buf[pos+k]+x[k]));end=Math.min(buf.length,pos+n);pos+=Math.min(n,(q+1)*H)+Math.round((rnd()<.3?rnd()*.4:0)*R)}
buf=buf.subarray(0,end);const sec=end/R,fr=20,rms=new Float32Array(Math.floor(sec*fr));for(let k=0;k<rms.length;k++){let e=0;for(let j=0;j<H;j++)e+=buf[k*H+j]**2;rms[k]=Math.sqrt(e/H)}
const {F,n}=nov.features(null,{fake:1,seconds:sec,coding:{channels:1,rate:R}});fs.writeFileSync(`${out}/${name}${i+1}.f32`,Buffer.from(F.buffer,F.byteOffset,n*38*4));fs.writeFileSync(`${out}/${name}${i+1}.rms`,Buffer.from(rms.buffer));fs.writeFileSync(`${out}/${name}${i+1}.json`,JSON.stringify({tr,sec}))});s.close()})();
