import * as catalog from './labels.js';
const {labels} = catalog;
const GRADES_MAP = catalog.grades || {};

const TYPE_NAMES = {turrets: 'Пушка', hulls: 'Корпус'};
const GROUP_OFF_NAMES = {turrets: 'все пушки', hulls: 'все корпуса'};

// Keep exact order of the first 7 [role=switch] controls for storage & test contracts.
const MODULES = [
    {key: 'maps', title: 'Текстуры карт', text: 'Текстуры карт'},
    {key: 'buildings', title: 'Модели зданий и объектов', text: 'Здания и объекты'},
    {key: 'turrets', title: 'Пушки', text: 'Пушки', group: true},
    {key: 'hulls', title: 'Корпуса', text: 'Корпуса', group: true},
    {key: 'bonuses', title: 'Бонусы', text: 'Бонусы'},
    {key: 'garage', title: 'Гараж', text: 'Гараж'},
    {key: 'cache', title: 'Кэш атласов', text: 'Кэш атласов'},
    {key: 'flashUI', title: 'Интерфейс Flash после перезагрузки игры', text: 'Интерфейс Flash'}
];

const SORTED = {
    turrets: Object.entries(labels.turrets).sort((a, b) => a[1].localeCompare(b[1], 'ru')),
    hulls: Object.entries(labels.hulls).sort((a, b) => a[1].localeCompare(b[1], 'ru'))
};
const TOTAL_BY_TYPE = {
    turrets: SORTED.turrets.length,
    hulls: SORTED.hulls.length
};
const TOTAL = TOTAL_BY_TYPE.turrets + TOTAL_BY_TYPE.hulls;

const output = document.querySelector('output');
const xpBar = document.getElementById('xp-bar');
const xpFill = document.getElementById('xp-fill');
const xpText = document.getElementById('xp-text');
const modulesGrid = document.getElementById('modules');
const shelfBody = document.getElementById('shelf-body');
const shelfMeterFill = document.getElementById('shelf-meter-fill');
const btnAllOn = document.getElementById('btn-all-on');
const btnAllOff = document.getElementById('btn-all-off');
const btnClear = document.getElementById('btn-clear');
const btnSettings = document.getElementById('btn-settings');
const optionsOverlay = document.getElementById('options-overlay');
const optionsFrame = document.getElementById('options-frame');
const infoTitle = document.getElementById('info-title');
const infoGrades = document.getElementById('info-grades');
const gradeBtns = [...infoGrades.querySelectorAll('.grade-btn')];
const infoType = document.getElementById('info-type');
const infoModeRow = document.getElementById('info-mode-row');
const infoMode = document.getElementById('info-mode');
const vpCombo = document.getElementById('vp-combo');
const viewport = document.getElementById('viewport');
const stageCanvas = document.getElementById('stage-canvas');
const stageCtx = stageCanvas.getContext('2d');

const tabs = {
    turrets: document.getElementById('tab-turrets'),
    hulls: document.getElementById('tab-hulls')
};
const panels = {
    turrets: document.getElementById('turrets'),
    hulls: document.getElementById('hulls')
};
const tabCounts = {
    turrets: document.getElementById('count-turrets'),
    hulls: document.getElementById('count-hulls')
};

const controls = new Map();
const switchRows = new Map();
const cards = new Map();
const gradeChips = new Map();
const thumbCanvases = new Map();
const chosenGrades = {};

let activeTab = 'turrets';
const preview = {
    turrets: labels.turrets.railgun ? 'railgun' : SORTED.turrets[0]?.[0],
    hulls: labels.hulls.hornet ? 'hornet' : SORTED.hulls[0]?.[0]
};
let selected = {type: 'turrets', name: preview.turrets};
let hovered = null;
let yaw = 2.40;
let tilt = 0.44;
let stageDirty = true;
let renderer = null;
const modelCache = new Map();
let rafId = 0;

document.getElementById('version').textContent = chrome.runtime.getManifest().version;
const settings = await chrome.storage.local.get(null);
if (settings.grades && typeof settings.grades === 'object') {
    for (const [k, v] of Object.entries(settings.grades)) {
        if (/^m[0-2]$/.test(v) && availableGrades(k).includes(v)) chosenGrades[k] = v;
    }
}

function availableGrades(key) {
    return GRADES_MAP[key]?.length ? GRADES_MAP[key] : ['m3'];
}

function getGrade(key) {
    return chosenGrades[key] || 'm3';
}

function gradeNumber(grade) {
    return Number(grade.slice(1)) || 0;
}

function currentFocus() {
    return hovered || selected;
}

function setStatus(text, state = '') {
    output.textContent = text;
    output.classList.toggle('is-ok', state === 'ok');
    output.classList.toggle('is-error', state === 'error');
}

function isGroupEnabled(type) {
    return Boolean(controls.get(type)?.checked);
}

function isClassicActive(type, name) {
    return isGroupEnabled(type) && Boolean(controls.get(`${type}/${name}`)?.checked);
}

function countChecked(type) {
    let n = 0;
    for (const [name] of SORTED[type]) {
        if (controls.get(`${type}/${name}`)?.checked) n++;
    }
    return n;
}

function renderCardThumb(key) {
    const grade = getGrade(key);
    const entry = modelCache.get(`${key}/${grade}`);
    const thumb = thumbCanvases.get(key);
    const thumbCtx = thumb?.getContext('2d');
    if (!entry || !thumb || !thumbCtx) return;
    const isTurret = key.startsWith('turrets/');
    drawScene(
        thumbCtx,
        thumb.width,
        thumb.height,
        [{geom: entry.geom, gpu: entry.gpu, offset: [0, 0, 0], muted: false}],
        isTurret ? 2.34 : 2.40,
        isTurret ? 0.36 : 0.48,
        0.88
    );
}

function updateInfo() {
    const {type, name} = currentFocus();
    if (!name || !labels[type]?.[name]) return;
    const key = `${type}/${name}`;
    const groupOn = isGroupEnabled(type);
    const checked = Boolean(controls.get(key)?.checked);
    const active = groupOn && checked;
    const grade = getGrade(key);
    const avail = availableGrades(key);

    infoTitle.textContent = labels[type][name];
    infoTitle.classList.toggle('is-off', !active);
    infoType.textContent = TYPE_NAMES[type];

    for (const btn of gradeBtns) {
        const g = btn.dataset.grade;
        const has = avail.includes(g);
        const isCur = g === grade;
        btn.disabled = !has || !active;
        btn.classList.toggle('is-active', isCur && active);
        btn.setAttribute('aria-pressed', String(isCur));
        btn.title = !has ? 'Для этой модели доступен только M3' : `Выбрать грейд ${g.toUpperCase()}`;
    }

    infoModeRow.classList.remove('is-active', 'is-muted', 'is-warn');
    if (!groupOn) {
        infoModeRow.classList.add('is-warn');
        infoMode.textContent = `Отключено (${GROUP_OFF_NAMES[type]})`;
    } else if (checked) {
        infoModeRow.classList.add('is-active');
        infoMode.textContent = `Классика · ${grade.toUpperCase()}`;
    } else {
        infoModeRow.classList.add('is-muted');
        infoMode.textContent = 'Штатная модель';
    }

    const pTurret = hovered?.type === 'turrets' ? hovered.name : preview.turrets;
    const pHull = hovered?.type === 'hulls' ? hovered.name : preview.hulls;
    if (pTurret && pHull) {
        const tg = getGrade(`turrets/${pTurret}`).toUpperCase();
        const hg = getGrade(`hulls/${pHull}`).toUpperCase();
        vpCombo.textContent = `${labels.turrets[pTurret]} ${tg} + ${labels.hulls[pHull]} ${hg}`;
    }
    stageDirty = true;
    scheduleStageDraw();
}

function sync() {
    const cur = currentFocus();
    for (const [key, input] of controls) {
        if (key.includes('/')) {
            const group = key.split('/')[0];
            const groupOn = isGroupEnabled(group);
            input.disabled = !groupOn;
            const on = groupOn && input.checked;
            const grade = getGrade(key);
            const litCount = on ? gradeNumber(grade) : 0;
            const card = cards.get(key);
            if (card) {
                card.classList.toggle('is-on', on);
                card.classList.toggle('is-selected', `${cur.type}/${cur.name}` === key);
            }
            const chip = gradeChips.get(key);
            if (chip) {
                const txt = chip.querySelector('.grade-code');
                if (txt) txt.textContent = grade.toUpperCase();
                chip.querySelectorAll('.pip').forEach((pip, i) => pip.classList.toggle('is-lit', i < litCount));
                if (chip.tagName === 'BUTTON') {
                    chip.disabled = !on;
                    chip.title = on ? `Грейд ${grade.toUpperCase()} — нажмите, чтобы сменить` : `Грейд ${grade.toUpperCase()}`;
                }
            }
        } else {
            switchRows.get(key)?.classList.toggle('is-off', !input.checked);
        }
    }

    const tGroup = isGroupEnabled('turrets');
    const hGroup = isGroupEnabled('hulls');
    const tChecked = countChecked('turrets');
    const hChecked = countChecked('hulls');
    const tActive = tGroup ? tChecked : 0;
    const hActive = hGroup ? hChecked : 0;
    const totalActive = tActive + hActive;
    const bothGroupsOff = !tGroup && !hGroup;

    const pct = bothGroupsOff ? 100 : (TOTAL ? Math.round((totalActive / TOTAL) * 100) : 0);
    xpBar.classList.toggle('is-off', bothGroupsOff);
    xpFill.style.width = totalActive === 0 && !bothGroupsOff ? '0%' : `calc(${pct}% - 2px)`;
    xpText.textContent = bothGroupsOff
        ? `Танки отключены · 0 / ${TOTAL}`
        : `${totalActive} / ${TOTAL}  Классика`;

    tabCounts.turrets.textContent = tGroup ? `${tChecked}/${TOTAL_BY_TYPE.turrets}` : 'ВЫКЛ';
    tabCounts.hulls.textContent = hGroup ? `${hChecked}/${TOTAL_BY_TYPE.hulls}` : 'ВЫКЛ';
    tabCounts.turrets.classList.toggle('is-off', !tGroup);
    tabCounts.hulls.classList.toggle('is-off', !hGroup);

    const curGroup = activeTab === 'turrets' ? tGroup : hGroup;
    const curChecked = activeTab === 'turrets' ? tChecked : hChecked;
    const curTotal = TOTAL_BY_TYPE[activeTab];
    shelfBody.classList.toggle('is-locked', !curGroup);
    const meterPct = curGroup && curTotal ? Math.round((curChecked / curTotal) * 100) : 0;
    shelfMeterFill.style.width = `${meterPct}%`;

    btnAllOn.disabled = !curGroup || curChecked === curTotal;
    btnAllOff.disabled = !curGroup || curChecked === 0;
    btnAllOn.classList.toggle('is-green', !btnAllOn.disabled);

    updateInfo();
}

function refreshSelectionClass() {
    const cur = currentFocus();
    const curKey = `${cur.type}/${cur.name}`;
    for (const [k, card] of cards) card.classList.toggle('is-selected', k === curKey);
}

function selectItem(type, name) {
    if (!name) return;
    selected = {type, name};
    preview[type] = name;
    refreshSelectionClass();
    updateInfo();
}

function setHover(type, name) {
    hovered = name ? {type, name} : null;
    refreshSelectionClass();
    updateInfo();
}

function switchTab(next) {
    if (activeTab === next) return;
    activeTab = next;
    hovered = null;
    for (const type of ['turrets', 'hulls']) {
        const selectedTab = type === next;
        tabs[type].setAttribute('aria-selected', String(selectedTab));
        tabs[type].classList.toggle('is-green', selectedTab);
        panels[type].hidden = !selectedTab;
    }
    if (preview[next]) selected = {type: next, name: preview[next]};
    sync();
}

async function setGrade(type, name, nextGrade) {
    const key = `${type}/${name}`;
    const avail = availableGrades(key);
    if (!avail.includes(nextGrade) || !isClassicActive(type, name)) return;
    const prev = chosenGrades[key];
    if (getGrade(key) === nextGrade) return;
    if (nextGrade === 'm3') delete chosenGrades[key];
    else chosenGrades[key] = nextGrade;
    selectItem(type, name);
    sync();
    loadModel(key, nextGrade).catch(() => {});
    renderCardThumb(key);
    try {
        await chrome.storage.local.set({grades: {...chosenGrades}});
        setStatus(`Применён грейд ${nextGrade.toUpperCase()}.`, 'ok');
    } catch {
        if (prev) chosenGrades[key] = prev;
        else delete chosenGrades[key];
        sync();
        renderCardThumb(key);
        setStatus('Не удалось сохранить выбор.', 'error');
    }
}

for (const btn of gradeBtns) {
    btn.onclick = () => {
        const {type, name} = selected;
        if (name) setGrade(type, name, btn.dataset.grade);
    };
}

shelfBody.addEventListener('pointerleave', () => {
    if (hovered) setHover(null, null);
});

// Build the 7 module switches in exact original DOM order (0..6).
for (const mod of MODULES) {
    const row = document.createElement('label');
    row.className = 'sw-row' + (mod.wide ? ' is-wide' : '');
    row.title = mod.title;

    const text = document.createElement('span');
    text.className = 'sw-label';
    text.textContent = mod.text;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'sr-only';
    input.setAttribute('role', 'switch');
    input.setAttribute('aria-label', mod.title);
    input.checked = settings[mod.key] !== false && !(mod.group && settings.nativeTanks);

    const track = document.createElement('span');
    track.className = 'sw-track';
    track.setAttribute('aria-hidden', 'true');

    controls.set(mod.key, input);
    switchRows.set(mod.key, row);

    input.onchange = async () => {
        const changes = {[mod.key]: input.checked};
        if (mod.group) {
            Object.assign(changes, {
                nativeTanks: false,
                hulls: controls.get('hulls').checked,
                turrets: controls.get('turrets').checked
            });
        }
        sync();
        try {
            await chrome.storage.local.set(changes);
            setStatus('Сохранено. Перезагрузите игру.', 'ok');
        } catch {
            input.checked = !input.checked;
            sync();
            setStatus('Не удалось сохранить выбор.', 'error');
        }
    };

    row.append(text, input, track);
    modulesGrid.append(row);
}

// Build turrets section first, then hulls, sorted alphabetically in Russian.
for (const type of ['turrets', 'hulls']) {
    for (const [name, text] of SORTED[type]) {
        const key = `${type}/${name}`;
        const card = document.createElement('div');
        card.className = 'card';

        const label = document.createElement('label');
        label.className = 'card-toggle';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'sr-only';
        input.checked = settings[key] !== false;
        input.setAttribute('aria-label', text);
        controls.set(key, input);

        const head = document.createElement('div');
        head.className = 'card-head';

        const title = document.createElement('span');
        title.className = 'card-name';
        title.textContent = text;
        head.append(title);

        const canvas = document.createElement('canvas');
        canvas.className = 'card-thumb';
        canvas.width = 252;
        canvas.height = 104;
        canvas.setAttribute('aria-hidden', 'true');

        label.append(input, head, canvas);

        const avail = availableGrades(key);
        const multi = avail.length > 1;
        const chip = document.createElement(multi ? 'button' : 'span');
        chip.className = 'grade-chip';
        if (multi) {
            chip.type = 'button';
            chip.setAttribute('aria-label', `Сменить грейд: ${text}`);
            chip.onclick = () => {
                const idx = avail.indexOf(getGrade(key));
                const next = avail[(idx + 1) % avail.length];
                setGrade(type, name, next);
            };
        } else {
            chip.setAttribute('aria-hidden', 'true');
        }
        const code = document.createElement('span');
        code.className = 'grade-code';
        code.textContent = getGrade(key).toUpperCase();
        const pips = document.createElement('span');
        pips.className = 'pips';
        pips.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 3; i++) {
            const pip = document.createElement('i');
            pip.className = 'pip';
            pips.append(pip);
        }
        chip.append(code, pips);

        input.onchange = async () => {
            selectItem(type, name);
            sync();
            try {
                await chrome.storage.local.set({[key]: input.checked});
                setStatus('Сохранено. Перезагрузите игру.', 'ok');
            } catch {
                input.checked = !input.checked;
                sync();
                setStatus('Не удалось сохранить выбор.', 'error');
            }
        };

        card.addEventListener('pointerenter', () => setHover(type, name));
        input.addEventListener('focus', () => selectItem(type, name));

        card.append(label, chip);
        panels[type].append(card);
        cards.set(key, card);
        gradeChips.set(key, chip);
        thumbCanvases.set(key, canvas);
    }
}

async function setCategory(type, value) {
    if (!isGroupEnabled(type)) return;
    const changes = {};
    const previous = new Map();
    for (const [name] of SORTED[type]) {
        const key = `${type}/${name}`;
        const input = controls.get(key);
        previous.set(key, input.checked);
        input.checked = value;
        changes[key] = value;
    }
    sync();
    try {
        await chrome.storage.local.set(changes);
        setStatus('Сохранено. Перезагрузите игру.', 'ok');
    } catch {
        for (const [key, prev] of previous) controls.get(key).checked = prev;
        sync();
        setStatus('Не удалось сохранить выбор.', 'error');
    }
}

btnAllOn.onclick = () => setCategory(activeTab, true);
btnAllOff.onclick = () => setCategory(activeTab, false);

btnClear.onclick = async () => {
    btnClear.disabled = true;
    try {
        const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
        const ok = await Promise.race([
            chrome.tabs.sendMessage(tab.id, {type: 'clearCache'}),
            new Promise(resolve => setTimeout(() => resolve(false), 4000))
        ]);
        setStatus(ok ? 'Кэш атласов очищен.' : 'Не удалось очистить кэш.', ok ? 'ok' : 'error');
    } catch {
        setStatus('Откройте вкладку игры и обновите её.', 'error');
    } finally {
        btnClear.disabled = false;
    }
};

function closeOptions() {
    if (optionsOverlay.hidden) return;
    optionsOverlay.hidden = true;
    btnSettings.focus();
}

optionsFrame.addEventListener('load', () => {
    try {
        const doc = optionsFrame.contentDocument;
        const back = doc?.getElementById('btn-back');
        if (back) {
            back.hidden = false;
            back.onclick = closeOptions;
        }
        optionsFrame.contentWindow?.addEventListener('keydown', e => {
            if (e.key === 'Escape') closeOptions();
        });
        back?.focus();
    } catch { /* Ignore cross-origin load errors. */ }
});

btnSettings.onclick = () => {
    optionsOverlay.hidden = false;
    optionsFrame.src = assetURL('options.html');
};

window.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeOptions();
});

for (const type of ['turrets', 'hulls']) {
    tabs[type].onclick = () => switchTab(type);
    tabs[type].onkeydown = e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const other = type === 'turrets' ? 'hulls' : 'turrets';
            switchTab(other);
            tabs[other].focus();
        }
    };
}

viewport.onpointerdown = e => {
    viewport.setPointerCapture(e.pointerId);
};
viewport.onpointermove = e => {
    if (!viewport.hasPointerCapture(e.pointerId)) return;
    yaw -= e.movementX * 0.014;
    tilt = Math.max(0.14, Math.min(1.18, tilt + e.movementY * 0.012));
    stageDirty = true;
    scheduleStageDraw();
};

sync();

// --- Lightweight A3D v3 parser & shared single-context WebGL renderer ---

function quatToMat4(q, pos, scl) {
    const [x, y, z, w] = q;
    const [sx, sy, sz] = scl;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
        (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
        (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
        (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
        pos[0], pos[1], pos[2], 1
    ];
}

function mulMat4(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
        out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
}

function transformPoint(m, x, y, z) {
    return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14]
    ];
}

function transformDir(m, x, y, z) {
    const nx = m[0] * x + m[4] * y + m[8] * z;
    const ny = m[1] * x + m[5] * y + m[9] * z;
    const nz = m[2] * x + m[6] * y + m[10] * z;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
}

function parseA3D(buffer) {
    const v = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const u32 = p => v.getUint32(p, true);
    const i32 = p => v.getInt32(p, true);
    const f32 = p => v.getFloat32(p, true);
    if (buffer.byteLength < 16 || v.getUint32(0) !== 0x41334400 || u32(4) !== 3) throw Error('A3D');

    const meshes = [];
    const nodes = [];
    const parents = [];
    const links = [];

    for (let p = 16; p + 8 <= buffer.byteLength;) {
        const tag = u32(p), len = u32(p + 4), end = p + 8 + len;
        let q = p + 8;
        if (tag === 2) {
            const cnt = u32(q); q += 4;
            for (let i = 0; i < cnt; i++) {
                const count = u32(q + 32), streams = u32(q + 36);
                q += 40;
                let pos, uv, nrm;
                for (let s = 0; s < streams; s++) {
                    const st = u32(q); q += 4;
                    const comps = st === 2 ? 2 : 3;
                    const arr = new Float32Array(count * comps);
                    for (let k = 0; k < arr.length; k++) arr[k] = f32(q + k * 4);
                    q += count * comps * 4;
                    if (st === 1) pos = arr;
                    else if (st === 2) uv = arr;
                    else if (st === 3) nrm = arr;
                }
                const subCount = u32(q); q += 4;
                let indices = new Uint16Array(0);
                for (let s = 0; s < subCount; s++) {
                    const ic = u32(q); q += 4;
                    if (s === 0) {
                        indices = new Uint16Array(ic);
                        for (let k = 0; k < ic; k++) indices[k] = v.getUint16(q + k * 2, true);
                    }
                    q += ic * 2;
                }
                q = (q + 3) & ~3;
                meshes.push({count, pos, uv, nrm, indices});
            }
        } else if (tag === 3) {
            const cnt = u32(q); q += 4;
            for (let i = 0; i < cnt; i++) {
                const nl = u32(q); q += 4;
                let name = '';
                for (let k = 0; k < nl; k++) name += String.fromCharCode(bytes[q + k]);
                q += (nl + 3) & ~3;
                const pos = [f32(q), f32(q + 4), f32(q + 8)];
                const rot = [f32(q + 12), f32(q + 16), f32(q + 20), f32(q + 24)];
                const scl = [f32(q + 28), f32(q + 32), f32(q + 36)];
                q += 40;
                nodes.push({name, mat: quatToMat4(rot, pos, scl)});
            }
            for (let i = 0; i < cnt; i++) {
                parents.push(i32(q)); q += 4;
            }
        } else if (tag === 5) {
            const cnt = u32(q); q += 4;
            for (let i = 0; i < cnt; i++) {
                const mi = u32(q), ni = u32(q + 4), mc = u32(q + 8); q += 12;
                const ms = [];
                for (let m = 0; m < mc; m++) { ms.push(u32(q)); q += 4; }
                links.push({mi, ni, ms});
            }
        }
        p = end;
    }

    const world = new Array(nodes.length);
    const getWorld = i => {
        if (world[i]) return world[i];
        const parent = parents[i];
        world[i] = parent >= 0 ? mulMat4(getWorld(parent), nodes[i].mat) : nodes[i].mat;
        return world[i];
    };

    let mount = [0, 0, 140];
    for (let i = 0; i < nodes.length; i++) {
        if (/^mount/i.test(nodes[i].name)) {
            const m = getWorld(i);
            mount = [m[12], m[13], m[14]];
            break;
        }
    }

    const visual = links.filter(l =>
        l.ms.includes(0) && nodes[l.ni] && meshes[l.mi] && !/^(Box\d+|boundbox|shell)$/i.test(nodes[l.ni].name)
    );
    let totalVerts = 0, totalIdx = 0;
    for (const l of visual) {
        totalVerts += meshes[l.mi].count;
        totalIdx += meshes[l.mi].indices.length;
    }
    const pos = new Float32Array(totalVerts * 3);
    const nrm = new Float32Array(totalVerts * 3);
    const uv = new Float32Array(totalVerts * 2);
    const idx = new Uint16Array(totalIdx);

    let vo = 0, io = 0;
    for (const l of visual) {
        const mesh = meshes[l.mi];
        const m = getWorld(l.ni);
        for (let i = 0; i < mesh.count; i++) {
            const tp = transformPoint(m, mesh.pos[i * 3], mesh.pos[i * 3 + 1], mesh.pos[i * 3 + 2]);
            pos[(vo + i) * 3] = tp[0];
            pos[(vo + i) * 3 + 1] = tp[1];
            pos[(vo + i) * 3 + 2] = tp[2];
            const tn = mesh.nrm
                ? transformDir(m, mesh.nrm[i * 3], mesh.nrm[i * 3 + 1], mesh.nrm[i * 3 + 2])
                : [0, 0, 1];
            nrm[(vo + i) * 3] = tn[0];
            nrm[(vo + i) * 3 + 1] = tn[1];
            nrm[(vo + i) * 3 + 2] = tn[2];
            uv[(vo + i) * 2] = mesh.uv ? mesh.uv[i * 2] : 0;
            uv[(vo + i) * 2 + 1] = mesh.uv ? mesh.uv[i * 2 + 1] : 0;
        }
        for (let i = 0; i < mesh.indices.length; i++) idx[io + i] = mesh.indices[i] + vo;
        vo += mesh.count;
        io += mesh.indices.length;
    }

    return {pos, nrm, uv, idx, mount};
}

function buildCamera(parts, width, height, az, el, fill = 0.84) {
    const ca = Math.cos(az), sa = Math.sin(az);
    const ce = Math.cos(el), se = Math.sin(el);
    const bx = ce * ca, by = ce * sa, bz = se;
    let rx = -by, ry = bx;
    const rl = Math.hypot(rx, ry) || 1;
    rx /= rl; ry /= rl;
    const ux = -ry * bz;
    const uy = rx * bz;
    const uz = -rx * by + ry * bx;

    let minR = Infinity, maxR = -Infinity;
    let minU = Infinity, maxU = -Infinity;
    let minB = Infinity, maxB = -Infinity;
    for (const part of parts) {
        const {pos} = part.geom;
        const [ox, oy, oz] = part.offset;
        for (let i = 0; i < pos.length; i += 3) {
            const x = pos[i] + ox, y = pos[i + 1] + oy, z = pos[i + 2] + oz;
            const pr = x * rx + y * ry;
            const pu = x * ux + y * uy + z * uz;
            const pb = x * bx + y * by + z * bz;
            if (pr < minR) minR = pr; if (pr > maxR) maxR = pr;
            if (pu < minU) minU = pu; if (pu > maxU) maxU = pu;
            if (pb < minB) minB = pb; if (pb > maxB) maxB = pb;
        }
    }

    const cr = (minR + maxR) * 0.5;
    const cu = (minU + maxU) * 0.5;
    const cb = (minB + maxB) * 0.5;
    const tx = cr * rx + cu * ux + cb * bx;
    const ty = cr * ry + cu * uy + cb * by;
    const tz = cu * uz + cb * bz;

    const halfW = Math.max(10, (maxR - minR) * 0.5);
    const halfH = Math.max(10, (maxU - minU) * 0.5);
    const halfD = Math.max(10, (maxB - minB) * 0.5);

    const aspect = width / height;
    const fov = 29 * Math.PI / 180;
    const t = Math.tan(fov * 0.5);
    const dist = Math.max(halfH / (t * fill), halfW / (t * aspect * fill)) + halfD * 0.85;

    const ex = tx + bx * dist, ey = ty + by * dist, ez = tz + bz * dist;
    const view = new Float32Array([
        rx, ux, bx, 0,
        ry, uy, by, 0,
        0, uz, bz, 0,
        -(rx * ex + ry * ey), -(ux * ex + uy * ey + uz * ez), -(bx * ex + by * ey + bz * ez), 1
    ]);

    const near = Math.max(10, dist - halfD * 2.4);
    const far = dist + halfD * 2.4;
    const f = 1 / t;
    const nf = 1 / (near - far);
    const proj = new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, 2 * far * near * nf, 0
    ]);

    return {
        vp: mulMat4(proj, view),
        eye: [ex, ey, ez],
        right: [rx, ry, 0],
        up: [ux, uy, uz],
        back: [bx, by, bz],
        target: [tx, ty, tz],
        scale: Math.min(width / (halfW * 2), height / (halfH * 2)) * fill * 0.9
    };
}

function createGLRenderer() {
    const canvas = document.createElement('canvas');
    canvas.width = 452;
    canvas.height = 400;
    const gl = canvas.getContext('webgl', {alpha: true, antialias: true, premultipliedAlpha: false});
    if (!gl) return null;

    const vsSrc = `
        attribute vec3 aPos;
        attribute vec3 aNrm;
        attribute vec2 aUv;
        uniform mat4 uVP;
        uniform vec3 uOffset;
        varying vec3 vNrm;
        varying vec3 vLocal;
        varying vec3 vWorld;
        varying vec2 vUv;
        void main() {
            vec3 w = aPos + uOffset;
            vWorld = w;
            vLocal = aPos;
            vNrm = aNrm;
            vUv = aUv;
            gl_Position = uVP * vec4(w, 1.0);
        }
    `;
    const fsSrc = `
        precision mediump float;
        uniform sampler2D uMap;
        uniform vec3 uEye;
        uniform float uMuted;
        varying vec3 vNrm;
        varying vec3 vLocal;
        varying vec3 vWorld;
        varying vec2 vUv;

        vec3 hardLight(vec3 base, vec3 blend) {
            return mix(2.0 * base * blend, 1.0 - 2.0 * (1.0 - base) * (1.0 - blend), step(0.5, blend));
        }

        void main() {
            vec3 n = normalize(vNrm);
            vec4 lm = texture2D(uMap, vUv);

            // Tanki Online lightmap.webp stores grayscale AO/seams/wear in RGB even where A=0,
            // composited over the paint via Hard Light (neutral 0.5), with opaque details in A=1.
            // Base paint is calibrated to the classic "Green" khaki-olive starter paint (#474f26).
            vec3 olive = vec3(0.28, 0.31, 0.15);
            vec3 slate = vec3(0.27, 0.29, 0.30);
            vec3 paint = mix(olive, slate, uMuted);
            vec3 painted = hardLight(paint, lm.rgb);
            vec3 albedo = mix(painted, lm.rgb, lm.a);

            // Neutral studio/garage lighting so baked lightmap contrast & edge wear stay accurate.
            vec3 keyDir = normalize(vec3(-0.38, 0.40, 0.84));
            vec3 fillDir = normalize(vec3(0.68, -0.42, 0.38));
            float ndl = max(dot(n, keyDir), 0.0);
            float ndf = max(dot(n, fillDir), 0.0);
            float hemi = 0.5 + 0.5 * n.z;
            vec3 light = vec3(0.48, 0.49, 0.48) * (0.74 + 0.26 * hemi)
                       + vec3(0.56, 0.56, 0.53) * ndl
                       + vec3(0.16, 0.17, 0.16) * ndf;

            gl_FragColor = vec4(albedo * light, 1.0);
        }
    `;

    const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        return s;
    };

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);

    const loc = {
        pos: gl.getAttribLocation(prog, 'aPos'),
        nrm: gl.getAttribLocation(prog, 'aNrm'),
        uv: gl.getAttribLocation(prog, 'aUv'),
        vp: gl.getUniformLocation(prog, 'uVP'),
        offset: gl.getUniformLocation(prog, 'uOffset'),
        eye: gl.getUniformLocation(prog, 'uEye'),
        muted: gl.getUniformLocation(prog, 'uMuted'),
        map: gl.getUniformLocation(prog, 'uMap')
    };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.uniform1i(loc.map, 0);

    const makeBuf = (target, data) => {
        const b = gl.createBuffer();
        gl.bindBuffer(target, b);
        gl.bufferData(target, data, gl.STATIC_DRAW);
        return b;
    };

    return {
        upload(geom, image) {
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            if (image) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
            } else {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 0]));
            }
            return {
                geom,
                posBuf: makeBuf(gl.ARRAY_BUFFER, geom.pos),
                nrmBuf: makeBuf(gl.ARRAY_BUFFER, geom.nrm),
                uvBuf: makeBuf(gl.ARRAY_BUFFER, geom.uv),
                idxBuf: makeBuf(gl.ELEMENT_ARRAY_BUFFER, geom.idx),
                count: geom.idx.length,
                tex
            };
        },
        render(targetCtx, width, height, parts, az, el, fill) {
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            gl.viewport(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            const cam = buildCamera(parts, width, height, az, el, fill);
            gl.uniformMatrix4fv(loc.vp, false, cam.vp);
            gl.uniform3fv(loc.eye, cam.eye);

            for (const part of parts) {
                const {gpu, offset, muted} = part;
                gl.uniform3fv(loc.offset, offset);
                gl.uniform1f(loc.muted, muted ? 1 : 0);

                gl.bindBuffer(gl.ARRAY_BUFFER, gpu.posBuf);
                gl.enableVertexAttribArray(loc.pos);
                gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 0, 0);

                gl.bindBuffer(gl.ARRAY_BUFFER, gpu.nrmBuf);
                gl.enableVertexAttribArray(loc.nrm);
                gl.vertexAttribPointer(loc.nrm, 3, gl.FLOAT, false, 0, 0);

                gl.bindBuffer(gl.ARRAY_BUFFER, gpu.uvBuf);
                gl.enableVertexAttribArray(loc.uv);
                gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 0, 0);

                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, gpu.tex);

                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.idxBuf);
                gl.drawElements(gl.TRIANGLES, gpu.count, gl.UNSIGNED_SHORT, 0);
            }

            targetCtx.clearRect(0, 0, width, height);
            targetCtx.drawImage(canvas, 0, 0);
        }
    };
}

function renderFallback2D(ctx, width, height, parts, az, el, fill) {
    const cam = buildCamera(parts, width, height, az, el, fill);
    const {right: r, up: u, back: b, target: t, scale} = cam;
    const tris = [];
    for (const part of parts) {
        const {pos, idx} = part.geom;
        const [ox, oy, oz] = part.offset;
        const proj = v => {
            const x = pos[v * 3] + ox - t[0];
            const y = pos[v * 3 + 1] + oy - t[1];
            const z = pos[v * 3 + 2] + oz - t[2];
            return [
                width * 0.5 + (x * r[0] + y * r[1]) * scale,
                height * 0.5 - (x * u[0] + y * u[1] + z * u[2]) * scale,
                x * b[0] + y * b[1] + z * b[2]
            ];
        };
        for (let i = 0; i < idx.length; i += 3) {
            const p0 = proj(idx[i]), p1 = proj(idx[i + 1]), p2 = proj(idx[i + 2]);
            tris.push([p0, p1, p2, p0[2] + p1[2] + p2[2], part.muted]);
        }
    }
    tris.sort((a, b) => a[3] - b[3]);
    ctx.clearRect(0, 0, width, height);
    for (const [p0, p1, p2, , muted] of tris) {
        const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az2 = p1[2] - p0[2];
        const bx2 = p2[0] - p0[0], by2 = p2[1] - p0[1], bz2 = p2[2] - p0[2];
        const nx = ay * bz2 - az2 * by2, ny = az2 * bx2 - ax * bz2, nz = ax * by2 - ay * bx2;
        const l = Math.abs(-0.35 * nx - 0.5 * ny + 0.78 * nz) / (Math.hypot(nx, ny, nz) || 1);
        ctx.fillStyle = muted
            ? `hsl(195 8% ${22 + l * 38}%)`
            : `hsl(84 36% ${18 + l * 38}%)`;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = 0.5;
        ctx.stroke();
    }
}

try { renderer = createGLRenderer(); } catch { renderer = null; }

function drawScene(ctx, width, height, entries, az, el, fill) {
    if (renderer) {
        renderer.render(ctx, width, height, entries, az, el, fill);
    } else {
        renderFallback2D(ctx, width, height, entries, az, el, fill);
    }
}

function activePair() {
    return {
        turret: hovered?.type === 'turrets' ? hovered.name : preview.turrets,
        hull: hovered?.type === 'hulls' ? hovered.name : preview.hulls
    };
}

function drawStage() {
    rafId = 0;
    if (!stageDirty || !stageCtx) return;
    const {hull: hName, turret: tName} = activePair();
    const hKey = `hulls/${hName}`;
    const tKey = `turrets/${tName}`;
    const hull = modelCache.get(`${hKey}/${getGrade(hKey)}`);
    const turret = modelCache.get(`${tKey}/${getGrade(tKey)}`);
    if (!hull || !turret) return;
    stageDirty = false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round((viewport.clientWidth || 224) * dpr));
    const h = Math.max(1, Math.round((viewport.clientHeight || 206) * dpr));
    if (stageCanvas.width !== w || stageCanvas.height !== h) {
        stageCanvas.width = w;
        stageCanvas.height = h;
    }
    drawScene(stageCtx, w, h, [
        {geom: hull.geom, gpu: hull.gpu, offset: [0, 0, 0], muted: !isClassicActive('hulls', hName)},
        {geom: turret.geom, gpu: turret.gpu, offset: hull.geom.mount, muted: !isClassicActive('turrets', tName)}
    ], yaw, tilt, 0.82);
}

function scheduleStageDraw() {
    if (!rafId) rafId = requestAnimationFrame(drawStage);
}

function assetURL(rel) {
    return typeof chrome.runtime?.getURL === 'function' ? chrome.runtime.getURL(rel) : rel;
}

async function loadImage(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
}

const pendingLoads = new Map();

function loadModel(key, grade = getGrade(key)) {
    const cacheKey = `${key}/${grade}`;
    if (modelCache.has(cacheKey)) return Promise.resolve(modelCache.get(cacheKey));
    if (pendingLoads.has(cacheKey)) return pendingLoads.get(cacheKey);

    const job = (async () => {
        const sub = grade === 'm3' ? key : `${key}/${grade}`;
        const base = assetURL(`resources/${sub}/`);
        // Use HTMLImageElement so WebGL keeps raw RGB bytes inside alpha=0 lightmap pixels.
        const [modelRes, mapImg] = await Promise.all([
            fetch(`${base}object.a3d`).catch(() => null),
            loadImage(`${base}lightmap.webp`).catch(() => null)
        ]);
        if (!modelRes?.ok) return null;
        const geom = parseA3D(await modelRes.arrayBuffer());
        const gpu = renderer ? renderer.upload(geom, mapImg) : null;
        const entry = {geom, gpu};
        modelCache.set(cacheKey, entry);

        if (getGrade(key) === grade) renderCardThumb(key);
        const {hull, turret} = activePair();
        if (key === `hulls/${hull}` || key === `turrets/${turret}`) {
            stageDirty = true;
            scheduleStageDraw();
        }
        return entry;
    })();
    pendingLoads.set(cacheKey, job);
    job.finally(() => pendingLoads.delete(cacheKey));
    return job;
}

const priority = [
    preview.hulls && `hulls/${preview.hulls}`,
    preview.turrets && `turrets/${preview.turrets}`,
    ...SORTED.turrets.map(([name]) => `turrets/${name}`),
    ...SORTED.hulls.map(([name]) => `hulls/${name}`)
].filter(Boolean);
const seen = new Set();
for (const key of priority) {
    if (seen.has(key)) continue;
    seen.add(key);
    loadModel(key).catch(() => {});
}
