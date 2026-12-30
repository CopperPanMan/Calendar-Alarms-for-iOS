const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {source}=require('./helpers/calendar-engine-harness.cjs');

// Exercise the actual WebView callback without a browser, iCloud or Calendar.
class Element {
  constructor(tag){this.tag=tag;this.style={};this.children=[];}
  appendChild(e){this.children.push(e);}
  replaceChildren(){this.children=[];}
  querySelector(tag){return this.all().find(e=>e.tag===tag);}
  all(){return [this,...this.children.flatMap(e=>e.all())];}
}
function render(data,clock=Date){
  const dom={msg:new Element('div'),page:new Element('div')};
  const env={Date:clock,setTimeout(){},window:{scrollTo(){},scrollY:0},document:{createElement:t=>new Element(t),getElementById:id=>dom[id]},
    completion:x=>env.result=JSON.parse(x)};
  Element.prototype.setAttribute=function(k,v){this[k]=v;};
  const code=source('Calendar Alarms Menu.js').split('async function present()')[0];
  const fn=vm.runInNewContext(code+'\n"const RECEIVER = \\"Calendar Alarms\\",LEGACY = \\"Calendar Alarms Actions\\";"+validateAlarm.toString()+"("+draw.toString()+")"',{});
  vm.runInNewContext('(()=>{'+fn+'(JSON.parse('+JSON.stringify(JSON.stringify(data))+'));})()',env);
  function find(text,kind){
    const e=dom.page.all().find(e=>e.tag===kind && (e["aria-label"]===text || e.all().some(k=>k.textContent===text)));
    assert.ok(e,'expected '+kind+' '+text+' on '+dom.page.querySelector('h1').textContent);
    return e;
  }
  return {dom,env,button:t=>find(t,'button'),tap:t=>find(t,'button').onclick(),set(t,v){
    const x=find(t,'label').children[1];
    if(x.type==='checkbox')x.checked=v;else x.value=v;
    (x.onchange||x.oninput)();
  }};
}
const day='2026-12-30';
const at=(date,hour)=>+new Date(date+'T'+hour+':00');
const entry={alarmName:'First',reference:'end',offsetMin:'-5m',unknown:{x:true}};
const event={start:'2026-12-30T12:11:00Z',end:'2026-12-30T12:41:00Z',calendar:'Local',title:'<b>Example</b>',alarms:[entry]};
const item={...event,id:0,alarms:[{index:0,alarmName:'First',at:at(day,'10:05')}]};
const yesterday=class extends Date{constructor(...args){super(...(args.length?args:['2026-12-29T14:00:00']));}static now(){return +new this();}};
const agenda=(list=[item],nav={},status={})=>render({page:'home',nav:{day,tab:'alarms',query:'',y:0,open:{},...nav},
  agenda:{list,first:'2026-12-28',limit:'2027-01-13'},status},yesterday);
const alarm=(series={},data={})=>render({page:'event',event,index:0,series,tones:[],...data});
const text=ui=>ui.dom.page.all().map(e=>e.textContent).filter(Boolean);
test('sync, settings and dedicated wake picker are distinct, with no summary cards or double dispatch',()=>{
  for(const [button,op] of [['Sync','sync'],['Settings','settings'],['Change Wake Time','wake']]){
    const ui=agenda([{...item,wake:true}],{tab:'events'},{wake:Date.now()+90000});
    assert(!text(ui).includes('Next wake-up'));assert(!text(ui).includes('Manage Alarms'));
    ui.tap(button);ui.tap('Sync');assert.equal(ui.env.result.op,op);
  }
  const wake=agenda([{...item,title:'Sleep',wake:true}]);wake.tap('First');
  assert.equal(wake.env.result.op,'alarm');
});
test('edit an alarm directly, cancel and reopen for a series without losing extra fields',()=>{
  const cancelled=alarm({similar:true});cancelled.set('Minutes','30');cancelled.tap('Review Changes');cancelled.tap('Cancel');
  assert.deepEqual(cancelled.env.result,{op:'home'});
  const ui=alarm({similar:true});ui.set('Minutes','15');ui.tap('Review Changes');ui.tap('This and Future Events');
  assert.deepEqual(ui.env.result,{op:'save',scope:'future',index:0,alarm:{...entry,offsetMin:-15}});
});
test('events without alarms allow independent native editing and adding a QR alarm with actions',()=>{
  const list=agenda([{...item,alarms:[]}],{tab:'events'});
  list.tap(event.title);assert.equal(list.env.result.op,'native');assert.equal(list.env.result.id,0);
  const add=agenda([{...item,alarms:[]}],{tab:'events'});add.tap('＋');
  assert.equal(add.env.result.op,'alarm');assert.equal(add.env.result.index,null);
  const ui=alarm({}, {event:{...event,alarms:[]},tones:['marimba.mp3']});
  ui.set('Require a scan',true);ui.set('QR code ID','desk');
  ui.tap('Add an action');ui.set('Action','timer');ui.set('Minutes','20');ui.tap('Done');
  ui.tap('Review Changes');ui.tap('This Event Only');
  const a=ui.env.result.alarm;
  assert.equal(a.qrCodeID,'desk');assert.equal(a.qrSoundPath,'marimba.mp3');
  assert.equal(a.shortcutsOnTrigger[0].name,'Calendar Alarms');
  assert.equal(JSON.parse(a.shortcutsOnTrigger[0].input[0]).minutes,20);
});
test('settings survive a round trip to troubleshooting',()=>{
  const ui=render({page:'settings',prefs:{disabled:[],sleep:false},names:['Family']});
  ui.set('Family',true);ui.set('Skip other alarms during Sleep',true);
  ui.tap('Troubleshooting');ui.tap('‹ Back');ui.tap('Save & Sync');
  assert.deepEqual(ui.env.result,{op:'preferences',next:{disabled:['Family'],sleep:true}});
});
test('an exception removes the future scope and deletion requires explicit confirmation',()=>{
  const ui=alarm({similar:true,changed:true});ui.tap('Remove Alarm');
  assert.equal(ui.env.result,undefined);
  assert(!text(ui).includes('This and Future Events'));
  ui.tap('This Event Only');assert.equal(ui.env.result.alarm,null);
});
test('date arrows, tabs and search stay in one WebView and return only the selected original alarm index',()=>{
  const rings=[{at:at(day,'09:00'),index:1,alarmName:'Wake'},...item.alarms];
  const ui=agenda([{...item,alarms:rings}]);
  ui.tap('›');assert(!text(ui).includes('Wake'));ui.tap('Events');assert(!text(ui).includes(item.title));
  ui.tap('‹');assert(text(ui).includes(item.title));ui.tap('Alarms');
  ui.tap('Search');
  const search=ui.dom.page.all().find(e=>e.type==='search');search.value='wake';search.oninput();
  assert(!text(ui).includes('First'));assert.equal(ui.env.result,undefined);
  ui.tap('Wake');assert.equal(ui.env.result.index,1);assert.equal(ui.env.result.nav.day,day);
  assert.equal(ui.env.result.nav.query,'wake');assert(!ui.dom.msg.textContent);
});
test('out-of-window date fetch preserves the tab without a loading interstitial',()=>{
  const ui=agenda();ui.tap('Events');
  ui.dom.page.all().find(x=>x.className==='center').onclick();
  const input=ui.dom.page.all().find(e=>e.type==='date');input.value='2027-02-11';input.onchange();
  assert.equal(ui.env.result.op,'browse');assert.equal(ui.env.result.nav.day,input.value);
  assert.equal(ui.env.result.nav.tab,'events');assert(!ui.dom.msg.textContent);
});
test('fires on the previous day can open their actual parent, and sort ahead of later events',()=>{
  const other={...item,title:'Sleep',id:1,start:'2026-12-31T08:00:00Z',
    alarms:[{at:at(day,'06:00'),index:2,alarmName:'Early'}]};
  const ui=agenda([item,other]);
  assert(text(ui).indexOf('Early')<text(ui).indexOf('First'));
  ui.tap('Events');assert(!text(ui).includes('Sleep'));ui.tap('›');assert(text(ui).includes('Previous day'));
  ui.tap('Early');assert.equal(ui.env.result.index,2);assert.equal(ui.env.result.id,1);
  const edit=alarm();edit.tap(event.title);assert.equal(edit.env.result.op,'parent');
});
test('long groups expand, include muted disabled alarms and expose search matches',()=>{
  const nested={...item,alarms:Array.from({length:6},(_,index)=>({at:at(day,'15:00'),index,alarmName:'Alarm '+index,off:index===5}))};
  const ui=agenda([nested],{tab:'events'});assert(!text(ui).includes('Alarm 5'));ui.tap('Show 3 more alarms');
  assert(text(ui).includes('Alarm 5'));assert(text(ui).includes('Off'));ui.tap('Show fewer');
  ui.tap('Search');const input=ui.dom.page.all().find(e=>e.type==='search');input.value='alarm 5';input.oninput();
  assert(text(ui).includes('Alarm 5'));ui.tap('Alarm 5');assert.equal(ui.env.result.index,5);
});
test('today folds earlier rings and previews only three tomorrow, with a single confirmed highlight',()=>{
  const now=new Date('2026-12-30T14:00:00'), Fixed=class extends Date{constructor(...a){super(...(a.length?a:[+now]));}static now(){return +now;}};
  const e={...item,alarms:[...item.alarms,{index:1,alarmName:'Next',at:+now+60000,scheduled:+now+60000},
    ...[1,2,3,4].map(n=>({index:n+1,alarmName:'Tomorrow '+n,at:at('2026-12-31','10:00')+n*60000}))]};
  const model={page:'home',nav:{day,tab:'alarms',open:{},query:''},agenda:{list:[e],first:day,limit:'2027-01-13'},
    status:{upcoming:[{title:e.title,name:'Next',at:+now+60000,start:Date.parse(e.start)}]}};
  const ui=render(model,Fixed);assert(!text(ui).includes('First'));ui.tap('Earlier today (1)');assert(text(ui).includes('First'));
  assert(text(ui).includes('Tomorrow 3'));assert(!text(ui).includes('Tomorrow 4'));
  assert.equal(ui.button('Next').className,'ring next');
  ui.tap('Next 14 Days');assert(text(ui).includes('Tomorrow 4'));assert(!ui.dom.page.all().some(e=>e.className==='arrow'));
  ui.tap('Events');assert(text(ui).includes('6 alarms'));ui.tap('6 alarms');assert(text(ui).includes('First'));
  const fresh=render({...model,agenda:{...model.agenda,list:[]}},Fixed);
  fresh.tap('Choose an Existing Event');assert.equal(fresh.env.result.op,'compose');assert.equal(fresh.env.result.pickFirst,true);
  const create=agenda([]);create.tap('New Event');assert.equal(create.env.result.op,'new');
});
test('a follow-up moves only the Alarms row while the event retains its configured day and time',()=>{
  const next=at('2026-12-31','06:00');
  const e={...item,alarms:[{...item.alarms[0],scheduled:next}]};
  const ui=agenda([e]);
  assert(!text(ui).includes('First'));ui.tap('›');assert(text(ui).includes('First'));
  assert(text(ui).some(v=>v.includes('Follow-up')));ui.tap('Events');ui.tap('‹');
  assert(text(ui).includes('First'));assert(!text(ui).some(v=>v.includes('Follow-up')));
});

test('Add Alarm opens an unassigned draft, keeps its fields while choosing an event and fills in the title',()=>{
  const root=agenda();
  root.tap('Add Alarm');
  assert.equal(root.env.result.op,'compose');
  const ui=alarm({}, {event:null,day});
  ui.set('When','before');
  ui.set('Minutes','25');
  ui.tap('Choose an event');
  assert.deepEqual(ui.env.result,{op:'tool',tool:'events',day});
  ui.env.window.caResume({items:[item]});
  ui.tap(item.title);
  assert.deepEqual(ui.env.result,{op:'tool',tool:'choose',id:0});
  ui.env.window.caResume({event,index:1,day,series:{}});
  ui.tap('Review Changes');ui.tap('This Event Only');
  assert.equal(ui.env.result.index,1);
  assert.equal(ui.env.result.alarm.alarmName,event.title);
  assert.equal(ui.env.result.alarm.offsetMin,-25);
});
test('event picker can create an event or go back to an unsaved alarm with a custom name',()=>{
  const ui=alarm({}, {event:null,day});
  ui.set('Alarm name','Custom');
  ui.tap('Choose an event');ui.env.window.caResume({items:[]});ui.tap('New Event');
  assert.equal(ui.env.result.tool,'create');
  ui.env.window.caResume({cancelled:true});
  ui.tap('New Event');ui.env.window.caResume({created:true,event:{...event,alarms:[]},index:0,series:{}});
  assert(text(ui).some(t=>t.includes('Event saved')));
  ui.tap('Review Changes');ui.tap('This Event Only');
  assert.equal(ui.env.result.alarm.alarmName,'Custom');
});
test('automatically fills one QR ID, keeps it on re-enable and only imports when a code returns',()=>{
  const ui=alarm();
  ui.set('Require a scan',true);
  const id=text(ui).find(x=>/^first-[a-f0-9]{8}$/.test(x));
  assert(id);
  ui.set('Require a scan',false);ui.set('Require a scan',true);assert(text(ui).includes(id));
  ui.tap('Scan Existing Code');assert.equal(ui.env.result.tool,'scan');
  ui.env.window.caResume({error:'No code received.'});assert(text(ui).includes(id));
  ui.tap('Scan Existing Code');ui.env.window.caResume({id:'gate'});
  ui.tap('Review Changes');ui.tap('This Event Only');assert.equal(ui.env.result.alarm.qrCodeID,'gate');
});
test('the event card identifies the calendar, and only a real edit prompts before leaving',()=>{
  const ui=alarm({}, {event:{...event,calendarColor:'#457DBC'}});
  const caption=ui.dom.page.querySelector('h2');
  assert(caption.all().some(x=>x.textContent==='Calendar event'));
  assert.equal(ui.dom.page.querySelector('section').style.borderLeft,'4px solid #457DBC');
  const disclosure=ui.dom.page.querySelector('details');
  disclosure.open=true;disclosure.ontoggle();
  ui.tap(event.title);assert.equal(ui.env.result.op,'parent');
  const edited=alarm();
  edited.set('Alarm name','Updated');edited.tap(event.title);
  assert(!edited.env.result);edited.tap('Discard changes and show event');
  assert.equal(edited.env.result.op,'parent');
});
test('optional sections follow the web editor, with independent switches and disclosures',()=>{
  const ui=alarm(), w=ui.env.window;
  w.scrollY=386;w.scrollTo=(_,y)=>{w.scrollY=y;};
  const sections=()=>ui.dom.page.children.filter(e=>e.className==='fold');
  const titles=()=>sections().map(e=>e.querySelector('b').textContent);
  const titleList=['QR dismissal','Actions','Rescheduling rules','Task looping'];
  assert.deepEqual(titles(),titleList);
  for(const [i,label] of [[0,'Require a scan'],[2,'Check before ringing'],[3,'Repeat until complete']]){
    const group=()=>sections()[i],body=()=>group().querySelector('details');
    const control=group().children.find(e=>e.tag==='label').querySelector('input');
    assert.equal(control.role,'switch');
    assert.equal(control['aria-label'],titleList[i]);
    assert.equal(body().open,false);
    body().open=true;body().ontoggle();
    assert.equal(control.checked,false);
    body().open=false;body().ontoggle();
    ui.set(label,true);
    assert.equal(body().open,true);
    assert.equal(w.scrollY,386);
    assert.deepEqual(titles(),i===0?titleList:[...titleList,'Follow-up limits']);
    body().open=false;body().ontoggle();
    assert.equal(group().querySelector('input').checked,true);
    ui.set(label,false);
    assert.equal(body().open,false);
    assert.deepEqual(titles(),titleList);
  }
});
test('disabling and restoring rules and task looping retains user choices and limits',()=>{
  const row={...entry,contextEnabled:true,taskLoopEnabled:true,taskIDs:['floss'],taskLoopMin:15,
    conflictingCalendars:['Work'],maxReschedules:4,rescheduleMode:'fixed',rescheduleIntervalMinutes:20};
  const ui=alarm({}, {event:{...event,alarms:[row]}});
  ui.set('Repeat until complete',false);assert(text(ui).includes('Follow-up limits'));
  ui.set('Check before ringing',false);assert(!text(ui).includes('Follow-up limits'));
  ui.set('Repeat until complete',true);ui.set('Check before ringing',true);
  ui.tap('Review Changes');assert(text(ui).includes('No changes to save.'));
  assert(!ui.env.result);
});
test('volume and brightness use percent on action rows and in review, including zero',()=>{
  const ui=alarm();
  ui.tap('Add an action');ui.set('Action','audio');ui.set('Volume (%)',85);ui.tap('Done');
  ui.tap('Add an action');ui.set('Action','display');ui.set('Operation','brightness');
  ui.set('Brightness (%)',0);ui.tap('Done');
  assert(text(ui).includes('Set volume · 85%'));assert(text(ui).includes('Brightness · 0%'));
  ui.tap('Review Changes');
  assert(text(ui).includes('1. Set volume · 85%\n2. Brightness · 0%'));
  ui.tap('This Event Only');
  assert.deepEqual(ui.env.result.alarm.shortcutsOnTrigger.map(a=>JSON.parse(a.input[0]).percent),[85,0]);
});
test('imported QR actions show actual percentages and flag missing values',()=>{
  const action=p=>({name:'Calendar Alarms',input:[JSON.stringify(p)]});
  const qrShortcutsOnScan=[action({action:'audio',operation:'volume',percent:0}),
    action({action:'display',operation:'brightness',percent:72.5}),action({action:'audio',operation:'volume'})];
  const ui=alarm({}, {event:{...event,alarms:[{...entry,qrCodeID:'door',qrShortcutsOnScan}]}});
  assert(text(ui).includes('Set volume · 0%'));assert(text(ui).includes('Brightness · 72.5%'));
  assert(text(ui).includes('Set volume · Check percentage'));
  assert(!text(ui).some(t=>t.includes('undefined%')));
});
test('reordering preserves scroll, special settings and the engine default tone, review compares action order',()=>{
  const data={...entry,qrCodeID:'existing',qrEnabled:true,shortcutsOnTrigger:[{name:'A',input:[9]},{name:'B',input:[]}]};
  const ui=alarm({}, {event:{...event,alarms:[data]}});
  const w=ui.env.window;
  w.scrollY=532;w.scrollTo=(_,y)=>{w.scrollY=y;};
  ui.tap('Move B up');
  assert.equal(w.scrollY,532);
  ui.tap('Review Changes');
  assert(text(ui).includes('Before'));assert(text(ui).includes('After'));
  assert(text(ui).includes('1. B\n2. A'));assert(!text(ui).includes('QR tone'));
  ui.tap('This Event Only');
  assert.deepEqual(ui.env.result.alarm,{...data,shortcutsOnTrigger:[data.shortcutsOnTrigger[1],data.shortcutsOnTrigger[0]]});
});
test('stored metric IDs and calendar names are individual values even with punctuation',()=>{
  const ui=alarm({}, {metrics:[{id:'floss',name:'Floss'},{id:'brush',name:'Brush'}],calendars:['Family, friends']});
  ui.set('Repeat until complete',true);
  ui.tap('Add Metric');ui.tap('Floss');
  ui.tap('Add Metric');ui.tap('Brush');ui.tap('Remove Floss');
  ui.set('Check before ringing',true);
  ui.tap('Add Calendar');ui.tap('Family, friends');
  ui.set('Automatically dismiss the Clock alarm',true);
  ui.tap('Review Changes');
  assert(text(ui).includes('Auto-dismiss'));assert(text(ui).includes('Rescheduling rules'));
  ui.tap('This Event Only');
  const a=ui.env.result.alarm;
  assert.deepEqual(a.taskIDs,['brush']);assert.deepEqual(a.conflictingCalendars,['Family, friends']);
  assert.equal(a.silenceAlarm,true);
});
test('manual metric input and reminder actions do not need a cache',()=>{
  const ui=alarm();
  ui.tap('Add an action');ui.set('Action','openhabits_reminder');
  ui.tap('Add Metric');const x=ui.dom.page.all().find(e=>e.placeholder==='floss_time');x.value='floss_time';ui.tap('Add');
  ui.tap('Done');ui.tap('Review Changes');ui.tap('This Event Only');
  assert.deepEqual(JSON.parse(ui.env.result.alarm.shortcutsOnTrigger[0].input[0]).metricIDs,['floss_time']);
});
test('location form holds a named place, accepts zero coordinates and offers on-device favorites',()=>{
  const ui=alarm();
  ui.set('Check before ringing',true);ui.set('Location rule','whitelist');ui.tap('Add Location');
  ui.set('Name','Home');
  ui.tap('Use Current Location');assert.equal(ui.env.result.tool,'location');
  ui.env.window.caResume({lat:0,lon:-20.5});
  ui.tap('Save as Favorite on This Device');assert.deepEqual(ui.env.result.change.add,[0,-20.5,50,'Home']);
  ui.env.window.caResume({places:[]});ui.tap('Done');ui.tap('Review Changes');ui.tap('This Event Only');
  assert.deepEqual(ui.env.result.alarm.locations,[[0,-20.5,50,'Home']]);
});
test('duplicate uses a new slot and leaves the original alarm and nested fields intact',()=>{
  const ui=alarm();ui.tap('Duplicate Alarm');assert.equal(ui.env.result.tool,'copy');
  ui.env.window.caResume({event,index:1,series:{}});
  ui.set('Minutes','20');
  ui.tap('Review Changes');ui.tap('This Event Only');
  assert.equal(ui.env.result.index,1);
  assert.deepEqual(ui.env.result.alarm,{...entry,alarmName:'First Copy',offsetMin:-20});
  assert.equal(entry.offsetMin,'-5m');
});
test('setup guidance keeps advanced JSON examples optional and never asserts automations were installed',()=>{
  const ui=render({page:'settings',prefs:{disabled:[],sleep:false},names:[]});
  ui.tap('Setup checklist');assert(text(ui).includes('Test your automations'));
  ui.tap('Optional advanced demo');assert.deepEqual(ui.env.result,{op:'demo'});
});

test('Today offers the next Sleep end separately from the editable wake alarm',()=>{
  const now=at(day,'17:00');
  const Fixed=class extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
  const end=at('2026-12-31','06:45');
  const sleep={...item,id:4,title:'Sleep',wake:true,start:new Date(at(day,'22:00')).toISOString(),
    end:new Date(end).toISOString(),alarms:[{index:2,alarmName:'Wake up',at:end-600000}]};
  const show=(changes={},nav={})=>render({page:'home',nav:{day,tab:'alarms',query:'',open:{},...nav},
    agenda:{list:[{...sleep,...changes}],first:day,limit:'2027-01-13'},status:{wake:end+3600000}},Fixed);
  const ui=show();
  const quick=ui.button('Wake up tomorrow');
  assert.equal(quick.className,'wake-shortcut');
  assert(quick['aria-label'].includes(new Date(end).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})));
  ui.tap('Wake up tomorrow');ui.tap('Wake up');
  assert.equal(ui.env.result.op,'wake');assert.equal(ui.env.result.id,4);
  const normal=show();normal.tap('Wake up');
  assert.equal(normal.env.result.op,'alarm');assert.equal(normal.env.result.index,2);
  assert(text(show({end:new Date(now+3600000).toISOString(),alarms:[]})).includes('Wake up today'));
  for(const other of [show({wake:false}),show({issue:'Read-only'}),show({end:new Date(now).toISOString()}),
    show({},{day:''}),show({},{day:'2026-12-31'}),show({},{tab:'events'}),show({},{search:true})]){
    assert(!other.dom.page.all().some(node=>node.className==='wake-shortcut'));
  }
  const browse=show();browse.tap('Next day');assert(!text(browse).includes('Wake up tomorrow'));
  browse.tap('Previous day');assert(text(browse).includes('Wake up tomorrow'));
});

test('calendar colors and QR properties survive changing tabs without replacing the alarm target',()=>{
  const source={...item,calendarColor:'#536EC4',alarms:[{...item.alarms[0],qr:true,index:3}]};
  const ui=agenda([source]);
  for(const tab of ['Alarms','Events']){
    ui.tap(tab);
    assert.equal(ui.dom.page.all().find(e=>e.className==='calendar-dot').style.backgroundColor,source.calendarColor);
    assert(ui.button('First').all().some(e=>e.textContent==='QR'));
  }
  ui.tap('First');assert.equal(ui.env.result.index,3);assert.equal(ui.env.result.op,'alarm');
});

test('an unavailable bundled sound reports a retry without blocking the agenda',()=>{
  const ui=render({page:'home',nav:{day,tab:'alarms',query:'',open:{}},status:{},
    agenda:{list:[item],first:'2026-12-28',limit:'2027-01-13'},missingTones:'spring forest.mp3'},yesterday);
  assert.match(text(ui).join(' '),/spring forest.mp3.*online to retry/);
  assert(text(ui).includes('First'));
});
