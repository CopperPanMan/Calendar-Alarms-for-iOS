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
function render(data){
  const dom={msg:new Element('div'),page:new Element('div')};
  const env={window:{scrollTo(){},scrollY:0},document:{createElement:t=>new Element(t),getElementById:id=>dom[id]},
    completion:x=>env.result=JSON.parse(x)};
  Element.prototype.setAttribute=function(k,v){this[k]=v;};
  const code=source('Calendar Alarms Menu.js').split('async function present()')[0];
  const fn=vm.runInNewContext(code+'\n"const RECEIVER = \\"Calendar Alarms\\",LEGACY = \\"Calendar Alarms Actions\\";"+validateAlarm.toString()+"("+draw.toString()+")"',{});
  vm.runInNewContext('(()=>{'+fn+'(JSON.parse('+JSON.stringify(JSON.stringify(data))+'));})()',env);
  function find(text,kind){
    const e=dom.page.all().find(e=>e.tag===kind && e.all().some(k=>k.textContent===text));
    assert.ok(e,'expected '+kind+' '+text+' on '+dom.page.querySelector('h1').textContent);
    return e;
  }
  return {dom,env,button:t=>find(t,'button'),tap:t=>find(t,'button').onclick(),set(t,v){
    const x=find(t,'label').children[1];
    if(x.type==='checkbox')x.checked=v;else x.value=v;
    (x.onchange||x.oninput)();
  }};
}
test('foreground includes shortcuts for sync and wake and never sends two requests',()=>{
  for(const [button,op] of [['Sync Alarms','sync'],['Change Wake Time','wake'],['Manage Alarms','events'],['Settings','settings']]){
    const ui=render({page:'home'});ui.tap(button);ui.tap('Sync Alarms');assert.equal(ui.env.result.op,op);
  }
  const ui=render({page:'home'});ui.tap('Troubleshooting');ui.tap('‹ Back');assert.equal(ui.env.result.op,'home');
});
const entry={alarmName:'First',reference:'end',offsetMin:'-5m',unknown:{x:true}};
const event={start:'2026-12-30T12:11:00Z',end:'2026-12-30T12:41:00Z',calendar:'Local',title:'<b>Example</b>',alarms:[entry]};
test('edit a time, cancel, then save a different time to the series without losing extra fields',()=>{
  const ui=render({page:'event',event,series:{similar:true},tones:[]});
  ui.tap('First');ui.set('Minutes','30');ui.tap('Review Changes');ui.tap('Cancel');
  assert.equal(ui.env.result,undefined);
  ui.tap('First');ui.set('Minutes','15');ui.tap('Review Changes');ui.tap('This and Future Events');
  assert.deepEqual(ui.env.result,{op:'save',scope:'future',index:0,alarm:{...entry,offsetMin:-15}});
});
test('date list opens an alarm-free event and creates an alarm with triggers and QR',()=>{
  const list=render({page:'events',day:'2026-12-30',list:[{...event,alarms:[],id:0}]});
  list.tap(event.title);assert.equal(list.env.result.id,0);
  const ui=render({page:'event',event:{...event,alarms:[]},series:{},tones:['marimba.mp3']});
  ui.tap('＋  Add Alarm');ui.set('Require a scan',true);ui.set('QR code ID','desk');
  ui.tap('Add an action');ui.set('Action','timer');ui.set('Minutes','20');ui.tap('Done');
  ui.tap('Review Changes');ui.tap('This Event Only');
  const a=ui.env.result.alarm;
  assert.equal(a.qrCodeID,'desk');assert.equal(a.qrSoundPath,'marimba.mp3');
  assert.equal(a.shortcutsOnTrigger[0].name,'Calendar Alarms');
  assert.equal(JSON.parse(a.shortcutsOnTrigger[0].input[0]).minutes,20);
});
test('changing the Sleep switch and an exclusion is one combined save',()=>{
  const ui=render({page:'settings',prefs:{disabled:[],sleep:false},names:['Family']});
  ui.set('Family',true);ui.set('Skip other alarms during Sleep',true);ui.tap('Save & Sync');
  assert.deepEqual(ui.env.result,{op:'preferences',next:{disabled:['Family'],sleep:true}});
});
test('an exception removes the future scope and deletion requires confirmation',()=>{
  const ui=render({page:'event',event,series:{similar:true,changed:true}});
  ui.tap('First');ui.tap('Remove Alarm');
  assert.equal(ui.env.result,undefined);
  assert.ok(!ui.dom.page.all().some(x=>x.textContent==='This and Future Events'));
  ui.tap('This Event Only');assert.equal(ui.env.result.alarm,null);
});

test('home summary opens next alarm and wake picker, and onboarding routes to existing calendar events',()=>{
  const status={last:Date.now(),wake:Date.now()+3600000,configured:true,upcoming:[{name:'Lift',at:Date.now()+60000}]};
  const home=render({status});home.tap('Next alarm');
  assert.deepEqual(home.env.result,{op:'upcoming',index:0});
  const wake=render({status});wake.tap('Next wake-up');assert.equal(wake.env.result.op,'wake');
  const blank=render({status:{last:Date.now(),configured:false}});
  blank.tap('Choose a Calendar Event');
  assert.equal(blank.env.result.op,'events');assert.equal(blank.env.result.all,true);
});
test('date selection and alarm filters are independent, and search text stays in place',()=>{
  const events={page:'events',today:'2026-12-30',day:'2026-12-31',query:'Lift',all:false,list:[]};
  for(const [tap,day,all] of [['‹','2026-12-30',false],['›','2027-01-01',false],['Upcoming','',false],['Today','2026-12-30',false],['All events','2026-12-31',true]]){
    const ui=render(events);ui.tap(tap);
    assert.deepEqual(ui.env.result,{op:'events',query:'Lift',day,all});
  }
  const ui=render({...events,all:true});
  const d=ui.dom.page.all().find(e=>e.type==='date');
  d.value='2027-01-03';d.onchange();
  assert.deepEqual(ui.env.result,{op:'events',query:'Lift',day:d.value,all:true});
});
