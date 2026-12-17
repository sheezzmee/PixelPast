const el=id=>document.getElementById(id);
const form=document.querySelector('form');
const types=['roads','structures','plants','ground'];
const settings=await chrome.storage.local.get(null);
for(const type of types) el(type).checked=settings[type]!==false;
el('skip').value=(settings.skip||[]).join(' ');
el('mode').value=settings.performanceMode||'auto';
el('season').value=settings.season||'auto';
el('release').textContent=settings.available?'Доступна '+settings.available:'';
function display({map,errors=0,unknown=0,ktx=0}={}) {
    el('stats').textContent='Последняя карта — '+(map||'нет данных')+'. Ошибок подмены — '+errors+
        '. Нераспознанных атласов — '+unknown+'. Запросов KTX без замены — '+ktx+'.';
}
display(settings.stats);
chrome.storage.onChanged.addListener(changes=>{if(changes.stats) display(changes.stats.newValue)});
form.onsubmit=async e=>{
    e.preventDefault();
    const skip=[...new Set(el('skip').value.split(/[\s,]+/).filter(Boolean))];
    if(skip.some(id=>!/^\d{1,20}$/.test(id))) {
        form.querySelector('output').textContent='Проверьте ID карт';
        return;
    }
    const values=Object.fromEntries(types.map(type=>[type,el(type).checked]));
    await chrome.storage.local.set({...values,skip,performanceMode:el('mode').value,season:el('season').value});
    form.querySelector('output').textContent='Сохранено. Перезагрузите игру.';
};
