import {describeTank} from '../src/tanks/recognize.js';
import {buildTanks,writeTank} from './tank-a3d.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import manifest from './manifest.cjs';
import {validateResource} from '../src/core/images.js';
import {beginOutput} from './build-output.mjs';

const rules = manifest();
const materials = manifest.materials();
const dev=process.argv.includes('--dev');
const version=JSON.parse(fs.readFileSync('package.json')).version;
const {out,publish,cleanup}=beginOutput(dev?'developer':version);
process.once('exit',cleanup);
const hash=data=>createHash('sha256').update(data).digest('hex');
const unique=new Map(), textureDigests=new Map();
function textureDigest(file) {
    if(!textureDigests.has(file)) textureDigests.set(file,hash(fs.readFileSync(decodeURIComponent(file))));
    return textureDigests.get(file);
}
for(const entry of Object.values(materials.images)) {
    const digest=textureDigest(entry.path);
    if(!unique.has(digest)) unique.set(digest,entry.path);
    entry.path=unique.get(digest);
}
fs.mkdirSync(out,{recursive:true});
const paths = new Set(Object.values(materials.images).map(image => image.path));
const validated=new Set();
for (const group of Object.values(rules)) {
    for (const [file,url] of Object.entries(group)) {
        if (/^resources\/(hulls|turrets)\/[^/]+\/meta\.info$/.test(url)) continue;
        const key=file+'\0'+url;
        if(!validated.has(key)) {
            await validateResource(file, Uint8Array.from(fs.readFileSync(decodeURIComponent(url))).buffer);
            validated.add(key);
        }
        if (!/^resources\/(hulls|turrets)\/[^/]+\/object\.3ds$/.test(url)) paths.add(url);
    }
}

for (const url of paths) {
    const file = decodeURIComponent(url);
    if (!file.startsWith('resources/') || file.includes('..')) throw Error(file);
    fs.mkdirSync(path.dirname(out + file), {recursive:true});

    fs.copyFileSync(file, out + file);
}

buildTanks(out,rules);
for (const group of Object.values(rules)) {
    const source=group['object.a3d'] ?? group['object.3ds'];
    if (!source || !/^resources\/(hulls|turrets)\//.test(source)) continue;
    const base=source.slice(0,-'object.3ds'.length);
    delete group['object.3ds'];
    group['object.a3d']=base+'object.a3d';
    group['meta.info']=base+'a3d.info';
}
for(const file of ['assets/icon.png','LICENSE']) fs.copyFileSync(file,out+path.basename(file));


const labels={hulls:{},turrets:{}};
const grades={};
materials.profiles=[];
materials.variants={};
for(const [type,items] of Object.entries(labels)) {
    for(const [name,entry] of Object.entries(manifest.catalog[type])) {
        items[name]=entry.label||name;
        const id=entry.ids[0];
        const raw=fs.readFileSync(out+rules[id]['object.a3d']);
        const profile=describeTank(Uint8Array.from(raw).buffer);
        materials.profiles.push({...profile,id,aliases:[name,...(entry.aliases||[])]});
        const unit=type+'/'+name;
        const available=[];
        for(const grade of ['m0','m1','m2']) {
            const base='resources/'+unit+'/'+grade+'/';
            const src=fs.existsSync(base+'object.a3d')?'object.a3d':(fs.existsSync(base+'object.3ds')?'object.3ds':null);
            if(!src || !fs.existsSync(base+'lightmap.webp')) continue;
            await validateResource('lightmap.webp',Uint8Array.from(fs.readFileSync(base+'lightmap.webp')).buffer);
            await validateResource(src,Uint8Array.from(fs.readFileSync(base+src)).buffer);
            fs.mkdirSync(out+base,{recursive:true});
            fs.copyFileSync(base+'lightmap.webp',out+base+'lightmap.webp');
            writeTank(out,base+src,{normalize:true});
            await validateResource('object.a3d',Uint8Array.from(fs.readFileSync(out+base+'object.a3d')).buffer);
            await validateResource('meta.info',Uint8Array.from(fs.readFileSync(out+base+'a3d.info')).buffer);
            materials.variants[unit+'/'+grade]={'meta.info':base+'a3d.info','lightmap.webp':base+'lightmap.webp','object.a3d':base+'object.a3d'};
            available.push(grade);
        }
        available.push('m3');
        grades[unit]=available;
    }
}
if(Object.keys(materials.variants).length) console.log(Object.keys(materials.variants).length,'legacy grade variants packaged');
fs.writeFileSync(out+'labels.js','export const labels='+JSON.stringify(labels)+';export const grades='+JSON.stringify(grades)+';');
for (const file of ['core/bridge.js','core/flash.css','core/update.js','core/options.html','core/options.js','popup/popup.html','popup/popup.js'])
    fs.copyFileSync('src/'+file,out+path.basename(file));

const assets=new Map();
for(const entry of Object.values(materials.images)) {
    if(!assets.has(entry.path)) assets.set(entry.path,textureDigest(entry.path));
    entry.revision=assets.get(entry.path);
}

// Compile the same pure rendering functions for the worker and fallback.
function modules(names) {
    return names.map(name=>{
        const code=fs.readFileSync('src/'+name+'.js','utf8');
        const symbols=[...code.matchAll(/^export (?:default )?(?:async )?(?:class|function|const) (\w+)/gm)].map(m=>m[1]);
        const body=code.replace(/^import .*$/gm,'').replace(/^export (?:default )?/gm,'');
        const exports='{'+symbols.join(',')+'}';
        return 'const '+exports+'=(()=>{\n'+body+'\nreturn '+exports+';})();\n';
    }).join('');
}
const renderer=modules(['maps/preferences','core/images','maps/uv','maps/cliffs','maps/house','maps/materials','maps/atlas']);
const worker=renderer+fs.readFileSync('src/maps/worker-entry.js','utf8');
new vm.Script(worker);
const pairCode=modules(['maps/pairs']);
const inspector=dev?
    'const labels='+JSON.stringify(labels)+';'+modules(['dev/preview','dev/inspector'])+
    'installInspector(window,PIXELPAST_FILES,original);'+
    "window.addEventListener('keydown',e=>{if(e.altKey && e.code==='KeyI' && !e.repeat) window.dispatchEvent(new CustomEvent('pixelpast:inspect',{detail:!document.getElementById('pixelpast-inspector')}))});":'';
const bundle="(() => { 'use strict';\n"+
    'const PIXELPAST_FILES='+JSON.stringify(rules)+';\n'+
    'const PIXELPAST_MATERIALS='+JSON.stringify(materials)+';\n'+
    'const PIXELPAST_WORKER='+JSON.stringify(worker)+';\n'+
    'const PIXELPAST_REVISION='+JSON.stringify(hash(worker+pairCode))+';\n'+
    modules(['maps/cache'])+renderer+pairCode+
    (dev?'const original=window.fetch.bind(window);':'')+modules(['maps/worker','tanks/recognize','core/resources','core/hotswap','core/flash','core/index'])+inspector+'})();';
new vm.Script(bundle);
fs.writeFileSync(out+'main.js',bundle);
const matches = ['https://tankionline.com/play*','https://*.tankionline.com/browser-public/*','https://*.tankionline.com/play/*'];
const config = {
    icons:{512:'icon.png'}, action:{default_popup:'popup.html',default_icon:'icon.png'}, permissions:['storage','alarms'],
    background:{service_worker:'update.js'},options_page:'options.html',
    host_permissions:['https://api.github.com/*'],
    manifest_version:3, name:dev?'PixelPast Developer':'PixelPast', version,
    description:'Классические текстуры для Танков Онлайн',
    content_scripts:['MAIN','ISOLATED'].map(world=>({
        matches, world, all_frames:true, run_at:'document_start',
        ...(world==='ISOLATED'?{css:['flash.css']}:{}),
        js:[world==='MAIN'?'main.js':'bridge.js']
    })),
    web_accessible_resources:[{resources:['resources/*'],matches:['https://*.tankionline.com/*']}]
};
fs.writeFileSync(out+'manifest.json', JSON.stringify(config,null,2));
publish();
process.removeListener('exit',cleanup);
console.log('Built PixelPast',config.version);
