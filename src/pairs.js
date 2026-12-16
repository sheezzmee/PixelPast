// The client chooses its decoder from mesh.file in library.json. Publish a
// virtual 3DS file only for a complete local model/material pair.
const pairFolder = name => name.replace(/ Winter/g,'').replace(/ /g,'').toLowerCase();
const stem = file => String(file||'').split(/[?#]/)[0].split(/[\\/]/).pop().replace(/\.[^.]+$/,'').toLowerCase();
const norm = file => file.toLowerCase().replace(/[^a-z0-9]/g,'');
const versionKey = resource => resource.key+'/'+resource.version;

// Prop names in map.bin can survive a mesh filename change. Scope aliases
// to the library and still require an unambiguous texture match when present.
function propId(dir,name) {
    const id=norm(name);
    if(dir==='villagebuilds') return id.replace(/^b?villagehouse([1-4])$/,'vilhou$1');
    if(dir==='hangars') return id.replace(/^hangar([1-3])$/,'hang$1');
    if(dir.startsWith('fachwerkhouse')) return id.replace(/^fac?hwerkhouse([12])$/,'fahwerk$1');
    if(dir==='citybuildings' && id==='gasstation') return 'gasoline';
    if(dir==='industrialelements' && id==='steeltower') return 'tower';
    if(dir==='industrialelements' && id==='watchtower') return 'watchto';
    if(dir==='citybuilds' && id==='fabrtower') return 'fabtow';
    if(dir==='citybuilds' && id==='brokenfabrtower') return 'fabtow2';
    return id;
}

export class Pairs {
    constructor({images, models}) {
        this.images=images;
        this.catalog=new Map();
        this.routes=new Map();
        this.active=new Map();
        for(const [path,data] of Object.entries(models)) {
            const [dir,file]=path.split('/');
            const bytes=atob(data);
            const names=[...bytes.matchAll(/([\w-]+)\.(?:jpe?g|png|webp)/gi)];
            if(!names.length || !bytes.startsWith('MM')) continue;
            // In slope_1 the grass bitmap belongs to an auxiliary plane.
            if(names.length>1 && path!=='slopesrises/slope_1.3ds') continue;
            if(!this.catalog.has(dir)) this.catalog.set(dir,[]);
            this.catalog.get(dir).push({file,data,material:names[0][1].toLowerCase()});
        }
    }

    match(mesh,library,candidates,propName) {
        const name=stem(mesh.file);
        const textures=[...new Set((mesh.textures||[]).map(t=>stem(t.diffuseMap)))];
        if (pairFolder(library)==='promotion' && textures.length<=1 &&
            [name,stem(propName),...textures].some(n=>/^(bill?board|shit_0)$/.test(n))) {
            const model=candidates.find(c=>c.file==='bilboard.3ds');
            const names=textures.length ? textures : ['shit_0'];
            if (model && names.every(n=>this.images[library+'/'+n])) return {model,names};
        }
        const simplified=norm(name.replace(/[-_]lod[-_]?\d+$/i,''));
        const exact=candidates.find(c=>stem(c.file)===name);
        const similar=candidates.filter(c=>norm(stem(c.file))===simplified);
        let model=exact || (similar.length===1 && similar[0]);
        // Exported meshes can be renamed while the logical prop and diffuse
        // map retain the old names. Require both signals to avoid swaps.
        if(!model && propName && textures.length<=1) {
            const id=propId(pairFolder(library),propName);
            const byProp=candidates.filter(c=>(!textures.length || textures[0]===c.material) &&
                [norm(c.material),norm(stem(c.file))].includes(id));
            if(byProp.length===1) model=byProp[0];
        }
        if(!model) return;
        if(textures.length && !textures.includes(model.material) &&
            !textures.every(t=>t.startsWith(model.material+'_'))) return;
        const names=textures.length ? textures : [model.material];
        if(!names.every(n=>this.images[library+'/'+n])) return;
        return {model,names};
    }

    prepare(resource,lib) {
        const dir=pairFolder(lib.name);
        const candidates=this.catalog.get(dir)||[];
        const props=lib.groups.flatMap(g=>g.props).filter(p=>p.mesh);
        const entries=props.map(p=>p.mesh);
        const planned=props.map(p=>this.match(p.mesh,lib.name,candidates,p.name));
        // Never put legacy UVs under one consumer of a shared material only.
        const blocked=new Set();
        for(let i=0;i<entries.length;i++) if(!planned[i]) {
            const mesh=entries[i];
            blocked.add(stem(mesh.file));
            for(const texture of mesh.textures||[]) blocked.add(stem(texture.diffuseMap));
        }
        let changed=true;
        while(changed) {
            changed=false;
            for(const match of planned) if(match && match.names.some(n=>blocked.has(n))) {
                for(const n of match.names) if(!blocked.has(n)) {blocked.add(n);changed=true;}
            }
        }
        const direct=new Set(), files=new Map();
        for(let i=0;i<entries.length;i++) {
            const mesh=entries[i], match=planned[i];
            const selected=match && !match.names.some(n=>blocked.has(n));
            if(!selected) continue;
            const virtual='pixelpast-'+match.model.file;
            files.set(virtual,match.model.data);
            mesh.file=virtual;
            // Do not allow the game to swap in a different UV layout at distance.
            mesh.lods=[];
            for(const n of match.names) direct.add(lib.name+'/'+n);
        }
        this.routes.set(versionKey(resource),files);
        this.active.set(lib.name,direct);
        return files.size>0;
    }

    model(resource) {
        return this.routes.get(versionKey(resource))?.get(resource.file.toLowerCase());
    }

    has(key) {
        return this.active.get(key.split('/')[0])?.has(key) || false;
    }
}
