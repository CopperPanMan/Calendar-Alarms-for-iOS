const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync(require.resolve('../Inline Scriptable/Calendar Alarms Installer.js'),'utf8');
const disk=new Map(), calls=[];
const fm={documentsDirectory:()=>'/scripts',bookmarkedPath:()=>'/Shortcuts',bookmarkExists:()=>true,
 joinPath:(a,b)=>a+'/'+b,fileExists:p=>disk.has(p),createDirectory:p=>disk.set(p,'DIR'),isDirectory:p=>disk.get(p)==='DIR',
 readString:p=>disk.get(p),remove:p=>disk.delete(p),
 writeString:(p,v)=>disk.set(p,v),write:(p,v)=>disk.set(p,v)};
let fail=false, unavailable='';
class Request {constructor(url){this.url=url;this.response={statusCode:200};}
 async loadString(){calls.push(this.url);if(fail&&this.url.includes('Runtime')){this.response.statusCode=404;return 'missing';}return '//'.padEnd(110,' ')+'\nScript.setShortcutOutput({});';}
 async load(){
   calls.push(this.url);
   if(unavailable && this.url.includes(unavailable))this.response.statusCode=503;
   return {length:10};
 }}
async function run(code=source){let output;await vm.runInNewContext('(async()=>{'+code+'})()',{
 FileManager:{iCloud:()=>fm,local:()=>fm},Request,Script:{setShortcutOutput:r=>output=JSON.parse(r)}});return output;}
(async()=>{
 let r=await run();assert.equal(r.ok,true);assert.equal(r.installed.length,4);assert.equal(r.soundsInstalled.length,6);assert.equal(calls.length,10);
 assert(r.installed.includes('Calendar Alarms Runtime.js'));assert(calls.every(u=>u.startsWith('https://raw.githubusercontent.com/')));
 disk.set('/scripts/Calendar Alarm Engine.js','USER EXISTING');calls.length=0;
 r=await run();assert.equal(calls.length,0);assert.equal(r.alreadyPresent.length,4);assert.equal(r.soundsAlreadyPresent.length,6);assert.equal(disk.get('/scripts/Calendar Alarm Engine.js'),'USER EXISTING');
 disk.delete('/scripts/Calendar Alarms Runtime.js');fail=true;r=await run();assert.equal(r.ok,false);assert(r.errors.some(e=>e.includes('Runtime')));assert(!disk.has('/scripts/Calendar Alarms Runtime.js'));
 fail=false;
 const marker='/scripts/.calendar-alarms-release.txt'; disk.delete(marker);
 disk.set('/scripts/Calendar Alarm Engine 2.js','old alias');
 const bundle={version:'next',sources:Object.fromEntries(['Calendar Alarm Engine.js','Calendar Alarm QR Scanner.js',
   'Calendar Alarms Runtime.js','Calendar Alarms Menu.js'].map(name=>[name,fs.readFileSync(require.resolve('../'+name),'utf8')]))};
 const upgrade=()=>run(source.replace('/* CALENDAR_ALARMS_SOURCES */ null',()=>JSON.stringify(bundle)));
 const initial=new Map(disk);
 const write=fm.writeString;
 fm.writeString=(p,v)=>{if(p==='/scripts/Calendar Alarms Runtime.js')throw Error('disk full'); write(p,v);};
 r=await upgrade();assert.equal(r.menuStatus,'stop');assert(!disk.has(marker));
 for(const [p,v] of initial) assert.equal(disk.get(p),v);
 fm.writeString=write;
 calls.length=0;
 r=await upgrade();assert.equal(r.menuStatus,'ready');assert.equal(calls.length,0);
 assert.equal(disk.get(marker),'next');
 assert.equal(disk.get(r.backup+'/Calendar Alarm Engine.js'),'USER EXISTING');
 assert.equal(disk.get('/scripts/Calendar Alarm Engine 2.js'),bundle.sources['Calendar Alarm Engine.js']);
 assert.equal(r.updated.length,4);assert.equal(r.installed.length,1);
 disk.set('/scripts/Calendar Alarm Engine.js','local customization');
 r=await upgrade();assert.equal(r.alreadyPresent.length,5);assert.equal(disk.get('/scripts/Calendar Alarm Engine.js'),'local customization');
 // Simulate a first launch with no scripts and one unavailable optional download.
 disk.clear();calls.length=0;unavailable='spring%20forest';
 r=await upgrade();
 assert.equal(r.menuStatus,'ready');assert.equal(r.ok,true);assert.equal(r.installed.length,4);
 assert.equal(r.soundsInstalled.length,5);assert.deepEqual(r.soundsMissing,['spring forest.mp3']);
 assert.equal(new URL(r.menuURL).searchParams.get('missingTones'),'spring forest.mp3');
 assert.match(r.warnings[0],/503/);assert.deepEqual(r.errors,[]);
 calls.length=0;unavailable='';
 r=await upgrade();assert.equal(calls.length,1);assert.deepEqual(r.soundsInstalled,['spring forest.mp3']);
 assert.equal(r.menuURL,'scriptable:///run/Calendar%20Alarms%20Menu');assert.equal(r.alreadyPresent.length,4);
 disk.clear();unavailable='.mp3';
 r=await upgrade();assert.equal(r.soundsMissing.length,6);assert.equal(r.menuStatus,'ready');
 assert.equal(r.installed.length,4);
 fm.bookmarkExists=()=>false;
 r=await upgrade();assert.equal(r.menuStatus,'stop');assert.match(r.errors[0],/bookmark/);
 console.log('PASS: verified upgrade, rollback, backups, offline re-open and preserved tones.');
})().catch(e=>{console.error(e);process.exitCode=1;});
