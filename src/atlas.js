import {atlasKey, cachedAtlas, saveAtlas} from './cache.js';
import {lookup} from './uv.js';
import {decodeImage} from './images.js';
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
    for(const item of items) {
        const {x,y,w,h}=item.rect;
        let margin=Math.min(8, Math.floor((layout.padding||0)/2), x,y,layout.width-x-w,layout.height-y-h);
        for(const other of items) {
            if(other===item) continue;
            const r=other.rect;
            const gap=Math.max(x-r.x-r.w,r.x-x-w,y-r.y-r.h,r.y-y-h);
            if(gap<0) return []; // ambiguous layout, keep the original atlas
            margin=Math.min(margin,Math.floor(gap/2));
        }
        item.margin=margin;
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

export async function overlay(page, response, layout, images, registry, pairs, signal, load, identity) {
    if (!response.ok || response.status===206) return response;
    const {width,height}=layout;
    if(width*height>33554432) return response;
    const meshes=await registry.snapshot();
    const targets=planAtlas(layout,images,pairs,meshes);
    if (!targets.some(item=>item.entry)) return response;
    const bytes=await response.clone().arrayBuffer();
    let cacheKey;
    try {
        const plan=targets.map(({rect,paired,margin})=>[rect,paired,margin,lookup(meshes,rect.key)]);
        cacheKey=await atlasKey([identity,width,height],plan,bytes);
        if (cacheKey) {
            const hit=await Promise.race([cachedAtlas(cacheKey),new Promise(resolve=>setTimeout(resolve,300))]);
            signal?.throwIfAborted();
            if (hit) {
                console.debug('[PixelPast] atlas cache hit',identity[1]);
                return new page.Response(hit,{headers:{'Content-Type':hit.type}});
            }
        }
    } catch { signal?.throwIfAborted(); }
    const source=await decodeImage(bytes);
    let canvas,ctx;
    try {
        signal?.throwIfAborted();
        if (source.width!==width || source.height!==height) return response;
        canvas=new OffscreenCanvas(width,height);
        ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(source,0,0);
    } finally {source.close();}
    const counts={paired:0,facade:0,cliff:0,direct:0,uv:0,finish:0,skipped:0};
    // Read ahead in bounded batches. Draw in order, keeping only one decoded bitmap.
    const active=targets.filter(item=>item.entry);
    for (let i=0; i<active.length; i++) {
        if (i%8===0) {
            for (const item of active.slice(i,i+8)) {
                const key=item.rect.key;
                if (!item.paired && key.startsWith('Cliffs')) {
                    item.entry=images[key.split('/')[0]+'/cliff_0'] ?? item.entry;
                }
                item.bytes=load(item.entry.path).catch(()=>null);
            }
        }
        const {rect,entry,paired,margin,bytes}=active[i];
        signal?.throwIfAborted();

        try {
            const data=await bytes;
            active[i].bytes=null;
            signal?.throwIfAborted();
            if (!data) {counts.skipped++;continue;}
            const mode=await render(ctx,rect,entry,meshes,paired,data);
            extendEdges(ctx,rect,margin);
            counts[mode]++;
        } catch(error) {
            signal?.throwIfAborted();
            counts.skipped++;
            console.warn('[PixelPast]',rect.key,error);
        }
    }
    if(counts.skipped===active.length || ctx.isContextLost?.()) return response;
    signal?.throwIfAborted();
    const blob=await canvas.convertToBlob({type:'image/png'});
    signal?.throwIfAborted();
    if(!blob.size || ctx.isContextLost?.()) return response;
    if (!counts.skipped) saveAtlas(cacheKey,blob).catch(()=>{});
    console.debug('[PixelPast]', JSON.stringify(counts));
    return new page.Response(blob,{headers:{'Content-Type':blob.type}});
}
