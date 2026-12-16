import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';

const temp = fs.mkdtempSync(path.join(os.tmpdir(),'pixelpast-'));
const ext = path.join(temp,'extension');
fs.cpSync('extension',ext,{recursive:true});
const config = JSON.parse(fs.readFileSync(ext+'/manifest.json'));
for (const item of [...config.content_scripts,...config.web_accessible_resources])
    item.matches=['http://127.0.0.1/*'];
fs.writeFileSync(ext+'/manifest.json',JSON.stringify(config));
// Allow local media fixtures only in the temporary copy.
const main=ext+'/main.js';
fs.writeFileSync(main,fs.readFileSync(main,'utf8').replace('const url=new URL(input?.url??input,base);',
    "const url=new URL(input?.url??input,base); if(url.origin===location.origin) { const item=resourceKey(url,base); return item && {...item,meta:new URL('meta.info',url).href}; }"));
// Drive the same storage setting as the popup in the temporary test profile.
fs.appendFileSync(ext+'/bridge.js', "\nwindow.addEventListener('test-inspector',e=>chrome.storage.local.set({inspector:e.detail}));");
const fixtures=['turrets','hulls'].flatMap(type=>fs.readdirSync('resources/'+type,{withFileTypes:true})
    .filter(entry=>entry.isDirectory()).map(entry=>type+'/'+entry.name)).map(dir=>{
    const root='resources/'+dir+'/';
    const id=BigInt(JSON.parse(fs.readFileSync(root+'meta.json')).id);
    const prefix=[id>>32n,id>>16n&65535n,id>>8n&255n,id&255n].map(n=>n.toString(8)).join('/');
    return [prefix,fs.statSync(ext+'/'+root+'object.a3d').size];
});
const page = `<!doctype html><meta charset="utf-8"><body><img src="/hold">Waiting<script type="module">
try {
    if (${process.env.PIXELPAST_CDN_TEST==='1'}) {
        const vulcan='https://s.eu.tankionline.com/622/107753/242/303/31656243506460/';
        const meta=await (await fetch(vulcan+'meta.info')).json();
        const model=await (await fetch(vulcan+'object.a3d')).arrayBuffer();
        if(model.byteLength!==12588 || !meta.some(x=>x.md5==='53c78ce96325437c190c59ed588b61c7'))
            throw Error('Vulcan CDN substitution');
    }
    for (const [prefix,size] of ${JSON.stringify(fixtures)}) {
        const url='/'+prefix+'/123/';
        const info=await (await fetch(url+'meta.info')).json();
        if (!info.some(item=>item.name==='object.a3d' && item.size===size)) throw Error(prefix);
        const model=await fetch(url+'object.a3d');
        if (!(await fetch(url+'lightmap.webp')).ok) throw Error(prefix);
        if ((await model.arrayBuffer()).byteLength!==size) throw Error(prefix);
    }
    const toggle=async detail=>{
        window.dispatchEvent(new CustomEvent('test-inspector',{detail}));
        for(let i=0;i<80;i++) {
            if(Boolean(document.querySelector('#pixelpast-inspector'))===detail) return;
            await new Promise(resolve=>setTimeout(resolve,30));
        }
        throw Error('Inspector toggle');
    };
    await toggle(true);
    const inspector=document.querySelector('#pixelpast-inspector').shadowRoot;
    const shaft='https://s.eu.tankionline.com/622/21305/321/374/31656243507077/';
    const info=await (await fetch(shaft+'meta.info')).json();
    const modelInfo=info.find(item=>item.name==='object.a3d');
    const bytes=await (await fetch(shaft+'object.a3d')).arrayBuffer();
    if (new DataView(bytes).getUint32(0)!==0x41334400 || bytes.byteLength!==modelInfo.size ||
        info.some(item=>item.name==='object.3ds')) throw Error('Shaft A3D');
    if (!(await fetch(shaft+'lightmap.webp')).ok) throw Error('Shaft lightmap');
    const waitFor=async fn=>{
        for(let i=0;i<80;i++) {
            if(fn()) return;
            await new Promise(resolve=>setTimeout(resolve,30));
        }
        throw Error('Inspector timeout '+inspector.textContent.slice(-200));
    };
    await waitFor(()=>inspector.querySelector('canvas'));
    if(!inspector.querySelector('section').textContent.includes('Шафт')) throw Error('Name '+inspector.querySelector('section').textContent);
    const picker=inspector.querySelector('main select');
    picker.value='lightmap.webp';
    picker.dispatchEvent(new Event('change'));
    await waitFor(()=>inspector.querySelector('canvas.texture')?.width);
    const link=inspector.querySelector('footer input');
    if(link.value!==shaft+'meta.info') throw Error('Link');
    let copied='';
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copied=text}}});
    inspector.querySelector('footer button').click();
    if(copied!==link.value) throw Error('Copy');
    const query=inspector.querySelector('nav input');
    query.value='no-match';
    query.dispatchEvent(new Event('input'));
    if(inspector.querySelector('section button')) throw Error('Filter');
    query.value='';
    query.dispatchEvent(new Event('input'));
    inspector.querySelector('header button').click();
    await waitFor(()=>!inspector.querySelector('section button'));
    const media='/0/2/3/4/7/';
    await (await fetch(media+'meta.info')).json();
    const filter=inspector.querySelector('nav select');
    const selectType=value=>{filter.value=value;filter.dispatchEvent(new Event('change'))};
    selectType('Текстуры');
    await waitFor(()=>inspector.querySelector('section button'));
    inspector.querySelector('section button').click();
    await waitFor(()=>inspector.querySelector('canvas.texture')?.width);
    selectType('Звуки');
    inspector.querySelector('section button').click();
    await waitFor(()=>inspector.querySelector('audio')?.duration>0);
    const player=inspector.querySelector('audio');
    if(!player.paused || !player.controls) throw Error('Audio controls');
    player.muted=true;
    await player.play();
    await waitFor(()=>player.currentTime>0);
    await toggle(false);
    if(!player.paused) throw Error('Audio cleanup');
    if(document.querySelector('#pixelpast-inspector')) throw Error('Disable');
    let renders=0;
    const encode=OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob=function(...args){renders++;return encode.apply(this,args)};
    const url='/0/1/2/3/4/';
    await fetch(url+'map.bin');
    const blob=await (await fetch(url+'atlas.webp')).blob();
    const ctx=new OffscreenCanvas(32,32).getContext('2d');
    ctx.drawImage(await createImageBitmap(blob),0,0);
    const pixel=x=>ctx.getImageData(x,10,1,1).data.join(',');
    await fetch(url+'atlas.webp');
    if(renders!==1) throw Error('Repeated atlas rendered '+renders+' times');
    const changed='/0/1/2/3/5/';
    await fetch(changed+'map.bin');
    await fetch(changed+'atlas.webp');
    if(renders!==2) throw Error('Stale atlas');
    const ok=pixel(10)!=='255,0,255,255' && pixel(25)==='255,0,255,255';
    document.body.textContent=[ok?'PASSED':'FAILED',pixel(10),pixel(25)].join(' ');
} catch(error) { document.body.textContent=String(error); }
await fetch("/done");</script>`;
let hold;
const server=http.createServer((req,res)=>{
    if(req.url==='/hold') { hold=res; setTimeout(()=>res.end(),20000).unref(); return; }
    if(req.url==='/done') {hold?.end();return res.end();}
    if(req.url==='/') return res.end(page);
    if(req.url==='/0/2/3/4/7/meta.info') return res.end(JSON.stringify([{name:'image.webp'},{name:'sound.wav'}]));
    if(req.url==='/0/2/3/4/7/image.webp') return res.end(fs.readFileSync('resources/turrets/shaft/lightmap.webp'));
    if(req.url==='/0/2/3/4/7/sound.wav') {
        const wav=Buffer.alloc(8044,128);
        Buffer.from('52494646641f000057415645666d74201000000001000100401f0000401f00000100080064617461401f0000','hex').copy(wav);
        return res.end(wav);
    }
    if(req.url.endsWith('map.bin')) return res.end(Buffer.concat([
        Buffer.from('000000200561746c6173000000000100000010','hex'),
        Buffer.from('\x09Promotion\x06shit_0'),
        Buffer.from('00000010000000000000000000000020','hex')
    ]));
    if(req.url.endsWith('atlas.webp')) return res.end(fs.readFileSync(temp+'/sample.png'));
    res.writeHead(404).end();
});
import {deflateSync,crc32} from 'node:zlib';
function chunk(type,data) {
    const header=Buffer.alloc(8),tail=Buffer.alloc(4);
    header.writeUInt32BE(data.length);header.write(type,4);
    tail.writeUInt32BE(crc32(data,crc32(header.subarray(4))));
    return Buffer.concat([header,data,tail]);
}
const rows=Buffer.from(('00'+'ff00ffff'.repeat(32)).repeat(32),'hex');
fs.writeFileSync(temp+'/sample.png',Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from('00000020000000200806000000','hex')),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
server.listen(0,'127.0.0.1',()=>{
    const browser=spawn(process.argv[2]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ['--headless=new','--autoplay-policy=no-user-gesture-required','--no-first-run','--disable-sync','--user-data-dir='+temp+'/profile',
        '--load-extension='+ext,'--dump-dom',
        'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:30000});
    let output='';
    browser.stdout.on('data',data=>output+=data);
    browser.stderr.on('data',data=>{if(/extension|manifest/i.test(data)) console.error(String(data).slice(0,300))});
    browser.on('close',()=>{
        server.close();
        console.log(output.slice(0,300));
        fs.rmSync(temp,{recursive:true,force:true,maxRetries:5});
        assert.match(output,/<body>PASSED/);
    });
});
