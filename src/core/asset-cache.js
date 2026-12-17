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

export class AssetMemory {
    constructor(limit=128*1024**2) {
        this.limit=limit;
        this.clear();
    }
    clear(){this.entries=new Map();this.size=0}
    get(key) {
        const item=this.entries.get(key);
        if(item) {
            this.entries.delete(key);
            this.entries.set(key,item);
        }
        return item;
    }
    put(key,item) {
        if(item.size>this.limit || this.entries.has(key)) return;
        while(this.size+item.size>this.limit || this.entries.size>=4096) {
            const oldest=this.entries.keys().next().value;
            this.size-=this.entries.get(oldest).size;
            this.entries.delete(oldest);
        }
        this.entries.set(key,item);
        this.size+=item.size;
    }
}

const memory=new AssetMemory(), active=new Map(), reads=new Map();
const popular=new Map();
let batch=[],historyTimer;
export function clearAssets() {
    memory.clear();
    popular.clear();
    clearTimeout(historyTimer);
    historyTimer=null;
    active.clear();
    reads.clear();
    return writeAsset(null,null,++epoch);
}

// Queue all reads from this turn before creating the transaction.
function lookupAsset(key) {
    if(reads.has(key)) return reads.get(key);
    const job=new Promise((resolve,reject)=>{
        batch.push({key,resolve,reject});
        if(batch.length===1) queueMicrotask(flushReads);
    });
    reads.set(key,job);
    const done=()=>{if(reads.get(key)===job) reads.delete(key)};
    job.then(done,done);
    return job;
}

async function flushReads() {
    const queue=batch;
    batch=[];
    try {
        const db=await openAssets();
        for(let i=0;i<queue.length;i+=64) {
            const group=queue.slice(i,i+64);
            const store=db.transaction('files').objectStore('files');
            /*DEV profiler.record("IDB · транзакции");profiler.batch(group.length);*/
            for(const {key,resolve,reject} of group) {
                const req=store.get(key);
                req.onerror=()=>reject(req.error);
                req.onsuccess=()=>resolve(req.result);
            }
        }
    } catch (error) {for(const item of queue) item.reject(error)}
}

// The usage store already exists in 2.4.1. Only remember versioned public
// cache keys, never new requests. A missing entry cannot trigger a download.
function noteUse(key) {
    if(!key.endsWith('\n*/*')) return;
    if(popular.size>=2048 && !popular.has(key)) return;
    popular.set(key,(popular.get(key)||0)+1);
    const start=epoch;
    historyTimer??=setTimeout(async()=>{
        historyTimer=null;
        try {
            const db=await openAssets();
            if(start!==epoch) return;
            const hot=[...popular].sort((a,b)=>b[1]-a[1]).slice(0,128);
            db.transaction('usage','readwrite').objectStore('usage').put(hot,'frequent');
        } catch {}
    },3000);
}

function valid(item) {
    return item?.blob instanceof Blob && item.size===item.blob.size &&
        item.size>0 && item.size<=maxFile && Array.isArray(item.headers);
}

export async function warmAssets(idle) {
    const start=epoch;
    const db=await openAssets();
    const history=await new Promise((resolve,reject)=>{
        const req=db.transaction('usage').objectStore('usage').get('frequent');
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    });
    if(!Array.isArray(history) || start!==epoch) return;
    const keys=[];
    for(const [key,count] of history.slice(0,128)) {
        if(typeof key!=='string' || !Number.isFinite(count) || count<=0 ||
            assetKey(key.split('\n')[0])!==key) continue;
        popular.set(key,(popular.get(key)||0)+Math.floor(Math.min(100,count)/2));
        keys.push(key);
    }
    let remaining=16*1024**2;
    async function step() {
        if(start!==epoch || !remaining) return;
        const next=keys.splice(0,8).filter(key=>!memory.entries.has(key) && !active.has(key));
        await Promise.allSettled(next.map(async key=>{
            const item=await lookupAsset(key);
            if(!valid(item) || item.size>remaining || item.size>1024**2 || start!==epoch) return;
            remaining-=item.size;
            const bytes=await item.blob.arrayBuffer();
            if(start!==epoch || memory.entries.has(key)) return;
            memory.put(key,{bytes,size:item.size,headers:item.headers,warm:true});
            /*DEV profiler.record("Фон · подготовлено",0,item.size);*/
        }));
        if(keys.length && start===epoch) idle(step);
    }
    idle(step);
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
    memory.put(key,item);
    /*DEV const writeStart=performance.now();*/writeAsset(key,item,start).then(()=>{
        /*DEV if(start===epoch) profiler.timed("IDB · сохранение",writeStart,item.size);*/
    }).catch(()=>{/*DEV profiler.record("IDB · ошибка сохранения");*/});
    return item;
}

function localResponse(item,key) {
    const response=new Response(item.bytes??item.blob,{headers:item.headers});
    Object.defineProperty(response,'url',{value:key.split('\n')[0]});
    return response;
}

function waitFor(job,signal) {
    if(!signal) return job;
    signal.throwIfAborted();
    let cancel;
    const aborted=new Promise((_,reject)=>{
        cancel=()=>reject(signal.reason);
        signal.addEventListener('abort',cancel,{once:true});
    });
    return Promise.race([job,aborted]).finally(()=>signal.removeEventListener('abort',cancel));
}

async function retrieve(key,network,signal,start) {
    /*DEV const began=performance.now();*/
    let timer;
    try {
        const item=await waitFor(Promise.race([
            lookupAsset(key),
            new Promise(resolve=>{timer=setTimeout(()=>{/*DEV profiler.record("IDB · таймаут");*/resolve()},150)})
        ]),signal);
        signal?.throwIfAborted();
        if(start===epoch && valid(item)) {
            /*DEV const bodyStart=performance.now();*/
            // Materialize the disk-backed Blob only once for this group of callers.
            const bytes=await waitFor(item.blob.arrayBuffer(),signal);
            const ready={bytes,size:item.size,headers:item.headers};
            const response=localResponse(ready,key);
            if(start===epoch) memory.put(key,ready);
            /*DEV profiler.timed("IDB · попадание",began,item.size);profiler.timed("IDB · из них чтение тела",bodyStart,item.size);*/
            return {response,ready};
        }
    } catch {/*DEV profiler.record("IDB · ошибка чтения");*/signal?.throwIfAborted()}
    finally {clearTimeout(timer)}
    /*DEV profiler.timed("IDB · промах",began);const requestStart=performance.now();*/
    const response=await network();
    /*DEV profiler.timed("CDN · до заголовков",requestStart);*/
    const ready=capture(response,key,start).catch(()=>{/*DEV profiler.record("IDB · ошибка сохранения");*/});
    return {response,ready};
}

export function assetFetch(native,base,settings) {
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
        const start=epoch;
        noteUse(key);
        const hit=memory.get(key);
        if(hit) {
            /*DEV profiler.record("RAM · попадание",0,hit.size);if(hit.warm) profiler.record("Фон · использовано",0,hit.size);*/
            hit.warm=false;
            return localResponse(hit,key);
        }
        const pending=active.get(key);
        if(pending) {
            /*DEV const joined=performance.now();*/
            const item=await waitFor(pending,signal);
            signal?.throwIfAborted();
            if(item && start===epoch) {
                /*DEV profiler.timed("Запросы · объединено",joined,item.size);*/
                return localResponse(item,key);
            }
            // The first consumer may have cancelled or received an uncacheable response.
            return network();
        }
        const first=retrieve(key,network,signal,start);
        const shared=first.then(result=>result.ready).catch(()=>undefined);
        active.set(key,shared);
        shared.then(()=>{if(active.get(key)===shared) active.delete(key)});
        return (await first).response;
    };
}
