const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");

async function check() {
  const code = stripTypeScriptTypes(await fs.readFile(
    "src/renderer/src/extensions/history_management/recoveryStore.ts", "utf8"));
  const load = (name) => import("data:text/javascript;base64," +
    Buffer.from(code).toString("base64") + "#" + name);
  const cache = await load("first");
  const scratch = await fs.mkdtemp(path.join(process.env.TEMP, "recovery-test-"));
  const staging = path.join(scratch, "staging");
  const root = path.join(scratch, "Recovery");
  const make = id => ({mod:{id,installationPath:id,state:"installed",attributes:{version:"1"}},enabledIn:["profileA"]});
  const a=make("First"),b=make("Second");
  const first=path.join(staging,"First","sub","file.txt");
  try {
    await fs.mkdir(path.dirname(first), {recursive:true});
    await fs.mkdir(path.join(staging,"Second"));
    await fs.writeFile(first,"old content");
    const backup=await cache.capture(root,staging,"game",[a,b],true);
    assert.equal(backup.items[0].bytes,11);
    await assert.rejects(cache.clearRecovery(root,[backup.id]),/active removals/);
    await cache.verifyRemoval(backup,a.mod,staging);
    await fs.writeFile(first,"new content");
    await assert.rejects(cache.verifyRemoval(backup,a.mod,staging),/changed/);
    await cache.finish(root,backup.id,false);
    const fresh=await load("reopened");
    assert.equal((await fresh.listRecovery(root))[0].status,"partial");
    const restore=()=>fresh.recover(root,backup.id,0,staging,()=>{},item=>{
      assert.deepEqual(item.enabledIn,["profileA"]);
    });
    await assert.rejects(restore(),/overwritten/);
    assert.equal(await fs.readFile(first,"utf8"),"new content");
    await fs.rename(path.join(staging,"First"),path.join(scratch,"moved"));
    const cached=path.join(root,backup.id,"0","sub","file.txt");
    await fs.writeFile(cached,"bad content");
    await assert.rejects(restore(),/changed/);
    await assert.rejects(fs.stat(first),{code:"ENOENT"});
    await fs.writeFile(cached,"old content");
    await restore();
    assert.equal(await fs.readFile(first,"utf8"),"old content");
    await assert.rejects(restore(),/unavailable/);
    await assert.rejects(fresh.capture(root,staging,"game",[make("..")],false),/Invalid/);
    await assert.rejects(fresh.clearRecovery(root,[".."]),/Invalid/);
    for(let i=0;i<21;i++){
      const record=await fresh.capture(root,staging,"game",[b],false);
      await fresh.finish(root,record.id,true);
    }
    const records=await fresh.listRecovery(root);
    assert.equal(records.length,21);
    assert.equal(records.filter(r=>r.status==="removed").length,20);
    const pending=await fresh.capture(root,staging,"game",[a],false);
    await fresh.clearRecovery(root,records.map(r=>r.id));
    const restarted=await load("restart");
    const left=await restarted.listRecovery(root);
    assert.equal(left.length,1);
    assert.equal(left[0].id,pending.id);
    assert.equal(left[0].status,"prepared");
    assert.equal(await fs.readFile(first,"utf8"),"old content");
    const previous=await restarted.capture(root,staging,"game",[a],true);
    await restarted.finish(root,previous.id,true);
    const next={...a.mod,attributes:{version:"2",installTime:200}};
    let installed=next;
    await fs.writeFile(first,"version two");
    await restarted.bindReplacement(root,previous.id,staging,next);
    const now=await load("rollback");
    let undo;
    const rollback=()=>now.rollbackUpdate(root,previous.id,staging,()=>installed,async digest=>{
      undo=await now.capture(root,staging,"game",[{mod:next,enabledIn:[]}],true);
      assert.equal(undo.items[0].digest,digest);
      await now.verifyRemoval(undo,next,staging);
      await fs.rename(path.join(staging,"First"),path.join(scratch,"version-two"));
      installed=undefined;
      await now.finish(root,undo.id,true);
      await now.expireBackups(root,[previous.id]);
    },()=>now.recover(root,previous.id,0,staging,()=>{},item=>{installed=item.mod;}));
    await fs.writeFile(first,"user edit");
    await assert.rejects(rollback(),/changed/);
    assert.equal(undo,undefined);
    assert.equal(await fs.readFile(first,"utf8"),"user edit");
    await fs.writeFile(first,"version two");
    await rollback();
    assert.equal(installed.attributes.version,"1");
    assert.equal(await fs.readFile(first,"utf8"),"old content");
    assert.equal(await fs.readFile(path.join(root,undo.id,"0","sub","file.txt"),"utf8"),"version two");
    await assert.rejects(rollback(),/does not match/);
    await now.expireBackups(root,[previous.id,pending.id]);
    const remaining=await now.listRecovery(root);
    assert.ok(!remaining.some(r=>r.id===previous.id) && remaining.some(r=>r.id===pending.id));
    console.log("Same-ID rollback passed: reopened cache, protected edits, reversed files, preserved replacement.");
    console.log("Recovery passed: batch, verification, corruption, conflicts, restart, retention and clearing.");
  } finally {
    await fs.rm(scratch,{recursive:true,force:true});
  }
}
check().catch(error=>{console.error(error.message.slice(0,350));process.exitCode=1;});

