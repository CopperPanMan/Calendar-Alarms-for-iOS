const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const engineSource = fs.readFileSync(require.resolve('../Calendar Alarm Engine.js'), 'utf8');

function functionSource(name) {
  let start = engineSource.indexOf(`function ${name}(`);
  if (engineSource.slice(start - 6, start) === 'async ') start -= 6;
  assert.notEqual(start, -1, `missing function ${name}`);

  const bodyStart = engineSource.indexOf('{', start);
  let depth = 0;
  for (let i = bodyStart; i < engineSource.length; i += 1) {
    if (engineSource[i] === '{') depth += 1;
    if (engineSource[i] === '}') depth -= 1;
    if (depth === 0) return engineSource.slice(start, i + 1);
  }
  throw new Error(`unterminated function ${name}`);
}

function loadTaskLogFunctions(overrides = {}) {
  const context = {
    Set,
    JSON,
    String,
    currentCachedCompletionScope: () => null,
    ...overrides,
  };
  vm.createContext(context);
  vm.runInContext([
    functionSource('taskMetricIsComplete'),
    functionSource('getCompletedTaskMetricIDs'),
    functionSource('completionDayKey'),
    functionSource('completionScopeForReport'),
    functionSource('completionAppliesToEntry'),
    functionSource('completeTaskOccurrence'),
    functionSource('applyTaskLogCompletions'),
  ].join('\n'), context);
  return context;
}

test('task log parsing returns unique completed metric IDs only', () => {
  const { getCompletedTaskMetricIDs } = loadTaskLogFunctions();
  const result = getCompletedTaskMetricIDs(JSON.stringify({
    ok: true,
    metricsByID: [
      { metricID: 'meditationDuration', complete: true },
      { metricID: 'meditationDuration', complete: true },
      { metricID: 'journal', complete: false },
      { metricID: '  exercise  ', complete: true },
      { complete: true },
    ],
  }));

  assert.deepEqual(Array.from(result.ids), ['meditationDuration', 'exercise']);
  assert.equal(result.error, '');
});

test('malformed task log input is non-destructive and reports a warning', async () => {
  const warnings = [];
  const deletions = [];
  const context = loadTaskLogFunctions({
    addError: (message) => warnings.push(message),
    queueDeleteIOSByStoredHHMMIfUnique: (...args) => deletions.push(args),
    clearQRBackupAlarm: () => {},
  });
  const registry = [{ alarmName: 'Meditate', taskIDs: ['meditationDuration'], taskSatisfied: false }];

  await context.applyTaskLogCompletions({ taskLogResponseRaw: '{bad', iosAlarms: [] }, registry);

  assert.equal(registry[0].taskSatisfied, false);
  assert.equal(deletions.length, 0);
  assert.match(warnings[0], /invalid task log response JSON/);
});

test('completed metrics reset matching task loops in their completion scope', async () => {
  const deletions = [];
  const backupsCleared = [];
  const context = loadTaskLogFunctions({
    addError: () => {},
    queueDeleteIOSByStoredHHMMIfUnique: (...args) => deletions.push(args),
    ownedAlarmSlots: (entry) => [entry.nextFireTime],
    setTaskCheck: () => {},
    cancelQRLoop: (entry) => {
      entry.qrActive = false; entry.qrPending = false; entry.qrPendingSince = 0;
      backupsCleared.push(entry);
    },
    retireReplacedAlarms: (entry, previous, ios) => deletions.push([ios, entry.alarmName, entry.nextFireHHMM, previous[0]]),
  });
  const iosAlarms = [{ name: 'Meditate', hh: '07', mm: '30' }];
  const registry = [
    {
      alarmName: 'Meditate',
      calcFireTime: Math.floor(Date.now() / 1000) - 60,
      taskIDs: ['meditationDuration'],
      nextFireHHMM: '07:30',
      nextFireTime: 123,
      taskSatisfied: false,
      qrActive: true,
      qrPending: true,
      qrPendingSince: 100,
    },
    { alarmName: 'Journal', taskIDs: ['journal'], taskSatisfied: false },
  ];
  const response = JSON.stringify({
    ok: true,
    metricsByID: [{ metricID: 'meditationDuration', complete: true }],
  });

  await context.applyTaskLogCompletions({ taskLogResponseRaw: response, iosAlarms }, registry);

  assert.deepEqual(deletions, [[iosAlarms, 'Meditate', '07:30', 123]]);
  assert.equal(backupsCleared.length, 1);
  assert.equal(registry[0].taskSatisfied, true);
  assert.equal(registry[0].taskCheckFirstFireHandled, true);
  assert.equal(registry[0].qrActive, false);
  assert.equal(registry[0].qrPending, false);
  assert.equal(registry[0].qrPendingSince, 0);
  assert.equal(registry[1].taskSatisfied, false);
});

test('task alarm maintenance routes through Calendar Alarms', () => {
  const context = { String, JSON, CALENDAR_ALARMS_ACTIONS: 'Calendar Alarms' };
  vm.createContext(context);
  vm.runInContext(functionSource('makeTaskResetterAction'), context);

  const result = context.makeTaskResetterAction(
    { taskIDs: [' floss ', ''], qrCodeID: 'morning' },
    { name: 'Morning Tasks', hh: '07', mm: '30' },
  );

  assert.equal(result.name, 'Calendar Alarms');
  assert.deepEqual(JSON.parse(result.input[0]), {
    action: 'task_alarm_reset',
    taskLoopMetricIDs: ['floss'],
    qrCodeID: 'morning',
    alarmToDelete: { name: 'Morning Tasks', hh: '07', mm: '30' },
  });
});
