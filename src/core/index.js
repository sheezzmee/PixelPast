import {assetFetch,clearAssets,warmAssets,configureCache} from './asset-cache.js';
import {category, seasonal} from '../maps/preferences.js';
import {clearCache} from '../maps/cache.js';
import Resources from './resources.js';

// The two document_start scripts can run in either order.
const nativeFetch = window.fetch.bind(window);
const disabled=new Set();
window.addEventListener('pixelpast:clear',async()=>{
    let ok=true;
    try {await Promise.all([clearCache(),clearAssets()])} catch {ok=false}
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
        configureCache(config.mode,navigator.deviceMemory,window.requestIdleCallback?.bind(window));
        /*DEV profiler.configure(!disabled.has("cache"));*/resolve(config.root);
    }
    const timer = setTimeout(() => resolve(null), 3000);
    window.addEventListener('pixelpast:root', receive);
    window.dispatchEvent(new Event('pixelpast:ready'));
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
const settings=root.then(base=>base?disabled:new Set(['cache']));
window.fetch=assetFetch(nativeFetch,document.baseURI,settings);
const resources=new Resources(window, PIXELPAST_FILES, PIXELPAST_MATERIALS, load, PIXELPAST_REVISION,root.then(()=>disabled));

root.then(base=>{
    if(!base || !window.requestIdleCallback) return;
    const idle=fn=>window.requestIdleCallback(fn);
    if(!disabled.has('cache')) {
        resources.prepareModels(disabled,idle);
        idle(()=>warmAssets(idle).catch(()=>{}));
    }
    if(disabled.has('maps')) return;
    window.requestIdleCallback(()=>{
        for(const key of ['Land Tiles/asp_1','Land Tiles/grass','Trees/tree01','Cliffs/cliff_0']) {
            if(disabled.has(category(key))) continue;
            const images=PIXELPAST_MATERIALS.images;
            const entry=images[seasonal(key,disabled)]||images[key];
            if(entry) load(entry.path).catch(()=>{});
        }
    });
});
