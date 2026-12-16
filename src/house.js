// smhouse4 has no matching 3DS in PixelPast. Transfer walls independently.
// Each list alternates current and old landmarks in a local 470-unit grid.
// The knots follow the sides of each opening, not the atlas coordinates.
const towers=[330,329,341,365,374,390,395,393,419,418,428,431,454,455];
const lower=[349,350,358,366,377,390,398,394,432,418,445,453];
const walls=[
    [[45,45,68,64,81,80,103,103],towers],
    [[322,321,344,339,357,355,378,377],towers],
    [[103,104,110,110,138,137,152,151,165,164,200,198,224,225,
        260,258,272,271,286,286,314,313,322,320],lower],
    [[378,378,386,386,413,413,428,427,441,440,447,447],lower],
    [[29,26,79,71,93,97,157,150,170,176,234,228,247,254,313,306,325,332,340,339],
        [244,244,260,247,295,274,307,309]],
    [[303,306,334,333,358,359,393,392,406,406,418,421,448,448,455,455],
        [103,103,111,118,129,143,150,146,184,172,197,206]]
];

function axis(knots,size,source) {
    const start=knots[0], end=knots.at(-2);
    const lut=[];
    for(let i=Math.ceil(start*size/470),j=0;i<end*size/470;i++) {
        const pos=(i+.5)*470/size;
        while(j+4<knots.length && pos>knots[j+2]) j+=2;
        const t=(pos-knots[j])/(knots[j+2]-knots[j]);
        const uv=knots[j+1]+t*(knots[j+3]-knots[j+1]);
        const edge=Math.max(0,Math.min(1,(pos-start)/3,(end-pos)/3));
        lut.push([i,Math.floor(uv*source/470),edge]);
    }
    return lut;
}

export function restoreHouse(target,sample) {
    const {width:w,height:h,data:out}=target;
    const {width:tw,height:th,data:pixels}=sample;
    if(w!==1024 || h!==1024 || tw!==1024 || th!==1024) return false;
    const brightness=(x,y)=>{
        const k=4*(Math.floor(y*h/470)*w+Math.floor(x*w/470));
        return (out[k]+out[k+1]+out[k+2])/3;
    };
    // Two doorways, an upper window, a wall and the unused corner.
    if(brightness(10,10)>15 || brightness(74,441)>98 || brightness(350,441)>98 ||
        brightness(86,280)>90 || brightness(290,270)<105 || brightness(60,390)<105) return false;
    for(const [u,v] of walls) {
        const xs=axis(u,w,tw), ys=axis(v,h,th);
        for(const [y,sy,ay] of ys) for(const [x,sx,ax] of xs) {
            const i=4*(y*w+x), j=4*(sy*tw+sx);
            if(!out[i+3] || out[i]+out[i+1]+out[i+2]<42 ||
                pixels[j]+pixels[j+1]+pixels[j+2]<36) continue;
            const weight=.88*ax*ay*pixels[j+3]/255;
            for(let c=0;c<3;c++) out[i+c]+=weight*(pixels[j+c]-out[i+c]);
        }
    }
    return true;
}
