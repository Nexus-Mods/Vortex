const assert = require("node:assert/strict");
const fs = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");

async function test() {
  const file = "src/renderer/src/extensions/history_management/timeline.ts";
  const code = stripTypeScriptTypes(fs.readFileSync(file, "utf8"));
  const { addOperation, appendEvent, reorderOnly, sameOrder } = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  let stacks = {};
  let sequence = 0;
  const event = (id, gameId = "a", type = "mod-enabled", profileId = "p") =>
    ({ id, gameId, type, timestamp: ++sequence, data: { profileId, before: ["x", "y"], after: ["y", "x"] } });
  stacks=addOperation(stacks,"mods",event(0,"a","recovery-batch"));
  for(let i=1;i<=19;i++) stacks=addOperation(stacks,"plugins",event(i,"b","plugin-enabled"));
  let grouped={};
  for(let i=0;i<20;i++) {
    for(const type of ["mod-disabled","recovery-batch","mod-installed","mod-enabled"]) {
      const row=event(i,"g",type);
      row.data.recoveryId="update-"+i;
      grouped=addOperation(grouped,"mods",row);
    }
  }
  assert.equal(grouped.mods.filter(r=>r.expired).length,0);
  grouped=addOperation(grouped,"plugins",event(99,"g","plugin-enabled"));
  assert.equal(grouped.mods.filter(r=>r.expired).length,4);
  const prior=stacks;
  stacks=addOperation(stacks,"plugins",event(20,"b","plugin-enabled"));
  assert.ok(stacks.mods[0].expired && !prior.mods[0].expired);
  stacks=addOperation(stacks,"mods",event(21,"c","deployment-checkpoint"));
  assert.ok(stacks.plugins[0].expired);
  stacks=addOperation(stacks,"mods",event(22,"c","did-deploy"));
  assert.ok(!stacks.plugins[1].expired);
  for(let i=0;i<11;i++) stacks=addOperation(stacks,"plugins",event(i,"a","plugins-sorted"));
  stacks=addOperation(stacks,"plugins",event(12,"a","plugins-sorted","other"));
  const orders=stacks.plugins.filter(e=>e.type==="plugins-sorted");
  assert.equal(orders[0].data.before,undefined);
  assert.equal(orders.filter(e=>!e.expired).length,11);
  assert.ok(!stacks.plugins[1].expired);
  assert.equal(appendEvent([event(1),event(2)], event(3), 2).length, 2);
  assert.ok(!reorderOnly(["x","y"], ["x","z"]));
  assert.ok(!reorderOnly(["x","y"], ["x","x"]));
  assert.ok(!reorderOnly(["x","y"], ["x","y"]));
  assert.ok(reorderOnly(["x","y"], ["y","x"]));
  assert.ok(!sameOrder(undefined, []));
  const source = fs.readFileSync("src/renderer/src/extensions/mod_management/util/ModHistory.ts", "utf8");
  const runtime = stripTypeScriptTypes(source).replace(/^import .*$/gm, "").replace("export default ModHistory;", "return ModHistory;");
  const Model = Function("linkedOperation","batch","setModEnabled","setDeploymentNecessary","modName",runtime)(
    () => undefined, actions => actions, (profile,id,enabled) => ({ profile,id,enabled }), () => ({deploy:true}), m=>m.id);
  const old = { id:"p", gameId:"g", modState:{} };
  const profile = { ...old, modState:{} };
  const mods = {};
  for(let n=0;n<250;n++){
    mods[n]={id:String(n),state:"installed",attributes:{version:"1"}};
    profile.modState[n]={enabled:true};
  }
  const state={persistent:{profiles:{p:profile},mods:{g:mods}}};
  let recorded, writes=0, pending=false;
  const model=new Model({
    getState:()=>state, ext:{addToHistory:(_,event)=>{recorded=event;}},
    store:{dispatch:actions=>{
      writes++;
      for(const action of actions){
        if(action.deploy)pending=true;
        else profile.modState[action.id].enabled=action.enabled;
      }
    }},
  });
  model.triggerEnabledEvents(old,profile);
  assert.equal(recorded.data.changes.length,250);
  mods[105].attributes.version="2";
  await assert.rejects(model.revert(recorded), /no longer matches/);
  assert.equal(writes,0);
  mods[105].attributes.version="1";
  await model.revert(recorded);
  assert.equal(writes,1);
  assert.ok(pending && Object.values(profile.modState).every(m=>!m.enabled));
  await assert.rejects(model.revert(recorded), /no longer matches/);
  console.log("250-mod group passed with simulated dispatch, stale version and double-undo rejection.");
  const parse = file => stripTypeScriptTypes(fs.readFileSync(
    "src/renderer/src/extensions/history_management/" + file + ".ts","utf8"))
    .replace(/^import .*$/gm,"").replace(/export /g,"");
  const {checkpoint,canRestoreDeployment}=Function("createHash",parse("deploymentCheckpoint")+
    ";return {checkpoint,canRestoreDeployment}")(require("node:crypto").createHash);
  const {recordDeployment,restoreDeployment,eligible}=Function("batch","shortid","setModEnabled",
    "setDeploymentNecessary","addHistoryEvent","canRestoreDeployment",parse("deploymentActions")+
    ";return {recordDeployment,restoreDeployment,eligible}")(a=>a,()=>String(++sequence),
    (_,id,enabled)=>({id,enabled}),(_,dirty)=>({dirty}),(_,row)=>({row}),canRestoreDeployment);
  const history=[];
  state.persistent.history={historyStacks:{mods:history}};
  state.settings={profiles:{activeProfileId:"p"}};
  state.session={base:{activity:{}}};
  const deployment=state.persistent.deployment={needToDeploy:{},purged:{}};
  const snap=(name,purged=false)=>checkpoint(profile,mods,purged?{}:{main:[{relPath:"file",source:name}]},purged);
  let mode="ok";
  const api={getState:()=>state,store:{dispatch:actions=>{
    for(const action of [].concat(actions)){
      if(action.row)history.push(action.row);
      else if(action.id)profile.modState[action.id].enabled=action.enabled;
      else deployment.needToDeploy.g=action.dirty;
    }
  }},events:{emit:(name,...args)=>{
    const purge=name==="purge-mods";
    deployment.purged.g=purge;
    deployment.needToDeploy.g=false;
    recordDeployment(api,"g",snap(mode==="ok"?"first":"wrong",purge));
    args[purge?1:0]();
    return true;
  }}};
  profile.modState[0].enabled=true;
  recordDeployment(api,"g",snap("first"));
  profile.modState[1].enabled=true;
  recordDeployment(api,"g",snap("second"));
  const last=history.at(-1);
  assert.ok(eligible(state,last));
  state.settings.profiles.activeProfileId="other";
  assert.ok(!eligible(state,last));
  state.settings.profiles.activeProfileId="p";
  mods[0].attributes.version="changed";
  assert.ok(!eligible(state,last));
  mods[0].attributes.version="1";
  await restoreDeployment(api,last);
  assert.equal(profile.modState[1].enabled,false);
  assert.ok(!eligible(state,last));
  deployment.purged.g=true;
  recordDeployment(api,"g",snap("",true));
  await restoreDeployment(api,history.at(-1));
  assert.equal(deployment.purged.g,false);
  await restoreDeployment(api,history.at(-1));
  assert.equal(deployment.purged.g,true);
  mode="wrong";
  await assert.rejects(restoreDeployment(api,history.at(-1)),/did not match/);
  assert.equal(deployment.needToDeploy.g,true);
  console.log("Deployment simulation passed: profile/version checks, deploy, purge, mismatched mapping.");
  console.log("History retention, game/profile separation, stale and changed plugin lists passed.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });

