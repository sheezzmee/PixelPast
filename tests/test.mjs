import assert from 'node:assert/strict';
import fs from 'node:fs';
import manifest from '../tools/manifest.cjs';
import {resourceKey} from '../src/core/resources.js';

const base = 'https://tankionline.com/play/';
const atlas = 'https://s.eu.tankionline.com/0/114/137/364/30023335232756/atlas.webp';
const rules = manifest();
let count = 0;
for (const [key, group] of Object.entries(rules)) {
    const [id, version = '123'] = key.split('@');
    const n = BigInt(id);
    const path = [n >> 32n, n >> 16n & 65535n, n >> 8n & 255n, n & 255n]
        .map(x => x.toString(8)).join('/');
    for (const file of Object.keys(group)) {
        assert.deepEqual(resourceKey('/' + path + '/' + version + '/' + file, base), {key, file, version});
        count++;
    }
}
assert.ok(count>=134);
const calls = [];
let fail = false;
const page = {Response, document: {baseURI: base}, fetch(input, init) {
    assert.equal(this, page);
    return {input, init};
}};
import Resources from '../src/core/resources.js';
new Resources(page,rules,manifest.materials(),async url=>{
    calls.push(url);
    if(fail && url.endsWith('object.3ds')) throw Error('mock 404');
    return Uint8Array.from(fs.readFileSync(decodeURIComponent(url))).buffer;
});
for (const input of [atlas.replace('32756','32757'), atlas+'x', atlas.replace('.webp','-astc.ktx'),
    new Request(base), new Request(atlas, {method: 'POST'})]) {
    const init = {cache:'no-store'};
    assert.deepEqual(await page.fetch(input, init), {input, init});
}
assert.equal(calls.length, 0);
const twins = 1636522188455n;
const prefix = '/' + [twins >> 32n, twins >> 16n & 65535n, twins >> 8n & 255n, twins & 255n]
    .map(x => x.toString(8)).join('/') + '/123/';
const files = ['meta.info','lightmap.webp','object.3ds'];
const responses = await Promise.all(files.map(name => page.fetch(prefix + name)));
for (const [i, response] of responses.entries()) {
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync('resources/turrets/twins/' + files[i]));
}
assert.equal(calls.length, 3);
console.log(count, 'rules and resource routing passed');
fail = true;
for (const name of files) {
    const url = prefix + name;
    assert.equal((await page.fetch(url)).input, url);
}
assert.equal(calls.length, 6);

const {layouts} = await import('../src/maps/atlas.js');
const fixture = Buffer.from('000010000561746c61730000004001000000800a4c616e642054696c6573056173705f3100000080000001090000006000001000', 'hex');
function parse(bytes) { return layouts(Uint8Array.from(bytes).buffer); }
assert.deepEqual(parse(fixture).get('atlas.webp').rects, [
    {key:'Land Tiles/asp_1',x:265,y:96,w:128,h:128}
]);
assert.equal(parse(fixture.subarray(0,-1)).size,0);
fixture.writeUInt32BE(64,fixture.length-4);
assert.equal(parse(fixture).size,0);

const {triangles, pairFaces, paintFaces, MeshRegistry} = await import('../src/maps/uv.js');
const {material} = await import('../src/maps/materials.js');
const materials=manifest.materials();
const {images}=materials;
const atlasFiles=fs.readdirSync('tests/fixtures',{recursive:true}).filter(x=>x.endsWith('atlas.json'));
let checked=0;
for(const f of atlasFiles) {
    for(const row of JSON.parse(fs.readFileSync('tests/fixtures/'+f))) {
        for(const [lib,list] of Object.entries(row)) {
            if(lib==='original') continue;
            for(const name of Object.keys(list)) {
                const key=lib+'/'+name;
                assert.ok(material(images,key),key);
                checked++;
            }
        }
    }
}
assert.ok(checked>20000);
assert.equal(images['City Buildings/smhouse4'].direct,false);
assert.equal(images['Land Rise/crater'].direct,true);
const model=fs.readFileSync('resources/maps/models/NuBu9/nubu_9.3ds');
const mesh=triangles(Uint8Array.from(model).buffer);
assert.equal(mesh.length,39);
const registry=new MeshRegistry(materials);
await registry.observe({key:'10001913',file:'nubu_9.3ds',version:'1'},new Response(model));
assert.equal((await registry.snapshot()).get('nubu9/nubu_9').length,39);
await registry.observe({key:'10001913',file:'library.json',version:'1'},Response.json({name:'NuBu 9'}));
await registry.observe({key:'10001913',file:'library.json',version:'2'},Response.json({name:'NuBu 9'}));
assert.equal((await registry.snapshot()).size,0);
// Exchange U and V, change the vertex order and check exact pixel orientation.
const source=[{point:'a',uv:[0,0]},{point:'b',uv:[1,0]},{point:'c',uv:[0,1]}];
const live=[source[2],source[0],source[1]].map(({point,uv:[u,v]})=>({point,uv:[v,u]}));
const pairs=pairFaces([source],[live]);
assert.equal(pairFaces([source,source],[live]).length,0);
const texture={width:2,height:2,data:new Uint8ClampedArray([40,41,42,255,80,81,82,255,120,121,122,255,160,161,162,255])};
const target={width:2,height:2,data:new Uint8ClampedArray(16).fill(255)};
assert.equal(paintFaces(target,texture,pairs),3);
assert.deepEqual([...target.data.filter((_,i)=>!(i%4))],[40,120,80,255]);
console.log(atlasFiles.length, 'layouts,', checked, 'rectangles and UV tests passed');

const {Pairs}=await import('../src/maps/pairs.js');
const {cliffSurface}=await import('../src/maps/cliffs.js');
const plan=new Pairs(materials);
const requested={key:'10001928',version:'122'};
const village={name:'Village Builds',groups:[{props:[{mesh:{file:'vilhou_1.a3d',lods:[{file:'lod.a3d',level:1}],textures:[{diffuseMap:'vilhou1.jpg'}]}}]}]};
assert.ok(plan.prepare(requested,village));
const virtual=village.groups[0].props[0].mesh;
assert.equal(virtual.file,'pixelpast-vilhou_1.3ds');
assert.deepEqual(virtual.lods,[]);
assert.equal(plan.model({...requested,file:virtual.file}),materials.models['villagebuilds/vilhou_1.3ds']);
assert.equal(plan.model({...requested,version:'999',file:virtual.file}),undefined);
assert.ok(plan.has('Village Builds/vilhou1'));
assert.ok(!plan.has('Village Builds Winter/vilhou1'));
const shared={name:'Village Builds',groups:[{props:['vilhou_1','other'].map(n=>({mesh:{file:n+'.3ds',textures:[{diffuseMap:'vilhou1.jpg'}]}}))}]};
assert.equal(plan.prepare(requested,shared),false);
assert.ok(!plan.has('Village Builds/vilhou1'));

const local=[['nubu_9.3ds',model],['nubu_9.jpg',fs.readFileSync('resources/maps/textures/NuBu 9/nubu_9.jpg')]];
const output={width:3,height:1,data:new Uint8ClampedArray([105,105,47,255,190,155,125,255,0,0,0,0])};
const cliff={width:10,height:10,data:new Uint8ClampedArray(400)};
for(let i=0;i<100;i++) cliff.data.set(i<40?[50,110,15,255]:[190,180,160,255],i*4);
cliffSurface(output,cliff,false);
assert.deepEqual([...output.data],[50,110,15,255,190,180,160,255,0,0,0,0]);
console.log('Paired models, shared materials, cliff masks passed');

for (const suffix of ['', ' Winter']) {
    const key='Industrial Elements'+suffix+'/tower';
    const packed=fs.readFileSync(decodeURIComponent(images[key].path));
    assert.deepEqual(packed,fs.readFileSync('resources/maps/textures/'+key+'.png'));
}
console.log('Summer and winter PNGs preserved, no import UI');

const {imageType,validateResource}=await import('../src/core/images.js');
const tower=fs.readFileSync('resources/maps/textures/Industrial Elements/tower.png');
assert.equal(imageType(tower),'image/png');
for(const file of [tower,local[1][1],fs.readFileSync('resources/turrets/twins/lightmap.webp')]) {
    assert.throws(()=>imageType(file.subarray(0,-16)));
}
for(const group of Object.values(rules)) for(const [name,path] of Object.entries(group)) {
    if(name==='meta.info' && !fs.existsSync(path)) continue;
    await validateResource(name,Uint8Array.from(fs.readFileSync(decodeURIComponent(path))).buffer);
}
await assert.rejects(validateResource('object.3ds',new Uint8Array(64)));
await assert.rejects(validateResource('lightmap.webp',Buffer.from('<html>')));
const partial={headers:{Range:'bytes=0-100'}};
assert.deepEqual(await page.fetch(prefix+files[1],partial),{input:prefix+files[1],init:partial});
await assert.rejects(page.fetch(prefix+files[1],{signal:AbortSignal.abort()}),{name:'AbortError'});
assert.equal(calls.length,6);
fail=false;
assert.ok((await page.fetch(prefix+files[1])).ok);
assert.equal(calls.length,9);

const {planAtlas,extendEdges}=await import('../src/maps/atlas.js');
const a={x:4,y:4,w:2,h:2,key:'Land Tiles/asp_1'};
const b={...a,key:'Bush/bush1'};
const c={...a,x:10};
function slots(rects) {
    return planAtlas({width:16,height:12,padding:8,rects},images,new Set(),new Map());
}
assert.deepEqual(slots([a,b,c]),slots([b,a,c]));
assert.equal(slots([b,a,c]).length,2);
assert.equal(slots([b,a,c])[0].rect.key,a.key);
assert.equal(slots([a,c])[0].margin,2);
assert.deepEqual(slots([a,{...c,x:5}]),[]);
const rgba=new Uint32Array(16);
rgba.set([0,0x80112233],5);
rgba.set([0xff335577,0xff445566],9);
const patch={data:new Uint8ClampedArray(rgba.buffer)};
extendEdges({getImageData:()=>patch,putImageData(p,x,y){
    assert.equal(p,patch);assert.equal(x,3);assert.equal(y,3);
}},a,1);
for(let i=0;i<16;i++) assert.equal(rgba[i],[0,0x80112233,0xff335577,0xff445566][Number(i%4>=2)+2*Number(i>=8)]);
console.log('Resource formats, retries, cancellation, overlap and RGBA edge padding passed');

for(const [lib,name,tex,file] of [
    ['Village Builds','BVillage House 2','vilhou2','vilhou_2'],
    ['Village Builds Winter','Village House 1','vilhou1','vilhou_1'],
    ['City Builds','Broken Fabr Tower','fab_tow2','fab_tow2'],
    ['City Builds','Fabr Tower','fab_tow','fab_tow'],
    ['Fachwerk House 1','Fahwerk House 1','fahwerk1','fahwerk1'],
    ['NuBu 9','NuBu 9','nubu_9','nubu_9'],
    ['Industrial Elements','Steel tower','tower','tower'],
    ['Industrial Elements','Watch Tower','watch_to','watch_to'],
    ['City Buildings','Gas Station','gasoline','gasoline'],
    ['Hangars','Hangar 3','hang_3','hang_3']
]) {
    for(const path of ['renamed.a3d','folder\\'+file.toUpperCase()+'_LOD0.A3D?v=1']){
        const mesh={file:path,textures:[{diffuseMap:'img/'+tex+'.WEBP'}]};
        assert.ok(plan.prepare(requested,{name:lib,groups:[{props:[{name,mesh}]}]}),lib+'/'+name);
        assert.equal(mesh.file,'pixelpast-'+file+'.3ds');
    }
}
const {restoreHouse}=await import('../src/maps/house.js');
assert.equal(restoreHouse(target,texture),false);
const wall={width:1024,height:1024,data:new Uint8ClampedArray(1024*1024*4).fill(160)};
const oldWall={...wall,data:wall.data.slice().fill(90)};
assert.equal(restoreHouse(wall,oldWall),false);
for(const [x,y] of [[10,10],[74,441],[350,441],[86,280]]) {
    const k=4*(Math.floor(y*1024/470)*1024+Math.floor(x*1024/470));
    wall.data.fill(x===10 ? 0 : 35,k,k+3);
}
assert.ok(restoreHouse(wall,oldWall));
assert.equal(wall.data[3],160);
assert.equal(wall.data[0],160);
assert.ok(wall.data[4*(875*1024+500)]<160);
assert.ok(wall.data.every((v,i)=>i%4!==3 || v===160));
console.log('House, hangar and tower aliases, facade landmarks and alpha passed');

// Exercise the complete set of building slots in the included maps with
// renamed mesh files and the logical prop names used by the game.
const propNames={fab_tow:'Fabr Tower',fab_tow2:'Broken Fabr Tower',gasoline:'Gas Station'};
const houseLib=/^(NuBu \d+|Village Builds|Fachwerk House \d+|City Builds|City Buildings|Hangars|Desert Houses)( Winter)?$/;
const byLibrary=new Map();
for(const f of atlasFiles) {
    for(const row of JSON.parse(fs.readFileSync('tests/fixtures/'+f))) {
        for(const [lib,list] of Object.entries(row)) if(houseLib.test(lib)) {
            if(!byLibrary.has(lib)) byLibrary.set(lib,new Set());
            for(const key of Object.keys(list)) byLibrary.get(lib).add(key);
        }
    }
}
const homes=new Pairs(materials);
let pairedHomes=0;
for(const [lib,keys] of byLibrary) {
    const props=[...keys].map((t,index)=>({
        name:propNames[t]||t.replace('vilhou','Village House ').replace('fahwerk','Fahwerk House ')
            .replace('nubu_','NuBu ').replace('hang_','Hangar '),
        mesh:{file:'export_'+index+'.a3d',textures:[{name:'default',diffuseMap:t+'.jpg'}]}
    }));
    homes.prepare(requested,{name:lib,groups:[{props}]});
    for(const t of keys) {
        const key=lib+'/'+t;
        if(t==='smhouse4' && !materials.models['citybuildings/smhouse4.3ds']) {
            assert.ok(!homes.has(key));
            assert.ok(images[key]);
        } else {
            assert.ok(homes.has(key),key);
            pairedHomes++;
        }
    }
}
assert.ok(pairedHomes>=40);
console.log(pairedHomes,'building materials paired with simulated renamed mesh files');

const {createHash}=await import('node:crypto');
for (const dir of ['hulls/wasp','hulls/hunter','turrets/shaft']) {
    const path='resources/'+dir+'/';
    const meta=JSON.parse(fs.readFileSync(path+'meta.info'));
    assert.deepEqual(meta.map(item=>item.name),['lightmap.webp','object.3ds']);
    for (const item of meta) {
        const bytes=fs.readFileSync(path+item.name);
        assert.equal(bytes.length,item.size);
        assert.equal(createHash('md5').update(bytes).digest('hex'),item.md5);
    }
    if (dir.startsWith('hulls')) {
        const bytes=fs.readFileSync(path+'object.3ds');
        const count=dir==='hulls/wasp'?128:116;
        const group=bytes.indexOf(Buffer.from('3041','hex'));
        assert.equal(bytes.toString('ascii',group+6,group+11),'hull\0');
        assert.equal(bytes.readUInt16LE(group+11),count);
        for(let i=0;i<count;i++) assert.equal(bytes.readUInt16LE(group+13+2*i),i);
    }
}
for (const name of ['Promotion','Promotion Winter']) {
    for (const alias of ['shit_0','bilboard','billboard']) {
        const mesh={file:'billboard.3ds',textures:[{diffuseMap:alias+'.jpg'}]};
        const paired=new Pairs(materials);
        assert.ok(paired.prepare(requested,{name,groups:[{props:[{mesh}]}]}));
        assert.equal(mesh.file,'pixelpast-bilboard.3ds');
        assert.equal(images[name+'/'+alias].direct,true);
        assert.equal(decodeURIComponent(images[name+'/'+alias].path),'resources/maps/textures/'+name+'/shit_0.jpg');
    }
}
console.log('Shaft metadata, Wasp and Hunter face groups, summer and winter billboards passed');

const shaftUrl = new URL('https://s.eu.tankionline.com/622/21305/321/374/31656243507077/meta.info');
assert.equal(resourceKey(shaftUrl).key,'1727160242684');
assert.deepEqual(rules['1727160242684'],rules['5009613']);
for (const name of files) {
    const response = await page.fetch(new URL(name,shaftUrl));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),fs.readFileSync('resources/turrets/shaft/'+name));
}
console.log('Shaft CDN URL and all three replacements passed');

const lattice=Uint8Array.from(Buffer.from(materials.models['industrialelements/tower.3ds'],'base64'));
await validateResource('tower.3ds',lattice.buffer);
const towerFaces=triangles(lattice.buffer);
assert.equal(towerFaces.length,24+4*34*4);
assert.ok(towerFaces.every(face=>face.every(v=>v.point.split(',').every(n=>Number.isFinite(+n)))));
console.log('Tower truss geometry passed');

for(const key of ['*','turrets/shaft']) {
    const nativePage={Response,document:{baseURI:base},fetch:async()=>new Response('original')};
    new Resources(nativePage,rules,materials,async()=>assert.fail('unexpected replacement'),'test',Promise.resolve(new Set([key])));
    for(const file of [...files,'object.a3d']) {
        assert.equal(await (await nativePage.fetch(new URL(file,shaftUrl))).text(),'original');
    }
}
console.log('Native tank and individual model fallback passed');

import {convertTank} from '../tools/tank-a3d.mjs';
const a3d=convertTank(fs.readFileSync('resources/turrets/shaft/object.3ds'));
await validateResource('object.a3d',Uint8Array.from(a3d).buffer);
await assert.rejects(validateResource('object.a3d',a3d.subarray(0,-1)));
let offset=16;
for(const tag of [4,2,3,5]) {
    assert.equal(a3d.readUInt32LE(offset),tag);
    const end=offset+8+a3d.readUInt32LE(offset+4);
    let pos=offset+8;
    const int=()=>{pos+=4;return a3d.readUInt32LE(pos-4)};
    assert.equal(int(),({4:2,2:5,3:8,5:5})[tag]);
    if(tag===2) {
        for(let i=0;i<5;i++) {
            pos+=32;
            const vertices=int();
            assert.equal(vertices,i?26:324);
            assert.equal(int(),4);
            for(const attr of [1,3,2,6]) {
                assert.equal(int(),attr);
                for(let j=0;j<vertices*(attr===2?2:3);j++,pos+=4)
                    assert.ok(Number.isFinite(a3d.readFloatLE(pos)));
            }
            assert.equal(int(),1);
            const indices=int();
            assert.equal(indices,i?36:534);
            for(let j=0;j<indices;j++,pos+=2) assert.ok(a3d.readUInt16LE(pos)<vertices);
            pos=(pos+3)&~3;
        }
        assert.equal(pos,end);
    }
    if(tag===3) {
        for(const name of ['turret','laser','Box04','Box03','Box02','Box01','fmnt','muzzle01']) {
            const len=int();
            assert.equal(a3d.toString('ascii',pos,pos+len),name);
            pos+=((len+3)&~3)+40;
        }
        assert.equal(int(),0xffffffff);
        while(pos<end) assert.equal(int(),0);
    }
    offset=end;
}
assert.equal(offset,a3d.length);
console.log('Shaft A3D chunks, vertex streams, face indices and nodes passed');

// Compare primary mesh topology before and after conversion.
function primaryFaces(buffer,file) {
    if (/\.3ds$/i.test(file)) {
        const faces=triangles(buffer,true);
        if (!faces.length || faces.length>30000) throw Error('Unsupported mesh');
        return faces.map(face=>face.map(v=>v.point.split(',').map(Number)));
    }
    const view=new DataView(buffer);
    const u32=p=>view.getUint32(p,true);
    if (view.getUint32(0)!==0x41334400 || u32(4)!==3) throw Error('A3D version');
    let p=16;
    while (u32(p)!==2) p+=8+u32(p+4);
    const end=p+8+u32(p+4);
    if (end>view.byteLength || !u32(p+8)) throw Error('Mesh block');
    p+=12;
    const count=u32(p+32),streams=u32(p+36);
    p+=40;
    if (!count || count>65536 || streams>16) throw Error('Mesh size');
    let vertices;
    for (let i=0;i<streams;i++) {
        const tag=u32(p);
        p+=4;
        if (![1,2,3,6].includes(tag)) throw Error('Attribute');
        if (tag===1) vertices=Array.from({length:count},(_,j)=>
            [0,4,8].map(k=>view.getFloat32(p+12*j+k,true)));
        p+=count*(tag===2?8:12);
    }
    const n=u32(p+4);
    if (!vertices || !u32(p) || !n || n%3 || n>90000 || p+8+2*n>end) throw Error('Indices');
    p+=8;
    return Array.from({length:n/3},(_,i)=>[0,2,4].map(k=>{
        const v=vertices[view.getUint16(p+6*i+k,true)];
        if (!v?.every(Number.isFinite)) throw Error('Vertex');
        return v;
    }));
}

let conversionCount=0;
for(const path of new Set(Object.values(rules).map(g=>g['object.3ds']).filter(p=>/^resources\/(hulls|turrets)\//.test(p)))) {
    const source=fs.readFileSync(path);
    const faces=primaryFaces(Uint8Array.from(source).buffer,'object.3ds');
    const converted=primaryFaces(Uint8Array.from(convertTank(source)).buffer,'object.a3d');
    assert.equal(faces.length,converted.length);
    assert.ok(faces.length);
    conversionCount++;
}
assert.ok(conversionCount>=18);
console.log(conversionCount,'tank mesh conversions passed');

const vulcanSource='https://s.eu.tankionline.com/622/107753/242/303/31656243506460/';
assert.equal(resourceKey(vulcanSource+'meta.info').key,'1728991437507');
assert.ok(primaryFaces(Uint8Array.from(fs.readFileSync('resources/turrets/vulcan/object.a3d')).buffer,'object.a3d').length);
const vulcanInfo=JSON.parse(fs.readFileSync('resources/turrets/vulcan/meta.info'));
for (const item of vulcanInfo) {
    const data=fs.readFileSync('resources/turrets/vulcan/'+item.name);
    assert.equal(data.length,item.size);
    assert.equal(createHash('md5').update(data).digest('hex'),item.md5);
}
for (const name of ['meta.info','lightmap.webp','object.a3d']) {
    const response=await page.fetch(vulcanSource+name);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),fs.readFileSync('resources/turrets/vulcan/'+name));
}
console.log('Local Vulcan resource group passed');
