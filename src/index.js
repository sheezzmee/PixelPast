import Resources from './resources.js';

// The two document_start scripts can run in either order.
const nativeFetch = window.fetch.bind(window);
const root = new Promise(resolve => {
    function receive(event) {
        if (!/^chrome-extension:\/\/[a-p]{32}\/$/.test(event.detail)) return;
        window.removeEventListener('pixelpast:root', receive);
        clearTimeout(timer);
        resolve(event.detail);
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
new Resources(window, PIXELPAST_FILES, PIXELPAST_MATERIALS, load);
