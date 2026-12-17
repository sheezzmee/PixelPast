import {triangles} from '../maps/uv.js';

// Preview the primary mesh only. The game places additional nodes separately.
export function previewFaces(buffer,file) {
    if (/\.3ds$/i.test(file)) {
        const faces=triangles(buffer,true);
        if (!faces.length || faces.length>30000) throw Error('Unsupported mesh');
        return faces.map(face=>face.map(v=>v.point.split(',').map(Number)));
    }
    const view=new DataView(buffer);
    const u32=p=>view.getUint32(p,true);
    if (view.getUint32(0)!==0x41334400 || u32(4)!==3) throw Error('A3D version');
    let p=16;
    while (u32(p)!==2) p+=8+u32(p+4);
    const end=p+8+u32(p+4);
    if (end>view.byteLength || !u32(p+8)) throw Error('Mesh block');
    p+=12;
    const count=u32(p+32),streams=u32(p+36);
    p+=40;
    if (!count || count>65536 || streams>16) throw Error('Mesh size');
    let vertices;
    for (let i=0;i<streams;i++) {
        const tag=u32(p);
        p+=4;
        if (![1,2,3,6].includes(tag)) throw Error('Attribute');
        if (tag===1) vertices=Array.from({length:count},(_,j)=>
            [0,4,8].map(k=>view.getFloat32(p+12*j+k,true)));
        p+=count*(tag===2?8:12);
    }
    const n=u32(p+4);
    if (!vertices || !u32(p) || !n || n%3 || n>90000 || p+8+2*n>end) throw Error('Indices');
    p+=8;
    return Array.from({length:n/3},(_,i)=>[0,2,4].map(k=>{
        const v=vertices[view.getUint16(p+6*i+k,true)];
        if (!v?.every(Number.isFinite)) throw Error('Vertex');
        return v;
    }));
}

export function drawPreview(canvas,faces) {
    const ctx=canvas.getContext('2d');
    const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
    for(const face of faces) for(const v of face) for(let j=0;j<3;j++) {
        lo[j]=Math.min(lo[j],v[j]);
        hi[j]=Math.max(hi[j],v[j]);
    }
    const center=lo.map((x,j)=>(x+hi[j])/2);
    const scale=.94*canvas.height/(Math.hypot(...hi.map((x,j)=>x-lo[j]))||1);
    let yaw=.68,tilt=.42;
    function draw() {
        const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(tilt),b=Math.sin(tilt);
        const projected=faces.map(face=>face.map(point=>{
            const [x,y,z]=point.map((v,i)=>(v-center[i])*scale);
            const d=s*x+c*y;
            return [canvas.width/2+c*x-s*y,canvas.height/2-a*z-b*d,a*d-b*z];
        }));
        const depth=t=>t[0][2]+t[1][2]+t[2][2];
        projected.sort((a,b)=>depth(b)-depth(a));
        ctx.clearRect(0,0,canvas.width,canvas.height);
        for(const [v,w,t] of projected) {
            const [x,y,z]=w.map((q,i)=>q-v[i]),[i,j,k]=t.map((q,i)=>q-v[i]);
            const nx=y*k-z*j,ny=z*i-x*k,nz=x*j-y*i;
            const light=Math.abs(.3*nx+.6*ny+.74*nz)/(Math.hypot(nx,ny,nz)||1);
            ctx.fillStyle='hsl(165 24% '+(24+light*60)+'%)';
            ctx.beginPath();ctx.moveTo(v[0],v[1]);ctx.lineTo(w[0],w[1]);ctx.lineTo(t[0],t[1]);
            ctx.closePath();ctx.fill();ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=.6;ctx.stroke();
        }
    }
    canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove=e=>{
        if (!canvas.hasPointerCapture(e.pointerId)) return;
        yaw+=e.movementX*.014;
        tilt=Math.max(-1.55,Math.min(1.55,tilt+e.movementY*.014));
        draw();
    };
    draw();
}
