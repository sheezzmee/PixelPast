(async () => {
    const settings=await chrome.storage.local.get(null).catch(()=>({}));
    const disabled=Object.keys(settings).filter(key=>/^(hulls|turrets)\//.test(key) && settings[key]===false);
    for(const category of ['maps','buildings','hulls','turrets','bonuses','garage','cache','flashUI','structures','plants','roads','ground']) {
        if(settings[category]===false) disabled.push(category);
    }
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
        if(message?.type!=='clearCache') return;
        window.addEventListener('pixelpast:cleared',e=>reply(e.detail===true),{once:true});
        window.dispatchEvent(new Event('pixelpast:clear'));
        return true;
    });
    if (settings.nativeTanks) disabled.push('*');
    for(const id of settings.skip||[]) disabled.push('map:'+id);
    disabled.push('season:'+(settings.season||'auto'));
    function cleanGrades(raw) {
        const out={};
        if(raw && typeof raw==='object') {
            for(const [key,grade] of Object.entries(raw))
                if(/^(hulls|turrets)\/[a-z0-9_-]+$/i.test(key) && /^m[0-2]$/.test(grade)) out[key]=grade;
        }
        return out;
    }
    for(const [key,grade] of Object.entries(cleanGrades(settings.grades)))
        disabled.push('grade:'+key+'='+grade);
    chrome.storage.onChanged?.addListener((changes,area)=>{
        if(area!=='local' || !changes.grades) return;
        const detail=JSON.stringify(cleanGrades(changes.grades.newValue));
        window.dispatchEvent(new CustomEvent('pixelpast:grades',{detail}));
    });
    const stats={errors:0,unknown:0,ktx:0};
    let timer;
    window.addEventListener('pixelpast:stats',({detail})=>{
        if(typeof detail!=='string') return;
        if(/^\d{1,20}$/.test(detail)) stats.map=detail;
        else if(['errors','unknown','ktx'].includes(detail)) stats[detail]++;
        else return;
        timer??=setTimeout(()=>{
            timer=null;
            if(chrome.runtime.id) chrome.storage.local.set({stats}).catch(()=>{});
        },1000);
    });
    const detail=JSON.stringify({root:chrome.runtime.getURL('/'),disabled});
    const announce=()=>window.dispatchEvent(new CustomEvent('pixelpast:root',{detail}));
    window.addEventListener('pixelpast:ready',announce,{once:true});
    announce();
})();
