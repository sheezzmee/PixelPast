const capacity=1024**3;
const maxFile=64*1024**2;
let opening, epoch=0;

function openAssets() {
    if(!opening) opening=new Promise((resolve,reject)=>{
        const request=indexedDB.open('PixelPast-resources',1);
        request.onupgradeneeded=()=>{
            const db=request.result;
            db.createObjectStore('files').createIndex('age',['time','size']);
            db.createObjectStore('usage');
        };
        request.onerror=request.onblocked=()=>reject(Error('Resource cache unavailable'));
        request.onsuccess=()=>{
            const db=request.result;
            db.onclose=db.onversionchange=()=>{opening=null;db.close()};
            resolve(db);
        };
    });
    return opening;
}

// Update the byte counter in the same transaction, including across tabs.
// The age index is touched only when the budget is exceeded.
async function writeAsset(key,item,start) {
    const db=await openAssets();
    if(start!==epoch) return;
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(['files','usage'],'readwrite');
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error);
        const files=tx.objectStore('files'), usage=tx.objectStore('usage');
        if(!item) {files.clear();usage.clear();return}
        const exists=files.getKey(key);
        const count=usage.get('bytes');
        count.onsuccess=()=>{
            if(exists.result!==undefined) return;
            let total=(count.result||0)+item.size;
            const insert=()=>{
                files.put(item,key);
                usage.put(total,'bytes');
            };
            if(total<=capacity) return insert();
            const scan=files.index('age').openKeyCursor();
            scan.onsuccess=()=>{
                const cursor=scan.result;
                if(!cursor || total<=capacity*.95) return insert();
                files.delete(cursor.primaryKey);
                total-=cursor.key[1];
                cursor.continue();
            };
        };
    });
}

export function clearAssets() {
    return writeAsset(null,null,++epoch);
}

async function lookupAsset(key) {
    const db=await openAssets();
    return new Promise((resolve,reject)=>{
        const req=db.transaction('files').objectStore('files').get(key);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    });
}

export function assetKey(input,init,base) {
    const url=new URL(input?.url??input,base);
    if(!/^https:\/\/s(?:\.[a-z0-9-]+)*\.tankionline\.com$/.test(url.origin) ||
        !/^\/(?:[0-7]+\/){5}[^/]+$/.test(url.pathname) ||
        url.search || url.username || url.password) return;
    const option=name=>init?.[name]??input?.[name];
    if((option('method')||'GET').toUpperCase()!=='GET' ||
        !['default','force-cache'].includes(option('cache')||'default') ||
        option('credentials')==='include' || option('integrity') ||
        !['cors',undefined].includes(option('mode')) ||
        (option('redirect')??'follow')!=='follow') return;
    const headers=new Headers(option('headers'));
    for(const name of headers.keys()) if(name!=='accept') return;
    return url.origin+url.pathname+'\n'+(headers.get('accept')||'*/*');
}

async function capture(response,key,start) {
    if(response.status!==200 || response.redirected || !response.body ||
        /no-store|private|no-cache/i.test(response.headers.get('cache-control')) ||
        /text\/html/i.test(response.headers.get('content-type')) ||
        response.headers.has('content-range') ||
        Number(response.headers.get('content-length'))>maxFile ||
        (response.headers.get('vary')||'').split(',').some(v=>!['','origin','accept','accept-encoding'].includes(v.trim().toLowerCase()))) return;
    const blob=await response.clone().blob();
    if(!blob.size || blob.size>maxFile || start!==epoch) return;
    const headers=new Headers(response.headers);
    headers.delete('content-encoding');
    headers.set('content-length',String(blob.size));
    const item={blob,headers:[...headers],size:blob.size,time:Date.now()};
    /*DEV const writeStart=performance.now();*/await writeAsset(key,item,start);/*DEV if(start===epoch) profiler.timed("IDB · сохранение",writeStart,item.size);*/
    return item;
}

export function assetFetch(native,base,settings) {
    const saving=new Map();
    return async (input,init)=>{
        const network=()=>native(input,init);
        if(!globalThis.indexedDB) return network();
        let key;
        try {key=assetKey(input,init,base)} catch {return network()}
        if(!key || (await settings).has('cache')) {
            /*DEV profiler.bypass(input,init,key);*/
            return network();
        }
        const signal=init?.signal===undefined?input?.signal:init.signal;
        signal?.throwIfAborted();
        const start=epoch;/*DEV const began=performance.now();*/
        let timer;
        try {
            const item=await Promise.race([
                saving.get(key)?.job || lookupAsset(key),
                new Promise(resolve=>{timer=setTimeout(()=>{/*DEV profiler.record("IDB · таймаут");*/resolve()},150)})
            ]);
            signal?.throwIfAborted();
            if(start===epoch && item?.blob instanceof Blob && item.size===item.blob.size) {
                const result=new Response(item.blob,{headers:item.headers});
                // Model recognition resolves sibling files from response.url.
                Object.defineProperty(result,'url',{value:key.split('\n')[0]});
                /*DEV profiler.timed("IDB · попадание",began,item.size);*/return result;
            }
        } catch {/*DEV profiler.record("IDB · ошибка чтения");*/signal?.throwIfAborted()} finally {clearTimeout(timer)}
        /*DEV profiler.timed("IDB · промах",began);const requestStart=performance.now();*/const response=await network();/*DEV profiler.timed("CDN · до заголовков",requestStart);*/
        if(start===epoch && !saving.has(key)) {
            const job=capture(response,key,start).catch(()=>{/*DEV profiler.record("IDB · ошибка сохранения");*/return undefined});
            saving.set(key,{job});
            job.finally(()=>saving.delete(key));
        }
        return response;
    };
}
