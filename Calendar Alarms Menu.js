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
  if(a.locations!=null && (!Array.isArray(a.locations)||!a.locations.every(p=>Array.isArray(p)&&p.length>=2&&p.length<=4&&
    Number.isFinite(p[0])&&Math.abs(p[0])<=90&&Number.isFinite(p[1])&&Math.abs(p[1])<=180&&
    (p.length<3||Number.isInteger(p[2])&&p[2]>=1&&p[2]<=500)&&(p.length<4||typeof p[3]==='string'))))
    throw Error('Check the coordinates and radius for each location.');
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
async function seriesInfo(s, calendar) {
  // Never infer a series from a common title. Limit the extended search to
  // the selected calendar and only need later dates for a future edit.
  const start=new Date(s.start), end=midnight(start,371);
  const rows=(await CalendarEvent.between(start,end,[calendar])).filter(e=>
    e.calendar.identifier===s.calendarID && +e.startDate>+start);
  const future=rows.filter(e=>s.id && e.identifier===s.id).sort((a,b)=>+a.startDate- +b.startDate);
  const uncertain=rows.some(e=>e.title===s.title && (!s.id || e.identifier!==s.id));
  const changed=future.some(e=>String(e.notes||'')!==s.notes || e.title!==s.title ||
    +e.endDate- +e.startDate!==Date.parse(s.end)-Date.parse(s.start) ||
    e.startDate.getHours()!==start.getHours() || e.startDate.getMinutes()!==start.getMinutes());
  return {similar:!!future.length, uncertain, changed, next:future[0]?.startDate?.toISOString() || ''};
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
  const current=await target(s);
  const info=await seriesInfo(s,current.calendar);
  if(scope==='future' && !info.similar)
    throw Error('Could not verify another occurrence of this series. Choose This Event Only or edit in Calendar.');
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
function calendarColor(calendar) {
  const color=/^#?([0-9a-f]{6})$/i.exec(calendar.color?.hex||'');
  return color?'#'+color[1]:null;
}
// Only the dedicated expiry event may bypass Sleep. A silent user alarm,
// even one with a matching title, still follows the usual rules.
function isUnlockExit(event, alarm) {
  if (event.title !== 'Apps Unlocked' || alarm.alarmName !== 'Apps Unlocked Ends' ||
      alarm.reference !== 'end' || Number(alarm.offsetMin) !== 0 || alarm.silenceAlarm !== true ||
      alarm.qrCodeID || alarm.taskIDs?.length || alarm.shortcutsOnTrigger?.length !== 1) return false;
  const hook = alarm.shortcutsOnTrigger[0];
  if (!['Calendar Alarms', 'Calendar Alarms Actions'].includes(hook?.name) || hook.input?.length !== 1) return false;
  try {
    const op = JSON.parse(hook.input[0]);
    return op.action === 'open' && op.operation === 'home_screen' && Object.keys(op).length === 2;
  } catch (_) { return false; }
}
function isWakeAlarm(a) {
  return !!a && typeof a.alarmName === 'string' && !!a.alarmName.trim() &&
    String(a.status ?? 'ON').trim().toLowerCase() === 'on' &&
    String(a.reference).trim().toLowerCase() === 'end' &&
    /^[+-]?0+[mhd]?$/i.test(String(a.offsetMin ?? 0).trim()) &&
    (a.silenceAlarm !== true || (a.qrEnabled !== false && !!String(a.qrCodeID || '').trim()));
}
function sleepForPicker(events,now) {
  // CA Wake Times has no event parameter. Only offer it on its one target.
  const matches=events.filter(e=>e.title==='Sleep' && +e.startDate>=now-10*3600000 && +e.startDate<=now+14*3600000);
  if(matches.length!==1 || +matches[0].endDate<=now || matches[0].isAllDay) return null;
  try { return readBlock(String(matches[0].notes||'')).alarms.some(isWakeAlarm)?matches[0]:null; }
  catch (_) { return null; }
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
      // A disabled QR alarm can keep its ID in Notes for later reuse.
      const qr=a.qrEnabled!==false && typeof a.qrCodeID==='string' && !!a.qrCodeID.trim();
      // A confirmed follow-up can land on a different day. Leave the
      // configured time in Events and only move its row in Alarms.
      const slot=synced.find(x=>x.original===at && x.name===a.alarmName && x.title===s.title &&
        x.calendarID===s.calendarID && x.start===+e.startDate && x.end===+e.endDate);
      return {alarmName:a.alarmName,index,at,scheduled:slot?.at,off:String(a.status||'ON').trim().toUpperCase()==='OFF',
        qr,silent:a.silenceAlarm===true && !qr,
        skipped:!isUnlockExit(e,a) && sleep.some(b=>e!==b && +b.startDate<at && at<+b.endDate)};
    }).sort((a,b)=>a.at-b.at||a.index-b.index);
    const inRange=e.startDate>=first && e.startDate<limit;
    if(!inRange && !times.some(a=>(a.at>=first && a.at<limit)||(a.scheduled>=first && a.scheduled<limit)))continue;
    list.push({id:refs.length,title:s.title||'Untitled',start:s.start,end:s.end,allDay:s.allDay,calendar:s.calendar,
      calendarColor:calendarColor(e.calendar),issue,alarms:times,wake:e===picker&&!issue});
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
// Only picker labels and IDs cross into the WebView, never log values or credentials.
function metricChoices(){
  try {
    const fm=FileManager.iCloud(), root=fm.bookmarkedPath('Shortcuts');
    const p=fm.joinPath(root,'OpenHabits/OpenHabits Metrics/lockoutCache.json');
    if(!fm.fileExists(p) || (fm.isFileDownloaded && !fm.isFileDownloaded(p)))return [];
    const snapshot=JSON.parse(fm.readString(p)), menu=snapshot?.loggerMenu;
    if(!snapshot?.ok || menu?.version!==1 || !Array.isArray(menu.metrics))return [];
    const unique=new Map();
    for(const m of menu.metrics){
      if(typeof m?.metricID!=='string' || !m.metricID.trim())continue;
      unique.set(m.metricID,{id:m.metricID,name:String(m.displayName||m.metricID)});
    }
    return [...unique.values()].sort((a,b)=>a.name.localeCompare(b.name));
  }catch(_){return [];}
}
function savedPlaces(next){
  // Explicit opt-in. Saved places stay local to this device. A selected place
  // is copied into the event, so removing a favorite can't change other alarms.
  const fm=cache();
  if(!fm.documentsDirectory)return [];
  const file=fm.joinPath(fm.documentsDirectory(),'calendar-alarm-places-v1.json');
  const places=fm.fileExists(file)?JSON.parse(fm.readString(file)):[];
  if(!Array.isArray(places))throw Error('Check your saved places on this device.');
  if(!next)return places;
  if(next.remove){
    const i=places.findIndex(p=>JSON.stringify(p)===JSON.stringify(next.remove));
    if(i<0)throw Error('That place changed. Reopen the editor.');
    places.splice(i,1);
  }else{
    const p=next.add;
    if(!Array.isArray(p) || p.length!==4 || !Number.isFinite(p[0]) || Math.abs(p[0])>90 ||
       !Number.isFinite(p[1]) || Math.abs(p[1])>180 || !Number.isInteger(p[2]) || p[2]<1 ||
       p[2]>500 || typeof p[3]!=='string' || !p[3].trim())throw Error('Check the name, coordinates and radius.');
    if(places.some(v=>v[3].toLowerCase()===p[3].trim().toLowerCase()))throw Error('Choose a different name or remove the old favorite first.');
    places.push([...p.slice(0,3),p[3].trim()]);
  }
  fm.writeString(file,JSON.stringify(places));
  return places;
}
async function editorChoices(){
  let calendars=[];
  try {calendars=[...new Set((await Calendar.forEvents()).map(c=>c.title))].sort();}catch(_){}
  return {calendars,metrics:metricChoices(),tones:tones()};
}
function scannedID(raw){
  const value=String(raw||'').trim();
  if(!value)throw Error('No code received. Scan again or enter the ID.');
  // Accept only a Calendar Alarms scanner URL. Never open scanned links.
  if(!/^shortcuts:\/\/run-shortcut\?/i.test(value))throw Error('Scan a Calendar Alarms QR code.');
  const params={};
  for(const pair of value.slice(value.indexOf('?')+1).split('&')){
    const [k,v]=pair.split('=');
    if(!['name','input','text'].includes(k) || Object.hasOwn(params,k))throw Error('Check this QR code.');
    params[k]=decodeURIComponent(String(v||'').replace(/\+/g,' '));
  }
  const id=params.input==='text' && params.text?params.text:params.input;
  if(params.name!=='Calendar Alarms QR Scanner' || !/^[a-zA-Z0-9._~-]+$/.test(id||''))throw Error('Scan a Calendar Alarms QR code.');
  return id;
}
async function editorDevice(msg){
  switch(msg.tool){
    case 'places':return {places:savedPlaces(msg.change)};
    case 'location':{
      Location.setAccuracyToBest();
      const v=await Location.current();
      return {lat:v.latitude,lon:v.longitude};
    }
    case 'scan':return {id:scannedID(await call(RECEIVER,'ca-qr-import-'+UUID.string().toLowerCase()))};
    case 'share':case 'photos':{
      if(typeof msg.png!=='string'||!msg.png.startsWith('iVBOR')||msg.png.length>2000000)throw Error('Reopen the code before sharing.');
      const image=Image.fromData(Data.fromBase64String(msg.png));
      if(msg.tool==='photos')await Photos.save(image);
      else await ShareSheet.present([image]);
      return {};
    }
    default:throw Error('Choose a tool again.');
  }
}


async function alarmEditor(s,index) {
  const e=await target(s),{notes,...fields}=s,alarms=readBlock(notes).alarms;
  if(index===null)index=alarms.length;
  if(!Number.isInteger(index)||index<0||index>alarms.length)throw Error('Choose an alarm again.');
  return {page:'event',index,...await editorChoices(),series:await seriesInfo(s,e.calendar),
    event:{...fields,alarms,guests:!!e.attendees?.length,calendarColor:calendarColor(e.calendar)}};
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
:root{color-scheme:light dark;--bg:#f2f4f8;--paper:#fff;--ink:#141e2e;--sub:#526277;--hair:#dce3ed;--accent:#0A4C91;--pale:#e2efff;--nest:#f4f7fb;--red:#b43736;--amber:#8b4900;--warm:#fff2d9;--purple:#7041b8;--lilac:#f1eaff}
@media(prefers-color-scheme:dark){:root{--bg:#0e141e;--paper:#192434;--ink:#f5f8ff;--sub:#aabbd1;--hair:#303e52;--accent:#88bfff;--pale:#193653;--nest:#111d2d;--red:#ff948e;--amber:#ffc26c;--warm:#372b1c;--purple:#ceb1ff;--lilac:#382956}}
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
.wake-shortcut{display:flex;align-items:center;gap:9px;width:100%;border-radius:15px;padding:12px 15px;margin:0 0 12px;
 background:var(--warm);color:var(--amber);font-size:16px;font-weight:580;min-height:52px}
.wake-shortcut svg{display:block;width:23px;height:23px}
.wake-shortcut strong{margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:17px}
.wake-shortcut i{font:600 22px/1 system-ui}
.ring{display:grid;grid-template-columns:5.9em minmax(0,1fr) 10px;align-items:center;gap:10px;width:100%;padding:15px;min-height:72px}
.ring + .ring{border-top:1px solid var(--hair)}.ring .when{font-variant-numeric:tabular-nums;letter-spacing:-1px;white-space:nowrap;font-weight:620;font-size:26px;line-height:1.15}
.when em{font-size:13px;font-weight:600;letter-spacing:0;font-style:normal}
.ring strong{font-size:17px;overflow-wrap:anywhere;font-weight:560;display:block}
.ring small{font-size:14px;line-height:1.32;margin:4px 0 0;display:flex;flex-wrap:wrap;gap:4px 7px;align-items:center}
.calendar-dot{display:inline-block;width:9px;height:9px;margin-right:6px;vertical-align:1px;border-radius:50%;box-shadow:inset 0 0 0 1px #75829444}
.property{display:inline-flex;align-items:center;gap:4px;font-weight:560;font-size:13px;color:var(--accent)}
.property svg{width:15px;height:15px;display:block;flex:none}
.property.qr{background:var(--lilac);color:var(--purple);border-radius:6px;padding:2px 6px}
.property.sleep{color:var(--amber)}
.muted .property.qr{color:var(--sub);background:var(--bg)}
.ring i{color:var(--sub);font-size:22px;font-style:normal}
.ring.next{background:var(--pale);box-shadow:inset 4px 0 var(--accent)}
.next .when{color:var(--accent);font-weight:720}
.next .when b{display:block;margin-top:5px;font-size:13px;font-weight:650;letter-spacing:0}
.ring .issue,.event-notice{color:var(--red)}.ring.muted{color:var(--sub)}.ring:disabled{opacity:1}
.event-head{gap:4px;padding:5px 7px 5px 15px;min-height:62px}
.event-name{flex:1;min-width:0;overflow-wrap:anywhere;padding:8px 0}
.event-name .calendar-dot{width:11px;height:11px;margin-right:8px}
.event-name strong{font-weight:640;font-size:18px;letter-spacing:-.35px}
.event-name small{font-size:13px;margin:3px 0 0}.plus{font-size:24px}
.plus span{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:var(--pale);line-height:1}
.children{margin:0 9px 9px 23px;border-radius:12px;background:var(--nest);overflow:hidden}
.children .ring{padding:11px 11px;min-height:54px;grid-template-columns:5.1em minmax(0,1fr) 9px;gap:9px}
.children .when{font-size:20px;letter-spacing:-.5px}.children strong{font-size:16px}
.wake{padding-left:17px;border-top:1px solid var(--hair)}
.section-focus{box-shadow:0 0 0 2px var(--accent)}
.event-caption{display:flex;gap:6px;align-items:center;margin:16px 3px 7px;font-size:14px;font-weight:600;color:var(--sub)}
.event-caption svg{width:17px;height:17px;display:block;color:var(--accent)}
.event-notice{margin:0 13px 12px}
@media(max-width:360px){main{padding-left:11px;padding-right:11px}
 .ring{gap:7px;padding:13px 10px;grid-template-columns:5.25em minmax(0,1fr) 9px}.ring .when{font-size:23px}.ring strong{font-size:16px}
 .children{margin-left:13px}.children .when{font-size:18px}.children .ring{grid-template-columns:4.7em minmax(0,1fr) 9px}
 .wake-shortcut{gap:6px;font-size:15px;padding:10px}.wake-shortcut strong{font-size:16px}}

#msg:empty{display:none}#msg{position:sticky;top:var(--top);z-index:2;box-shadow:0 2px 15px #0002}
.row button{color:var(--accent);font-size:15px} [hidden]{display:none!important}.dim{color:var(--sub)}
.fire-preview{background:var(--pale);padding:15px 17px;border-radius:16px;display:grid;gap:3px;margin:12px 0 18px;color:var(--accent)}
.fire-preview strong{font-size:30px;letter-spacing:-1px;line-height:1.15;font-variant-numeric:tabular-nums}
.fire-preview span,.fold summary small{font-size:14px;overflow-wrap:anywhere}
.fold{position:relative;background:var(--paper);border-radius:15px;margin:8px 0;overflow:hidden}
.fold>details>summary{cursor:pointer;display:flex;align-items:center;gap:10px;list-style:none;min-height:56px;padding:10px 15px}
.fold>details>summary::-webkit-details-marker{display:none}
.fold>details>summary::before{content:"›";color:var(--accent);font-size:24px;line-height:1}
.fold>details[open]>summary::before{transform:rotate(90deg)}
.fold>details>summary span{min-width:0}
.fold>details>summary b{font-weight:580;overflow-wrap:anywhere}
.fold>details>summary small{margin:2px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fold>details>section{border-top:1px solid var(--hair);border-radius:0;margin:0}
.fold>label.row{position:absolute;top:0;right:0;width:80px;min-height:56px;cursor:pointer}
.fold>label.row span{position:absolute;min-width:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.fold>label+details>summary{margin-right:80px;padding-right:0}
.fold h3{font-size:14px;color:var(--sub);padding:13px 15px 4px;margin:0}
.minor{height:44px;min-width:44px;text-align:center;color:var(--accent);font-size:21px}
.minor:disabled{opacity:.22}
.compact,.action-line{display:flex;align-items:center;gap:0;padding-right:6px;border-top:1px solid var(--hair)}
.action-line>.row{flex:1;min-width:0;padding-right:5px}
.action-line .row b{font-size:16px}
.value{padding:10px 15px;flex:1;min-width:0;overflow-wrap:anywhere}
.remove-place{padding:0 15px;color:var(--red)}
.guidance,.empty-row,.explain{font-size:14px;color:var(--sub);padding:10px 15px;margin:0;line-height:1.45}
.explain summary{color:var(--accent);cursor:pointer;min-height:28px;padding:4px 0}
.code{background:white;display:block;width:100%;max-width:360px;height:auto;margin:auto;image-rendering:pixelated}
.code-name{display:block;text-align:center;overflow-wrap:anywhere;padding:12px 16px 18px}
.search-input{margin:8px 0 12px;background:var(--paper);min-height:46px;padding-left:14px;border-radius:13px}
.bar input[type=date]{width:100%;background:transparent;text-align:center;font-size:16px}
.review .row small,.change span{white-space:pre-line}
.change{padding:13px 15px;overflow-wrap:anywhere}
.change+.change{border-top:1px solid var(--hair)}
.change>div{display:grid;grid-template-columns:54px 1fr;gap:6px;font-size:15px;margin-top:6px}
.change small{font-size:14px;margin:0}
.change>div:last-child span{color:var(--accent);font-weight:560}
.check-ok,.sync .updated{color:#086c43}
@media(prefers-color-scheme:dark){.check-ok,.sync .updated{color:#6adfa8}}
@media(max-width:355px){.fold>details>summary b{font-size:16px}.row{gap:7px}.fold>details>summary{padding-left:13px}}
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
    (window.caPost||completion)(JSON.stringify(payload));
  };
  page.inert=false;
  // Utilities run in Scriptable while the WebView keeps the unsaved form.
  // Rebind completion for each evaluateJavaScript call, even after cancellation.
  function ask(request,accept){
    if(sent)return;
    window.caResume=reply=>{
      sent=false;
      page.inert=false;
      toast();
      try{
        if(reply.error)throw Error(reply.error);
        accept(reply);
      }catch(e){toast(e.message||String(e),true);}
    };
    send({op:'tool',...request});
  }
  function keepPosition(fn){
    const y=window.scrollY;
    return (...args)=>{fn(...args);window.scrollTo(0,y);};
  }
  function picker(title,back,entries,select,create,custom){
    head(title,'Alarm',back);
    const query=el('input',page,null,'search-input');
    query.type='search';query.placeholder='Search';query.setAttribute('aria-label','Search '+title);
    const list=section();
    const paint=()=>{
      list.replaceChildren();
      const q=query.value?.toLowerCase().trim()||'';
      let shown=false;
      for(const item of entries){
        if(q && !(item.name+' '+(item.detail||'')).toLowerCase().includes(q))continue;
        shown=true;
        const b=row(list,item.name,item.detail,item.issue?null:()=>select(item));
        if(item.issue)el('small',b,item.issue);
      }
      if(!shown)el('p',list,q?'No matches':'No choices available.','empty-row');
    };
    query.oninput=paint;
    paint();
    if(create)create();
    if(custom){
      const line=section();
      const entry=field(line,custom.label,'',()=>{});
      entry.placeholder=custom.hint;entry.autocapitalize='none';entry.spellcheck=false;
      button(page,'Add',()=>{
        const id=entry.value.trim();
        if(!id)throw Error('Enter a value first.');
        select({id,name:id});
      },'secondary');
    }
  }
  function eventPicker(day,back,select){
    const load=day=>ask({tool:'events',day},result=>{
      head('Choose Event','Add Alarm',back);
      const bar=el('section',page,null,'bar');
      button(bar,'‹',()=>load(shift(day,-1)),'arrow').setAttribute('aria-label','Previous day');
      const input=el('input',bar);input.type='date';input.value=day;input.setAttribute('aria-label','Event date');
      input.onchange=()=>{if(input.value)load(input.value);};
      button(bar,'›',()=>load(shift(day,1)),'arrow').setAttribute('aria-label','Next day');
      const query=el('input',page,null,'search-input');
      query.type='search';query.placeholder='Search this date';query.setAttribute('aria-label','Search this date');
      const box=section();
      const paint=()=>{
        box.replaceChildren();
        const q=(query.value||'').trim().toLowerCase();
        const items=result.items.filter(e=>(e.title+' '+e.calendar).toLowerCase().includes(q));
        for(const e of items)row(box,e.title,time(e)+(e.issue?' · '+e.issue:''),e.issue?null:()=>ask({tool:'choose',id:e.id},select));
        if(!items.length)el('p',box,q?'No matches':'No events on this date.','empty-row');
      };
      query.oninput=paint;paint();
      button(page,'New Event',()=>ask({tool:'create',day},result=>{if(!result.cancelled)select(result); }),'primary');
    });
    load(day);
  }
  const activeTasks=a=>a.taskLoopEnabled??!!a.taskIDs?.length;
  const checkFirst=a=>a.checkTasksFirstTime??!(a.ignoreTaskCheckFirstTime||a.alwaysRunAlarmOnce);
  const activeRules=a=>a.contextEnabled??!!(a.conflictingCalendars?.length||a.silenceIfDriving==='ON'||(a.locationMode&&a.locationMode!=='off'));
  const activeQR=a=>a.qrEnabled??!!a.qrCodeID;
  const ids=(o,k)=>Array.isArray(o[k])?o[k]:[];
  const metricName=id=>data.metrics?.find(m=>m.id===id)?.name||id;
  function choices(box,o,key,metric,redraw){
    const values=ids(o,key);
    for(const [i,id] of values.entries()){
      const name=metric?metricName(id):id;
      const line=el('div',box,null,'compact');
      const text=el('span',line,name,'value');
      if(name!==id)el('small',text,id);
      button(line,'−',keepPosition(()=>{o[key]=values.filter((_,j)=>j!==i);redraw();}),'minor').setAttribute('aria-label','Remove '+name);
    }
    const more=metric?'Add Metric':'Add Calendar';
    row(box,more,'',()=>{
      const done=keepPosition(redraw);
      const all=metric?(data.metrics||[]).map(m=>({...m,detail:m.id})):(data.calendars||[]).map(name=>({id:name,name}));
      picker(more,done,all.filter(m=>!values.includes(m.id)),m=>{
        if(values.includes(m.id))throw Error('Already selected.');
        o[key]=[...values,m.id];done();
      },metric&&!all.length?()=>tip('Sync OpenHabits to choose by name, or enter a metric ID.'):null,
        metric?{label:'Metric ID',hint:'floss_time'}:{label:'Calendar name',hint:'Work'});
    },'+');
  }
  function detail(box,text,label='How it works'){
    const d=el('details',box,null,'explain');
    el('summary',d,label);el('p',d,text);
  }
  function followExplanation(a){
    const max=a.maxReschedules??1;
    if(+max===0)return 'No follow-ups. Only the original alarm will run.';
    const parts=['Up to '+max+(+max===1?' follow-up':' follow-ups')+' after the original alarm.'];
    if(activeTasks(a))parts.push('Check unfinished tasks every '+(a.taskLoopMin??30)+' min.');
    if(activeRules(a)){
      const step=Number(a.rescheduleIntervalMinutes??10);
      parts.push(a.rescheduleMode==='fixed'?'Retry blocked alarms every '+step+' min.':
        a.rescheduleMode==='smart'?(step?'Allow at least '+step+' min between retries. Use a later estimated time when available.':'Retry only when a time can be estimated.'):'Keep the existing retry timing.');
    }
    if(a.rescheduleMode)parts.push('Stop after '+(a.rescheduleWindowMinutes??120)+' min from the original alarm.');
    return parts.join(' ');
  }

  // Offline QR byte mode for the ASCII scanner URL. Versions 6-L and 10-L
  // share 18 correction symbols per block. No CDN sees the QR ID or Notes.
  function qrMatrix(url){
    if(!/^[\x20-\x7e]+$/.test(url)||url.length>271)throw Error('Use a shorter QR code ID to show this code.');
    const small=url.length<=134, size=small?41:57, blocks=small?[68,68]:[68,68,69,69];
    const bits=[],put=(v,count)=>{for(let i=count-1;i>=0;i--)bits.push((v>>>i)&1);};
    put(4,4);put(url.length,small?8:16);
    for(const c of url)put(c.charCodeAt(0),8);
    put(0,4);
    while(bits.length%8)bits.push(0);
    const words=[];
    for(let i=0;i<bits.length;i+=8)words.push(bits.slice(i,i+8).reduce((a,b)=>2*a+b,0));
    const capacity=blocks.reduce((x,y)=>x+y);
    for(let pad=0;words.length<capacity;pad++)words.push(pad%2?17:236);
    function multiply(a,b){
      let value=0;
      for(;b;b>>=1){
        if(b&1)value^=a;
        a=a&128?(a<<1)^0x11d:a<<1;
      }
      return value;
    }
    let gen=[1],power=1;
    for(let k=0;k<18;k++){
      gen.push(0);
      for(let i=k+1;i>0;i--)gen[i]^=multiply(gen[i-1],power);
      power=multiply(power,2);
    }
    const data=blocks.map(n=>words.splice(0,n));
    const parity=data.map(chunk=>{
      const p=Array(18).fill(0);
      for(const b of chunk){
        const x=p.shift()^b;p.push(0);
        for(let j=0;j<18;j++)p[j]^=multiply(gen[j+1],x);
      }
      return p;
    });
    bits.length=0;
    for(const rows of [data,parity])for(let i=0;i<rows[rows.length-1].length;i++)
      for(const r of rows)if(i<r.length)put(r[i],8);
    const grid=Array.from({length:size},()=>Array(size).fill(null));
    function square(x,y,r){
      for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
        const d=Math.max(Math.abs(i),Math.abs(j));
        if(grid[y+j] && x+i>=0 && x+i<size)grid[y+j][x+i]=r===4?d!==4&&d!==2:d!==1;
      }
    }
    square(3,3,4);square(size-4,3,4);square(3,size-4,4);
    const centers=small?[6,34]:[6,28,50];
    for(const y of centers)for(const x of centers)if(grid[y][x]===null)square(x,y,2);
    for(let i=8;i<size-8;i++)if(grid[6][i]===null)grid[6][i]=grid[i][6]=i%2===0;
    if(!small)for(let i=0;i<18;i++){
      const u=size-11+i%3,v=Math.floor(i/3);
      grid[u][v]=grid[v][u]=!!(0x0a4d3&(1<<i)); // Version 10.
    }
    // Format L, mask 0.
    for(let i=0;i<15;i++){
      const b=!!(0x77c4&(1<<i));
      grid[i<6?i:i<8?i+1:size-15+i][8]=b;
      grid[8][i<8?size-1-i:i===8?7:14-i]=b;
    }
    grid[size-8][8]=true;
    let up=true,n=0;
    for(let x=size-1;x>=1;x-=2){
      if(x===6)x--;
      for(let j=0;j<size;j++){
        const y=up?size-1-j:j;
        for(const c of [x,x-1])if(grid[y][c]===null)grid[y][c]=!!((bits[n++]||0)^((y+c)%2===0));
      }
      up=!up;
    }
    return grid;
  }
  function qrPreview(id,back){
    if(!/^[a-zA-Z0-9._~-]+$/.test(id||''))throw Error('Check your QR code ID.');
    const grid=qrMatrix('shortcuts://run-shortcut?name=Calendar%20Alarms%20QR%20Scanner&input='+encodeURIComponent(id));
    head('QR Code','Alarm',back);
    const box=section(),c=el('canvas',box,null,'code'),n=16;
    c.width=c.height=(grid.length+8)*n;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#000';
    grid.forEach((r,y)=>r.forEach((v,x)=>{if(v)ctx.fillRect((x+4)*n,(y+4)*n,n,n);}));
    el('strong',box,id,'code-name');
    tip('Print this code or display it on another device. Scanning dismisses active alarms that share this ID.');
    const sendPNG=tool=>ask({tool,png:c.toDataURL('image/png').split(',')[1]},()=>{
      if(tool==='photos')toast('Saved to Photos.');
    });
    button(page,'Share or Print',()=>sendPNG('share'),'primary');
    button(page,'Save to Photos',()=>sendPNG('photos'),'secondary');
  }
  function generateID(name){
    const prefix=(name||'alarm').toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,24).replace(/^-|-$/g,'')||'alarm';
    const tail=typeof crypto!=='undefined'&&crypto.getRandomValues?crypto.getRandomValues(new Uint32Array(1))[0]:Math.floor(Math.random()*4294967296);
    return prefix+'-'+tail.toString(16).padStart(8,'0');
  }

  function locationRows(box,a,redraw){
    const list=ids(a,'locations');
    const describe=p=>p[0]+', '+p[1]+' · '+(p[2]??a.radiusMeters??50)+' m';
    const change=(i,done,source)=>{
      const point=source?[...source]:['','',a.radiusMeters??50,''];
      point[2]??=a.radiusMeters??50;
      const existing=i<list.length;
      function form(){
        head(existing?'Edit Location':'Add Location','Alarm',done);
        const card=section();
        const input=(label,n,type)=>field(card,label,point[n],v=>point[n]=v,type);
        input('Name',3,'text').placeholder='Home';
        row(card,'Use Current Location','Only when you tap here',()=>ask({tool:'location'},pos=>{
          point[0]=pos.lat;point[1]=pos.lon;form();
        }));
        for(const [key,n] of [['Latitude',0],['Longitude',1]]){
          const x=input(key,n,'number');x.step='any';x.inputMode='decimal';
        }
        input('Radius (m)',2,'number');
        tip('Use a radius from 1 to 500 meters. Coordinates and any name you enter are saved in the event’s Notes, visible to people who can read the event.');
        function checked(){
          const [lat,lon,r,name]=point;
          if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||
            !Number.isInteger(r)||r<1||r>500)throw Error('Enter valid coordinates and a radius of 1–500 m.');
          const p=[lat,lon,r];
          if(name?.trim())p.push(name.trim());
          return p;
        }
        button(page,'Done',()=>{
          const v=checked(),values=list.slice();values[i]=v;a.locations=values;done();
        },'primary');
        button(page,'Save as Favorite on This Device',()=>{
          const add=checked();
          if(!add[3])throw Error('Give this favorite a name.');
          ask({tool:'places',change:{add}},()=>toast('Saved on this device. Tap Done to use it in this alarm.'));
        },'secondary');
        if(existing)button(page,'Remove from Alarm',()=>{a.locations=list.filter((_,j)=>j!==i);done();},'danger');
      }
      form();
    };
    list.forEach((p,i)=>row(box,p[3]||'Location '+(i+1),describe(p),()=>change(i,keepPosition(redraw),p)));
    row(box,'Add Location','',()=>change(list.length,keepPosition(redraw)),'+');
    row(box,'Saved Locations','On this device',()=>{
      const done=keepPosition(redraw);
      function show({places}){
        head('Saved Locations','Alarm',done);
        tip('Select a favorite to copy its coordinates. Removing a favorite leaves existing alarms unchanged.');
        if(!places.length)tip('Choose Add Location to save your first favorite.');
        for(const p of places){
          const line=section();
          row(line,p[3],describe(p),()=>change(list.length,done,p));
          button(line,'Remove Favorite',()=>ask({tool:'places',change:{remove:p}},show),'back remove-place');
        }
      }
      ask({tool:'places'},show);
    });
  }

  // A one-row control per action keeps editing usable with touch and VoiceOver.
  function orderedActions(box,a,key,singular,refresh){
    const src=a[key]??a[singular]??[],items=Array.isArray(src)?src:[src];
    function redraw(){
      a[key]=items;delete a[singular];refresh();
    }
    const move=(i,j)=>{
      if(j<0||j>=items.length||i===j)return;
      items.splice(j,0,items.splice(i,1)[0]);keepPosition(redraw)();
    };
    items.forEach((entry,i)=>{
      const line=el('div',box,null,'action-line');
      const title=actionLabel(entry);
      row(line,title,'',()=>{
        const cancel=keepPosition(refresh);
        const save=keepPosition(value=>{
          if(value)items[i]=value;else items.splice(i,1);
          redraw();
        });
        actionEditor(entry,save,cancel);
      });
      if(items.length>1){
        for(const [glyph,d,what] of [['↑',-1,'up'],['↓',1,'down']]){
          const b=button(line,glyph,()=>move(i,i+d),'minor');
          b.disabled=i+d<0||i+d>=items.length;
          b.setAttribute('aria-label','Move '+title+' '+what);
        }
      }
    });
    row(box,key==='qrShortcutsOnScan'?'Add a scan action':'Add an action','',()=>actionEditor(null,keepPosition(x=>{items.push(x);redraw();}),keepPosition(refresh)),'+');
  }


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
    sunrise:'M2 18h20M5 22h14M6 18a6 6 0 1 1 12 0M12 9V2m-3 3 3-3 3 3M2 10l2 2m16 0 2-2',
    qr:'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM14 14h3v3h-3zM21 14v3m-7 4h3m4 0h0',
    follow:'M4 11a8 8 0 1 1 2 7M4 4v7h7',
    sleep:'M20 16A9 9 0 0 1 8 4a9 9 0 1 0 12 12Z',
    auto:'M14 2 4 14h7l-1 8 10-12h-7Z',
    calendar:'M5 5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 2v6M17 2v6M3 11h18',
    plus:'M12 5v14M5 12h14'
  };
  function icon(b,key,label){
    // Static icons only. All Calendar strings go through textContent.
    b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+symbols[key]+'"/></svg>';
    b.setAttribute('aria-label',label);
    return b;
  }
  function decoration(parent,key){
    const mark=el('span',parent);
    icon(mark,key,'').setAttribute('aria-hidden','true');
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
    if(data.missingTones)el('div',page,'Missing alarm tones: '+data.missingTones+'. Reopen Calendar Alarms online to retry. Choose an installed tone before relying on a QR alarm.','note warn');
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
    const changeWake=e=>browse('wake',{id:e.id},'Opening CA Wake Times…');
    if(!isEvents && one && key===today() && !nav.search && !nav.query){
      // Use the live event selected for CA Wake Times, never a cached Clock time.
      const sleep=range.list.find(e=>e.wake && !e.issue && Date.parse(e.end)>Date.now());
      if(sleep){
        const day=local(sleep.end), time=clock(sleep.end);
        const label=day===key?'Wake up today':day===shift(key,1)?'Wake up tomorrow':'Wake up '+date(sleep.end);
        const wake=button(page,null,()=>changeWake(sleep),'wake-shortcut');
        wake.setAttribute('aria-label','Change wake time. '+label+' at '+time);
        decoration(wake,'sunrise');
        el('span',wake,label);el('strong',wake,time);
        el('i',wake,'›').setAttribute('aria-hidden','true');
      }
    }
    if(nav.search){
      const tools=el('div',page,null,'tools');
      const input=el('input',tools);input.type='search';input.value=nav.query;
      input.placeholder='Search events and alarms';
      input.setAttribute('aria-label',input.placeholder);
      input.oninput=()=>{nav.query=input.value;nav.focus=null;paint();};
      button(tools,'Cancel',()=>move({search:false,query:''}));
      if(nav.y===0 && !nav.query)input.focus?.();
    }
    if(nav.origin){
      const line=el('div',page,null,'turn');
      button(line,'‹ Back',()=>move({...nav.origin,origin:null}));
    }
    const container=el('div',page,null,'shelf');
    const newEvent=()=>browse('new');
    const add=()=>browse('compose');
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
    function eventTitle(parent,e,suffix=''){
      if(e.calendarColor)el('span',parent,null,'calendar-dot').style.backgroundColor=e.calendarColor;
      el('span',parent,e.title+suffix);
    }
    function alarmLine(group,e,a,child,next=false) {
      const b=button(group,null,()=>browse('alarm',{id:e.id,index:a.index}),
        'ring'+(next?' next':'')+(a.off||a.skipped?' muted':''));
      const when=el('span',b,null,'when');
      const parts=clock(a.at).match(/^(.+?)\s*(AM|PM)$/i);
      if(parts){el('span',when,parts[1]);el('em',when,' '+parts[2]);}
      else when.textContent=clock(a.at);
      if(next)el('b',when,'Next alarm');
      const label=el('span',b);
      el('strong',label,a.alarmName);
      const meta=el('small',label);
      function property(key,name){
        const tag=el('span',meta,null,'property '+key);
        decoration(tag,key);el('span',tag,name);
      }
      if(!child){
        const suffix=local(a.at)===local(e.start)?'':' ('+new Date(e.start).toLocaleDateString([],{month:'short',day:'numeric'})+')';
        eventTitle(el('span',meta),e,suffix);
      }
      if(child && local(a.at)!==local(e.start)){
        const day=local(a.at);
        const relative=day===shift(local(e.start),-1)?'Previous day':
          day===shift(local(e.start),1)?'Next day':labelDay(day);
        el('span',meta,relative);
      }
      if(a.qr)property('qr','QR');
      if(a.followUp)property('follow','Follow-up');
      if(a.off)el('span',meta,'Off');
      else if(a.skipped)property('sleep','Skipped during Sleep');
      else if(a.silent)property('auto','Auto-dismiss');
      if(e.issue)el('span',meta,e.issue,'issue');
      meta.hidden=!meta.children.length;
      if(e.issue)b.disabled=true;
      else el('i',b,'›');
    }
    function eventCard(e,q) {
      const focus=nav.focus===e.id;
      const box=el('section',container,null,focus?'section-focus':'');
      const top=el('div',box,null,'event-head');
      const title=e.issue?el('div',top,null,'event-name'):
        button(top,null,()=>browse('native',{id:e.id}),'event-name');
      eventTitle(el('strong',title),e);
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
      if(e.wake)button(box,'Change Wake Time',()=>changeWake(e),'wake');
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
          button(box,'Choose an Existing Event',()=>browse('compose',{pickFirst:true}),'primary');
          button(box,'New Event',newEvent,'secondary');
          if(first){
            el('p',box,'Alarms are stored in the event’s Notes. Leave the alarm settings there when editing in Calendar.');
            button(box,'Setup checklist',()=>browse('settings',{setup:true}),'back');
          }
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

  function setup(){
    head('Setup checklist','Settings',prefs);
    const steps=section();
    const check=(ok,name,description)=>{
      const b=row(steps,(ok?'✓ ':'')+name,description);
      if(ok)b.className+=' check-ok';
    };
    check(true,'Scriptable and Calendar','The menu is running and your calendar list is available.');
    check(stamp.last&&!stamp.issue&&!stamp.stale,'Sync with Clock',stamp.issue||last);
    check(stamp.configured===true,'First alarm','Choose Events and tap ＋ beside an event. Check the time in Clock.');
    row(steps,'Check your shortcuts','Install the full set in the setup guide, including CA Wake Times and the QR Scanner.');
    row(steps,'Test your automations','Move a private test event in Calendar and close Calendar. Confirm the alarm moves in Clock. Only your device can confirm the automation ran.');
    tip('Alarm settings live in the event’s Notes. Keep the configuration block intact. Other people who can read this event can also see the settings.');
    button(page,'Setup Guide',()=>send({op:'guide'}),'primary');
    button(page,'Optional advanced demo',()=>send({op:'demo'}),'secondary');
    tip('Try automatic actions and QR dismissal with the sample configuration. A second screen or printout helps with the QR example.');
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
    row(links,'Setup checklist','First alarm and optional demo',setup);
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
  const panels=new Set();
  function openAlarm(){
    const e=data.event,i=data.index;
    edit(i,!e||i===e.alarms.length?{alarmName:e?.title||'',status:'ON',reference:'start',offsetMin:0,
      qrEnabled:false,taskLoopEnabled:false,contextEnabled:false}:copy(e.alarms[i]));
  }
  function edit(index,a){
    const e=data.event,existing=e && index<e.alarms.length;
    if(!original)original=JSON.stringify(a);
    const refresh=()=>edit(index,a);
    function panel(key,title,summary,control){
      const wrap=el('div',page,null,'fold');
      // A switch and a native disclosure are separate tap targets.
      if(control){
        const x=toggle(wrap,control.label,control.on,v=>{
          control.set(v);
          if(v)panels.add(key);else panels.delete(key);
        },refresh);
        x.setAttribute('role','switch');
        x.setAttribute('aria-label',title);
      }
      const d=el('details',wrap);
      const header=el('span',el('summary',d));
      el('b',header,title);
      if(summary)el('small',header,summary);
      d.open=panels.has(key);
      d.ontoggle=()=>{if(d.isConnected!==false){if(d.open)panels.add(key);else panels.delete(key);}};
      const body=el('section',d);
      if(control&&!control.on)el('p',body,control.help,'guidance');
      return body;
    }
    head(existing?'Edit Alarm':'Add Alarm','Calendar Alarms',goHome);
    if(data.created)tip('Event saved. You can add an alarm now or leave it in Calendar without one.');
    if(data.duplicate)tip('Editing a new copy. It keeps the same actions and QR code unless you change them.');
    const caption=el('h2',page,null,'event-caption');
    decoration(caption,'calendar');
    el('span',caption,'Calendar event');
    const parent=section();
    if(e?.calendarColor)parent.style.borderLeft='4px solid '+e.calendarColor;
    if(existing){
      row(parent,e.title,time(e),()=>{
        if(JSON.stringify(a)!==original){
          if(parent.children.length===1)row(parent,'Discard changes and show event','',()=>send({op:'parent'}));
        }else send({op:'parent'});
      });
    }else{
      const choose=()=>eventPicker(data.day||local(e?.start||Date.now()),keepPosition(refresh),result=>{
        if(!a.alarmName||a.alarmName===e?.title)a.alarmName=result.event.title;
        data.created=false;Object.assign(data,result);
        edit(result.index,a);
      });
      row(parent,e?.title||'Choose an event',e?time(e):'Required · Select or create an event',choose);
      if(data.pickFirst){delete data.pickFirst;choose();}
    }
    const basic=section();
    const bind=(box,label,key,type='text',fallback='',redraw)=>field(box,label,a[key]??fallback,v=>a[key]=v,type,redraw);
    const num=(box,label,key,initial)=>bind(box,label,key,'number',initial);
    const flag=(box,l,key,init=false,rebuild=false)=>toggle(box,l,a[key]??init,v=>a[key]=v,rebuild?refresh:null);
    toggle(basic,'Enabled',String(a.status||'ON').toUpperCase()==='ON',v=>a.status=v?'ON':'OFF');
    bind(basic,'Alarm name','alarmName').placeholder='Defaults to event title';
    const timing=section('Timing');
    bind(timing,'Relative to','reference',[['start','Event start'],['end','Event end']],'start',refresh);
    const offset=minutes(a.offsetMin);
    const dir=field(timing,'When',offset<0?'before':offset>0?'after':'at',v=>{
      a.offsetMin=v==='at'?0:(v==='before'?-1:1)*(Math.abs(offset)||10);
    },[['before','Before'],['at','At the time'],['after','After']],refresh);
    if(offset!==0)field(timing,'Minutes',Math.abs(offset),v=>{
      a.offsetMin=v===''?'':Math.abs(v)*(dir.value==='before'?-1:1);
      preview();
    },'number');
    const card=el('div',page,null,'fire-preview');
    function preview(){
      card.replaceChildren();
      if(!e)return el('span',card,'Choose an event to see the alarm time.');
      if(a.offsetMin==='')return el('span',card,'Enter the number of minutes.');
      const d=new Date(Date.parse(a.reference==='end'?e.end:e.start)+minutes(a.offsetMin)*60000);
      el('strong',card,clock(d));el('span',card,date(d)+' · '+when(a));
    }
    preview();
    const qrOn=activeQR(a), rulesOn=activeRules(a),tasksOn=activeTasks(a);
    const qr=panel('qr','QR dismissal',qrOn?a.qrCodeID||'Choose a code':'',{
      label:'Require a scan',on:qrOn,
      help:'Turn on QR dismissal to require a scan. You can create a new code or use one you already have.',
      set(v){
        a.qrEnabled=v;
        if(v && !a.qrCodeID){
          a.qrCodeID=generateID(a.alarmName||e?.title);
          a.qrSoundPath ||= 'marimba.mp3';
        }
      }
    });
    if(qrOn){
      const id=bind(qr,'QR code ID','qrCodeID');
      id.autocapitalize='none';id.spellcheck=false;
      id.onchange=()=>{
        id.value=a.qrCodeID=id.value.trim();
        if(qr.parentElement)qr.parentElement.querySelector('small').textContent=a.qrCodeID||'Choose a code';
      };
      row(qr,'Show QR Code','Share, print or save',()=>qrPreview(a.qrCodeID,keepPosition(refresh)));
      row(qr,'Scan Existing Code','Import an ID without running it',()=>ask({tool:'scan'},keepPosition(r=>{a.qrCodeID=r.id;refresh();})));
      const defaultTone=String(a.qrSoundPath||'').trim()||'marimba.mp3';
      const options=[...new Set([defaultTone,...(data.tones||[])])];
      field(qr,'Alarm tone',defaultTone,x=>a.qrSoundPath=x,options);
      num(qr,'Volume (%)','qrVol',40);
      detail(qr,'Print the code or show it on another device. A scan dismisses active alarms sharing the ID. Changing the ID requires a matching code. Task checks continue independently.','Using a QR code');
      el('h3',qr,'After scanning');
      orderedActions(qr,a,'qrShortcutsOnScan','qrShortcutOnScan',refresh);
    }
    const count=actionList(a,'shortcutsOnTrigger','shortcutOnTrigger').length;
    const act=panel('actions','Actions',(count?count+' action'+(count===1?'':'s'):'None')+(a.silenceAlarm?' · Auto-dismiss':''));
    flag(act,'Automatically dismiss the Clock alarm','silenceAlarm',false,true);
    if(a.silenceAlarm)el('p',act,'Clock may ring briefly. Actions still run and QR alarms still require a scan.','guidance');
    el('h3',act,'When the alarm rings');
    orderedActions(act,a,'shortcutsOnTrigger','shortcutOnTrigger',refresh);
    detail(act,'Actions run in the order shown. Use the arrows to change their order. Add actions that need a successful scan in QR dismissal.','When do actions run?');
    const enable=(key,v)=>{
      a[key]=v;
      if(v && !existing && !a.rescheduleMode){
        a.rescheduleMode='smart';a.rescheduleIntervalMinutes=10;a.rescheduleWindowMinutes=120;a.maxReschedules=2;
      }
    };
    const ruleSummary=[a.silenceIfDriving==='ON'?'Driving':'',...(a.conflictingCalendars||[]),
      ...(a.locationMode&&a.locationMode!=='off'?(a.locations||[]).map(p=>p[3]||'Location'):[])].filter(Boolean);
    const con=panel('rules','Rescheduling rules',rulesOn?ruleSummary.join(', ')||'No rules':'',{
      label:'Check before ringing',on:rulesOn,set:v=>enable('contextEnabled',v),
      help:'Turn on rescheduling to postpone the alarm while driving, during calendar events or based on your location.'
    });
    if(rulesOn){
      toggle(con,'Skip while driving',a.silenceIfDriving==='ON',v=>a.silenceIfDriving=v?'ON':'OFF',refresh);
      el('h3',con,'Avoid events on these calendars');
      choices(con,a,'conflictingCalendars',false,refresh);
      bind(con,'Location rule','locationMode',[['off','Off'],['whitelist','Only inside'],['blacklist','Outside']],'off',refresh);
      if(a.locationMode && a.locationMode!=='off')locationRows(con,a,refresh);
      detail(con,'Driving Focus, busy calendars and location rules can postpone this alarm. Only inside accepts any listed place. Outside requires being away from all of them.','How conditions work');
    }
    const task=panel('tasks','Task looping',tasksOn?(a.taskIDs||[]).map(metricName).join(', ')||'Choose metrics':'',{
      label:'Repeat until complete',on:tasksOn,set:v=>enable('taskLoopEnabled',v),
      help:'Turn on task looping to repeat the alarm until you complete the selected OpenHabits metrics or reach the follow-up limit.'
    });
    if(tasksOn){
      choices(task,a,'taskIDs',true,refresh);
      num(task,'Check every (min)','taskLoopMin',30);
      flag(task,'Check at first alarm','checkTasksFirstTime',checkFirst(a));
      detail(task,'All selected metrics must be complete to stop task checks. The follow-up limit also applies. Sync OpenHabits to refresh metric names.','When do checks stop?');
    }
    if(rulesOn||tasksOn){
      const r=panel('retry','Follow-up limits','Up to '+(a.maxReschedules??1)+(a.rescheduleMode?' · '+(a.rescheduleWindowMinutes??120)+' min':''));
      const update=()=>{explainer.textContent=followExplanation(a);};
      const limit=num(r,'Maximum follow-ups','maxReschedules',1);
      limit.onchange=keepPosition(refresh);
      const modes=[['smart','Smart'],['fixed','Fixed']];
      if(!a.rescheduleMode)modes.unshift(['','Keep existing']);
      field(r,'Timing',a.rescheduleMode||'',mode=>{
        a.rescheduleMode=mode;
        if(mode==='fixed' && +a.rescheduleIntervalMinutes===0)a.rescheduleIntervalMinutes=10;
      },modes,refresh);
      if(a.rescheduleMode){
        if(rulesOn)num(r,a.rescheduleMode==='smart'?'Minimum retry (min)':'Retry every (min)','rescheduleIntervalMinutes',10).onchange=update;
        num(r,'Time window (min)','rescheduleWindowMinutes',120).onchange=keepPosition(refresh);
      }
      const explainer=el('p',r,followExplanation(a),'guidance');
      detail(r,'Tasks and conditions share the limit. The original alarm and QR retries do not count. Smart uses estimates such as the end of a meeting. Fixed retries at the selected interval.','Smart or fixed timing?');
    }
    button(page,'Review Changes',()=>{
      if(!e)throw Error('Choose a calendar event first.');
      if(!a.alarmName.trim()&&!existing)a.alarmName=e.title;
      if(a.offsetMin==='')throw Error('Enter a number of minutes.');
      if(activeTasks(a) && a.taskLoopMin==null)a.taskLoopMin=30;
      validateAlarm(a);
      confirmEdit(index,a,keepPosition(refresh));
    },'primary');
    if(existing){
      button(page,'Duplicate Alarm',()=>ask({tool:'copy'},result=>{
        const clone=copy(a),names=e.alarms.map(item=>item.alarmName);
        const base=clone.alarmName+' Copy';let n=2;clone.alarmName=base;
        while(names.includes(clone.alarmName))clone.alarmName=base+' '+n++;
        Object.assign(data,result,{duplicate:true});
        original=null;panels.clear();edit(result.index,clone);
      }),'secondary');
      button(page,'Remove Alarm',()=>confirmEdit(index,null,keepPosition(refresh)),'danger');
    }
    button(page,'Cancel',goHome,'back');
  }

  const lines=t=>t.split('\n').map(s=>s.trim()).filter(Boolean);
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
  function actionList(a,key,single){
    const src=a[key]??a[single]??[];
    return Array.isArray(src)?src:[src];
  }
  function actionLabel(item){
    const p=payload(item);
    if(!p)return item.name||'Shortcut';
    const percent=Number.isFinite(p.percent)&&p.percent>=0&&p.percent<=100?p.percent+'%':'Check percentage';
    switch(p.action){
      case 'timer':return p.operation==='cancel'?'Cancel timer':'Start timer · '+p.minutes+' min';
      case 'audio':return p.operation==='volume'?'Set volume · '+percent:'Silent mode · '+p.state;
      case 'cue':return p.operation==='haptic'?'Vibrate':'Play '+p.file;
      case 'focus':return p.name+' · '+p.state;
      case 'display':return p.operation==='brightness'?'Brightness · '+percent:p.operation==='appearance'?'Appearance · '+p.mode:'Color filters · '+p.state;
      case 'open':return 'Open · '+(p.appName||p.url||p.operation.replace(/_/g,' '));
      case 'notification':return [p.mode==='speak'?'Speak':'Notify',p.title,p.message].filter(Boolean).join(' · ');
      case 'openhabits_reminder':return 'Remind · '+(p.metricIDs||[]).map(metricName).join(', ');
      default:return kinds[p.action];
    }
  }
  function reviewFields(a){
    const e=data.event;
    const fire=new Date(Date.parse(a.reference==='end'?e.end:e.start)+minutes(a.offsetMin)*60000);
    const describe=list=>list.map((v,i)=> (i+1)+'. '+actionLabel(v)).join('\n')||'None';
    const qr=activeQR(a),tasks=activeTasks(a),rules=activeRules(a);
    const outcome={
      'Alarm name':a.alarmName,
      'Status':String(a.status||'ON').toUpperCase()==='OFF'?'Off':'On',
      'Alarm time':date(fire)+' · '+clock(fire)+' · '+when(a),
      'QR dismissal':qr?a.qrCodeID:'Off',
      'Auto-dismiss':a.silenceAlarm?'On':'Off',
      'Actions':describe(actionList(a,'shortcutsOnTrigger','shortcutOnTrigger')),
      'Rescheduling rules':rules?'On':'Off',
      'Task looping':tasks?(a.taskIDs||[]).map(metricName).join(', ')||'Choose metrics':'Off'
    };
    if(qr){
      outcome['QR tone']=(String(a.qrSoundPath||'').trim()||'marimba.mp3')+' · '+(a.qrVol??40)+'%';
      outcome['After scanning']=describe(actionList(a,'qrShortcutsOnScan','qrShortcutOnScan'));
    }
    if(tasks)outcome['Task checks']=(checkFirst(a)?'At first alarm':'After first alarm')+' · Every '+(a.taskLoopMin??30)+' min';
    if(rules){
      outcome['Driving Focus']=a.silenceIfDriving==='ON'?'Skip':'Allow';
      outcome['Calendars to avoid']=(a.conflictingCalendars||[]).join(', ')||'None';
      outcome['Location rule']=({whitelist:'Only inside',blacklist:'Outside'})[a.locationMode]||'Off';
      if(a.locationMode && a.locationMode!=='off')outcome['Locations']=(a.locations||[]).map(p=>
        [p[3],p[0]+', '+p[1],(p[2]??a.radiusMeters??50)+' m'].filter(Boolean).join(' · ')).join('\n');
    }
    if(tasks||rules)outcome['Follow-up limits']=followExplanation(a);
    return outcome;
  }
  function changes(card,before,after){
    const old=before?reviewFields(before):{},next=after?reviewFields(after):{};
    let count=0;
    for(const k of new Set([...Object.keys(old),...Object.keys(next)])){
      if(old[k]===next[k])continue;
      if(!before && k!=='Status' && ['Off','None'].includes(next[k]))continue;
      if(before&&after){
        const line=el('div',card,null,'change');
        el('b',line,k);
        for(const [title,value] of [['Before',old[k]],['After',next[k]]]){
          const group=el('div',line);
          el('small',group,title);el('span',group,value||'—');
        }
      }else row(card,k,next[k]||old[k]);
      count++;
    }
    if(before&&after){
      for(const [key,single,label] of [['shortcutsOnTrigger','shortcutOnTrigger','Actions'],['qrShortcutsOnScan','qrShortcutOnScan','After scanning']]){
        if(old[label]===next[label] && JSON.stringify(actionList(before,key,single))!==JSON.stringify(actionList(after,key,single))){
          row(card,label,'Action settings or inputs changed');count++;
        }
      }
      if(!count && JSON.stringify(before)!==JSON.stringify(after))row(card,'Settings','Saved options changed. Alarm time is unchanged.');
    }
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
          }else choices(box,p,'metricIDs',true,form);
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
    card.className='review';
    changes(card,before,a);
    if(!before)tip('This alarm is stored in Calendar Notes. Keep the alarm block intact when editing the event.');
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
    }else if(data.series.uncertain){
      tip('Other events share this title, but Calendar could not confirm they belong to this series. Use Calendar for a series edit.');
    }else tip('No matching future occurrence was found within a year.');
    button(page,'Cancel',goHome,'back');
  }
  if(data.page==='event')openAlarm();
  else if(data.page==='settings')data.setup?setup():data.help?help():prefs();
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
  // Preserve the native calendar objects and the WebView draft independently.
  // Selecting a date loads only display strings. Re-check the target on selection.
  let candidates=[];
  async function editorTool(msg){
    if(view.page!=='event')throw Error('Open an alarm first.');
    if(msg.tool==='copy'){
      if(!selected || view.index>=view.event.alarms.length)throw Error('Select an alarm to duplicate.');
      const next=await alarmEditor(selected,null);
      view=next;
      return next;
    }
    if(msg.tool==='events' || msg.tool==='choose' || msg.tool==='create'){
      if(selected && view.index!==view.event.alarms.length)throw Error('Choose an event for a new alarm.');
      if(msg.tool==='events'){
        const date=dayDate(msg.day);
        const w=await eventsFor({day:msg.day});
        candidates=w.refs;
        return {day:dateKey(date),items:w.window.list.filter(e=>dateKey(new Date(e.start))===msg.day)
          .map(({title,calendar,start,end,allDay,id,issue})=>({title,calendar,start,end,allDay,id,issue}))};
      }
      let choice;
      if(msg.tool==='create'){
        dayDate(msg.day);
        const result=await nativeCard(msg.day,null);
        if(result.error)throw Error(result.error);
        if(!result.saved)return {cancelled:true};
        choice=result.saved;
      }else{
        choice=Number.isInteger(msg.id)&&candidates[msg.id];
        if(!choice)throw Error('Choose an event again.');
      }
      let next;
      try{next=await alarmEditor(choice,null);}
      catch(e){throw Error((msg.tool==='create'?'Event saved. Check Calendar. ':'')+e.message);}
      selected=choice;
      if(msg.tool==='create'){
        showEvent(choice);
        range=null;
        next.created=true;
      }
      view=next;
      return {...next,day:dateKey(new Date(choice.start))};
    }
    return editorDevice(msg);
  }


  async function route(msg) {
    if(view.page==='home' && msg.nav)nav=msg.nav;
    switch(msg.op){
      case 'compose':{
        selected=null;candidates=[];
        view={page:'event',index:0,day:nav.day||dateKey(new Date()),pickFirst:!!msg.pickFirst,
          event:null,series:{},...await editorChoices()};
        break;
      }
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
        break;
      }
      case 'parent':{
        if(!selected)throw Error('Reopen the alarm.');
        const s=selected;
        showEvent(s,{...nav,origin:null});
        return home({},true,s);
      }
      case 'save':{
        if(view.page!=='event' || !selected || view.index!==msg.index || (!msg.alarm && msg.index>=view.event.alarms.length))throw Error('Reopen this event.');
        const s=selected;
        const result=await performEdit(s,msg);
        return home(result,true,nav.tab==='events'?s:null);
      }
      case 'settings':{
        const next=await preferences();prefs=next.prefs;
        view={page:'settings',...next,help:!!msg.help,setup:!!msg.setup};break;
      }
      case 'preferences':{
        if(view.page!=='settings')throw Error('Reopen Settings.');
        saveSettings(prefs,msg.next);
        let notice='Settings saved.';
        try{notice+=' '+await sync();}
        catch(_){return home({notice,error:'Sync again to update Clock.'},true);}
        return home({notice},true);
      }
      case 'demo':
        Safari.open('https://github.com/CopperPanMan/Calendar-Alarms-for-iOS/blob/main/Guides/Demo%20Alarms.md');break;
      case 'guide':case 'editor':
        Safari.open(msg.op==='guide'?'https://github.com/CopperPanMan/Calendar-Alarms-for-iOS/blob/main/Setup%20Guide.md':'https://copperpanman.github.io/Calendar-Alarms-for-iOS/');
        break;
      default:throw Error('Reopen the menu.');
    }
  }
  return async msg=>{
    if(msg.op==='tool'){
      try{return {resume:await editorTool(msg)};}
      catch(e){return {resume:{error:e.message||String(e)}};}
    }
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
    if(data.page==='home')data.missingTones=String(args.queryParameters?.missingTones || '').slice(0,200);
    try {
      const js=data.resume
        ? 'window.caPost=completion;window.caResume(JSON.parse('+JSON.stringify(JSON.stringify(data.resume))+'));'
        : 'window.caPost=completion;(()=>{'+client+'('+draw.toString()+')(JSON.parse('+JSON.stringify(JSON.stringify(data))+'));})()';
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
