import {labels} from './labels.js';
const settings=await chrome.storage.local.get(null);
const inspector=document.getElementById('inspector');
inspector.checked=settings.inspector===true;
inspector.onchange=async()=>{
    try {
        await chrome.storage.local.set({inspector:inspector.checked});
        document.getElementById('hint').textContent=inspector.checked?'Выберите предмет в гараже. Панель откроется в игре.':'Инспектор выключен. Список очищен.';
    } catch {
        inspector.checked=!inspector.checked;
        document.getElementById('hint').textContent='Ошибка сохранения.';
    }
};
const native=document.getElementById('native');
native.checked=settings.nativeTanks===true;
const format=document.getElementById('tankA3d');
format.checked=settings.tankA3d!==false;
format.onchange=async()=>{
    try {
        await chrome.storage.local.set({tankA3d:format.checked});
        document.querySelector('output').textContent='Сохранено. Перезагрузите игру.';
    } catch {
        format.checked=!format.checked;
        document.querySelector('output').textContent='Не удалось сохранить выбор.';
    }
};
function sync() {
    format.disabled=native.checked;
    for(const input of document.querySelectorAll('section input')) input.disabled=native.checked;
}
native.onchange=async()=>{
    try {
        await chrome.storage.local.set({nativeTanks:native.checked});
        document.querySelector('output').textContent='Сохранено. Перезагрузите игру.';
    } catch {
        native.checked=!native.checked;
        document.querySelector('output').textContent='Не удалось сохранить выбор.';
    }
    sync();
};
for (const [type,items] of Object.entries(labels)) {
    for (const [name,text] of Object.entries(items)) {
        const key=type+'/'+name;
        const label=document.createElement('label');
        const input=document.createElement('input');
        input.type='checkbox';
        input.checked=settings[key]!==false;
        input.onchange=async()=>{
            const output=document.querySelector('output');
            try {
                await chrome.storage.local.set({[key]:input.checked});
                output.textContent='Сохранено. Перезагрузите игру.';
            } catch {
                input.checked=!input.checked;
                output.textContent='Не удалось сохранить выбор.';
            }
        };
        label.append(input,' '+text);
        document.getElementById(type).append(label);
    }
}

sync();
