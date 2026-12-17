import {category, seasonal} from './preferences.js';
import {atlasKey, cachedAtlas, saveAtlas, cacheGeneration} from './cache.js';
import {lookup} from './uv.js';
import {decodeImage} from '../core/images.js';
import {material, render} from './materials.js';
// The atlas section of map.bin uses big-endian integers and length-prefixed strings.
export function layouts(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const decode = new TextDecoder();
    const result = new Map();
    for (let start = 5; start < bytes.length - 6; start++) {
        if (bytes[start] !== 97 || bytes[start+1] !== 116 || bytes[start+2] !== 108 ||
            bytes[start+3] !== 97 || bytes[start+4] !== 115) continue;
        let pos = start - 1;
        const int = () => { const n = view.getUint32(pos); pos += 4; return n; };
        const length = () => {
            const n = bytes[pos++];
            if (n < 128) return n;
            if (n < 192) return (n & 63) * 256 + bytes[pos++];
            throw Error('Unsupported length');
        };
        const string = () => {
            const n = length();
            if (!n || pos + n > bytes.length) throw Error('Invalid string');
            const value = decode.decode(bytes.subarray(pos, pos+n));
            pos += n;
            return value;
        };
        try {
            const name = string();
            if (!/^atlas\d*$/.test(name)) continue;
            const height = view.getUint32(start-5);
            const padding = int();
            const count = length();
            if (!height || height > 16384 || padding > 256 || !count || count > 4096) continue;
            const rects = [];
            for (let j = 0; j < count; j++) {
                const h = int(), key = string() + '/' + string();
                const w = int(), x = int(), y = int();
                rects.push({key, x, y, w, h});
            }
            const width = int();
            if (!width || width > 16384 || rects.some(r => !r.w || !r.h ||
                r.x+r.w > width || r.y+r.h > height)) continue;
            result.set(name + '.webp', {width, height, rects, padding});
            start = pos - 1;
        } catch {
            // A coincidental byte sequence outside the atlas section.
        }
    }
    return result;
}

// Some maps share a single bitmap between multiple named materials. Pick
// one owner deterministically and do not compound colour adjustments.
export function planAtlas(layout, images, pairs, meshes) {
    const slots=new Map();
    for(const rect of layout.rects) {
        const {x,y,w,h,key}=rect;
        const id=[x,y,w,h].join(',');
        const entry=material(images,key);
        const paired=pairs.has(key);
        const rank=!entry ? 0 : paired ? 5 : entry.direct ? 4 :
            lookup(meshes,key) ? 3 :
            images[key] ? 2 : 1;
        const old=slots.get(id);
        if (!old || rank>old.rank || (rank===old.rank && key<old.rect.key)) {
            slots.set(id,{rect,entry,paired,rank});
        }
    }
    const items=[...slots.values()];
    // Sweep by X. Only compare rectangles within two maximum padding bands.
    const ordered=items.slice().sort((a,b)=>a.rect.x-b.rect.x);
    for(const item of ordered) {
        const {x,y,w,h}=item.rect;
        item.margin=Math.min(8,Math.floor((layout.padding||0)/2),x,y,layout.width-x-w,layout.height-y-h);
    }
    for(let i=0;i<ordered.length;i++) {
        const item=ordered[i],{x,y,w,h}=item.rect;
        for(let j=i+1;j<ordered.length;j++) {
            const other=ordered[j],r=other.rect;
            if(r.x>=x+w+16) break;
            const gap=Math.max(r.x-x-w,y-r.y-r.h,r.y-y-h);
            if(gap<0) return [];
            const half=Math.floor(gap/2);
            item.margin=Math.min(item.margin,half);
            other.margin=Math.min(other.margin,half);
        }
    }
    return items;
}

// Repeat edge texels (including alpha) into unused padding for mipmaps.
export function extendEdges(ctx,{x,y,w,h},n) {
    if(!n) return;
    const stride=w+2*n;
    const patch=ctx.getImageData(x-n,y-n,stride,h+2*n);
    const pixels=new Uint32Array(patch.data.buffer,patch.data.byteOffset,patch.data.length/4);
    for(let row=n;row<n+h;row++) {
        const left=row*stride, right=left+n+w;
        pixels.fill(pixels[left+n],left,left+n);
        pixels.fill(pixels[right-1],right,right+n);
    }
    for(let i=0;i<n;i++) {
        pixels.copyWithin(i*stride,n*stride,(n+1)*stride);
        pixels.copyWithin((n+h+i)*stride,(n+h-1)*stride,(n+h)*stride);
    }
    ctx.putImageData(patch,x-n,y-n);
}


// Up to four bitmaps are live at once. Commit in slot order and close unused
// bitmaps even when drawing is cancelled or the graphics context disappears.
// KTX1, little-endian 2D RGBA8 with one level. Keep the header and metadata.
export function rgbaOffset(bytes,width,height) {
    if(bytes.byteLength<68) return 0;
    const words=new DataView(bytes);
    const expected=[0x58544bab,0xbb313120,0x0a1a0a0d,0x04030201,0x1401,1,0x1908,0x8058,0x1908,width,height,0,0,1];
    if(expected.some((n,i)=>words.getUint32(4*i,true)!==n) || words.getUint32(56,true)>1) return 0;
    const offset=68+words.getUint32(60,true);
    const size=width*height*4;
    return offset%4===0 && offset+size===bytes.byteLength && words.getUint32(offset-4,true)===size ? offset : 0;
}

export async function paintAtlas({bytes,width,height,targets,meshes,ktx},load,signal) {
    const offset=ktx?rgbaOffset(bytes,width,height):0;
    if(ktx && !offset) return null;
    const source=ktx?null:await decodeImage(bytes);
    let canvas,ctx;
    try {
        if(source && (source.width!==width || source.height!==height)) return null;
        canvas=new OffscreenCanvas(width,height);
        ctx=canvas.getContext('2d',{willReadFrequently:true});
        if(ktx) ctx.putImageData(new ImageData(new Uint8ClampedArray(bytes,offset),width,height),0,0);
        else ctx.drawImage(source,0,0);
    } finally {source?.close()}
    let skipped=0;
    for(let i=0;i<targets.length;i+=4) {
        signal?.throwIfAborted();
        const batch=targets.slice(i,i+4);
        const textures=await Promise.all(batch.map(async ({entry})=>{
            try {return await decodeImage(await load(entry.path))} catch {return null}
        }));
        try {
            for(let j=0;j<batch.length;j++) {
                signal?.throwIfAborted();
                const {rect,entry,paired,margin}=batch[j];
                if(!textures[j]) {skipped++;continue}
                try {
                    await render(ctx,rect,entry,meshes,paired,textures[j]);
                    extendEdges(ctx,rect,margin);
                } catch {skipped++}
            }
        } finally {for(const texture of textures) texture?.close()}
    }
    if(skipped===targets.length || ctx.isContextLost?.()) return null;
    if(ktx) {
        const pixels=ctx.getImageData(0,0,width,height).data;
        if(ctx.isContextLost?.()) return null;
        return {blob:new Blob([bytes.slice(0,offset),pixels],{type:'image/ktx'}),complete:!skipped};
    }
    const blob=await canvas.convertToBlob({type:'image/png'});
    return blob.size && !ctx.isContextLost?.()?{blob,complete:!skipped}:null;
}

// The original response stays lazy so a versioned cache hit costs no atlas request.
export async function overlay(page,getOriginal,layout,images,registry,pairs,signal,load,identity,cache,worker,pairedOnly=false,excluded=new Set()) {
    const {width,height}=layout;
    if(width*height>33554432) return getOriginal();
    const meshes=await registry.snapshot();
    const targets=planAtlas(layout,images,pairs,meshes).filter(item=>item.entry && (item.paired || (!pairedOnly && !excluded.has(category(item.rect.key)))));
    if(!targets.length) return getOriginal();
    for(const item of targets) {
        const key=item.rect.key;
        if(!item.paired && key.startsWith('Cliffs'))
            item.entry=images[seasonal(key.split('/')[0]+'/cliff_0',excluded)] ?? item.entry;
        else if(seasonal(key,excluded)!==key)
            item.entry=material(images,seasonal(key,excluded)) ?? item.entry;
    }
    const start=cacheGeneration();
    const wrap=blob=>new page.Response(blob,{headers:{'Content-Type':blob.type}});
    let key;
    if(cache) try {
        const plan=targets.map(({rect,entry,paired,margin})=>[rect,entry,paired,margin,lookup(meshes,rect.key)]);
        key=await atlasKey([identity,width,height],plan);
        if(key) {
            /*DEV const lookupStart=performance.now();*/const hit=await Promise.race([cachedAtlas(key,width,height),new Promise(resolve=>setTimeout(resolve,300))]);
            signal?.throwIfAborted();
            /*DEV profiler.timed(hit?"Атлас · кэш":"Атлас · промах",lookupStart,hit?.size);*/if(hit && start===cacheGeneration()) return wrap(hit);
        }
    } catch {signal?.throwIfAborted()}
    const response=await getOriginal();
    if(!response.ok || response.status===206) return response;
    const payload={ktx:/\.ktx$/i.test(identity?.[2]),width,height,targets,meshes,bytes:await response.clone().arrayBuffer()};
    signal?.throwIfAborted();
    /*DEV const paintStart=performance.now();let fallback=false;*/let result;
    if(worker) try {
        result=await worker(payload,load,signal);
    } catch {signal?.throwIfAborted()}
    if(result===undefined) {/*DEV fallback=true;*/
        if(!payload.bytes.byteLength) payload.bytes=await response.clone().arrayBuffer();
        result=await paintAtlas(payload,load,signal);
    }
    signal?.throwIfAborted();
    /*DEV profiler.timed(!result?"Атлас · без замены":fallback?"Атлас · основной поток":"Атлас · worker",paintStart,result?.blob.size);*/if(!result) return response;
    if(key && result.complete) saveAtlas(key,result.blob,start).catch(()=>{});
    return wrap(result.blob);
}
