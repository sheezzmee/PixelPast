const pending=new Map();
let serial=0;
self.onmessage=async({data})=>{
    if(data.id) {
        pending.get(data.id)?.(data.bytes);
        pending.delete(data.id);
        return;
    }
    const paths=new Map(data.targets.map((t,i)=>[t.entry.path,i]));
    const load=path=>new Promise(resolve=>{
        pending.set(++serial,resolve);
        self.postMessage({id:serial,index:paths.get(path)});
    });
    try {
        self.postMessage({done:true,result:await paintAtlas(data,load)});
    } catch {self.postMessage({done:true})}
};
