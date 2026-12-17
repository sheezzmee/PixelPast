import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import manifest from '../tools/manifest.cjs';
import {describeTank,matchTank,recognize} from '../src/tanks/recognize.js';
import Resources from '../src/core/resources.js';
import {planAtlas} from '../src/maps/atlas.js';
import {atlasKey} from '../src/maps/cache.js';

const rules=manifest(),materials=manifest.materials();
const dir='dist/extension/';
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
