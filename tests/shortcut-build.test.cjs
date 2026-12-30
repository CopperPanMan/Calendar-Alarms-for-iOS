const test=require('node:test');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.join(__dirname,'..');
test('native Calendar Alarms builder retains action inputs, verified edits, two scopes and quiet Engine sync',()=>{
 const py=String.raw`
import sys,json,plistlib
sys.path.insert(0,'tools')
from build_calendar_alarms import build
w=build()
a=w['WFWorkflowActions']
assert w==plistlib.loads(plistlib.dumps(w,fmt=plistlib.FMT_BINARY))
assert build()==w
refs=set()
groups=[]
def check(x):
 if isinstance(x,list):
  for v in x:check(v)
 if isinstance(x,dict):
  if 'OutputUUID' in x:assert x['OutputUUID'] in refs,x
  for v in x.values():check(v)
for item in a:
 p=item['WFWorkflowActionParameters']
 check(p)
 if 'UUID' in p:
  assert p['UUID'] not in refs
  refs.add(p['UUID'])
 if 'WFControlFlowMode' in p:
  g=p['GroupingIdentifier']
  if p['WFControlFlowMode']==0:groups.append(g)
  elif p['WFControlFlowMode']==1:assert groups[-1]==g
  else:assert groups.pop()==g
assert not groups
print(json.dumps(a))
`;
 const a=JSON.parse(execFileSync('python3',['-B','-c',py],{cwd:root,encoding:'utf8'}));
 const actions=t=>a.filter(x=>x.WFWorkflowActionIdentifier.endsWith(t)).map(q=>q.WFWorkflowActionParameters);
 const edits=actions('EditEventIntent');
 assert.deepEqual(edits.map(p=>p.span),['this','future']);
 for(const p of edits){
   assert.equal(p.event.Value.VariableName,'SelectedEvent');
   assert.equal(Object.values(p.note.Value.attachmentsByRange)[0].OutputName,'Edit notes');
   for(const k of ['startDate','endDate','title','recurrence','alarms'])assert.equal(p[k],undefined);
 }
 const raw=JSON.stringify(a);
 for(const term of ['ca-edit-','Calendar%20Alarms%20Menu','Selected Day','Edit expected','Edit endISO','Verify','fetch_new_cache','create_alarms'])
   assert.ok(raw.toLowerCase().includes(term.toLowerCase()),term);
 assert(actions('getvalueforkey').some(x=>x.WFDictionaryKey==='menuURL' && x.CustomOutputName==='Open Menu'));
 const calls=actions('runworkflow');
 assert.equal(calls[0].WFInput.Value.OutputName,'No Input');
 assert.equal(calls[1].WFInput.Value.OutputName,'Empty Sync Input');
 assert.equal(calls[2].WFInput.Value.OutputName,'Clock Check');
 assert.equal(calls[3].WFInput.Value.OutputName,'FetchNewCache');
 assert.equal(calls[4].WFInput.Value.OutputName,'PlanEngineInput');
 assert.equal(actions('text.match')[1].WFMatchTextPattern,'^ca-sync-[a-f0-9-]{36}$');
 const imports=actions('text.match')[2];
 assert.equal(imports.WFMatchTextPattern,'^ca-qr-import-[a-f0-9-]{36}$');
 const scans=actions('scanbarcode');
 assert.equal(scans.length,1);
 const output=actions('output').find(p=>JSON.stringify(p).includes(scans[0].UUID));
 assert(output && !JSON.stringify(output).includes('openurl'));
 const tail=require('../tools/background-actions.json');
 assert.deepEqual(a.slice(-tail.length),tail);
 assert.equal(tail[0].WFWorkflowActionParameters.WFInput.Value.Type,'ExtensionInput');
 assert.equal(actions('openurl').filter(x=>JSON.stringify(x).includes('Open Menu')).length,1);
});
