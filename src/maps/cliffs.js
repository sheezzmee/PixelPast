// The current UV islands include grass caps and a stone face in one rectangle.
// Preserve that boundary. Sample the flat interiors of the old cliff_0 only.
export function cliffSurface(target,sample,winter) {
    const {width:w,height:h,data}=target;
    const {width:sw,height:sh,data:tex}=sample;
    const reflect=v=>1-Math.abs(1-v%2);
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
        const p=4*(y*w+x);
        if(!data[p+3]) continue;
        const r=data[p],g=data[p+1],b=data[p+2];
        if(r+g+b<30) continue;
        const stone=Math.min(1,Math.max(0,winter ? (r-b+7)/16 : (b-.52*g)/(.24*g+1)));
        const u=reflect(x/100),v=reflect(y/118);
        const rock=4*(Math.floor((.48+.38*v)*sh)*sw+Math.floor((.23+.40*u)*sw));
        const cap=4*(Math.floor((.035+.23*v)*sh)*sw+Math.floor((.05+.85*u)*sw));
        for(let c=0;c<3;c++) data[p+c]=Math.round(tex[cap+c]*(1-stone)+tex[rock+c]*stone);
    }
}
