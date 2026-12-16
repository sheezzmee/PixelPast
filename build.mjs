import {buildTanks} from './tank-a3d.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import manifest from './manifest.cjs';
import {validateResource} from './src/images.js';

const rules = manifest();
const materials = manifest.materials();
const paths = new Set(Object.values(materials.images).map(image => image.path));
for (const group of Object.values(rules)) {
    for (const [file,url] of Object.entries(group)) {
        await validateResource(file, Uint8Array.from(fs.readFileSync(decodeURIComponent(url))).buffer);
        paths.add(url);
    }
}
const out = 'extension/';
const fingerprint=createHash('sha256');
for (const url of paths) {
    const file = decodeURIComponent(url);
    if (!file.startsWith('resources/') || file.includes('..')) throw Error(file);
    fs.mkdirSync(path.dirname(out + file), {recursive:true});
    fingerprint.update(file).update(fs.readFileSync(file));
    fs.copyFileSync(file, out + file);
}

buildTanks(out,rules);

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
    action:{default_popup:'popup.html'}, permissions:['storage'],
    manifest_version:3, name:'PixelPast', version:JSON.parse(fs.readFileSync('package.json')).version,
    description:'Классические текстуры для Танков Онлайн',
    content_scripts:['MAIN','ISOLATED'].map(world=>({
        matches, world, all_frames:true, run_at:'document_start',
        js:[world==='MAIN'?'main.js':'bridge.js']
    })),
    web_accessible_resources:[{resources:['resources/*'],matches:['https://*.tankionline.com/*']}]
};
fs.writeFileSync(out+'manifest.json', JSON.stringify(config,null,2));
console.log(paths.size,'local files packaged');
