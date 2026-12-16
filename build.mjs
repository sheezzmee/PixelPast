import {buildTanks} from './tank-a3d.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import manifest from './manifest.cjs';
import {validateResource} from './src/images.js';

const rules = manifest();
const materials = manifest.materials();
const out = 'extension/';
const paths = new Set(Object.values(materials.images).map(image => image.path));
for (const group of Object.values(rules)) {
    for (const [file,url] of Object.entries(group)) {
        await validateResource(file, Uint8Array.from(fs.readFileSync(decodeURIComponent(url))).buffer);
        // Keep source models for conversion only. Remove identical files left
        // by previous builds without touching any modified or unrelated files.
        if (/^resources\/(hulls|turrets)\/[^/]+\/(object\.3ds|meta\.info)$/.test(url)) {
            const previous=out+url;
            if (fs.existsSync(previous) && fs.readFileSync(previous).equals(fs.readFileSync(url))) {
                fs.unlinkSync(previous);
            }
            continue;
        }
        paths.add(url);
    }
}
const fingerprint=createHash('sha256');
for (const url of paths) {
    const file = decodeURIComponent(url);
    if (!file.startsWith('resources/') || file.includes('..')) throw Error(file);
    fs.mkdirSync(path.dirname(out + file), {recursive:true});
    fingerprint.update(file).update(fs.readFileSync(file));
    fs.copyFileSync(file, out + file);
}

buildTanks(out,rules);
for (const group of Object.values(rules)) {
    const source=group['object.3ds'];
    if (!source || !/^resources\/(hulls|turrets)\//.test(source)) continue;
    const base=source.slice(0,-'object.3ds'.length);
    delete group['object.3ds'];
    group['object.a3d']=base+'object.a3d';
    group['meta.info']=base+'a3d.info';
}
for(const file of ['assets/icon.png','LICENSE']) fs.copyFileSync(file,out+path.basename(file));


// Static classic script for MAIN at document_start. Scope each module separately.
const modules = ['cache','images','uv','cliffs','house','materials','pairs','atlas','resources','preview','labels','inspector','index'];
let bundle = "(() => { 'use strict';\n" +
    'const PIXELPAST_FILES=' + JSON.stringify(rules) + ';\n' +
    'const PIXELPAST_MATERIALS=' + JSON.stringify(materials) + ';\n';
for (const name of modules) {
    const code = fs.readFileSync('src/' + name + '.js','utf8');
    const names = [...code.matchAll(/^export (?:default )?(?:async )?(?:class|function|const) (\w+)/gm)].map(m=>m[1]);
    const body = code.replace(/^import .*$/gm,'').replace(/^export (?:default )?/gm,'');
    const exports = '{' + names.join(',') + '}';
    bundle += 'const ' + exports + '=(()=>{\n' + body + '\nreturn ' + exports + ';})();\n';
}
bundle += '})();';
const revision=fingerprint.update(bundle).digest('hex');
bundle=bundle.replace('PIXELPAST_REVISION',JSON.stringify(revision));
new vm.Script(bundle);
fs.writeFileSync(out + 'main.js',bundle);
for (const file of ['bridge.js','labels.js','popup.html','popup.js']) fs.copyFileSync('src/'+file,out+file);
const matches = ['https://tankionline.com/play*','https://*.tankionline.com/browser-public/*','https://*.tankionline.com/play/*'];
const config = {
    icons:{512:'icon.png'}, action:{default_popup:'popup.html',default_icon:'icon.png'}, permissions:['storage'],
    manifest_version:3, name:'PixelPast', version:JSON.parse(fs.readFileSync('package.json')).version,
    description:'Классические текстуры для Танков Онлайн',
    content_scripts:['MAIN','ISOLATED'].map(world=>({
        matches, world, all_frames:true, run_at:'document_start',
        js:[world==='MAIN'?'main.js':'bridge.js']
    })),
    web_accessible_resources:[{resources:['resources/*'],matches:['https://*.tankionline.com/*']}]
};
fs.writeFileSync(out+'manifest.json', JSON.stringify(config,null,2));
console.log('Built PixelPast',config.version);
