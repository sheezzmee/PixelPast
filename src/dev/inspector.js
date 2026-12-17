import {resourceKey} from '../core/resources.js';
import {previewFaces,drawPreview} from './preview.js';


const model=/\.(3ds|a3d)$/i;
const image=/\.(webp|png|jpe?g)$/i;
const audio=/\.(mp3|ogg|oga|wav|m4a|aac|opus|flac|webm)$/i;
const types={webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',
    mp3:'audio/mpeg',ogg:'audio/ogg',oga:'audio/ogg',wav:'audio/wav',m4a:'audio/mp4',
    aac:'audio/aac',opus:'audio/ogg',flac:'audio/flac',webm:'audio/webm'};
const media=file=>image.test(file)||audio.test(file);
const maxBytes=12*1024*1024;
export function inspectAddress(input,base) {
    const url=new URL(input?.url??input,base);
    if(url.protocol!=='https:' || !/(^|\.)tankionline\.com$/i.test(url.hostname)) return;
    const item=resourceKey(url,base);
    if (!item || /[\\/\x00-\x1f]/.test(item.file)) return;
    const meta=new URL('meta.info',url);
    meta.username=meta.password='';
    return {...item,meta:meta.href};
}

function nameFromModel(bytes) {
    const head=new TextDecoder().decode(bytes.slice(0,1024));
    const name=head.match(/([\w -]+)\.(?:psd|tga|jpg|png|webp)\b/i)?.[1]?.trim();
    return name && !/^(lightmap|texture|default|hull_?\d*)$/i.test(name)?name:'';
}

function panel(clear,fetchMedia) {
    const host=document.createElement('div');
    host.id='pixelpast-inspector';
    host.style.cssText='all:initial;position:fixed;top:12px;right:12px;z-index:2147483647';
    const root=host.attachShadow({mode:'open'});
    function el(parent,tag,value='') {
        const node=document.createElement(tag);
        node.textContent=value;
        parent.append(node);
        return node;
    }
    el(root,'style',`
    article{font:13px/1.4 system-ui;color:#e5efee;background:#101d24;width:min(378px,94vw);max-height:94vh;overflow:auto;border:1px solid #425760;border-radius:13px;box-shadow:0 10px 40px #0007;color-scheme:dark;overscroll-behavior:contain}
    header,nav,footer{display:flex;align-items:center;gap:6px;padding:10px}strong{flex:1;color:#c1ed94}
    button,input,select{font:inherit;border:1px solid #3b505b;background:#22353e;color:inherit;border-radius:6px;padding:6px 9px;min-width:0}
    button,select{cursor:pointer}button:hover,button.active{background:#345348;border-color:#94c883}
    input{flex:1}nav{padding-top:0}section{max-height:25vh;overflow:auto;padding:0 10px}
    section button{display:block;width:100%;text-align:left;margin-bottom:4px;overflow-wrap:anywhere}
    small{display:block;color:#a8bec8}main{padding:10px;overflow-wrap:anywhere}select{max-width:100%}
    canvas,img{display:block;width:100%;height:auto;max-height:32vh;object-fit:contain;background:#081318;border-radius:8px;margin:8px 0}
    canvas{cursor:grab;touch-action:none}footer{padding:8px 0 0}footer button{color:#c1ed94}
    audio{display:block;width:100%;margin:12px 0}
    canvas.texture{cursor:default;background:repeating-conic-gradient(#39484e 0 25%,#24333b 0 50%) 0/18px 18px}
    article.mini{width:auto}article.mini div,article.mini header button:first-of-type{display:none}
    `);
    const box=el(root,'article'),header=el(box,'header'),title=el(header,'strong','PixelPast · Ресурсы');
    const reset=el(header,'button','Очистить'),fold=el(header,'button','Свернуть');
    const content=el(box,'div'),nav=el(content,'nav'),query=el(nav,'input'),filter=el(nav,'select');
    const tools=el(content,'nav');
    content.insertBefore(tools,nav);
    const copyReport=el(tools,'button','Скопировать отчёт');
    const status=el(tools,'small','Запись с открытия игры');
    const manual=el(content,'textarea');
    manual.hidden=true;
    manual.style.cssText='width:94%;margin:0 3% 8px;height:120px';
    content.insertBefore(manual,nav);
    copyReport.onclick=async()=>{
        const text=profiler.report();
        manual.hidden=true;
        try {
            await navigator.clipboard.writeText(text);
            status.textContent='Отчёт скопирован';
        } catch {
            manual.value=text;
            manual.hidden=false;
            manual.select();
            status.textContent='Нажмите Ctrl+C';
        }
    };
    query.placeholder='Название, файл или ID';
    for(const text of ['Все','Модели','Текстуры','Звуки','Карты']) el(filter,'option',text);
    const list=el(content,'section'),details=el(content,'main');
    let selected,chosen,objectURL,shown,rows=[],timer,controller;
    function preferred(file) {
        return [model,image,audio][filter.selectedIndex-1]?.test(file) ||
            (!filter.selectedIndex && (model.test(file)||media(file)));
    }
    function release() {
        controller?.abort();
        const player=details.querySelector('audio');
        if(player) {player.pause();player.removeAttribute('src');player.load()}
        if(objectURL) URL.revokeObjectURL(objectURL);
        objectURL=undefined;
        details.replaceChildren();
    }
    async function preview(container,row,file,bytes,signal) {
        const status=el(container,'small','Загрузка…');
        try {
            bytes ??= await fetchMedia(row,file,signal);
            if(signal.aborted) return;
            const type=types[file.split('.').pop().toLowerCase()];
            const blob=new Blob([bytes],{type});
            if(audio.test(file)) {
                const player=el(container,'audio');
                player.controls=true;
                player.preload='metadata';
                player.onerror=()=>{status.textContent='Не удалось декодировать звук.'};
                objectURL=URL.createObjectURL(blob);
                player.src=objectURL;
                status.textContent=file;
            } else {
                const bitmap=await createImageBitmap(blob);
                try {
                    if(signal.aborted) return;
                    const canvas=el(container,'canvas');
                    canvas.className='texture';
                    const scale=Math.min(1,1024/Math.max(bitmap.width,bitmap.height));
                    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
                    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
                    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
                    status.textContent=bitmap.width+' × '+bitmap.height+' · '+file;
                } finally {bitmap.close()}
            }
        } catch(error) {
            if(!signal.aborted) status.textContent=error instanceof RangeError?'Файл больше 12 МиБ.':'Не удалось открыть '+file;
        }
    }
    function show(row,explicit=false) {
        release();
        shown=row;
        if(!row) {details.textContent=rows.length?'Нет совпадений':'Выберите предмет в гараже или загрузите карту.';return;}
        const files=[...row.files].sort((a,b)=>Number(preferred(b))-Number(preferred(a)) || Number(row.data.has(b))-Number(row.data.has(a)) || Number(model.test(b))-Number(model.test(a)));
        const picker=el(details,'select');
        for(const file of files) el(picker,'option',file);
        if(files.includes(chosen)) picker.value=chosen;
        picker.onchange=()=>{chosen=picker.value;show(row,true)};
        const file=picker.value,bytes=row.data.get(file);
        if(bytes && model.test(file)) {
            try {
                const faces=previewFaces(bytes,file);
                const canvas=el(details,'canvas');
                canvas.width=700;canvas.height=420;
                drawPreview(canvas,faces);
                el(details,'small',faces.length+' треуг. · Перетащите для вращения');
            } catch {el(details,'p','Предпросмотр этой модели недоступен.')}
        } else if(media(file)) {
            const container=el(details,'div');
            controller=new AbortController();
            const start=()=>preview(container,row,file,bytes,controller.signal);
            if(bytes || explicit) start();
            else {
                const open=el(container,'button','Загрузить для просмотра');
                open.onclick=()=>{open.remove();start()};
            }
        } else el(details,'p','Выберите модель, изображение или звук.');
        el(details,'small','ID '+row.key+' · Версия '+row.version);
        const footer=el(details,'footer'),url=el(footer,'input'),copy=el(footer,'button','Копировать meta.info');
        url.readOnly=true;
        url.value=row.meta;
        url.onclick=()=>url.select();
        copy.onclick=async()=>{
            try {await navigator.clipboard.writeText(row.meta);copy.textContent='Скопировано'}
            catch {url.select();copy.textContent='Нажмите Ctrl+C'}
        };
    }
    function render() {
        const q=query.value.toLowerCase().trim();
        const matches=rows.filter(r=>{
            const names=[...r.files];
            return [true,names.some(f=>model.test(f)),names.some(f=>image.test(f)),names.some(f=>audio.test(f)),names.some(f=>/^(atlas|map\.bin|library\.json)/i.test(f))][filter.selectedIndex] &&
                [r.name,r.meta,r.key,...names].join(' ').toLowerCase().includes(q);
        });
        title.textContent='Ресурсы · '+matches.length;
        if(!matches.includes(selected)) {selected=matches[0];chosen=null}
        list.replaceChildren();
        for(const row of matches) {
            const files=[...row.files];
            const button=el(list,'button',row.name||files.find(preferred)||files.find(media)||files[0]);
            el(button,'small',row.key+' · '+files.slice(0,3).join(' · '));
            button.classList.toggle('active',row===selected);
            button.onclick=()=>{selected=row;chosen=null;row.dirty=false;show(row,true);render()};
        }
        if(shown!==selected || !selected || (selected.dirty && !details.querySelector('audio'))) {
            show(selected);
            if(selected) selected.dirty=false;
        }
    }
    reset.onclick=clear;
    fold.onclick=()=>{fold.textContent=box.classList.toggle('mini')?'Открыть':'Свернуть'};
    query.oninput=render;
    filter.onchange=()=>{chosen=null;shown=null;render()};
    for(const type of ['keydown','keyup','pointerdown','mousedown','wheel','click']) host.addEventListener(type,e=>e.stopPropagation());
    (document.fullscreenElement||document.documentElement).append(host);
    const move=()=> (document.fullscreenElement||document.documentElement).append(host);
    document.addEventListener('fullscreenchange',move);
    render();
    return {
        update(records) {
            if(timer) return;
            timer=setTimeout(()=>{timer=null;rows=[...records.values()].reverse();render()},150);
        },
        close() {clearTimeout(timer);release();document.removeEventListener('fullscreenchange',move);host.remove()}
    };
}

export function installInspector(page,rules,nativeFetch) {
    let ui,used=0,epoch=0;
    const records=new Map();
    function clear() {epoch++;records.clear();used=0;ui?.update(records)}
    const remove=row=>{
        for(const bytes of row.data.values()) used-=bytes.byteLength;
        records.delete(row.meta);
    };
    async function fetchMedia(row,file,signal) {
        const response=await nativeFetch(new URL(encodeURIComponent(file),row.meta),{
            credentials:'omit',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
        if(!response.ok || response.status===206) throw Error('Missing media');
        if(Number(response.headers.get('Content-Length'))>maxBytes) throw RangeError();
        const bytes=await response.arrayBuffer();
        if(bytes.byteLength>maxBytes) throw RangeError();
        return bytes;
    }
    function record(item) {

        const {file,key,meta}=item;
        let row=records.get(meta);
        if(!row) {
            const path=(rules[key]?.['object.a3d'] ?? rules[key]?.['object.3ds'])?.split('/');
            const name=labels[path?.[1]]?.[path?.[2]] || (['1728991437507','1737538644849'].includes(key)?labels.turrets.vulcan:'');
            row={...item,name,files:new Set(),data:new Map()};
            records.set(meta,row);
            if(records.size>250) remove(records.values().next().value);
        }
        if(row.files.has(file)) return row;
        row.files.add(file);
        row.dirty=true;
        ui.update(records);
        return row;
    }
    async function capture(item,response,generation) {
        if(!ui || generation!==epoch || !response.ok) return;
        const row=record(item);
        const {file,meta}=item;
        if(response.status===206) return;
        const metadata=file==='meta.info'||file==='library.json';
        if(!metadata && !model.test(file) && !media(file)) return;
        const limit=metadata?524288:12*1024*1024;
        if(Number(response.headers.get('Content-Length'))>limit) return;
        const bytes=await response.clone().arrayBuffer();
        if(records.get(meta)!==row || bytes.byteLength>limit) return;
        if(metadata) {
            const info=JSON.parse(new TextDecoder().decode(bytes));
            if(Array.isArray(info)) {
                for(const entry of info.slice(0,200)) if(typeof entry?.name==='string' && !/[\\/]/.test(entry.name)) row.files.add(entry.name);
            } else if(typeof info?.name==='string') row.name=info.name;
        } else {
            if(!row.name && model.test(file)) row.name=nameFromModel(bytes);
            used+=bytes.byteLength-(row.data.get(file)?.byteLength||0);
            row.data.set(file,bytes);
            while(used>48*1024*1024) remove(records.values().next().value);
        }
        row.dirty=true;
        ui.update(records);
    }
    const next=page.fetch;
    page.fetch=function(input,init) {
        const response=next(input,init);
        if(ui && (init?.method??input?.method??'GET').toUpperCase()==='GET') {
            try {
                const item=inspectAddress(input,page.document.baseURI);
                const generation=epoch;
                if(item) response.then(r=>capture(item,r,generation)).catch(()=>{});
            } catch { /* Invalid addresses are handled by fetch. */ }
        }
        return response;
    };
    const observer=new PerformanceObserver(list=>{
        if(!ui) return;
        for(const entry of list.getEntries()) {
            if(!['img','audio','xmlhttprequest','video'].includes(entry.initiatorType)) continue;
            try {
                const item=inspectAddress(entry.name,page.document.baseURI);
                if(item && media(item.file)) record(item);
            } catch {}
        }
    });
    page.addEventListener('pixelpast:inspect',event=>{
        if(event.detail===true && !ui) {
            ui=panel(clear,fetchMedia);
            observer.observe({entryTypes:['resource']});
        }
        if(event.detail===false && ui) {observer.disconnect();ui.close();ui=null;clear()}
    });
    page.dispatchEvent(new Event('pixelpast:inspect-ready'));
}
