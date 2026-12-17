import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import manifest from '../tools/manifest.cjs';
import {describeTank,matchTank,recognize} from '../src/tanks/recognize.js';
import Resources from '../src/core/resources.js';
import {planAtlas} from '../src/maps/atlas.js';
import {atlasKey} from '../src/maps/cache.js';

const rules=manifest(),materials=manifest.materials();
const dir='dist/2.6.1/';
const read=path=>Uint8Array.from(fs.readFileSync(dir+decodeURIComponent(path))).buffer;
const profiles=[];
for(const type of ['hulls','turrets']) for(const [name,entry] of Object.entries(manifest.catalog[type])) {
    const path='resources/'+type+'/'+name+'/';
    const group={'object.a3d':path+'object.a3d','meta.info':path+'a3d.info','lightmap.webp':path+'lightmap.webp'};
    for(const id of entry.ids) rules[id]=group;
    const profile=describeTank(read(group['object.a3d']));
    profiles.push({...profile,id:entry.ids[0],aliases:[name]});
    for(const part of JSON.parse(fs.readFileSync(dir+group['meta.info']))) {
        const bytes=read(group[part.name]);
        assert.equal(bytes.byteLength,part.size);
        assert.equal(createHash('md5').update(new Uint8Array(bytes)).digest('hex'),part.md5);
    }
}
materials.profiles=profiles;
for(const item of profiles) assert.equal(matchTank(item,profiles),item.id);
const shaft=profiles.find(p=>p.aliases.includes('shaft'));
assert.equal(matchTank({...shaft,signature:'changed',names:['shaft_hd.psd']},profiles),shaft.id);
assert.equal(matchTank({...shaft,names:['twins']},profiles),null);
assert.equal(matchTank({...shaft,signature:'changed',names:[]},profiles),null);
const unknown='https://s.eu.tankionline.com/0/0/0/1/5/';
const originalModel=read(rules[shaft.id]['object.a3d']);
const metadata=()=>Object.defineProperty(Response.json([{name:'object.a3d',size:originalModel.byteLength},{name:'lightmap.webp'}]),'url',{value:unknown+'meta.info'});
const invalid=originalModel.slice(0);
new DataView(invalid).setUint32(4,99,true);
assert.equal(await recognize(metadata(),profiles,async()=>new Response(invalid)),undefined);
function client(off=[],native=async()=>new Response('native')) {
    const page={fetch:native,Response,document:{baseURI:unknown}};
    new Resources(page,rules,materials,async path=>read(path),'test',Promise.resolve(new Set(off)));
    return page;
}
const game=client([],async input=>String(input).endsWith('meta.info')?metadata():new Response(originalModel));
const [meta,texture]=await Promise.all(['meta.info','lightmap.webp'].map(file=>game.fetch(unknown+file)));
assert.deepEqual(await meta.json(),JSON.parse(fs.readFileSync(dir+rules[shaft.id]['meta.info'])));
assert.deepEqual(await texture.arrayBuffer(),read(rules[shaft.id]['lightmap.webp']));
const url=(id,file)=>{
    const n=BigInt(id);
    return '/'+[n>>32n,n>>16n&65535n,n>>8n&255n,n&255n].map(x=>x.toString(8)).join('/')+'/5/'+file;
};
for(const [id,group] of Object.entries(rules)) {
    const [file]=Object.keys(group);
    const category=group[file].split('/')[1];
    assert.equal(await (await client([category]).fetch(url(id,file))).text(),'native');
}
for(const [option,file] of [['maps','map.bin'],['maps','atlas.webp'],['buildings','library.json']])
    assert.equal(await (await client([option]).fetch(unknown+file)).text(),'native');
const slots=Array.from({length:4096},(_,i)=>({x:i%64*16,y:Math.floor(i/64)*16,w:12,h:12,key:'Land Tiles/asp_1'}));
const plan=planAtlas({width:1024,height:1024,padding:12,rects:slots},materials.images,new Set(),new Map());
assert.equal(plan.length,4096);
assert.equal(plan[100].margin,2);
assert.notEqual(await atlasKey('v1',[1]),await atlasKey('v2',[1]));
assert.notEqual(await atlasKey('v1',[1]),await atlasKey('v1',[2]));
console.log('Catalog, metadata, model recognition, fallback, settings and dense atlas checks passed');

import {category, seasonal, atlasVariants} from '../src/maps/preferences.js';
import vm from 'node:vm';
assert.equal(category('Land Tiles Winter/asp_1'),'roads');
assert.equal(category('Land Tiles/grass'),'ground');
assert.equal(category('Trees/tree01'),'plants');
assert.equal(category('City Buildings/smhouse4'),'structures');
assert.equal(seasonal('Trees/tree01',new Set(['season:winter'])),'Trees Winter/tree01');
assert.equal(seasonal('Trees Winter/tree01',new Set(['season:summer'])),'Trees/tree01');
const variants=['atlas-astc.ktx','atlas.webp','atlas1-etc1.ktx','map.bin'].map(name=>({name}));
assert.deepEqual(atlasVariants(variants),variants.slice(1));
for(const off of [[],['map:1'],['maps']]) {
    const test=client(off,async()=>Response.json(variants));
    assert.deepEqual(await (await test.fetch(unknown+'meta.info')).json(),off.length?variants:variants.slice(1));
}
let alarm,badge,tag;
const noop={addListener(){}};
vm.runInNewContext(fs.readFileSync(dir+'update.js','utf8'),{
    AbortSignal,fetch:async()=>Response.json({tag_name:tag}),
    chrome:{runtime:{getManifest:()=>({version:'2.6.1'}),onInstalled:noop,onStartup:noop},
        storage:{local:{set(){}}},alarms:{onAlarm:{addListener:fn=>alarm=fn}},
        action:{setBadgeText:({text})=>badge=text,setTitle(){}}}
});
for(const version of ['v2.10.0','v2.6.1','v2.3.8','v3.0.0-beta']) {
    tag=version;
    await alarm({name:'release'});
    assert.equal(badge,tag==='v2.10.0'?'NEW':'');
}
console.log('Map preferences, KTX alternatives and release checks passed');

import {assetKey} from '../src/core/asset-cache.js';
const cdn='https://s.eu.tankionline.com/622/21305/321/374/31656243507077/';
for(const file of ['meta.info','map.bin','object.a3d','atlas.webp','atlas-etc1.ktx','sound.ogg','library.json']) {
    assert.ok(assetKey(new Request(cdn+file)));
}
for(const option of [{headers:{Authorization:'test'}},{headers:{range:'bytes=0-5'}},
    {credentials:'include'},{cache:'no-store'},{method:'POST'},{mode:'no-cors'}])
    assert.equal(assetKey(cdn+'meta.info',option),undefined);
for(const url of [cdn+'sound.ogg?temporary=1',cdn.replace('s.eu','other')+'meta.info','https://s.eu.tankionline.com/play/'])
    assert.equal(assetKey(url),undefined);
console.log('Versioned public CDN requests and cache exclusions passed');

import {AssetMemory} from '../src/core/asset-cache.js';
const ram=new AssetMemory(10);
ram.put('a',{size:4});
ram.put('b',{size:5});
assert.equal(ram.get('a').size,4);
ram.put('c',{size:6});
assert.equal(ram.get('b'),undefined);
assert.equal(ram.size,10);
ram.put('d',{size:11});
assert.equal(ram.get('d'),undefined);
ram.clear();
assert.equal(ram.size,0);
console.log('RAM eviction and clear passed');

import {warmAssets,assetFetch,policyFor,configureCache,ReadDeadline} from '../src/core/asset-cache.js';
const deadline=new ReadDeadline();
assert.equal(deadline.limit(false),150);
assert.equal(deadline.limit(true),300);
deadline.sample(190);
assert.equal(deadline.limit(true),420);
deadline.sample(1000);
assert.equal(deadline.limit(false),600);
for(let n=0;n<200;n++) deadline.sample(8);
assert.equal(deadline.limit(false),150);
assert.equal(policyFor('auto',4).level,'eco');
assert.equal(policyFor('auto',8).level,'max');
assert.equal(policyFor('auto',undefined).level,'balanced');
assert.equal(policyFor('balanced',8).ram,128*1024**2);
const warmKey=assetKey(cdn+'warm.bin');
const mapKey26=assetKey(cdn+'map.bin'),linked26=assetKey(cdn+'linked.bin');
const operations=[];
const fakeStore={get(key) {
    operations.push(key);
    const req={result:key==='frequent'?[[warmKey,10],[assetKey(cdn+'missing.bin'),2]]:
        key==='maps26'?[[mapKey26,[linked26]]]:
        key==='fast:'+linked26?{size:3,bytes:new TextEncoder().encode('map').buffer,headers:[]}:
        key===warmKey?{size:4,blob:new Blob(['warm']),headers:[]}:undefined};
    queueMicrotask(()=>req.onsuccess());
    return req;
}};
globalThis.indexedDB={open(){
    const req={result:{transaction:()=>({objectStore:()=>fakeStore})}};
    queueMicrotask(()=>req.onsuccess());
    return req;
}};
const idle=[];
await warmAssets(fn=>idle.push(fn));
while(idle.length) await idle.shift()();
assert.equal(operations.length,6);
const local=assetFetch(()=>assert.fail('Warmup must not download'),cdn,new Set());
assert.equal(await (await local(cdn+'warm.bin')).text(),'warm');
assert.equal(operations.length,6);
configureCache('balanced',8,fn=>idle.push(fn));
const revisit=assetFetch(async input=>{
    assert.equal(input,cdn+'map.bin');
    return new Response('map',{headers:{'cache-control':'no-store'}});
},cdn,new Set());
await revisit(cdn+'map.bin');
while(idle.length) await idle.shift()();
assert.ok(operations.includes('fast:'+linked26));
const before=operations.length;
assert.equal(await (await revisit(cdn+'linked.bin')).text(),'map');
assert.equal(operations.length,before);
console.log('Map-specific idle loading and reuse passed');
delete globalThis.indexedDB;
console.log('Idle prefetch and RAM reuse passed');
