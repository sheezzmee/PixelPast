(async () => {
    const settings=await chrome.storage.local.get(null).catch(()=>({}));
    const disabled=Object.keys(settings).filter(key=>/^(hulls|turrets)\//.test(key) && settings[key]===false);
    for(const category of ['maps','buildings','hulls','turrets','bonuses','garage','cache']) {
        if(settings[category]===false) disabled.push(category);
    }
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
        if(message?.type!=='clearCache') return;
        window.addEventListener('pixelpast:cleared',e=>reply(e.detail===true),{once:true});
        window.dispatchEvent(new Event('pixelpast:clear'));
        return true;
    });
    if (settings.nativeTanks) disabled.push('*');
    const detail=JSON.stringify({root:chrome.runtime.getURL('/'),disabled});
    const announce=()=>window.dispatchEvent(new CustomEvent('pixelpast:root',{detail}));
    window.addEventListener('pixelpast:ready',announce,{once:true});
    announce();
})();
