import {recentAtlas,keepAtlas,afterBurst} from '../core/asset-cache.js';
// This store belongs to the game origin. Only derived atlas images are stored.
const limit = 256 * 1024 * 1024;
let connection;
let generation=0;
export function cacheGeneration(){return generation}
function database() {
    if (!connection) {
        connection = new Promise((resolve,reject) => {
            const request = indexedDB.open('PixelPast-atlases',1);
            request.onupgradeneeded = () => {
                const store = request.result.createObjectStore('images');
                store.createIndex('age',['time','size']);
            };
            request.onerror = request.onblocked = () => reject(Error('Cache unavailable'));
            request.onsuccess = () => {
                const db=request.result;
                db.onversionchange=()=>{db.close(); connection=null;};
                resolve(db);
            };
        });
    }
    return connection;
}

export async function atlasKey(identity,targets) {
    if (!globalThis.crypto?.subtle) return;
    const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join('.');

    return digest(new TextEncoder().encode(JSON.stringify([identity,targets])));
}

export async function cachedAtlas(key,width,height) {
    const hit=recentAtlas(key);
    if(hit) return hit;
    const start=generation;
    if(!globalThis.indexedDB) return;
    const db=await database();
    return new Promise((resolve,reject)=>{
        const request=db.transaction('images').objectStore('images').get(key);
        request.onerror=()=>reject(request.error);
        request.onsuccess=async()=>{
            try {
                const entry=request.result;
                if(!(entry?.blob instanceof Blob) || entry.blob.type!=='image/png' ||
                    entry.blob.size!==entry.size) return resolve(null);
                const header=new DataView(await entry.blob.slice(0,24).arrayBuffer());
                if(header.getUint32(0)!==0x89504e47 || header.getUint32(16)!==width ||
                    header.getUint32(20)!==height) return resolve(null);
                resolve(entry.blob);
                const bytes=await entry.blob.arrayBuffer();
                if(start===generation) keepAtlas(key,new Blob([bytes],{type:'image/png'}));
            } catch {resolve(null)}
        };
    });
}

export async function saveAtlas(key,blob,start=generation) {
    if (!key || !blob.size || blob.size>limit || start!==generation) return;
    keepAtlas(key,blob);
    await new Promise(afterBurst);
    if(start!==generation) return;
    const db=await database();
    if(start!==generation) return;
    return new Promise((resolve,reject)=>{
        const tx=db.transaction('images','readwrite');
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error);
        const store=tx.objectStore('images');
        store.put({blob,size:blob.size,time:Date.now()},key);
        // Keep newest entries first. Key cursors never load old PNGs into JS.
        let total=0;
        const scan=store.index('age').openKeyCursor(null,'prev');
        scan.onsuccess=()=>{
            const cursor=scan.result;
            if (!cursor) return;
            total+=cursor.key[1];
            if (total>limit) store.delete(cursor.primaryKey);
            cursor.continue();
        };
    });
}

export async function clearCache() {
    generation++;
    const db=await database();
    return new Promise((resolve,reject)=>{
        const tx=db.transaction('images','readwrite');
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error);
        tx.objectStore('images').clear();
    });
}
