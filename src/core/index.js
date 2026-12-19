import {installFlash} from './flash.js';
import {category, seasonal} from '../maps/preferences.js';
import {clearCache} from '../maps/cache.js';
import {createHotswap} from './hotswap.js';
import Resources from './resources.js';

// The two document_start scripts can run in either order.
const nativeFetch = window.fetch.bind(window);
const disabled=new Set();
window.addEventListener('pixelpast:clear',async()=>{
    let ok=true;
    try {await clearCache()} catch {ok=false}
    window.dispatchEvent(new CustomEvent('pixelpast:cleared',{detail:ok}));
});
const root = new Promise(resolve => {
    function receive(event) {
        let config;
        try {config=JSON.parse(event.detail);} catch {return;}
        if (!Array.isArray(config?.disabled)) return;
        if (!/^chrome-extension:\/\/[a-p]{32}\/$/.test(config.root)) return;
        window.removeEventListener('pixelpast:root', receive);
        clearTimeout(timer);
        for (const key of config.disabled) disabled.add(key);
        resolve(config.root);
    }
    const timer = setTimeout(() => resolve(null), 3000);
    window.addEventListener('pixelpast:root', receive);
    window.dispatchEvent(new Event('pixelpast:ready'));
});

root.then(base=>{
    if(base && !disabled.has('flashUI') && typeof document!=='undefined') installFlash();
});

// Share reads between simultaneous atlases. Bound retained compressed data.
const cache = new Map();
async function load(path) {
    const base = await root;
    if (!base) throw Error('PixelPast extension unavailable');
    if (!cache.has(path)) {
        const pending = nativeFetch(base + path, {credentials:'omit',signal:AbortSignal.timeout(5000)})
            .then(response => {
                if (!response.ok) throw Error(path);
                return response.arrayBuffer();
            });
        cache.set(path,pending);
        pending.catch(() => {
            if (cache.get(path) === pending) cache.delete(path);
        });
    }
    const result = cache.get(path);
    cache.delete(path);
    cache.set(path,result);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    return result;
}
const hotswap=createHotswap(window,(name,path)=>resources.readFile(name,path),PIXELPAST_MATERIALS.variants);
const resources=new Resources(window, PIXELPAST_FILES, PIXELPAST_MATERIALS, load, PIXELPAST_REVISION,root.then(()=>disabled),hotswap.observe);
window.addEventListener('pixelpast:grades',event=>{
    let next;
    try {next=JSON.parse(event.detail);} catch {return;}
    if(!next || typeof next!=='object') return;
    const prev=new Map();
    for(const entry of [...disabled]) {
        if(!entry.startsWith('grade:')) continue;
        const [unit,grade]=entry.slice(6).split('=');
        prev.set(unit,grade);
        disabled.delete(entry);
    }
    const clean={};
    for(const [unit,grade] of Object.entries(next)) {
        if(/^(hulls|turrets)\/[a-z0-9_-]+$/i.test(unit) && /^m[0-2]$/.test(grade)) {
            clean[unit]=grade;
            disabled.add('grade:'+unit+'='+grade);
        }
    }
    resources.dropGroups();
    const touched=new Set([...prev.keys(),...Object.keys(clean)]);
    for(const unit of touched) {
        const nextGrade=clean[unit]||'m3';
        if((prev.get(unit)||'m3')!==nextGrade) hotswap.swap(unit,nextGrade).catch(()=>{});
    }
});

root.then(base=>{
    if(!base || !window.requestIdleCallback || disabled.has('maps')) return;
    window.requestIdleCallback(()=>{
        for(const key of ['Land Tiles/asp_1','Land Tiles/grass','Trees/tree01','Cliffs/cliff_0']) {
            if(disabled.has(category(key))) continue;
            const images=PIXELPAST_MATERIALS.images;
            const entry=images[seasonal(key,disabled)]||images[key];
            if(entry) load(entry.path).catch(()=>{});
        }
    });
});
