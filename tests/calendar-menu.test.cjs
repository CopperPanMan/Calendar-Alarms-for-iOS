const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {source, Harness, root, registryPath} = require('./helpers/calendar-engine-harness.cjs');
const code = source('Calendar Alarms Menu.js').replace(/await launch\(\);\s*$/,'');
const start = new Date(2026,11,30,17,0);
const calendar = {identifier:'personal',title:'Home',allowsContentModifications:true};
const entry = {alarmName:'First',offsetMin:'-1h',other:{nested:'[ ] } , " \\'}};
function env(){
  const files=new Map(), events=[];
  let nonce=0;
  const fm={cacheDirectory:()=>'/cache',bookmarkedPath:()=>'/Shortcuts',joinPath:(a,b)=>a+'/'+b,
    fileExists:p=>files.has(p),readString:p=>files.get(p),writeString:(p,s)=>files.set(p,s),
    isFileStoredIniCloud:()=>false,remove:p=>files.delete(p),createDirectory(){}};
  const api=vm.createContext({Date,FileManager:{iCloud:()=>fm,local:()=>fm},
    Calendar:{forEvents:async()=>[calendar]}, CalendarEvent:{between:async(a,b)=>events.filter(e=>e.startDate<b&&e.endDate>a)},
    UUID:{string:()=>String(++nonce).padStart(36,'0')}});
  vm.runInContext(code,api);
  const add=(plus=0,notes=JSON.stringify([entry]))=>{
    const d=new Date(start);d.setDate(d.getDate()+plus);
    const e={identifier:'series',title:'Workshop',startDate:d,endDate:new Date(+d+3600000),calendar:{...calendar},notes};
    events.push(e);return e;
  };
  return {api,files,events,add};
}
const plain=x=>JSON.parse(JSON.stringify(x));
test('change a selected alarm without altering an adjacent alarm or unrelated notes',()=>{
  const {api}=env();
  const untouched='{ "alarmName":"Second", "opaque": [3,4] }';
  const notes='[Prep]'+'\n📅\n['+JSON.stringify(entry)+',\n '+untouched+']\nAfter [OK]';
  const edited=api.patchNotes(notes,0,{...entry,offsetMin:-15});
  assert.ok(edited.startsWith('[Prep]\n📅\n['));
  assert.ok(edited.endsWith(',\n '+untouched+']\nAfter [OK]'));
  assert.deepEqual(plain(api.readBlock(edited).alarms),[{...entry,offsetMin:-15},JSON.parse(untouched)]);
  assert.equal(api.patchNotes(edited,0,null),'[Prep]\n📅\n['+untouched+']\nAfter [OK]');
  assert.deepEqual(plain(api.readBlock(api.patchNotes(edited,1,null)).alarms),[{...entry,offsetMin:-15}]);
  assert.equal(api.patchNotes('a['+untouched+']b',0,null),'ab');
  const added=api.patchNotes('ordinary [text]',0,entry);
  assert.deepEqual(plain(api.readBlock(api.patchNotes(added,1,entry)).alarms),[entry,entry]);
  assert.equal(api.readBlock(api.patchNotes('[]',0,entry)).alarms.length,1);
});
test('invalid, ambiguous or unsafe input cannot silently create another block',()=>{
  const {api}=env();
  for(const notes of ['[{"x":12}]','[{"alarmName":"bad"}','[{"alarmName":"bad"},]','[] []','[] [{"alarmName":"one"}]'])
    assert.throws(()=>api.patchNotes(notes,0,entry));
  for(const patch of [{offsetMin:'+8d'},{qrEnabled:true},{taskLoopEnabled:true},{offsetMin:1.5},
    {qrEnabled:true,qrCodeID:'desk',qrSoundPath:'../file'},{rescheduleMode:'fixed',rescheduleIntervalMinutes:0}])
    assert.throws(()=>api.validateAlarm({...entry,...patch}));
});
test('all events includes a blank event, skips exclusions and preserves unrelated settings',async()=>{
  const {api,add,files}=env();
  add(0,'');add(0).calendar.title='Ignored';
  files.set(root+'settings.json',JSON.stringify({disabledCalendars:['Ignored'],unknown:123}));
  const result=await api.eventsFor({day:'2026-12-30',all:true});
  assert.equal(result.list.length,1);
  assert.equal(result.list[0].alarms.length,0);
  assert.equal(result.list[0].notes,undefined);
  const prefs=(await api.preferences()).prefs;
  api.saveSettings(prefs,{disabled:['A, B'],sleep:true});
  assert.equal(api.settings().unknown,123);
  assert.equal(api.settings().skipAlarmsDuringSleep,true);
  assert.deepEqual(plain(api.settings().disabledCalendars),['A, B']);
  assert.throws(()=>api.saveSettings(prefs,prefs),/changed/);
});
for(const scope of ['this','future'])test(scope+' validates a one-use edit ticket and reads back the saved occurrence',async()=>{
  const {api,add,files}=env();
  const earlier=add(-1), selected=add(),later=add(1);
  const key=await api.stage(api.stamp(selected),0,{...entry,offsetMin:-5},scope);
  assert.equal(key.includes('Workshop'),false);
  await assert.rejects(api.bridge('ca-edit-other'),/No matching/);
  const job=await api.bridge(key);
  assert.equal(job.scope,scope);
  assert.equal(job.expected,'notes|'+selected.notes);
  assert.equal(job.title,'Workshop');
  assert.equal(job.startISO,selected.startDate.toISOString());
  selected.notes=job.notes;
  if(scope==='future')later.notes=job.notes;
  const complete=await api.bridge(job.verify);
  assert.equal(complete.ok,'saved');assert.equal(complete.warning,'');
  assert.notEqual(earlier.notes,job.notes);
  assert.equal(api.editResult(key,undefined),'saved');
  assert.equal(files.size,0);
  assert.match(api.editResult(key,undefined),/confirm/);
  await assert.rejects(api.bridge(key),/No matching/);
});
test('never authorize stale, ambiguous, expired or unconfirmed edits',async()=>{
  const {api,add,events,files}=env(), e=add();
  const stage=()=>api.stage(api.stamp(e),0,{...entry,offsetMin:3},'this');
  const stale=await stage();e.notes+=' more';
  await assert.rejects(api.bridge(stale),/changed/);
  const token=await stage();add();
  await assert.rejects(api.bridge(token),/same name/);
  events.pop();
  const old=await stage();
  for(const [k,v] of files)files.set(k,JSON.stringify({...JSON.parse(v),created:1}));
  await assert.rejects(api.bridge(old),/expired/);
  const job=await api.bridge(await stage());
  await assert.rejects(api.bridge(job.verify),/confirm/);
  e.calendar.allowsContentModifications=false;
  await assert.rejects(stage(),/cannot be edited/);
});
test('future edits guard observed exceptions and detect the wrong scope',async()=>{
  const {api,add}=env(),e=add(),moved=add(1);
  const stage=()=>api.stage(api.stamp(e),0,{...entry,offsetMin:3},'future');
  const future=await stage();
  moved.startDate=new Date(+moved.startDate+1800000);
  await assert.rejects(api.bridge(future),/different times/);
  moved.startDate=new Date(+moved.startDate-1800000);
  const job=await api.bridge(await stage());
  e.notes=job.notes;
  const warning=(await api.bridge(job.verify)).warning;
  assert.match(warning,/next occurrence/);
  assert.equal(api.editResult(job.verify.slice(7),''),warning);
});
test('current and cached legacy receivers normalize at trigger and scan dispatch',async()=>{
  const action={name:'Calendar Alarms Actions',input:[JSON.stringify({action:'cue',operation:'haptic'})]};
  const h=new Harness([{alarmName:'Test',qrCodeID:'test',shortcutsOnTrigger:[action],
    qrShortcutsOnScan:[action,{name:'Calendar Alarms Backup',input:[]}]}]);
  await h.install();
  const first=h.registry();first[0].shortcutsOnTrigger=[action];h.putRegistry(first);
  const triggered=await h.engine();
  assert.equal(triggered.triggerShortcutsToRunDetailed[0].name,'Calendar Alarms');
  const rows=h.registry();rows[0].qrShortcutsOnScan[0]=action;h.putRegistry(rows);
  const result=await h.scan('test');
  assert.deepEqual(result.shortcutsToRunDetailed.map(x=>x.name),['Calendar Alarms','Calendar Alarms Backup']);
  assert.deepEqual(result.shortcutsToRunDetailed[0].input,action.input);
});
test('sync timestamp only advances on a successful calendar plan, including an unchanged one',async()=>{
  const h=new Harness([]),status=()=>JSON.parse(h.disk.get('/local/ca-last-check.json'));
  await h.install();const at=status().lastSync;
  h.at(2);await h.engine();assert.ok(status().lastSync>at);
  const latest=status().lastSync;
  h.at(3);h.options.calendarFails=true;
  await h.engine();assert.equal(status().lastSync,latest);assert.match(status().issue,/Calendar fetch/);
});
test('sleep excludes overlapping alarms but retains its own alarms and boundaries',async()=>{
  const h=new Harness([]);
  h.at(-2); // Sync before the start boundary, outside the live alarm path.
  h.disk.set(root+'settings.json',JSON.stringify({skipAlarmsDuringSleep:true}));
  const ctx=h.context.bind(h);
  h.context=(...a)=>{
    const c=ctx(...a);
    c.CalendarEvent.between=async()=>['Sleep','Other'].map((title,i)=>({title,calendar,
      startDate:new Date(h.start),endDate:new Date(h.start+3600000),
      notes:JSON.stringify(i?[{alarmName:'At start'},{alarmName:'During',offsetMin:6},{alarmName:'At end',reference:'end'}]:
        [{alarmName:'Wake',offsetMin:5}])}));
    return c;
  };
  await h.install();
  assert.deepEqual(h.clock.map(x=>x.name).sort(),['At end','At start','Wake']);
  h.disk.set(root+'settings.json',JSON.stringify({skipAlarmsDuringSleep:false}));
  await h.engine();
  assert.ok(h.clock.some(x=>x.name==='During'));
});
test('scan-relative task retry survives until Clock confirms the proposed replacement',async()=>{
  const h=new Harness([{alarmName:'Task',qrCodeID:'bath',taskIDs:['floss'],taskLoopMin:21,maxReschedules:2}]);
  await h.install();await h.engine();h.at(1);
  const scan=await h.scan('bath');
  const [book,confirm]=scan.shortcutsToRunDetailed;
  assert.equal(book.name,'Calendar Alarms');assert.equal(book.input.action,'create_alarms');
  assert.equal(book.input.alarmsToAdd[0].time,'12:22 PM');
  assert.equal(confirm.name,'Calendar Alarm Engine');
  assert.equal(h.registry()[0].taskCheckHHMM,'12:21');
  h.apply(book.input);
  await h.engine(confirm.input[0]);
  assert.deepEqual(h.times(),['12:22']);
});
test('an older three-script installation routes new event names to its existing Actions shortcut',async()=>{
  const action={name:'Calendar Alarms',input:[JSON.stringify({action:'cue',operation:'haptic'})]};
  const h=new Harness([{alarmName:'Legacy',qrCodeID:'desk',shortcutsOnTrigger:[action],qrShortcutsOnScan:[action]}]);
  h.fm.documentsDirectory=()=>'/scripts';
  await h.install();
  const triggered=await h.engine();
  assert.equal(triggered.triggerShortcutsToRunDetailed[0].name,'Calendar Alarms Actions');
  const scan=await h.scan('desk');
  assert.equal(scan.shortcutsToRunDetailed[0].name,'Calendar Alarms Actions');
  assert.deepEqual(scan.shortcutsToRunDetailed[0].input,action.input);
});

test('a blank callback and a missing return URL both use a verified local result, with no second write',async()=>{
  for(const fail of [false,true]){
    const {api,add,files}=env(), selected=add(),later=add(1);
    let calls=0;
    api.call=async (_,key)=>{
      calls++;
      const req=await api.bridge(key);
      selected.notes=later.notes=req.notes;
      await api.bridge(req.verify);
      files.set('/cache/ca-last-check.json',JSON.stringify({lastSync:Date.now()}));
      if(fail)throw Error('URL canceled');
    };
    const summary=await api.performEdit(api.stamp(selected),{index:0,scope:'future',alarm:null});
    assert.equal(calls,1);
    assert.equal(summary.notice,'Alarm removed from this and future events.');
    assert.equal(selected.notes,'');
    assert.equal(summary.error!==undefined,fail);
    assert.equal(files.has('/cache/ca-edit-result.json'),false);
  }
});
test('unrelated and stale edit confirmations cannot report a successful save',async()=>{
  const {api,files}=env();
  api.recordEdit('old',{ok:'saved',warning:''});
  assert.match(api.editResult('new',null),/confirm/);
  files.set('/cache/ca-edit-result.json',JSON.stringify({key:'new',at:1,ok:'saved'}));
  assert.match(api.editResult('new',''),/confirm/);
});
test('manual sync reports verified additions, removals and no change, with a read-only Clock pass',async()=>{
  const h=new Harness([{alarmName:'Read',offsetMin:15}]);
  const {api}=env();
  const key='ca-sync-'+ 'a'.repeat(36);
  const check=async(label)=>{
    h.disk.set('/local/ca-manual-sync.json',JSON.stringify({key,started:h.now}));
    await h.engine();
    const before=h.disk.get(registryPath);
    const state=await h.engine(key);
    assert.equal(before,h.disk.get(registryPath));
    assert.deepEqual(state.alarmsToAdd,[]);
    assert.deepEqual(state.alarmsToDelete,[]);
    assert.equal(state.completionOnly,true);
    api.localJSON=name=>JSON.parse(h.disk.get('/local/'+name)||'null');
    assert.equal(api.syncMessage(key,h.now),label);
    assert.throws(()=>api.syncMessage(key+'stale',h.now),/confirm/);
  };
  await check('Sync complete · 1 alarm added');
  await check('Already up to date');
  h.definitions[0].offsetMin=20;
  await check('Sync complete · 1 added, 1 removed');
  h.definitions=[];
  await check('Sync complete · 1 alarm removed');
});
test('manual sync rejects unperformed, disabled, duplicate and expired Clock results',async()=>{
  const h=new Harness([{alarmName:'Read',offsetMin:15}]), key='ca-sync-'+ 'b'.repeat(36);
  h.disk.set('/local/ca-manual-sync.json',JSON.stringify({key,started:h.now}));
  const plan=await h.engine('',false);
  const receipt=()=>JSON.parse(h.disk.get('/local/ca-confirmed-sync.json'));
  await h.engine(key);
  assert.equal(receipt().verified,false);
  h.apply(plan);h.clock[0].isEnabled=false;await h.engine(key);assert.equal(receipt().verified,false);
  h.clock[0].isEnabled=true;h.apply(plan);await h.engine(key);assert.equal(receipt().verified,false);
  h.disk.delete('/local/ca-confirmed-sync.json');
  h.at(3);await h.engine(key);assert.equal(h.disk.has('/local/ca-confirmed-sync.json'),false);
});
test('home shows the next audible alarm and end of Sleep using the existing fetch, with no Notes in the summary',async()=>{
  const h=new Harness([]);
  const ctx=h.context.bind(h); let reads=0;
  h.context=(...a)=>{
    const c=ctx(...a);
    c.CalendarEvent.between=async()=>{reads++;return [
      {title:'Sleep',calendar,startDate:new Date(h.start-60000),endDate:new Date(h.start+45*60000),notes:''},
      {title:'Training',calendar,startDate:new Date(h.start+600000),endDate:new Date(h.start+3600000),
        notes:'Private '+JSON.stringify([{alarmName:'Exit',offsetMin:-1,silenceAlarm:true},{alarmName:'Lift',offsetMin:2}])}
    ]};
    return c;
  };
  await h.install();
  const saved=h.disk.get('/local/ca-last-check.json');
  const {home}=JSON.parse(saved);
  assert.equal(reads,1);
  assert.equal(home.upcoming.length,1);
  assert.equal(home.upcoming[0].name,'Lift');
  assert.equal(home.upcoming[0].at,h.start+12*60000);
  assert.equal(home.wake,h.start+45*60000);
  assert.ok(!saved.includes('Private'));
});
