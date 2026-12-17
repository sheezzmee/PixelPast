import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {beginOutput} from '../tools/build-output.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'pixelpast-build-'));
try {
    const standard=path.join(root,'2.4.0'), dev=path.join(root,'developer');
    for(const dir of [standard,dev]) {
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir,'stale.txt'),'previous build');
    }
    const interrupted=beginOutput('2.4.0',root);
    fs.writeFileSync(path.join(interrupted.out,'partial.txt'),'not published');
    interrupted.cleanup();
    assert.deepEqual(fs.readdirSync(standard),['stale.txt']);
    const clean=beginOutput('2.4.0',root);
    fs.writeFileSync(path.join(clean.out,'manifest.json'),'new');
    clean.publish();
    assert.deepEqual(fs.readdirSync(standard),['manifest.json']);
    assert.deepEqual(fs.readdirSync(dev),['stale.txt']);
    assert.deepEqual(fs.readdirSync(root).sort(),['2.4.0','developer']);
    assert.throws(()=>beginOutput('../unrelated',root),/Invalid/);
    const bad=path.join(root,'orphan');
    fs.writeFileSync(bad,'not a directory');
    assert.throws(()=>beginOutput('2.4.0',bad));
    console.log('Build staging, failure cleanup, version isolation and stale file removal passed');
} finally {fs.rmSync(root,{recursive:true,force:true});}
