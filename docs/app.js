const alarmsContainer = document.getElementById('alarmsContainer');
const alarmTemplate = document.getElementById('alarmCardTemplate');
const jsonInput = document.getElementById('jsonInput');
const jsonOutput = document.getElementById('jsonOutput');
const loadStatus = document.getElementById('loadStatus');
const copyStatus = document.getElementById('copyStatus');
const emptyState = document.getElementById('emptyState');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');

const { BUILT_IN_SOUNDS, selectSound, PUBLIC_ACTIONS, defaultAlarm, defaultAction, newActionShortcut, normalizeAlarm, cleanAlarm, moveItem, duplicateAlarm, extractAlarmArray, formatCalendarNotes } = AlarmConfig;
const { buildQrShortcutUrl, validateQrCodeID } = QrTools;
const EDITOR_URL = 'https://copperpanman.github.io/Calendar-Alarms-for-iOS/';
const SOUND_PREVIEW_URL = 'https://raw.githubusercontent.com/CopperPanMan/Calendar-Alarms-for-iOS/main/qr%20alarm%20ringtones/';

let alarms = [];
let activeDrag = null;
const openSectionsByAlarm = new WeakMap();
let history = [];
let historyIndex = -1;
let isNavigatingHistory = false;
let soundPreviewAudio = null;
let soundPreviewButton = null;

function stopSoundPreview() {
  if (soundPreviewAudio) {
    soundPreviewAudio.pause();
    soundPreviewAudio.currentTime = 0;
  }
  if (soundPreviewButton) {
    soundPreviewButton.textContent = '▶';
    soundPreviewButton.setAttribute('aria-label', 'Play QR sound preview');
    soundPreviewButton.title = 'Play sound preview';
  }
  soundPreviewAudio = null;
  soundPreviewButton = null;
}

function setupSoundPicker(card, alarm) {
  const select = card.querySelector('[data-sound-choice]');
  const custom = card.querySelector('[data-custom-sound]');
  const customSettings = card.querySelector('[data-custom-sound-settings]');
  BUILT_IN_SOUNDS.forEach(([file, label]) => select.add(new Option(label, file), select.lastElementChild));
  select.value = alarm.qrSoundChoice;
  custom.value = alarm.customQrSoundPath;
  customSettings.hidden = select.value !== 'custom';
  select.addEventListener('change', () => {
    selectSound(alarm, select.value);
    custom.value = alarm.customQrSoundPath;
    customSettings.hidden = select.value !== 'custom';
    updateOutput();
  });
  custom.addEventListener('input', () => {
    alarm.customQrSoundPath = custom.value;
    alarm.qrSoundPath = custom.value;
    updateOutput();
  });
}

function setupSoundPreview(card) {
  const input = card.querySelector('[data-sound-choice]');
  const button = card.querySelector('.sound-preview-btn');
  const status = card.querySelector('.sound-preview-status');
  const builtInSounds = new Set(BUILT_IN_SOUNDS.map(([file]) => file));

  const updateAvailability = () => {
    const isBuiltIn = builtInSounds.has(input.value.trim());
    button.disabled = !isBuiltIn;
    button.title = isBuiltIn ? 'Play sound preview' : 'Preview is available for built-in sounds';
    status.textContent = '';
    if (soundPreviewButton === button) stopSoundPreview();
  };

  input.addEventListener('change', updateAvailability);
  button.addEventListener('click', async () => {
    if (soundPreviewButton === button) {
      stopSoundPreview();
      return;
    }

    stopSoundPreview();
    const filename = input.value.trim();
    const audio = new Audio(`${SOUND_PREVIEW_URL}${encodeURIComponent(filename)}`);
    soundPreviewAudio = audio;
    soundPreviewButton = button;
    button.textContent = '■';
    button.setAttribute('aria-label', 'Stop QR sound preview');
    button.title = 'Stop sound preview';
    status.textContent = '';
    const stopIfCurrent = () => {
      if (soundPreviewAudio === audio) stopSoundPreview();
    };
    audio.addEventListener('ended', stopIfCurrent, { once: true });
    audio.addEventListener('error', () => {
      if (soundPreviewAudio !== audio) return;
      status.textContent = 'The sound preview could not be played.';
      stopSoundPreview();
    }, { once: true });
    try {
      await audio.play();
    } catch {
      if (soundPreviewAudio !== audio) return;
      status.textContent = 'The sound preview could not be played.';
      stopSoundPreview();
    }
  });

  updateAvailability();
}

function downloadDataUrl(filename, url) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  link.click();
}

function qrFilename(id, extension) {
  return `calendar-alarm-${id}.${extension}`;
}

function createQrCode(url) {
  if (typeof qrcode !== 'function') throw new Error('The QR generator could not be loaded. Check your connection and try again.');
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  return code;
}

function setupQrGenerator(card, alarm) {
  const toggle = card.querySelector('.qr-toggle-btn');
  const panel = card.querySelector('.qr-preview-panel');
  const preview = card.querySelector('.qr-preview');
  const message = card.querySelector('.qr-message');
  const urlInput = card.querySelector('.qr-url');
  const sharedNote = card.querySelector('.qr-shared-note');
  const actionButtons = card.querySelectorAll('.qr-preview-panel button');
  let code = null;

  const refresh = () => {
    preview.innerHTML = '';
    urlInput.value = '';
    sharedNote.textContent = '';
    code = null;
    preview.hidden = true;
    actionButtons.forEach((button) => { button.disabled = true; });
    const error = validateQrCodeID(alarm.qrCodeID);
    if (error) {
      setStatus(message, error, 'error');
      return;
    }
    try {
      const url = buildQrShortcutUrl(alarm.qrCodeID);
      code = createQrCode(url);
      preview.innerHTML = code.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
      preview.hidden = false;
      actionButtons.forEach((button) => { button.disabled = false; });
      urlInput.value = url;
      const matching = alarms.filter((item) => item.qrCodeID === alarm.qrCodeID).length;
      sharedNote.textContent = matching > 1
        ? `Shared by ${matching} alarms. Scanning this code silences every active alarm using this ID.`
        : `Scanning this code silences any active alarm using “${alarm.qrCodeID}”.`;
      setStatus(message, `QR code for “${alarm.qrCodeID}”.`, 'success');
    } catch (error) {
      setStatus(message, error.message, 'error');
    }
  };

  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.textContent = panel.hidden ? 'Show QR Code' : 'Hide QR Code';
    if (!panel.hidden) refresh();
  });

  card.querySelector('[data-field="qrCodeID"]').addEventListener('input', () => {
    if (!panel.hidden) refresh();
  });
  card.querySelector('.qr-download-png').addEventListener('click', () => {
    if (code) downloadDataUrl(qrFilename(alarm.qrCodeID, 'png'), code.createDataURL(8, 32));
  });
  card.querySelector('.qr-download-svg').addEventListener('click', () => {
    if (!code) return;
    const blob = new Blob([code.createSvgTag({ cellSize: 8, margin: 4, scalable: true })], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(qrFilename(alarm.qrCodeID, 'svg'), url);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  });
  card.querySelector('.qr-copy-link').addEventListener('click', async () => {
    if (!urlInput.value) return;
    try {
      await navigator.clipboard.writeText(urlInput.value);
      setStatus(message, 'QR destination copied to clipboard.', 'success');
    } catch {
      urlInput.focus();
      urlInput.select();
      setStatus(message, 'Clipboard access failed. The destination is selected so you can copy it manually.', 'error');
    }
  });
  card.querySelector('.qr-print').addEventListener('click', () => {
    if (!code) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setStatus(message, 'Allow pop-ups to print this QR code.', 'error');
      return;
    }
    printWindow.opener = null;
    printWindow.document.write(`<!doctype html><title>Calendar Alarm QR — ${alarm.qrCodeID}</title><style>body{text-align:center;font:20px system-ui;padding:2rem}svg{width:min(80vw,600px);height:auto}</style><h1>${alarm.qrCodeID}</h1>${code.createSvgTag({ cellSize: 8, margin: 4, scalable: true })}<p>Scan to silence Calendar Alarms using this ID.</p><script>onload=()=>print()<\/script>`);
    printWindow.document.close();
  });
}

function preserveSectionState() {
  const cards = Array.from(alarmsContainer.querySelectorAll('.alarm-card'));
  cards.forEach((card, index) => {
    const state = Object.fromEntries(Array.from(card.querySelectorAll('[data-disclosure]'),
      (details) => [details.dataset.disclosure, details.open]));
    openSectionsByAlarm.set(card.alarm, state);
    // History restores new objects; carry the current view over by position.
    if (isNavigatingHistory && alarms[index]) openSectionsByAlarm.set(alarms[index], state);
  });
}

function updateAlarmSections(card, alarm) {
  const count = (items) => items.filter((item) => String(item).trim()).length;
  const summary = (section, text) => {
    card.querySelector(`[data-section-summary="${section}"]`).textContent = text;
  };
  const qrID = String(alarm.qrCodeID ?? '').trim();
  summary('qr', alarm.qrEnabled
    ? `On · ${qrID ? `Scan to dismiss · ${qrID}` : 'Enter a QR Code ID'}`
    : `Off${qrID ? ' · Settings saved' : ''}`);
  const actions = alarm.shortcutsOnTrigger.length;
  summary('actions', `${actions ? `${actions} action${actions === 1 ? '' : 's'} on trigger` : 'No actions'} · Auto-dismiss ${alarm.silenceAlarm ? 'on' : 'off'}`);
  const rules = [];
  if (alarm.silenceIfDriving === 'ON') rules.push('Driving');
  if (alarm.locationMode !== 'off') rules.push(`${alarm.locations.length} location${alarm.locations.length === 1 ? '' : 's'}`);
  const calendars = count(alarm.conflictingCalendars);
  if (calendars) rules.push(`${calendars} calendar${calendars === 1 ? '' : 's'}`);
  summary('rescheduling', alarm.contextEnabled
    ? `On · ${rules.join(' · ') || 'Choose rules'}`
    : `Off${rules.length || alarm.locations.length ? ' · Rules saved' : ''}`);
  const tasks = count(alarm.taskIDs);
  summary('task', alarm.taskLoopEnabled
    ? `On · ${tasks ? `${tasks} metric${tasks === 1 ? '' : 's'} · Every ${alarm.taskLoopMin} min` : 'Add Metric IDs to repeat'}`
    : `Off${tasks ? ` · ${tasks} saved metric${tasks === 1 ? '' : 's'}` : ''}`);
  summary('limits', `Up to ${alarm.maxReschedules} follow-ups · ${alarm.rescheduleMode === 'legacy'
    ? 'Existing timing' : `${alarm.rescheduleWindowMinutes} min window`}`);
  card.querySelector('[data-qr-settings]').hidden = !alarm.qrEnabled;
  card.querySelector('[data-task-settings]').hidden = !alarm.taskLoopEnabled;
  card.querySelector('[data-section="limits"]').hidden = !alarm.contextEnabled && !alarm.taskLoopEnabled;
}

function setupAlarmSections(card, alarm) {
  const saved = openSectionsByAlarm.get(alarm) || {};
  card.querySelectorAll('[data-disclosure]').forEach((details) => {
    details.open = !!saved[details.dataset.disclosure];
  });
  card.addEventListener('input', (event) => {
    const section = {qrEnabled: 'qr', contextEnabled: 'rescheduling', taskLoopEnabled: 'task'}[event.target.dataset.field];
    if (section && event.target.checked) card.querySelector(`[data-disclosure="${section}"]`).open = true;
    if (section === 'qr' && !event.target.checked && soundPreviewButton === card.querySelector('.sound-preview-btn')) stopSoundPreview();
    updateAlarmSections(card, alarm);
  });
  updateAlarmSections(card, alarm);
}

function setStatus(el, message, type = '') {
  el.textContent = message;
  el.classList.remove('error', 'success');
  if (type) el.classList.add(type);
}

function snapshotState() {
  return JSON.stringify(alarms);
}

function updateHistoryButtons() {
  undoBtn.disabled = historyIndex <= 0;
  redoBtn.disabled = historyIndex >= history.length - 1;
}

function pushHistorySnapshot() {
  if (isNavigatingHistory) return;
  const snapshot = snapshotState();
  if (history[historyIndex] === snapshot) {
    updateHistoryButtons();
    return;
  }
  history = history.slice(0, historyIndex + 1);
  history.push(snapshot);
  historyIndex = history.length - 1;
  updateHistoryButtons();
}

function restoreHistoryAt(index) {
  if (index < 0 || index >= history.length) return;
  isNavigatingHistory = true;
  historyIndex = index;
  // Snapshots already contain editor state, including typed action payloads.
  alarms = JSON.parse(history[historyIndex]);
  render();
  updateOutput();
  isNavigatingHistory = false;
  updateHistoryButtons();
}

function renderAfterMutation() {
  render();
  updateOutput();
}

const ACTION_LABELS = {
  notification: 'Notification',
  timer: 'Timer',
  focus: 'Focus',
  display: 'Display',
  open: 'Open App / URL / Screen',
  openhabits_reminder: 'OpenHabits Reminder',
  audio: 'Volume / Audio',
  cue: 'Cue',
};

const ACTION_HELP = {
  notification: 'Shows a notification, speaks its message, or does both. Do Not Disturb silences speech and shows the message as text instead.',
  timer: 'Starts a timer for the chosen number of minutes, or cancels the current timer.',
  focus: 'Turns a named Focus mode on or off.',
  display: 'Changes Color Filters, screen brightness, or light/dark appearance.',
  open: 'Opens an app or URL, goes to the Home Screen, or locks the device.',
  openhabits_reminder: 'Shows or speaks reminders to log your OpenHabits metrics, automatically skipping completed metrics.',
  audio: 'Changes media volume or turns Silent Mode on or off.',
  cue: 'Plays a haptic or a sound file from Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones.',
  custom: 'Runs the named Apple Shortcut and passes the configured text or number inputs to it.',
};

function helpIcon(description) {
  return `<span class="help" tabindex="0" data-tip="${description}">?</span>`;
}

function actionField(label, field, type = 'text', attributes = '') {
  return `<label>${label}<input type="${type}" data-action-field="${field}" ${attributes} /></label>`;
}

function actionSelect(label, field, options) {
  return `<label>${label}<select data-action-field="${field}" required>${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select></label>`;
}

function speechOutputFields(payload) {
  const output = actionSelect('Output', 'mode', [['show', 'Show'], ['speak', 'Speak'], ['both', 'Speak + Show']]);
  const volume = ['speak', 'both'].includes(payload.mode)
    ? actionField(`Speech Volume (%) ${helpIcon('Sets media volume immediately before speaking. Defaults to 50%. This volume remains afterward; QR alarm sounds use their own volume.')}`, 'speechVolume', 'number', 'min="0" max="100" step="any" required')
    : '';
  return `<div class="grid two-col speech-output">${output}${volume}</div>`;
}

function renderActionEditor(container, item, rerender) {
  const payload = item.action;
  let fields = '';
  switch (item.editorType) {
    case 'notification':
      fields = `${actionField('Message', 'message', 'text', 'required')}${speechOutputFields(payload)}${actionField('Title (optional)', 'title')}`;
      break;
    case 'timer':
      fields = `${actionSelect('Operation', 'operation', [['start', 'Start'], ['cancel', 'Cancel']])}${payload.operation === 'start' ? actionField('Minutes', 'minutes', 'number', 'min="0" step="any" required') : ''}`;
      break;
    case 'focus':
      fields = `${actionField('Focus Name', 'name', 'text', 'required')}${actionSelect('State', 'state', [['on', 'On'], ['off', 'Off']])}`;
      break;
    case 'display':
      fields = actionSelect('Operation', 'operation', [['color_filters', 'Color Filters'], ['brightness', 'Brightness'], ['appearance', 'Appearance']]);
      if (payload.operation === 'color_filters') fields += actionSelect('State', 'state', [['on', 'On'], ['off', 'Off']]);
      if (payload.operation === 'brightness') fields += actionField('Percent', 'percent', 'number', 'min="0" max="100" step="any" required');
      if (payload.operation === 'appearance') fields += actionSelect('Mode', 'mode', [['light', 'Light'], ['dark', 'Dark']]);
      break;
    case 'open':
      fields = actionSelect('Operation', 'operation', [['app', 'Open App'], ['url', 'Open URL / Deep Link'], ['home_screen', 'Go to Home Screen'], ['lock_screen', 'Lock Device']]);
      if (payload.operation === 'app') fields += actionField('App Name', 'appName', 'text', 'required');
      if (payload.operation === 'url') fields += actionField('URL / Deep Link', 'url', 'url', 'required');
      break;
    case 'openhabits_reminder':
      fields = `${actionField(`Metric IDs (comma-separated) ${helpIcon('Enter one or more OpenHabits Metric IDs, separated by commas. Spaces after commas are fine. Example: exercise_time, floss_time. Use IDs from your own configuration.')}`, 'metricIDs', 'text', 'required placeholder="exercise_time, floss_time"')}${speechOutputFields(payload)}`;
      break;
    case 'audio':
      fields = actionSelect('Operation', 'operation', [['volume', 'Media Volume'], ['silent_mode', 'Silent Mode']]);
      if (payload.operation === 'volume') fields += actionField('Percent', 'percent', 'number', 'min="0" max="100" step="any" required');
      if (payload.operation === 'silent_mode') fields += actionSelect('State', 'state', [['on', 'On'], ['off', 'Off']]);
      break;
    case 'cue':
      fields = actionSelect('Operation', 'operation', [['haptic', 'Haptic'], ['sound', 'Sound']]);
      if (payload.operation === 'sound') fields += actionField(`Sound File ${helpIcon('Enter a filename stored in Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones.')}`, 'file', 'text', 'required placeholder="Example: marimba.mp3"');
      break;
  }
  const dndNote = ['notification', 'openhabits_reminder'].includes(item.editorType)
    ? '<p class="notice">Do Not Disturb silences spoken notifications and shows their messages as text instead.</p>'
    : '';
  const reminderHelp = item.editorType === 'openhabits_reminder'
    ? `<p class="hint">${ACTION_HELP.openhabits_reminder}</p>
      <details>
        <summary>Example and setup</summary>
        <p>Use this action for habit reminders that show or speak a message when a metric still needs logging. Messages can include points, streaks, and approaching deadlines.</p>
        <p>Example: <q>Log Exercise for 5 points. Your current streak is 3 days.</q></p>
        <p>Requires OpenHabits Metrics. <a href="https://github.com/CopperPanMan/Calendar-Alarms-for-iOS/blob/main/Guides/OpenHabits%20Integration.md#connect-once">Connect OpenHabits Metrics</a> before using this action.</p>
      </details>`
    : '';
  container.innerHTML = `${reminderHelp}<div class="grid two-col action-fields">${fields}</div>${dndNote}`;
  container.querySelectorAll('[data-action-field]').forEach((control) => {
    const field = control.dataset.actionField;
    control.value = field === 'metricIDs' ? (payload.metricIDs || []).join(', ') : (payload[field] ?? '');
    const eventName = control.tagName === 'SELECT' ? 'change' : 'input';
    control.addEventListener(eventName, () => {
      if (field === 'operation') {
        const next = defaultAction(item.editorType);
        next.operation = control.value;
        if (item.editorType === 'timer' && control.value === 'cancel') delete next.minutes;
        if (item.editorType === 'display') {
          if (control.value === 'brightness') next.percent = 50;
          if (control.value === 'appearance') next.mode = 'light';
          if (control.value !== 'color_filters') delete next.state;
        }
        if (item.editorType === 'open') {
          delete next.appName;
          if (control.value === 'app') next.appName = '';
          if (control.value === 'url') next.url = '';
        }
        if (item.editorType === 'audio') {
          if (control.value === 'silent_mode') { delete next.percent; next.state = 'on'; }
        }
        if (item.editorType === 'cue' && control.value === 'sound') next.file = '';
        item.action = next;
        rerender();
        return;
      }
      if (field === 'metricIDs') payload.metricIDs = control.value.split(',').map((value) => value.trim()).filter(Boolean);
      else if (control.type === 'number') payload[field] = control.value === '' ? '' : Number(control.value);
      else if (field === 'title' && control.value === '') delete payload.title;
      else payload[field] = control.value;
      if (field === 'mode' && ['notification', 'openhabits_reminder'].includes(item.editorType)) {
        rerender();
        return;
      }
      updateOutput();
    });
  });
}

function setupReorderDrag(target, handle, scope, index, move) {
  handle.addEventListener('dragstart', (event) => {
    event.stopPropagation();
    activeDrag = { scope, index };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
    target.classList.add('dragging');
  });
  handle.addEventListener('dragend', () => {
    activeDrag = null;
    target.classList.remove('dragging');
  });
  target.addEventListener('dragover', (event) => {
    if (activeDrag?.scope !== scope) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
  });
  target.addEventListener('drop', (event) => {
    if (activeDrag?.scope !== scope) return;
    event.preventDefault();
    event.stopPropagation();
    const from = activeDrag.index;
    activeDrag = null;
    move(from, index);
  });
}

function renderShortcutList(container, alarm, key, alarmIndex) {
  container.innerHTML = '';
  const list = alarm[key];
  list.forEach((item, listIndex) => {
    const block = document.createElement('div');
    block.className = 'sub-card';
    block.actionItem = item;
    block.innerHTML = `
      <div class="sub-card-header">
        <div class="action-heading">
          <div class="drag-handle" draggable="true" title="Drag to reorder action" aria-label="Drag to reorder action">⠿</div>
          <strong>Action ${listIndex + 1} <span class="action-help"></span></strong>
        </div>
        <div class="button-row">
          <button type="button" class="btn secondary small" data-action="up">↑</button>
          <button type="button" class="btn secondary small" data-action="down">↓</button>
          <button type="button" class="btn secondary small" data-action="duplicate">Duplicate</button>
          <button type="button" class="btn danger small" data-action="delete">Delete</button>
        </div>
      </div>
      <label>Action Type <span class="help" tabindex="0" data-tip="Select an action to run and use its ? icon for details.">?</span><select data-action-type></select></label>
      <div data-action-editor></div>
    `;

    const typeSelect = block.querySelector('[data-action-type]');
    PUBLIC_ACTIONS.forEach((action) => typeSelect.add(new Option(ACTION_LABELS[action], action)));
    typeSelect.add(new Option('Run Custom Shortcut', 'custom'));
    typeSelect.value = item.editorType;
    const actionHelp = block.querySelector('.action-help');
    actionHelp.innerHTML = helpIcon(ACTION_HELP[item.editorType] || ACTION_HELP.custom);
    typeSelect.addEventListener('change', () => {
      item.editorType = typeSelect.value;
      if (item.editorType === 'custom') {
        item.name = '';
        item.input = [];
        delete item.action;
      } else {
        item.name = AlarmConfig.ACTIONS_SHORTCUT_NAME;
        item.input = [];
        item.action = defaultAction(item.editorType);
      }
      renderAfterMutation();
    });

    const editor = block.querySelector('[data-action-editor]');
    if (item.editorType !== 'custom') {
      renderActionEditor(editor, item, renderAfterMutation);
    } else {
      editor.innerHTML = `<label>Shortcut Name<input type="text" data-shortcut-field="name" required /></label><div class="list-block" data-input-list></div><button type="button" class="btn small" data-action="add-input">+ Add Input</button><span class="help helper-inline" data-tip="This input will be passed into this configured shortcut.">?</span>`;
      const nameInput = editor.querySelector('[data-shortcut-field="name"]');
      nameInput.value = item.name;
      nameInput.addEventListener('input', () => {
        item.name = nameInput.value;
        updateOutput();
      });
      const inputListContainer = editor.querySelector('[data-input-list]');
      item.input.forEach((entry, inputIndex) => {
      const row = document.createElement('div');
      row.className = 'inline-row';
      row.innerHTML = `
        <select data-field="type"><option value="text">Text</option><option value="number">Number</option></select>
        <input data-field="value" type="text" />
        <button type="button" class="btn danger small" data-action="delete-input">x</button>
      `;
      const typeSelect = row.querySelector('[data-field="type"]');
      const valueInput = row.querySelector('[data-field="value"]');
      typeSelect.value = entry.type;
      valueInput.value = entry.value;
      valueInput.type = entry.type === 'number' ? 'number' : 'text';

      typeSelect.addEventListener('change', () => {
        item.input[inputIndex].type = typeSelect.value;
        valueInput.type = typeSelect.value === 'number' ? 'number' : 'text';
        updateOutput();
      });
      valueInput.addEventListener('input', () => {
        item.input[inputIndex].value = valueInput.value;
        updateOutput();
      });
      row.querySelector('[data-action="delete-input"]').addEventListener('click', () => {
        item.input.splice(inputIndex, 1);
        renderAfterMutation();
      });
      inputListContainer.appendChild(row);
      });
      editor.querySelector('[data-action="add-input"]').addEventListener('click', () => {
        item.input.push({ type: 'text', value: '' });
        renderAfterMutation();
      });
    }

    setupReorderDrag(block, block.querySelector('.drag-handle'), `action:${alarmIndex}:${key}`, listIndex, (from, to) => {
      moveItem(list, from, to);
      renderAfterMutation();
    });
    block.querySelector('[data-action="duplicate"]').addEventListener('click', () => {
      list.splice(listIndex + 1, 0, JSON.parse(JSON.stringify(item)));
      renderAfterMutation();
    });
    block.querySelector('[data-action="up"]').addEventListener('click', () => {
      moveItem(alarm[key], listIndex, listIndex - 1);
      renderAfterMutation();
    });
    block.querySelector('[data-action="down"]').addEventListener('click', () => {
      moveItem(alarm[key], listIndex, listIndex + 1);
      renderAfterMutation();
    });
    block.querySelector('[data-action="delete"]').addEventListener('click', () => {
      alarm[key].splice(listIndex, 1);
      renderAfterMutation();
    });

    container.appendChild(block);
  });
}

function renderLocations(container, alarm) {
  container.innerHTML = '';
  alarm.locations.forEach((loc, idx) => {
    const block = document.createElement('div');
    block.className = 'sub-card';
    block.innerHTML = `
      <div class="sub-card-header">
        <strong>Location ${idx + 1}</strong>
        <div class="button-row">
          <button type="button" class="btn secondary small" data-action="up">↑</button>
          <button type="button" class="btn secondary small" data-action="down">↓</button>
          <button type="button" class="btn danger small" data-action="delete">Delete</button>
        </div>
      </div>
      <div class="grid four-col">
        <label>Lat <span class="help" data-tip="Latitude coordinate for this location.">?</span><input type="number" step="any" data-field="lat" /></label>
        <label>Long <span class="help" data-tip="Longitude coordinate for this location.">?</span><input type="number" step="any" data-field="lon" /></label>
        <label>Radius m <span class="help" data-tip="Distance in meters around this coordinate.">?</span><input type="number" min="1" step="1" data-field="radius" /></label>
        <label>Name <span class="help" data-tip="Optional name stored in the event’s Notes with its coordinates. People who can read the event can see both.">?</span><input type="text" data-field="name" /></label>
      </div>
    `;

    block.querySelector('[data-field="lat"]').value = loc.lat;
    block.querySelector('[data-field="lon"]').value = loc.lon;
    block.querySelector('[data-field="radius"]').value = loc.radius;
    block.querySelector('[data-field="name"]').value = loc.name || '';

    ['lat', 'lon', 'radius', 'name'].forEach((field) => {
      block.querySelector(`[data-field="${field}"]`).addEventListener('input', (event) => {
        alarm.locations[idx][field] = field === 'name' ? event.target.value : Number(event.target.value);
        updateOutput();
      });
    });

    block.querySelector('[data-action="up"]').addEventListener('click', () => {
      moveItem(alarm.locations, idx, idx - 1);
      renderAfterMutation();
    });
    block.querySelector('[data-action="down"]').addEventListener('click', () => {
      moveItem(alarm.locations, idx, idx + 1);
      renderAfterMutation();
    });
    block.querySelector('[data-action="delete"]').addEventListener('click', () => {
      alarm.locations.splice(idx, 1);
      renderAfterMutation();
    });

    container.appendChild(block);
  });
}

function renderTaskIDs(container, alarm) {
  container.innerHTML = '';
  alarm.taskIDs.forEach((taskID, idx) => {
    const row = document.createElement('div');
    row.className = 'inline-row';
    row.innerHTML = `
      <input type="text" required data-field="taskID" placeholder="OpenHabits Metric ID" aria-label="OpenHabits Metric ID" />
      <button type="button" class="btn secondary small" data-action="up">↑</button>
      <button type="button" class="btn secondary small" data-action="down">↓</button>
      <button type="button" class="btn danger small" data-action="delete">Delete</button>
    `;
    row.querySelector('[data-field="taskID"]').value = taskID;
    row.querySelector('[data-field="taskID"]').addEventListener('input', (event) => {
      alarm.taskIDs[idx] = event.target.value;
      updateOutput();
    });
    row.querySelector('[data-action="up"]').addEventListener('click', () => {
      moveItem(alarm.taskIDs, idx, idx - 1);
      renderAfterMutation();
    });
    row.querySelector('[data-action="down"]').addEventListener('click', () => {
      moveItem(alarm.taskIDs, idx, idx + 1);
      renderAfterMutation();
    });
    row.querySelector('[data-action="delete"]').addEventListener('click', () => {
      alarm.taskIDs.splice(idx, 1);
      renderAfterMutation();
    });
    container.appendChild(row);
  });
}

function renderConflictCalendars(container, alarm) {
  container.innerHTML = '';
  alarm.conflictingCalendars.forEach((name, idx) => {
    const row = document.createElement('div');
    row.className = 'inline-row';
    row.innerHTML = `
      <input type="text" data-field="name" placeholder="Calendar name" />
      <button type="button" class="btn secondary small" data-action="up">↑</button>
      <button type="button" class="btn secondary small" data-action="down">↓</button>
      <button type="button" class="btn danger small" data-action="delete">Delete</button>
    `;
    row.querySelector('[data-field="name"]').value = name;
    row.querySelector('[data-field="name"]').addEventListener('input', (event) => {
      alarm.conflictingCalendars[idx] = event.target.value;
      updateOutput();
    });
    row.querySelector('[data-action="up"]').addEventListener('click', () => {
      moveItem(alarm.conflictingCalendars, idx, idx - 1);
      renderAfterMutation();
    });
    row.querySelector('[data-action="down"]').addEventListener('click', () => {
      moveItem(alarm.conflictingCalendars, idx, idx + 1);
      renderAfterMutation();
    });
    row.querySelector('[data-action="delete"]').addEventListener('click', () => {
      alarm.conflictingCalendars.splice(idx, 1);
      renderAfterMutation();
    });
    container.appendChild(row);
  });
}

function setRescheduleForm(card, alarm) {
  const fixed = alarm.reschedType === 'fixed' || (alarm.reschedType == null && typeof alarm.reschedMinutes === 'number');
  alarm.reschedType = fixed ? 'fixed' : 'range';
  alarm.reschedFixed ??= typeof alarm.reschedMinutes === 'number' ? alarm.reschedMinutes : 10;
  alarm.reschedMin ??= alarm.reschedMinutes?.min ?? 10;
  alarm.reschedMax ??= alarm.reschedMinutes?.max ?? 45;
  for (const field of ['reschedFixed', 'reschedMin', 'reschedMax']) {
    const control = card.querySelector(`[data-field="${field}"]`);
    control.value = alarm[field];
    control.addEventListener('input', () => { alarm[field] = Number(control.value); updateOutput(); });
  }
  const toggle = card.querySelector('[data-field="contextEnabled"]');
  const mode = card.querySelector('[data-field="rescheduleMode"]');
  mode.value = alarm.rescheduleMode;
  const updateVisibility = () => {
    const legacy = mode.value === 'legacy';
    mode.querySelector('option[value="legacy"]').hidden = !legacy;
    card.querySelector('[data-context-settings]').hidden = !toggle.checked;
    card.querySelector('[data-timing-settings]').hidden = !toggle.checked && !alarm.taskLoopEnabled;
    card.querySelectorAll('[data-new-timing]').forEach((el) => { el.hidden = legacy; });
    card.querySelector('[data-legacy-note]').hidden = !legacy;
    card.querySelector('[data-legacy-settings]').hidden = !legacy;
    card.querySelector('[data-resched="fixed"]').hidden = !fixed;
    card.querySelector('[data-resched="min"]').hidden = fixed;
    card.querySelector('[data-resched="max"]').hidden = fixed;
    card.querySelector('[data-interval-label]').textContent = mode.value === 'fixed'
      ? 'Reschedule interval (minutes)' : 'Minimum reschedule interval (minutes)';
    card.querySelector('[data-field="rescheduleIntervalMinutes"]').min = mode.value === 'fixed' ? '1' : '0';
  };
  updateVisibility();
  toggle.addEventListener('input', updateVisibility);
  card.querySelector('[data-field="taskLoopEnabled"]').addEventListener('input', updateVisibility);
  mode.addEventListener('input', () => {
    if (alarm.rescheduleMode === 'legacy' && mode.value !== 'legacy') {
      alarm.rescheduleIntervalMinutes = fixed ? alarm.reschedFixed : alarm.reschedMin;
    }
    alarm.rescheduleMode = mode.value;
    if (mode.value === 'fixed' && alarm.rescheduleIntervalMinutes <= 0) alarm.rescheduleIntervalMinutes = 1;
    card.querySelector('[data-field="rescheduleIntervalMinutes"]').value = alarm.rescheduleIntervalMinutes;
    updateVisibility();
    updateOutput();
  });
}

function render() {
  stopSoundPreview();
  preserveSectionState();
  alarmsContainer.innerHTML = '';
  emptyState.style.display = alarms.length ? 'none' : 'block';

  alarms.forEach((alarm, index) => {
    const fragment = alarmTemplate.content.cloneNode(true);
    const card = fragment.querySelector('.alarm-card');
    const titleName = fragment.querySelector('.alarm-title-name');
    fragment.querySelector('.alarm-number').textContent = `Alarm ${index + 1}`;
    const updateTitleName = () => {
      titleName.textContent = alarm.alarmName ? ` — ${alarm.alarmName}` : '';
    };
    updateTitleName();

    card.dataset.index = index;
    card.alarm = alarm;

    card.querySelectorAll('[data-field]').forEach((input) => {
      const key = input.dataset.field;
      if (['reschedFixed', 'reschedMin', 'reschedMax', 'rescheduleMode'].includes(key)) return;
      if (input.type === 'checkbox') input.checked = !!alarm[key];
      else input.value = alarm[key] ?? '';

      input.addEventListener('input', () => {
        if (input.type === 'checkbox') alarm[key] = input.checked;
        else if (input.type === 'number') alarm[key] = input.value === '' ? '' : Number(input.value);
        else alarm[key] = input.value;
        if (key === 'qrEnabled' && alarm.qrEnabled && !alarm.qrCodeID) {
          const name = (alarm.alarmName || 'alarm').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24).replace(/^-|-$/g, '') || 'alarm';
          const suffix = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
          alarm.qrCodeID = name + '-' + suffix;
          card.querySelector('[data-field="qrCodeID"]').value = alarm.qrCodeID;
        }
        if (key === 'alarmName') updateTitleName();
        updateOutput();
      });
    });

    setRescheduleForm(card, alarm);
    setupQrGenerator(card, alarm);
    setupSoundPicker(card, alarm);
    setupSoundPreview(card);
    renderShortcutList(card.querySelector('[data-list="qrShortcutsOnScan"]'), alarm, 'qrShortcutsOnScan', index);
    renderShortcutList(card.querySelector('[data-list="shortcutsOnTrigger"]'), alarm, 'shortcutsOnTrigger', index);
    renderLocations(card.querySelector('[data-list="locations"]'), alarm, index);
    renderConflictCalendars(card.querySelector('[data-list="conflictingCalendars"]'), alarm, index);
    renderTaskIDs(card.querySelector('[data-list="taskIDs"]'), alarm, index);
    setupAlarmSections(card, alarm);

    card.querySelectorAll('.add-list-item').forEach((button) => {
      button.addEventListener('click', () => {
        const listName = button.dataset.add;
        if (listName === 'locations') alarm.locations.push({ lat: 0, lon: 0, radius: 50, name: '' });
        else if (listName === 'conflictingCalendars') alarm.conflictingCalendars.push('');
        else if (listName === 'taskIDs') alarm.taskIDs.push('task-id');
        else alarm[listName].push(newActionShortcut());
        renderAfterMutation();
      });
    });

    fragment.querySelector('.delete-alarm-btn').addEventListener('click', () => {
      alarms.splice(index, 1);
      renderAfterMutation();
    });

    fragment.querySelector('.duplicate-alarm-btn').addEventListener('click', () => {
      alarms.splice(index + 1, 0, duplicateAlarm(alarm));
      renderAfterMutation();
    });

    fragment.querySelector('.move-up-btn').addEventListener('click', () => {
      moveItem(alarms, index, index - 1);
      renderAfterMutation();
    });
    fragment.querySelector('.move-down-btn').addEventListener('click', () => {
      moveItem(alarms, index, index + 1);
      renderAfterMutation();
    });

    setupReorderDrag(card, card.querySelector('.drag-handle'), `alarm`, index, (from, to) => {
      moveItem(alarms, from, to);
      renderAfterMutation();
    });

    card.querySelectorAll('.help').forEach((help) => help.setAttribute('tabindex', '0'));
    alarmsContainer.appendChild(fragment);
  });
}

alarmsContainer.addEventListener('dragover', (event) => {
  event.preventDefault();
});

function updateOutput() {
  clearValidationErrors();
  setStatus(copyStatus, '');
  const cleaned = alarms.map(cleanAlarm);
  jsonOutput.value = formatCalendarNotes(cleaned, EDITOR_URL);
  pushHistorySnapshot();
}

function loadFromInput() {
  setStatus(loadStatus, '');
  try {
    const raw = jsonInput.value.trim();
    if (!raw) {
      setStatus(loadStatus, 'Paste JSON first.', 'error');
      return;
    }
    const parsed = extractAlarmArray(raw);
    if (!parsed) {
      setStatus(loadStatus, 'Could not find a valid alarm JSON array in the pasted notes.', 'error');
      return;
    }
    alarms = parsed.map((alarm) => normalizeAlarm(alarm));
    render();
    updateOutput();
    setStatus(loadStatus, `Loaded ${alarms.length} alarm(s).`, 'success');
  } catch (error) {
    setStatus(loadStatus, `Could not load alarms: ${error.message}`, 'error');
  }
}

function clearValidationErrors() {
  alarmsContainer.querySelectorAll('.field-error').forEach(error => error.remove());
  alarmsContainer.querySelectorAll('[aria-invalid]').forEach(control => {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  });
}

function validateBeforeCopy() {
  clearValidationErrors();
  const issues = EditorValidation.collectIssues(alarmsContainer);
  if (!issues.length) return true;
  issues.forEach(({control, message}, index) => {
    const error = document.createElement('span');
    error.className = 'field-error';
    error.id = `field-error-${index}`;
    error.textContent = message;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', error.id);
    (control.closest('label') || control.parentElement).appendChild(error);
  });
  const first = issues[0].control;
  for (let parent = first.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
  setStatus(copyStatus, `Fix ${issues.length === 1 ? 'the highlighted field' : 'the highlighted fields'} before copying.`, 'error');
  first.scrollIntoView({block: 'center'});
  first.focus({preventScroll: true});
  return false;
}

async function copyOutput() {
  if (!validateBeforeCopy()) return;
  if (!jsonOutput.value.trim()) {
    setStatus(copyStatus, 'No output to copy yet.', 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(jsonOutput.value);
    setStatus(copyStatus, 'Copied to clipboard.', 'success');
  } catch {
    jsonOutput.focus();
    jsonOutput.select();
    setStatus(copyStatus, 'Clipboard access failed. Output is selected so you can copy manually.', 'error');
  }
}

function addAlarm() {
  alarms.push(normalizeAlarm(defaultAlarm()));
  render();
  updateOutput();
}

document.getElementById('newConfigBtn').addEventListener('click', () => {
  alarms = [];
  jsonInput.value = '';
  setStatus(loadStatus, 'Reset all alarms and cleared pasted JSON.', 'success');
  setStatus(copyStatus, '');
  render();
  updateOutput();
});

undoBtn.addEventListener('click', () => restoreHistoryAt(historyIndex - 1));
redoBtn.addEventListener('click', () => restoreHistoryAt(historyIndex + 1));

document.addEventListener('keydown', (event) => {
  const isUndo = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z';
  const isRedo = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'z';
  if (isUndo) {
    event.preventDefault();
    restoreHistoryAt(historyIndex - 1);
  } else if (isRedo) {
    event.preventDefault();
    restoreHistoryAt(historyIndex + 1);
  }
});

document.getElementById('loadJsonBtn').addEventListener('click', loadFromInput);
document.getElementById('addAlarmBtn').addEventListener('click', addAlarm);
document.getElementById('copyOutputBtn').addEventListener('click', copyOutput);

render();
updateOutput();
