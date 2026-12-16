(async () => {
    const settings=await chrome.storage.local.get(null).catch(()=>({}));
    const disabled=Object.keys(settings).filter(key=>/^(hulls|turrets)\//.test(key) && settings[key]===false);
    if (settings.nativeTanks) disabled.push('*');
    let inspecting=settings.inspector===true;
    function update() {
        window.dispatchEvent(new CustomEvent('pixelpast:inspect',{detail:inspecting}));
    }
    chrome.storage.onChanged.addListener((changes,area)=>{
        if(area==='local' && changes.inspector) {
            inspecting=changes.inspector.newValue===true;
            update();
        }
    });
    window.addEventListener('pixelpast:inspect-ready',update);
    update();
    const detail=JSON.stringify({root:chrome.runtime.getURL('/'),disabled});
    const announce=()=>window.dispatchEvent(new CustomEvent('pixelpast:root',{detail}));
    window.addEventListener('pixelpast:ready',announce,{once:true});
    announce();
})();
