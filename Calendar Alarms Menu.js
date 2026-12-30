// Variables used by Scriptable.
// icon-color: blue; icon-glyph: calendar-alt;
// A local two-view agenda. Apple's event card edits the event itself.
// Alarm Notes use the reviewed, single-use Shortcuts bridge below.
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
// Read a small sliding window once per visit. Only include spillover events
// when an offset places a ring in the window. Never send raw Notes to the list.
function dayDate(key) {
  const d=new Date(key+'T12:00:00');
  if(!Number.isFinite(+d) || dateKey(d)!==key)throw Error('Choose a valid date.');
  return d;
}
function plannedTime(s,a) {
  const offset=String(a.offsetMin??0).trim();
  const m=offset.match(/^([+-]?\d+)([hdm])$/i);
  const n=m ? Number(m[1])*({h:60,d:1440,m:1}[m[2].toLowerCase()]) : Math.trunc(Number(offset));
  const reference=String(a.reference||'start').trim().toLowerCase();
  const base=Date.parse(reference==='end'?s.end:s.start);
  return (Math.floor(base/60000)+(Math.abs(n)<=10080?n:0))*60000;
}
function sleepForPicker(events,now) {
  // CA Wake Times has no event parameter. Only offer it on its one target.
  const matches=events.filter(e=>e.title==='Sleep' && +e.startDate>=now-10*3600000 && +e.startDate<=now+14*3600000);
  return matches.length===1 && +matches[0].endDate>now && !matches[0].isAllDay ? matches[0] : null;
}
async function eventsFor(view={},now=new Date()) {
  const today=dateKey(now), day=dayDate(view.day||today);
  const first=midnight(day,-2),limit=midnight(day,14);
  const padding=7*86400000;
  const prefs=settings(), excluded=prefs.disabledCalendars.map(n=>n.trim());
  const events=(await CalendarEvent.between(new Date(+first-padding),new Date(+limit+padding)))
    .filter(e=>!excluded.includes(e.calendar.title)).sort((a,b)=>a.startDate-b.startDate);
  const picker=sleepForPicker(events,+now);
  const sleep=prefs.skipAlarmsDuringSleep?events.filter(e=>e.title==='Sleep' && e.endDate>e.startDate):[];
  const refs=[],list=[];
  const status=quietStatus();
  const synced=status.issue || status.stale ? [] : status.upcoming;
  for(const e of events){
    const s=stamp(e);
    let alarms=[],issue='';
    try { if(s.notes.includes('[') || s.notes.includes('alarmName')) alarms=readBlock(s.notes).alarms; }
    catch(error) {issue=error.message;}
    if(!e.calendar.allowsContentModifications)issue='Read-only calendar';
    else if(!s.title.trim())issue='Give this event a title in Calendar first.';
    const times=alarms.map((a,index)=>{
      const at=plannedTime(s,a);
      // A confirmed follow-up can land on a different day. Leave the
      // configured time in Events and only move its row in Alarms.
      const slot=synced.find(x=>x.original===at && x.name===a.alarmName && x.title===s.title &&
        x.calendarID===s.calendarID && x.start===+e.startDate && x.end===+e.endDate);
      return {alarmName:a.alarmName,index,at,scheduled:slot?.at,off:String(a.status||'ON').trim().toUpperCase()==='OFF',
        silent:a.silenceAlarm===true && !a.qrCodeID,
        skipped:sleep.some(b=>e!==b && +b.startDate<at && at<+b.endDate)};
    }).sort((a,b)=>a.at-b.at||a.index-b.index);
    const inRange=e.startDate>=first && e.startDate<limit;
    if(!inRange && !times.some(a=>(a.at>=first && a.at<limit)||(a.scheduled>=first && a.scheduled<limit)))continue;
    list.push({id:refs.length,title:s.title||'Untitled',start:s.start,end:s.end,allDay:s.allDay,calendar:s.calendar,
      issue,alarms:times,wake:e===picker&&!issue});
    refs.push(s);
  }
  return {refs,window:{first:dateKey(first),limit:dateKey(limit),today,list}};
}

// Calendar's own UI is the sole writer of event details. Check the identifier,
// calendar, and occurrence before opening it and again on the returned object.
async function nativeTarget(s) {
  if(!s.id || !s.calendarID)throw Error('Reopen this event in Calendar.');
  const start=Date.parse(s.start);
  const hits=(await CalendarEvent.between(new Date(start-1000),new Date(start+1000)))
    .filter(e=>e.identifier===s.id && e.calendar.identifier===s.calendarID && +e.startDate===start);
  if(hits.length!==1 || !sameIdentity(s,stamp(hits[0])) || stamp(hits[0]).notes!==s.notes)
    throw Error('The event changed or has not synced. Check Calendar before trying again.');
  if(!hits[0].calendar.allowsContentModifications || settings().disabledCalendars.some(n=>n.trim()===s.calendar))
    throw Error('This calendar is read-only or ignored in Settings.');
  return hits[0];
}
function draftTime(day,now=new Date()) {
  const start=dayDate(day);
  start.setHours(10,0,0,0);
  if(dateKey(now)===day && start<=now){
    const next=new Date((Math.floor(+now/1800000)+1)*1800000);
    if(dateKey(next)===day)return next;
    start.setHours(23,59);
  }
  return start;
}
async function nativeCard(day,s,blank=false) {
  let saved, source;
  try{
    if(s)source=await nativeTarget(s);
    else if(!blank){
      source=new CalendarEvent();
      source.calendar=await Calendar.defaultForEvents();
      source.title='';
      source.isAllDay=false;
      source.startDate=draftTime(day);
      source.endDate=new Date(+source.startDate+1800000);
    }
    saved=source?await source.presentEdit():await CalendarEvent.presentCreate();
  }catch(e){
    if(!/cancell?ed|dismissed/i.test(String(e)))throw e;
  }
  if(!saved?.identifier || !saved?.calendar?.identifier || !saved.startDate){
    if(s){
      try {await nativeTarget(s);}
      catch(_){return {error:'Calendar did not return this event. Check Calendar and sync before trying again.',resync:true};}
    }
    return {};
  }
  const result=stamp(saved);
  try{await nativeTarget(result);}
  catch(e){return {error:'Calendar returned an event. '+e.message,resync:!!s};}
  if(s && result.notes!==s.notes && s.notes.includes('alarmName'))
    return {saved:result,error:'Calendar changed the alarm notes. Review them in Calendar before syncing.'};
  return {saved:result};
}
async function alarmEditor(s,index) {
  const e=await target(s),{notes,...fields}=s,alarms=readBlock(notes).alarms;
  if(index===null)index=alarms.length;
  if(!Number.isInteger(index)||index<0||index>alarms.length)throw Error('Choose an alarm again.');
  return {page:'event',index,tones:tones(),series:await seriesInfo(s),
    event:{...fields,alarms,guests:!!e.attendees?.length}};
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
:root{color-scheme:light dark;--bg:#f2f4f8;--paper:#fff;--ink:#141e2e;--sub:#526277;--hair:#dce3ed;--accent:#0A4C91;--pale:#e2efff;--nest:#f4f7fb;--red:#b43736}
@media(prefers-color-scheme:dark){:root{--bg:#0e141e;--paper:#192434;--ink:#f5f8ff;--sub:#aabbd1;--hair:#303e52;--accent:#88bfff;--pale:#193653;--nest:#111d2d;--red:#ff948e}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:var(--bg);color:var(--ink);font:17px -apple-system,BlinkMacSystemFont,sans-serif;line-height:1.35}
:root{--top:max(72px,calc(env(safe-area-inset-top,0px) + 12px))}
html{scroll-padding-top:var(--top)}
body::before{content:"";position:fixed;inset:0 0 auto;height:var(--top);background:var(--bg);z-index:10}
main{max-width:650px;margin:0 auto;padding:var(--top) 16px calc(36px + env(safe-area-inset-bottom))}
h1{font-size:30px;letter-spacing:-1px;line-height:1.1;margin:8px 0 6px;overflow-wrap:anywhere}
h2{font-size:18px;letter-spacing:-.35px;margin:22px 3px 9px}small,p{font-size:14px;color:var(--sub);margin:5px 2px 10px;display:block;overflow-wrap:anywhere}
section{background:var(--paper);margin:0 0 12px;border-radius:17px;overflow:hidden}
button,input,textarea,select{color:inherit;min-width:0;max-width:100%;font:inherit;accent-color:var(--accent)}
button{background:transparent;border:0;text-align:left;cursor:pointer;padding:0;min-height:44px;touch-action:manipulation}
button:active{opacity:.65}button:disabled{opacity:.52}.back{color:var(--accent);font-weight:570;margin-bottom:4px;display:block}
.row{display:flex;width:100%;gap:12px;min-height:54px;padding:13px 15px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
.row+.row{border-top:1px solid var(--hair)}.row span{flex:1;min-width:0}.row b{display:block;font-weight:550}.row small{margin:3px 0 0;line-height:1.3}
.row i{color:var(--accent);font-style:normal;font-weight:600;font-size:24px}.ico{flex:0 0 38px!important;border-radius:12px;background:var(--pale);color:var(--accent);text-align:center;font-size:24px;line-height:38px}
.primary,.secondary,.danger{display:block;text-align:center;min-height:49px;font-weight:600;border-radius:14px;width:100%;margin:10px 0;background:var(--pale);color:var(--accent);padding:11px}
.primary{background:var(--accent);color:var(--paper)}.danger{color:var(--red);background:var(--paper)}
input,textarea,select{background:var(--bg);border:0;border-radius:9px;min-height:39px;padding:7px 9px;width:100%;font-size:16px}
input[type=checkbox]{appearance:none;-webkit-appearance:none;background:var(--hair);border-radius:18px;width:50px;height:30px;min-height:30px;margin:0;position:relative;padding:0}
input[type=checkbox]:before{content:"";position:absolute;width:26px;height:26px;left:2px;top:2px;background:white;border-radius:50%;box-shadow:0 1px 5px #0003}
input:checked{background:#0A4C91}input:checked:before{left:22px}
label.row{gap:6px;justify-content:space-between}label.row span{font-size:16px;min-width:115px}.row select,.row input[type=number],.row input[type=date]{width:auto;max-width:56%}textarea{min-height:78px;resize:vertical}
.note{border-radius:12px;padding:13px 14px;background:var(--pale);color:var(--accent);font-size:15px;white-space:pre-wrap;margin:12px 0}
.warn{color:var(--red);background:var(--paper)}.stamp{color:var(--accent);font-size:14px;font-weight:550;margin:4px 2px 18px}
.mast,.sync,.bar,.event-head,.tools,.turn{display:flex;align-items:center}
.mast{gap:0}.mast h1{flex:1;min-width:0;font-size:clamp(23px,6.8vw,30px);letter-spacing:-.85px}
.glyph{color:var(--accent);width:44px;flex:none;display:grid;place-items:center;border-radius:50%}
.glyph svg,.sync svg,.foot svg{width:22px;height:22px;vertical-align:middle;flex:none}
.sync{justify-content:space-between;font-size:14px;margin:0 1px 8px;color:var(--sub);gap:8px}
.sync button{color:var(--accent);font-weight:600;white-space:nowrap;display:flex;align-items:center;gap:6px;padding:0 6px}
.sync button svg{width:16px;height:16px}.sync .issue{white-space:normal;text-align:left;color:var(--red);padding:0}
.updated{color:var(--accent);font-weight:560}
.pills{background:var(--hair);border-radius:13px;padding:3px;display:flex}
.pills button{flex:1;font-size:16px;text-align:center;font-weight:580;border-radius:10px;min-height:40px;color:var(--sub)}
.pills button[aria-pressed=true]{color:var(--accent);background:var(--paper);box-shadow:0 1px 4px #0002}
.bar{margin:7px 0 5px;justify-content:center}.bar .center{flex:1;text-align:center;font-weight:620;letter-spacing:-.4px}
.bar .arrow{min-width:44px;font-size:29px;color:var(--accent);text-align:center}
.bar .center:after{content:"";display:inline-block;margin:0 0 4px 10px;width:7px;height:7px;border:solid var(--accent);border-width:0 2px 2px 0;transform:rotate(45deg)}
.date-options{box-shadow:0 8px 24px #14245410}.date-options .row{min-height:46px}
.choice{position:relative}.choice input{position:absolute;inset:0;opacity:0;max-width:100%!important;width:100%!important;height:100%}
.tools{gap:12px;margin:0 0 10px}.tools button,.turn button{color:var(--accent);font-size:15px;font-weight:580}
.tools input{background:var(--paper);flex:1;height:43px;padding-left:13px}
.turn{justify-content:space-between;gap:9px}.turn small{margin:6px 0}
.shelf{padding-bottom:73px}.empty{padding:22px 19px;text-align:center}.empty h2{margin:0 0 10px;font-size:21px}
.empty p{line-height:1.5;max-width:340px;margin:0 auto 12px}
.foot{position:fixed;bottom:0;left:0;right:0;background:linear-gradient(to bottom,transparent,var(--bg) 19px);
 padding:18px 16px calc(12px + env(safe-area-inset-bottom,0px));z-index:1;pointer-events:none}
.foot .primary{margin:0 auto;max-width:618px;pointer-events:auto;display:flex;align-items:center;justify-content:center;gap:7px}
.day-label{margin-top:17px}.earlier,.more,.wake{width:100%;font-weight:560;font-size:15px;color:var(--accent);padding:8px 12px}
.earlier{color:var(--sub);padding-left:3px;margin:0 0 2px}.earlier:after,.more:after{content:"⌄";margin-left:7px}
[aria-expanded=true].earlier:after,[aria-expanded=true].more:after{content:"⌃"}
.ring{display:grid;grid-template-columns:5.25em minmax(0,1fr) 10px;align-items:center;gap:10px;width:100%;padding:14px 15px;min-height:65px}
.ring + .ring{border-top:1px solid var(--hair)}.ring .when{font-variant-numeric:tabular-nums;letter-spacing:-.7px;white-space:nowrap;font-weight:600;font-size:21px}
.when em{font-size:12px;font-weight:600;letter-spacing:0;font-style:normal}
.ring strong{font-size:16px;overflow-wrap:anywhere;font-weight:560;display:block}
.ring small{font-size:13px;line-height:1.32;margin:3px 0 0}
.ring i{color:var(--sub);font-size:22px;font-style:normal}
.ring.next{background:var(--pale);box-shadow:inset 4px 0 var(--accent)}
.next .when,.next small{color:var(--accent)}.next small{font-weight:600}
.ring.muted{color:var(--sub)}.ring:disabled{opacity:1}
.event-head{gap:4px;padding:5px 7px 5px 15px;min-height:62px}
.event-name{flex:1;min-width:0;overflow-wrap:anywhere;padding:8px 0}
.event-name strong{font-weight:640;font-size:18px;letter-spacing:-.35px}
.event-name small{font-size:13px;margin:3px 0 0}.plus{font-size:24px}
.plus span{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:var(--pale);line-height:1}
.children{margin:0 9px 9px 23px;border-radius:12px;background:var(--nest);overflow:hidden}
.children .ring{padding:11px 11px;min-height:54px;grid-template-columns:4.65em minmax(0,1fr) 9px;gap:9px}
.children .when{font-size:17px;letter-spacing:-.45px}.children strong{font-size:15px}
.wake{padding-left:17px;border-top:1px solid var(--hair)}
.section-focus{box-shadow:0 0 0 2px var(--accent)}
.parent{margin-top:15px}.event-notice{margin:0 13px 12px;color:var(--sub)}
@media(max-width:360px){main{padding-left:11px;padding-right:11px}.ring{gap:6px;padding:13px 10px;grid-template-columns:4.8em minmax(0,1fr) 9px}.ring .when{font-size:18px}.children{margin-left:13px}.children .when{font-size:16px}}

#msg:empty{display:none}#msg{position:sticky;top:var(--top);z-index:2;box-shadow:0 2px 15px #0002}
.row button{color:var(--accent);font-size:15px} [hidden]{display:none!important}.dim{color:var(--sub)}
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
  const send=(payload,label='')=>{
    if(sent)return;
    sent=true;if(label)toast(label);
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
  const dayKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const shift=(day,n)=>{const d=new Date(day+'T12:00:00');d.setDate(d.getDate()+n);return dayKey(d);};
  const local=ms=>dayKey(new Date(ms));
  const today=()=>local(Date.now());
  const labelDay=day=>day===today()?'Today':day===shift(today(),1)?'Tomorrow':
    day===shift(today(),-1)?'Yesterday':date(day+'T12:00:00');
  const symbols={
    find:'M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
    settings:'M10 2h4l.6 2.5 1.8.8 2.2-1.4 2.6 2.8-1.4 2.1.7 1.6L23 11v3l-2.5.6-.8 1.8 1.3 2-2.7 2.5-2.2-1.3-1.6.7L14 23h-4l-.6-2.7-1.7-.7-2.1 1.3L3 18.4l1.3-2-.8-1.8L1 14v-3l2.5-.6.7-1.7L3 6.6l2.6-2.7 2.1 1.4 1.7-.8Z M16 12.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    sync:'M21 4v6h-6M3 20v-6h6M4 9a8.5 8.5 0 0 1 14-3l3 4M3 14l3 4a8.5 8.5 0 0 0 14-3',
    plus:'M12 5v14M5 12h14'
  };
  function icon(b,key,label){
    // Static icons only. All Calendar strings go through textContent.
    b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+symbols[key]+'"/></svg>';
    b.setAttribute('aria-label',label);
    return b;
  }
  function home(){
    const range=data.agenda,nav=data.nav;
    const browse=(op,extra={},label='')=>send({op,nav:{...nav,y:window.scrollY},...extra},label);
    function move(change) {
      Object.assign(nav,{y:0,focus:null},change);
      const key=nav.day||today();
      if(!range || key<range.first || key>=range.limit ||
        (!nav.day && shift(today(),14)>range.limit) || (key===today() && shift(key,1)>=range.limit)){
        send({op:'browse',nav},'');
      }else home();
    }
    reset();
    const mast=el('div',page,null,'mast');
    el('h1',mast,'Calendar Alarms');
    icon(button(mast,null,()=>{move({search:!nav.search,query:''});},'glyph'),'find','Search');
    icon(button(mast,null,()=>browse('settings'),'glyph'),'settings','Settings');
    const bar=el('div',page,null,'sync');
    const notice=data.notice;
    if(stamp.issue) {
      button(bar,'Sync incomplete ›',()=>browse('settings',{help:true}),'issue');
    }else{
      const info=el('span',bar,notice||last,notice?'updated':'');
      info.setAttribute('role','status');
      if(notice)setTimeout(()=>{info.textContent=last;info.className='';},5000);
    }
    const syncBtn=icon(button(bar,null,()=>browse('sync',{},'Syncing alarms…')),'sync','Sync Alarms');
    el('span',syncBtn,(stamp.issue?'Try again':'Sync'));
    if(data.error || stamp.issue)el('div',page,data.error||stamp.issue,'note warn');
    if(notice && (data.error||stamp.issue))el('div',page,notice,'note');
    if(stamp.stale && stamp.last && !stamp.issue)tip('Sync to check the current Clock schedule.');
    if(data.fallback)button(page,'Open a blank event card',()=>browse('blank'),'secondary');
    if(!range){
      button(page,'Reload Calendar',()=>send({op:'browse',nav},''),'secondary');
      return;
    }
    const tabs=el('div',page,null,'pills');
    for(const [tab,name] of [['alarms','Alarms'],['events','Events']]){
      const b=button(tabs,name,()=>move({tab,picking:false,origin:null}));
      b.setAttribute('aria-pressed',String(nav.tab===tab));
    }
    const key=nav.day || today(), isEvents=nav.tab==='events';
    const one=!!nav.day, inc=n=>move({day:shift(key,n),origin:null});
    const dates=el('div',page,null,'bar');
    if(one)button(dates,'‹',()=>inc(-1),'arrow').setAttribute('aria-label','Previous day');
    const caption=key===today()?'Today, '+new Date(key+'T12:00:00').toLocaleDateString([],{month:'short',day:'numeric'}):date(key+'T12:00:00');
    const center=button(dates,one?caption:'Next 14 Days',()=>{
      options.hidden=!options.hidden;
      center.setAttribute('aria-expanded',String(!options.hidden));
    },'center');
    center.setAttribute('aria-expanded','false');
    if(one)button(dates,'›',()=>inc(1),'arrow').setAttribute('aria-label','Next day');
    const options=el('section',page,null,'date-options');options.hidden=true;
    const choose=day=>move({day,origin:null});
    row(options,'Today','',()=>choose(today()));
    row(options,'Next 14 Days','',()=>choose(''));
    const choice=el('label',options,null,'row choice');
    el('span',choice,'Choose Date');el('i',choice,'›');
    const picker=el('input',choice);picker.type='date';picker.value=key;
    picker.setAttribute('aria-label','Choose Date');
    picker.onchange=()=>{if(picker.value)choose(picker.value);};
    if(nav.search){
      const tools=el('div',page,null,'tools');
      const input=el('input',tools);input.type='search';input.value=nav.query;
      input.placeholder='Search events and alarms';
      input.setAttribute('aria-label',input.placeholder);
      input.oninput=()=>{nav.query=input.value;nav.focus=null;paint();};
      button(tools,'Cancel',()=>move({search:false,query:''}));
      if(nav.y===0 && !nav.query)input.focus?.();
    }
    if(nav.picking || nav.origin){
      const line=el('div',page,null,'turn');
      if(nav.origin)button(line,'‹ Back',()=>move({...nav.origin,origin:null}));
      else{
        el('small',line,'Tap ＋ beside an event to add an alarm.');
        button(line,'Cancel',()=>move({tab:'alarms',picking:false}));
      }
    }
    const container=el('div',page,null,'shelf');
    const newEvent=()=>browse('new');
    const add=()=>move({tab:'events',picking:true,query:'',search:false});
    const foot=el('div',page,null,'foot');
    const action=isEvents?'New Event':'Add Alarm';
    el('span',icon(button(foot,null,isEvents?newEvent:add,'primary'),'plus',action),action);
    const matches=(q,...fields)=>!q || fields.some(t=>String(t).toLowerCase().includes(q));
    function disclosure(parent,k,collapsed,expanded,initial,cls){
      const open=nav.open[k]??initial;
      const b=button(parent,open?expanded:collapsed,()=>{
        nav.open[k]=!open;paint();
      },cls);
      b.setAttribute('aria-expanded',String(open));
      return open;
    }
    function alarmLine(group,e,a,child,next=false) {
      const extra=[];
      if(!child){
        const suffix=local(a.at)===local(e.start)?'':' ('+new Date(e.start).toLocaleDateString([],{month:'short',day:'numeric'})+')';
        extra.push(e.title+suffix);
      }
      if(child && local(a.at)!==local(e.start)){
        const day=local(a.at);
        const relative=day===shift(local(e.start),-1)?'Previous day':
          day===shift(local(e.start),1)?'Next day':labelDay(day);
        extra.push(relative);
      }
      if(a.followUp)extra.push('Follow-up');
      if(a.off)extra.push('Off');
      else if(a.skipped)extra.push('Skipped during Sleep');
      else if(a.silent)extra.push('Silent');
      if(next)extra.unshift('Next alarm');
      if(e.issue)extra.push(e.issue);
      const b=button(group,null,()=>browse('alarm',{id:e.id,index:a.index}),
        'ring'+(next?' next':'')+(a.off||a.skipped?' muted':''));
      const when=el('span',b,null,'when');
      const parts=clock(a.at).match(/^(.+?)\s*(AM|PM)$/i);
      if(parts){el('span',when,parts[1]);el('em',when,' '+parts[2]);}
      else when.textContent=clock(a.at);
      const label=el('span',b);
      el('strong',label,a.alarmName);
      if(extra.length)el('small',label,extra.join(' · '));
      if(e.issue)b.disabled=true;
      else el('i',b,'›');
    }
    function eventCard(e,q) {
      const focus=nav.focus===e.id;
      const box=el('section',container,null,focus?'section-focus':'');
      const top=el('div',box,null,'event-head');
      const title=e.issue?el('div',top,null,'event-name'):
        button(top,null,()=>browse('native',{id:e.id}),'event-name');
      el('strong',title,e.title);
      const end=local(e.end)===local(e.start)?'':date(e.end)+' ';
      el('small',title,(e.allDay?'All day':clock(e.start)+' – '+end+clock(e.end))+' · '+e.calendar);
      if(!e.issue){
        const plus=button(top,null,()=>browse('alarm',{id:e.id,index:null}),'glyph plus');
        el('span',plus,'＋');plus.setAttribute('aria-label','Add alarm to '+e.title);
      }else el('small',box,e.issue,'event-notice');
      const count=e.alarms.length;
      if(count){
        const group=el('div',box,null,'children');
        const k=JSON.stringify([e.start,e.calendar,e.title]);
        const compact=!one&&!q&&!focus, limit=compact?0:3;
        const open=!!q || (nav.open[k]??focus);
        for(const a of e.alarms.slice(0,open?count:limit))alarmLine(group,e,a,true);
        if(!q && count>limit) {
          const n=count-limit;
          disclosure(group,k,(compact?'':'Show ')+n+(compact?'':' more')+(n===1?' alarm':' alarms'),
            compact?'Hide alarms':'Show fewer',focus,'more');
        }
      }
      if(e.wake)button(box,'Change Wake Time',()=>browse('wake',{id:e.id},'Opening CA Wake Times…'),'wake');
      if(focus && nav.y===0)focused=box;
    }
    function heading(day){el('h2',container,labelDay(day),'day-label');}
    let focused;
    function paint(){
      container.replaceChildren();
      const q=nav.query.trim().toLowerCase(), through=shift(key,one?1:14);
      const rows=range.list;
      let found=false, prev='';
      if(isEvents){
        for(const e of rows){
          const day=local(e.start);
          if(day<key||day>=through || !matches(q,e.title,e.calendar,...e.alarms.map(a=>a.alarmName)))continue;
          if(!one && day!==prev)heading(day);
          eventCard(e,q);found=true;prev=day;
        }
      }else{
        const preview=one && key===today() && !q;
        const rings=[];
        const next=!stamp.issue && !stamp.stale && stamp.upcoming?.find(x=>x.at>Date.now());
        for(const e of rows){
          for(const source of e.alarms){
            const a=source.scheduled && source.scheduled!==source.at && !source.off && !source.skipped ?
              {...source,at:source.scheduled,followUp:true} : source;
            const day=local(a.at);
            if(day<key || (day>=through && !(preview && day===through && !a.off && !a.skipped)))continue;
            if(!matches(q,e.title,e.calendar,a.alarmName))continue;
            const highlight=next && !a.off && !a.skipped && !a.silent && next.at===a.at &&
              next.name===a.alarmName && next.start===Date.parse(e.start) && next.title===e.title && a.scheduled===next.at;
            rings.push({e,a,day,highlight});
          }
        }
        rings.sort((l,r)=>l.a.at-r.a.at);
        const earlier=rings.filter(r=>r.day===today() && r.a.at<Date.now());
        let group, count=0;
        if(earlier.length && !q){
          found=true;
          if(disclosure(container,'earlier','Earlier today ('+earlier.length+')','Earlier today ('+earlier.length+')',false,'earlier')){
            const box=el('section',container);
            earlier.forEach(r=>alarmLine(box,r.e,r.a,false));
          }
        }
        if(preview && rings.length && !rings.some(r=>r.day===key && r.a.at>=Date.now() && !r.a.off && !r.a.skipped))
          el('p',container,'No more alarms today.');
        for(const r of rings){
          if(!q && earlier.includes(r))continue;
          if(preview && r.day===through && ++count>3)break;
          if(r.day!==prev){
            if(!one || r.day!==key)heading(r.day);
            group=el('section',container);prev=r.day;
          }
          found=true;
          alarmLine(group,r.e,r.a,false,r.highlight);
        }
        if(count>3)button(container,'See all tomorrow',()=>inc(1),'back');
      }
      if(!found){
        const box=el('section',container,null,'empty');
        const first=!q&&!isEvents && key===today() && !rows.some(e=>e.alarms.length||e.issue);
        el('h2',box,q?'No matches':isEvents?'No events':first?'Create your first alarm':'No alarms');
        if(q)el('p',box,'Try a different search or date.');
        else if(!isEvents){
          el('p',box,first?'Connect an alarm to an event. Move the event and its alarms move with it.':'Choose a calendar event or create one on this date.');
          button(box,'Choose an Existing Event',add,'primary');
          button(box,'New Event',newEvent,'secondary');
          foot.hidden=true;
        }else el('p',box,'Create an event to add an alarm.');
      }
      if(found || isEvents || q)foot.hidden=false;
    }
    paint();
    if(focused)focused.scrollIntoView?.({block:'center'});
    else if(nav.y)window.scrollTo(0,nav.y);
    if(window.scrollY>110 && (data.error || notice)){
      toast(data.error||notice,!!data.error);
      if(!data.error)setTimeout(()=>{if(message.textContent===notice)toast();},4500);
    }
    data.notice='';
  }

  function help(){
    head('Troubleshooting','Settings',prefs);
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
  const current=copy(data.prefs||{});
  function prefs(){
    head('Settings','Calendar Alarms',goHome);
    const links=section();
    row(links,'Troubleshooting','Sync status and setup checks',help);
    row(links,'Setup Guide','',()=>send({op:'guide'}));
    row(links,'Online Alarm Editor','',()=>send({op:'editor'}));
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
  let original;
  function openAlarm(){
    const e=data.event,i=data.index;
    edit(i,i===e.alarms.length?{alarmName:e.title,status:'ON',reference:'start',offsetMin:0,
      qrEnabled:false,taskLoopEnabled:false,contextEnabled:false}:copy(e.alarms[i]));
  }
  function edit(index,a){
    const e=data.event, existing=index<e.alarms.length;
    if(!original)original=JSON.stringify(a);
    const refresh=()=>edit(index,a);
    head(existing?'Edit Alarm':'Add Alarm','Calendar Alarms',goHome);
    if(data.created)tip('Event saved. You can add an alarm now or leave it in Calendar without one.');
    const parent=section();
    parent.className='parent';
    row(parent,e.title,time(e),()=>{
      const changed=JSON.stringify(a)!==original;
      if(changed){
        if(parent.children.length>1)return;
        row(parent,'Discard changes and show event','',()=>send({op:'parent'}));
      }else send({op:'parent'});
    });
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
    button(page,'Cancel',goHome,'back');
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
    button(page,'Cancel',goHome,'back');
  }
  if(data.page==='event')openAlarm();
  else if(data.page==='settings')data.help?help():prefs();
  else home();
}

// Retain the Calendar objects' identifying fields on the Scriptable side.
// The WebView selects a row by its position in this particular snapshot.
function agendaController() {
  let view={page:'home'}, range=null, selected=null, prefs;
  let nav={day:dateKey(new Date()),tab:'alarms',query:'',open:{},y:0};
  async function home(result={},reload=false,focus=null) {
    selected=null;
    if(reload || !range || range.window.today!==dateKey(new Date())){
      range=null;
      try {range=await eventsFor(nav);}
      catch(e){result.error=[result.error,'Could not load Calendar. '+e.message].filter(Boolean).join(' ');}
    }
    if(reload)nav.focus=null;
    if(focus && range){
      const i=range.refs.findIndex(s=>sameIdentity(s,focus));
      if(i>=0)nav.focus=i;
    }
    view={...result,page:'home',nav,agenda:range?.window};
  }
  function pick(id){
    if(view.page!=='home' || !Number.isInteger(id) || !range?.refs[id] || range.window.list[id].issue)
      throw Error('Choose an editable event again.');
    return range.refs[id];
  }
  function showEvent(s,origin=null) {
    nav={day:dateKey(new Date(s.start)),tab:'events',query:'',open:{},y:0,origin};
  }
  async function editNative(msg){
    const old=msg.op==='native'?pick(msg.id):null;
    let result;
    try{result=await nativeCard(nav.day||dateKey(new Date()),old,msg.op==='blank');}
    catch(e){
      return home({error:String(e.message||e)+' Check Calendar before trying again.',fallback:msg.op==='new'},true);
    }
    const {saved,error,resync}=result;
    if(!saved){
      // Native cancellation and deletion can both return no object.
      return home({error},!!resync);
    }
    const moved=old && (old.start!==saved.start || old.calendarID!==saved.calendarID);
    if(!old || moved)showEvent(saved);
    if(old && sameIdentity(old,saved) && old.notes===saved.notes)return home({},true);
    if(error)return home({error},true,saved);
    if(!old){
      // Creation has already committed. Cancel in the alarm form must leave it alone.
      try{
        view=await alarmEditor(saved,null);
        selected=saved;
        range=null;
        view.created=true;
        return;
      }catch(e){return home({error:'Event saved. '+e.message},true,saved);}
    }
    let notice='Event saved.';
    if(old.title==='Sleep' || saved.title==='Sleep' || /alarmName/.test(old.notes+saved.notes)){
      try{notice+=' '+await sync();}
      catch(_){return home({notice,error:'Check Clock and sync again to update the schedule.'},true,saved);}
    }
    await home({notice},true,saved);
  }
  async function route(msg) {
    if(view.page==='home' && msg.nav)nav=msg.nav;
    switch(msg.op){
      case 'home':return home({},false,view.created?selected:null);
      case 'browse':return home({},true);
      case 'sync':{
        let result;
        try{result={notice:await sync()};}
        catch(e){result={error:String(e.message||e)};}
        return home(result,true);
      }
      case 'wake':{
        const s=pick(msg.id),now=Date.now();
        if(!range.window.list[msg.id].wake)throw Error('Choose the next Sleep event.');
        const disabled=settings().disabledCalendars.map(n=>n.trim());
        const events=await CalendarEvent.between(new Date(now-10*3600000),new Date(now+14*3600000));
        const target=sleepForPicker(events.filter(e=>!disabled.includes(e.calendar.title)),now);
        if(!target || !sameIdentity(stamp(target),s))throw Error('The next Sleep event changed. Check Calendar.');
        await call('CA Wake Times');
        return home({},true);
      }
      case 'native':case 'new':case 'blank':return editNative(msg);
      case 'alarm':{
        const s=pick(msg.id);
        view=await alarmEditor(s,msg.index);
        selected=s;
        nav.picking=false;
        break;
      }
      case 'parent':{
        if(!selected)throw Error('Reopen the alarm.');
        const s=selected;
        showEvent(s,{...nav,origin:null});
        return home({},true,s);
      }
      case 'save':{
        if(view.page!=='event' || !selected || view.index!==msg.index)throw Error('Reopen this event.');
        const s=selected;
        const result=await performEdit(s,msg);
        return home(result,true,nav.tab==='events'?s:null);
      }
      case 'settings':{
        const next=await preferences();prefs=next.prefs;
        view={page:'settings',...next,help:!!msg.help};break;
      }
      case 'preferences':{
        if(view.page!=='settings')throw Error('Reopen Settings.');
        saveSettings(prefs,msg.next);
        let notice='Settings saved.';
        try{notice+=' '+await sync();}
        catch(_){return home({notice,error:'Sync again to update Clock.'},true);}
        return home({notice},true);
      }
      case 'guide':case 'editor':
        Safari.open(msg.op==='guide'?'https://github.com/CopperPanMan/Calendar-Alarms-for-iOS/blob/main/Setup%20Guide.md':'https://copperpanman.github.io/Calendar-Alarms-for-iOS/');
        break;
      default:throw Error('Reopen the menu.');
    }
  }
  return async msg=>{
    try{await route(msg);}
    catch(e){await home({error:e.message||String(e)},true);}
    view.status=quietStatus();
    if(view.page==='settings')view.errorLog=String(localJSON('calendar-alarms-last-error-v1.json')?.error||'').slice(0,320);
    return view;
  };
}

async function present(){
  const web=new WebView();
  await web.loadHTML(pageHTML);
  const next=agendaController();
  let closed, msg={op:'home'};
  const client='const RECEIVER='+JSON.stringify(RECEIVER)+',LEGACY='+JSON.stringify(LEGACY)+';'+validateAlarm.toString()+'\n';
  for(;;){
    const data=await next(msg);
    try {
      const js='(()=>{'+client+'('+draw.toString()+')(JSON.parse('+JSON.stringify(JSON.stringify(data))+'));})()';
      const picked=web.evaluateJavaScript(js,true);
      if(!closed)closed=web.present(false).then(()=>null);
      const raw=await Promise.race([picked,closed]);
      if(!raw)return;
      msg=JSON.parse(raw);
    } catch(e){
      if(/web view was terminated|web content process terminated/i.test(String(e)))return;
      throw e;
    }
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
