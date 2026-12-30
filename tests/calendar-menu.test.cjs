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
test('the editor uses the calendar color for display only and tolerates missing colors',async()=>{
  const {api,add}=env(),e=add(),stamp=api.stamp(e);
  for(const [hex,expected] of [[undefined,null],['F5ab12','#F5ab12'],['#0050CC','#0050CC'],['invalid',null]]){
    e.calendar.color=hex?{hex}:undefined;
    const {event}=await api.alarmEditor(stamp,0);
    assert.equal(event.calendarColor,expected);
    assert.deepEqual(api.stamp(e),stamp);
    assert.deepEqual(plain(event.alarms),[entry]);
  }
});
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
  const result=await api.eventsFor({day:'2026-12-30'});
  assert.equal(result.window.list.length,1);
  assert.equal(result.window.list[0].alarms.length,0);
  assert.equal(result.window.list[0].notes,undefined);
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

test('agenda includes offset spillovers on both sides, even for long events, without exposing private notes',async()=>{
  const {api,add}=env();
  const make=(n,offset)=>add(n,'Confidential\n'+JSON.stringify([{alarmName:'Alarm',reference:'end',offsetMin:offset}]));
  const old=make(-23,'+1h');old.endDate=new Date(+start-3600000);
  const late=make(20,'-7d');
  const e=add(0,JSON.stringify([{alarmName:'Second',offsetMin:15},{alarmName:'First',offsetMin:'-5m'}]));
  make(22,'-7d');
  const {window,refs}=await api.eventsFor({day:'2026-12-30'});
  assert.equal(window.list.length,3);
  assert.deepEqual(plain(window.list[1].alarms.map(a=>a.index)),[1,0]);
  assert.equal(window.list[0].alarms[0].at,+start);
  assert.equal(window.list[2].alarms[0].at,+late.endDate-7*86400000);
  assert.equal(refs[window.list[1].id].start,e.startDate.toISOString());
  assert(!JSON.stringify(window).includes('Confidential'));
});
test('agenda uses local calendar days across DST and elapsed time for offsets',async()=>{
  const {api}=env();
  const s={start:new Date(2027,2,14,3,5).toISOString()};
  assert.equal(api.plannedTime(s,{offsetMin:'-1h'}),Date.parse(s.start)-3600000);
  assert.equal((await api.eventsFor({day:'2027-03-14'})).window.limit,'2027-03-28');
  assert.equal((await api.eventsFor({day:'2027-11-07'})).window.limit,'2027-11-21');
  assert.equal(api.draftTime('2027-03-14',new Date(2027,2,13,22)).getHours(),10);
  assert.equal(api.draftTime('2027-03-14',new Date(2027,2,14,12,1)).getMinutes(),30);
  await assert.rejects(api.eventsFor({day:'2027-02-30'}),/valid date/);
});
test('sleep suppression, disabled and silent labels do not change the source alarm',async()=>{
  const {api,add,files}=env();
  add(0,JSON.stringify([{alarmName:'Wake',reference:'end',offsetMin:0}])).title='Sleep';
  add(0,JSON.stringify([{alarmName:'First'},{alarmName:'Other',offsetMin:10,silenceAlarm:true},
    {alarmName:'Last',reference:'end',status:'OFF'}]));
  files.set(root+'settings.json',JSON.stringify({skipAlarmsDuringSleep:true}));
  const {list}=(await api.eventsFor({day:'2026-12-30'},new Date(+start-1000))).window;
  assert(list[0].wake);assert(!list[0].alarms[0].skipped);
  assert.deepEqual(plain(list[1].alarms.map(a=>a.skipped)),[false,true,false]);
  assert(list[1].alarms[1].silent && list[1].alarms[2].off);
  add(0).title='Sleep';
  assert(!(await api.eventsFor({day:'2026-12-30'},start)).window.list.some(e=>e.wake));
});
function nativeHarness(){
  const mock=env(), {api,events}=mock;
  const calendarAPI=api.CalendarEvent;
  let cards=0,syncs=0,writes=0;
  class Native {
    static between(...args){return calendarAPI.between(...args);}
    static presentCreate(){return new Native().presentEdit();}
    async presentEdit(){
      cards++;
      if(mock.cancel)return null;
      if(mock.fail)throw Error('Card unavailable');
      if(!this.identifier){
        this.title='New Test';this.identifier='new';this.notes='Ordinary notes';
        this.startDate=this.startDate||start;
        this.endDate=this.endDate||new Date(+start+900000);
        this.calendar=this.calendar||calendar;
        events.push(this);
      }
      if(mock.edit)mock.edit(this);
      return this;
    }
    save(){writes++;throw Error('unexpected save');}
    remove(){writes++;throw Error('unexpected delete');}
  }
  api.CalendarEvent=Native;
  api.Calendar.defaultForEvents=async()=>calendar;
  api.sync=async()=>{syncs++;return 'Already up to date';};
  return Object.assign(mock,{Native,counts:()=>[cards,syncs,writes],step:api.agendaController()});
}
test('selected-date native creation goes to Add Alarm, cancel keeps the saved event and opens its day',async()=>{
  const h=nativeHarness();
  const home=await h.step({op:'home'});
  const day='2027-01-02',nav={...home.nav,day,tab:'events',y:560};
  const create=await h.step({op:'new',nav});
  assert.equal(create.page,'event');assert(create.created);assert.equal(create.index,0);
  assert.equal(h.api.dateKey(new Date(create.event.start)),day);
  assert.equal(new Date(create.event.start).getHours(),10);
  assert.equal(Date.parse(create.event.end)-Date.parse(create.event.start),1800000);
  const back=await h.step({op:'home'});
  assert.equal(back.nav.day,day);assert.equal(back.nav.tab,'events');assert.equal(back.nav.focus,0);
  assert.equal(back.agenda.list.length,1);assert.equal(h.events[0].notes,'Ordinary notes');
  assert.deepEqual(h.counts(),[1,0,0]);
});
test('cancel, blank card fallback and an excluded calendar never issue extra calendar writes',async()=>{
  const h=nativeHarness();
  const initial=await h.step({op:'home'});
  h.cancel=true;
  const cancel=await h.step({op:'new',nav:{...initial.nav,y:900}});
  assert.equal(cancel.nav.y,900);assert.equal(h.events.length,0);
  h.cancel=false;h.fail=true;
  assert((await h.step({op:'new'})).fallback);
  h.fail=false;
  h.files.set(root+'settings.json',JSON.stringify({disabledCalendars:['Home']}));
  const result=await h.step({op:'blank'});
  assert.match(result.error,/ignored/);
  assert.equal(result.page,'home');assert.equal(h.events.length,1);
  assert.deepEqual(h.counts(),[3,0,0]);
});
test('native editing checks identity, refreshes moved events, and warns on altered Notes',async()=>{
  const h=nativeHarness();
  const e=h.add();e.presentEdit=h.Native.prototype.presentEdit;
  const nav={day:'2026-12-30',tab:'events',query:'',open:{},y:72};
  await h.step({op:'browse',nav});
  h.cancel=true;
  const cancel=await h.step({op:'native',id:0,nav});
  assert(!cancel.error);assert.equal(cancel.nav.y,72);
  h.cancel=false;
  h.edit=e=>{e.startDate=new Date(+e.startDate+86400000);e.endDate=new Date(+e.endDate+86400000);};
  const changed=await h.step({op:'native',id:0,nav});
  assert.equal(changed.nav.day,'2026-12-31');assert.match(changed.notice,/saved/);
  assert.deepEqual(h.counts(),[2,1,0]);
  h.edit=e=>{e.notes='';};
  const warn=await h.step({op:'native',id:0,nav:changed.nav});
  assert.match(warn.error,/alarm notes/);assert.deepEqual(h.counts(),[3,1,0]);
  e.identifier='unrelated';
  assert.match((await h.step({op:'native',id:0,nav:warn.nav})).error,/changed/);
  assert.deepEqual(h.counts(),[3,1,0]);
});
test('direct alarm editor and parent preserve the fire day, scroll and search when crossing midnight',async()=>{
  const h=nativeHarness(),e=h.add(1,JSON.stringify([{alarmName:'Reminder',offsetMin:'-1d'}]));
  const nav={day:'2026-12-30',tab:'alarms',query:'rem',search:true,open:{},y:190};
  await h.step({op:'browse',nav});
  const form=await h.step({op:'alarm',id:0,index:0,nav});
  assert.equal(form.event.alarms[0].alarmName,'Reminder');
  const parent=await h.step({op:'parent'});
  assert.equal(parent.nav.day,h.api.dateKey(e.startDate));
  assert.equal(parent.nav.tab,'events');assert.equal(parent.nav.origin.y,190);
  assert.equal(parent.nav.origin.query,'rem');assert.equal(parent.nav.focus,0);
});
test('new event and reviewed alarm addition use separate native steps and restore updated event',async()=>{
  const h=nativeHarness();
  const nav={day:'2026-12-30',tab:'events',query:'',open:{},y:0};
  await h.step({op:'browse',nav});
  await h.step({op:'new',nav});
  let calls=0;
  h.api.call=async(_,key)=>{
    calls++;
    const req=await h.api.bridge(key);
    h.events[0].notes=req.notes;
    await h.api.bridge(req.verify);
    h.files.set('/cache/ca-last-check.json',JSON.stringify({lastSync:Date.now()}));
  };
  const result=await h.step({op:'save',index:0,scope:'this',alarm:entry});
  assert.equal(calls,1);assert.match(result.notice,/Alarm added/);
  assert.equal(result.agenda.list[0].alarms[0].alarmName,'First');
  assert(h.events[0].notes.startsWith('Ordinary notes'));
  assert.equal(result.nav.tab,'events');
});

test('event selection is rechecked and cancelled native cards preserve the unsaved alarm',async()=>{
  const h=nativeHarness(),item=h.add(0);
  const nav={day:h.api.dateKey(start),tab:'alarms',open:{},query:'',y:0};
  await h.step({op:'browse',nav});
  const form=await h.step({op:'compose',nav});
  assert.equal(form.event,null);
  const tool=(tool,p={})=>h.step({op:'tool',tool,...p}).then(v=>v.resume);
  const picker=await tool('events',{day:nav.day});
  assert.equal(picker.items.length,1);assert(!JSON.stringify(picker).includes('alarmName'));
  h.cancel=true;
  assert((await tool('create',{day:nav.day})).cancelled);
  const notes=item.notes;item.notes+=' changed';
  assert.match((await tool('choose',{id:0})).error,/changed/);
  item.notes=notes;
  const draft=await tool('choose',{id:0});
  assert.equal(draft.index,1);
  assert.equal(draft.event.title,item.title);
  assert.deepEqual(h.counts(),[1,0,0]);
  assert.equal(item.notes,notes);
});
test('selected existing alarms cannot change parent, copies are append-only and cancellation does not save',async()=>{
  const h=nativeHarness(),item=h.add(0);
  const nav={day:h.api.dateKey(start),tab:'events',open:{},query:'',y:0};
  await h.step({op:'browse',nav});
  await h.step({op:'alarm',id:0,index:0,nav});
  assert((await h.step({op:'tool',tool:'events',day:nav.day})).resume.error);
  const result=await h.step({op:'tool',tool:'copy'});
  assert.equal(result.resume.index,1);
  const home=await h.step({op:'save',alarm:entry,index:0,scope:'this'});
  assert.match(home.error,/Reopen/);assert.equal(item.notes,JSON.stringify([entry]));
  assert.deepEqual(h.counts(),[0,0,0]);
});
test('picker reads only metric IDs and labels, including hidden metrics, with an offline fallback',async()=>{
  const {api,files}=env();
  const key='/Shortcuts/OpenHabits/OpenHabits Metrics/lockoutCache.json';
  assert.deepEqual(plain(api.metricChoices()),[]);
  files.set(key,'invalid');
  assert.deepEqual(plain(api.metricChoices()),[]);
  files.set(key,JSON.stringify({ok:true,loggerMenu:{version:1,items:[],metrics:[
    {metricID:'a',displayName:'Example',prompt:'private text'},
    {metricID:'b',displayName:'Another'}]},reminderState:{byID:{a:{value:'private'}}}}));
  assert.deepEqual(plain(api.metricChoices()),[{id:'b',name:'Another'},{id:'a',name:'Example'}]);
  assert(!JSON.stringify(await api.editorChoices()).includes('private'));
});
test('QR import accepts only Calendar Alarms codes and never executes scanned text',async()=>{
  const {api}=env();
  const {buildQrShortcutUrl}=require('../docs/qr-tools.js');
  const url=buildQrShortcutUrl('lift-test');
  assert.equal(api.scannedID(url),'lift-test');
  for(const invalid of [url.replace('Scanner','Other'),url+'&name=Other','https://example.org/',url+'&text=abc&input=foo','']){
    assert.throws(()=>api.scannedID(invalid));
  }
  let request;
  api.call=async (name,key)=>{request={name,key};return url;};
  assert.equal((await api.editorDevice({tool:'scan'})).id,'lift-test');
  assert.equal(request.name,'Calendar Alarms');assert.match(request.key,/^ca-qr-import-[a-f0-9-]{36}$/);
});
test('device favorite changes are explicit and independent of saved alarm coordinates',()=>{
  const {api,files}=env();
  api.FileManager.local().documentsDirectory=()=>'/local';
  const place=[0,-30,50,'Shop'],a={...entry,locations:[place]};
  assert.deepEqual(plain(api.savedPlaces({add:place})),[place]);
  assert.throws(()=>api.savedPlaces({add:place}));
  assert.throws(()=>api.savedPlaces({add:[95,0,1,'Other']}));
  assert.deepEqual(plain(api.savedPlaces({remove:place})),[]);
  assert([...files.keys()].every(p=>p.startsWith('/local/')));
  const block=api.patchNotes('',0,a);
  assert.deepEqual(plain(api.readBlock(block).alarms[0].locations),[place]);
  assert.throws(()=>api.validateAlarm({...a,locations:[[0,90,900,'Big']]}));
});
test('the engine ignores optional labels when evaluating location rules',async()=>{
  const h=new Harness([{alarmName:'Named place',locations:[[0,-30,50,'Shop']],locationMode:'whitelist',contextEnabled:true}]);
  await h.install();assert.deepEqual(plain(h.registry()[0].locations),[[0,-30,50]]);
});

test('agenda uses effective QR dismissal and calendar colors without sending IDs or Notes to the view',async()=>{
  const {api,add}=env();
  const e=add(0,JSON.stringify([
    {alarmName:'First',qrCodeID:'private-code',silenceAlarm:true},
    {alarmName:'Second',qrEnabled:false,qrCodeID:'private-code',silenceAlarm:true},
    {alarmName:'Third',qrEnabled:true,qrCodeID:'private-code'},
  ]));
  e.calendar.color={hex:'CB3281'};
  const {window}=await api.eventsFor({day:'2026-12-30'},start);
  assert.equal(window.list[0].calendarColor,'#CB3281');
  assert.deepEqual(plain(window.list[0].alarms.map(a=>[a.qr,a.silent])),[[true,false],[false,true],[true,false]]);
  assert(!JSON.stringify(window).includes('private-code'));
});

test('wake control rechecks the event before CA Wake Times and reloads its new end afterwards',async()=>{
  const h=nativeHarness(),e=h.add(0,'');
  const now=Date.now();
  Object.assign(e,{title:'Sleep',notes:JSON.stringify([{alarmName:'Wake',reference:'end'}]),startDate:new Date(now-3600000),endDate:new Date(now+3600000)});
  const calls=[];
  h.api.call=async(...args)=>{calls.push(args);e.endDate=new Date(now+7200000);};
  const home=await h.step({op:'home'});
  assert(home.agenda.list[0].wake);
  const updated=await h.step({op:'wake',id:0,nav:home.nav});
  assert.deepEqual(calls,[['CA Wake Times']]);
  assert.equal(updated.agenda.list[0].end,e.endDate.toISOString());
  e.endDate=new Date(now+5400000);
  const changed=await h.step({op:'wake',id:0,nav:updated.nav});
  assert.match(changed.error,/Sleep event changed/);
  assert.equal(calls.length,1);
  assert.deepEqual(h.counts(),[0,0,0]);
});

test('identical titles are not proof of recurrence, quarterly occurrences are recognized by ID',async()=>{
  const {api,add}=env(), e=add(), unrelated=add(1);
  unrelated.identifier='standalone';
  let info=await api.seriesInfo(api.stamp(e),e.calendar);
  assert.equal(info.similar,false);
  assert.equal(info.uncertain,true);
  await assert.rejects(api.bridge(await api.stage(api.stamp(e),0,null,'future')),/another occurrence/);
  const next=add(91);
  info=await api.seriesInfo(api.stamp(e),e.calendar);
  assert.equal(info.next,next.startDate.toISOString());
  assert.equal(info.changed,false);
});
test('wake shortcut requires an enabled end alarm and the agenda marks the dedicated exit eligible',async()=>{
  const {api,add,files}=env(),sleep=add(0,'');
  sleep.title='Sleep';
  assert.equal(api.sleepForPicker([sleep],+start),null);
  sleep.notes=JSON.stringify([{alarmName:'Wake',status:'OFF',reference:'end'}]);
  assert.equal(api.sleepForPicker([sleep],+start),null);
  const e=add(0,JSON.stringify([{alarmName:'Apps Unlocked Ends',reference:'end',offsetMin:0,silenceAlarm:true,
    shortcutsOnTrigger:[{name:'Calendar Alarms',input:['{"action":"open","operation":"home_screen"}']}]}]));
  e.title='Apps Unlocked'; e.endDate=new Date(+start+60000);
  files.set(root+'settings.json',JSON.stringify({skipAlarmsDuringSleep:true}));
  const {list}=(await api.eventsFor({},start)).window;
  assert.equal(list.find(x=>x.title===e.title).alarms[0].skipped,false);
});
