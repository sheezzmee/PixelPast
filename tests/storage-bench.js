// Optional local benchmark. Runs only in the temporary browser test profile.
export async function storageBench() {
    const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('pixelpast-benchmark',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('samples');
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
    });
    const blocks=Array.from({length:64},()=>crypto.getRandomValues(new Uint8Array(16384)).buffer);
    const tx=db.transaction('samples','readwrite');
    const store=tx.objectStore('samples');
    for(let i=0;i<64;i++) {
        store.put(new Blob([blocks[i]]),'blob'+i);
        store.put(blocks[i],'bytes'+i);
        if(i%16===0) store.put(blocks.slice(i,i+16),'pack'+i);
    }
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject});
    const results={blob:[],bytes:[],pack:[]};
    for(let pass=0;pass<6;pass++) {
        const order=Object.keys(results);
        for(const format of order.slice(pass%3).concat(order.slice(0,pass%3))) {
            const start=performance.now();
            for(let i=0;i<64;i+=32) {
                const reads=db.transaction('samples').objectStore('samples');
                const jobs=[];
                for(let j=i;j<i+32;j+=format==='pack'?16:1) {
                    jobs.push(new Promise((resolve,reject)=>{
                        const req=reads.get(format+j);
                        req.onsuccess=()=>resolve(format==='blob'?req.result.arrayBuffer():req.result);
                        req.onerror=()=>reject(req.error);
                    }));
                }
                const data=(await Promise.all(jobs)).flat();
                if(data.length!==32 || data.some(b=>b.byteLength!==16384)) throw Error('Benchmark read');
            }
            if(pass) results[format].push(Math.round((performance.now()-start)*10)/10);
        }
    }
    db.close();
    return results;
}
