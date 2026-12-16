// Use 3DS face indices and vertex positions, never UV bounding boxes.
// Matching by 3D position also tolerates split seams and reordered vertices.
export function triangles(buffer,preview=false) {
    const d = new DataView(buffer);
    const word = p => d.getUint16(p, true);
    const real = p => d.getFloat32(p, true);
    const result = [];
    function chunks(p, end, depth, mesh) {
        if (depth > 8) throw Error('3DS nesting');
        while (p+6 <= end) {
            const tag = word(p), next = p + d.getUint32(p+2,true);
            p += 6;
            if (next < p || next > end) throw Error('3DS length');
            if (tag === 0x4d4d || tag === 0x3d3d) chunks(p,next,depth+1);
            if (tag === 0x4000) {
                while (p < next && d.getUint8(p++) !== 0) {}
                chunks(p,next,depth+1);
            }
            if (tag === 0x4100 && !result.length) { // first render mesh, excluding collision helpers
                const m = {};
                chunks(p,next,depth+1,m);
                if (m.xyz && m.uv && m.faces && m.xyz.length === m.uv.length) {
                    for (const indices of m.faces) {
                        const tri = indices.map(i => ({point:m.xyz[i], uv:m.uv[i]}));
                        if (tri.some(v => !v.point || !v.uv)) throw Error('3DS index');
                        if (preview || tri.every(v => v.uv.every(x => x >= -0.002 && x <= 1.002)))
                            result.push(tri);
                    }
                }
            }
            if (mesh && [0x4110,0x4140,0x4120].includes(tag)) {
                const n=word(p), step=tag===0x4110 ? 12 : 8;
                if (p+2+n*step>next) throw Error('3DS array');
                const values = [];
                p+=2;
                for (let i=0;i<n;i++,p+=step) {
                    if (tag===0x4110) values.push([real(p),real(p+4),real(p+8)].map(x=>Math.round(x*1000)).join(','));
                    if (tag===0x4140) values.push([real(p),1-real(p+4)]);
                    if (tag===0x4120) values.push([word(p),word(p+2),word(p+4)]);
                }
                mesh[tag===0x4110?'xyz':tag===0x4140?'uv':'faces']=values;
            }
            p=next;
        }
    }
    if (word(0)===0x4d4d) chunks(0,d.byteLength,0);
    return result;
}

const signature = tri => tri.map(v=>v.point).sort().join(';');
export function pairFaces(old, live) {
    const index = new Map(), pairs = [];
    for (const face of old) {
        const key=signature(face);
        index.set(key,index.has(key)?null:face);
    }
    for (const face of live) {
        const source = index.get(signature(face));
        if (!source) continue;
        const dst=face.map(v=>v.uv);
        const src=face.map(v=>source.find(o=>o.point===v.point).uv);
        pairs.push({src,dst});
    }
    return pairs;
}

export function paintFaces(target, texture, pairs) {
    const {width:w,height:h,data:out}=target;
    const {width:tw,height:th,data:pixels}=texture;
    let writes=0;
    for (const {src,dst} of pairs) {
        const [[x,y],[u,v],[s,t]]=dst.map(([a,b])=>[a*w,b*h]);
        const det=(u-x)*(t-y)-(s-x)*(v-y);
        if (Math.abs(det)<0.01) continue;
        const xmax=Math.min(w,Math.ceil(Math.max(x,u,s))), ymax=Math.min(h,Math.ceil(Math.max(y,v,t)));
        const xmin=Math.max(0,Math.floor(Math.min(x,u,s))), ymin=Math.max(0,Math.floor(Math.min(y,v,t)));
        for(let j=ymin;j<ymax;j++) for(let i=xmin;i<xmax;i++) {
            const a=((i+.5-x)*(t-y)-(j+.5-y)*(s-x))/det;
            const b=((j+.5-y)*(u-x)-(i+.5-x)*(v-y))/det;
            const c=1-a-b;
            if (Math.min(a,b,c)<-1e-7) continue;
            const tx=Math.min(tw-1,Math.max(0,Math.floor(tw*(src[0][0]*c+src[1][0]*a+src[2][0]*b))));
            const ty=Math.min(th-1,Math.max(0,Math.floor(th*(src[0][1]*c+src[1][1]*a+src[2][1]*b))));
            const k=(j*w+i)*4, q=(ty*tw+tx)*4;
            if (!out[k+3] || !pixels[q+3] || pixels[q]+pixels[q+1]+pixels[q+2]<36) continue;
            const coverage=pixels[q+3]/255;
            for(let channel=0;channel<3;channel++)
                out[k+channel]+=coverage*(pixels[q+channel]-out[k+channel]);
            writes++;
        }
    }
    return writes;
}

export function unpack(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    const binary=atob(text), bytes=new Uint8Array(binary.length);
    for(let i=0;i<bytes.length;i++) bytes[i]=binary.charCodeAt(i);
    return bytes;
}
const folder = name => name.replace(/ Winter/g,'').replace(/ /g,'').toLowerCase();
export class MeshRegistry {
    constructor({models,libraries}) {
        this.models=models;
        this.names=new Map(Object.entries(libraries));
        this.pending=new Map();
        this.versions=new Map();
        this.inFlight=new Set();
    }
    track(resource,request) {
        const job=request.then(response=>this.observe(resource,response)).catch(()=>null);
        this.inFlight.add(job);
        job.finally(()=>this.inFlight.delete(job));
    }
    async observe({key,file,version},response,parsed) {
        if (!response.ok) return;
        if (file==='library.json') {
            const lib=parsed ?? await response.clone().json();
            if (typeof lib.name!=='string') return;
            const dir=folder(lib.name);
            this.names.set(key,dir);
            const previous=this.versions.get(dir);
            if (previous && previous!==key+'/'+version) {
                for (const id of this.pending.keys()) if (id.startsWith(dir+'/')) this.pending.delete(id);
            }
            this.versions.set(dir,key+'/'+version);
            return;
        }
        const dir=this.names.get(key);
        const current=this.versions.get(dir);
        if (current && current!==key+'/'+version) return;
        const ref=this.models[dir+'/'+file.toLowerCase()];
        if (!ref) return;
        const job=response.clone().arrayBuffer().then(buffer=>{
            const legacy=unpack(ref);
            const names=[...new TextDecoder('latin1').decode(legacy).matchAll(/([\w-]+)\.(?:jpe?g|png|webp)/gi)];
            if (names.length!==1) return;
            const live=triangles(buffer), pairs=pairFaces(triangles(legacy.buffer),live);
            if (!live.length || pairs.length/live.length<.90) return;
            return {key:dir+'/'+names[0][1].toLowerCase(),pairs};
        }).catch(()=>null);
        this.pending.set(dir+'/'+file.toLowerCase(),job);
    }
    async snapshot() {
        const active=new Map();
        if (this.inFlight.size) {
            await Promise.race([Promise.all(this.inFlight),new Promise(resolve=>setTimeout(resolve,450))]);
        }
        for (const match of await Promise.all(this.pending.values())) {
            if (!match) continue;
            if (!active.has(match.key)) active.set(match.key,[]);
            active.get(match.key).push(...match.pairs);
        }
        return active;
    }
}
export function lookup(meshes,key) {
    const [library,name]=key.split('/');
    return meshes.get(folder(library)+'/'+name.toLowerCase());
}
