import {category,atlasVariants} from '../maps/preferences.js';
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
        // Preflighted files have already passed structural checks during packaging.
        // Match the exact bytes once and share verification across IDs and versions.
        const checked=new Map();
        async function part(name,path) {
            const expected=materials.verified?.[path];
            /*DEV const label=profiler.model(path),readStart=performance.now();*/
            const bytes=await load(path);
            /*DEV if(expected) profiler.timed(label+" · чтение",readStart,bytes.byteLength);const verifyStart=performance.now();*/
            if(!expected) return {bytes,type:await validateResource(name,bytes)};
            const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
            const hash=Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('');
            if(hash!==expected.hash) throw Error('Packaged model checksum mismatch');
            /*DEV profiler.timed(label+" · SHA-256",verifyStart,bytes.byteLength);*/
            return {bytes,type:expected.type};
        }
        function verified(name,path) {
            if(!materials.verified?.[path]) return part(name,path);
            if(!checked.has(path)) {
                const pending=part(name,path);
                checked.set(path,pending);
                pending.catch(()=>checked.delete(path));
            }
            return checked.get(path);
        }
        this.prepareModels=(off,idle)=>{
            const queue=Object.keys(materials.verified||{}).filter(path=>{
                const [,type,name]=path.split('/');
                const tank=type==='turrets'||type==='hulls';
                return !off.has(type) && !(tank && (off.has('*') || off.has(type+'/'+name)));
            });
            if(!queue.length) return;
            async function step() {
                const paths=queue.splice(0,4).filter(path=>!checked.has(path));
                await Promise.allSettled(paths.map(async path=>{
                    /*DEV const begin=performance.now();*/
                    await verified(path.split('/').pop(),path);
                    /*DEV profiler.timed("Фон · части моделей",begin);*/
                }));
                if(queue.length) idle(step);
            }
            idle(step);
        };
        const registry = new MeshRegistry(materials);
        const pairs=new Pairs(materials);
        const maps = new Map();
        const originalFetch = page.fetch.bind(page);
        const decoded=new Map();
        const report=detail=>page.dispatchEvent?.(new CustomEvent('pixelpast:stats',{detail}));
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
                    /*DEV if(file==="map.bin") profiler.map();*/const mapKey=key+'/'+version;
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
                                if (!excluded.has(category(lib.name+'/')) && pairs.prepare(resource,lib)) {
                                    return new page.Response(JSON.stringify(lib),{headers:{'Content-Type':'application/json'}});
                                }
                            } catch (error) {
                                signal?.throwIfAborted();
                                report('errors'); console.warn('[PixelPast]',file,error);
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
                            if(!decoded.has(data)) {
                                if(decoded.size>=32) decoded.delete(decoded.keys().next().value);
                                decoded.set(data,unpack(data));
                            }
                            return new page.Response(decoded.get(data),{headers:{'Content-Type':'application/octet-stream'}});
                        }
                        const request=originalFetch(input, init);
                        registry.track(resource,request);
                        return request;
                    }

                    if (file === 'map.bin') {
                        // Publish the pending layout before either fetch can finish.
                        const request=originalFetch(input,init);
                        report(key);
                        remember(mapKey,request);
                        return request;
                    }
                    const atlas=/^(atlas\d*)\.(?:webp|png|jpe?g|ktx)$/i.exec(file);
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
                            if(!layout) {report('unknown');return original()}
                            if(libraries.size) {
                                const limit=new Promise(resolve=>setTimeout(resolve,1500));
                                await read(Promise.race([Promise.allSettled([...libraries]),limit]),signal);
                            }
                            const result=await overlay(page,original,layout,materials.images,registry,pairs,signal,load,
                                [revision,mapKey,file,!excluded.has('buildings'),!excluded.has('maps')],
                                !excluded.has('cache') && !/\.ktx$/i.test(file),runWorker,excluded.has('maps') || excluded.has('map:'+key),excluded);
                            if(/\.ktx$/i.test(file) && result.headers?.get('content-type')!=='image/ktx') report('ktx');
                            return result;
                        } catch(error) {
                            signal?.throwIfAborted();
                            report('errors'); console.warn('[PixelPast]',file,error);
                            return original();
                        }
                    }
                    let group=files[key];
                    let native;
                    const original=()=>native??=originalFetch(input,init);
                    if(/^atlas[\w-]*\.ktx$/i.test(file)) report('ktx');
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
                    if(!group && file==='meta.info' && !excluded.has('maps') && !excluded.has('map:'+key)) {
                        const response=await original();
                        if(response.status===200) try {
                            const files=await response.clone().json();
                            const variants=atlasVariants(files);
                            if(variants?.length<files?.length) return page.Response.json(variants);
                        } catch {signal?.throwIfAborted()}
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
                            /*DEV const modelStart=performance.now();*/
                            const data=await verified(name,path);
                            /*DEV if(linked) profiler.timed(profiler.model(path)+" · ожидание части",modelStart,data.bytes.byteLength);*/
                            /*DEV if(linked) profiler.timed("Модель · чтение и проверка частей",modelStart,data.bytes.byteLength);*/return [name,data];
                        });
                        groups.set(batch, Promise.all(pending).then(entries => ({data: Object.fromEntries(entries), served: new Set()})).catch(error => {
                            report('errors'); console.warn('[PixelPast]', key, error);
                            return {failed:true,served:new Set(),data:linked ? group : {[file]:true}};
                        }));
                    }
                    const job = groups.get(batch);
                    /*DEV const groupStart=performance.now();*/
                    const parts = await read(job, signal);
                    /*DEV if(linked) profiler.timed(profiler.model(linked)+" · ожидание комплекта",groupStart);*/
                    if (parts) {
                        // Keep verified model sets in the bounded session cache.
                        if (parts.served.add(file).size === Object.keys(parts.data).length) {
                            if ((parts.failed || !linked || revision==='dev' || excluded.has('cache')) && groups.get(batch) === job) groups.delete(batch);
                        }
                        if(!parts.failed) {
                            const {bytes,type}=parts.data[file];/*DEV if(linked) profiler.record("Модель · выдано частей",0,bytes.byteLength);*/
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
