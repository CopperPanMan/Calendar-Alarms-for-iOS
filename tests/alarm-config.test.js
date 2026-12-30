const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACTIONS_SHORTCUT_NAME,
  defaultAlarm,
  newActionShortcut,
  normalizeAlarm,
  cleanAlarm,
  moveItem,
  duplicateAlarm,
  extractAlarmArray,
  formatCalendarNotes,
  normalizeSoundPath,
} = require('../docs/alarm-config.js');

test('sound paths export relative to the Calendar Alarms root', () => {
  assert.equal(normalizeSoundPath('marimba.mp3'), 'Alarm Tones/marimba.mp3');
  assert.equal(normalizeSoundPath('Alarm Tones/ocean.mp3'), 'Alarm Tones/ocean.mp3');
  assert.equal(
    normalizeSoundPath('Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones/sonar.mp3'),
    'Alarm Tones/sonar.mp3',
  );

  const alarm = renderReady({
    qrSoundPath: 'siren.mp3',
  });
  const cue = newActionShortcut('cue');
  cue.action = { action: 'cue', operation: 'sound', file: 'spring forest.mp3' };
  alarm.shortcutsOnTrigger.push(cue);
  const output = cleanAlarm(alarm);
  assert.equal(output.qrSoundPath, 'Alarm Tones/siren.mp3');
  assert.equal(JSON.parse(output.shortcutsOnTrigger[0].input[0]).file, 'Alarm Tones/spring forest.mp3');
});

test('Calendar Notes output links to the editor above and below the JSON', () => {
  const url = 'https://example.com/editor';
  const alarms = [{ alarmName: 'Wake up', input: ['value with [brackets]'] }];
  const output = formatCalendarNotes(alarms, url);

  assert.equal(output, `${url}\n\n${JSON.stringify(alarms, null, 2)}\n\n${url}`);
  assert.deepEqual(extractAlarmArray(output), alarms);
});

test('alarm arrays can be extracted from likely full Notes content', () => {
  const alarms = [{ alarmName: 'Leave', shortcutsOnTrigger: [{ input: ['[nested]'] }] }];
  const notes = `Meeting details [not JSON]\n${JSON.stringify(alarms)}\nhttps://example.com/editor`;

  assert.deepEqual(extractAlarmArray(notes), alarms);
  assert.deepEqual(extractAlarmArray('[]'), []);
  assert.equal(extractAlarmArray('notes without alarms'), null);
});

test('duplicating an alarm creates an independently editable copy', () => {
  const original = normalizeAlarm({ alarmName: 'Wake up', locations: [{ lat: 1, lon: 2, radius: 3, name: 'Home' }] });
  const duplicate = duplicateAlarm(original);

  assert.equal(duplicate.alarmName, 'Wake up Copy');
  assert.deepEqual(duplicate.locations, original.locations);
  duplicate.locations[0].name = 'Elsewhere';
  assert.equal(original.locations[0].name, 'Home');
});

test('duplicating an imported alarm preserves reminder actions and custom input types', () => {
  const original = normalizeAlarm({alarmName: 'Dinner',
    shortcutsOnTrigger: [{name: ACTIONS_SHORTCUT_NAME,
      input: [JSON.stringify({action: 'openhabits_reminder', metricIDs: ['dinner'], mode: 'both'})]}],
    qrShortcutsOnScan: [{name: 'Example', input: [0, 'dinner']}],
  });
  const duplicate = duplicateAlarm(original);
  assert.deepEqual(cleanAlarm(duplicate), {...cleanAlarm(original), alarmName: 'Dinner Copy'});
  assert.equal(duplicate.shortcutsOnTrigger[0].editorType, 'openhabits_reminder');
  duplicate.shortcutsOnTrigger[0].action.metricIDs.push('exercise');
  duplicate.qrShortcutsOnScan[0].input[0].value = 9;
  assert.deepEqual(original.shortcutsOnTrigger[0].action.metricIDs, ['dinner']);
  assert.equal(original.qrShortcutsOnScan[0].input[0].value, 0);
});

test('duplicating an alarm preserves newly created built-in actions', () => {
  const original = normalizeAlarm(defaultAlarm());
  original.shortcutsOnTrigger.push(newActionShortcut('openhabits_reminder'));
  original.shortcutsOnTrigger[0].action.metricIDs = ['dinner'];
  original.qrShortcutsOnScan.push(newActionShortcut('notification'));
  original.qrShortcutsOnScan[0].action.message = 'Done';
  const duplicate = duplicateAlarm(original);
  assert.deepEqual(cleanAlarm(duplicate), {...cleanAlarm(original), alarmName: 'New Alarm Copy'});
  duplicate.qrShortcutsOnScan[0].action.message = 'Changed';
  assert.equal(original.qrShortcutsOnScan[0].action.message, 'Done');
});

function renderReady(raw) {
  const alarm = normalizeAlarm(raw);
  const fixed = typeof alarm.reschedMinutes === 'number';
  alarm.reschedType = fixed ? 'fixed' : 'range';
  alarm.reschedFixed = fixed ? alarm.reschedMinutes : 10;
  alarm.reschedMin = fixed ? 10 : alarm.reschedMinutes.min;
  alarm.reschedMax = fixed ? 45 : alarm.reschedMinutes.max;
  return alarm;
}

test('deleting the last shortcut removes its key from exported JSON', () => {
  const alarm = renderReady({
    alarmName: 'Wake up',
    shortcutsOnTrigger: [{ name: 'Lights', input: ['bedroom'] }],
    qrShortcutsOnScan: [{ name: 'Coffee', input: [] }],
  });

  alarm.shortcutsOnTrigger.splice(0, 1);
  alarm.qrShortcutsOnScan.splice(0, 1);

  const output = cleanAlarm(alarm);
  assert.equal('shortcutsOnTrigger' in output, false);
  assert.equal('qrShortcutsOnScan' in output, false);
});

test('normalization and export retain supported values and optional location labels', () => {
  const alarm = renderReady({
    alarmName: 'Round trip',
    qrSoundLen: 3.75,
    locations: [[0, -73.9, 25, 'Home']],
    shortcutsOnTrigger: [{ name: 'Count', input: [0, 'text'] }],
  });

  const output = cleanAlarm(alarm);
  assert.equal('qrSoundLen' in output, false);
  assert.deepEqual(output.locations, [[0, -73.9, 25, 'Home']]);
  assert.deepEqual(cleanAlarm(normalizeAlarm(output)).locations, output.locations);
  assert.deepEqual(output.shortcutsOnTrigger, [{ name: 'Count', input: [0, 'text'] }]);
});

test('malformed collection values normalize to editable empty lists', () => {
  const alarm = normalizeAlarm({
    alarmName: 'Safe',
    shortcutsOnTrigger: 'not-an-array',
    qrShortcutsOnScan: null,
    locations: {},
    conflictingCalendars: false,
    taskIDs: 'task',
  });

  assert.deepEqual(alarm.shortcutsOnTrigger, []);
  assert.deepEqual(alarm.qrShortcutsOnScan, []);
  assert.deepEqual(alarm.locations, []);
  assert.deepEqual(alarm.conflictingCalendars, []);
  assert.deepEqual(alarm.taskIDs, []);
});

test('moveItem rejects invalid indexes without corrupting a list', () => {
  const values = ['first', 'second', 'third'];
  assert.equal(moveItem(values, -1, 1), false);
  assert.equal(moveItem(values, 0, 99), false);
  assert.deepEqual(values, ['first', 'second', 'third']);
  assert.equal(moveItem(values, 0, 2), true);
  assert.deepEqual(values, ['second', 'third', 'first']);
});

test('new alarms can be normalized and exported', () => {
  const output = cleanAlarm(renderReady(defaultAlarm()));
  assert.equal(output.alarmName, 'New Alarm');
  assert.equal(output.status, 'ON');
  assert.equal(output.rescheduleMode, 'smart');
  assert.equal(output.rescheduleIntervalMinutes, 10);
  assert.equal(output.rescheduleWindowMinutes, 120);
});

test('built-in actions serialize as one JSON string for Calendar Alarms Actions', () => {
  const alarm = renderReady(defaultAlarm());
  const shortcut = newActionShortcut('display');
  shortcut.action = { action: 'display', operation: 'brightness', percent: 30 };
  alarm.shortcutsOnTrigger.push(shortcut);

  const [exported] = cleanAlarm(alarm).shortcutsOnTrigger;
  assert.equal(exported.name, ACTIONS_SHORTCUT_NAME);
  assert.equal(exported.input.length, 1);
  assert.deepEqual(JSON.parse(exported.input[0]), {
    action: 'display',
    operation: 'brightness',
    percent: 30,
  });
});

test('new notifications default to show mode without a duplicate title', () => {
  const shortcut = newActionShortcut('notification');
  assert.deepEqual(shortcut.action, { action: 'notification', message: '', mode: 'show', speechVolume: 50 });
  assert.equal('title' in shortcut.action, false);
});

test('valid Calendar Alarms Actions payloads load into the typed editor model', () => {
  const alarm = normalizeAlarm({
    shortcutsOnTrigger: [{
      name: ACTIONS_SHORTCUT_NAME,
      input: [JSON.stringify({ action: 'notification', message: 'Leave now', mode: 'both' })],
    }],
  });

  assert.equal(alarm.shortcutsOnTrigger[0].editorType, 'notification');
  assert.deepEqual(alarm.shortcutsOnTrigger[0].action, {
    action: 'notification',
    message: 'Leave now',
    mode: 'both',
    speechVolume: 50,
  });
});

test('malformed and internal Calendar Alarms Actions payloads remain raw custom shortcuts', () => {
  const alarm = normalizeAlarm({
    shortcutsOnTrigger: [
      { name: ACTIONS_SHORTCUT_NAME, input: ['not json'] },
      { name: ACTIONS_SHORTCUT_NAME, input: [JSON.stringify({ action: 'task_alarm_reset' })] },
    ],
  });

  assert.deepEqual(alarm.shortcutsOnTrigger.map((item) => item.editorType), ['custom', 'custom']);
});

test('context toggle retains disabled rules across export and reload', () => {
  const alarm = renderReady({silenceIfDriving: 'ON', locationMode: 'whitelist', locations: [[1, 2, 50]],
    conflictingCalendars: ['Work'], taskIDs: ['work'], maxReschedules: 2});
  assert.equal(alarm.contextEnabled, true);
  alarm.contextEnabled = false;
  const output = cleanAlarm(alarm);
  assert.equal(output.contextEnabled, false);
  const restored = normalizeAlarm(output);
  assert.equal(restored.contextEnabled, false);
  assert.deepEqual(restored.conflictingCalendars, ['Work']);
  assert.equal(restored.silenceIfDriving, 'ON');
  assert.deepEqual(restored.locations.map(loc => [loc.lat, loc.lon, loc.radius]), [[1, 2, 50]]);
  assert.deepEqual(output.taskIDs, ['work']);
  assert.equal(output.maxReschedules, 2);
  alarm.contextEnabled = true;
  assert.deepEqual(cleanAlarm(alarm).conflictingCalendars, ['Work']);
  assert.equal(defaultAlarm().contextEnabled, false);
});

test('zero conflict/travel maximum survives export', () => {
  const alarm = renderReady({reschedMinutes: {min: 0, max: 0}});
  assert.deepEqual(cleanAlarm(alarm).reschedMinutes, {min: 0, max: 0});
});

test('task looping starts off for new alarms and preserves legacy metric-based activation', () => {
  assert.equal(normalizeAlarm(defaultAlarm()).taskLoopEnabled, false);
  assert.equal(normalizeAlarm({taskIDs: ['floss']}).taskLoopEnabled, true);
  assert.equal(normalizeAlarm({taskIDs: [' ']}).taskLoopEnabled, false);
  assert.equal(normalizeAlarm({taskLoopEnabled: true}).taskLoopEnabled, true);
});

test('task toggle retains disabled metrics, cadence and first-check settings across export and reload', () => {
  const alarm = normalizeAlarm({taskIDs: ['floss', 'walk'], taskLoopMin: 21,
    checkTasksFirstTime: false, maxReschedules: 4});
  alarm.taskLoopEnabled = false;
  const restored = normalizeAlarm(cleanAlarm(alarm));
  assert.equal(restored.taskLoopEnabled, false);
  assert.deepEqual(restored.taskIDs, ['floss', 'walk']);
  assert.equal(restored.taskLoopMin, 21);
  assert.equal(restored.checkTasksFirstTime, false);
  assert.equal(restored.maxReschedules, 4);
  restored.taskLoopEnabled = true;
  assert.deepEqual(cleanAlarm(restored).taskIDs, ['floss', 'walk']);
});


test('legacy timing stays in its original form unless a mode is explicitly chosen', () => {
  for (const value of [30, {min: 0, max: 500}]) {
    const alarm = normalizeAlarm({alarmName: 'Imported', reschedMinutes: value});
    assert.equal(alarm.rescheduleMode, 'legacy');
    assert.deepEqual(cleanAlarm(alarm).reschedMinutes, value);
    assert.equal('rescheduleWindowMinutes' in cleanAlarm(alarm), false);
    alarm.rescheduleMode = 'fixed';
    const upgraded = cleanAlarm(alarm);
    assert.equal(upgraded.rescheduleMode, 'fixed');
    assert.equal(upgraded.rescheduleWindowMinutes, 120);
    assert.equal('reschedMinutes' in upgraded, false);
  }
});

test('new mode, zero smart interval and zero window round-trip', () => {
  const alarm = normalizeAlarm({...defaultAlarm(), rescheduleIntervalMinutes: 0, rescheduleWindowMinutes: 0});
  const restored = normalizeAlarm(cleanAlarm(alarm));
  assert.equal(restored.rescheduleMode, 'smart');
  assert.equal(restored.rescheduleIntervalMinutes, 0);
  assert.equal(restored.rescheduleWindowMinutes, 0);
});

test('the web editor imports the previous built-in name and exports Calendar Alarms', () => {
  const existing = { name: 'Calendar Alarms Actions', input: [JSON.stringify({ action: 'cue', operation: 'haptic' })] };
  const alarm = normalizeAlarm({ alarmName: 'Example', shortcutsOnTrigger: [existing], qrShortcutsOnScan: [existing], qrCodeID: 'desk' });
  const exported = cleanAlarm(alarm);
  for (const key of ['shortcutsOnTrigger', 'qrShortcutsOnScan']) {
    assert.equal(alarm[key][0].editorType, 'cue');
    assert.equal(exported[key][0].name, 'Calendar Alarms');
    assert.deepEqual(exported[key][0].input, existing.input);
  }
});

test('unnamed locations stay compatible and named locations round-trip between phone and web',()=>{
  const value=renderReady({locations:[[0,5,30],[0,0,50,'Home, east'],[-45,1,10,'  ']]});
  assert.deepEqual(cleanAlarm(value).locations,[[0,5,30],[0,0,50,'Home, east'],[-45,1,10]]);
});
