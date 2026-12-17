import fs from 'node:fs';
import path from 'node:path';

export function beginOutput(name, root='dist') {
    if(name!=='developer' && !/^\d+\.\d+\.\d+$/.test(name)) throw Error('Invalid build directory');
    fs.mkdirSync(root,{recursive:true});
    const base=fs.lstatSync(root);
    if(!base.isDirectory() || base.isSymbolicLink()) throw Error('dist must be a real directory');
    const target=path.join(root,name), stage=fs.mkdtempSync(path.join(root,'.build-'));
    const output=path.join(stage,'next'), backup=path.join(stage,'previous');
    fs.mkdirSync(output);
    let preserve=false;
    const cleanup=()=>{if(!preserve) fs.rmSync(stage,{recursive:true,force:true});};

    function publish() {
        let hadOld=false;
        if(fs.existsSync(target)) {
            const current=fs.lstatSync(target);
            if(!current.isDirectory() || current.isSymbolicLink()) throw Error('Invalid existing output: '+target);
            fs.renameSync(target,backup);
            hadOld=true;
        }
        try {
            fs.renameSync(output,target);
        } catch(error) {
            if(hadOld) {
                try {fs.renameSync(backup,target);}
                catch {preserve=true;throw Error('Could not restore previous build. Backup: '+backup,{cause:error});}
            }
            throw error;
        }
        cleanup();
    }

    return {out:output+path.sep,publish,cleanup};
}
