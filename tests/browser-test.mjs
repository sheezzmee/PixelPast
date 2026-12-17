import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';

const temp = fs.mkdtempSync(path.join(os.tmpdir(),'pixelpast-'));
const ext = path.join(temp,'extension');
const dev=process.env.PIXELPAST_DEV==='1';
fs.cpSync(dev?'dist/developer-2.6.1':'dist/2.6.1',ext,{recursive:true});
// Route the cache through the loopback fixture in the temporary copy only.
const bundle=ext+'/main.js';
fs.writeFileSync(bundle,fs.readFileSync(bundle,'utf8').replace('.test(url.origin) ||','.test(url.origin) && url.hostname!=="127.0.0.1" ||'));
// Delay only two keys in the disposable Developer copy. The real database
// still determines whether each timed-out read hits or misses.
if(dev) fs.writeFileSync(bundle,fs.readFileSync(bundle,'utf8').replace(
    'const lookup=lookupAsset(key);',
    "const lookup=lookupAsset(key).then(item=>key.includes('/late-')?new Promise(r=>setTimeout(()=>r(item),800)):item);"
));
const config = JSON.parse(fs.readFileSync(ext+'/manifest.json'));
for (const item of [...config.content_scripts,...config.web_accessible_resources])
    item.matches=['http://127.0.0.1/*'];
fs.writeFileSync(ext+'/manifest.json',JSON.stringify(config));
if(!dev) for (const name of ['main.js','bridge.js','popup.html','popup.js']) {
    assert.doesNotMatch(fs.readFileSync(ext+'/'+name,'utf8'),/profiler|Скопировать отчёт|inspector|pixelpast:inspect|инспектор|loadVulcan|s\.eu\.tankionline/i);
}
const catalog=JSON.parse(fs.readFileSync('resources/catalog.json'));
const fixtures=['turrets','hulls'].flatMap(type=>Object.keys(catalog[type]).map(name=>type+'/'+name)).map(dir=>{
    const root='resources/'+dir+'/';
    const [type,name]=dir.split('/');
    const id=BigInt(catalog[type][name].ids[0]);
    const prefix=[id>>32n,id>>16n&65535n,id>>8n&255n,id&255n].map(n=>n.toString(8)).join('/');
    return [prefix,fs.statSync(ext+'/'+root+'object.a3d').size];
});
assert.ok(fixtures.length>=19);
const page = `<!doctype html><meta charset="utf-8"><body><img src="/hold">Waiting<script type="module">
try {
    if(${dev}) {
        const toggle=()=>window.dispatchEvent(new KeyboardEvent('keydown',{altKey:true,code:'KeyI'}));
        toggle();
        if(!document.getElementById('pixelpast-inspector')) throw Error('Inspector unavailable');
        toggle();
        if(document.getElementById('pixelpast-inspector')) throw Error('Inspector still open');
    }
    for (const [prefix,size] of ${JSON.stringify(fixtures)}) {
        const url='/'+prefix+'/123/';
        const info=await (await fetch(url+'meta.info')).json();
        if (!info.some(item=>item.name==='object.a3d' && item.size===size)) throw Error(prefix);
        const model=await fetch(url+'object.a3d');
        if (!(await fetch(url+'lightmap.webp')).ok) throw Error(prefix);
        if ((await model.arrayBuffer()).byteLength!==size) throw Error(prefix);
    }
    const menu=document.createElement('iframe');
    menu.src='/popup.html';
    const ready=new Promise(resolve=>menu.onload=resolve);
    document.body.append(menu);
    await ready;
    const doc=menu.contentDocument;
    for(let i=0;i<50 && !doc.querySelector('section input');i++)
        await new Promise(resolve=>setTimeout(resolve,30));
    const switches=doc.querySelectorAll('[role=switch]');
    if(switches.length!==7 || doc.querySelectorAll('section input').length!==${fixtures.length}) throw Error('Menu');
    switches[2].click();
    if(!doc.querySelector('section input').disabled || menu.contentWindow.saved.turrets!==false) throw Error('Turret settings');
    switches[2].click();
    if(doc.querySelector('section input').disabled) throw Error('Restore turrets');
    menu.remove();
    let renders=0,workers=0;
    const OriginalWorker=window.Worker;
    window.Worker=class extends OriginalWorker {constructor(...args){super(...args);workers++}};
    const requests=async()=>Number(await (await fetch('/count')).text());
    const encode=OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob=function(...args){renders++;return encode.apply(this,args)};
    const asset=async (version,options)=> {
        const path='/0/1/2/3/'+version+'/sound.ogg';
        const response=await fetch(path,options);
        if(response.url!==location.origin+path) throw Error('Asset URL');
        return response.text();
    };
    const burst=await Promise.all(Array.from({length:16},()=>asset(4)));
    if(burst.some(value=>value!=='1') || await asset(4)!=='1') throw Error('Repeated download');
    const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('PixelPast-resources');
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    });
    const seed=db.transaction('files','readwrite');
    for(let i=0;i<32;i++) {
        const key=location.origin+'/0/1/2/3/7/test'+i+'.bin'+String.fromCharCode(10)+'*/*';
        if(i===0) seed.objectStore('files').put({bytes:new TextEncoder().encode('ok').buffer,size:2,time:Date.now(),headers:[]},'fast:'+key);
        else seed.objectStore('files').put({blob:new Blob(['ok']),size:2,time:Date.now(),headers:[]},key);
    }
    const lateURL='/0/1/2/3/7/late-hit.bin';
    seed.objectStore('files').put({blob:new Blob(['ok']),size:2,time:Date.now(),headers:[]},
        location.origin+lateURL+String.fromCharCode(10)+'*/*');
    await new Promise((resolve,reject)=>{seed.oncomplete=resolve;seed.onabort=reject});
    const stored=key=>new Promise((resolve,reject)=>{
        const req=db.transaction('files').objectStore('files').getKey(location.origin+key+String.fromCharCode(10)+'*/*');
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    });
    const assetPath='/0/1/2/3/4/sound.ogg';
    for(let i=0;i<100 && !await stored(assetPath);i++) await new Promise(r=>setTimeout(r,20));
    if(!await stored(assetPath)) throw Error('Deferred write missing');
    const files=await Promise.all(Array.from({length:32},(_,i)=>fetch('/0/1/2/3/7/test'+i+'.bin').then(r=>r.text())));
    if(files.some(value=>value!=='ok')) throw Error('Batched IDB read '+JSON.stringify(files));
    if(${dev}) {
        const late=await Promise.all([lateURL,lateURL.replace('hit','miss')].map(u=>fetch(u).then(r=>r.text())));
        if(late.some(value=>value!=='server')) throw Error('Timeout fallback');
    }
    const next=document.createElement('iframe');
    next.src='/second';
    const reopened=new Promise(resolve=>{
        window.addEventListener('message',function receive(event) {
            if(event.source!==next.contentWindow) return;
            window.removeEventListener('message',receive);
            resolve(event.data);
        });
    });
    document.body.append(next);
    if(await reopened!=='1') throw Error('IndexedDB miss in new document');
    next.remove();
    if(await asset(5)!=='2' || await asset(4,{headers:{Range:'bytes=0-1'}})!=='3') throw Error('Version or Range');
    if(await asset(4)!=='1') throw Error('Original overwritten');
    const url='/0/1/2/3/4/';
    await fetch(url+'map.bin');
    const blob=await (await fetch(url+'atlas.webp')).blob();
    const ctx=new OffscreenCanvas(32,32).getContext('2d');
    ctx.drawImage(await createImageBitmap(blob),0,0);
    const pixel=x=>ctx.getImageData(x,10,1,1).data.join(',');
    await fetch(url+'atlas.webp');
    if(renders!==0 || workers!==1 || await requests()!==1) throw Error('Cache/worker: '+[renders,workers,await requests()]);
    const changed='/0/1/2/3/5/';
    await fetch(changed+'map.bin');
    await fetch(changed+'atlas.webp');
    if(workers!==2 || await requests()!==2) throw Error('Stale atlas');
    await Promise.all(['one','two','three'].map(file=>fetch(url+file+'.bin').then(r=>r.text())));
    if(await (await fetch(url+'one.bin')).text()!=='ok') throw Error('Pending file unavailable');
    if(await stored(url+'one.bin')) throw Error('Unexpected write during map priority');
    for(let i=0;i<150 && !await stored(url+'three.bin');i++) await new Promise(r=>setTimeout(r,100));
    for(const file of ['one','two','three']) if(!await stored(url+file+'.bin')) throw Error('Missing queued file');
    db.close();
    const cleared=new Promise(resolve=>window.addEventListener('pixelpast:cleared',e=>resolve(e.detail),{once:true}));
    window.dispatchEvent(new Event('pixelpast:clear'));
    if(!await cleared) throw Error('Clear failed');
    if(await asset(4)!=='4') throw Error('Asset clear');
    window.Worker=undefined;
    await fetch(url+'atlas.webp');
    if(renders!==1 || await requests()!==3) throw Error('Fallback after clear');
    const packed=await (await fetch(url+'atlas.ktx')).arrayBuffer();
    if(packed.byteLength!==4164 || new Uint8Array(packed,68+40*33,4).join(',')==='255,0,255,255') throw Error('KTX');
    if(${dev}) {
        window.dispatchEvent(new KeyboardEvent('keydown',{altKey:true,code:'KeyI'}));
        const panel=document.getElementById('pixelpast-inspector').shadowRoot;
        const copy=[...panel.querySelectorAll('button')].find(b=>b.textContent==='Скопировать отчёт');
        let report='';
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{report=text}}});
        copy.click();
        await Promise.resolve();
        for(const label of ['IDB · найдено после таймаута','IDB · нет после таймаута','профиль 4','Пушки · SHA-256','Корпуса · чтение','Припасы · чтение','Гараж · чтение','IDB · пакет записи','вытеснено','Атлас · RAM','IDB · ArrayBuffer','IDB · Blob','макс. ключей в транзакции 32','RAM · попадание','Запросы · объединено','IDB · попадание','IDB · промах','Обход · Range','Атлас · кэш','Атлас · worker','Модель · чтение','С последнего запроса map.bin'])
            if(!report.includes(label)) throw Error('Missing '+label+' '+report);
        if(report.includes('127.0.0.1') || report.includes('sound.ogg') || report.includes('http:')) throw Error('URL in report');
        navigator.clipboard.writeText=async()=>{throw Error('Denied')};
        copy.click();
        await Promise.resolve();
        if(panel.querySelector('textarea').hidden) throw Error('Manual copy');
    }
    const bench=${process.env.PIXELPAST_BENCH==='1'}?JSON.stringify(await (await import('/storage-bench.js')).storageBench()):'';
    const ok=pixel(10)!=='255,0,255,255' && pixel(25)==='255,0,255,255';
    document.body.textContent=[ok?'PASSED':'FAILED',pixel(10),pixel(25),bench].join(' ');
} catch(error) { document.body.textContent=String(error); }
await fetch("/done",{method:"POST",body:document.body.textContent});</script>`;
let downloads=0,queuedRequests=0;
let hold,atlasRequests=0,result='';
const server=http.createServer((req,res)=>{
    if(req.url==='/storage-bench.js') {
        res.setHeader('content-type','text/javascript');
        return res.end(fs.readFileSync('tests/storage-bench.js'));
    }
    if(req.url==='/hold') { hold=res; setTimeout(()=>res.end(),60000).unref(); return; }
    if(req.url==='/done') {req.on('data',b=>result+=b);req.on('end',()=>{hold?.end();res.end()});return;}
    if(req.url==='/') return res.end(page);
    if(req.url==='/popup.html') {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(fs.readFileSync(ext+'/popup.html','utf8').replace('<script src=',
            '<script>window.saved={};chrome.storage={local:{get:async()=>saved,set:async values=>Object.assign(saved,values)}};chrome.runtime={getManifest:()=>({version:"2.6.1"})}</script><script src='));
    }
    if(['/popup.js','/labels.js'].includes(req.url)) {
        res.setHeader('Content-Type','text/javascript');
        return res.end(fs.readFileSync(ext+req.url));
    }
    if(req.url.endsWith('map.bin')) return res.end(Buffer.concat([
        Buffer.from('000000200561746c6173000000000100000010','hex'),
        Buffer.from('\x09Promotion\x06shit_0'),
        Buffer.from('00000010000000000000000000000020','hex')
    ]));
    if(req.url.endsWith('atlas.ktx')) {
        const header=Buffer.alloc(68);
        [0x58544bab,0xbb313120,0x0a1a0a0d,0x04030201,0x1401,1,0x1908,0x8058,0x1908,32,32,0,0,1,1,0,4096]
            .forEach((value,i)=>header.writeUInt32LE(value,4*i));
        return res.end(Buffer.concat([header,Buffer.from('ff00ffff'.repeat(1024),'hex')]));
    }
    if(req.url.endsWith('/sound.ogg')) return res.end(String(++downloads));
    if(req.url==='/second') {
        res.setHeader('content-type','text/html');
        return res.end('<script type="module">parent.postMessage(await (await fetch("/0/1/2/3/4/sound.ogg")).text(),location.origin)</script>');
    }
    if(/(one|two|three)[.]bin$/.test(req.url)) {queuedRequests++;return res.end('ok')}
    if(req.url.includes('/late-')) return res.end('server');
    if(req.url==='/count') return res.end(String(atlasRequests));
    if(req.url.endsWith('atlas.webp')) {atlasRequests++;return res.end(fs.readFileSync(temp+'/sample.png'))}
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
        ['--headless=new','--no-first-run','--disable-gpu','--disable-background-networking','--disable-sync','--user-data-dir='+temp+'/profile',
        '--load-extension='+ext,'--dump-dom',
        'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:75000});
    let output='';
    browser.stdout.on('data',data=>output+=data);
    browser.stderr.on('data',data=>{console.error(String(data).slice(0,300))});
    browser.on('close',async(code,signal)=>{
        for(let i=0;!result&&i<100;i++) await new Promise(resolve=>setTimeout(resolve,150));
        console.log('Edge exit',code,signal);
        server.close();
        if(!result) console.log(output.slice(0,300));
        try {fs.rmSync(temp,{recursive:true,force:true,maxRetries:8})} catch(error){console.warn(error.message)}
        console.log('Result',result,atlasRequests);assert.match(result,/^PASSED/);assert.equal(queuedRequests,3);
    });
});
