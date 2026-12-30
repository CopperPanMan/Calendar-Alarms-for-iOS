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
  fresh.tap('Choose an Existing Event');assert(text(fresh).includes('New Event'));fresh.tap('New Event');
  assert.equal(fresh.env.result.op,'new');
});
test('a follow-up moves only the Alarms row while the event retains its configured day and time',()=>{
  const next=at('2026-12-31','06:00');
  const e={...item,alarms:[{...item.alarms[0],scheduled:next}]};
  const ui=agenda([e]);
  assert(!text(ui).includes('First'));ui.tap('›');assert(text(ui).includes('First'));
  assert(text(ui).some(v=>v.includes('Follow-up')));ui.tap('Events');ui.tap('‹');
  assert(text(ui).includes('First'));assert(!text(ui).some(v=>v.includes('Follow-up')));
});
