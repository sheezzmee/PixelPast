const releases='https://api.github.com/repos/sheezzmee/PixelPast/releases/latest';
async function check() {
    try {
        const response=await fetch(releases,{credentials:'omit',signal:AbortSignal.timeout(8000)});
        if(!response.ok && response.status!==404) return;
        const tag=response.ok?(await response.json()).tag_name:'';
        const version=/^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
        const installed=chrome.runtime.getManifest().version.split('.').map(Number);
        const delta=version?.split('.').map((v,i)=>Number(v)-installed[i]).find(n=>n!==0);
        const available=delta>0?version:'';
        await chrome.storage.local.set({available});
        await chrome.action.setBadgeText({text:available?'NEW':''});
        await chrome.action.setTitle({title:available?'Доступна версия '+available+' · Подробности в параметрах':'PixelPast'});
    } catch { /* Retry on the next scheduled check. */ }
}
async function schedule() {
    if(!await chrome.alarms.get('release')) {
        await chrome.alarms.create('release',{periodInMinutes:1440});
        await check();
    }
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='release') return check()});
