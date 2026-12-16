const fs = require('node:fs');
const path = require('node:path');

module.exports = function manifest() {
    const rules = {};
    function visit(file) {
        const {id, files} = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const name of files) {
            const relative = name.replaceAll('\\', '/');
            const target = path.posix.join(path.posix.dirname(file), relative);
            if (target === 'resources/maps/meta.json') continue;
            if (/\.json$/.test(relative)) {
                visit(target);
                continue;
            }
            if (!id || !fs.statSync(target).isFile()) throw Error(target);
            const key = id;
            // Later entries in the manifest take priority.
            rules[key] ??= {};
            rules[key][relative] = target.split('/').map(encodeURIComponent).join('/');
        }
    }
    visit('resources/meta.json');
    return rules;
};

module.exports.materials = function materials() {
    const root = 'resources/maps/textures';
    const images = {}, models = {}, libraries = {};
    for (const library of fs.readdirSync(root)) {
        const direct = /^(Grass Tiles|Concrete Tiles|Land Tiles|Land Hills|Land Rise|Land Rocks|Terrain|Com Build|Trees|Roadblock)( Winter)?$/.test(library);
        for (const file of fs.readdirSync(path.join(root, library))) {
            if (!/\.(jpe?g|png|webp)$/i.test(file)) continue;
            const key = library + '/' + path.parse(file).name;
            const data=fs.readFileSync(path.join(root,library,file));
            const alpha = data[0] === 137 && [4,6].includes(data[25]);
            if(images[key]?.alpha && !alpha) continue;
            images[key] = {direct:direct || /^Slopes Rises( Winter)?\/grass$/.test(key), alpha, path:[root,encodeURIComponent(library),encodeURIComponent(file)].join('/')};
        }
    }
    // The historical 3DS uses BILBOARD.JPG, the map atlas calls it shit_0.
    for (const library of ['Promotion','Promotion Winter']) {
        const poster = images[library+'/shit_0'];
        poster.direct = true;
        for (const alias of ['bilboard','billboard']) images[library+'/'+alias] = poster;
    }
    const modelRoot = 'resources/maps/models';
    for (const dir of fs.readdirSync(modelRoot)) {
        const folder = path.join(modelRoot,dir);
        if (!fs.statSync(folder).isDirectory()) continue;
        for (const name of fs.readdirSync(folder)) {
            const data = fs.readFileSync(path.join(folder,name));
            if (/^meta\d*\.json$/.test(name)) libraries[JSON.parse(data).id] = dir.toLowerCase();
            if (/\.3ds$/i.test(name)) models[(dir+'/'+name).toLowerCase()] = data.toString('base64');
        }
    }
    const tower='industrialelements/tower.3ds';
    models[tower]=require('./tower.cjs')(Buffer.from(models[tower],'base64')).toString('base64');
    return {images, models, libraries};
};
