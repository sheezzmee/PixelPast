// Live GPU hot-swap for legacy tank grades (M0-M3) in WebGL1/WebGL2.
// Tracks lightmap.webp textures and raw A3D vertex/index buffers served by PixelPast,
// then updates those GPU handles in place when chrome.storage.local `grades` changes.

function fnv1a(bytes) {
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.byteLength; i++) {
        h ^= bytes[i];
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0') + ':' + bytes.byteLength;
}

function asBytes(data, srcOffset = 0, length = 0) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
        const bpe = data.BYTES_PER_ELEMENT || 1;
        const off = data.byteOffset + srcOffset * bpe;
        const len = length ? length * bpe : data.byteLength - srcOffset * bpe;
        if (len <= 0 || off < 0 || off + len > data.buffer.byteLength) return null;
        return new Uint8Array(data.buffer, off, len);
    }
    return null;
}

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

function parseA3DMeshes(buffer) {
    const v = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const u32 = p => v.getUint32(p, true);
    const i32 = p => v.getInt32(p, true);
    const f32 = p => v.getFloat32(p, true);
    if (buffer.byteLength < 16 || v.getUint32(0) !== 0x41334400 || u32(4) !== 3) return [];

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
                let pos, nrm, uv, smooth;
                for (let s = 0; s < streams; s++) {
                    const st = u32(q); q += 4;
                    const comps = st === 2 ? 2 : 3;
                    const byteLen = count * comps * 4;
                    const slice = buffer.slice(q, q + byteLen);
                    q += byteLen;
                    if (st === 1) pos = slice;
                    else if (st === 2) uv = slice;
                    else if (st === 3) nrm = slice;
                    else if (st === 6) smooth = slice;
                }
                const subCount = u32(q); q += 4;
                let idx = new ArrayBuffer(0);
                for (let s = 0; s < subCount; s++) {
                    const ic = u32(q); q += 4;
                    if (s === 0) idx = buffer.slice(q, q + ic * 2);
                    q += ic * 2;
                }
                q = (q + 3) & ~3;
                meshes.push({count, pos, nrm, uv, smooth, idx});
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
            for (let i = 0; i < cnt; i++) { parents.push(i32(q)); q += 4; }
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

    const rel = new Array(nodes.length);
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const getRel = i => {
        if (rel[i]) return rel[i];
        const parent = parents[i];
        // Keep root (index 0) at identity so child parts align in root-local space.
        rel[i] = i === 0 || parent < 0 ? identity : mulMat4(getRel(parent), nodes[i].mat);
        return rel[i];
    };

    const visual = [];
    for (const l of links) {
        if (!l.ms.includes(0) || !nodes[l.ni] || !meshes[l.mi]) continue;
        if (/^(Box\d+|boundbox|shell)$/i.test(nodes[l.ni].name)) continue;
        visual.push({...meshes[l.mi], mat: getRel(l.ni), isRoot: l.ni === 0});
    }
    return visual;
}

function mergeMeshes(list) {
    if (list.length === 1) return list[0];
    let totalV = 0, totalI = 0;
    for (const m of list) {
        totalV += m.count;
        totalI += m.idx.byteLength >> 1;
    }
    const pos = new Float32Array(totalV * 3);
    const nrm = new Float32Array(totalV * 3);
    const uv = new Float32Array(totalV * 2);
    const smooth = new Float32Array(totalV * 3);
    const idx = new Uint16Array(totalI);
    const xformDir = (mat, x, y, z) => {
        const nx = mat[0] * x + mat[4] * y + mat[8] * z;
        const ny = mat[1] * x + mat[5] * y + mat[9] * z;
        const nz = mat[2] * x + mat[6] * y + mat[10] * z;
        const l = Math.hypot(nx, ny, nz) || 1;
        return [nx / l, ny / l, nz / l];
    };
    let vo = 0, io = 0;
    for (const m of list) {
        const mat = m.mat;
        const sp = new Float32Array(m.pos);
        const sn = new Float32Array(m.nrm);
        const su = new Float32Array(m.uv);
        const ss = m.smooth ? new Float32Array(m.smooth) : sn;
        const si = new Uint16Array(m.idx);
        for (let i = 0; i < m.count; i++) {
            const x = sp[i * 3], y = sp[i * 3 + 1], z = sp[i * 3 + 2];
            pos[(vo + i) * 3] = mat[0] * x + mat[4] * y + mat[8] * z + mat[12];
            pos[(vo + i) * 3 + 1] = mat[1] * x + mat[5] * y + mat[9] * z + mat[13];
            pos[(vo + i) * 3 + 2] = mat[2] * x + mat[6] * y + mat[10] * z + mat[14];
            const tn = xformDir(mat, sn[i * 3], sn[i * 3 + 1], sn[i * 3 + 2]);
            nrm[(vo + i) * 3] = tn[0]; nrm[(vo + i) * 3 + 1] = tn[1]; nrm[(vo + i) * 3 + 2] = tn[2];
            const ts = xformDir(mat, ss[i * 3], ss[i * 3 + 1], ss[i * 3 + 2]);
            smooth[(vo + i) * 3] = ts[0]; smooth[(vo + i) * 3 + 1] = ts[1]; smooth[(vo + i) * 3 + 2] = ts[2];
            uv[(vo + i) * 2] = su[i * 2];
            uv[(vo + i) * 2 + 1] = su[i * 2 + 1];
        }
        for (let i = 0; i < si.length; i++) idx[io + i] = si[i] + vo;
        vo += m.count;
        io += si.length;
    }
    return {
        count: totalV,
        pos: pos.buffer,
        nrm: nrm.buffer,
        uv: uv.buffer,
        smooth: smooth.buffer,
        idx: idx.buffer
    };
}

export function createHotswap(win, readFile, variants) {
    const ctors = [win.WebGL2RenderingContext, win.WebGLRenderingContext].filter(Boolean);
    if (!ctors.length || !win.createImageBitmap || !win.Blob) return {observe() {}, swap: async () => false};

    const texTag = new WeakMap(); // Response / Blob / ArrayBuffer / ImageBitmap -> {unit, grade}
    const bufLengths = new Set(); // byteLengths of known A3D streams (fast-path filter)
    const bufSigs = new Map();    // hash -> {unit, grade, meshIdx, stream}
    const bufUsage = new WeakMap(); // WebGLBuffer -> usage enum
    const bufOwner = new WeakMap(); // WebGLBuffer -> {unit, gl, meshIdx, stream}
    const texOwner = new WeakMap(); // WebGLTexture -> rec
    const iboOverride = new WeakMap(); // WebGLBuffer -> replacement index count
    const ctxState = new WeakMap(); // gl -> {vao, vaoIbo, defaultIbo, arrayBuf, texUnit, tex2d, orig}
    let hasIboOverride = false;

    // unit ('turrets/railgun') -> { textures: Set<rec>, meshes: Map<gl, Map<meshIdx, slot>>, seq, desired }
    const units = new Map();
    const getUnit = unit => {
        let u = units.get(unit);
        if (!u) { u = {textures: new Set(), meshes: new Map(), seq: 0, desired: null, reapply: false}; units.set(unit, u); }
        return u;
    };

    function scheduleReapply(unit, u, observedGrade) {
        if (!u.desired || u.desired === observedGrade || u.reapply) return;
        u.reapply = true;
        queueMicrotask(() => {
            u.reapply = false;
            if (u.desired) swap(unit, u.desired).catch(() => {});
        });
    }

    const getState = (gl, orig) => {
        let s = ctxState.get(gl);
        if (!s) {
            s = {vao: null, vaoIbo: new WeakMap(), defaultIbo: null, arrayBuf: null, texUnit: 0, tex2d: [], fbo: null, orig};
            ctxState.set(gl, s);
        }
        return s;
    };
    const getIbo = st => st.vao ? (st.vaoIbo.get(st.vao) || null) : st.defaultIbo;
    const setIbo = (st, buf) => {
        if (st.vao) st.vaoIbo.set(st.vao, buf || null);
        else st.defaultIbo = buf || null;
    };

    // Track Response -> clone / Blob / ArrayBuffer -> Blob -> ImageBitmap / Image
    const origClone = win.Response?.prototype.clone;
    if (origClone) {
        win.Response.prototype.clone = function () {
            const c = origClone.apply(this, arguments);
            const tag = texTag.get(this);
            if (tag) texTag.set(c, tag);
            return c;
        };
    }
    const origBlob = win.Response?.prototype.blob;
    if (origBlob) {
        win.Response.prototype.blob = function () {
            const p = origBlob.apply(this, arguments);
            const tag = texTag.get(this);
            if (tag) return p.then(b => { texTag.set(b, tag); return b; });
            return p;
        };
    }
    const origAB = win.Response?.prototype.arrayBuffer;
    if (origAB) {
        win.Response.prototype.arrayBuffer = function () {
            const p = origAB.apply(this, arguments);
            const tag = texTag.get(this);
            if (tag) return p.then(ab => { texTag.set(ab, tag); return ab; });
            return p;
        };
    }
    const OrigBlob = win.Blob;
    if (OrigBlob) {
        win.Blob = new Proxy(OrigBlob, {
            construct(Target, args, newTarget) {
                const b = Reflect.construct(Target, args, newTarget);
                const parts = args[0];
                if (Array.isArray(parts)) {
                    for (const part of parts) {
                        const tag = part && typeof part === 'object'
                            ? (texTag.get(part) || (part.buffer && texTag.get(part.buffer)))
                            : null;
                        if (tag) { texTag.set(b, tag); break; }
                    }
                }
                return b;
            }
        });
    }
    const origCIB = win.createImageBitmap;
    win.createImageBitmap = function (src) {
        const p = origCIB.apply(this, arguments);
        const tag = src && typeof src === 'object' ? texTag.get(src) : null;
        if (tag) return p.then(bm => { texTag.set(bm, tag); return bm; });
        return p;
    };

    function detachBuffer(buf) {
        const own = bufOwner.get(buf);
        if (!own) return;
        bufOwner.delete(buf);
        iboOverride.delete(buf);
        const byGl = units.get(own.unit)?.meshes.get(own.gl);
        const slot = byGl?.get(own.meshIdx);
        if (slot && slot[own.stream] === buf) delete slot[own.stream];
    }

    function detachTexture(tex) {
        const rec = texOwner.get(tex);
        if (!rec) return;
        texOwner.delete(tex);
        units.get(rec.unit)?.textures.delete(rec);
    }

    function recordBuffer(gl, st, buf, data, srcOffset = 0, length = 0) {
        if (!buf || !data) return;
        const bytes = asBytes(data, srcOffset, length);
        if (!bytes || !bufLengths.has(bytes.byteLength)) return;
        const info = bufSigs.get(fnv1a(bytes));
        if (!info) return;
        detachBuffer(buf);
        const u = getUnit(info.unit);
        let byGl = u.meshes.get(gl);
        if (!byGl) { byGl = new Map(); u.meshes.set(gl, byGl); }
        let slot = byGl.get(info.meshIdx);
        if (!slot) { slot = {}; byGl.set(info.meshIdx, slot); }
        slot[info.stream] = buf;
        bufOwner.set(buf, {unit: info.unit, gl, meshIdx: info.meshIdx, stream: info.stream});
        scheduleReapply(info.unit, u, info.grade);
    }

    function recordTexture(gl, st, tex, args, src) {
        if (!tex || !src || typeof src !== 'object') return;
        const tag = texTag.get(src);
        if (!tag) return;
        detachTexture(tex);
        const rec = {
            unit: tag.unit,
            gl,
            tex,
            target: args[0],
            internalformat: args[2],
            format: args.length === 6 ? args[3] : args[6],
            type: args.length === 6 ? args[4] : args[7],
            flipY: Boolean(gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL)),
            mipmapped: false
        };
        const u = getUnit(tag.unit);
        u.textures.add(rec);
        texOwner.set(tex, rec);
        scheduleReapply(tag.unit, u, tag.grade);
    }

    const hooked = new WeakSet();
    for (const Ctor of ctors) {
        const proto = Ctor.prototype;
        if (hooked.has(proto)) continue;
        hooked.add(proto);

        const orig = {
            activeTexture: proto.activeTexture,
            bindBuffer: proto.bindBuffer,
            bindTexture: proto.bindTexture,
            bindVertexArray: proto.bindVertexArray,
            bufferData: proto.bufferData,
            bufferSubData: proto.bufferSubData,
            texImage2D: proto.texImage2D,
            generateMipmap: proto.generateMipmap,
            texParameteri: proto.texParameteri,
            deleteBuffer: proto.deleteBuffer,
            deleteTexture: proto.deleteTexture,
            drawElements: proto.drawElements,
            drawElementsInstanced: proto.drawElementsInstanced
        };

        proto.activeTexture = function (unit) {
            getState(this, orig).texUnit = Math.max(0, unit - this.TEXTURE0);
            return orig.activeTexture.apply(this, arguments);
        };

        proto.bindBuffer = function (target, buf) {
            const st = getState(this, orig);
            if (target === this.ARRAY_BUFFER) st.arrayBuf = buf || null;
            else if (target === this.ELEMENT_ARRAY_BUFFER) setIbo(st, buf);
            return orig.bindBuffer.apply(this, arguments);
        };

        if (orig.bindVertexArray) {
            proto.bindVertexArray = function (vao) {
                getState(this, orig).vao = vao || null;
                return orig.bindVertexArray.apply(this, arguments);
            };
        }

        proto.bindTexture = function (target, tex) {
            if (target === this.TEXTURE_2D) {
                const st = getState(this, orig);
                st.tex2d[st.texUnit] = tex || null;
            }
            return orig.bindTexture.apply(this, arguments);
        };

        proto.bufferData = function (target, data, usage, srcOffset, length) {
            const st = getState(this, orig);
            const buf = target === this.ARRAY_BUFFER ? st.arrayBuf
                : (target === this.ELEMENT_ARRAY_BUFFER ? getIbo(st) : null);
            if (buf) {
                bufUsage.set(buf, usage);
                detachBuffer(buf);
                if (typeof data !== 'number') recordBuffer(this, st, buf, data, srcOffset || 0, length || 0);
            }
            return orig.bufferData.apply(this, arguments);
        };

        proto.bufferSubData = function (target, offset, data, srcOffset, length) {
            const st = getState(this, orig);
            if (offset === 0) {
                const buf = target === this.ARRAY_BUFFER ? st.arrayBuf
                    : (target === this.ELEMENT_ARRAY_BUFFER ? getIbo(st) : null);
                recordBuffer(this, st, buf, data, srcOffset || 0, length || 0);
            }
            return orig.bufferSubData.apply(this, arguments);
        };

        proto.texImage2D = function (...args) {
            const res = orig.texImage2D.apply(this, args);
            if (args[0] === this.TEXTURE_2D && args[1] === 0 && (args.length === 6 || args.length === 9)) {
                const st = getState(this, orig);
                recordTexture(this, st, st.tex2d[st.texUnit], args, args[args.length - 1]);
            }
            return res;
        };

        proto.generateMipmap = function (target) {
            if (target === this.TEXTURE_2D) {
                const st = getState(this, orig);
                const rec = texOwner.get(st.tex2d[st.texUnit]);
                if (rec) rec.mipmapped = true;
            }
            return orig.generateMipmap.apply(this, arguments);
        };

        proto.texParameteri = function (target, pname, param) {
            if (target === this.TEXTURE_2D && pname === this.TEXTURE_MIN_FILTER && param >= 0x2700) {
                const st = getState(this, orig);
                const rec = texOwner.get(st.tex2d[st.texUnit]);
                if (rec) rec.mipmapped = true;
            }
            return orig.texParameteri.apply(this, arguments);
        };

        proto.deleteBuffer = function (buf) {
            if (buf) detachBuffer(buf);
            return orig.deleteBuffer.apply(this, arguments);
        };

        proto.deleteTexture = function (tex) {
            if (tex) detachTexture(tex);
            return orig.deleteTexture.apply(this, arguments);
        };

        proto.drawElements = function (mode, count, type, offset) {
            if (hasIboOverride) {
                const st = ctxState.get(this);
                const ibo = st && getIbo(st);
                const ov = ibo && iboOverride.get(ibo);
                if (ov !== undefined) {
                    if (ov === 0) return;
                    return orig.drawElements.call(this, mode, ov, type, offset);
                }
            }
            return orig.drawElements.apply(this, arguments);
        };

        if (orig.drawElementsInstanced) {
            proto.drawElementsInstanced = function (mode, count, type, offset, instances) {
                if (hasIboOverride) {
                    const st = ctxState.get(this);
                    const ibo = st && getIbo(st);
                    const ov = ibo && iboOverride.get(ibo);
                    if (ov !== undefined) {
                        if (ov === 0) return;
                        return orig.drawElementsInstanced.call(this, mode, ov, type, offset, instances);
                    }
                }
                return orig.drawElementsInstanced.apply(this, arguments);
            };
        }
    }

    function registerA3D(unit, grade, bytes) {
        try {
            const list = parseA3DMeshes(bytes);
            list.forEach((m, meshIdx) => {
                for (const stream of ['pos', 'nrm', 'uv', 'smooth', 'idx']) {
                    const arr = m[stream];
                    if (!arr || !arr.byteLength) continue;
                    bufLengths.add(arr.byteLength);
                    bufSigs.set(fnv1a(new Uint8Array(arr)), {unit, grade, meshIdx, stream});
                }
            });
        } catch { /* Ignore malformed model data. */ }
    }

    function observe(unit, file, bytes, response, grade = 'm3') {
        if (file === 'lightmap.webp') {
            const tag = {unit, grade};
            texTag.set(response, tag);
            texTag.set(bytes, tag);
        } else if (file === 'object.a3d') {
            registerA3D(unit, grade, bytes);
        }
    }

    function decodeBitmap(bytes, flipY) {
        const blob = new OrigBlob([bytes], {type: 'image/webp'});
        return origCIB.call(win, blob, {
            premultiplyAlpha: 'none',
            colorSpaceConversion: 'none',
            imageOrientation: flipY ? 'flipY' : 'none'
        });
    }

    function applyTexture(rec, bitmap) {
        const {gl, tex} = rec;
        if (gl.isContextLost()) return;
        const st = ctxState.get(gl);
        if (!st) return;
        const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);
        try {
            st.orig.bindTexture.call(gl, gl.TEXTURE_2D, tex);
            st.orig.texImage2D.call(gl, gl.TEXTURE_2D, 0, rec.internalformat, rec.format, rec.type, bitmap);
            if (rec.mipmapped) st.orig.generateMipmap.call(gl, gl.TEXTURE_2D);
        } finally {
            st.orig.bindTexture.call(gl, gl.TEXTURE_2D, prevTex);
        }
    }

    function applyMeshes(gl, bySlot, newMeshes) {
        if (gl.isContextLost() || !newMeshes.length) return;
        const st = ctxState.get(gl);
        if (!st) return;
        const slotIds = [...bySlot.keys()].sort((a, b) => a - b);
        if (!slotIds.length) return;
        const singleSlot = slotIds.length === 1 && newMeshes.length > 1;
        const merged = singleSlot ? mergeMeshes(newMeshes) : null;

        const isGL2 = typeof win.WebGL2RenderingContext !== 'undefined' && gl instanceof win.WebGL2RenderingContext;
        const prevVao = isGL2 ? gl.getParameter(gl.VERTEX_ARRAY_BINDING) : null;
        const prevArray = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        try {
            if (isGL2) st.orig.bindVertexArray.call(gl, null);
            const prevElem = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
            try {
                for (let i = 0; i < slotIds.length; i++) {
                    const slot = bySlot.get(slotIds[i]);
                    const src = singleSlot ? merged : newMeshes[i];
                    if (!src) {
                        if (slot.idx) {
                            iboOverride.set(slot.idx, 0);
                            hasIboOverride = true;
                        }
                        continue;
                    }
                    for (const stream of ['pos', 'nrm', 'uv', 'smooth']) {
                        const buf = slot[stream];
                        const data = src[stream] || (stream === 'smooth' ? src.nrm : null);
                        if (!buf || !data) continue;
                        st.orig.bindBuffer.call(gl, gl.ARRAY_BUFFER, buf);
                        st.orig.bufferData.call(gl, gl.ARRAY_BUFFER, data, bufUsage.get(buf) || gl.STATIC_DRAW);
                    }
                    if (slot.idx && src.idx) {
                        st.orig.bindBuffer.call(gl, gl.ELEMENT_ARRAY_BUFFER, slot.idx);
                        st.orig.bufferData.call(gl, gl.ELEMENT_ARRAY_BUFFER, src.idx, bufUsage.get(slot.idx) || gl.STATIC_DRAW);
                        iboOverride.set(slot.idx, src.idx.byteLength >> 1);
                        hasIboOverride = true;
                    }
                }
            } finally {
                st.orig.bindBuffer.call(gl, gl.ELEMENT_ARRAY_BUFFER, prevElem);
            }
        } finally {
            st.orig.bindBuffer.call(gl, gl.ARRAY_BUFFER, prevArray);
            if (isGL2) st.orig.bindVertexArray.call(gl, prevVao);
        }
    }

    async function swap(unit, grade) {
        const u = getUnit(unit);
        u.desired = grade;
        if (!u.textures.size && !u.meshes.size) return false;
        const token = ++u.seq;
        const useAlt = /^m[0-2]$/.test(grade) && variants?.[unit + '/' + grade];
        const lmPath = useAlt ? useAlt['lightmap.webp'] : `resources/${unit}/lightmap.webp`;
        const a3dPath = useAlt ? useAlt['object.a3d'] : `resources/${unit}/object.a3d`;
        let bmNormal = null, bmFlipped = null;
        try {
            const [lmBytes, a3dBytes] = await Promise.all([
                readFile('lightmap.webp', lmPath),
                readFile('object.a3d', a3dPath)
            ]);
            if (u.seq !== token) return false;
            const needNormal = [...u.textures].some(r => !r.flipY);
            const needFlipped = [...u.textures].some(r => r.flipY);
            if (needNormal) bmNormal = await decodeBitmap(lmBytes, false);
            if (needFlipped) bmFlipped = await decodeBitmap(lmBytes, true);
            if (u.seq !== token) return false;
            const newMeshes = parseA3DMeshes(a3dBytes);
            if (!newMeshes.length) return false;
            for (const rec of u.textures) {
                const bm = rec.flipY ? bmFlipped : bmNormal;
                if (bm) try { applyTexture(rec, bm); } catch {}
            }
            for (const [gl, bySlot] of u.meshes) {
                try { applyMeshes(gl, bySlot, newMeshes); } catch {}
            }
            return true;
        } catch (e) {
            console.warn('[PP-HS] swap failed', unit, grade, e);
            return false;
        } finally {
            bmNormal?.close();
            bmFlipped?.close();
        }
    }

    return {observe, swap};
}
