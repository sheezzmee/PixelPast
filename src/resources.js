import {Pairs} from './pairs.js';
import {unpack, MeshRegistry} from './uv.js';
import {validateResource} from './images.js';
import {layouts, overlay} from './atlas.js';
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

const vulcanRoot='https://s.eu.tankionline.com/624/106537/253/161/31656243506467/';
const vulcanFiles=['meta.info','object.a3d','lightmap.webp','lightmap-alpha-etc1.ktx','lightmap-astc.ktx','lightmap-etc1.ktx'];

// Keep a single result per page, including failure, so a tank never mixes skins.
async function loadVulcan(fetchFile) {
    const signal=AbortSignal.timeout(8000);
    const files=new Map();
    await Promise.all(vulcanFiles.map(async name=>{
        const response=await fetchFile(vulcanRoot+name,{signal,credentials:'omit'});
        if(response.status!==200) throw Error(name+' '+response.status);
        const bytes=await response.arrayBuffer();
        const type=await validateResource(name,bytes);
        if(name.endsWith('.ktx') && new DataView(bytes).getUint32(0)!==0xab4b5458)
            throw Error('Invalid KTX');
        files.set(name,{bytes,type});
    }));
    const meta=JSON.parse(new TextDecoder().decode(files.get('meta.info').bytes));
    for(const name of vulcanFiles.slice(1)) {
        if(meta.find(entry=>entry.name===name)?.size!==files.get(name).bytes.byteLength)
            throw Error('Unexpected size for '+name);
    }
    return files;
}

export default class Resources {
    constructor(page, files, materials, load, revision='dev', disabled) {
        const registry = new MeshRegistry(materials);
        const pairs=new Pairs(materials);
        const maps = new Map();
        const originalFetch = page.fetch.bind(page);
        let vulcan;
        const groups = new Map();
        const libraries = new Set();
        const remember = (key, request) => {
            if (!maps.has(key) && maps.size >= 8) maps.delete(maps.keys().next().value);
            const pending = request.then(async response => {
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
                    if (file==='library.json') {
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
                        const data=pairs.model(resource);
                        if(data) {
                            return new page.Response(unpack(data),{headers:{'Content-Type':'application/octet-stream'}});
                        }
                        const request=originalFetch(input, init);
                        registry.track(resource,request);
                        return request;
                    }
                    const mapKey = key + '/' + version;
                    if (file === 'map.bin') {
                        // Publish the pending layout before either fetch can finish.
                        const request=originalFetch(input,init);
                        remember(mapKey,request);
                        return request;
                    }
                    const atlas=/^(atlas\d*)\.(?:webp|png|jpe?g)$/i.exec(file);
                    if (atlas) {
                        const response=await originalFetch(input,init);
                        if (!response.ok || response.status===206) return response;
                        if (!maps.has(mapKey) && response.url) {
                            const url=new URL(response.url);
                            if (url.hostname.endsWith('.tankionline.com') && url.protocol==='https:') {
                                url.pathname=url.pathname.replace(/[^/]+$/, 'map.bin');
                                remember(mapKey,originalFetch(url,{credentials:'omit',signal:AbortSignal.timeout(5000)}));
                            }
                        }
                        const map=await read(Promise.resolve(maps.get(mapKey)),signal);
                        const layout=map?.get(atlas[1].toLowerCase()+'.webp');
                        if (!layout) return response;
                        try {
                            // The atlas may finish before a parallel library request.
                            if(libraries.size) {
                                const ready=Promise.allSettled([...libraries]);
                                const limit=new Promise(resolve=>setTimeout(resolve,1500));
                                await read(Promise.race([ready,limit]),signal);
                            }
                            return await overlay(page,response,layout,materials.images,registry,pairs,signal,load,[revision,mapKey,file]);
                        } catch (error) {
                            signal?.throwIfAborted();
                            console.warn('[PixelPast]',file,error);
                            return response;
                        }
                    }
                    if (key==='1728991437507' && vulcanFiles.includes(file)) {
                        const excluded=await disabled;
                        if(excluded?.has('*') || excluded?.has('turrets/vulcan')) return originalFetch(input,init);
                        vulcan ??= loadVulcan(originalFetch).catch(error=>{
                            console.warn('[PixelPast] Vulcan',error);
                            return null;
                        });
                        const asset=(await read(vulcan,signal))?.get(file);
                        if(!asset) return originalFetch(input,init);
                        return new page.Response(asset.bytes,{headers:{'Content-Type':asset.type}});
                    }
                    let group = files[key];
                    const part=group?.['object.3ds']?.match(/^resources\/((?:hulls|turrets)\/[^/]+)\//)?.[1];
                    if (part && disabled) {
                        const excluded=await disabled;
                        if (excluded.has('*') || excluded.has(part)) return originalFetch(input,init);
                        if (!excluded.has('tankA3d')) {
                            const base='resources/'+part+'/';
                            group={'meta.info':base+'a3d.info',
                                'lightmap.webp':group['lightmap.webp'],
                                'object.a3d':base+'object.a3d'};
                        }
                    }
                    if (file==='object.3ds' || file==='object.a3d' || /^lightmap.*\.(webp|ktx2?)$/i.test(file)) {
                        console.debug('[PixelPast]', key, file, group?.[file] ?? 'original');
                    }
                    if (group && Object.hasOwn(group, file)) {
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
                    }
                }
            }
            return originalFetch(input, init);
        };
    }
}
