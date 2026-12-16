import {decodeImage,imageType} from './images.js';
import {restoreHouse} from './house.js';
import {cliffSurface} from './cliffs.js';
import {lookup, paintFaces} from './uv.js';

// No mesh correspondence: preserve the live UV islands, window edges and alpha.
// Sample a luminance-ordered palette and fine grain without importing UV seams.
function finish(target, sample) {
    const data=target.data, tex=sample.data;
    const histogram=new Uint32Array(256), rgb=new Float64Array(256*3);
    const grain=new Int8Array(64*64);
    let count=0;
    for(let i=0;i<tex.length;i+=4) {
        const l=(tex[i]*3+tex[i+1]*6+tex[i+2])/10|0;
        if(l<20 || tex[i+3]<128) continue;
        histogram[l]++; count++;
        for(let c=0;c<3;c++) rgb[l*3+c]+=tex[i+c];
    }
    if (!count) return;
    for(let i=0;tex.length>4 && i<grain.length;i++) {
        const k=4*((i*7919)%(tex.length/4-1));
        grain[i]=Math.min(5,Math.max(-5,(tex[k+1]-tex[k+5])*.35));
    }
    const ramp=new Uint8ClampedArray(768);
    let bin=0, below=0;
    for(let l=0;l<256;l++) {
        const rank=(.015+.97*l/255)*count;
        while(bin<255 && below+histogram[bin]<=rank) below+=histogram[bin++];
        for(let c=0;c<3;c++) ramp[3*l+c]=rgb[3*bin+c]/histogram[bin];
    }
    for(let i=0;i<data.length;i+=4) {
        const l=(data[i]*3+data[i+1]*6+data[i+2])/10|0;
        if(l<12 || !data[i+3]) continue;
        const g=grain[((i>>2)*997+((i>>2)/target.width|0)*73)&4095];
        for(let c=0;c<3;c++) {
            const color=ramp[l*3+c], value=data[i+c];
            data[i+c]=Math.max(10,value*.47+l*.16+color*.37+g);
        }
    }
}

export function material(images,key) {
    if (images[key]) return images[key];
    const winter=key.includes('Winter')?' Winter':'';
    const [library,name]=key.split('/');
    const base=library.replace(' Winter','');
    let alias;
    if(base.startsWith('Bush')) alias='Trees'+winter+'/tree01';
    if(base==='Land Rise') alias='Land Rise'+winter+'/land03';
    if(base==='Passage') alias='Industrial Bridge'+winter+'/brid_1';
    if(base.startsWith('Iran')) alias=/grass/.test(name)?'Land Hills/land1':'Land Tiles/asp_1';
    if(base==='Exterior' || base==='Roadblock') alias='Industrial Elements'+winter+'/contain';
    return alias && images[alias] ? {...images[alias],direct:false} : null;
}

export async function render(ctx, rect, entry, meshes, paired, bytes) {
    const {x,y,w,h,key}=rect;
    const cliff=!paired && key.startsWith('Cliffs');
    const texture=await decodeImage(bytes);
    try {
        if(paired || entry.direct) {
            // An opaque JPEG cannot supply a cutout mask. Keep the existing
            // silhouette unless a new model with its own UVs owns the slot.
            const mask=entry.preserveAlpha || (!paired && !(entry.alpha ?? (imageType(bytes)!=='image/jpeg')));
            ctx.save();
            try {
                ctx.beginPath();
                ctx.rect(x,y,w,h);
                ctx.clip();
                ctx.globalCompositeOperation=mask?'source-atop':'copy';
                ctx.drawImage(texture,x,y,w,h);
            } finally {ctx.restore();}
            return paired?'paired':'direct';
        }
        const {width,height}=texture;
        const scratch=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
        scratch.drawImage(texture,0,0);
        const sample=scratch.getImageData(0,0,width,height);
        const target=ctx.getImageData(x,y,w,h);
        if(cliff) {
            cliffSurface(target,sample,key.includes('Winter'));
            ctx.putImageData(target,x,y);
            return 'cliff';
        }
        if(/^City Buildings( Winter)?\/smhouse4$/.test(key) && restoreHouse(target,sample)) {
            ctx.putImageData(target,x,y);
            return 'facade';
        }
        finish(target,sample);
        const pairs=lookup(meshes,key);
        const changed=pairs && paintFaces(target,sample,pairs);
        ctx.putImageData(target,x,y);
        return changed?'uv':'finish';
    } finally {texture.close();}
}
