// Positions in the PixelPast tank exports are
// already in model space. Helper pivots come from each local frame.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';

const join=Buffer.concat;
function numbers(values,size,method) {
    const b=Buffer.alloc(size*values.length);
    values.forEach((v,i)=>{assert(Number.isFinite(v)); b[method](v,i*size)});
    return b;
}
const ints=(...v)=>numbers(v,4,'writeUInt32LE');
const floats=(...v)=>numbers(v,4,'writeFloatLE');
const aligned=b=>join([b,Buffer.alloc((4-b.length%4)%4)]);
const text=s=>join([ints(Buffer.byteLength(s)),aligned(Buffer.from(s))]);
const chunk=(tag,body)=>join([ints(tag,body.length),body]);

function parse(b,normalize=false) {
    const objects=[];
    const vector=(p,n)=>Array.from({length:n},(_,i)=>b.readFloatLE(p+i*4));
    function walk(start,end,obj) {
        for(let i=start;i<end;) {
            const tag=b.readUInt16LE(i), next=i+b.readUInt32LE(i+2), p=i+6;
            assert(next>p && next<=end);
            if ([0x4d4d,0x3d3d,0x4100].includes(tag)) walk(p,next,obj);
            if (tag===0x4000) {
                const zero=b.indexOf(0,p);
                assert(zero>p && zero<next);
                const item={name:b.toString('ascii',p,zero)};
                walk(zero+1,next,item);
                objects.push(item);
            }
            if (tag===0x4160) obj.origin=vector(p+36,3);
            if (tag===0x4110 || tag===0x4140) {
                const size=tag===0x4110?3:2;
                obj[size===3?'xyz':'uv']=Array.from({length:b.readUInt16LE(p)},(_,j)=>vector(p+2+size*4*j,size));
            }
            if (tag===0x4120) {
                obj.faces=Array.from({length:b.readUInt16LE(p)},(_,j)=>
                    [0,2,4].map(k=>b.readUInt16LE(p+2+j*8+k)));
            }
            i=next;
        }
    }
    walk(0,b.length);
    assert((normalize?/^(turret|hull)/i:/^(turret|hull)$/i).test(objects[0].name));
    return objects;
}

const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const unit=v=>Math.hypot(...v)<1e-10?[0,0,1]:v.map(n=>n/Math.hypot(...v));
function mesh({origin,xyz,faces,uv}) {
    const points=xyz.map(p=>sub(p,origin));
    assert.equal(points.length,uv.length);
    const normals=points.map(()=>[0,0,0]);
    const welded=new Map();
    const keys=points.map(p=>p.map(x=>Math.round(x*1000)).join(','));
    for (const [a,b,c] of faces) {
        const [x,y,z]=sub(points[b],points[a]),[i,j,k]=sub(points[c],points[a]);
        const normal=unit([y*k-z*j,z*i-x*k,x*j-y*i]);
        for (const index of [a,b,c]) {
            normals[index]=add(normals[index],normal);
            const key=keys[index];
            welded.set(key,add(welded.get(key)??[0,0,0],normal));
        }
    }
    const bounds=[Math.min,Math.max].flatMap(fn=>[0,1,2].map(i=>fn(...points.map(p=>p[i]))));
    const radius=Math.max(...points.map(p=>Math.hypot(...p)));
    const smooth=keys.map((key,i)=>unit(welded.get(key)??normals[i]));
    const indices=faces.flat();
    return join([ints(0),floats(...bounds,radius),ints(points.length,4),
        ints(1),floats(...points.flat()),ints(3),floats(...normals.map(unit).flat()),
        ints(2),floats(...uv.flatMap(([u,v])=>[u,1-v])),ints(6),floats(...smooth.flat()),
        ints(1,indices.length),aligned(numbers(indices,2,'writeUInt16LE'))]);
}

export function convertTank(source,{normalize=false}={}) {
    const raw=parse(source,normalize);
    const collision=o=>/^(Box\d+|boundbox)$/i.test(o.name);
    const helper=o=>/^(laser|mount\d*|muzzle\d*|fmnt|smk_[lr]|exh_[lr])$/i.test(o.name);
    const root=raw[0];
    let objects=raw;
    if (normalize) {
        root.name=/^hull/i.test(root.name)?'hull':'turret';
        objects=[root,...raw.slice(1).filter(o=>collision(o)||helper(o)).map(o=>{
            if (/^muzzle0$/i.test(o.name)) o.name='muzzle01';
            return o;
        })];
    }
    const geometry=objects.filter(o=>collision(o)||!helper(o));
    // Keep vertices relative to each pivot, and child pivots relative to the root.
    // Normalized legacy exports re-center non-zero 3dsMax scene pivots to origin.
    const position=o=>o===root?(normalize?[0,0,0]:o.origin):sub(o.origin,root.origin);
    const material=root.name.toLowerCase()==='hull'?'hull':'tank_2j';
    const materials=chunk(4,join([ints(2),text(material),floats(.6,.6,.6),text('lightmap.webp'),
        text('Default'),floats(.7,.7,.7),text('')]));
    const meshes=chunk(2,join([ints(geometry.length),...geometry.map(mesh)]));
    const nodes=chunk(3,join([ints(objects.length),...objects.map(o=>join([
        text(o.name),floats(...position(o),0,0,0,1,1,1,1)])),
        ints(...objects.map((_,i)=>i?0:0xffffffff))]));
    const links=chunk(5,join([ints(geometry.length),...geometry.map((o,i)=>
        collision(o)?ints(i,objects.indexOf(o),0):ints(i,objects.indexOf(o),1,0))]));
    const body=join([materials,meshes,nodes,links]);
    return join([Buffer.from('A3D\0'),ints(3,1,body.length),body]);
}

export function writeTank(out,sourcePath,{normalize=false}={}) {
    const base=sourcePath.slice(0,-'object.3ds'.length);
    const source=fs.readFileSync(sourcePath);
    const model=sourcePath.endsWith('.a3d')?source:convertTank(source,{normalize});
    const meta=['lightmap.webp','object.a3d'].map(name=>{
        const bytes=name==='object.a3d'?model:fs.readFileSync(base+name);
        return {name,size:bytes.length,md5:createHash('md5').update(bytes).digest('hex')};
    });
    fs.writeFileSync(out+base+'object.a3d',model);
    fs.writeFileSync(out+base+'a3d.info',JSON.stringify(meta));
}

export function buildTanks(out,rules) {
    const paths=new Set(Object.values(rules).map(g=>g['object.a3d'] ?? g['object.3ds'])
        .filter(p=>/^resources\/(hulls|turrets)\//.test(p)));
    for (const path of paths) writeTank(out,path);
    console.log(paths.size,'A3D tank models packaged');
}
