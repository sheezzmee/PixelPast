import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';

const executable=process.argv[2]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
try {fs.accessSync(executable,fs.constants.X_OK);}
catch(error) {throw new Error('Browser executable is not accessible: '+executable,{cause:error});}
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'pixelpast-'));
const ext = path.join(temp,'extension');
const dev=process.env.PIXELPAST_DEV==='1';
const version=JSON.parse(fs.readFileSync('package.json')).version;
fs.cpSync(dev?'dist/developer':'dist/'+version,ext,{recursive:true});
const config = JSON.parse(fs.readFileSync(ext+'/manifest.json'));
for (const item of [...config.content_scripts,...config.web_accessible_resources])
    item.matches=['http://127.0.0.1/*'];
fs.writeFileSync(ext+'/manifest.json',JSON.stringify(config));
if(!dev) for (const name of ['main.js','bridge.js','popup.html','popup.js']) {
    assert.doesNotMatch(fs.readFileSync(ext+'/'+name,'utf8'),/inspector|pixelpast:inspect|инспектор|loadVulcan|s\.eu\.tankionline/i);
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
    if(switches.length!==8 || doc.querySelectorAll('section input').length!==${fixtures.length}) throw Error('Menu');
    switches[2].click();
    if(!doc.querySelector('section input').disabled || menu.contentWindow.saved.turrets!==false) throw Error('Turret settings');
    switches[2].click();
    if(doc.querySelector('section input').disabled) throw Error('Restore turrets');
    switches[7].click();
    if(menu.contentWindow.saved.flashUI!==false) throw Error('Flash settings');
    menu.remove();
    const app=document.createElement('div');
    app.id='app-root';
    app.innerHTML='<div class="ProBattlesComponentStyle-mainContainer"><div></div><div><div class="ProBattlesComponentStyle-battlesContainer"><table class="ProBattlesComponentStyle-table"></table></div></div><div></div></div><div class="ChatComponentStyle-chatWindow"></div>';
    document.body.append(app);
    if(getComputedStyle(app.firstChild).display!=='grid' ||
        app.lastChild.getBoundingClientRect().right>app.firstChild.getBoundingClientRect().left) throw Error('Flash lobby');
    const info=app.firstChild.lastChild;
    info.innerHTML='<div class="BattleInfoComponentStyle-blockCard"></div><table class="UsersTableStyle-containerBattleListCommands"><tbody class="UsersTableStyle-scrollCommandTable"><tr class="UsersTableStyle-row"><td class="UsersTableStyle-cellName UsersTableStyle-rowBattle">A</td><td class="UsersTableStyle-cellName UsersTableStyle-rowBattle">B</td></tr></tbody></table>';
    const [red,blue]=info.querySelectorAll('td');
    if(getComputedStyle(red).backgroundColor!=='rgb(120, 31, 9)' ||
       getComputedStyle(blue).backgroundColor!=='rgb(16, 69, 126)' ||
       red.getBoundingClientRect().right>blue.getBoundingClientRect().left) throw Error('Team columns');
    app.innerHTML='<div class="LobbyLoaderComponentStyle-container"></div><div class="BattleAutoPauseComponentStyle-timerContainer"></div>';
    if(getComputedStyle(app.firstChild,'::after').animationName!=='pp-round' ||
        getComputedStyle(app.lastChild).minWidth!=='315px') throw Error('Flash loader/pause');
    app.innerHTML='<div style="position:relative;overflow:hidden;width:330px;height:370px"><div class="MainScreenComponentStyle-containerForMenuGradient" style="position:absolute;width:280px;top:15px"><div><div class="MainScreenComponentStyle-buttonPlay">Play</div></div><div class="MainScreenComponentStyle-blockMainMenu" style="height:576px"><ul style="width:360px"><li class="PrimaryMenuItemComponentStyle-menuItemContainer" style="min-height:60px;width:360px">Garage</li></ul></div></div></div>';
    for(const control of app.querySelectorAll('.MainScreenComponentStyle-buttonPlay,li')){
        const box=control.getBoundingClientRect();
        const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
        if(!box.width || !box.height || !control.contains(hit)) throw Error('Home menu inaccessible');
    }
    const panel=app.querySelector('.MainScreenComponentStyle-blockMainMenu').getBoundingClientRect();
    const button=app.querySelector('li').getBoundingClientRect();
    if(button.right>panel.right-5 || panel.height>50 || button.height!==36) throw Error('Home menu overflow');
    app.remove();
    const marker=document.createElement('script');
    marker.type='application/json';
    marker.src='/main.unknown.js';
    document.head.append(marker);
    const push=Array.prototype.push;
    const map=()=>window.dispatchEvent(new CustomEvent('pixelpast:stats',{detail:'123'}));
    map();
    if(Array.prototype.push!==push) throw Error('Unsupported client');
    marker.src='/main.3c2ed6ee.js';
    map();
    const children=[];
    function node(fields) {
        const part={x:3,y:4,p4e(){return this.x},q4e(){return this.y},
            o4q(x){this.x=x},p4q(y){this.y=y}};
        const item={...part,...fields,part,h29:()=>40,g29:()=>40,b3l:()=>true,
            m4q(){return 42},b3m(fn){fn(this);fn(part)}};
        children.push(item);
        item.q35_1={r35_1:{c2a_1:children}};
        return item;
    }
    const slot=node({});
    const items=node({i12d_1:1,j12d_1:1,h12d_1:true,
        l12d_1:{t(){let ready=true;return {u:()=>ready,v(){ready=false;return slot}}}}});
    const fund=node({t122_1:1,a123_1:1,u122_1:1});
    const chat=node({f1gv_1:1,z1gv_1:1,i1gv_1:1});
    const log=node({z11q_1:1,k11r_1:1,w11r_1:1});
    for(const n of [items,fund,chat,log]) {
        if(n.m4q({h29:()=>1600,g29:()=>900})!==42) throw Error('Layout result');
    }
    if(slot.x!==10 || slot.part.y!==850 || fund.x!==1404 || chat.x!==10 ||
        log.y!==42 || Array.prototype.push!==push) throw Error('HUD layout');
    marker.remove();
    let renders=0,workers=0;
    const OriginalWorker=window.Worker;
    window.Worker=class extends OriginalWorker {constructor(...args){super(...args);workers++}};
    const requests=async()=>Number(await (await fetch('/count')).text());
    const encode=OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob=function(...args){renders++;return encode.apply(this,args)};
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
    const cleared=new Promise(resolve=>window.addEventListener('pixelpast:cleared',e=>resolve(e.detail),{once:true}));
    window.dispatchEvent(new Event('pixelpast:clear'));
    if(!await cleared) throw Error('Clear failed');
    window.Worker=undefined;
    await fetch(url+'atlas.webp');
    if(renders!==1 || await requests()!==3) throw Error('Fallback after clear');
    const packed=await (await fetch(url+'atlas.ktx')).arrayBuffer();
    if(packed.byteLength!==4164 || new Uint8Array(packed,68+40*33,4).join(',')==='255,0,255,255') throw Error('KTX');
    const ok=pixel(10)!=='255,0,255,255' && pixel(25)==='255,0,255,255';
    document.body.textContent=[ok?'PASSED':'FAILED',pixel(10),pixel(25)].join(' ');
} catch(error) { document.body.textContent=String(error); }
await fetch("/done",{method:"POST",body:document.body.textContent});</script>`;
let hold,atlasRequests=0,result='';
const server=http.createServer((req,res)=>{
    if(req.url==='/hold') { hold=res; setTimeout(()=>res.end(),20000).unref(); return; }
    if(req.url==='/done') {req.on('data',b=>result+=b);req.on('end',()=>{hold?.end();res.end()});return;}
    if(req.url==='/') return res.end(page);
    if(req.url==='/popup.html') {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(fs.readFileSync(ext+'/popup.html','utf8').replace('<script src=',
            '<script>window.saved={};chrome.storage={local:{get:async()=>saved,set:async values=>Object.assign(saved,values)}};chrome.runtime={getManifest:()=>({version:'+JSON.stringify(version)+'})}</script><script src='));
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
function cleanup() {
    server.close();
    try {fs.rmSync(temp,{recursive:true,force:true,maxRetries:8})}
    catch(error) {console.warn(error.message);}
}
server.on('error',error=>{
    console.error(error.message);
    cleanup();
    process.exitCode=1;
});
server.listen(0,'127.0.0.1',()=>{
    const browser=spawn(executable,
        ['--headless=new','--window-size=1600,960','--no-first-run','--disable-gpu','--disable-background-networking','--disable-sync','--user-data-dir='+temp+'/profile',
        '--load-extension='+ext,'--dump-dom',
        'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:30000});
    let output='', launchError;
    browser.stdout.on('data',data=>{if(output.length<10000) output+=data;});
    browser.stderr.on('data',data=>{console.error(String(data).slice(0,300));});
    browser.on('error',error=>{launchError=error;});
    browser.on('close',async(code,signal)=>{
        try {
            if(launchError) throw launchError;
            if(code!==0 || signal) throw Error('Browser exited: '+code+' '+(signal??''));
            for(let i=0;!result&&i<100;i++) await new Promise(resolve=>setTimeout(resolve,150));
            if(!result) console.log(output.slice(0,300));
            console.log('Result',result,atlasRequests);
            assert.match(result,/^PASSED/);
        } catch(error) {console.error(error.message);process.exitCode=1;}
        finally {cleanup();}
    });
});
