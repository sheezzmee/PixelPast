// This store belongs to the game origin. Only derived atlas images are stored.
const limit = 256 * 1024 * 1024;
let connection;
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

export async function atlasKey(identity,targets,bytes) {
    if (!globalThis.indexedDB || !globalThis.crypto?.subtle) return;
    const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).join('.');
    const source=await digest(bytes);
    return digest(new TextEncoder().encode(JSON.stringify([identity,targets,source])));
}

export async function cachedAtlas(key) {
    const db=await database();
    return new Promise((resolve,reject)=>{
        const request=db.transaction('images').objectStore('images').get(key);
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
            const entry=request.result;
            resolve(entry?.blob instanceof Blob && entry.blob.type==='image/png' &&
                entry.blob.size===entry.size && entry.size>0 ? entry.blob : null);
        };
    });
}

export async function saveAtlas(key,blob) {
    if (!key || !blob.size || blob.size>limit) return;
    const db=await database();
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
