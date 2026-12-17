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

// Hold nonessential work through the map request burst. A hard deadline
// prevents a stream of unrelated requests from postponing writes forever.
let quietAt=0,deadline=0;
function busyFor() {return Math.max(0,quietAt-performance.now())}
export function afterBurst(fn) {
    const delay=busyFor();
    if(delay) setTimeout(()=>afterBurst(fn),Math.ceil(delay));
    else fn();
}
const writes=new Map();
let writeTimer,queuedBytes=0;
function scheduleWrites() {
    if(!writes.size || writeTimer!=null) return;
    writeTimer=setTimeout(()=>{
        writeTimer=null;
        if(busyFor()) scheduleWrites();
        else flushWrites();
    },Math.max(20,Math.ceil(busyFor())));
}

function queueWrite(key,item) {
    if(writes.has(key)) return;
    if(writes.size>=512 || queuedBytes+item.size>maxFile) {
        /*DEV profiler.record("IDB · очередь заполнена");*/
        return;
    }
    writes.set(key,{item,time:performance.now()});
    queuedBytes+=item.size;
    scheduleWrites();
}

async function flushWrites(force=false) {
    const start=epoch;
    try {
        const db=await openAssets();
        if(start!==epoch || !writes.size || (!force && busyFor())) return;
        const entries=[];
        let size=0;
        for(const [key,value] of writes) {
            entries.push({key,...value});
            writes.delete(key);
            queuedBytes-=value.item.size;
            size+=value.item.size;
            if(!force && (entries.length>=32 || size>=8*1024**2)) break;
        }
        await commit(db,entries);
    } catch { /*DEV profiler.record("IDB · ошибка сохранения");*/ }
    finally {scheduleWrites()}
}

globalThis.addEventListener?.('pagehide',()=>{
    if(writes.size) flushWrites(true);
});

// The byte counter, duplicate checks and eviction share a transaction.
function commit(db,entries) {
    const began=performance.now();
    return new Promise((resolve,reject)=>{
        const tx=db.transaction(['files','usage'],'readwrite');
        tx.oncomplete=()=>{
            /*DEV if(entries) profiler.timed("IDB · пакет записи",began);*/
            /*DEV for(const entry of entries||[]) if(entry.inserted) profiler.timed("IDB · сохранение",began,entry.item.size);*/
            resolve();
        };
        tx.onabort=()=>reject(tx.error);
        const files=tx.objectStore('files'),usage=tx.objectStore('usage');
        if(!entries) {files.clear();usage.clear();return}
        for(const entry of entries) {
            /*DEV profiler.record("IDB · ожидание записи",began-entry.time,0,entry.time);*/
            entry.check=files.getKey(entry.key);
        }
        const count=usage.get('bytes');
        count.onsuccess=()=>{
            const fresh=entries.filter(entry=>entry.check.result===undefined);
            if(!fresh.length) return;
            let total=(count.result||0)+fresh.reduce((sum,e)=>sum+e.item.size,0);
            const insert=()=>{
                for(const entry of fresh) {
                    files.put(entry.item,entry.key);
                    entry.inserted=true;
                }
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

export class ReadDeadline {
    constructor(){this.recent=0}
    sample(ms){this.recent=Math.max(ms,this.recent*.97)}
    limit(battle){return Math.min(600,Math.max(battle?300:150,Math.ceil(2*this.recent+40)))}
}

const latency=new ReadDeadline();
const late=Symbol('timeout');
async function lookupTimed(key,signal) {
    const began=performance.now();
    const limit=latency.limit(busyFor()>0);
    const lookup=lookupAsset(key);
    let timer;
    try {
        const result=await waitFor(Promise.race([lookup,new Promise(resolve=>{
            timer=setTimeout(()=>resolve(late),limit);
        })]),signal);
        latency.sample(performance.now()-began);
        /*DEV profiler.timed("IDB · ожидание ключа",began);*/
        if(result!==late) return result;
        /*DEV profiler.record("IDB · таймаут");*/
        /*DEV lookup.then(value=>profiler.timed(valid(value)?"IDB · найдено после таймаута":"IDB · нет после таймаута",began),()=>profiler.record("IDB · ошибка после таймаута"));*/
    } finally {clearTimeout(timer)}
}

export class AssetMemory {
    constructor(limit=128*1024**2) {
        this.limit=limit;
        this.clear();
    }
    clear(){this.evicted=0;this.entries=new Map();this.size=0}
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
            this.entries.delete(oldest);this.evicted++;
        }
        this.entries.set(key,item);
        this.size+=item.size;
    }
}

const memory=new AssetMemory(), active=new Map(), reads=new Map();
const popular=new Map();
let batch=[],historyTimer;
export function clearAssets() {
    writes.clear();queuedBytes=0;clearTimeout(writeTimer);writeTimer=null;
    deadline=quietAt=latency.recent=0;
    promotions.clear();sequence++;mapHistory.clear();currentMap="";
    memory.clear();
    popular.clear();
    clearTimeout(historyTimer);
    historyTimer=null;
    active.clear();
    reads.clear();
    const start=++epoch;
    return openAssets().then(db=>start===epoch?commit(db,null):undefined);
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
                const fast=store.get('fast:'+key);
                fast.onerror=()=>reject(fast.error);
                fast.onsuccess=()=>{
                    if(valid(fast.result)) return resolve(fast.result);
                    const req=store.get(key);
                    req.onerror=()=>reject(req.error);
                    req.onsuccess=()=>resolve(req.result);
                };
            }
        }
    } catch (error) {for(const item of queue) item.reject(error)}
}

// The usage store already exists in 2.4.1. Only remember versioned public
// cache keys, never new requests. A missing entry cannot trigger a download.
const MiB=1024**2;
export function policyFor(mode,device) {
    const level=['eco','balanced','max'].includes(mode)?mode:
        device<=4?'eco':device>=8?'max':'balanced';
    const [ram,warm,keys,batch]={
        eco:[64,16,256,8],balanced:[128,32,512,16],max:[256,64,1024,32]
    }[level];
    return {level,ram:ram*MiB,warm:warm*MiB,keys,batch};
}

let policy=policyFor('balanced'),idleCallback;
let currentMap='',until=0,mapHistory=new Map(),sequence=0;
export function configureCache(mode,device,idle) {
    policy=policyFor(mode,device);
    memory.limit=policy.ram;
    idleCallback=idle;
    /*DEV profiler.memory(()=>({mode:policy.level,size:memory.size,limit:memory.limit,evicted:memory.evicted,timeout:latency.limit(busyFor()>0),queued:writes.size,count:memory.entries.size}));*/
}

export function recentAtlas(key) {
    const entry=memory.get('atlas:'+key);
    if(entry) {
        /*DEV profiler.record("Атлас · RAM",0,entry.size);*/
        return entry.blob;
    }
}
export function keepAtlas(key,blob) {
    memory.put('atlas:'+key,{blob,size:blob.size});
}

function selectMap(key) {
    quietAt=performance.now()+3000;
    deadline=quietAt+7000;
    currentMap=key;
    until=performance.now()+12000;
    sequence++;
    const entries=mapHistory.get(key)||new Map();
    mapHistory.delete(key);
    mapHistory.set(key,entries);
    if(mapHistory.size>8) mapHistory.delete(mapHistory.keys().next().value);
    if(entries.size && idleCallback) scheduleWarm([...entries.keys()],idleCallback,key);
}

function valid(item) {
    return item && (item.bytes instanceof ArrayBuffer ? item.bytes.byteLength===item.size :
        item.blob instanceof Blob && item.blob.size===item.size) &&
        item.size>0 && item.size<=maxFile && Array.isArray(item.headers);
}

// Keep original Blob records readable by 2.5.0. Fast copies participate in
// the same 1 GiB eviction budget and are cleared with the originals.
const small=64*1024;
const promotions=new Map();
let scheduled=false;
function promote(key,item,bytes,start) {
    if(item.bytes || bytes.byteLength>small || !idleCallback || start!==epoch ||
        promotions.size>=256) return;
    promotions.set('fast:'+key,{bytes,headers:item.headers,size:item.size,time:Date.now()});
    if(!scheduled) {
        scheduled=true;
        idleCallback(flushPromotions);
    }
}

async function flushPromotions() {
    const start=epoch;
    try {
        const db=await openAssets();
        if(start!==epoch || !promotions.size) {scheduled=false;return}
        if(busyFor()) {afterBurst(()=>idleCallback(flushPromotions));return}
        const tx=db.transaction(['files','usage'],'readwrite');
        const files=tx.objectStore('files'), usage=tx.objectStore('usage');
        const pending=[];
        for(const [key,item] of promotions) {
            promotions.delete(key);
            pending.push({key,item,check:files.getKey(key)});
            if(pending.length>=32) break;
        }
        const count=usage.get('bytes');
        count.onsuccess=()=>{
            let total=count.result||0;
            for(const {key,item,check} of pending) {
                if(check.result!==undefined || total+item.size>capacity) continue;
                check.inserted=true;
                files.put(item,key);
                total+=item.size;
            }
            usage.put(total,'bytes');
        };
        await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)});
        /*DEV for(const {check,item} of pending) if(check.inserted) profiler.record("ArrayBuffer · создано",0,item.size);*/
    } catch {
        /*DEV profiler.record("ArrayBuffer · ошибки сохранения");*/
        promotions.clear();
    }
    scheduled=promotions.size>0;
    if(scheduled) idleCallback(flushPromotions);
}
async function readBody(item) {
    return item.bytes??item.blob.arrayBuffer();
}
function noteUse(key) {
    if(performance.now()<deadline) quietAt=Math.min(deadline,Math.max(quietAt,performance.now()+750));
    if(key.split('\n')[0].endsWith('/map.bin')) selectMap(key.split('\n')[0]+'\n*/*');
    if(!key.endsWith('\n*/*')) return;
    if(currentMap && performance.now()<until) {
        const links=mapHistory.get(currentMap);
        if(links && links.size<1024) links.set(key,true);
    }
    if(popular.size>=4096 && !popular.has(key)) return;
    popular.set(key,(popular.get(key)||0)+1);
    const start=epoch;
    historyTimer??=setTimeout(async function persist(){
        try {
            const db=await openAssets();
            if(start!==epoch) return;
            if(busyFor()) {historyTimer=setTimeout(persist,Math.ceil(busyFor()));return}
            historyTimer=null;
            const hot=[...popular].sort((a,b)=>b[1]-a[1]).slice(0,1024);
            const store=db.transaction('usage','readwrite').objectStore('usage');
            store.put(hot,'frequent');
            store.put([...mapHistory].map(([key,links])=>[key,[...links.keys()]]),'maps26');
        } catch {historyTimer=null}
    },3000);
}

function safeKey(key) {
    try {return typeof key==='string' && key.length<=512 && assetKey(key.split('\n')[0])===key}
    catch {return false}
}

export async function warmAssets(idle) {
    const start=epoch;
    const db=await openAssets();
    const store=db.transaction('usage').objectStore('usage');
    const [history,maps]=await Promise.all(['frequent','maps26'].map(key=>new Promise((resolve,reject)=>{
        const req=store.get(key);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    })));
    if(start!==epoch) return;
    if(Array.isArray(maps)) for(const [key,links] of maps.slice(-8)) {
        if(!safeKey(key) || !Array.isArray(links)) continue;
        const list=mapHistory.get(key)||new Map();
        for(const resource of links.slice(0,1024)) {
            if(list.size<1024 && safeKey(resource)) list.set(resource,true);
        }
        mapHistory.set(key,list);
    }
    const keys=[];
    if(Array.isArray(history)) for(const [key,count] of history.slice(0,1024)) {
        if(!safeKey(key) || !Number.isFinite(count) || count<=0) continue;
        popular.set(key,(popular.get(key)||0)+Math.floor(Math.min(100,count)/2));
        keys.push(key);
    }
    if(currentMap) scheduleWarm([...mapHistory.get(currentMap).keys()],idle,currentMap);
    else scheduleWarm(keys,idle,'');
}

function scheduleWarm(list,idle,map) {
    const start=epoch,token=sequence;
    const keys=list.slice(0,policy.keys);
    let remaining=policy.warm;
    async function step() {
        if(start!==epoch || token!==sequence || !remaining) return;
        const next=keys.splice(0,policy.batch).filter(key=>!memory.entries.has(key) && !active.has(key));
        await Promise.allSettled(next.map(async key=>{
            /*DEV const warmStart=performance.now();*/const item=await lookupAsset(key);
            if(!valid(item) || item.size>remaining || item.size>MiB || start!==epoch || token!==sequence) return;
            remaining-=item.size;
            const bytes=await readBody(item);
            /*DEV profiler.timed(item.bytes?"Фон · ArrayBuffer":"Фон · Blob",warmStart,item.size);*/
            promote(key,item,bytes,start);
            if(start!==epoch || token!==sequence || memory.entries.has(key) || active.has(key)) return;
            if(memory.size+item.size>memory.limit) return;
            memory.put(key,{bytes,size:item.size,headers:item.headers,warm:true,map});
            /*DEV profiler.record(map?"Карта · подготовлено":"Фон · подготовлено",0,item.size);*/
        }));
        if(keys.length && start===epoch && token===sequence) idle(step);
    }
    if(keys.length) idle(step);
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
    /*DEV const bodyStart=performance.now();*/const blob=await response.clone().blob();
    /*DEV profiler.timed("CDN · чтение тела",bodyStart,blob.size);*/
    if(!blob.size || blob.size>maxFile || start!==epoch) return;
    const headers=new Headers(response.headers);
    headers.delete('content-encoding');
    headers.set('content-length',String(blob.size));
    const item={blob,headers:[...headers],size:blob.size,time:Date.now()};
    memory.put(key,item);
    queueWrite(key,item);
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
    try {
        const item=await lookupTimed(key,signal);
        signal?.throwIfAborted();
        if(start===epoch && valid(item)) {
            /*DEV const bodyStart=performance.now();*/
            // Materialize the disk-backed Blob only once for this group of callers.
            const bytes=await waitFor(readBody(item),signal);
            promote(key,item,bytes,start);
            const ready={bytes,size:item.size,headers:item.headers};
            const response=localResponse(ready,key);
            if(start===epoch) memory.put(key,ready);
            /*DEV profiler.timed("IDB · попадание",began,item.size);profiler.timed(item.bytes?"IDB · ArrayBuffer":"IDB · Blob",began,item.size);profiler.timed("IDB · из них чтение тела",bodyStart,item.size);*/
            return {response,ready};
        }
    } catch {/*DEV profiler.record("IDB · ошибка чтения");*/signal?.throwIfAborted()}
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
        const hit=memory.get(key)??writes.get(key)?.item;
        if(hit) {
            /*DEV profiler.record("RAM · попадание",0,hit.size);if(hit.warm) profiler.record(hit.map?"Карта · использовано":"Фон · использовано",0,hit.size);*/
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
