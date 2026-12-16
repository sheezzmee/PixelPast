import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const base='resources/turrets/vulcan/';
const word=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b};
const floats=a=>{const b=Buffer.alloc(a.length*4);a.forEach((v,i)=>b.writeFloatLE(v,4*i));return b};
function chunk(tag,...parts){
    const b=Buffer.concat([word(tag),Buffer.alloc(4),...parts]);
    b.writeUInt32LE(b.length,2);
    return b;
}
const objects=[];
function part(name,origin,draw){
    const xyz=[],uv=[],faces=[];
    function face(points,tone){
        const index=xyz.length;
        const [p,q,r]=points;
        const [a,b,c]=q.map((v,i)=>v-p[i]),[d,e,f]=r.map((v,i)=>v-p[i]);
        const x=b*f-c*e,y=c*d-a*f,z=a*e-b*d;
        const shade=Math.round(Math.max(0,Math.min(15,tone+(z*4-x*1.6-y)/Math.hypot(x,y,z))));
        points.forEach((v,i)=>{
            xyz.push(floats(v));
            uv.push(floats([(shade%4+[.07,.93,.93,.07][i])/4,1-(Math.floor(shade/4)+[.07,.07,.93,.93][i])/4]));
        });
        for(let i=2;i<points.length;i++) faces.push(Buffer.concat([word(index),word(index+i-1),word(index+i),word(7)]));
    }
    function loft(rings,tone){
        const n=rings[0].length;
        for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++){
            const l=rings[j-1],h=rings[j],k=(i+1)%n;
            face([l[i],l[k],h[k],h[i]],tone);
        }
        for(const cap of [[...rings[0]].reverse(),rings.at(-1)])
            for(let i=2;i<n;i++) face([cap[0],cap[i-1],cap[i]],tone);
    }
    function shell(x,y,z,w,h,d,tone,cut=.23){
        const ring=(level,s)=>[[-1+cut,-1],[1-cut,-1],[1,-1+cut],[1,1-cut],[1-cut,1],[-1+cut,1],[-1,1-cut],[-1,-1+cut]].map(([u,v])=>[x+u*w*s,y+v*h,z+level*d]);
        loft([ring(-1,1),ring(.48,1),ring(1,.79)],tone);
    }
    function drum(x,z,levels,tone,n=12){
        loft(levels.map(([y,r])=>Array.from({length:n},(_,i)=>{
            const a=i*Math.PI*2/n;
            return [x+r*Math.cos(a),y,z-r*Math.sin(a)];
        })),tone);
    }
    draw(shell,drum);
    const mesh=chunk(0x4100,chunk(0x4110,word(xyz.length),...xyz),chunk(0x4140,word(uv.length),...uv),
        chunk(0x4160,floats([1,0,0,0,1,0,0,0,1,...origin])),chunk(0x4120,word(faces.length),...faces));
    objects.push(chunk(0x4000,Buffer.from(name+'\0'),mesh));
}
part('turret',[0,0,0],(shell,drum)=>{
    shell(0,-29,14,92,102,14,5);
    shell(0,-45,60,106,108,43,9);
    shell(0,-73,105,46,57,9,7);
    for(const sign of [-1,1]){
        shell(102*sign,-46,55,26,78,33,7);
        shell(104*sign,-43,89,16,58,4,4);
        for(let i=0;i<5;i++) shell(104*sign,-85+21*i,94,15,5,3,9);
        shell(sign*75,-150,58,20,10,19,4);
    }
    drum(0,60,[[41,51],[76,54],[90,44]],6);
    drum(0,60,[[69,55],[75,55]],11);
});
part('barrel',[0,84,60],(_,drum)=>{
    for(let i=0;i<6;i++){
        const a=i*Math.PI/3,x=Math.cos(a)*25,z=60+Math.sin(a)*25;
        drum(x,z,[[84,10],[315,10],[319,8]],5,8);
        drum(x,z,[[319.2,6],[319.5,6]],0,8);
    }
    for(const y of [96,192,285]){
        drum(0,60,[[y,36],[y+4,40],[y+16,40],[y+20,36]],8);
        drum(0,60,[[y+8,41],[y+12,41]],3);
    }
});
part('Box01',[0,-40,48],shell=>shell(0,-40,48,106,100,47,5));
for(const [name,x,y,z] of [['muzzle01',0,320,60],['fmnt',68,-122,85],['smk_l',-90,-130,84],['smk_r',90,-130,84]])
    part(name,[x,y,z],shell=>shell(x,y,z,1,1,1,1));
const model=chunk(0x4d4d,chunk(0x3d3d,...objects));
// Generate the UV shading palette using the browser's built-in WebP encoder.
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pixelpast-palette-'));
const html=path.join(tmp,'palette.html');
fs.writeFileSync(html,`<body><canvas width="256" height="256"></canvas><script>
const c=document.querySelector('canvas'),ctx=c.getContext('2d');
for(let y=0;y<256;y++) for(let x=0;x<256;x++){
 const t=(x>>6)+4*(y>>6),u=x%64,v=y%64;
 const l=Math.round(14+14*t+6*Math.cos(v*.1)+(v<6?15:v>57?-14:0)+((x*13+y*17)%7-3));
 ctx.fillStyle='rgb('+l+','+l+','+l+')';ctx.fillRect(x,y,1,1);
}
document.body.textContent=c.toDataURL('image/webp',.94);
</script>`);
const result=spawnSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ['--headless=new','--no-first-run','--disable-sync','--user-data-dir='+path.join(tmp,'profile'),'--dump-dom',pathToFileURL(html).href],
    {windowsHide:true,encoding:'utf8',timeout:30000});
const bytes=Buffer.from(result.stdout.match(/data:image\/webp;base64,([^<]+)/)[1],'base64');
const meta=[['lightmap.webp',bytes],['object.3ds',model]].map(([name,data])=>{
    fs.writeFileSync(base+name,data);
    return {name,size:data.length,md5:createHash('md5').update(data).digest('hex')};
});
fs.writeFileSync(base+'meta.info',JSON.stringify(meta,null,2)+'\n');
console.log(meta);
