// Read names, pivots and parent indices only. Unknown A3D versions stay native.
export function describeTank(buffer) {
    const d=new DataView(buffer);
    const int=p=>d.getUint32(p,true);
    if (int(0)!==0x00443341 || int(4)!==3 || int(12)!==buffer.byteLength-16) throw Error('A3D version');
    const decode=new TextDecoder();
    const names=[],nodes=[];
    for(let offset=16;offset<d.byteLength;) {
        const tag=int(offset),end=offset+8+int(offset+4);
        if(end>d.byteLength) throw Error('Chunk size');
        let p=offset+8;
        const string=()=>{
            const n=int(p); p+=4;
            if(n>4096 || p+n>end) throw Error('String size');
            const value=decode.decode(new Uint8Array(buffer,p,n)).toLowerCase();
            p+=Math.ceil(n/4)*4;
            return value;
        };
        if(tag===4 || tag===3) {
            const n=int(p);p+=4;
            if(n>256) throw Error('Too many nodes');
            for(let i=0;i<n;i++) {
                const name=string();
                if(tag===4) {
                    p+=12;
                    names.push(name,string().split(/[\\/]/).pop());
                } else {
                    const pivot=[0,4,8].map(j=>Math.round(d.getFloat32(p+j,true)));
                    if(!pivot.every(Number.isFinite)) throw Error('Bad pivot');
                    nodes.push([name,...pivot]);p+=40;
                }
            }
            if(tag===3) for(const node of nodes) {node.push(d.getInt32(p,true));p+=4}
            if(p!==end) throw Error('Unsupported structure');
        }
        offset=end;
    }
    const root=nodes[0]?.[0];
    if(!['hull','turret'].includes(root)) throw Error('Not a tank');
    const anchors=nodes.filter(([name])=>/^(muzzle|mount|fmnt|laser|exh_|smk_)/.test(name));
    if(!anchors.length) throw Error('No anchors');
    return {root,names,signature:JSON.stringify(nodes)};
}

export function matchTank(description,profiles) {
    const words=description.names.flatMap(s=>s.split(/[^a-z0-9]+/));
    const same=profiles.filter(p=>description.root===p.root);
    const byName=same.filter(p=>p.aliases.some(alias=>words.includes(alias)));
    const byShape=same.filter(p=>p.signature===description.signature);
    const candidates=new Set([...byName,...byShape]);
    return candidates.size===1?[...candidates][0].id:null;
}

// Only inspect a model advertised by an actual metadata response. Never
// substitute an unknown bundle halfway through loading its constituent files.
export async function recognize(response,profiles,fetchFile) {
    try {
        if(!response.ok || response.status===206 || !response.url) return;
        const url=new URL(response.url);
        if(url.protocol!=='https:' || !url.hostname.endsWith('.tankionline.com') ||
            !url.pathname.endsWith('/meta.info')) return;
        const info=await response.clone().json();
        if(!Array.isArray(info)||!info.some(f=>f.name==='lightmap.webp')) return;
        const object=info.find(f=>f.name==='object.a3d');
        if(!object || !(object.size>16 && object.size<=2097152)) return;
        const request=await fetchFile(new URL('object.a3d',url),{credentials:'omit',signal:AbortSignal.timeout(2500)});
        if(request.status!==200) return;
        const bytes=await request.arrayBuffer();
        if(bytes.byteLength!==object.size) return;
        return matchTank(describeTank(bytes),profiles);
    } catch { return; }
}
