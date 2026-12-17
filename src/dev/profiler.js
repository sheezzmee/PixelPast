// Keep only aggregates. Never retain URLs, headers, IDs or response bodies.
export function createProfiler(version) {
    const now=()=>performance.now();
    const session={start:0,rows:new Map()};
    let memoryInfo,keys=0,largest=0,battle,cache='?',maps=0;
    const observers=[];
    function record(label,ms=0,bytes=0,start=now()) {
        for(const scope of [session,battle]) {
            if(!scope || start<scope.start) continue;
            const row=scope.rows.get(label)||{n:0,sum:0,max:0,bytes:0,end:0};
            row.n++;
            row.sum+=ms;
            row.max=Math.max(row.max,ms);
            row.bytes+=bytes;
            row.end=Math.max(row.end,start+ms-scope.start);
            scope.rows.set(label,row);
        }
    }
    function timed(label,start,bytes) {
        record(label,now()-start,bytes,start);
    }
    function observe(type,process) {
        try {
            const consume=entries=>{for(const entry of entries) process(entry)};
            const observer=new PerformanceObserver(list=>consume(list.getEntries()));
            observer.observe({type,buffered:true});
            observers.push(()=>consume(observer.takeRecords()));
            return true;
        } catch {return false}
    }
    const resources=observe('resource',entry=>{
        if(!/^https?:\/\//.test(entry.name)) return;
        const {duration,startTime,transferSize,encodedBodySize,initiatorType}=entry;
        const kind=['fetch','xmlhttprequest','img','audio','video','script','link'].includes(initiatorType)
            ?initiatorType:'прочее';
        const add=label=>record(label,duration,transferSize,startTime);
        add('HTTP · всего');
        add('HTTP · '+kind);
        if(kind==='img') {
            const url=new URL(entry.name);
            const ext=/\.(webp|png|jpe?g|avif|gif|svg)$/i.exec(url.pathname)?.[1]?.toLowerCase();
            add('img · '+(ext||'прочий формат'));
            add('img · '+(url.origin===location.origin?'сайт игры':
                /\.tankionline\.com$/.test(url.hostname)?'домен игры':'сторонний домен'));
            if(url.search) add('img · с параметрами');
            if(/\/(?:[0-7]+\/){5}[^/]+$/.test(url.pathname)) add('img · версия ресурса');
            if(!transferSize && !encodedBodySize) add('img · размер скрыт');
        }
        if(!transferSize) add(encodedBodySize?'HTTP · локально/0 Б':'HTTP · размер неизвестен');
        if(/\/(?:[0-7]+\/){5}[^/?]+(?:\?|$)/.test(entry.name)) {
            add('Файлы игры · HTTP');
            if(kind!=='fetch') add('Файлы игры · вне fetch');
        }
    });
    const tasks=observe('longtask',e=>record('Главный поток ≥50 мс',e.duration,0,e.startTime));
    // Observe event-loop delays independently of Long Tasks. Ignore hidden time.
    let previous=now();
    if(typeof document!=='undefined') {
        document.addEventListener('visibilitychange',()=>{previous=now()});
        setInterval(()=>{
            const t=now(),delay=t-previous-100;
            if(!document.hidden && delay>=20) record('Главный поток · задержка таймера ≥20 мс',delay,0,previous+100);
            previous=t;
        },100);
    }
    function model(path) {
        const labels={turrets:'Пушки',hulls:'Корпуса',bonuses:'Припасы',garage:'Гараж'};
        return labels[path.split('/')[1]]||'Другие модели';
    }
    function bypass(input,init,key) {
        try {
            const url=new URL(input?.url??input,document.baseURI);
            if(!/\/(?:[0-7]+\/){5}[^/]+$/.test(url.pathname)) return;
            if(key) record('Обход · кэш выключен');
            else if(url.search) record('Обход · параметры URL');
            else if(new Headers(init?.headers??input?.headers).has('range')) record('Обход · Range');
            else if(!/^https:\/\/s(?:\.[a-z0-9-]+)*\.tankionline\.com$/.test(url.origin)) record('Обход · другой хост');
            else record('Обход · условия запроса');
        } catch {}
    }
    function report() {
        for(const flush of observers) flush();
        const end=now();
        const lines=['PixelPast Developer '+version+' | Performance+ | профиль 4',
            'Кэш '+cache+' | map.bin ×'+maps+' | Resource Timing '+Number(resources)+' | Long Tasks '+Number(tasks),
            'IDB за сеанс · ключей '+keys+' | макс. ключей в транзакции '+largest,
            'Группа | кол-во | сумма мс | макс мс | КиБ | конец мс'];
        const format=n=>Number(n.toFixed(1));
        if(memoryInfo) {
            const m=memoryInfo();
            lines.splice(2,0,'RAM '+m.mode+' · '+format(m.size/1048576)+' / '+m.limit/1048576+' МиБ | записей '+m.count+' | вытеснено '+m.evicted,
                'IDB · лимит ожидания '+m.timeout+' мс | в очереди записи '+m.queued);
        }
        for(const scope of [session,battle]) {
            if(!scope) continue;
            const get=k=>scope.rows.get(k)?.n||0;
            const hits=get('IDB · попадание');
            const total=hits+get('IDB · промах');
            const local=hits+get('RAM · попадание');
            const demand=total+get('RAM · попадание');
            const ratio=(n,d)=>d?n+'/'+d+' ('+(100*n/d).toFixed(1)+'%)':'нет чтений';
            lines.push('',(scope===session?'С открытия':'С последнего запроса map.bin')+
                ' '+format(end-scope.start)+' мс | RAM + IDB '+ratio(local,demand)+' | IDB '+ratio(hits,total));
            for(const [name,r] of [...scope.rows].sort(([a],[b])=>a.localeCompare(b)))
                lines.push([name,r.n,format(r.sum),format(r.max),format(r.bytes/1024),format(r.end)].join(' | '));
        }
        lines.push('Времена пересекаются. HTTP — видимые передачи страницы, ноль может означать скрытый размер. Рабочие потоки игры не видны.');
        return lines.join('\n');
    }
    return {record,timed,bypass,report,model,
        memory:fn=>{memoryInfo=fn},
        batch:n=>{keys+=n;largest=Math.max(largest,n)},
        configure:enabled=>{cache=enabled?'вкл':'выкл'},
        map:()=>{maps++;battle={start:now(),rows:new Map()}}
    };
}
