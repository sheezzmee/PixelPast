import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import manifest from '../tools/manifest.cjs';
import {describeTank,matchTank,recognize} from '../src/tanks/recognize.js';
import Resources from '../src/core/resources.js';
import {planAtlas} from '../src/maps/atlas.js';
import {atlasKey} from '../src/maps/cache.js';

const rules=manifest(),materials=manifest.materials();
const version=JSON.parse(fs.readFileSync('package.json')).version;
const dir='dist/'+version+'/';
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
    chrome:{runtime:{getManifest:()=>({version}),onInstalled:noop,onStartup:noop},
        storage:{local:{set(){}}},alarms:{onAlarm:{addListener:fn=>alarm=fn}},
        action:{setBadgeText:({text})=>badge=text,setTitle(){}}}
});
const [major,minor,patch]=version.split('.').map(Number);
const newer='v'+[major,minor+6,0].join('.');
const same='v'+version;
const older=patch?'v'+[major,minor,patch-1].join('.'):minor?'v'+[major,minor-1,8].join('.'):'v0.0.0';
for(const candidate of [newer,same,older,'v'+(major+1)+'.0.0-beta']) {
    tag=candidate;
    await alarm({name:'release'});
    assert.equal(badge,tag===newer?'NEW':'');
}
console.log('Map preferences, KTX alternatives and release checks passed');

// Exercise the fetch interception as used by the game. Pairing alone won't
// detect a lexical binding shadowed in the async library.json handler.
const houseLibraryURL='https://s.eu.tankionline.com/0/230/235/371/30023202025674/library.json';
const houseModelURL=new URL('pixelpast-nubu_9.3ds',houseLibraryURL).href;
const houseLibrary={name:'NuBu 9',groups:[{props:[{name:'NuBu 9',mesh:{file:'nubu_9.3ds',textures:[]}}]}]};
function housePage(excluded) {
    const events=[];
    const page={Response,document:{baseURI:houseLibraryURL},
        fetch:async input=>String(input)===houseLibraryURL ? Response.json(houseLibrary) : new Response('missing',{status:404}),
        dispatchEvent:event=>events.push(event.detail)};
    new Resources(page,{},materials,async()=>assert.fail('The model is already bundled'),'dev',new Set(excluded));
    return {page,events};
}
const house=housePage([]);
const patchedHouse=await (await house.page.fetch(houseLibraryURL)).json();
assert.equal(patchedHouse.groups[0].props[0].mesh.file,'pixelpast-nubu_9.3ds');
assert.deepEqual(house.events,[]);
const legacyHouse=await house.page.fetch(houseModelURL);
assert.equal(legacyHouse.status,200);
assert.deepEqual(Buffer.from(await legacyHouse.arrayBuffer()),fs.readFileSync('resources/maps/models/NuBu9/nubu_9.3ds'));
for(const excluded of [['buildings'],['structures']]) {
    const native=housePage(excluded);
    assert.deepEqual(await (await native.page.fetch(houseLibraryURL)).json(),houseLibrary);
    assert.equal((await native.page.fetch(houseModelURL)).status,404);
    assert.deepEqual(native.events,[]);
}
console.log('NuBu library interception, replacement model and category exclusions passed');
