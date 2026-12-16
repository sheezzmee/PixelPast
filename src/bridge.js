(async () => {
    const settings=await chrome.storage.local.get(null).catch(()=>({}));
    const disabled=Object.keys(settings).filter(key=>/^(hulls|turrets)\//.test(key) && settings[key]===false);
    if (settings.nativeTanks) disabled.push('*');
    const detail=JSON.stringify({root:chrome.runtime.getURL('/'),disabled});
    const announce=()=>window.dispatchEvent(new CustomEvent('pixelpast:root',{detail}));
    window.addEventListener('pixelpast:ready',announce,{once:true});
    announce();
})();
