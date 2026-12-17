// One worker at a time bounds peak memory on multi-atlas maps. The worker
// receives only its own inputs and asks the page for packaged textures.
let queue=Promise.resolve();
let unsupported=false;
export function runWorker(payload,load,signal) {
    const run=async()=>{
        signal?.throwIfAborted();
        if(unsupported || typeof Worker==='undefined') return;
        const url=URL.createObjectURL(new Blob([PIXELPAST_WORKER],{type:'text/javascript'}));
        let thread,timer,abort;
        try {
            thread=new Worker(url);
            return await new Promise((resolve,reject)=>{
                abort=()=>reject(signal.reason);
                signal?.addEventListener('abort',abort,{once:true});
                timer=setTimeout(()=>reject(Error('Atlas timeout')),20000);
                thread.onerror=event=>{event.preventDefault();unsupported=true;resolve()};
                thread.onmessage=async({data})=>{
                    if(data.done) return resolve(data.result);
                    try {
                        const bytes=await load(payload.targets[data.index].entry.path);
                        thread.postMessage({id:data.id,bytes});
                    } catch {thread.postMessage({id:data.id})}
                };
                thread.postMessage(payload,[payload.bytes]);
            });
        } finally {
            signal?.removeEventListener('abort',abort);
            clearTimeout(timer);
            thread?.terminate();
            URL.revokeObjectURL(url);
        }
    };
    const job=queue.then(run,run);
    queue=job.then(()=>{},()=>{});
    return job;
}
