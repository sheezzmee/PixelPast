import {labels} from './labels.js';
const settings=await chrome.storage.local.get(null);
const main=document.getElementById('options');
const output=document.querySelector('output');
document.getElementById('version').textContent=chrome.runtime.getManifest().version;
const controls=new Map();
function add(parent,tag,text='') {
    const node=document.createElement(tag);
    node.textContent=text;
    parent.append(node);
    return node;
}
function sync() {
    for(const [key,input] of controls) if(key.includes('/')) input.disabled=!controls.get(key.split('/')[0]).checked;
}
function option(parent,key,title,group=false) {
    const row=add(parent,group?'summary':'label',title);
    const input=add(row,'input');
    controls.set(key,input);
    input.type='checkbox';
    input.setAttribute('aria-label',title);
    if(!key.includes('/')) {
        input.setAttribute('role','switch');
        if(!group) row.className='line';
    }
    input.checked=settings[key]!==false && !(group && settings.nativeTanks);
    input.onchange=async()=>{
        const changes={[key]:input.checked};
        if(group) Object.assign(changes,{nativeTanks:false,hulls:controls.get('hulls').checked,turrets:controls.get('turrets').checked});
        sync();
        try {
            await chrome.storage.local.set(changes);
            output.textContent='Сохранено. Перезагрузите игру.';
        } catch {input.checked=!input.checked;sync();output.textContent='Не удалось сохранить выбор.'}
    };
}
option(main,'maps','Текстуры карт');
option(main,'buildings','Модели зданий и объектов');
for(const [key,title] of [['turrets','Пушки'],['hulls','Корпуса']]) {
    const details=add(main,'details');
    option(details,key,title,true);
    const list=add(details,'section');
    for(const [name,text] of Object.entries(labels[key]).sort((a,b)=>a[1].localeCompare(b[1],'ru')))
        option(list,key+'/'+name,text);
}
option(main,'bonuses','Бонусы');
option(main,'garage','Гараж');
option(main,'cache','Кэш ресурсов и атласов');
sync();
const button=add(main,'button','Очистить кэш этой вкладки');
button.onclick=async()=>{
    button.disabled=true;
    try {
        const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
        const ok=await Promise.race([chrome.tabs.sendMessage(tab.id,{type:'clearCache'}),
            new Promise(resolve=>setTimeout(()=>resolve(false),4000))]);
        output.textContent=ok?'Кэш ресурсов и атласов очищен.':'Не удалось очистить кэш.';
    } catch {output.textContent='Откройте вкладку игры и обновите её.'}
    finally {button.disabled=false}
};
