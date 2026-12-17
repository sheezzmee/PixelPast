// Some CDNs serve a successful HTML response for missing assets. Inspect bytes
// before handing a complete group of models and images to the game.
export function imageType(buffer) {
    const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const n = b.byteLength;
    const tag = (i,s) => {
        for(let j=0;j<s.length;j++) if(b[i+j]!==s.charCodeAt(j)) return false;
        return true;
    };
    if (n>=45 && b[0]===137 && tag(1,'PNG') && b[4]===13 && b[5]===10 && b[6]===26 && b[7]===10 && tag(12,'IHDR') && tag(n-8,'IEND')) return 'image/png';
    if (n>=20 && b[0]===255 && b[1]===216 && b[2]===255 && b[n-2]===255 && b[n-1]===217) return 'image/jpeg';
    if (n>=20 && tag(0,'RIFF') && tag(8,'WEBP') && tag(12,'VP8') &&
        new DataView(b.buffer,b.byteOffset,n).getUint32(4,true)+8<=n) return 'image/webp';
    throw Error('Invalid or truncated texture');
}

export async function decodeImage(bytes) {
    const blob = new Blob([bytes],{type:imageType(bytes)});
    return createImageBitmap(blob, {imageOrientation:'none'});
}

export async function validateResource(file, bytes) {
    if (/\.(png|jpe?g|webp)$/i.test(file)) {
        const type = imageType(bytes);
        if (typeof createImageBitmap === 'function') (await decodeImage(bytes)).close();
        return type;
    }
    const b = new Uint8Array(bytes);
    if (/\.3ds$/i.test(file) && (b.length<6 || b[0]!==77 || b[1]!==77 ||
        new DataView(b.buffer,b.byteOffset,b.byteLength).getUint32(2,true)!==b.length)) throw Error('Invalid 3DS');
    if (file==='object.a3d') {
        const view=new DataView(b.buffer,b.byteOffset,b.byteLength);
        if (b.length<16 || view.getUint32(0)!==0x41334400 ||
            view.getUint32(4,true)!==3 || view.getUint32(12,true)!==b.length-16)
            throw Error('Invalid A3D');
    }
    if (file==='meta.info') {
        if (!Array.isArray(JSON.parse(new TextDecoder().decode(b)))) throw Error('Invalid metadata');
        return 'application/json';
    }
    return 'application/octet-stream';
}
