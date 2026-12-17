const fs = require('node:fs');
const path = require('node:path');

const catalog=JSON.parse(fs.readFileSync('resources/catalog.json','utf8'));
module.exports = function manifest() {
    const rules={};
    function register(folder,entry) {
        if (!/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)?$/i.test(folder)) throw Error(folder);
        const root='resources/'+folder+'/';
        const model=fs.existsSync(root+'object.a3d')?'object.a3d':'object.3ds';
        const names=entry.files??['meta.info','lightmap.webp',model];
        if (!entry.ids.length || !names.length) throw Error('Empty catalog row '+folder);
        const group={};
        for(const file of names) {
            if(!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(file)) throw Error(file);
            if(file!=='meta.info' && !fs.statSync(root+file).isFile()) throw Error(root+file);
            group[file]=root+file;
        }
        for(const id of entry.ids) {
            if(typeof id!=='string'|| !/^[1-9]\d*$/.test(id)||rules[id]) throw Error('Invalid or duplicate ID '+id);
            rules[id]={...group};
        }
    }
    for(const category of ['turrets','hulls','bonuses']) {
        for(const [name,entry] of Object.entries(catalog[category])) register(category+'/'+name,entry);
    }
    register('garage',catalog.garage);
    return rules;
};
module.exports.catalog=catalog;

module.exports.materials = function materials() {
    const root = 'resources/maps/textures';
    const images = {}, models = {}, libraries = {};
    const aliases = JSON.parse(fs.readFileSync('resources/maps/texture-aliases.json','utf8'));
    const folders = new Map(fs.readdirSync(root,{withFileTypes:true})
        .filter(entry=>entry.isDirectory()).map(entry=>[entry.name,fs.readdirSync(path.join(root,entry.name))]));
    const validName = /^[^/\\]+\/[^/\\]+\.(jpe?g|png|webp)$/i;
    const read = new Map();
    for(const [alias,source] of Object.entries(aliases)) {
        const [dir,file]=alias.split('/');
        const [sourceDir,sourceFile]=String(source).split('/');
        if(!validName.test(alias) || !validName.test(source) || [dir,file,sourceDir,sourceFile].some(part=>part==='.'||part==='..')
            || Object.hasOwn(aliases,source) || !folders.get(sourceDir)?.includes(sourceFile)
            || folders.get(dir)?.includes(file)) throw Error('Invalid texture alias: '+alias);
        if(!folders.has(dir)) folders.set(dir,[]);
        folders.get(dir).push(file);
    }
    const compare=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
    for (const library of [...folders.keys()].sort(compare)) {
        const direct = /^(Grass Tiles|Concrete Tiles|Land Tiles|Land Hills|Land Rise|Land Rocks|Terrain|Com Build|Trees|Roadblock)( Winter)?$/.test(library);
        for (const file of folders.get(library).sort(compare)) {
            if (!/\.(jpe?g|png|webp)$/i.test(file)) continue;
            const key = library + '/' + path.parse(file).name;
            const source=aliases[library+'/'+file]??library+'/'+file;
            if(!read.has(source)) {
                const data=fs.readFileSync(path.join(root,source));
                read.set(source,data[0]===137 && [4,6].includes(data[25]));
            }
            const alpha = read.get(source);
            if(images[key]?.alpha && !alpha) continue;
            images[key] = {direct:direct || /^Slopes Rises( Winter)?\/grass$/.test(key), alpha, path:root+'/'+source.split('/').map(encodeURIComponent).join('/')};
        }
    }
    // The historical 3DS uses BILBOARD.JPG, the map atlas calls it shit_0.
    for (const library of ['Promotion','Promotion Winter']) {
        const poster = images[library+'/shit_0'];
        poster.direct = true;
        for (const alias of ['bilboard','billboard']) images[library+'/'+alias] = poster;
    }
    for(const [dir,ids] of Object.entries(catalog.libraries)) for(const id of ids) {
        if(libraries[id] || !/^\d+$/.test(id)) throw Error('Invalid map ID '+id);
        libraries[id]=dir;
    }
    const modelRoot = 'resources/maps/models';
    for (const dir of fs.readdirSync(modelRoot)) {
        const folder = path.join(modelRoot,dir);
        if (!fs.statSync(folder).isDirectory()) continue;
        for (const name of fs.readdirSync(folder)) {
            const data = fs.readFileSync(path.join(folder,name));
            if (/\.3ds$/i.test(name)) models[(dir+'/'+name).toLowerCase()] = data.toString('base64');
        }
    }
    const tower='industrialelements/tower.3ds';
    models[tower]=require('./tower.cjs')(Buffer.from(models[tower],'base64')).toString('base64');
    return {images, models, libraries};
};
