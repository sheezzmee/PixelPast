export function category(key) {
    if(/^(Trees|Bush|Shrub|Flower)/i.test(key)) return 'plants';
    if(/^(Road|Bridge|Small Bridge|Industrial Bridge|Concrete Tiles|Passage|Land Tiles( Winter)?\/(asp|road|rail|beton|con|dirt))/i.test(key)) return 'roads';
    if(/^(Land |Grass|Cliffs|Slopes|Terrain)/i.test(key)) return 'ground';
    return 'structures';
}

export function seasonal(key,excluded) {
    const [library,name]=key.split('/');
    const base=library.replace(/ Winter$/,'');
    if(excluded.has('season:winter')) return base+' Winter/'+name;
    if(excluded.has('season:summer')) return base+'/'+name;
    return key;
}

// Prefer a format the canvas can read only when the server lists both.
export function atlasVariants(files) {
    if(!Array.isArray(files) || !files.every(f=>typeof f?.name==='string')) return files;
    const names=new Set(files.map(f=>f.name));
    return files.filter(({name})=>{
        const match=/^(atlas\d*)(?:-(?:alpha-)?(?:etc1|etc2|astc|dxt1|dxt5))?\.ktx$/.exec(name);
        return !match || !names.has(match[1]+'.webp');
    });
}
