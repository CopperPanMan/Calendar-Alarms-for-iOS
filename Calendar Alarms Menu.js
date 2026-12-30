// Variables used by Scriptable.
// icon-color: teal; icon-glyph: calendar-alt;
// Calendar Alarms Menu v1. A foreground WebView and two short, local
// Shortcuts calls. The only calendar writer is Apple's Edit Event action.
const RECEIVER = 'Calendar Alarms';
const LEGACY = 'Calendar Alarms Actions';
const cache = () => FileManager.local();
function cachePath(name) { const fm = cache(); return fm.joinPath(fm.cacheDirectory(), name); }
function localJSON(name) {
  const fm = cache(), p = cachePath(name);
  if (!fm.fileExists(p)) return null;
  try { return JSON.parse(fm.readString(p)); } catch (_) { return null; }
}
function folder() {
  const fm = FileManager.iCloud();
  const root = fm.bookmarkedPath('Shortcuts');
  if (!root) throw Error('Create the Shortcuts file bookmark in Scriptable settings.');
  return {fm, dir:fm.joinPath(root,'OpenHabits/Calendar Alarms')};
}
function settings() {
  const {fm,dir} = folder(), path = fm.joinPath(dir,'settings.json');
  let s = {};
  if (fm.fileExists(path)) {
    if (fm.isFileStoredIniCloud(path) && !fm.isFileDownloaded(path))
      throw Error('Download settings.json in Files and try again.');
    s = JSON.parse(fm.readString(path));
    if (!s || typeof s !== 'object' || Array.isArray(s) ||
        (s.disabledCalendars !== undefined && !Array.isArray(s.disabledCalendars)) ||
        (s.skipAlarmsDuringSleep !== undefined && typeof s.skipAlarmsDuringSleep !== 'boolean'))
      throw Error('Check settings.json. Its saved values were left alone.');
  }
  return {disabledCalendars:[], skipAlarmsDuringSleep:false, ...s};
}
function preferenceView(s) {
  return {disabled:s.disabledCalendars, sleep:s.skipAlarmsDuringSleep};
}
function saveSettings(previous, next) {
  const s = settings();
  if (JSON.stringify(previous) !== JSON.stringify(preferenceView(s)))
    throw Error('Settings changed elsewhere. Reopen Settings to see the latest values.');
  if (!(Array.isArray(next.disabled) && next.disabled.every(x=>typeof x==='string' && x.trim()) &&
      typeof next.sleep === 'boolean')) throw Error('Check the calendar list.');
  const {fm,dir}=folder();
  fm.createDirectory(dir,true);
  fm.writeString(fm.joinPath(dir,'settings.json'),JSON.stringify({...s,
    disabledCalendars:[...new Set(next.disabled)],skipAlarmsDuringSleep:next.sleep}));
}
function dateKey(d) {
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function midnight(d,n=0) { return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n); }
function stamp(e) {
  return {calendarID:e.calendar.identifier, calendar:e.calendar.title, id:e.identifier || '',
    title:String(e.title || ''), start:e.startDate.toISOString(), end:e.endDate.toISOString(),
    allDay:!!e.isAllDay, notes:String(e.notes || '')};
}
function sameIdentity(a,b) {
  return ['calendarID','calendar','id','title','start','end','allDay'].every(k=>a[k]===b[k]);
}

// Locate the same first object array as the Engine. Keep exact character
// boundaries so saving one alarm does not re-serialize its neighbors.
function readBlock(notes) {
  let block;
  for (let i=notes.indexOf('['); i>=0; i=notes.indexOf('[',i+1)) {
    let depth=0, quoted=false, escape=false, ends=[];
    for(let j=i;j<notes.length;j++){
      const c=notes[j];
      if(quoted){
        if(escape) escape=false;
        else if(c==='\\') escape=true;
        else if(c==='"') quoted=false;
        continue;
      }
      if(c==='"') quoted=true;
      else if(c==='[' || c==='{') depth++;
      else if(c===',' && depth===1) ends.push(j);
      else if(c==='}' || c===']'){
        if(--depth!==0) continue;
        let alarms;
        try { alarms=JSON.parse(notes.slice(i,j+1)); } catch (_) { break; }
        if(!Array.isArray(alarms)) break;
        if(alarms.length && !alarms.some(a=>a && typeof a==='object' && !Array.isArray(a))) { i=j;break; }
        if(block || !alarms.every(a=>a && typeof a.alarmName==='string' && a.alarmName.trim()))
          throw Error('This event has multiple or ambiguous JSON blocks. Review its notes in Calendar.');
        const spans=ends.concat(j).map((end,k)=>{
          let start=(k?ends[k-1]:i)+1;
          while(start<end && /\s/.test(notes[start])) start++;
          while(end>start && /\s/.test(notes[end-1])) end--;
          return [start,end];
        });
        block={alarms,spans,start:i,end:j+1};
        i=j;
        break;
      }
    }
  }
  const rest=block?notes.slice(0,block.start)+notes.slice(block.end):notes;
  if(/["“”']alarmName["“”']\s*:/i.test(rest) || (/\[\s*\{/.test(rest) && /alarmName/i.test(rest)))
    throw Error('This event may have a damaged alarm block. Review it in Calendar before editing.');
  return block || {alarms:[],spans:[],start:-1,end:-1};
}
function validateAlarm(a){
  if(!a || typeof a.alarmName!=='string' || !a.alarmName.trim()) throw Error('Enter an alarm name.');
  const offset=String(a.offsetMin ?? 0).trim().match(/^([-+]?\d+)\s*([mhd]?)$/i);
  if(!offset || Math.abs(Number(offset[1]))*({h:60,d:1440}[offset[2].toLowerCase()]||1)>10080)
    throw Error('Use whole minutes within seven days.');
  if(!/^(start|end)$/i.test(a.reference??'start') || !/^(on|off)$/i.test(a.status??'ON')) throw Error('Check the timing and status.');
  const range=(key,min,max,initial)=>{
    if(a[key]==='')throw Error('Enter a value for '+key+'.');
    const n=Number(a[key]??initial);
    if(!Number.isInteger(n) || n<min || n>max) throw Error(key+' must be between '+min+' and '+max+'.');
  };
  if(a.qrEnabled===true || (a.qrEnabled!==false && a.qrCodeID)){
    if(!/^[A-Za-z0-9._~-]+$/.test(a.qrCodeID||'')) throw Error('Use letters, numbers, dots, dashes, underscores or tildes in the QR ID.');
    range('qrVol',1,100,40);
    if(a.qrSoundPath && /(^\/|(^|[\\/])\.\.([\\/]|$))/.test(a.qrSoundPath)) throw Error('Choose a sound in Alarm Tones.');
  }
  if(a.taskLoopEnabled===true || (a.taskLoopEnabled!==false && a.taskIDs?.length)){
    if(!Array.isArray(a.taskIDs) || !a.taskIDs.some(x=>String(x).trim())) throw Error('Enter at least one metric ID.');
    range('taskLoopMin',1,500,0);
  }
  range('maxReschedules',0,10,1);
  if(a.rescheduleMode) {
    range('rescheduleIntervalMinutes',a.rescheduleMode==='fixed'?1:0,500,10);
    range('rescheduleWindowMinutes',0,1440,120);
  }
  if(a.contextEnabled!==false && a.locationMode && a.locationMode!=='off' && !a.locations?.length)
    throw Error('Add at least one location.');
}
function patchNotes(notes,index,alarm){
  const b=readBlock(notes), n=b.alarms.length;
  if(!Number.isInteger(index) || index<0 || index>n || (!alarm && index===n)) throw Error('Choose the alarm again.');
  if(alarm) validateAlarm(alarm);
  const printed=JSON.stringify(alarm,null,2).replace(/\n/g,'\n  ');
  if(b.start<0) return notes+(notes?'\n\n':'')+'[\n  '+printed+'\n]';
  if(!n) return notes.slice(0,b.start)+'[\n  '+printed+'\n]'+notes.slice(b.end);
  if(index===n) {
    const pos=b.spans[n-1][1];
    return notes.slice(0,pos)+',\n  '+printed+notes.slice(pos);
  }
  let [first,last]=b.spans[index];
  if(!alarm){
    if(n===1) return notes.slice(0,b.start)+notes.slice(b.end);
    if(index) first=b.spans[index-1][1];
    else last=b.spans[1][0];
  }
  return notes.slice(0,first)+(alarm?printed:'')+notes.slice(last);
}

function matches(e,s){
  return e.title===s.title && +e.startDate===Date.parse(s.start) && +e.endDate===Date.parse(s.end);
}
async function target(s,after=false) {
  const start=new Date(s.start);
  const events=await CalendarEvent.between(new Date(+start-1000), new Date(+start+1000));
  // Match across calendars too. Native Shortcuts must be able to identify one event.
  const hits=events.filter(e=>matches(e,s));
  if(hits.length!==1) throw Error('The event moved or another event has the same name and times. Reopen it in Calendar.');
  const e=hits[0], now=stamp(e);
  if(!e.calendar.allowsContentModifications || !s.title.trim()) throw Error('This event cannot be edited.');
  if(!sameIdentity(after?{...s,id:now.id}:s,now) || (!after && now.notes!==s.notes))
    throw Error('This event changed while you were editing. Reopen it before saving.');
  if(!after && settings().disabledCalendars.includes(now.calendar))
    throw Error('This calendar is excluded in Settings.');
  return e;
}
async function seriesInfo(s) {
  const start=new Date(s.start), end=midnight(start,63);
  const rows=(await CalendarEvent.between(midnight(start,-32),end)).filter(e=>
    e.calendar.identifier===s.calendarID && +e.startDate!==+start &&
    ((s.id && e.identifier===s.id) || e.title===s.title));
  const future=rows.filter(e=>+e.startDate>+start).sort((a,b)=>+a.startDate- +b.startDate);
  const changed=future.some(e=>String(e.notes||'')!==s.notes || e.title!==s.title ||
    +e.endDate- +e.startDate!==Date.parse(s.end)-Date.parse(s.start) ||
    e.startDate.getHours()!==start.getHours() || e.startDate.getMinutes()!==start.getMinutes());
  return {similar:!!rows.length, changed, next:future[0]?.startDate?.toISOString() || ''};
}
const ticketFile='ca-pending-edit-v1.json';
function clearTicket() {
  const p=cachePath(ticketFile), fm=cache();
  if(fm.fileExists(p)) fm.remove(p);
}
async function stage(s,index,alarm,scope){
  if(!['this','future'].includes(scope)) throw Error('Choose which dates to change.');
  await target(s);
  const after=patchNotes(s.notes,index,alarm);
  if(after===s.notes) throw Error('Nothing has changed.');
  const key='ca-edit-'+UUID.string().toLowerCase();
  cache().writeString(cachePath(ticketFile),JSON.stringify({key,created:Date.now(),s,index,alarm,scope}));
  return key;
}
async function bridge(raw){
  // Never accept notes, event identifiers, or edit instructions from a URL.
  const verify=raw.startsWith('verify-');
  const key=verify?raw.slice(7):raw;
  const job=localJSON(ticketFile);
  if(!job || key!==job.key || !/^ca-edit-[a-f0-9-]{36}$/i.test(key))
    throw Error('No matching edit. Return to Calendar Alarms.');
  clearTicket();
  if(Date.now()-job.created>120000 || job.created>Date.now()+1000 || !!job.claimed!==verify)
    throw Error('This edit expired or was already used. Check Calendar before trying again.');
  const {s,index,alarm,scope}=job;
  const after=patchNotes(s.notes,index,alarm);
  if(verify){
    if(String((await target(s,true)).notes||'')!==after)
      throw Error('Could not confirm the saved notes. Check Calendar before retrying.');
    if(job.next){
      const d=new Date(job.next);
      const later=(await CalendarEvent.between(d,new Date(+d+1000))).filter(e=>
        e.calendar.identifier===s.calendarID && +e.startDate===+d && e.title===s.title);
      if(later.length!==1 || String(later[0].notes||'')!==(scope==='future'?after:s.notes))
        return recordEdit(key,{ok:'saved',warning:'Saved for this date. Check the next occurrence in Calendar before editing again.'});
    }
    return recordEdit(key,{ok:'saved',warning:''});
  }
  await target(s);
  const info=await seriesInfo(s);
  if(scope==='future' && info.changed)
    throw Error('A later date has different times or notes. Save only this event to protect those changes.');
  cache().writeString(cachePath(ticketFile),JSON.stringify({...job,claimed:true,next:info.changed?'':info.next}));
  return {ok:'ready',startISO:s.start,endISO:s.end,calendar:s.calendar,title:s.title,
    expected:'notes|'+s.notes,notes:after,scope,verify:'verify-'+key,
    today:dateKey(new Date(s.start))===dateKey(new Date())?'yes':'no'};
}
function quietStatus(){
  const r=localJSON('ca-last-check.json')||{}, check=localJSON('ca-confirmed-sync.json');
  const stale=!r.lastSync || Date.now()-r.lastSync>86400000 || Date.now()<r.lastSync;
  const home=stale?null:r.home;
  const pending=r.request && !(check?.key===r.request && check.checked===r.lastSync && check.verified);
  const issue=pending?'Couldn’t verify the requested changes in Clock. Check Clock and sync again.':r.issue||'';
  return {last:pending?r.previousSync||0:r.lastSync||0,issue,checked:r.checkedAt||0,stale,
    upcoming:(home?.upcoming||[]).filter(a=>a.at>Date.now()),wake:home?.wake>Date.now()?home.wake:null,
    configured:home?.configured};
}
async function call(name, input){
  const url=new CallbackURL('shortcuts://x-callback-url/run-shortcut');
  url.addParameter('name',name);
  if(input!==undefined){url.addParameter('input','text');url.addParameter('text',input);}
  return (await url.open())?.result;
}
function syncMessage(key,started) {
  const result=localJSON('ca-confirmed-sync.json');
  if(!result || result.key!==key || result.checked<started || !result.verified)
    throw Error('Couldn’t confirm the changes in Clock. Check Troubleshooting or sync again.');
  const {add,remove}=result;
  if(!add && !remove)return 'Already up to date';
  const count=(n,verb)=>n+(n===1?' alarm ':' alarms ')+verb;
  return 'Sync complete · '+(add&&remove?add+' added, '+remove+' removed':add?count(add,'added'):count(remove,'removed'));
}
async function sync(){
  const key='ca-sync-'+UUID.string().toLowerCase(), started=Date.now();
  const pending='ca-manual-sync.json';
  cache().writeString(cachePath(pending),JSON.stringify({key,started}));
  try {
    await call(RECEIVER,key);
    return syncMessage(key,started);
  } finally {
    if(localJSON(pending)?.key===key)cache().remove(cachePath(pending));
  }
}
function recordEdit(key,result){
  // A successful Shortcuts callback can arrive with no text. Persist only
  // the result of the actual read-back, with no original or replacement notes.
  try {cache().writeString(cachePath('ca-edit-result.json'),JSON.stringify({key,at:Date.now(),...result}));} catch (_) {}
  return result;
}
function editResult(key,returned){
  const name='ca-edit-result.json', result=localJSON(name);
  if(result?.key===key){
    cache().remove(cachePath(name));
    const age=Date.now()-result.at;
    if(age>=0 && age<=120000 && result.ok==='saved')return result.warning || 'saved';
  }
  return returned || 'Couldn’t confirm this edit. Check Calendar before trying again.';
}
async function performEdit(selected,msg){
  const {index,alarm,scope}=msg;
  const action=!alarm?'removed':index===readBlock(selected.notes).alarms.length?'added':'updated';
  const started=Date.now(), token=await stage(selected,index,alarm,scope);
  let returned, problem;
  try {returned=await call(RECEIVER,token);} catch(e){problem=e;}
  finally {if(localJSON(ticketFile)?.key===token)clearTicket();}
  const result=editResult(token,returned);
  if(result!=='saved')return {page:'home',error:result};
  const scopeLabel=scope==='future'?'this and future events':'this event';
  const notice='Alarm '+action+' '+(action==='removed'?'from ':action==='added'?'to ':'for ')+scopeLabel+'.';
  if(problem || quietStatus().last<started)return {page:'home',notice,error:'Use Sync Alarms to update Clock.'};
  return {page:'home',notice};
}
async function eventsFor(view){
  const d=view.day?new Date(view.day+'T12:00:00'):new Date();
  if(!Number.isFinite(+d)) throw Error('Choose a valid date.');
  const first=midnight(d), limit=midnight(d,view.day?1:14);
  const excluded=settings().disabledCalendars;
  const events=(await CalendarEvent.between(first,limit)).filter(e=>
    !excluded.includes(e.calendar.title) && e.startDate>=first && e.startDate<limit);
  events.sort((a,b)=>a.startDate-b.startDate);
  const refs=[],list=[];
  for(const e of events){
    const s=stamp(e);
    let alarms=[], issue='';
    try { alarms=readBlock(s.notes).alarms; } catch(error){issue=error.message;}
    if(!view.all && !alarms.length && !issue) continue;
    if(!e.calendar.allowsContentModifications) issue='This calendar is read-only.';
    if(!s.title.trim()) issue='Name this event in Calendar first.';
    if(list.length>=400) break;
    list.push({id:refs.length,title:s.title || 'Untitled',start:s.start,end:s.end,allDay:s.allDay,
      calendar:s.calendar,issue,alarms:alarms.map(a=>({alarmName:a.alarmName,status:a.status,offsetMin:a.offsetMin,reference:a.reference}))});
    refs.push(s);
  }
  return {list,refs};
}
function tones(){
  try {
    const {fm,dir}=folder(), p=fm.joinPath(dir,'Alarm Tones');
    return fm.listContents(p).filter(x=>/\.(mp3|m4a|wav|aiff|caf)$/i.test(x)).sort();
  } catch (_) {return [];}
}
async function preferences(){
  const prefs=preferenceView(settings());
  const names=(await Calendar.forEvents()).map(c=>c.title);
  return {prefs,names:[...new Set(names.concat(prefs.disabled))].sort()};
}

// Only static code goes into HTML. Event text goes through textContent.
const pageHTML = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
:root{color-scheme:light dark;--bg:#f2f4f5;--paper:#fff;--ink:#13272a;--sub:#506465;--hair:#dbe4e4;--teal:#00766c;--pale:#def2ed;--red:#b43736}
@media(prefers-color-scheme:dark){:root{--bg:#0d1416;--paper:#192327;--ink:#f1f8f7;--sub:#adc0c0;--hair:#334343;--teal:#64ddc9;--pale:#1c413c;--red:#ff948e}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:var(--bg);color:var(--ink);font:17px -apple-system,BlinkMacSystemFont,sans-serif;line-height:1.35}
:root{--top:max(72px,calc(env(safe-area-inset-top,0px) + 12px))}
html{scroll-padding-top:var(--top)}
body::before{content:"";position:fixed;inset:0 0 auto;height:var(--top);background:var(--bg);z-index:10}
main{max-width:650px;margin:0 auto;padding:var(--top) 16px calc(36px + env(safe-area-inset-bottom))}
h1{font-size:30px;letter-spacing:-1px;line-height:1.1;margin:8px 0 6px;overflow-wrap:anywhere}
h2{font-size:18px;letter-spacing:-.35px;margin:22px 3px 9px}small,p{font-size:14px;color:var(--sub);margin:5px 2px 10px;display:block;overflow-wrap:anywhere}
section{background:var(--paper);margin:0 0 12px;border-radius:17px;overflow:hidden}
button,input,textarea,select{color:inherit;min-width:0;max-width:100%;font:inherit;accent-color:var(--teal)}
button{background:transparent;border:0;text-align:left;cursor:pointer;padding:0;min-height:44px;touch-action:manipulation}
button:active{opacity:.65}button:disabled{opacity:.52}.back{color:var(--teal);font-weight:570;margin-bottom:4px;display:block}
.row{display:flex;width:100%;gap:12px;min-height:54px;padding:13px 15px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.row+.row{border-top:1px solid var(--hair)}.row span{flex:1;min-width:0}.row b{display:block;font-weight:550}.row small{margin:3px 0 0;line-height:1.3}
.row i{color:var(--teal);font-style:normal;font-weight:600;font-size:24px}.ico{flex:0 0 38px!important;border-radius:12px;background:var(--pale);color:var(--teal);text-align:center;font-size:24px;line-height:38px}
.primary,.secondary,.danger{display:block;text-align:center;min-height:49px;font-weight:600;border-radius:14px;width:100%;margin:10px 0;background:var(--pale);color:var(--teal);padding:11px}
.primary{background:var(--teal);color:var(--paper)}.danger{color:var(--red);background:var(--paper)}
input,textarea,select{background:var(--bg);border:0;border-radius:9px;min-height:39px;padding:7px 9px;width:100%;font-size:16px}
input[type=checkbox]{appearance:none;-webkit-appearance:none;background:var(--hair);border-radius:18px;width:50px;height:30px;min-height:30px;margin:0;position:relative;padding:0}
input[type=checkbox]:before{content:"";position:absolute;width:26px;height:26px;left:2px;top:2px;background:white;border-radius:50%;box-shadow:0 1px 5px #0003}
input:checked{background:#008577}input:checked:before{left:22px}
label.row{gap:6px;justify-content:space-between}label.row span{font-size:16px;min-width:115px}.row select,.row input[type=number],.row input[type=date]{width:auto;max-width:56%}textarea{min-height:78px;resize:vertical}
.note{border-radius:12px;padding:13px 14px;background:var(--pale);color:var(--teal);font-size:15px;white-space:pre-wrap;margin:12px 0}
.warn{color:var(--red);background:var(--paper)}.stamp{color:var(--teal);font-size:14px;font-weight:550;margin:4px 2px 18px}
.schedule strong{font-size:21px;letter-spacing:-.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.schedule small{max-width:100%;line-height:1.25}
.date-nav,.quick{display:flex;align-items:center;justify-content:center;gap:8px}
.date-nav{border-radius:15px;background:var(--paper);margin-top:14px;padding:4px}
.date-nav label{position:relative;flex:1;text-align:center;line-height:44px}
.date-nav input{position:absolute;inset:0;height:100%;width:100%;opacity:0}
.date-nav button,.quick button{color:var(--teal);text-align:center;font-size:30px;min-width:48px}
.quick button{font-size:15px;font-weight:550;padding:0 10px}
.quick button[aria-pressed=true]{color:var(--ink);font-weight:700}
.pills{background:var(--hair);border-radius:12px;padding:3px;display:flex;margin:0 0 12px}
.pills button{flex:1;font-size:15px;text-align:center;font-weight:550;border-radius:10px;min-height:38px}
.pills button[aria-pressed=true]{background:var(--paper);box-shadow:0 1px 4px #0001}
#msg:empty{display:none}#msg{position:sticky;top:var(--top);z-index:2;box-shadow:0 2px 15px #0002}
.row button{color:var(--teal);font-size:15px} [hidden]{display:none!important}.dim{color:var(--sub)}
</style></head><body><main><div role="status" id="msg"></div><div id="page"></div></main></body></html>`;
function draw(data){
  const page=document.getElementById('page'), message=document.getElementById('msg');
  const copy=value=>JSON.parse(JSON.stringify(value));
  let sent=false;
  const toast=(label='',warn=false)=>{message.textContent=label;message.className=warn?'note warn':'note';};
  const reset=()=>{page.replaceChildren();toast();window.scrollTo(0,0);};
  const el=(tag,parent,words,cls='')=>{
    const e=document.createElement(tag);
    if(words!=null)e.textContent=words;
    if(cls)e.className=cls;
    parent.appendChild(e);return e;
  };
  function button(parent,label,click,cls=''){
    const b=el('button',parent,label,cls);
    b.onclick=()=>{if(sent)return;try{click();}catch(e){toast(e.message,true);}};
    return b;
  }
  function row(parent,label,detail,click,ico){
    const r=click?button(parent,null,click,'row'):el('div',parent,null,'row');
    if(ico)el('span',r,ico,'ico');
    const span=el('span',r);
    el('b',span,label);
    if(detail)el('small',span,detail);
    if(click)el('i',r,'›');
    return r;
  }
  const section=label=>{if(label)el('h2',page,label);return el('section',page);};
  const tip=t=>el('p',page,t);
  const send=(payload,label='Loading…')=>{
    if(sent)return;
    sent=true;toast(label);
    page.inert=true;
    completion(JSON.stringify(payload));
  };
  page.inert=false;
  function head(title,back,fn,detail){
    reset();
    if(back)button(page,'‹ Back',fn,'back').setAttribute('aria-label','Back to '+back);
    el('h1',page,title);
    if(detail)tip(detail);
    if(data.error)toast(data.error,true);
  }
  const goHome=()=>send({op:'home'});
  const clock=s=>new Date(s).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  const date=s=>new Date(s).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'});
  const time=e=>date(e.start)+'  ·  '+(e.allDay?'All day':clock(e.start)+' – '+clock(e.end))+'  ·  '+e.calendar;
  function field(parent,label,v,set,type='text',redraw){
    const line=el('label',parent,null,'row');
    el('span',line,label);
    const pick=Array.isArray(type);
    const x=el(pick?'select':type==='area'?'textarea':'input',line);
    if(pick){
      for(const opt of type){
        const [k,t]=Array.isArray(opt)?opt:[opt,opt]; el('option',x,t).value=k;
      }
    }else if(type!=='area')x.type=type;
    if(type==='checkbox')x.checked=!!v;else x.value=v??'';
    const update=()=>set(type==='checkbox'?x.checked:type==='number'&&x.value!==''?Number(x.value):x.value);
    if(redraw)x.onchange=()=>{update();const y=window.scrollY;redraw();window.scrollTo(0,y);};
    else x.oninput=update;
    return x;
  }
  const toggle=(box,l,v,set,redraw)=>field(box,l,v,set,'checkbox',redraw);
  const stamp=data.status||{};
  const last=stamp.last?'Last synced '+(new Date(stamp.last).toDateString()===new Date().toDateString()?'today':date(stamp.last))+' at '+clock(stamp.last):'No confirmed sync on this device yet';
  const manage=(day='',query='',all=false)=>send({op:'events',day,query,all});
  const wake=()=>send({op:'wake'},'Opening CA Wake Times…');
  const dayKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const today=()=>dayKey(new Date());
  function relativeDay(ms){
    const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
    const key=dayKey(new Date(ms));
    return key===today()?'Today':key===dayKey(tomorrow)?'Tomorrow':date(ms);
  }
  function intro(){
    const box=section();
    row(box,'Set up your first alarm','Choose an event from Apple Calendar. When you move it, its alarms move too.');
    row(box,'Choose a Calendar Event','Select a date, then tap an event and Add Alarm.',()=>manage(today(),'',true),'＋');
    row(box,'Open Calendar','Create or move events in Apple Calendar.',()=>send({op:'calendar'}),'↗');
    row(box,'Explore the web editor','Plan several alarms or print QR codes on a larger screen.',()=>send({op:'editor'}),'↗');
  }
  function home(){
    head('Calendar Alarms');
    const status=el('div',page,data.notice?'✓  '+data.notice:last,'stamp');
    status.setAttribute('role','status');
    if(data.notice && !data.error)setTimeout(()=>{status.textContent=last;},5500);
    if(stamp.issue)row(section(),'Last sync needs attention','View details',help,'!');
    if(stamp.stale && stamp.last)tip('Sync Alarms to refresh the schedule.');
    if(stamp.last && !stamp.stale && !stamp.issue && stamp.configured!==undefined){
      const box=section();
      const summary=(title,ms,caption,tap)=>{
        const b=button(box,null,tap,'row schedule');
        const copy=el('span',b);
        el('b',copy,title);
        el('small',copy,caption);
        if(ms)el('strong',b,clock(ms));
        el('i',b,'›');
      };
      const next=stamp.upcoming?.[0];
      if(next)summary('Next alarm',next.at,next.name+' · '+relativeDay(next.at),()=>send({op:'upcoming',index:0}));
      else if(stamp.configured)summary('Next alarm',null,'None left in the synced schedule',()=>manage());
      if(stamp.wake)summary('Next wake-up',stamp.wake,relativeDay(stamp.wake)+' · End of Sleep',wake);
    }
    const main=section();
    row(main,'Sync Alarms','Update Clock alarms from your calendar',()=>send({op:'sync'},'Syncing alarms…'),'↻');
    row(main,'Change Wake Time','Move your next Sleep event and its alarms',wake,'☼');
    row(main,'Manage Alarms','Edit an alarm or add one to an event',()=>manage(),'◷');
    if(stamp.configured===false && !stamp.issue && !stamp.stale)intro();
    const other=section();
    row(other,'Settings','Sleep and calendars to ignore',()=>send({op:'settings'}),'⚙︎');
    row(other,'Troubleshooting','Sync status and setup checks',help,'?');
  }
  function help(){
    head('Troubleshooting','Calendar Alarms',goHome);
    const s=section('On this device');
    row(s,'Last successful sync',last);
    if(stamp.checked)row(s,'Last attempt',date(stamp.checked)+' · '+clock(stamp.checked));
    if(stamp.issue)row(s,'Engine message',stamp.issue);
    if(data.errorLog)row(s,'Last Runtime error',data.errorLog);
    tip('Sync Alarms checks Clock after applying changes. Background syncs record the last successful schedule update.');
    const a=section('Setup');
    row(a,'Calendar access','Give both Scriptable and Shortcuts full Calendar access. Make sure your calendar is enabled.');
    row(a,'Files','Keep the Shortcuts bookmark in Scriptable pointed to iCloud Drive → Shortcuts. Download unavailable files in Files.');
    row(a,'Wake time','Use one event named Sleep and attach your morning alarm to its end.');
    row(a,'Shortcuts','Keep Calendar Alarm Engine, CA Wake Times, Calendar Alarms QR Scanner and CA qrClockCloser installed.');
    button(page,'Sync Alarms',()=>send({op:'sync'},'Syncing alarms…'),'primary');
  }
  function prefs(){
    head('Settings','Calendar Alarms',goHome);
    const current=copy(data.prefs);
    toggle(section('Sleep'),'Skip other alarms during Sleep',current.sleep,v=>current.sleep=v);
    tip('Alarms inside Sleep are skipped. Alarms attached to that Sleep event and alarms exactly at its start or end can still run.');
    const calendar=section('Calendars to ignore');
    data.names.forEach(n=>toggle(calendar,n,current.disabled.includes(n),v=>{
      current.disabled=current.disabled.filter(x=>x!==n);
      if(v)current.disabled.push(n);
    }));
    tip('Turn on calendars you want to exclude. Calendars with the same name are handled together.');
    button(page,'Save & Sync',()=>send({op:'preferences',next:current},'Saving settings…'),'primary');
    button(page,'Cancel',goHome,'back');
  }
  function minutes(raw){
    const m=String(raw??0).trim().match(/^([-+]?\d+)\s*([mhd]?)$/i);
    return m?Number(m[1])*({h:60,d:1440}[m[2].toLowerCase()]||1):0;
  }
  function when(a){
    const n=minutes(a.offsetMin);
    return (String(a.status).toLowerCase()==='off'?'Off  ·  ':'')+
      (n===0?'At ':Math.abs(n)+' min '+(n<0?'before ':'after '))+'event '+(a.reference||'start');
  }
  function list(){
    head('Manage Alarms','Calendar Alarms',goHome);
    const q=()=>search.value;
    const selected=data.day||data.today||today();
    const onDay=(day)=>manage(day,q(),!!data.all);
    const shift=n=>{
      const d=new Date(selected+'T12:00:00');
      d.setDate(d.getDate()+n);
      onDay(dayKey(d));
    };
    const nav=el('div',page,null,'date-nav');
    const left=button(nav,'‹',()=>shift(-1));
    left.setAttribute('aria-label','Previous day');
    const picker=el('label',nav);
    el('b',picker,data.day?date(selected+'T12:00:00'):'Choose a date');
    const input=el('input',picker);input.type='date';input.value=selected;
    input.setAttribute('aria-label','Choose a date');
    input.onchange=()=>{if(input.value)onDay(input.value);};
    const right=button(nav,'›',()=>shift(1));
    right.setAttribute('aria-label','Next day');
    const short=el('div',page,null,'quick');
    for(const [day,caption] of [[data.today||today(),'Today'],['','Upcoming']]){
      const b=button(short,caption,()=>onDay(day));
      b.setAttribute('aria-pressed',String((data.day||'')===day));
    }
    const tabs=el('div',page,null,'pills');
    for(const [all,label] of [[false,'With alarms'],[true,'All events']]){
      const b=button(tabs,label,()=>manage(data.day,q(),all));
      b.setAttribute('aria-pressed',String(all===!!data.all));
    }
    if(!data.day)tip('Upcoming shows the next 14 days. Pick a date to see a single day.');
    const search=el('input',page); search.type='search';search.placeholder='Search events and alarms';search.value=data.query||'';
    const container=el('div',page);
    const show=()=>{
      container.replaceChildren();
      const q=search.value.trim().toLowerCase();
      let label='',box;
      for(const e of data.list){
        if(![e.title,e.calendar,...e.alarms.map(a=>a.alarmName)].join(' ').toLowerCase().includes(q))continue;
        if(date(e.start)!==label){
          label=date(e.start);el('h2',container,label);box=el('section',container);
        }
        const detail=(e.allDay?'All day':clock(e.start))+'  ·  '+e.calendar+'\n'+
          (e.issue||e.alarms.map(a=>(String(a.status).toLowerCase()==='off'?'Off · ':'')+a.alarmName).join(', ')||'Add an alarm');
        const line=row(box,e.title,detail,e.issue?null:()=>send({op:'event',id:e.id,query:search.value}));
        line.querySelector('small').style.whiteSpace='pre-line';
      }
      if(!box){
        el('p',container,q?'No matches.':data.all?'No events start in this range.':'No alarms in this range.');
        if(!q && !data.all)button(container,'Choose a Calendar Event',()=>manage(data.day||data.today,'',true),'primary');
        if(!q && !data.all && !data.day){
          tip('Add an alarm to an existing event. Move the event in Calendar and its alarms move with it.');
          button(container,'Open Calendar',()=>send({op:'calendar'}),'secondary');
          button(container,'Explore the web editor',()=>send({op:'editor'}),'back');
        }
      }
      if(data.list.length===400)el('p',container,'Showing 400 events. Choose a specific date to narrow the list.');
    };
    search.oninput=show; show();
  }

  const backToList=()=>manage(data.day,data.query,!!data.all);
  function detail(){
    const e=data.event;
    head(e.title,'Manage Alarms',backToList,time(e));
    const alarms=section('Alarms');
    if(!e.alarms.length)row(alarms,'No alarms yet','Choose Add Alarm below.');
    e.alarms.forEach((a,i)=>row(alarms,a.alarmName,when(a),()=>edit(i,copy(a))));
    button(page,'＋  Add Alarm',()=>edit(e.alarms.length,{
      alarmName:e.title, status:'ON',reference:'start',offsetMin:0,
      qrEnabled:false,taskLoopEnabled:false,contextEnabled:false
    }),'primary');
  }
  function edit(index,a){
    const e=data.event, existing=index<e.alarms.length;
    const refresh=()=>edit(index,a);
    head(existing?'Edit Alarm':'Add Alarm',e.title,detail,time(e));
    const basic=section();
    const bind=(box,label,key,type='text',fallback='',redraw)=>field(box,label,a[key]??fallback,v=>a[key]=v,type,redraw);
    const num=(box,label,key,initial)=>bind(box,label,key,'number',initial);
    const flag=(box,l,key,init=false,rebuild=false)=>toggle(box,l,a[key]??init,v=>a[key]=v,rebuild?refresh:null);
    toggle(basic,'Enabled',String(a.status||'ON').toUpperCase()!=='OFF',v=>a.status=v?'ON':'OFF');
    bind(basic,'Alarm name','alarmName');
    const timing=section('Timing');
    bind(timing,'Relative to','reference',[['start','Event start'],['end','Event end']],'start',refresh);
    const offset=minutes(a.offsetMin);
    const dir=field(timing,'When',offset<0?'before':offset>0?'after':'at',v=>{
      a.offsetMin=v==='at'?0:(v==='before'?-1:1)*(Math.abs(offset)||10);
    },[['before','Before'],['at','At the time'],['after','After']],refresh);
    const preview=()=>date(ring())+' at '+clock(ring());
    function ring(){return new Date(+(new Date(e[a.reference==='end'?'end':'start']))+minutes(a.offsetMin)*60000);}
    if(offset!==0)field(timing,'Minutes',Math.abs(offset),v=>{
      a.offsetMin=v===''?'':Math.abs(v)*(dir.value==='before'?-1:1);
      summary.textContent=preview();
    },'number');
    const summary=el('div',page,preview(),'note');
    flag(timing,'Run silently','silenceAlarm');
    const qr=section('QR dismissal');
    flag(qr,'Require a scan','qrEnabled',!!a.qrCodeID,true);
    if(a.qrEnabled??!!a.qrCodeID){
      bind(qr,'QR code ID','qrCodeID');
      const defaultTone=a.qrSoundPath||'marimba.mp3';
      const choices=[...new Set(data.tones.concat(defaultTone))];
      field(qr,'Alarm tone',defaultTone,x=>a.qrSoundPath=x,choices);
      num(qr,'Volume (%)','qrVol',40);
      tip('Use the ID printed on your existing Calendar Alarms QR code. A scan ends the QR prompt. Task checks are independent.');
    }
    const task=section('OpenHabits tasks');
    flag(task,'Repeat until complete','taskLoopEnabled',!!a.taskIDs?.length,true);
    if(a.taskLoopEnabled??!!a.taskIDs?.length){
      field(task,'Metric IDs',(a.taskIDs||[]).join(', '),v=>a.taskIDs=csv(v));
      num(task,'Check every (min)','taskLoopMin',30);
      flag(task,'Check at first alarm','checkTasksFirstTime',true);
      tip('Separate metric IDs with commas. All must be complete to stop the checks.');
    }
    const con=section('Conditions');
    const hasContext=!!(a.conflictingCalendars?.length || a.silenceIfDriving==='ON' || (a.locationMode&&a.locationMode!=='off'));
    flag(con,'Check before ringing','contextEnabled',hasContext,true);
    if(a.contextEnabled??hasContext){
      toggle(con,'Skip while driving',a.silenceIfDriving==='ON',v=>a.silenceIfDriving=v?'ON':'OFF');
      field(con,'Avoid events on these calendars',(a.conflictingCalendars||[]).join('\n'),v=>a.conflictingCalendars=lines(v),'area');
      tip('Enter one calendar name per line.');
      bind(con,'Location rule','locationMode',[['off','Off'],['whitelist','Only inside'],['blacklist','Outside']],'off',refresh);
      if(a.locationMode && a.locationMode!=='off'){
        field(con,'Locations',(a.locations||[]).map(x=>x.join(', ')).join('\n'),v=>a.locations=lines(v).map(x=>x.split(',').map(n=>n.trim()?Number(n):NaN)),'area');
        tip('Use one location per line. Enter latitude, longitude and radius in meters, separated by commas.');
      }
    }
    if((a.contextEnabled??hasContext)||(a.taskLoopEnabled??!!a.taskIDs?.length)){
      const r=section('Follow-ups');
      num(r,'Maximum follow-ups','maxReschedules',1);
      const modes=[['smart','Smart'],['fixed','Fixed']];
      if(!a.rescheduleMode)modes.unshift(['','Keep existing']);
      bind(r,'Rescheduling','rescheduleMode',modes,'',refresh);
      if(a.rescheduleMode){
        num(r,'Retry after (min)','rescheduleIntervalMinutes',10);
        num(r,'Time window (min)','rescheduleWindowMinutes',120);
      }
    }
    function actions(key,singular,label){
      const items=a[key]??a[singular]??[];
      const array=Array.isArray(items)?items:[items];
      const box=section(label);
      const update=()=>{a[key]=array;delete a[singular];refresh();};
      array.forEach((item,k)=>{
        row(box,actionLabel(item),'Edit or remove',()=>actionEditor(item,(replacement)=>{
          if(replacement)array[k]=replacement;else array.splice(k,1);
          update();
        },refresh));
        if(array.length>1){
          const move=el('div',box,null,'row');
          if(k)button(move,'Move up',()=>{array.splice(k-1,0,array.splice(k,1)[0]);update();});
          if(k<array.length-1)button(move,'Move down',()=>{array.splice(k+1,0,array.splice(k,1)[0]);update();});
        }
      });
      row(box,'Add an action','Built-in action or shortcut',()=>actionEditor(null,x=>{array.push(x);update();},refresh),'+');
    }
    actions('shortcutsOnTrigger','shortcutOnTrigger','When the alarm rings');
    if(a.qrEnabled??!!a.qrCodeID)actions('qrShortcutsOnScan','qrShortcutOnScan','After scanning');
    button(page,'Review Changes',()=>{
      if(a.offsetMin==='')throw Error('Enter a number of minutes.');
      if(a.qrEnabled && !a.qrSoundPath)a.qrSoundPath='marimba.mp3';
      if(a.taskLoopEnabled && a.taskLoopMin==null)a.taskLoopMin=30;
      if(a.locations && !a.locations.every(x=>Array.isArray(x) && x.length>=2 && x.length<=3 &&
        x.every(Number.isFinite) && Math.abs(x[0])<=90 && Math.abs(x[1])<=180 &&
        (x.length<3 || (x[2]>=1 && x[2]<=500))))throw Error('Check the location coordinates and radius.');
      validateAlarm(a);
      confirmEdit(index,a,refresh);
    },'primary');
    if(existing)button(page,'Remove Alarm',()=>confirmEdit(index,null,refresh),'danger');
    button(page,'Cancel',detail,'back');
  }
  const lines=t=>t.split('\n').map(s=>s.trim()).filter(Boolean);
  const csv=t=>t.split(',').map(s=>s.trim()).filter(Boolean);
  const kinds={notification:'Notification',timer:'Timer',focus:'Focus',display:'Display',open:'Open',
    openhabits_reminder:'OpenHabits reminder',audio:'Audio',cue:'Sound or vibration',custom:'Run Shortcut'};
  function payload(entry){
    if(entry && [RECEIVER,LEGACY].includes(entry.name) && entry.input?.length===1) {
      try{
        const p=JSON.parse(entry.input[0]);
        if(Object.hasOwn(kinds,p.action) && p.action!=='custom')return p;
      }catch(_){}
    }
  }
  function actionLabel(item){
    const p=payload(item);
    return p?kinds[p.action]+(p.message?' · '+p.message:p.operation?' · '+p.operation.replace(/_/g,' '):''):item.name;
  }
  function actionEditor(original,done,back){
    const entry=copy(original||{name:'',input:[]});
    const initial=payload(entry);
    let p=initial||{action:'custom'};
    function form(){
      head('Alarm Action','Edit Alarm',back);
      const box=section();
      field(box,'Action',p.action,v=>{p={action:v};form();},Object.entries(kinds));
      function input(label,k,def,type='text',redraw=false){
        if(p[k]==null)p[k]=def;
        field(box,label,p[k],v=>p[k]=v,type,redraw?form:null);
      }
      const onOff=()=>input('State','state','on',['on','off']);
      const operation=options=>input('Operation','operation',options[0],options,true);
      switch(p.action){
        case 'custom':{
          field(box,'Shortcut name',entry.name,v=>entry.name=v);
          field(box,'Input',(Array.isArray(entry.input)?entry.input:[entry.input||'']).join('\n'),v=>entry.input=lines(v),'area');
          tip('One input per line. Leave blank to run without input.');
          break;
        }
        case 'notification':case 'openhabits_reminder':
          if(p.action==='notification'){
            input('Title','title','');input('Message','message','','area');
          }else field(box,'Metric IDs',(p.metricIDs||[]).join(', '),v=>p.metricIDs=csv(v));
          input('Delivery','mode','show',['show','speak','both'],true);
          if(p.mode!=='show')input('Speech volume (%)','speechVolume',50,'number');
          break;
        case 'timer':operation(['start','cancel']);if(p.operation==='start')input('Minutes','minutes',15,'number');break;
        case 'focus':input('Focus name','name','');onOff();break;
        case 'display':
          operation(['color_filters','brightness','appearance']);
          if(p.operation==='color_filters')onOff();
          if(p.operation==='appearance')input('Mode','mode','dark',['dark','light']);
          if(p.operation==='brightness')input('Brightness (%)','percent',50,'number');
          break;
        case 'open':
          operation(['app','url','home_screen','lock_screen']);
          if(p.operation==='app')input('App name','appName','');
          if(p.operation==='url')input('URL','url','');
          break;
        case 'audio':
          operation(['volume','silent_mode']);
          if(p.operation==='volume')input('Volume (%)','percent',50,'number');else onOff();
          break;
        case 'cue':operation(['haptic','sound']);if(p.operation==='sound')input('Sound file','file','marimba.mp3');break;
      }
      button(page,'Done',()=>{
        if(p.action==='custom'){
          if(!entry.name.trim())throw Error('Enter the shortcut name.');
          done({...entry,name:entry.name.trim()});return;
        }
        if((p.action==='notification'&&!p.message?.trim())||(p.action==='focus'&&!p.name?.trim())||
            (p.action==='openhabits_reminder'&&!p.metricIDs?.length)||
            (p.operation==='sound'&&!p.file?.trim())||(p.operation==='url'&&!p.url?.trim())||
            (p.operation==='app'&&!p.appName?.trim())||(p.operation==='start'&&!(p.minutes>0)))
          throw Error('Fill in the required action details.');
        for(const k of ['speechVolume','percent'])if(p[k]!=null && (p[k]==='' || p[k]<0||p[k]>100))throw Error('Enter a percentage from 0 to 100.');
        done({...entry,name:RECEIVER,input:[JSON.stringify(p)]});
      },'primary');
      if(original)button(page,'Remove Action',()=>done(null),'danger');
    }
    form();
  }
  function confirmEdit(index,a,back){
    const e=data.event, before=e.alarms[index];
    head('Review Changes','Edit Alarm',back,e.title+' · '+time(e));
    const card=section(a?(before?'Edit alarm':'New alarm'):'Remove alarm');
    if(before)row(card,before.alarmName,'Before  ·  '+when(before));
    if(a)row(card,a.alarmName,'After  ·  '+when(a));
    if(!a)tip('Only the selected alarm will be removed. The calendar event will remain.');
    if(a && before && JSON.stringify(a)===JSON.stringify(before)){tip('No changes to save.');return;}
    if(e.guests)tip('This event has attendees. Calendar may send an update.');
    const submit=scope=>send({op:'save',index,alarm:a,scope},'Checking the event and saving…');
    button(page,'This Event Only',()=>submit('this'),'primary');
    if(data.series.changed){
      tip('A later event has a different time or different notes. Only this date can be edited here.');
    }else if(data.series.similar){
      tip('For a recurring event, the option below replaces Notes on this date and all later occurrences. Earlier dates stay the same.');
      button(page,'This and Future Events',()=>submit('future'),'secondary');
    }else tip('No other matching dates were found nearby.');
    button(page,'Cancel',detail,'back');
  }
  if(data.page==='events')list();
  else if(data.page==='event' && Number.isInteger(data.directIndex))edit(data.directIndex,copy(data.event.alarms[data.directIndex]));
  else if(data.page==='event')detail();
  else if(data.page==='settings')prefs();
  else home();
}

async function present(){
  const web=new WebView();
  await web.loadHTML(pageHTML);
  let closed, data={page:'home'}, refs=[], selected, prefs;
  const client='const RECEIVER='+JSON.stringify(RECEIVER)+',LEGACY='+JSON.stringify(LEGACY)+';'+validateAlarm.toString()+'\n';
  for(;;){
    data.status=quietStatus();
    const err=localJSON('calendar-alarms-last-error-v1.json');
    data.errorLog=err?.error?String(err.error).slice(0,320):'';
    let msg;
    try {
      const js='(()=>{'+client+'('+draw.toString()+')(JSON.parse('+JSON.stringify(JSON.stringify(data))+'));})()';
      const picked=web.evaluateJavaScript(js,true);
      if(!closed) closed=web.present(false).then(()=>null);
      const raw=await Promise.race([picked,closed]);
      if(!raw)return;
      msg=JSON.parse(raw);
    } catch(e){
      if(/web view was terminated|web content process terminated/i.test(String(e)))return;
      throw e;
    }
    data.error='';
    try{
      switch(msg.op){
        case 'home':data={page:'home'};break;
        case 'events':{
          const result=await eventsFor(msg);
          refs=result.refs;
          data={page:'events',list:result.list,day:msg.day,all:msg.all,query:msg.query,today:dateKey(new Date())};
          break;
        }
        case 'upcoming':{
          const alarm=data.status.upcoming[msg.index];
          if(!alarm)throw Error('The schedule changed. Sync Alarms to refresh it.');
          const day=dateKey(new Date(alarm.start));
          const result=await eventsFor({day,all:true});
          const matches=result.refs.filter(s=>Date.parse(s.start)===alarm.start && Date.parse(s.end)===alarm.end &&
            s.title===alarm.title && s.calendarID===alarm.calendarID);
          if(matches.length!==1)throw Error('This event changed. Sync Alarms and choose it again.');
          const s=matches[0], event=await target(s), {notes,...fields}=s, alarms=readBlock(notes).alarms;
          const i=alarms.findIndex(a=>{
            const m=/^([-+]?\d+)\s*([mhd]?)$/i.exec(String(a.offsetMin??0).trim());
            const time=Date.parse(a.reference==='end'?s.end:s.start);
            return a.alarmName===alarm.name && m && Math.floor(time/60000)+Number(m[1])*({d:1440,h:60}[m[2].toLowerCase()]||1)===alarm.original/60000;
          });
          if(i<0)throw Error('The alarm changed. Sync Alarms to refresh it.');
          selected=s;
          data={page:'event',day,all:false,tones:tones(),series:await seriesInfo(s),directIndex:i,
            event:{...fields,alarms,guests:!!event.attendees?.length}};
          break;
        }
        case 'event':{
          const s=refs[msg.id];
          const e=await target(s);
          selected=s;
          const {notes,...fields}=s;
          data={page:'event',day:data.day,all:data.all,query:msg.query,tones:tones(),series:await seriesInfo(s),
            event:{...fields,alarms:readBlock(notes).alarms,guests:!!e.attendees?.length}};
          break;
        }
        case 'save':{
          if(data.page!=='event' || !selected)throw Error('Reopen this event.');
          data=await performEdit(selected,msg);
          selected=null;
          break;
        }
        case 'settings':{
          const next=await preferences();prefs=next.prefs;
          data={page:'settings',...next};break;
        }
        case 'preferences':
          if(data.page!=='settings')throw Error('Reopen Settings.');
          saveSettings(prefs,msg.next);
          data={page:'home',notice:'Settings saved.'};
          data.notice+=' '+await sync();break;
        case 'sync':data={page:'home',notice:await sync()};break;
        case 'wake':await call('CA Wake Times'); data={page:'home'};break;
        case 'calendar':Safari.open('calshow:');break;
        case 'editor':Safari.open('https://copperpanman.github.io/Calendar-Alarms-for-iOS/');break;
      }
    } catch(e){data.error=e.message||String(e);}
  }
}
async function launch(){
  const request=String(args.shortcutParameter||'').trim();
  if(request){
    try { Script.setShortcutOutput(await bridge(request)); }
    catch(e){Script.setShortcutOutput({ok:'stop',message:e.message||String(e)});}
  }else if(config.runsInApp){
    await present();
  }else{
    Script.setShortcutOutput({ok:'stop',message:'Open Calendar Alarms without input.'});
  }
  Script.complete();
}
await launch();
