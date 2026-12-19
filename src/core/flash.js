// Desktop HUD adapter for the 3c2ed6ee client. Never read or redraw WebGL pixels.
function identify(node) {
    if (typeof node?.m4q !== 'function' || typeof node.b3m !== 'function') return;
    if ('l12d_1' in node && 'i12d_1' in node && 'j12d_1' in node) return 'items';
    if ('t122_1' in node && 'a123_1' in node && 'u122_1' in node) return 'fund';
    if ('f1gv_1' in node && 'z1gv_1' in node && 'i1gv_1' in node) return 'chat';
    if ('z11q_1' in node && 'k11r_1' in node && 'w11r_1' in node) return 'log';
}

// Child coordinates are absolute. Validate the entire subtree before moving it.
function translate(node, x, y) {
    const dx = x - node.p4e(), dy = y - node.q4e();
    if (!dx && !dy) return;
    const parts = [];
    node.b3m(part => {
        const left = part.p4e() + dx, top = part.q4e() + dy;
        if (!Number.isFinite(left + top) || typeof part.o4q !== 'function' ||
            typeof part.p4q !== 'function') throw Error('Unsupported HUD');
        parts.push({part, left, top});
    });
    for (const {part, left, top} of parts) {
        part.o4q(left);
        part.p4q(top);
    }
}

function arrange(node, kind, viewport) {
    const width = viewport.h29(), height = viewport.g29();
    if (!(width >= 960 && height >= 540)) return;
    if (kind === 'items') {
        if (!node.h12d_1) return; // touch controls
        const items = node.l12d_1.t();
        let x = 10;
        while (items.u()) {
            const item = items.v();
            if (!item.b3l()) continue;
            const w = item.h29(), h = item.g29();
            if (!(w > 0 && w <= 120 && h > 0 && h <= 120)) continue;
            translate(item, x, height - h - 10);
            x += w + 8;
        }
    } else if (kind === 'chat') translate(node, 10, height - node.g29() - 92);
    else if (kind === 'log') translate(node, width - node.h29() - 10, 42);
    else if (kind === 'fund') translate(node, width - node.h29() - 156, height - node.g29() - 10);
}

// Observe creation only during battle startup. Keep no global hook during play.
function watchHud() {
    const push = Array.prototype.push;
    const seen = new WeakSet();
    const kinds = new Set();
    function stop() {
        clearTimeout(timer);
        if (Array.prototype.push === observe) Array.prototype.push = push;
    }
    function observe(value) {
        const length = Reflect.apply(push, this, arguments);
        try {
            const kind = identify(value);
            if (kind && !seen.has(value)) {
                seen.add(value);
                const layout = value.m4q;
                value.m4q = function(viewport) {
                    const result = Reflect.apply(layout, this, arguments);
                    try {
                        if (this === value && this.q35_1?.r35_1?.c2a_1?.includes(this))
                            arrange(this, kind, viewport);
                    } catch { value.m4q = layout; }
                    return result;
                };
                kinds.add(kind);
                if (kinds.size === 4) stop();
            }
        } catch { /* unrelated page data */ }
        return length;
    }
    const timer = setTimeout(stop, 10000);
    Array.prototype.push = observe;
    return stop;
}

export function installFlash() {
    const enable = () => document.documentElement.setAttribute('data-pp-flash', '');
    if (document.documentElement) enable();
    else document.addEventListener('DOMContentLoaded', enable, {once:true});
    // Open the native channel once per lobby. Closing it manually stays effective.
    const opened = new WeakSet();
    function dockChat() {
        const nav = document.querySelector('.ProBattlesComponentStyle-navigationBlock');
        if (!nav || opened.has(nav) || !matchMedia('(min-width:1200px) and (min-height:640px)').matches) return;
        const chat = nav.querySelector('.ProBattlesComponentStyle-chatIcon');
        if (!chat || !chat.getClientRects().length || !document.querySelector('.ProBattlesComponentStyle-table')) return;
        opened.add(nav);
        if (!document.querySelector('.ChatComponentStyle-chatWindow')) chat.click();
    }
    const observer = new MutationObserver(records => {
        for (const record of records) {
            for (const element of record.addedNodes) {
                if (element.nodeType !== 1 || !element.classList.contains('ProBattlesComponentStyle-navigationBlock') &&
                    !element.classList.contains('ProBattlesComponentStyle-table') &&
                    !element.getElementsByClassName('ProBattlesComponentStyle-navigationBlock').length) continue;
                requestAnimationFrame(dockChat);
                return;
            }
        }
    });
    observer.observe(document,{subtree:true,childList:true});
    dockChat();
    let stop;
    window.addEventListener('pixelpast:stats', ({detail}) => {
        if (!/^\d{1,20}$/.test(detail) || !document.querySelector('script[src*="main.3c2ed6ee.js"]')) return;
        stop?.();
        stop = watchHud();
    });
}
