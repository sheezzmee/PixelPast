// This conversion targets the original Tower mesh only. Its collision helpers,
// transforms, base, cap and spire are copied without changes.
const {createHash}=require('node:crypto');
function word(n) {
    const b=Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
}
function chunk(tag,...parts) {
    const b=Buffer.concat([word(tag),Buffer.alloc(4),...parts]);
    b.writeUInt32LE(b.length,2);
    return b;
}
function vector(values) {
    const b=Buffer.alloc(values.length*4);
    values.forEach((v,i)=>b.writeFloatLE(v,4*i));
    return b;
}
module.exports=function lattice(input) {
    // All offsets and face numbers refer to this exact 3DS export.
    if (createHash('sha256').update(input).digest('hex')!==
        '3b933b7f6addb6950caed3945003b7c835c7a3b1e56a35e7440c7960cf49cf5a') {
        throw Error('Review tower conversion for changed source mesh');
    }
    const vertices=[input.subarray(294,1266)],uv=[input.subarray(1274,1922)];
    const faces=[];
    const face=i=>input.subarray(1984+i*8,1992+i*8);
    const point=i=>[0,4,8].map(n=>input.readFloatLE(294+12*i+n));
    for(let i=0;i<40;i++) if(i<16 || (i>=24 && i<28) || i>=36) faces.push(face(i));
    let count=81;
    for(let side=16;side<24;side+=2) {
        const a=point(face(side).readUInt16LE(0)), b=point(face(side).readUInt16LE(2));
        const c=point(face(side).readUInt16LE(4)), d=point(face(side+1).readUInt16LE(2));
        const at=(u,v)=>a.map((x,i)=>
            (1-v)*(x*(1-u)+b[i]*u)+v*(d[i]*(1-u)+c[i]*u));
        function beam(...corners) {
            for(const pair of corners) vertices.push(vector(at(...pair)));
            // Sample solid metal in both seasonal tower textures.
            for(const [x,y] of [[6,136],[21,136],[21,154],[6,154]]) uv.push(vector([x/128,1-y/512]));
            for(const tri of [[0,1,2],[2,3,0],[2,1,0],[0,3,2]]) {
                faces.push(Buffer.concat([...tri.map(i=>word(count+i)),word(7)]));
            }
            count+=4;
        }
        beam([0,0],[.08,0],[.13,1],[0,1]);
        beam([.92,0],[1,0],[1,1],[.87,1]);
        for(let i=0;i<16;i++) {
            const v=i/16,w=(i+1)/16;
            const l=.08+.05*v,r=1-l,L=.08+.05*w,R=1-L;
            beam([l,v],[l+.12,v],[R,w],[R-.12,w]);
            beam([r-.12,v],[r,v],[L+.12,w],[L,w]);
        }
    }
    const material=chunk(0x4130,input.subarray(2310,2323),word(faces.length),...faces.map((_,i)=>word(i)));
    const mesh=chunk(0x4100,chunk(0x4110,word(count),...vertices),
        chunk(0x4140,word(count),...uv),input.subarray(1922,1976),
        chunk(0x4120,word(faces.length),...faces,material,chunk(0x4150,Buffer.alloc(4*faces.length))));
    const result=Buffer.concat([input.subarray(0,280),mesh,input.subarray(2571)]);
    for(const offset of [0,16,268]) result.writeUInt32LE(input.readUInt32LE(offset+2)+result.length-input.length,offset+2);
    return result;
};
