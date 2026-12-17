import {recognize} from '../tanks/recognize.js';
import {runWorker} from '../maps/worker.js';
import {Pairs} from '../maps/pairs.js';
import {unpack, MeshRegistry} from '../maps/uv.js';
import {validateResource} from './images.js';
import {layouts, overlay} from '../maps/atlas.js';
// The client encodes the high word, three parts of the low word and version in octal.
export function resourceKey(input, base) {
    const url = new URL(input?.url ?? input, base);
    const match = url.pathname.match(/\/([0-7]+)\/([0-7]+)\/([0-7]+)\/([0-7]+)\/([0-7]+)\/([^/]+)$/);
    if (!match) return;
    const [high, mid, byte, last] = match.slice(1, 5).map(n => parseInt(n, 8));
    if (high > 0xffffffff || mid > 65535 || byte > 255 || last > 255) return;
    const id = (BigInt(high) << 32n) + BigInt(mid * 65536 + byte * 256 + last);
    const file = decodeURIComponent(match[6]);
    const key = String(id);
    return {key, file, version: match[5]};
}

// A cancelled consumer must not cancel the other files in a shared model.
async function read(promise, signal) {
    if (!signal) return promise;
    signal.throwIfAborted();
    let abort;
    const cancelled = new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
    });
    try {
        return await Promise.race([promise, cancelled]);
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

export default class Resources {
    constructor(page, files, materials, load, revision='dev', disabled) {
        const registry = new MeshRegistry(materials);
        const pairs=new Pairs(materials);
        const maps = new Map();
        const originalFetch = page.fetch.bind(page);
        const groups = new Map();
        const detected=new Map();
        const profiles=materials.profiles || [];
        const libraries = new Set();
        const remember = (key, request) => {
            if (!maps.has(key) && maps.size >= 8) maps.delete(maps.keys().next().value);
            const pending = Promise.resolve(request).then(async response => {
                if (!response.ok || response.status===206) throw Error('Map unavailable');
                return layouts(await response.clone().arrayBuffer());
            }).catch(()=>new Map());
            maps.set(key,pending);
            pending.then(data=>{
                if(!data.size && maps.get(key)===pending) maps.delete(key);
            });
        };
        page.fetch = async (input, init) => {
            const headers=init?.headers ?? input?.headers;
            if(headers && new Headers(headers).has('range')) return originalFetch(input,init);
            if ((init?.method ?? input?.method ?? 'GET').toUpperCase() === 'GET') {
                let resource;
                try {
                    resource = resourceKey(input, page.document.baseURI);
                } catch {
                    // Let native fetch handle malformed URLs.
                }
                if (resource) {
                    const {key, file, version} = resource;
                    const signal = init?.signal === undefined ? input?.signal : init.signal;
                    signal?.throwIfAborted();
                    const excluded=await disabled ?? new Set();
                    signal?.throwIfAborted();
                    const mapKey=key+'/'+version;
                    const mapFile=file==='library.json'||file==='map.bin'||/^atlas\d*\./i.test(file)||
                        (/\.3ds$/i.test(file)&&file!=='object.3ds');
                    if(mapFile && excluded.has('maps') && excluded.has('buildings')) return originalFetch(input,init);
                    if (file==='library.json') {
                        if(excluded.has('buildings')) return originalFetch(input,init);
                        const pending=originalFetch(input,init).then(async response=>{
                            if (!response.ok) return response;
                            try {
                                const lib=await response.clone().json();
                                await registry.observe(resource,response,lib);
                                signal?.throwIfAborted();
                                if (pairs.prepare(resource,lib)) {
                                    return new page.Response(JSON.stringify(lib),{headers:{'Content-Type':'application/json'}});
                                }
                            } catch (error) {
                                signal?.throwIfAborted();
                                console.warn('[PixelPast]',file,error);
                            }
                            return response;
                        });
                        libraries.add(pending);
                        try {return await pending;} finally {libraries.delete(pending);}
                    }
                    if (/\.3ds$/i.test(file) && file !== 'object.3ds') {
                        if(excluded.has('buildings')) return originalFetch(input,init);
                        const data=pairs.model(resource);
                        if(data) {
                            return new page.Response(unpack(data),{headers:{'Content-Type':'application/octet-stream'}});
                        }
                        const request=originalFetch(input, init);
                        registry.track(resource,request);
                        return request;
                    }

                    if (file === 'map.bin') {
                        // Publish the pending layout before either fetch can finish.
                        const request=originalFetch(input,init);
                        remember(mapKey,request);
                        return request;
                    }
                    const atlas=/^(atlas\d*)\.(?:webp|png|jpe?g)$/i.exec(file);
                    if(atlas) {
                        let request;
                        const original=()=>request??=originalFetch(input,init);
                        try {
                            if(!maps.has(mapKey)) {
                                const url=new URL(input?.url??input,page.document.baseURI);
                                if(url.hostname.endsWith('.tankionline.com') && url.protocol==='https:') {
                                    url.pathname=url.pathname.replace(/[^/]+$/, 'map.bin');
                                    remember(mapKey,originalFetch(url,{credentials:'omit',signal:AbortSignal.timeout(5000)}));
                                }
                            }
                            const map=await read(Promise.resolve(maps.get(mapKey)),signal);
                            const layout=map?.get(atlas[1].toLowerCase()+'.webp');
                            if(!layout) return original();
                            if(libraries.size) {
                                const limit=new Promise(resolve=>setTimeout(resolve,1500));
                                await read(Promise.race([Promise.allSettled([...libraries]),limit]),signal);
                            }
                            return await overlay(page,original,layout,materials.images,registry,pairs,signal,load,
                                [revision,mapKey,file,!excluded.has('buildings'),!excluded.has('maps')],
                                !excluded.has('cache'),runWorker,excluded.has('maps'));
                        } catch(error) {
                            signal?.throwIfAborted();
                            console.warn('[PixelPast]',file,error);
                            return original();
                        }
                    }
                    let group=files[key];
                    let native;
                    const original=()=>native??=originalFetch(input,init);
                    if(!group && profiles.length && !excluded.has('*') && !(excluded.has('turrets') && excluded.has('hulls'))) {
                        // Keep a version native when the first part arrived before metadata.
                        if(!detected.has(mapKey) && /^(object\.a3d|lightmap[.-])/.test(file)) {
                            if(detected.size>=128) detected.delete(detected.keys().next().value);
                            detected.set(mapKey,null);
                        }
                        if(file==='meta.info' && !detected.has(mapKey)) {
                            if(detected.size>=128) detected.delete(detected.keys().next().value);
                            const job=original().then(response=>recognize(response,profiles,originalFetch)).catch(()=>null);
                            detected.set(mapKey,job);
                        }
                        if(detected.get(mapKey)) group=files[await read(detected.get(mapKey),signal)];
                    }
                    if(!group || !Object.hasOwn(group,file)) return original();
                    const [,category,name]=group[file].split('/');
                    const tank=category==='turrets'||category==='hulls';
                    if(excluded.has(category) || (tank && (excluded.has('*') || excluded.has(category+'/'+name))))
                        return original();
                    const linked = group['object.3ds'] || group['object.a3d'];
                    const batch = key + '/' + version + (linked ? '' : '/' + file);
                    // Only serve a replacement after all matching parts are available.
                    if (!groups.has(batch)) {
                        if (groups.size >= 32) groups.delete(groups.keys().next().value);
                        const pending = Object.entries(linked ? group : {[file]: group[file]}).map(async ([name,path])=>{
                            const bytes=await load(path);
                            return [name,{bytes,type:await validateResource(name,bytes)}];
                        });
                        groups.set(batch, Promise.all(pending).then(entries => ({data: Object.fromEntries(entries), served: new Set()})).catch(error => {
                            console.warn('[PixelPast]', key, error);
                            return {failed:true,served:new Set(),data:linked ? group : {[file]:true}};
                        }));
                    }
                    const job = groups.get(batch);
                    const parts = await read(job, signal);
                    if (parts) {
                        // Release binary data once the client has consumed the set.
                        if (parts.served.add(file).size === Object.keys(parts.data).length) {
                            if (groups.get(batch) === job) groups.delete(batch);
                        }
                        if(!parts.failed) {
                            const {bytes,type}=parts.data[file];
                            return new page.Response(bytes,{headers:{'Content-Type':type}});
                        }
                    }
                    return original();
                }
            }
            return originalFetch(input, init);
        };
    }
}
