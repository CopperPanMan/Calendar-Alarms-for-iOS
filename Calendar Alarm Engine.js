// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: brown; icon-glyph: magic;
const DELETE_DUPLICATE_ALARMS = true;

// Set DELETE_DUPLICATE_ALARMS to false to preserve same-name alarms at the same time.


// Calendar Alarms Engine — independent QR and task schedules (v2)
//
// QR restart (+2m), fallback (+4m), and task checks have independent deadlines.
// QR-only fires restart playback without consuming task reschedules or running
// task-trigger actions. Coincident purposes share one native Clock alarm.
// nextFireTime mirrors the booked task check. After a matching scan we keep
// that check until Clock confirms its replacement. qrBackupFireTime aliases
// only a fallback that is not also a task check, so scanning cannot delete a
// shared task alarm. The Engine playback
// stop path deletes the additional QR restart after a scan.
// Retired Clock times remain owned until a later alarm snapshot confirms removal.

// Input: args.shortcutParameter dictionary: labels, hours, minutes, isEnabled
// (aligned lists), currentFocus and taskLogResponse (text).
// Output: JSON string set via Script.setShortcutOutput()

// A legacy installer downloads only three files. Until the menu is installed,
// keep its original receiver working for new and previously cached events.
const CALENDAR_ALARMS_ACTIONS = (() => {
  try {
    const fm = FileManager.iCloud();
    if (fm.documentsDirectory && !fm.fileExists(fm.joinPath(fm.documentsDirectory(), "Calendar Alarms Menu.js")))
      return "Calendar Alarms Actions";
  } catch (_) {}
  return "Calendar Alarms";
})();

// Path config
// This expects one Scriptable file bookmark:
// - "Shortcuts" -> iCloud Drive/Shortcuts
const SHORTCUTS_BOOKMARK_NAME = "Shortcuts";
const OPENHABITS_DIRNAME = "OpenHabits";
const CALENDAR_ALARMS_DIRNAME = "Calendar Alarms";
const OPENHABITS_METRICS_DIRNAME = "OpenHabits Metrics";

const LOCKOUT_CACHE_FILENAME = "lockoutCache.json";
const SETTINGS_FILENAME = "settings.json";

// Constants
const CONFLICT_BUFFER_MIN = 10;
const LOCK_STALE_SEC = 30;
const LOCK_RETRY_DELAY_MS = 100;
const LOCK_HARD_TIMEOUT_MS = 1500;

const WINDOW_PAST_SEC = 60 * 60;        // now - 1h
const WINDOW_FUTURE_SEC = 24 * 60 * 60; // now + 24h
const TTL_HARD_SEC = 24 * 60 * 60;      // calcFireTime older than 24h => purge
const QR_TIMEOUT_SEC = 60 * 60;         // qrActive for >60m => purge
const QR_LOOP_MINUTES = 2;              // 1/2/3 minute loop interval (dev-tunable)
const QR_LOOP_INTERVAL_SEC = QR_LOOP_MINUTES * 60;
const QR_BACKUP_MULTIPLIER = 2;
const QR_BACKUP_INTERVAL_SEC = QR_LOOP_INTERVAL_SEC * QR_BACKUP_MULTIPLIER;
const RESCHED_CLAMP_FUTURE_SEC = 4 * 60 * 60;
const LOCATION_CACHE_KEY = "calendar_alarms_last_location_v1";
const LOCATION_TIMEOUT_MS = 2500;
const LOCATION_TOTAL_BUDGET_MS = 2500;
const ENGINE_STARTED_AT_MS = Date.now();
const LOCATION_STARTUP_DEADLINE_MS = 3500;
const TRIGGER_ACTION_HOLD_SEC = 60;
const LOCATION_MAX_ATTEMPTS = 2;
const FIRED_ALARM_GRACE_SEC = 15 * 60;
const CLEANUP_GRACE_SEC = 5 * 60;
let registryMigrationNeeded = false;

const FILES = {
  registry: "registry.txt",
  lock: "registryLock.txt",
  scannerLastOpened: "scannerLastOpened.txt",
  menuLastOpened: "menuLastOpened.txt",
  menuOpenStatus: "menuOpenStatus.txt",
};

const errors = [];
const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;

function addError(line) {
  if (line === null || typeof line === "undefined") return;

  // remove zero-width chars, then ignore if it's effectively empty
  const s = String(line).replace(ZERO_WIDTH_RE, "");
  if (s.trim() === "") return;

  errors.push(s);
}

const output = {
  nativePlaybackPlan: {enabled: 0},
  alarmsToDelete: [],
  alarmsToDeleteBeforeAdd: [],
  alarmsToDeleteBeforePlayback: [],
  qrFallbackAlarmsToVerify: [],
  alarmsToAdd: [],
  triggerShortcutsToRun: [],
  triggerShortcutsToRunDetailed: [],
  completionOnly: false,
  qrHandoffVersion: 0,
  qrLoop: false,
  nextLoopStart: "",
  debug: {},
  errorRegistry: "",
};

let lockoutCachePath = "";
let lockoutCachePathAttempted = false;
let calendarSettings = { disabledCalendars: [], skipAlarmsDuringSleep: false };
const deferredQRDeletes = new Map();

function normalizeShortcutInputArray(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => String(x ?? "").trim())
      .filter((x) => x !== "");
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    return s ? [s] : [];
  }
  return [];
}

function normalizeShortcutAction(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const original = typeof raw.name === "string" ? raw.name.trim() : "";
    const name = original === "Calendar Alarms Actions" || original === "Calendar Alarms"
      ? CALENDAR_ALARMS_ACTIONS : original;
    const input = normalizeShortcutInputArray(raw.input);
    const silenceAlarm = raw.silenceAlarm === true;
    return { name, input, silenceAlarm };
  }
  return { name: "", input: [], silenceAlarm: false };
}

function normalizeShortcutActionList(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => normalizeShortcutAction(x))
      .filter((x) => x.name);
  }

  const single = normalizeShortcutAction(raw);
  return single.name ? [single] : [];
}

function queueTriggerShortcut(raw, metadata = {}) {
  const action = normalizeShortcutAction(raw);
  if (!action.name) return;
  output.triggerShortcutsToRun.push(action.name);
  output.triggerShortcutsToRunDetailed.push({ ...action, ...metadata });
}

function queueTriggerShortcuts(rawList, entry) {
  const actions = normalizeShortcutActionList(rawList);
  if (!actions.length) return;
  const triggerID = UUID.string();
  entry.triggerActionID = triggerID;
  // A terminated Shortcut must not leave playback blocked indefinitely.
  entry.triggerActionsUntil = nowEpoch() + TRIGGER_ACTION_HOLD_SEC;
  const triggerKey = registryKey(entry);
  actions.forEach((action, index) => {
    const payload = safeJSONParse(String(action.input[0] || ""));
    queueTriggerShortcut(action, {
      triggerKey, triggerID,
      hasQR: entry.qrCodeID ? 1 : 0,
      taskReset: action.name === CALENDAR_ALARMS_ACTIONS && payload.ok &&
        payload.val?.action === "task_alarm_reset" ? 1 : 0,
      lastInGroup: index === actions.length - 1 ? 1 : 0,
    });
  });
}

function setLocationDebug(details) {
  if (!details) return;
  output.debug.location = details;
}

function readLocationCache() {
  try {
    if (!Keychain.contains(LOCATION_CACHE_KEY)) return null;
    const parsed = safeJSONParse(Keychain.get(LOCATION_CACHE_KEY));
    if (!parsed.ok || !parsed.val) return null;
    const { lat, lon, ts } = parsed.val;
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return null;
    return { lat: Number(lat), lon: Number(lon), ts: Number(ts), cached: true };
  } catch (e) {
    addError(`WARN: failed to read location cache (${String(e)})`);
    return null;
  }
}

function writeLocationCache(loc) {
  try {
    const payload = {
      lat: loc.latitude,
      lon: loc.longitude,
      acc: loc.horizontalAccuracy,
      ts: new Date().toISOString(),
    };
    Keychain.set(LOCATION_CACHE_KEY, JSON.stringify(payload));
    return payload;
  } catch (e) {
    addError(`WARN: failed to write location cache (${String(e)})`);
    return null;
  }
}

async function withTimeout(promise, ms) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = Timer.schedule(ms, false, () => {
      reject(new Error(`TIMEOUT_AFTER_${ms}MS`));
    });
  });

  try {
    const result = await Promise.race([promise, timeoutPromise]);
    if (timer) timer.invalidate();
    return result;
  } catch (e) {
    if (timer) timer.invalidate();
    throw e;
  }
}

function sleep(ms) {
  const milliseconds = Math.max(0, Number(ms));
  return new Promise((resolve) => {
    Timer.schedule(milliseconds, false, () => resolve());
  });
}

function nowEpoch() {
  return Math.floor(Date.now() / 1000);
}

function floorToMinute(epochSec) {
  return Math.floor(epochSec / 60) * 60;
}

function pad2(n) {
  const s = String(Math.trunc(n));
  return s.length === 1 ? "0" + s : s;
}

function epochToHHMM(epochSec) {
  const d = new Date(epochSec * 1000);
  return { hh: pad2(d.getHours()), mm: pad2(d.getMinutes()) };
}

function epochToHHMMString(epochSec) {
  const { hh, mm } = epochToHHMM(epochSec);
  return `${hh}:${mm}`;
}

function parseHHMMString(s) {
  const t = String(s ?? "").trim();
  const m = t.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;

  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min)) return null;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;

  return { hh: pad2(h), mm: pad2(min) };
}

function epochTo12HourTime(epochSec) {
  const d = new Date(epochSec * 1000);
  const hours24 = d.getHours();
  const minutes = d.getMinutes();
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${pad2(minutes)} ${suffix}`;
}

function epochToShortcutTimestamp(epochSec) {
  if (!Number.isFinite(epochSec) || epochSec <= 0) return "";
  return new Date(epochSec * 1000).toISOString();
}

function hhmmToClosestEpoch(hh, mm, nowSec) {
  const h = Number(hh), m = Number(mm);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;

  const base = new Date(nowSec * 1000);
  const today = new Date(base);
  today.setSeconds(0, 0);
  today.setHours(h, m, 0, 0);

  const cand = [
    Math.floor(today.getTime() / 1000),
    Math.floor((today.getTime() - 86400 * 1000) / 1000),
    Math.floor((today.getTime() + 86400 * 1000) / 1000),
  ];

  let best = cand[0], bestDist = Math.abs(cand[0] - nowSec);
  for (let i = 1; i < cand.length; i++) {
    const dist = Math.abs(cand[i] - nowSec);
    if (dist < bestDist) {
      best = cand[i];
      bestDist = dist;
    }
  }
  return best;
}

function formatEventDateShort(date) {
  const d = date instanceof Date ? date : new Date(date);
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const month = monthNames[d.getMonth()] ?? "";
  const day = d.getDate();
  return month ? `${month} ${day}` : String(day);
}

function safeJSONParse(str) {
  try {
    return { ok: true, val: JSON.parse(str) };
  } catch (e) {
    return { ok: false, err: String(e) };
  }
}

async function getEnabledAlarmSourceCalendars() {
  const disabled = Array.isArray(calendarSettings.disabledCalendars)
    ? calendarSettings.disabledCalendars
      .map((name) => String(name ?? "").trim())
      .filter((name) => name.length > 0)
    : [];

  if (!disabled.length) return null; // null => include all calendars

  try {
    const allCals = await Calendar.forEvents();
    const disabledSet = new Set(disabled);
    const allTitles = new Set(allCals.map((cal) => String(cal.title ?? "")));

    for (const title of disabled) {
      if (!allTitles.has(title)) {
        addError(`WARN: settings.json disabledCalendars calendar not found: "${title}"`);
      }
    }

    const selected = allCals.filter((cal) => !disabledSet.has(String(cal.title ?? "")));

    if (!selected.length) {
      addError("WARN: settings.json disabledCalendars excludes all calendars; no calendar alarms will be scheduled.");
    }

    return selected;
  } catch (e) {
    throw new Error("Cannot apply calendar exclusions. Existing alarms retained. " + String(e));
  }
}

async function fetchEventsForAlarmSource(start, end) {
  const selectedCalendars = await getEnabledAlarmSourceCalendars();
  if (selectedCalendars === null) {
    return CalendarEvent.between(start, end);
  }
  if (!selectedCalendars.length) return [];
  return CalendarEvent.between(start, end, selectedCalendars);
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Extract first JSON array substring from arbitrary notes text.
function extractFirstAlarmJSONArraySubstring(text) {
  if (!text || typeof text !== "string") return null;

  const looksLikeAlarmArray = (arr) => {
    if (!Array.isArray(arr)) return false;
    if (arr.length === 0) return true;
    // must contain at least one non-array object
    return arr.some((x) => x && typeof x === "object" && !Array.isArray(x));
  };

  let start = text.indexOf("[");
  while (start !== -1) {
    let depth = 0;
    let inStr = false;
    let esc = false;

    for (let i = start; i < text.length; i++) {
      const ch = text[i];

      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === '"') { inStr = false; continue; }
        continue;
      } else {
        if (ch === '"') { inStr = true; continue; }
        if (ch === "[") { depth++; continue; }
        if (ch === "]") {
          depth--;
          if (depth === 0) {
            const sub = text.slice(start, i + 1);
            const p = safeJSONParse(sub);
            if (p.ok && looksLikeAlarmArray(p.val)) return sub;
            break; // not a valid alarm array; search next '['
          }
          continue;
        }
      }
    }

    start = text.indexOf("[", start + 1);
  }

  return null;
}


// ---------- File / Bookmark ----------
function getFileManager() {
  return FileManager.iCloud();
}

function resolveShortcutsRootOrThrow(fm) {
  let p = null;
  try {
    if (typeof fm.bookmarkedPath === "function") {
      p = fm.bookmarkedPath(SHORTCUTS_BOOKMARK_NAME);
    }
  } catch (_) {}
  try {
    if (!p && typeof FileManager.bookmarkedPath === "function") {
      p = FileManager.bookmarkedPath(SHORTCUTS_BOOKMARK_NAME);
    }
  } catch (_) {}

  if (!p || typeof p !== "string" || !p.trim()) {
    throw new Error(
      `Missing Scriptable File Bookmark "${SHORTCUTS_BOOKMARK_NAME}". Create it pointing to iCloud Drive/Shortcuts.`
    );
  }

  // Trust the folder selected for the bookmark instead of checking its path's
  // last component. iOS exposes app-owned iCloud folders by their physical
  // container path, where the Files folder shown as "Shortcuts" can end in
  // "Documents". The bookmark name is therefore the stable identifier; the
  // basename of the security-scoped path is not.
  return p;
}

function resolveOpenHabitsDirs(fm, shortcutsRoot) {
  const openHabitsDir = fm.joinPath(shortcutsRoot, OPENHABITS_DIRNAME);
  return {
    calendarAlarms: fm.joinPath(openHabitsDir, CALENDAR_ALARMS_DIRNAME),
    metrics: fm.joinPath(openHabitsDir, OPENHABITS_METRICS_DIRNAME),
  };
}

function ensureLockoutCachePathInitialized() {
  if (lockoutCachePath) return lockoutCachePath;
  if (lockoutCachePathAttempted) return "";

  lockoutCachePathAttempted = true;

  try {
    const shortcutsRoot = resolveShortcutsRootOrThrow(fm);
    const dirs = resolveOpenHabitsDirs(fm, shortcutsRoot);
    lockoutCachePath = fm.joinPath(dirs.metrics, LOCKOUT_CACHE_FILENAME);
    return lockoutCachePath;
  } catch (e) {
    addError(`ERR: ${String(e)}`);
    return "";
  }
}

async function ensureFile(fm, path, defaultContent) {
  try {
    if (!fm.fileExists(path)) {
      fm.writeString(path, defaultContent);
    }
  } catch (e) {
    addError(`ERR: ensureFile failed (${path}): ${String(e)}`);
  }
}

async function safeReadString(fm, path, fallback) {
  try {
    if (!fm.fileExists(path)) return fallback;
    if (fm.isFileStoredIniCloud && fm.isFileStoredIniCloud(path)) {
      if (!fm.isFileDownloaded(path)) {
        await fm.downloadFileFromiCloud(path);
      }
    }
    return fm.readString(path);
  } catch (e) {
    addError(`ERR: read failed (${path}): ${String(e)}`);
    return fallback;
  }
}

function readRequiredState(fm, path) {
  if (!fm.fileExists(path)) throw new Error(`Required alarm state is missing: ${path}`);
  if (fm.isFileStoredIniCloud?.(path) && !fm.isFileDownloaded(path)) {
    throw new Error(`Required alarm state is not downloaded: ${path}. Open Files to download it, then retry.`);
  }
  const raw = fm.readString(path);
  if (typeof raw !== "string") throw new Error(`Required alarm state could not be read: ${path}`);
  return raw;
}

async function loadCalendarSettings(fm, settingsPath) {
  const defaults = { disabledCalendars: [], skipAlarmsDuringSleep: false };
  if (!fm.fileExists(settingsPath)) return defaults;
  const raw = readRequiredState(fm, settingsPath);
  const parsed = safeJSONParse(raw);

  if (!parsed.ok || !parsed.val || typeof parsed.val !== "object" || Array.isArray(parsed.val)) {
    throw new Error(`settings.json is not a valid JSON dictionary. (${parsed.err ?? "invalid root value"})`);
  }

  const settings = { ...defaults, ...parsed.val };
  if (!Array.isArray(settings.disabledCalendars)) {
    throw new Error("settings.json disabledCalendars must be a list.");
  }

  if (typeof settings.skipAlarmsDuringSleep !== "boolean") {
    throw new Error("settings.json skipAlarmsDuringSleep must be a boolean.");
  }
  return settings;
}

async function safeWriteString(fm, path, content) {
  try {
    fm.writeString(path, content);
    return true;
  } catch (e) {
    addError(`ERR: write failed (${path}): ${String(e)}`);
    return false;
  }
}

// ---------- Locking ----------
async function acquireLock(fm, lockPath) {
  const myId = `${nowEpoch()}-${Math.floor(Math.random() * 1e9)}`;
  const startMs = Date.now();

  while (Date.now() - startMs < LOCK_HARD_TIMEOUT_MS) {
    const raw = readRequiredState(fm, lockPath);
    let lockObj = null;

    if (raw && raw.trim()) {
      const p = safeJSONParse(raw);
      if (p.ok && p.val && typeof p.val === "object" && !Array.isArray(p.val) &&
          typeof p.val.id === "string" && p.val.id && Number.isFinite(Number(p.val.timestamp)) && Number(p.val.timestamp) > 0) {
        lockObj = p.val;
      } else {
        throw new Error("registryLock.txt is corrupt. No alarm state was changed.");
      }
    }

    const now = nowEpoch();
    const ts = Number(lockObj?.timestamp ?? 0);
    const age = now - ts;

    if (lockObj && Number.isFinite(ts) && age >= 0 && age < LOCK_STALE_SEC) {
      await sleep(LOCK_RETRY_DELAY_MS);
      continue;
    }

    const claim = { id: myId, timestamp: now };
    if (!await safeWriteString(fm, lockPath, JSON.stringify(claim))) return {ok: false, id: null};

    await sleep(LOCK_RETRY_DELAY_MS);
    const verifyRaw = readRequiredState(fm, lockPath);
    const verify = safeJSONParse(verifyRaw);
    if (verify.ok && verify.val && verify.val.id === myId) {
      return { ok: true, id: myId };
    }
  }

  addError(`ERR: registry lock timeout (${LOCK_HARD_TIMEOUT_MS}ms). No registry write performed.`);
  return { ok: false, id: null };
}

async function releaseLock(fm, lockPath, ownerID) {
  try {
    const parsed = safeJSONParse(readRequiredState(fm, lockPath));
    if (parsed.ok && parsed.val?.id === ownerID) await safeWriteString(fm, lockPath, "");
  } catch (e) { addError(`WARN: registry lock release deferred: ${String(e)}`); }
}

// ---------- Dictionary input parsing (index-aligned) ----------
function parseEngineInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Engine input must be a dictionary.");
  }
  const { labels, hours, minutes, isEnabled, currentFocus, taskLogResponse } = value;
  const lists = [labels, hours, minutes, isEnabled];
  if (!lists.every(Array.isArray) || !lists.every((list) => list.length === labels.length)) {
    throw new Error("labels, hours, minutes, and isEnabled must be lists of equal length.");
  }
  if (typeof currentFocus !== "string" || typeof taskLogResponse !== "string") {
    throw new Error("currentFocus and taskLogResponse must be text.");
  }
  const iosAlarms = [];
  for (let i = 0; i < labels.length; i++) {
    const name = labels[i];
    const validTime = (raw, max) =>
      (typeof raw === "number" || (typeof raw === "string" && /^\d{1,2}$/.test(raw.trim()))) &&
      Number.isInteger(Number(raw)) && Number(raw) >= 0 && Number(raw) <= max;
    if (typeof name !== "string" || !validTime(hours[i], 23) || !validTime(minutes[i], 59)) {
      throw new Error(`Invalid alarm label or time at index ${i}.`);
    }
    // Shortcuts may supply Booleans as native values, 0/1, or text.
    const enabled = typeof isEnabled[i] === "string" ? isEnabled[i].trim().toLowerCase() : isEnabled[i];
    if (![true, false, 0, 1, "true", "false", "0", "1"].includes(enabled)) {
      throw new Error(`Invalid isEnabled value at index ${i}.`);
    }
    if (name) iosAlarms.push({ name, hh: pad2(Number(hours[i])), mm: pad2(Number(minutes[i])),
      isEnabled: enabled === true || enabled === 1 || enabled === "true" || enabled === "1" });
  }
  return {
    iosAlarms,
    currentFocus: currentFocus.trim(),
    taskLogResponseRaw: taskLogResponse,
    completionOnly: taskLogResponse.trim().length > 0,
    nativePlaybackV2: value.nativePlaybackV2 === true,
    deferQRBanner: Number(value.deferQRBanner) === 1,
    restartBufferSeconds: Number.isFinite(Number(value.restartBufferSeconds)) ? Math.max(0, Number(value.restartBufferSeconds)) : 5,
    reliableQRHandoff: value.reliableQRHandoff === true,
    currentLocation: null,
    locationAttempted: false,
  };
}

function getCompletedTaskMetricIDs(taskLogResponseRaw) {
  const raw = String(taskLogResponseRaw ?? "").trim();
  if (!raw) return { ids: [], error: "" };

  let response;
  try {
    response = JSON.parse(raw);
  } catch (e) {
    return { ids: [], error: `invalid task log response JSON (${String(e)})` };
  }

  if (!response || typeof response !== "object" || Array.isArray(response)) {
    return { ids: [], error: "task log response must be a JSON object" };
  }
  if (response.ok === false) return {ids: [], error: "task log response reported failure"};
  if (!Array.isArray(response.metricsByID)) {
    return { ids: [], error: "task log response missing metricsByID array" };
  }

  const ids = [];
  const seen = new Set();
  for (const metric of response.metricsByID) {
    if (!taskMetricIsComplete(metric)) continue;
    const metricID = String(metric.metricID ?? "").trim();
    if (!metricID || seen.has(metricID)) continue;
    seen.add(metricID);
    ids.push(metricID);
  }
  return { ids, error: "" };
}

function taskMetricIsComplete(metric) {
  return metric && typeof metric === "object" && metric.found !== false && metric.complete === true &&
    metric.status !== "error" && (metric.errors == null || (Array.isArray(metric.errors) && metric.errors.length === 0));
}

function completionDayKey(epochMs, timezone = "") {
  if (!Number.isFinite(epochMs)) return "";
  if (timezone) {
    const offset = String(timezone).match(/^([+-])(\d{2}):(\d{2})$/);
    if (offset && Number(offset[2]) <= 23 && Number(offset[3]) < 60) {
      const minutes = (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === "-" ? -1 : 1);
      return new Date(epochMs + minutes * 60000).toISOString().slice(0, 10);
    }
    try {
      const parts = new Intl.DateTimeFormat("en-US", {timeZone: timezone,
        year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(new Date(epochMs));
      const value = type => parts.find(part => part.type === type)?.value;
      return `${value("year")}-${value("month")}-${value("day")}`;
    } catch (_) { return ""; }
  }
  const date = new Date(epochMs);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function completionScopeForReport(report) {
  const now = Date.now();
  if (report.alarmOccurrence !== undefined) {
    const occurrence = report.alarmOccurrence;
    if (!occurrence || typeof occurrence.alarmName !== "string" || !occurrence.alarmName ||
        !Number.isFinite(Number(occurrence.calcFireTime)) || Number(occurrence.calcFireTime) <= 0) {
      return {error: "invalid alarm occurrence in completion report"};
    }
    return {occurrence: {alarmName: occurrence.alarmName, calcFireTime: Number(occurrence.calcFireTime)}};
  }
  const explicit = report.completionScope !== undefined;
  const scope = explicit ? report.completionScope : {};
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) return {error: "invalid completion scope"};
  const evaluated = scope.evaluatedAtISO === undefined ? now : Date.parse(scope.evaluatedAtISO);
  if (!Number.isFinite(evaluated) || evaluated > now + 30000 || now - evaluated > 15 * 60000) {
    return {error: "outdated or invalid completion evaluation time"};
  }
  if (scope.windowStartISO !== undefined || scope.windowEndISO !== undefined) {
    const start = Date.parse(scope.windowStartISO), end = Date.parse(scope.windowEndISO);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end - start > 48 * 3600000 ||
        evaluated < start || evaluated >= end) return {error: "invalid completion day window"};
    return {start, end};
  }
  const timezone = scope.timezone === undefined ? "" : String(scope.timezone);
  const dayKey = completionDayKey(evaluated, timezone);
  if (!dayKey) return {error: "invalid completion timezone"};
  return {dayKey, timezone, evaluated, legacy: !explicit};
}

function completionAppliesToEntry(entry, scope) {
  const fireMs = Number(entry.calcFireTime) * 1000;
  if (!Number.isFinite(fireMs) || fireMs <= 0) return false;
  if (scope.occurrence) return entry.alarmName === scope.occurrence.alarmName &&
    Number(entry.calcFireTime) === scope.occurrence.calcFireTime;
  if (scope.start !== undefined) return fireMs >= scope.start && fireMs < scope.end;
  if (!scope.legacy && completionDayKey(fireMs, scope.timezone) === scope.dayKey) return true;
  // Old loggers without a usable cache carry no evaluation window. Only past
  // occurrences can be suppressed; future early completion needs a valid scope.
  return scope.legacy && fireMs <= scope.evaluated && scope.evaluated - fireMs < 24 * 3600000;
}

function currentCachedCompletionScope(completedIDs) {
  try {
    const cachePath = ensureLockoutCachePathInitialized();
    if (!cachePath || !fm.fileExists(cachePath)) return null;
    const parsed = safeJSONParse(readRequiredState(fm, cachePath));
    const cache = parsed.ok ? parsed.val : null;
    const age = Date.now() - Date.parse(cache?.generatedAtISO);
    if (!cache || cache.ok !== true || !(age >= 0 && age <= 90000) || !trackingWindowCurrent(cache,Date.now())) return null;
    if (!Array.isArray(completedIDs) || !completedIDs.length || !completedIDs.every(id => {
      const metric = cache.reminderState?.byID?.[id];
      return metric && metric.found !== false && metric.complete === true;
    })) return null;
    const day = cache.virtualDay;
    if (day?.enabled === true) {
      const scope = {evaluatedAtISO: cache.generatedAtISO, windowStartISO: day.windowStartISO,
        windowEndISO: day.windowEndISO, timezone: day.timezone || cache.timezone || day.timezoneOffset || ""};
      return completionScopeForReport({completionScope: scope}).error ? null : scope;
    }
    return {evaluatedAtISO: cache.generatedAtISO, timezone: cache.timezone || ""};
  } catch (_) { return null; } // Optional data never authorizes a wider scope on failure.
}

async function applyTaskLogCompletions(input, registryAfter) {
  const parsed = getCompletedTaskMetricIDs(input.taskLogResponseRaw);
  if (parsed.error) {
    addError(`WARN: ${parsed.error}; task loops were not reset.`);
    return;
  }
  if (!parsed.ids.length) return;
  const report = JSON.parse(input.taskLogResponseRaw);
  if (report.alarmOccurrence === undefined && report.completionScope === undefined) {
    const cachedScope = currentCachedCompletionScope(parsed.ids);
    if (cachedScope) report.completionScope = cachedScope;
  }
  const scope = completionScopeForReport(report);
  if (scope.error) { addError(`WARN: ${scope.error}; task loops were not reset.`); return; }
  const explicitlyIncomplete = new Set(report.metricsByID.filter((m) => m && !taskMetricIsComplete(m))
    .map((m) => String(m.metricID || "").trim()));
  const completedIDs = new Set(parsed.ids);
  for (const entry of registryAfter) {
    if (entry.taskLoopEnabled === false || !completionAppliesToEntry(entry, scope)) continue;
    const taskIDs = Array.isArray(entry?.taskIDs)
      ? entry.taskIDs.map((x) => String(x ?? "").trim()).filter(Boolean) : [];
    if (!taskIDs.length || !taskIDs.some((id) => completedIDs.has(id))) continue;
    if (taskIDs.some((id) => explicitlyIncomplete.has(id))) continue;
    const remainingIDs = taskIDs.filter((id) => !completedIDs.has(id));
    if (remainingIDs.length && !await checkTaskIDsCompleteFailOpen(remainingIDs)) continue;
    completeTaskOccurrence(entry, input.iosAlarms);
  }
}

function completeTaskOccurrence(entry, iosAlarms) {
  const previous = ownedAlarmSlots(entry, true);
  // Completion can land on either side of Create Alarm. Retain an unseen
  // proposal so a later confirmation can remove it without rearming a task.
  const move = entry.qrScanMove;
  const slot = move && parseHHMMString(move.hhmm);
  if (slot && findIOSMatches(iosAlarms, entry.alarmName, slot.hh, slot.mm)) {
    previous.push({epoch: move.epoch, hhmm: move.hhmm});
    delete entry.qrScanMove;
  }
  entry.taskSatisfied = true;
  entry.taskCheckFirstFireHandled = true;
  setTaskCheck(entry, 0);
  cancelQRLoop(entry);
  retireReplacedAlarms(entry, previous, iosAlarms);
}

function findIOSMatches(iosAlarms, name, hh, mm) {
  let count = 0;
  for (const a of iosAlarms) {
    if (a.name === name && a.hh === hh && a.mm === mm) count++;
  }
  return count;
}

function queueDeleteIOSIfUnique(iosAlarms, name, epochSec) {
  return queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, name, "", epochSec);
}

function queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, name, storedHHMM, fallbackEpochSec) {
  let hhmm = parseHHMMString(storedHHMM);

  if (!hhmm && Number.isFinite(Number(fallbackEpochSec)) && Number(fallbackEpochSec) > 0) {
    hhmm = epochToHHMM(fallbackEpochSec);
  }

  if (!hhmm) return false;

  const c = findIOSMatches(iosAlarms, name, hhmm.hh, hhmm.mm);
  if (c === 1 || (c > 1 && DELETE_DUPLICATE_ALARMS)) {
    output.alarmsToDelete.push({ name, hh: hhmm.hh, mm: hhmm.mm });
    return true;
  }
  if (c > 1) addError(`ERR: duplicate iOS alarms found (won't delete): "${name}" @ ${hhmm.hh}:${hhmm.mm}`);
  return false;
}

function queueAddIOSIfMissing(iosAlarms, name, epochSec) {
  const { hh, mm } = epochToHHMM(epochSec);
  const deleting = output.alarmsToDelete.some((alarm) => alarm.name === name && alarm.hh === hh && alarm.mm === mm);
  const c = deleting ? 0 : findIOSMatches(iosAlarms, name, hh, mm);
  if (c === 0) {
    output.alarmsToAdd.push({ name, time: epochTo12HourTime(epochSec) });
    return true;
  }
  if (c > 1 && DELETE_DUPLICATE_ALARMS) {
    // Shortcuts deletes every alarm matching this name and time. Re-add one
    // canonical occurrence after removing the duplicated set.
    output.alarmsToDelete.push({ name, hh, mm, _cleanup: true });
    output.alarmsToAdd.push({ name, time: epochTo12HourTime(epochSec) });
    return true;
  }
  if (c > 1) addError(`ERR: duplicate iOS alarms exist (won't add): "${name}" @ ${hh}:${mm}`);
  return false;
}

function refreshNextFireHHMMAndDeleteStaleIOS(iosAlarms, entry) {
  const next = Number(entry?.nextFireTime ?? 0);
  if (!Number.isFinite(next) || next <= 0) {
    entry.nextFireHHMM = "";
    return;
  }

  const desiredHHMM = epochToHHMMString(next);
  const stored = parseHHMMString(entry.nextFireHHMM);
  if (stored && `${stored.hh}:${stored.mm}` !== desiredHHMM) {
    queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, entry.alarmName, entry.nextFireHHMM, next);
  }
  entry.nextFireHHMM = desiredHHMM;
}

function dedupeOutputOps() {
  const seenDel = new Set();
  output.alarmsToDelete = output.alarmsToDelete.filter((a) => {
    const k = `${a.name}|||${a.hh}|||${a.mm}`;
    if (seenDel.has(k)) return false;
    seenDel.add(k);
    return true;
  });

  const seenAdd = new Set();
  output.alarmsToAdd = output.alarmsToAdd.filter((a) => {
    const k = `${a.name}|||${a.time}`;
    if (seenAdd.has(k)) return false;
    seenAdd.add(k);
    return true;
  });

  const seenTD = new Set();
  const td = [];
  for (const a of output.triggerShortcutsToRunDetailed) {
    const spec = normalizeShortcutAction(a);
    if (!spec.name) continue;
    const k = `${a.triggerID || ""}|||${spec.name}|||${JSON.stringify(spec.input)}|||${spec.silenceAlarm ? 1 : 0}`;
    if (seenTD.has(k)) continue;
    seenTD.add(k);
    td.push({ ...spec, ...(a.triggerID ? {
      triggerKey: a.triggerKey, triggerID: a.triggerID, taskReset: a.taskReset, hasQR: a.hasQR,
    } : {}) });
  }
  output.triggerShortcutsToRun = td.map((a) => a.name);
  output.triggerShortcutsToRunDetailed = td.map((a, i) => ({ name: a.name, input: a.input,
    ...(a.triggerID ? {triggerKey: a.triggerKey, triggerID: a.triggerID, taskReset: a.taskReset, hasQR: a.hasQR,
      lastInGroup: td[i + 1]?.triggerID !== a.triggerID ? 1 : 0} : {}) }));
}

// ---------- Calendar alarm normalization ----------
function normalizeCalendarAlarmObject(rawObj) {
  const errPrefix = `Alarm validation: `;
  if (!rawObj || typeof rawObj !== "object") return { ok: false, err: `${errPrefix}not an object` };

  const alarmName = rawObj.alarmName;
  if (typeof alarmName !== "string" || alarmName.trim() === "") {
    return { ok: false, err: `${errPrefix}missing/invalid alarmName` };
  }

  const upper = (v, def) => (typeof v === "string" ? v.trim().toUpperCase() : def);
  const lower = (v, def) => (typeof v === "string" ? v.trim().toLowerCase() : def);
  const intInRange = (v, def, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    const i = Math.trunc(n);
    if (i < min || i > max) return def;
    return i;
  };
  const offsetMinInRange = (v, def, min, max) => {
    let minutes;
    if (typeof v === "string") {
      const trimmed = v.trim();
      const unitMatch = trimmed.match(/^([+-]?)(\d+)([hdm])$/i);
      if (unitMatch) {
        const sign = unitMatch[1] === "-" ? -1 : 1;
        const amount = Number(unitMatch[2]);
        const unit = unitMatch[3].toLowerCase();
        const multiplier = unit === "h" ? 60 : unit === "d" ? 1440 : 1;
        minutes = sign * amount * multiplier;
      } else if (trimmed !== "") {
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) minutes = Math.trunc(numeric);
      }
    } else if (Number.isFinite(Number(v))) {
      minutes = Math.trunc(Number(v));
    }
    if (!Number.isFinite(minutes)) return def;
    if (minutes < min || minutes > max) return def;
    return minutes;
  };
  const num = (v, def) => (Number.isFinite(Number(v)) ? Number(v) : def);

  const status = upper(rawObj.status, "ON");
  if (status !== "ON" && status !== "OFF") return { ok: false, err: `${errPrefix}status must be ON/OFF` };

  const reference = lower(rawObj.reference, "start");
  if (reference !== "start" && reference !== "end") return { ok: false, err: `${errPrefix}reference must be start/end` };

  const offsetMin = offsetMinInRange(rawObj.offsetMin, 0, -10080, 10080);

  // Calendar notes retain the saved ID; downstream consumers use only the effective ID.
  const qrCodeID = rawObj.qrEnabled === false ? "" : typeof rawObj.qrCodeID === "string" ? rawObj.qrCodeID.trim() : "";
  if (rawObj.qrEnabled === true && !qrCodeID) return { ok: false, err: `${errPrefix}qrCodeID is required when qrEnabled is true` };
  if (qrCodeID.includes(" ")) return { ok: false, err: `${errPrefix}qrCodeID must not contain spaces` };

  const qrSoundPath = typeof rawObj.qrSoundPath === "string" && rawObj.qrSoundPath.trim() ? rawObj.qrSoundPath : "marimba.mp3";
  const qrVol = intInRange(rawObj.qrVol, 40, 1, 100);

  const qrShortcutsOnScan = normalizeShortcutActionList(rawObj.qrShortcutsOnScan ?? rawObj.qrShortcutOnScan);
  const shortcutsOnTrigger = normalizeShortcutActionList(rawObj.shortcutsOnTrigger ?? rawObj.shortcutOnTrigger);
  const silenceAlarm = rawObj.silenceAlarm === true || shortcutsOnTrigger.some((x) => x.silenceAlarm === true);

  const locationMode = lower(rawObj.locationMode, "off");
  if (!["off", "whitelist", "blacklist"].includes(locationMode)) {
    return { ok: false, err: `${errPrefix}locationMode must be off/whitelist/blacklist` };
  }

  let locations = [];
  if (Array.isArray(rawObj.locations)) {
    const tmp = [];
    for (const pair of rawObj.locations) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const lat = Number(pair[0]), lon = Number(pair[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      let radiusMeters = Number(pair[2]);
      if (!Number.isFinite(radiusMeters)) radiusMeters = Number(rawObj.radiusMeters);
      if (!Number.isFinite(radiusMeters)) radiusMeters = 50;
      const radius = Math.min(500, Math.max(1, Math.trunc(radiusMeters)));
      tmp.push([lat, lon, radius]);
    }
    locations = tmp;
  }

  const radiusMeters = intInRange(rawObj.radiusMeters, 50, 1, 500);

  const silenceIfDriving = upper(rawObj.silenceIfDriving, "OFF");
  if (silenceIfDriving !== "ON" && silenceIfDriving !== "OFF") {
    return { ok: false, err: `${errPrefix}silenceIfDriving must be ON/OFF` };
  }

  const conflictingCalendars = Array.isArray(rawObj.conflictingCalendars)
    ? rawObj.conflictingCalendars.filter((x) => typeof x === "string" && x.trim())
    : [];

  const parseReschedMinutes = (v) => {
    // Backward compatible:
    // - number => { min: number, max: 45 }
    // - object => { min, max }
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const min = intInRange(v.min, 0, 0, 500);
      const maxRaw = intInRange(v.max, 45, 0, 500);
      return { min, max: Math.max(min, maxRaw) };
    }
    const min = intInRange(v, 0, 0, 500);
    return { min, max: Math.max(min, 45) };
  };

  const contextEnabled = rawObj.contextEnabled !== false;
  const rescheduleMode = rawObj.rescheduleMode == null ? null : String(rawObj.rescheduleMode).toLowerCase();
  if (rescheduleMode !== null && !["fixed", "smart"].includes(rescheduleMode)) {
    return { ok: false, err: `${errPrefix}rescheduleMode must be fixed/smart` };
  }
  const rescheduleIntervalMinutes = rescheduleNumber(rawObj.rescheduleIntervalMinutes, 10, 0, 500);
  const rescheduleWindowMinutes = rescheduleNumber(rawObj.rescheduleWindowMinutes, 120, 0, 1440);
  const reschedMinutes = parseReschedMinutes(rawObj.reschedMinutes);
  const taskLoopMin = intInRange(rawObj.taskLoopMin, 0, 0, 500);
  const taskLoopEnabled = rawObj.taskLoopEnabled !== false;
  const taskIDs = Array.isArray(rawObj.taskIDs)
    ? rawObj.taskIDs.filter((x) => typeof x === "string" && x.trim())
    : [];
  const checkTasksFirstTime = typeof rawObj.checkTasksFirstTime === "boolean"
    ? rawObj.checkTasksFirstTime
    : !(rawObj.ignoreTaskCheckFirstTime === true || rawObj.alwaysRunAlarmOnce === true);
  const maxReschedules = intInRange(rawObj.maxReschedules, 1, 0, 10);

  return {
    ok: true,
    val: {
      alarmName,
      status,
      offsetMin,
      reference,
      qrCodeID,
      qrSoundPath,
      qrVol,
      qrShortcutsOnScan,
      shortcutsOnTrigger,
      silenceAlarm,
      locationMode,
      locations,
      radiusMeters,
      silenceIfDriving,
      conflictingCalendars,
      reschedMinutes,
      contextEnabled,
      rescheduleMode,
      rescheduleIntervalMinutes,
      rescheduleWindowMinutes,
      taskLoopMin,
      taskLoopEnabled,
      taskIDs,
      checkTasksFirstTime,
      maxReschedules,
    },
  };
}

// ---------- Registry shape / identity ----------
function registryKey(entry) {
  return `${String(entry?.alarmName ?? "")}|||${String(entry?.calcFireTime ?? "")}`;
}

function normalizeReschedMinutesRange(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const minRaw = Number(value.min);
    const maxRaw = Number(value.max);
    const min = Number.isFinite(minRaw) ? Math.trunc(minRaw) : 0;
    const max = Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : 45;
    const minClamped = Math.max(0, Math.min(min, 500));
    const maxClamped = Math.max(0, Math.min(max, 500));
    return { min: minClamped, max: Math.max(minClamped, maxClamped) };
  }

  const legacy = Number(value);
  const min = Number.isFinite(legacy) ? Math.max(0, Math.min(Math.trunc(legacy), 500)) : 0;
  return { min, max: Math.max(min, 45) };
}

function ensureRegistryEntryShape(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (typeof entry.alarmName !== "string" || !entry.alarmName) return null;

  const cft = Number(entry.calcFireTime);
  if (!Number.isFinite(cft)) return null;

  entry.calcFireTime = floorToMinute(Math.trunc(cft));

  const nf = Number(entry.nextFireTime);
  entry.nextFireTime = floorToMinute(Number.isFinite(nf) ? Math.trunc(nf) : entry.calcFireTime);
  if (typeof entry.nextFireHHMM !== "string") entry.nextFireHHMM = "";

  const pf = Number(entry.prevFireTime);
  entry.prevFireTime = Number.isFinite(pf) ? floorToMinute(Math.trunc(pf)) : 0;
  if (typeof entry.prevFireHHMM !== "string") entry.prevFireHHMM = "";

  if (entry.firstQRFireTime === "" || typeof entry.firstQRFireTime === "undefined") {
    entry.firstQRFireTime = "";
  } else {
    const fq = Number(entry.firstQRFireTime);
    entry.firstQRFireTime = Number.isFinite(fq) ? Math.trunc(fq) : "";
  }

  entry.qrActive = !!entry.qrActive;
  entry.qrPending = entry.qrPending === true;
  const qps = Number(entry.qrPendingSince);
  entry.qrPendingSince = Number.isFinite(qps) && qps > 0 ? Math.trunc(qps) : 0;
  const qb = Number(entry.qrBackupFireTime);
  entry.qrBackupFireTime = Number.isFinite(qb) ? floorToMinute(Math.trunc(qb)) : 0;
  if (typeof entry.qrBackupHHMM !== "string") entry.qrBackupHHMM = "";

  // Registry-only task keys:
  // - taskSatisfied: suppress scheduling once this task-loop alarm is satisfied.
  // - taskCheckFirstFireHandled: tracks whether checkTasksFirstTime=false has already consumed its initial override.
  // - taskLoopEligible: allows taskLoopMin follow-ups only after at least one ungated fire reached task handling.
  entry.taskSatisfied = !!entry.taskSatisfied;
  entry.taskCheckFirstFireHandled = entry.taskCheckFirstFireHandled === true || entry.taskLoopFirstFireHandled === true;
  entry.taskLoopEligible = entry.taskLoopEligible === true;
  delete entry.taskLoopFirstFireHandled;
  delete entry.taskCooldownScheduled;

  // Fill calendar-derived fields best-effort
  if (typeof entry.status !== "string") entry.status = "ON";
  if (typeof entry.reference !== "string") entry.reference = "start";
  if (!Number.isFinite(Number(entry.offsetMin))) entry.offsetMin = 0;

  if (typeof entry.qrCodeID !== "string") entry.qrCodeID = "";
  if (typeof entry.qrSoundPath !== "string" || !entry.qrSoundPath.trim()) entry.qrSoundPath = "marimba.mp3";
  if ('qrSoundLen' in entry) registryMigrationNeeded = true;
  delete entry.qrSoundLen;
  if (!Number.isFinite(Number(entry.qrVol))) entry.qrVol = 40;
  entry.qrShortcutsOnScan = normalizeShortcutActionList(entry.qrShortcutsOnScan ?? entry.qrShortcutOnScan);
  entry.shortcutsOnTrigger = normalizeShortcutActionList(entry.shortcutsOnTrigger ?? entry.shortcutOnTrigger);
  entry.silenceAlarm = entry.silenceAlarm === true || entry.shortcutsOnTrigger.some((x) => x.silenceAlarm === true);
  delete entry.qrShortcutOnScan;
  delete entry.shortcutOnTrigger;

  if (typeof entry.locationMode !== "string") entry.locationMode = "off";
  if (!Array.isArray(entry.locations)) entry.locations = [];
  if (!Number.isFinite(Number(entry.radiusMeters))) entry.radiusMeters = 50;

  if (typeof entry.silenceIfDriving !== "string") entry.silenceIfDriving = "OFF";
  if (!Array.isArray(entry.conflictingCalendars)) entry.conflictingCalendars = [];
  entry.reschedMinutes = normalizeReschedMinutesRange(entry.reschedMinutes);
  entry.contextEnabled = entry.contextEnabled !== false;
  entry.rescheduleMode = ["fixed", "smart"].includes(entry.rescheduleMode) ? entry.rescheduleMode : null;
  entry.rescheduleIntervalMinutes = rescheduleNumber(entry.rescheduleIntervalMinutes, 10, 0, 500);
  entry.rescheduleWindowMinutes = rescheduleNumber(entry.rescheduleWindowMinutes, 120, 0, 1440);
  if (!Number.isFinite(Number(entry.taskLoopMin))) entry.taskLoopMin = 0;
  entry.taskLoopEnabled = entry.taskLoopEnabled !== false;
  if (!Array.isArray(entry.taskIDs)) {
    if (Number.isFinite(Number(entry.taskRow)) && Number(entry.taskRow) > 0) {
      entry.taskIDs = [String(entry.taskRow)];
    } else {
      entry.taskIDs = [];
    }
  } else {
    entry.taskIDs = entry.taskIDs.filter((x) => typeof x === "string" && x.trim());
  }
  if (typeof entry.checkTasksFirstTime !== "boolean") {
    entry.checkTasksFirstTime = !(entry.ignoreTaskCheckFirstTime === true || entry.alwaysRunAlarmOnce === true);
  }
  delete entry.ignoreTaskCheckFirstTime;
  delete entry.alwaysRunAlarmOnce;
  if (!Number.isFinite(Number(entry.maxReschedules))) entry.maxReschedules = 1;

  const migrating = entry.scheduleVersion !== 2;
  if (migrating) {
    registryMigrationNeeded = true;
    const legacyMinuteRestart = hasTaskLoop(entry) && Number(entry.firstQRFireTime) > 0 &&
      Number(entry.maxReschedules) <= 0 && Number(entry.taskLoopMin) !== 1 &&
      Number(entry.qrBackupFireTime) === Number(entry.nextFireTime) + 120;
    entry.taskCheckFireTime = hasTaskLoop(entry)
      ? (legacyMinuteRestart ? Math.max(0, Number(entry.prevFireTime) || 0) : entry.nextFireTime) : 0;
    entry.taskCheckHHMM = hasTaskLoop(entry)
      ? (legacyMinuteRestart ? entry.prevFireHHMM : entry.nextFireHHMM) : "";
    entry.qrRestartFireTime = legacyMinuteRestart || ((entry.qrActive || entry.qrPending) &&
      !hasTaskLoop(entry)) ? entry.nextFireTime : 0;
    entry.qrRestartHHMM = entry.qrRestartFireTime ? entry.nextFireHHMM : "";
    entry.qrFallbackFireTime = entry.qrBackupFireTime;
    entry.qrFallbackHHMM = entry.qrBackupHHMM;
    entry.qrGeneration = Number(entry.firstQRFireTime) > 0 ? 1 : 0;
  }
  for (const key of ["taskCheckFireTime", "qrRestartFireTime", "qrFallbackFireTime"]) {
    entry[key] = Number(entry[key]) > 0 ? floorToMinute(Number(entry[key])) : 0;
  }
  for (const key of ["taskCheckHHMM", "qrRestartHHMM", "qrFallbackHHMM"]) {
    if (typeof entry[key] !== "string") entry[key] = "";
  }
  entry.qrGeneration = Math.max(0, Math.trunc(Number(entry.qrGeneration) || 0));
  entry.retiredAlarmTimes = Array.isArray(entry.retiredAlarmTimes)
    ? entry.retiredAlarmTimes.filter((x) => x && Number(x.epoch) > 0 && parseHHMMString(x.hhmm)) : [];
  entry.scheduleVersion = 2;
  syncScannerPointers(entry);

  return entry;
}

function hasTaskLoop(entry) {
  return entry?.taskLoopEnabled !== false && Array.isArray(entry?.taskIDs) && entry.taskIDs.length > 0;
}

function setTaskCheck(entry, epoch) {
  delete entry.qrScanPlan;
  entry.taskCheckFireTime = Number(epoch) > 0 ? floorToMinute(epoch) : 0;
  entry.taskCheckHHMM = entry.taskCheckFireTime ? epochToHHMMString(entry.taskCheckFireTime) : "";
  if (hasTaskLoop(entry)) {
    entry.nextFireTime = entry.taskCheckFireTime;
    entry.nextFireHHMM = entry.taskCheckHHMM;
  }
}

function syncScannerPointers(entry) {
  if (hasTaskLoop(entry)) {
    entry.nextFireTime = Number(entry.taskCheckFireTime) || 0;
    entry.nextFireHHMM = entry.taskCheckHHMM || "";
  } else if (entry.qrActive || entry.qrPending) {
    entry.nextFireTime = Number(entry.qrRestartFireTime) || 0;
    entry.nextFireHHMM = entry.qrRestartHHMM || "";
  }
  const fallback = Number(entry.qrFallbackFireTime) || 0;
  const sharedTask = hasTaskLoop(entry) && fallback === Number(entry.taskCheckFireTime);
  entry.qrBackupFireTime = sharedTask ? 0 : fallback;
  entry.qrBackupHHMM = entry.qrBackupFireTime ? entry.qrFallbackHHMM : "";
}

function ownedAlarmSlots(entry, includePrevious = false, includeSleepSkipped = false) {
  const fields = [
    ["nextFireTime", "nextFireHHMM"], ["taskCheckFireTime", "taskCheckHHMM"],
    ["qrRestartFireTime", "qrRestartHHMM"], ["qrFallbackFireTime", "qrFallbackHHMM"],
    ["qrBackupFireTime", "qrBackupHHMM"],
  ];
  if (includePrevious) fields.push(["prevFireTime", "prevFireHHMM"]);
  const slots = [];
  const seen = new Set();
  for (const [timeKey, mirrorKey] of fields) {
    const epoch = Number(entry[timeKey]) || 0;
    if (epoch <= 0 || (!includeSleepSkipped && entry.sleepSkippedFireTimes?.includes(epoch))) continue;
    const hhmm = entry[mirrorKey] || epochToHHMMString(epoch);
    if (seen.has(hhmm)) continue;
    seen.add(hhmm);
    slots.push({ epoch, hhmm });
  }
  return slots;
}

function retireReplacedAlarms(entry, previous, iosAlarms) {
  const wanted = new Set(ownedAlarmSlots(entry).map((x) => x.hhmm));
  const retired = Array.isArray(entry.retiredAlarmTimes) ? entry.retiredAlarmTimes : [];
  for (const slot of previous) {
    if (wanted.has(slot.hhmm)) continue;
    if (!retired.some((x) => x.hhmm === slot.hhmm)) retired.push(slot);
  }
  entry.retiredAlarmTimes = retired;
  entry.prevFireTime = 0;
  entry.prevFireHHMM = "";
  cleanupRetiredAlarms(entry, iosAlarms);
}

function cleanupRetiredAlarms(entry, iosAlarms) {
  const wanted = new Set(ownedAlarmSlots(entry).map((x) => x.hhmm));
  entry.retiredAlarmTimes = (entry.retiredAlarmTimes || []).filter((slot) => {
    if (wanted.has(slot.hhmm)) return false;
    const hhmm = parseHHMMString(slot.hhmm);
    if (!hhmm || !findIOSMatches(iosAlarms, entry.alarmName, hhmm.hh, hhmm.mm)) return false;
    queueCleanupIOSAlarm(entry, slot, iosAlarms);
    // Keep ownership until a later Clock snapshot confirms deletion.
    return true;
  });
}

function isCleanupProtected(entry, slot, now = nowEpoch()) {
  const age = now - Number(slot.epoch);
  return !entry.qrCodeID && !entry.silenceAlarm && !entry.taskSatisfied && !entry.sleepSkippedFireTimes?.includes(slot.epoch) &&
    age >= 0 && age < CLEANUP_GRACE_SEC;
}

function queueCleanupIOSAlarm(entry, slot, iosAlarms) {
  if (isCleanupProtected(entry, slot)) return false;
  const start = output.alarmsToDelete.length;
  const queued = queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, entry.alarmName, slot.hhmm, slot.epoch);
  // Explicit silencing, QR cancellation, and task completion keep their
  // existing immediate deletion behavior.
  if (!entry.qrCodeID && !entry.silenceAlarm && !entry.taskSatisfied) {
    for (const alarm of output.alarmsToDelete.slice(start)) alarm._cleanup = true;
  }
  return queued;
}

function cancelQRLoop(entry) {
  entry.qrActive = false;
  entry.qrPending = false;
  entry.qrPendingSince = 0;
  entry.qrRestartFireTime = 0;
  entry.qrRestartHHMM = "";
  entry.qrFallbackFireTime = 0;
  entry.qrFallbackHHMM = "";
  entry.qrBackupFireTime = 0;
  entry.qrBackupHHMM = "";
  if (!hasTaskLoop(entry) && Number(entry.firstQRFireTime) > 0) {
    entry.nextFireTime = 0;
    entry.nextFireHHMM = "";
  }
}

function expireRegistryEntries(registry, iosAlarms) {
  const now = nowEpoch();
  return registry.filter((entry) => {
    const expired = entry.calcFireTime < now - TTL_HARD_SEC ||
      (entry.qrActive && (!(Number(entry.firstQRFireTime) > 0) || now - entry.firstQRFireTime > QR_TIMEOUT_SEC));
    if (!expired) return true;
    for (const slot of ownedAlarmSlots(entry, true).concat(entry.retiredAlarmTimes || [])) {
      queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, entry.alarmName, slot.hhmm, slot.epoch);
    }
    return false;
  });
}

function cleanupScannedQRLoops(registry, iosAlarms) {
  for (const entry of registry) {
    // Legacy records may already have a retry beyond the configured cutoff.
    if (entry.qrCodeID && hasTaskLoop(entry) && entry.taskCheckFireTime > rescheduleDeadline(entry)) {
      const previous = ownedAlarmSlots(entry, true);
      setTaskCheck(entry, 0);
      retireReplacedAlarms(entry, previous, iosAlarms);
    }
    if (entry.taskSatisfied || (!entry.qrActive && !entry.qrPending && Number(entry.firstQRFireTime) > 0)) {
      const previous = ownedAlarmSlots(entry, true);
      if (entry.taskSatisfied) setTaskCheck(entry, 0);
      cancelQRLoop(entry);
      retireReplacedAlarms(entry, previous, iosAlarms);
    }
    cleanupRetiredAlarms(entry, iosAlarms);
  }
}

// A scan never trusts the return value of Create Alarm. The native Engine
// supplies a new Clock snapshot on the confirmation call. A normal Engine
// invocation can finish an interrupted handoff using the same rule.
function confirmScannedChecks(registry, iosAlarms, ticket) {
  const now = nowEpoch();
  for (const entry of registry) {
    const move = entry.qrScanMove;
    if (!move || (ticket && move.ticket !== ticket)) continue;
    const slot = parseHHMMString(move.hhmm);
    if (!slot || !(move.from > 0 && move.epoch > move.from) || !Number.isFinite(move.epoch)) {
      delete entry.qrScanMove;
      continue;
    }
    const matches = iosAlarms.filter(a => a.name === entry.alarmName && a.hh === slot.hh && a.mm === slot.mm);
    const current = !entry.taskSatisfied && !entry.qrActive && !entry.qrPending &&
      hasTaskLoop(entry) && entry.qrCodeID && entry.taskCheckFireTime === move.from;
    const enabled = matches.some(a => a.isEnabled);
    // Don't abandon a pending move because a concurrent invocation read
    // Clock before the Scanner could dispatch create_alarms. If the original
    // fires first, it remains authoritative. Retain the target long enough
    // to remove a late creation after that original check has advanced.
    if (!enabled && now < move.epoch) {
      if (ticket && current) addError("Clock hasn't confirmed the new check for " + entry.alarmName +
        ". The original check was kept.");
      continue;
    }
    const prior = ownedAlarmSlots(entry, true);
    if (matches.length) prior.push({epoch: move.epoch, hhmm: move.hhmm});
    delete entry.qrScanMove;
    if (current && enabled && move.epoch <= rescheduleDeadline(entry) &&
        !duringSleep(entry.sleepWindows, move.epoch) && epochToHHMMString(move.epoch) === move.hhmm) {
      setTaskCheck(entry, move.epoch);
    }
    if (!entry.qrActive && !entry.qrPending) cancelQRLoop(entry);
    retireReplacedAlarms(entry, prior, iosAlarms);
  }
}

async function loadRegistry(fm, registryPath) {
  const raw = readRequiredState(fm, registryPath);
  const p = safeJSONParse(raw);
  if (!p.ok) {
    throw new Error(`registry.txt is corrupt. No alarm state was changed. (${p.err})`);
  }
  if (!Array.isArray(p.val)) {
    throw new Error("registry.txt is not a JSON array. No alarm state was changed.");
  }

  const out = [];
  for (const e of p.val) {
    const shaped = ensureRegistryEntryShape(e);
    if (shaped) out.push(shaped);
    else throw new Error("registry.txt contains a malformed entry. No alarm state was changed.");
  }
  return out;
}

function dropRegistryDuplicatesRandom(registryArr) {
  const groups = new Map();
  for (let i = 0; i < registryArr.length; i++) {
    const k = registryKey(registryArr[i]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }

  const toDrop = new Set();
  for (const [k, idxs] of groups.entries()) {
    if (idxs.length > 1) {
      addError(`WARN: duplicate registry entries for "${k}" — dropping all but one.`);
      const keep = idxs[Math.floor(Math.random() * idxs.length)];
      for (const idx of idxs) if (idx !== keep) toDrop.add(idx);
    }
  }

  if (toDrop.size === 0) return registryArr;
  return registryArr.filter((_, i) => !toDrop.has(i));
}

// ---------- Diff-based patch write ----------
function computeRegistryPatch(regBefore, regAfter) {
  const beforeMap = new Map(regBefore.map((e) => [registryKey(e), e]));
  const afterMap = new Map(regAfter.map((e) => [registryKey(e), e]));

  const adds = new Map();
  const removes = new Set();
  const fieldUpdates = new Map();

  for (const [k, a] of afterMap.entries()) {
    if (!beforeMap.has(k)) {
      adds.set(k, a);
      continue;
    }
    const b = beforeMap.get(k);
    const fields = new Set([...Object.keys(b), ...Object.keys(a)]);

    const updates = {};
    const deletes = new Set();

    for (const f of fields) {
      const bs = JSON.stringify(b[f]);
      const as = JSON.stringify(a[f]);
      if (bs !== as) {
        if (typeof a[f] === "undefined") deletes.add(f);
        else updates[f] = a[f];
      }
    }

    if (Object.keys(updates).length || deletes.size) {
      fieldUpdates.set(k, { updates, deletes });
    }
  }

  for (const [k] of beforeMap.entries()) {
    if (!afterMap.has(k)) removes.add(k);
  }

  return { adds, removes, fieldUpdates, beforeMap };
}

function schedulingFingerprint(entry) {
  return JSON.stringify([entry.nextFireTime, entry.taskCheckFireTime,
    entry.qrScanPlan, entry.qrScanMove,
    entry.qrRestartFireTime, entry.qrFallbackFireTime, entry.qrGeneration, entry.nativePlaybackID,
    entry.firstQRFireTime, entry.maxReschedules, entry.configuredReschedules, entry.reschedulesUsed,
    entry.taskIDs, entry.taskLoopEnabled, entry.checkTasksFirstTime, entry.taskSatisfied,
    entry.taskCheckFirstFireHandled, entry.qrPending, entry.lastHandledFireTime, entry.sleepSkippedFireTimes, entry.sleepWindows,
    entry.retiredAlarmTimes]);
}

function applyRegistryPatch(regOnDiskNow, patch, iosAlarms = []) {
  const diskMap = new Map(regOnDiskNow.map((e) => [registryKey(e), e]));
  output.debug.rejectedScheduleKeys = [];
  const current = (key) => {
    const before = patch.beforeMap.get(key), disk = diskMap.get(key);
    if (!before || !disk || schedulingFingerprint(before) !== schedulingFingerprint(disk)) {
      output.debug.rejectedScheduleKeys.push(key);
      return false;
    }
    return true;
  };
  for (const k of patch.removes) if (current(k)) diskMap.delete(k);
  for (const [k, e] of patch.adds) {
    if (!diskMap.has(k)) diskMap.set(k, e);
    else output.debug.rejectedScheduleKeys.push(k);
  }
  for (const [k, upd] of patch.fieldUpdates) {
    const e = diskMap.get(k), before = patch.beforeMap.get(k);
    // A scan can commit while a completion report waits for the lock.
    // Apply the validated completion to the same task occurrence on disk
    // instead of losing the report or restoring pre-scan alarm pointers.
    if (upd.updates.taskSatisfied === true && e && before && !e.taskSatisfied &&
        (before.qrScanPlan || before.qrScanMove || e.qrScanMove) && hasTaskLoop(e) &&
        JSON.stringify(e.taskIDs) === JSON.stringify(before.taskIDs) &&
        schedulingFingerprint(before) !== schedulingFingerprint(e)) {
      completeTaskOccurrence(e, iosAlarms);
      continue;
    }
    if (!current(k)) continue;
    const scannedWhileComputing = before.qrActive === true && e.qrActive !== true;
    for (const [f, v] of Object.entries(upd.updates)) e[f] = v;
    for (const f of upd.deletes) delete e[f];
    if (scannedWhileComputing) {
      const previous = ownedAlarmSlots(e, true);
      cancelQRLoop(e);
      retireReplacedAlarms(e, previous, iosAlarms);
    }
  }
  return Array.from(diskMap.values());
}

function filterOutputAgainstCommittedSchedule(registry, iosAlarms, registryBefore, completionOnly = false) {
  const now = nowEpoch();
  const keyFor = (name, hhmm) => `${name}|||${hhmm}`;
  const opKey = (alarm) => keyFor(alarm.name, `${alarm.hh}:${alarm.mm}`);
  const desired = new Set();
  const future = new Map();
  const skipped = new Set();
  for (const entry of registry) {
    for (const slot of ownedAlarmSlots(entry)) {
      const key = keyFor(entry.alarmName, slot.hhmm);
      if (slot.epoch >= floorToMinute(now)) desired.add(key);
      if (!entry.taskSatisfied && slot.epoch > now && slot.epoch <= now + WINDOW_FUTURE_SEC &&
          (!future.has(key) || future.get(key).epoch > slot.epoch)) {
        future.set(key, { ...slot, name: entry.alarmName });
      }
    }
  }
  const rejected = new Set(output.debug.rejectedScheduleKeys || []);
  const blocked = new Set();
  const owned = new Set();
  const protectedKeys = new Set();
  // Use committed state for entries updated by this run, while retaining
  // ownership of entries removed by TTL or Calendar reconciliation.
  const owners = new Map([...registryBefore, ...registry].map((entry) => [registryKey(entry), entry]));
  for (const entry of owners.values()) {
    const slots = ownedAlarmSlots(entry, true).concat(entry.retiredAlarmTimes || []);
    if (Number(entry.lastHandledFireTime) > 0) {
      slots.push({ epoch: entry.lastHandledFireTime, hhmm: epochToHHMMString(entry.lastHandledFireTime) });
    }
    for (const slot of slots) {
      const key = keyFor(entry.alarmName, slot.hhmm);
      owned.add(key);
      if (isCleanupProtected(entry, slot, now)) protectedKeys.add(key);
    }
  }
  // A rejected concurrent schedule must not reconcile against its stale
  // Clock snapshot, including times that disappeared from the new schedule.
  for (const entry of [...registryBefore, ...registry]) {
    if (!entry.sleepSkippedFireTimes?.length && !rejected.has(registryKey(entry))) continue;
    for (const slot of ownedAlarmSlots(entry, true, true).concat(entry.retiredAlarmTimes || [])) {
      const key = keyFor(entry.alarmName, slot.hhmm);
      if (entry.sleepSkippedFireTimes?.includes(slot.epoch)) skipped.add(key);
      if (rejected.has(registryKey(entry))) blocked.add(key);
    }
  }
  // Disabled-alarm cleanup runs after every successful commit, including
  // fast-path runs, without fetching Calendar or changing runtime schedules.
  for (const alarm of completionOnly ? [] : iosAlarms) {
    const key = opKey(alarm);
    if (alarm.isEnabled || !owned.has(key) || protectedKeys.has(key) || blocked.has(key)) continue;
    const start = output.alarmsToDelete.length;
    queueDeleteIOSByStoredHHMMIfUnique(iosAlarms, alarm.name, `${alarm.hh}:${alarm.mm}`, 0);
    for (const op of output.alarmsToDelete.slice(start)) op._cleanup = true;
  }
  output.alarmsToAdd = output.alarmsToAdd.filter((alarm) => {
    if (rejected.has(alarm._ownerKey)) return false;
    const match = String(alarm.time).match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return false;
    const hour = Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
    const hhmm = `${pad2(hour)}:${match[2]}`;
    return desired.has(keyFor(alarm.name, hhmm)) && !blocked.has(keyFor(alarm.name, hhmm));
  });
  output.alarmsToDelete = output.alarmsToDelete.filter((alarm) => {
    const key = opKey(alarm);
    // A proposed retry can share a personal Clock label and time. Only a
    // previously armed slot still awaiting confirmed cleanup owns a deletion.
    if (skipped.has(key) && !owned.has(key)) return false;
    if (rejected.has(alarm._ownerKey) || blocked.has(key) || (alarm._cleanup && protectedKeys.has(key))) return false;
    const matches = iosAlarms.filter((a) => opKey(a) === key);
    if (completionOnly && future.has(key)) return false;
    // Keep an enabled alarm serving a future occurrence. A disabled one
    // must be replaced, rather than protected solely by its name/time.
    return !future.has(key) || matches.some((a) => !a.isEnabled) ||
      (DELETE_DUPLICATE_ALARMS && matches.length > 1);
  });
  const deleting = new Set(output.alarmsToDelete.map(opKey));
  // Replacements are added from the committed future schedule, never from
  // a past occurrence or a rejected calculation.
  for (const [key, slot] of future) {
    if (!completionOnly && deleting.has(key)) output.alarmsToAdd.push({ name: slot.name, time: epochTo12HourTime(slot.epoch) });
  }
  output.alarmsToAdd = output.alarmsToAdd.filter((alarm) => {
    const match = alarm.time.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    const hh = pad2(Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0));
    const key = keyFor(alarm.name, `${hh}:${match[2]}`);
    return deleting.has(key) || !findIOSMatches(iosAlarms, alarm.name, hh, match[2]);
  });
  output.triggerShortcutsToRunDetailed = output.triggerShortcutsToRunDetailed.filter((a) =>
    !rejected.has(a._ownerKey) && (!a.triggerID || registry.some((entry) =>
      registryKey(entry) === a.triggerKey && entry.triggerActionID === a.triggerID && !entry.taskSatisfied)));
  for (const list of [output.alarmsToAdd, output.alarmsToDelete, output.triggerShortcutsToRunDetailed]) {
    for (const item of list) { delete item._ownerKey; delete item._cleanup; }
  }
}

function registryEquals(a, b) {
  if (a.length !== b.length) return false;
  const m = new Map(a.map((e) => [registryKey(e), JSON.stringify(e)]));
  for (const e of b) {
    const k = registryKey(e);
    if (!m.has(k)) return false;
    if (m.get(k) !== JSON.stringify(e)) return false;
  }
  return true;
}

// ---------- Fired-alarm inference ----------
function inferFiredOwnedAlarms(iosAlarms, registryArr, nowSec) {
  const fired = [];
  registryArr.forEach((entry, registryIndex) => {
    const slots = hasTaskLoop(entry)
      ? [["taskCheckFireTime", "taskCheckHHMM", "task"]]
      : [["nextFireTime", "nextFireHHMM", "calendar"]];
    if (entry.qrActive || entry.qrPending) {
      slots.push(["qrRestartFireTime", "qrRestartHHMM", entry.qrPending ? "pendingQR" : "qrRestart"]);
      if (entry.qrActive) slots.push(["qrFallbackFireTime", "qrFallbackHHMM", "qrBackup"]);
    }
    const matches = new Map();
    for (const [field, mirror, purpose] of slots) {
      const epoch = Number(entry[field]) || 0;
      const age = nowSec - epoch;
      // Never treat a future alarm as fired. Accept delayed launches, using
      // the stored schedule transition to consume each purpose only once.
      if (epoch <= 0 || age < 0 || age > FIRED_ALARM_GRACE_SEC || epoch <= Number(entry.lastHandledFireTime || 0) ||
          entry.sleepSkippedFireTimes?.includes(epoch)) continue;
      const hhmm = parseHHMMString(entry[mirror]) || epochToHHMM(epoch);
      const count = findIOSMatches(iosAlarms, entry.alarmName, hhmm.hh, hhmm.mm);
      if (!count) continue;
      const key = `${hhmm.hh}:${hhmm.mm}`;
      if (!matches.has(key)) matches.set(key, {registryIndex,
        ios: {name: entry.alarmName, ...hhmm}, iosUnique: count === 1,
        firedEpoch: epoch, firedSource: field, purposes: []});
      matches.get(key).purposes.push(purpose);
    }
    // A late invocation may encounter both a restart and a missed task check.
    // Process task handling once and use the newest due QR tick for playback.
    const values = Array.from(matches.values());
    const task = values.find((x) => x.purposes.includes("task"));
    const chosen = task || values.sort((a, b) => b.firedEpoch - a.firedEpoch)[0];
    if (chosen) fired.push(chosen);
  });
  return fired.sort((a, b) => a.firedEpoch - b.firedEpoch || a.registryIndex - b.registryIndex);
}

// ---------- Gating helpers ----------
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ---- Travel-time estimate from coords only (tuned) ----
// Haversine distance in miles
function haversineMiles(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 3958.7613; // Earth radius in miles
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Detour factor based on straight-line distance (roads vs as-the-crow-flies)
function detourFactor(straightMiles) {
  if (straightMiles < 3) return 1.33;     // local streets / turns / lights
  if (straightMiles < 10) return 1.22;    // mixed arterial
  if (straightMiles < 60) return 1.14;    // often highway-dominant in suburbs
  return 1.15;                            // long trips: fairly direct but not perfect
}

// Average speed (mph) based on *road miles*
function avgSpeedMph(roadMiles) {
  if (roadMiles <= 2) return 18;
  if (roadMiles <= 8) return 25;
  if (roadMiles <= 20) return 45;
  if (roadMiles <= 80) return 58;
  return 55; // long trips include exits, towns, traffic variability
}

// Main estimator: returns integer minutes
function estimateDriveMinutes(lat1, lon1, lat2, lon2) {
  const OVERHEAD_MIN = 14; // lights/parking/getting onto main roads
  const straight = haversineMiles(lat1, lon1, lat2, lon2);

  const detour = detourFactor(straight);
  const roadMiles = straight * detour;

  const mph = avgSpeedMph(roadMiles);
  const driveMin = (roadMiles / mph) * 60;

  // Keep a small minimum for rapid retry noise, but allow large values so caller can
  // decide whether distance-based rescheduling is relevant.
  const raw = driveMin + OVERHEAD_MIN;
  const clamped = Math.max(2, raw);

  return Math.round(clamped);
}

function trackingWindowCurrent(cache, now) {
  const v = cache.virtualDay;
  if (v?.enabled && !(Date.parse(v.windowStartISO) <= +now && +now < Date.parse(v.windowEndISO))) return false;
  const clock = cache.correctionClock;
  const stamp = Date.parse(cache.generatedAtISO || cache.lastUpdated);
  if (!clock?.timezone || !Number.isFinite(clock.extension)) return true;
  try {
    const format = new Intl.DateTimeFormat("en-US", {timeZone:clock.timezone,year:"numeric",month:"numeric",day:"numeric"});
    const day = t => format.format(new Date(+t - clock.extension * 3600000));
    return day(stamp) === day(now);
  } catch (_) { return false; }
}
async function checkTaskIDsCompleteFailOpen(taskIDs) {
  if (!Array.isArray(taskIDs) || !taskIDs.length) return true;
  const cachePath = ensureLockoutCachePathInitialized();
  if (!cachePath) return false;
  // Completion is optional suppression data. Native refresh owns downloading;
  // don't stall the alarm on an old iCloud placeholder before task reset runs.
  if (fm.fileExists(cachePath) && fm.isFileStoredIniCloud?.(cachePath) && !fm.isFileDownloaded(cachePath)) {
    output.debug.taskCacheUnavailable = true;
    return false;
  }
  const raw = await safeReadString(fm, cachePath, "");
  const parsed = safeJSONParse(raw);
  const byID = parsed.ok && parsed.val?.ok !== false ? parsed.val?.reminderState?.byID : null;
  if (!byID || typeof byID !== "object") {
    addError("WARN: lockout cache missing successful reminderState.byID; treating task as incomplete.");
    return false;
  }
  const age = Date.now() - Date.parse(parsed.val.generatedAtISO);
  if (!(age >= 0 && age <= 90000) || !trackingWindowCurrent(parsed.val,Date.now())) {
    output.debug.taskCacheStale = true;
    return false;
  }
  return taskIDs.every((id) => {
    const metric = byID[String(id).trim()];
    return metric && metric.found !== false && metric.complete === true;
  });
}

function makeTaskResetterAction(entry, nextAlarmPayload) {
  const taskIDs = Array.isArray(entry?.taskIDs)
    ? entry.taskIDs.map((x) => String(x ?? "").trim()).filter((x) => x)
    : [];

  const payloadAlarm = nextAlarmPayload && typeof nextAlarmPayload === "object"
    ? nextAlarmPayload
    : {};
  const payload = {
    action: "task_alarm_reset",
    ...(typeof entry?.alarmName === "string" && Number(entry?.calcFireTime) > 0 ? {
      alarmOccurrence: {alarmName: entry.alarmName, calcFireTime: Number(entry.calcFireTime)},
    } : {}),
    taskLoopMetricIDs: taskIDs,
    qrCodeID: String(entry?.qrCodeID ?? ""),
    alarmToDelete: {
      name: String(payloadAlarm?.name ?? ""),
      hh: String(payloadAlarm?.hh ?? ""),
      mm: String(payloadAlarm?.mm ?? ""),
    },
  };

  return {
    name: CALENDAR_ALARMS_ACTIONS,
    input: [JSON.stringify(payload)],
    silenceAlarm: false,
  };
}

function shouldSkipTaskCheckOnInitialFire(entry) {
  return entry?.checkTasksFirstTime === false && entry?.taskCheckFirstFireHandled !== true;
}

function shouldAppendTaskResetter(entry) {
  return !shouldSkipTaskCheckOnInitialFire(entry);
}

function buildTriggerActionsForTaskLoop(entry, nextAlarmPayload) {
  const actions = normalizeShortcutActionList(entry?.shortcutsOnTrigger);
  if (!shouldAppendTaskResetter(entry)) return actions;
  actions.unshift(makeTaskResetterAction(entry, nextAlarmPayload));
  return actions;
}

async function findConflictReadyAt(entry, fireEpoch) {
  const names = Array.isArray(entry.conflictingCalendars) ? entry.conflictingCalendars : [];
  if (!names.length) return null;

  try {
    const allCals = await Calendar.forEvents();
    const calByName = new Map(allCals.map((c) => [c.title, c]));
    const intervals = [];
    for (const name of names) {
      const cal = calByName.get(name);
      if (!cal) continue;
      const start = new Date((fireEpoch - 12 * 60 * 60) * 1000);
      const end = new Date((fireEpoch + 12 * 60 * 60) * 1000);
      const events = await CalendarEvent.between(start, end, [cal]);
      for (const ev of events) {
        intervals.push([Math.floor(ev.startDate.getTime() / 1000), Math.floor(ev.endDate.getTime() / 1000)]);
      }
    }
    let ready = fireEpoch;
    // Advancing can expose another meeting. Stop only when the proposed time is free.
    while (true) {
      let latestEnd = null;
      for (const [start, end] of intervals) {
        if (ready >= start && ready < end && (latestEnd === null || end > latestEnd)) latestEnd = end;
      }
      if (latestEnd === null) return ready === fireEpoch ? null : ready;
      ready = floorToMinute(latestEnd + CONFLICT_BUFFER_MIN * 60);
    }
  } catch (e) {
    addError(`WARN: conflict check failed; treating as no conflict. (${String(e)})`);
    return null;
  }
}

async function computeLegacyRescheduleTime(entry, fireEpoch, currentFocus, currentLocation, includeTaskBaseline) {
  const candidates = [];
  const reschedRange = normalizeReschedMinutesRange(entry.reschedMinutes);
  const reschedMinutes = reschedRange.min;
  const reschedMax = reschedRange.max;

  // Conflicts can push later than baseline
  const conflictReady = await findConflictReadyAt(entry, fireEpoch);
  if (conflictReady !== null) {
    const conflictDelayMin = Math.max(0, Math.ceil((conflictReady - fireEpoch) / 60));
    if (conflictDelayMin <= reschedMax) candidates.push(conflictReady);
  }

  const taskLoopMin = Number(entry.taskLoopMin ?? 0);

  // Driving baseline
  const focus = String(currentFocus ?? "").trim().toLowerCase();
  if (String(entry.silenceIfDriving ?? "OFF").toUpperCase() === "ON" && focus === "driving" && reschedMinutes > 0) {
    candidates.push(floorToMinute(fireEpoch + reschedMinutes * 60));
  }

  // Task baseline (for task loops + task gating)
  if (includeTaskBaseline && taskLoopMin > 0) {
    candidates.push(floorToMinute(fireEpoch + taskLoopMin * 60));
  }

  // Location gating baselines (requires Scriptable location)
  const locationMode = String(entry.locationMode ?? "off").toLowerCase();
  const locs = Array.isArray(entry.locations) ? entry.locations : [];
  const defaultRadius = Number(entry.radiusMeters ?? 50);

  if ((locationMode === "whitelist" || locationMode === "blacklist") && locs.length > 0) {
    const cur = currentLocation; // null means the configured location gate fails closed
    if (cur) {
      let nearest = null;
      let nearestLat = null;
      let nearestLon = null;
      let nearestRadius = null;
      let insideAny = false;

      for (const pair of locs) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const lat = Number(pair[0]), lon = Number(pair[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const radius = Number.isFinite(Number(pair[2])) ? Number(pair[2]) : defaultRadius;

        const d = haversineMeters(cur.lat, cur.lon, lat, lon);
        if (nearest === null || d < nearest) {
          nearest = d;
          nearestLat = lat;
          nearestLon = lon;
          nearestRadius = radius;
        }
        if (d <= radius) insideAny = true;
      }

      if (nearest !== null) {
        output.debug.location = {
          current: { lat: cur.lat, lon: cur.lon },
          nearest: {
            lat: nearestLat,
            lon: nearestLon,
            distanceMeters: Math.round(nearest),
            radiusMeters: Number.isFinite(nearestRadius) ? nearestRadius : null,
          },
          insideAny,
          mode: locationMode,
        };
      }

      if (locationMode === "whitelist") {
        if (!insideAny && nearest !== null) {
          const minutes = estimateDriveMinutes(cur.lat, cur.lon, nearestLat, nearestLon);
          if (minutes <= reschedMax) {
            const sec = Math.max(60, minutes * 60);
            candidates.push(floorToMinute(fireEpoch + sec));
          }
        }
      } else if (locationMode === "blacklist") {
        if (insideAny && reschedMinutes > 0) {
          candidates.push(floorToMinute(fireEpoch + reschedMinutes * 60));
        }
      }
    } else {
      setLocationDebug({
        current: null,
        nearest: null,
        insideAny: null,
        mode: locationMode,
        reason: "currentLocation unavailable",
        decision: "failClosed",
      });
      if (reschedMinutes > 0) {
        candidates.push(floorToMinute(fireEpoch + reschedMinutes * 60));
      }
    }
  }

  if (!candidates.length && !includeTaskBaseline && reschedMinutes > 0) {
    candidates.push(floorToMinute(fireEpoch + reschedMinutes * 60));
  }
  if (!candidates.length) return null;

  let next = candidates[0];
  for (let i = 1; i < candidates.length; i++) if (candidates[i] > next) next = candidates[i];

  const maxAllowed = floorToMinute(fireEpoch + RESCHED_CLAMP_FUTURE_SEC);
  if (next > maxAllowed) next = maxAllowed;

  const minAllowed = floorToMinute(fireEpoch) + 60;
  if (next < minAllowed) next = minAllowed;

  return next;
}

function rescheduleNumber(value, fallback, min, max) {
  const number = value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
}

function rescheduleDeadline(entry) {
  // Older QR task definitions use the same window as the editor, while
  // ordinary legacy alarms keep their original context retry rules.
  if (!entry.rescheduleMode && !(entry.qrCodeID && hasTaskLoop(entry))) return Infinity;
  return Number(entry.calcFireTime) + rescheduleNumber(entry.rescheduleWindowMinutes, 120, 0, 1440) * 60;
}

function hasContextRetryTiming(entry) {
  return entry.rescheduleMode ? Number(entry.rescheduleIntervalMinutes) > 0
    : normalizeReschedMinutesRange(entry.reschedMinutes).min > 0;
}

async function findSmartCalendarTime(entry, fireEpoch, candidate, deadline, scanWindows) {
  const names = Array.isArray(entry.conflictingCalendars) ? entry.conflictingCalendars : [];
  if (!names.length || entry.contextEnabled === false) return candidate;
  try {
    const calendars = new Map((await Calendar.forEvents()).map((cal) => [cal.title, cal]));
    const intervals = [];
    for (const name of names) {
      const calendar = calendars.get(name);
      if (!calendar) continue;
      const events = await CalendarEvent.between(
        new Date((fireEpoch - 12 * 3600) * 1000), new Date((deadline + CONFLICT_BUFFER_MIN * 60) * 1000), [calendar]);
      for (const event of events) {
        const start = event.startDate.getTime() / 1000;
        const end = event.endDate.getTime() / 1000;
        if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
          intervals.push([start, Math.ceil((end + CONFLICT_BUFFER_MIN * 60) / 60) * 60]);
        }
      }
    }
    // Retain only time ranges. A scan can then honor the same busy periods
    // without doing Calendar I/O while holding the Scanner's registry lock.
    if (scanWindows) scanWindows.push(...intervals.sort((a, b) => a[0] - b[0]));
    let ready = candidate;
    while (ready <= deadline) {
      let next = ready;
      // Include each event's buffer, even if the event ends before the proposed retry.
      for (const [start, bufferedEnd] of intervals) {
        if (ready >= start && ready < bufferedEnd) next = Math.max(next, bufferedEnd);
      }
      if (next === ready) return ready;
      ready = next;
    }
    return null;
  } catch (e) {
    addError(`WARN: smart calendar check failed; using the candidate time. (${String(e)})`);
    return candidate;
  }
}

async function computeRescheduleTime(entry, fireEpoch, currentFocus, currentLocation, includeTaskBaseline, scanWindows) {
  if (!entry.rescheduleMode) {
    const legacyEntry = entry.contextEnabled === false
      ? {...entry, silenceIfDriving: "OFF", conflictingCalendars: [], locationMode: "off"} : entry;
    const next = await computeLegacyRescheduleTime(legacyEntry, fireEpoch, currentFocus, currentLocation, includeTaskBaseline);
    return next > rescheduleDeadline(entry) ? null : next;
  }
  const deadline = rescheduleDeadline(entry);
  const interval = Number(entry.rescheduleIntervalMinutes);
  // Clock and the scanner work in minutes. Startup seconds must not add a
  // minute, exceed an inclusive deadline, or create a retry at interval zero.
  const fireMinute = floorToMinute(fireEpoch);
  let candidate = fireMinute + (includeTaskBaseline ? Number(entry.taskLoopMin) : interval) * 60;
  if (entry.rescheduleMode === "smart" && !includeTaskBaseline && entry.contextEnabled !== false) {
    if (entry.locationMode === "whitelist" && currentLocation && entry.locations.length) {
      let nearest = null;
      let inside = false;
      for (const [lat, lon, radius] of entry.locations) {
        const distance = haversineMeters(currentLocation.lat, currentLocation.lon, lat, lon);
        if (distance <= radius) inside = true;
        if (!nearest || distance < nearest.distance) nearest = {lat, lon, distance};
      }
      if (!inside && nearest) {
        const minutes = estimateDriveMinutes(currentLocation.lat, currentLocation.lon, nearest.lat, nearest.lon);
        candidate = Math.max(candidate, fireMinute + minutes * 60);
      }
    }
  }
  candidate = Math.ceil(candidate / 60) * 60;
  if (candidate > deadline || !Number.isFinite(candidate)) return null;
  if (entry.rescheduleMode === "smart") candidate = await findSmartCalendarTime(entry, fireEpoch, candidate, deadline, scanWindows);
  if (!Number.isFinite(candidate) || candidate <= fireEpoch || candidate > deadline) return null;
  return candidate;
}

function entryUsesLocation(entry) {
  if (entry.contextEnabled === false) return false;
  const locationMode = String(entry.locationMode ?? "off").toLowerCase();
  if (locationMode !== "whitelist" && locationMode !== "blacklist") return false;
  if (!Array.isArray(entry.locations) || entry.locations.length === 0) return false;
  if (entry.taskSatisfied === true) return false;
  if (String(entry.status ?? "ON").toUpperCase() !== "ON") return false;
  return true;
}

async function ensureInputLocationForEntry(input, entry) {
  if (!input || !entryUsesLocation(entry)) return;
  if (input.currentLocation || input.locationAttempted === true) return;
  input.locationAttempted = true;
  input.currentLocation = await getCurrentLocation();
}

function reportLocationFailureOutcome(input, entry, fireEpoch, nextFireTime, skippedReason) {
  if (!input || input.locationAttempted !== true || input.currentLocation || !entryUsesLocation(entry)) return;

  const name = String(entry.alarmName ?? "Unnamed alarm");
  if (Number.isFinite(nextFireTime)) {
    const delayMinutes = Math.max(1, Math.ceil((nextFireTime - fireEpoch) / 60));
    addError(
      `WARN: Location could not be fetched within the startup time budget for "${name}". ` +
      `This alarm was rescheduled for ${delayMinutes} minute${delayMinutes === 1 ? "" : "s"} later (${epochToHHMMString(nextFireTime)}).`
    );
    return;
  }

  addError(
    `WARN: Location could not be fetched within the startup time budget for "${name}". ` +
    `This alarm occurrence was skipped and no follow-up was scheduled${skippedReason ? ` (${skippedReason})` : ""}.`
  );
}

async function getCurrentLocation() {
  const cached = readLocationCache();
  let lastLocationError = null;
  const deadline = Math.min(Date.now() + LOCATION_TOTAL_BUDGET_MS, ENGINE_STARTED_AT_MS + LOCATION_STARTUP_DEADLINE_MS);
  let attempts = 0;

  for (let attempt = 1; attempt <= LOCATION_MAX_ATTEMPTS; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    attempts = attempt;
    try {
      Location.setAccuracyToHundredMeters();
      const loc = await withTimeout(Location.current(), Math.min(LOCATION_TIMEOUT_MS, remaining));
      if (loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)) {
        writeLocationCache(loc);
        return { lat: loc.latitude, lon: loc.longitude };
      }
      lastLocationError = new Error("INVALID_LOCATION_RESPONSE");
    } catch (e) {
      lastLocationError = e;
    }
  }

  setLocationDebug({
    current: null,
    reason: "currentLocation unavailable",
    decision: "failClosed",
    attempts,
    cachedLocationAvailable: !!cached,
    lastError: lastLocationError ? String(lastLocationError) : "unknown",
  });
  return null;
}

function updateQRBackupAlarm(entry, baseEpoch, iosAlarms) {
  entry.qrFallbackFireTime = floorToMinute(baseEpoch) + QR_BACKUP_INTERVAL_SEC;
  entry.qrFallbackHHMM = epochToHHMMString(entry.qrFallbackFireTime);
  syncScannerPointers(entry);
  queueAddIOSIfMissing(iosAlarms, entry.alarmName, entry.qrFallbackFireTime);
}

function clearQRBackupAlarm(entry, iosAlarms) {
  const previous = ownedAlarmSlots(entry, true);
  entry.qrFallbackFireTime = 0;
  entry.qrFallbackHHMM = "";
  entry.qrBackupFireTime = 0;
  entry.qrBackupHHMM = "";
  retireReplacedAlarms(entry, previous, iosAlarms);
}

function scheduleQRLoop(entry, baseEpoch, iosAlarms) {
  const previous = ownedAlarmSlots(entry, true);
  const next = floorToMinute(baseEpoch) + QR_LOOP_INTERVAL_SEC;
  entry.qrRestartFireTime = next;
  entry.qrRestartHHMM = epochToHHMMString(next);
  updateQRBackupAlarm(entry, baseEpoch, iosAlarms);
  syncScannerPointers(entry);
  queueAddIOSIfMissing(iosAlarms, entry.alarmName, next);
  retireReplacedAlarms(entry, previous, iosAlarms);
  return next;
}

function continueActiveQRLoop(entry, baseEpoch, iosAlarms) {
  entry.prevFireTime = entry.nextFireTime;
  entry.prevFireHHMM = entry.nextFireHHMM;
  const next = scheduleQRLoop(entry, baseEpoch, iosAlarms);
  if (!hasTaskLoop(entry)) entry.nextFireTime = next;
  output.qrLoop = true;
  output.nextLoopStart = epochToShortcutTimestamp(next);
}

function beginQRLoop(entry, baseEpoch, iosAlarms) {
  if (!entry.qrActive) {
    entry.firstQRFireTime = nowEpoch();
    entry.qrGeneration = (Number(entry.qrGeneration) || 0) + 1;
    if (input.nativePlaybackV2) entry.nativePlaybackID = UUID.string();
  }
  entry.qrActive = true;
  if (hasTaskLoop(entry)) entry.qrMenuAfterPlayback = true;
  entry.qrPending = false;
  entry.qrPendingSince = 0;
  continueActiveQRLoop(entry, baseEpoch, iosAlarms);
}

function deferQRLoop(entry, baseEpoch, iosAlarms) {
  const previous = ownedAlarmSlots(entry, true);
  const pendingSince = entry.qrPendingSince || nowEpoch();
  cancelQRLoop(entry);
  entry.qrPending = true;
  entry.qrPendingSince = pendingSince;
  entry.qrRestartFireTime = floorToMinute(baseEpoch) + QR_LOOP_INTERVAL_SEC;
  entry.qrRestartHHMM = epochToHHMMString(entry.qrRestartFireTime);
  syncScannerPointers(entry);
  queueAddIOSIfMissing(iosAlarms, entry.alarmName, entry.qrRestartFireTime);
  retireReplacedAlarms(entry, previous, iosAlarms);
  return entry.qrRestartFireTime;
}

function serializeExistingQRLoops(registryArr, iosAlarms) {
  const active = registryArr.filter((entry) => entry.qrActive === true)
    .sort((a, b) => Number(a.firstQRFireTime) - Number(b.firstQRFireTime));
  for (const entry of active.slice(1)) deferQRLoop(entry, nowEpoch(), iosAlarms);
}

// ---------- Fast-path ----------

async function isRescheduledForContextGates(entry, fireEpoch, input) {
  if (entry.contextEnabled === false) return false;
  const focus = String(input.currentFocus ?? "").trim().toLowerCase();
  if (String(entry.silenceIfDriving ?? "OFF").toUpperCase() === "ON" && focus === "driving") return true;

  const conflictReady = await findConflictReadyAt(entry, fireEpoch);
  if (conflictReady !== null) return true;

  return isLocationGated(entry, input.currentLocation);
}

function isLocationGated(entry, currentLocation) {
  if (!entryUsesLocation(entry)) return false;
  const locationMode = String(entry.locationMode ?? "off").toLowerCase();
  if (
    (locationMode === "whitelist" || locationMode === "blacklist") &&
    Array.isArray(entry.locations) &&
    entry.locations.length > 0
  ) {
    const cur = currentLocation;

    // If location is required for gating but unavailable, do NOT treat that as "passed".
    // Suppress this firing's actions/QR; a future task check may still be kept.
    if (!cur) return true;

    const defaultRadius = Number(entry.radiusMeters ?? 50);
    let insideAny = false;

    for (const pair of entry.locations) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const lat = Number(pair[0]), lon = Number(pair[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const radius = Number.isFinite(Number(pair[2])) ? Number(pair[2]) : defaultRadius;
      const d = haversineMeters(cur.lat, cur.lon, lat, lon);
      if (d <= radius) insideAny = true;
    }

    if (locationMode === "whitelist" && !insideAny) return true;
    if (locationMode === "blacklist" && insideAny) return true;
  }

  return false;
}

async function processFiredAlarm(input, registryAfter, fired, allowQR) {
  const now = nowEpoch();
  const entry = registryAfter[fired.registryIndex];

  const name = entry.alarmName;
  const firedHH = fired.ios.hh;
  const firedMM = fired.ios.mm;
  const fireEpoch = Number(fired.firedEpoch ?? 0) || Number(entry.nextFireTime ?? 0) || now;

  // Always honor "taskSatisfied" latch: if it's satisfied, the next time it fires we should delete and stop
  // (should be rare, but safe).
  if (entry.taskSatisfied === true) {
    output.alarmsToDelete.push({ name, hh: firedHH, mm: firedMM });
    return { handled: true };
  }

  const hasQR = String(entry.qrCodeID ?? "").trim() !== "";
  const taskIDs = Array.isArray(entry.taskIDs) ? entry.taskIDs : [];
  const hasTask = hasTaskLoop(entry);

  const purposes = fired.purposes || (fired.firedSource === "qrBackupFireTime" ? ["qrBackup"] : [hasTask ? "task" : "calendar"]);
  const qrOnly = hasQR && !purposes.includes("task") &&
    purposes.some((x) => ["qrRestart", "qrBackup", "pendingQR"].includes(x));
  if (qrOnly) {
    output.alarmsToDelete.push({name, hh: firedHH, mm: firedMM});
    if (!entry.qrActive && !entry.qrPending) return {handled: true};
    if (!allowQR) deferQRLoop(entry, now, input.iosAlarms);
    else beginQRLoop(entry, now, input.iosAlarms);
    return {handled: true};
  }

  const skipTaskCheck = hasTask && shouldSkipTaskCheckOnInitialFire(entry);
  if (hasTask && !skipTaskCheck && await checkTaskIDsCompleteFailOpen(taskIDs)) {
    const previous = ownedAlarmSlots(entry, true);
    output.alarmsToDelete.push({name, hh: firedHH, mm: firedMM});
    entry.taskSatisfied = true;
    entry.taskCheckFirstFireHandled = true;
    setTaskCheck(entry, 0);
    cancelQRLoop(entry);
    retireReplacedAlarms(entry, previous, input.iosAlarms);
    return {handled: true};
  }
  await ensureInputLocationForEntry(input, entry);
  if (hasTask) {
    const previous = ownedAlarmSlots(entry, true);
    const taskLoopMin = Number(entry.taskLoopMin) || 0;
    const loopsRemaining = Math.max(0, Math.trunc(Number(entry.maxReschedules) || 0));
    const contextGated = await isRescheduledForContextGates(entry, now, input);
    if (contextGated) {
      output.alarmsToDelete.push({name, hh: firedHH, mm: firedMM});
      let next = loopsRemaining > 0 ? await computeRescheduleTime(
        entry, now, input.currentFocus, input.currentLocation, false) : null;
      // A failed/blocked location must not discard the task cadence when
      // context postponement is off. Keep the shared limit and time window.
      if (!Number.isFinite(next) && loopsRemaining > 0 && taskLoopMin > 0 &&
          isLocationGated(entry, input.currentLocation) && !hasContextRetryTiming(entry)) {
        next = await computeRescheduleTime(entry, now, input.currentFocus, input.currentLocation, true);
      }
      setTaskCheck(entry, Number.isFinite(next) ? next : 0);
      cancelQRLoop(entry);
      if (Number.isFinite(next)) {
        entry.maxReschedules = loopsRemaining - 1;
        entry.reschedulesUsed = (entry.reschedulesUsed || 0) + 1;
        queueAddIOSIfMissing(input.iosAlarms, name, next);
      } else {
        entry.nextFireTime = 0;
        entry.nextFireHHMM = "";
      }
      reportLocationFailureOutcome(input, entry, fireEpoch, next, "no valid context reschedule was available");
      retireReplacedAlarms(entry, previous, input.iosAlarms);
      return {handled: true};
    }

    entry.taskLoopEligible = true;
    const skip = skipTaskCheck;
    if (hasQR || entry.silenceAlarm) output.alarmsToDelete.push({name, hh: firedHH, mm: firedMM});
    if (taskLoopMin <= 0) {
      addError(`ERR: taskIDs set but taskLoopMin<=0 for "${name}". Task loop cannot continue.`);
      entry.taskCheckFirstFireHandled = true;
      setTaskCheck(entry, 0);
      cancelQRLoop(entry);
      retireReplacedAlarms(entry, previous, input.iosAlarms);
      return {handled: true};
    }

    let payload = null;
    if (loopsRemaining > 0) {
      const windows = hasQR ? [] : null;
      const next = await computeRescheduleTime(entry, now, input.currentFocus, input.currentLocation, true, windows);
      setTaskCheck(entry, Number.isFinite(next) ? next : 0);
      if (Number.isFinite(next)) {
        // Only a task check that was actually budgeted may move on scan.
        // The last booked check can move even when the counter reaches zero.
        if (hasQR) entry.qrScanPlan = {due: next, windows};
        entry.maxReschedules = loopsRemaining - 1;
        entry.reschedulesUsed = (entry.reschedulesUsed || 0) + 1;
        queueAddIOSIfMissing(input.iosAlarms, name, next);
        payload = {name, ...epochToHHMM(next)};
      }
    } else setTaskCheck(entry, 0);
    const actions = skip ? normalizeShortcutActionList(entry.shortcutsOnTrigger)
      : buildTriggerActionsForTaskLoop(entry, payload);
    if (!entry.qrPending) queueTriggerShortcuts(actions, entry);
    entry.taskCheckFirstFireHandled = true;
    if (hasQR) {
      if (allowQR) beginQRLoop(entry, now, input.iosAlarms);
      else deferQRLoop(entry, now, input.iosAlarms);
    }
    retireReplacedAlarms(entry, previous, input.iosAlarms);
    return {handled: true};
  }

  // Determine if any gating applies (driving/conflict/location) and whether to reschedule.
  // If gated: delete fired alarm, maybe reschedule, decrement maxReschedules.
  // If not gated: this fire is allowed to proceed.

  const gated = await isRescheduledForContextGates(entry, now, input);

  if (gated) {
    output.alarmsToDelete.push({ name, hh: firedHH, mm: firedMM });

    if (Number(entry.maxReschedules ?? 0) > 0) {
      const next = await computeRescheduleTime(entry, now, input.currentFocus, input.currentLocation, false);
      if (Number.isFinite(next)) {
        entry.maxReschedules = Math.max(0, Math.trunc(Number(entry.maxReschedules)) - 1);
        entry.reschedulesUsed = (entry.reschedulesUsed || 0) + 1;
        entry.prevFireTime = entry.nextFireTime;
        entry.prevFireHHMM = entry.nextFireHHMM;
        entry.nextFireTime = next;
        entry.nextFireHHMM = epochToHHMMString(next);
        queueAddIOSIfMissing(input.iosAlarms, name, next);
      } else {
        entry.nextFireTime = 0;
        entry.nextFireHHMM = "";
      }
      reportLocationFailureOutcome(input, entry, fireEpoch, next, "no valid context reschedule was available");
    } else {
      entry.nextFireTime = 0;
      entry.nextFireHHMM = "";
      reportLocationFailureOutcome(input, entry, fireEpoch, null, "no reschedules remaining");
    }

    return { handled: true };
  }

  // Only run shortcutOnTrigger/silence behavior after this alarm has passed all gates.
  // If this fire was gated (driving/conflict/location), we returned earlier and did not queue shortcuts.
  if (entry.qrPending !== true) queueTriggerShortcuts(entry.shortcutsOnTrigger, entry);

  // silenceAlarm always deletes the just-fired alarm once it has reached trigger handling.
  // (Gated/rescheduled alarms are already deleted in the gated block above.)
  if (entry.silenceAlarm === true) {
    output.alarmsToDelete.push({ name, hh: firedHH, mm: firedMM });
  }

  // QR minute-loop (non-task)
  if (hasQR) {
    // Always delete the just-fired instance (we own it)
    output.alarmsToDelete.push({ name, hh: firedHH, mm: firedMM });

    if (!allowQR) {
      deferQRLoop(entry, now, input.iosAlarms);
      return { handled: true };
    }

    // Determine whether the just-fired alarm corresponds to the *real* calendar fire.
    const firedEpoch = Number(entry.nextFireTime ?? 0);                  // "the one that should exist" == the one that fired
    const calcEpoch  = floorToMinute(Number(entry.calcFireTime ?? 0));   // intended calendar fire minute (if known)

    const calcKnown = Number.isFinite(calcEpoch) && calcEpoch > 0;
    const firedKnown = Number.isFinite(firedEpoch) && firedEpoch > 0;

    const isCalendarFire = calcKnown && firedKnown && (!(Number(entry.firstQRFireTime) > 0) || firedEpoch === calcEpoch);

    if (entry.qrActive !== true) {
      // If it's NOT the calendar fire, this is almost certainly a leftover minute-tick
      // that fired after the user already scanned. Do NOT re-arm and do NOT schedule another tick.
      if (!isCalendarFire && entry.qrPending !== true) {
        // Optional: clear scheduling pointers so verifier can cleanly re-establish later
        entry.prevFireTime = entry.nextFireTime;
        entry.prevFireHHMM = entry.nextFireHHMM;
        entry.nextFireTime = 0;
        entry.nextFireHHMM = "";
        clearQRBackupAlarm(entry, input.iosAlarms);
        output.qrLoop = false;
        return { handled: true };
      }

      // This IS the calendar fire: begin ringing loop
      entry.firstQRFireTime = now;
      entry.qrGeneration = (Number(entry.qrGeneration) || 0) + 1;
      if (input.nativePlaybackV2) entry.nativePlaybackID = UUID.string();
      entry.qrActive = true;
      entry.qrPending = false;
      entry.qrPendingSince = 0;

    }

    // Continue ringing (minute tick)
    continueActiveQRLoop(entry, now, input.iosAlarms);
    return { handled: true };
  }


  return { handled: false };
}

async function tryFastPath(input, registryAfter) {
  const firedAlarms = inferFiredOwnedAlarms(input.iosAlarms, registryAfter, nowEpoch());
  if (!firedAlarms.length) return { handled: false };

  let qrOwnerIndex = registryAfter.findIndex((entry) => entry?.qrActive === true);
  if (qrOwnerIndex < 0) {
    const qrCandidates = firedAlarms.filter(({ registryIndex }) =>
      String(registryAfter[registryIndex]?.qrCodeID ?? "").trim() !== ""
    );
    qrCandidates.sort((a, b) => {
      const ae = registryAfter[a.registryIndex];
      const be = registryAfter[b.registryIndex];
      const ap = Number(ae?.qrPendingSince ?? 0) || a.firedEpoch;
      const bp = Number(be?.qrPendingSince ?? 0) || b.firedEpoch;
      return ap - bp || a.registryIndex - b.registryIndex;
    });
    if (qrCandidates.length) qrOwnerIndex = qrCandidates[0].registryIndex;
  }

  for (const fired of firedAlarms) {
    const deleteStart = output.alarmsToDelete.length;
    const entry = registryAfter[fired.registryIndex];
    const hasQR = String(entry?.qrCodeID ?? "").trim() !== "";
    const previous = ownedAlarmSlots(entry, true);
    const starts = [output.alarmsToDelete.length, output.alarmsToAdd.length, output.triggerShortcutsToRunDetailed.length];
    await processFiredAlarm(input, registryAfter, fired, !hasQR || fired.registryIndex === qrOwnerIndex);
    if (input.reliableQRHandoff && entry.qrActive && !entry.taskSatisfied) {
      deferredQRDeletes.set(`${fired.ios.name}|||${fired.ios.hh}:${fired.ios.mm}`, registryKey(entry));
    }
    entry.lastHandledFireTime = fired.firedEpoch;
    retireReplacedAlarms(entry, previous, input.iosAlarms);
    [output.alarmsToDelete, output.alarmsToAdd, output.triggerShortcutsToRunDetailed].forEach((list, i) => {
      for (const op of list.slice(starts[i])) op._ownerKey = registryKey(entry);
    });

    if (!fired.iosUnique && !DELETE_DUPLICATE_ALARMS) {
      output.alarmsToDelete.splice(
        deleteStart,
        output.alarmsToDelete.length - deleteStart,
        ...output.alarmsToDelete.slice(deleteStart).filter((alarm) =>
          !(alarm.name === fired.ios.name && alarm.hh === fired.ios.hh && alarm.mm === fired.ios.mm)
        )
      );
      addError(`WARN: fired iOS alarm not unique; actions ran but deletion was skipped for "${fired.ios.name}" @ ${fired.ios.hh}:${fired.ios.mm}`);
    }
  }

  return { handled: true };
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

// ---------- Verifier ----------
async function buildCalendarSchedule(nowSec) {
  const calcMinSec = nowSec - TTL_HARD_SEC, calcMaxSec = nowSec + WINDOW_FUTURE_SEC;
  // Expand both edges of the *fire* window by the maximum allowed offset.
  // Include a full additional minute because fire times round down.
  const start = new Date((calcMinSec - 7 * 86400 - 60) * 1000);
  const end = new Date((calcMaxSec + 7 * 86400 + 60) * 1000);

  let events = [];
  try {
    events = await fetchEventsForAlarmSource(start, end);
  } catch (e) {
    addError(`ERR: Calendar fetch failed; verifier incomplete. (${String(e)})`);
    return null;
  }

  const expected = new Map(); // key -> expectedEntry
  const sleepEvents = calendarSettings.skipAlarmsDuringSleep
    ? events.filter(ev => ev.title === "Sleep" && ev.endDate > ev.startDate &&
      !calendarSettings.disabledCalendars.some(name => String(name).trim() === ev.calendar?.title)) : [];
  const sleepOwners = new Map();
  const sources = new Map();
  let wake = null, configured = false;

  for (const ev of events) {
    if (ev.title === "Sleep" && !ev.isAllDay && +ev.endDate > nowSec*1000 && +ev.startDate < +ev.endDate &&
        !calendarSettings.disabledCalendars.includes(ev.calendar?.title) && (!wake || +ev.endDate < wake))
      wake = +ev.endDate;
    const notes = String(ev.notes ?? "");

    const hasAlarmName = /\balarmName\b/i.test(notes);
    const hasOffsetMin = /\boffsetMin\b/i.test(notes);
    const hasBrackets = notes.includes("[") && notes.includes("]");

    const sub = extractFirstAlarmJSONArraySubstring(notes); // your stricter extractor
    if (!hasAlarmName) {
      if (hasOffsetMin) {
        addError(`WARN: event "${ev.title}" (${formatEventDateShort(ev.startDate)}) alarm JSON invalid.`);
      }
      continue;
    }

    if (hasBrackets && !sub) {
      addError(`WARN: event "${ev.title}" (${formatEventDateShort(ev.startDate)}) alarm JSON invalid.`);
      continue;
    }

    if (!sub) continue;

    const parsed = safeJSONParse(sub);
    if (!parsed.ok || !Array.isArray(parsed.val)) {
      addError(`WARN: event "${ev.title}" (${formatEventDateShort(ev.startDate)}) alarm JSON invalid.`);
      continue;
    }

    for (const rawObj of parsed.val) {
      const norm = normalizeCalendarAlarmObject(rawObj);
      if (!norm.ok) {
        addError(`WARN: ${norm.err} (event: "${ev.title}", ${formatEventDateShort(ev.startDate)})`);
        continue;
      }

      const a = norm.val;
      configured = true;
      if (a.status !== "ON") continue;

      const baseEpoch = Math.floor(((a.reference === "end" ? ev.endDate : ev.startDate).getTime()) / 1000);
      const calcFireTime = floorToMinute(baseEpoch + a.offsetMin * 60);

      // ✅ only include alarms whose *calcFireTime* is within the caller's window
      if (calcFireTime < calcMinSec || calcFireTime > calcMaxSec) continue;

      const key = `${a.alarmName}|||${calcFireTime}`;
      if (expected.has(key)) {
        addError(`WARN: duplicate expected alarm in Calendar for "${a.alarmName}" @ calcFireTime=${calcFireTime}; keeping first.`);
        continue;
      }

      if (sleepEvents.includes(ev)) sleepOwners.set(key, ev);
      sources.set(key,{start:+ev.startDate,end:+ev.endDate,calendarID:ev.calendar?.identifier||'',title:ev.title||''});
      expected.set(key, {
        ...a,
        unlockExit: isUnlockExit(ev, rawObj),
        configuredReschedules: a.maxReschedules,
        reschedulesUsed: 0,
        calcFireTime,
        prevFireTime: 0,
        prevFireHHMM: "",
        nextFireTime: calcFireTime,
        nextFireHHMM: epochToHHMMString(calcFireTime),
        firstQRFireTime: "",
        qrActive: false,
        taskSatisfied: false,
        taskCheckFirstFireHandled: false,
        taskLoopEligible: false,
        qrBackupFireTime: 0,
        qrBackupHHMM: "",
      });
    }
  }

  return { expected, sleepEvents, sleepOwners, sources, wake, configured };
}

// Keep just the windows that could affect this occurrence or one of its retries.
function sleepWindowsFor(schedule, entry) {
  if (schedule.expected.get(registryKey(entry))?.unlockExit) return [];
  const owner = schedule.sleepOwners.get(registryKey(entry));
  const first = entry.calcFireTime, last = first + TTL_HARD_SEC;
  return schedule.sleepEvents.filter(ev => ev !== owner &&
    ev.endDate.getTime() > first * 1000 && ev.startDate.getTime() < last * 1000)
    .map(ev => [ev.startDate.getTime() / 1000, ev.endDate.getTime() / 1000]);
}

function duringSleep(windows, epoch) {
  return windows?.some(([start, end]) => epoch > start && epoch < end);
}

// Preserve the actual retry/Clock times so changing Sleep can restore any
// still-future ring. A ring already skipped is never replayed on a later sync.
function updateSleepSkips(registry, schedule, iosAlarms, beforeFiring = false) {
  const now = nowEpoch();
  for (const entry of registry) {
    const previous = entry.sleepSkippedFireTimes || [];
    if (!calendarSettings.skipAlarmsDuringSleep) delete entry.sleepWindows;
    else if (schedule) entry.sleepWindows = sleepWindowsFor(schedule, entry);
    // A Calendar failure leaves the last verified windows in place. These
    // cover new follow-ups as well as Clock slots from the previous sync.
    if (!previous.length && !entry.sleepWindows?.length) continue;
    const slots = ownedAlarmSlots(entry, false, true);
    const skipped = slots.filter(({ epoch }) => (previous.includes(epoch) && epoch <= now) ||
      duringSleep(entry.sleepWindows, epoch)).map(slot => slot.epoch);
    if (skipped.length) entry.sleepSkippedFireTimes = skipped;
    else delete entry.sleepSkippedFireTimes;
    if (beforeFiring) {
      // A visible slot from the incoming registry was previously armed. A
      // new retry calculated in this invocation has never owned a Clock alarm.
      const newlyHidden = slots.filter(slot => skipped.includes(slot.epoch) && !previous.includes(slot.epoch));
      if (newlyHidden.length) retireReplacedAlarms(entry, newlyHidden, iosAlarms);
    }
    for (const slot of slots) {
      if (slot.epoch > now && previous.includes(slot.epoch) && !skipped.includes(slot.epoch) && !entry.taskSatisfied) {
        queueAddIOSIfMissing(iosAlarms, entry.alarmName, slot.epoch);
      }
    }
    // A fresh invocation during Sleep must not resume an old player waiting
    // for a skipped restart. Keep any separate, eligible task check intact.
    if ((entry.qrActive || entry.qrPending) && skipped.includes(entry.qrRestartFireTime) &&
        (entry.qrRestartFireTime <= now || (beforeFiring && duringSleep(entry.sleepWindows, now)))) {
      const owned = ownedAlarmSlots(entry);
      cancelQRLoop(entry);
      syncScannerPointers(entry);
      retireReplacedAlarms(entry, owned, iosAlarms);
    }
  }
}

function runVerifier(input, registryAfter, schedule) {
  const now = nowEpoch(), nowMinute = floorToMinute(now);
  // A failed fetch is not evidence that calendar definitions were removed.
  if (!schedule) return registryAfter;
  const { expected } = schedule;
  const registry = new Map(dropRegistryDuplicatesRandom(registryAfter).map((e) => [registryKey(e), e]));
  const calendarFields = ["status", "offsetMin", "reference", "qrCodeID", "qrSoundPath", "qrVol",
    "qrShortcutsOnScan", "shortcutsOnTrigger", "silenceAlarm", "locationMode", "locations", "radiusMeters",
    "silenceIfDriving", "conflictingCalendars", "reschedMinutes", "contextEnabled", "rescheduleMode",
    "rescheduleIntervalMinutes", "rescheduleWindowMinutes", "taskLoopMin", "taskLoopEnabled", "taskIDs", "checkTasksFirstTime"];
  for (const [key, entry] of registry) {
    const previous = ownedAlarmSlots(entry, true);
    const qrExpired = entry.qrActive && (!(Number(entry.firstQRFireTime) > 0) || now - Number(entry.firstQRFireTime) > QR_TIMEOUT_SEC);
    const exp = expected.get(key);
    if (entry.calcFireTime < now - TTL_HARD_SEC || qrExpired || (!exp && !entry.qrActive && !entry.qrPending)) {
      for (const slot of previous.concat(entry.retiredAlarmTimes || [])) {
        queueDeleteIOSByStoredHHMMIfUnique(input.iosAlarms, entry.alarmName, slot.hhmm, slot.epoch);
      }
      registry.delete(key);
      continue;
    }
    if (exp) {
      const hadTask = hasTaskLoop(entry), hadQR = !!entry.qrCodeID;
      const requirement = e => hasTaskLoop(e)
        ? JSON.stringify([e.checkTasksFirstTime, [...new Set(e.taskIDs.map(id => id.trim()))].sort()]) : "";
      const changedTask = requirement(entry) !== requirement(exp);
      for (const field of calendarFields) entry[field] = exp[field];
      if (changedTask && entry.taskSatisfied) {
        // A completion belongs to one set of requirements. Rearm only a
        // still-future original ring, never replay elapsed triggers or QR.
        entry.taskSatisfied = false;
        if (entry.calcFireTime > now) {
          entry.taskCheckFirstFireHandled = false;
          entry.nextFireTime = entry.calcFireTime;
          setTaskCheck(entry, hasTaskLoop(entry) ? entry.calcFireTime : 0);
        }
      }
      if (!hadTask && hasTaskLoop(entry)) {
        const firstCheck = entry.qrActive || entry.qrPending
          ? (entry.taskLoopMin > 0 ? nowMinute + entry.taskLoopMin * 60 : 0) : entry.nextFireTime;
        setTaskCheck(entry, firstCheck);
      } else if (hadTask && !hasTaskLoop(entry)) {
        entry.taskCheckFireTime = 0;
        entry.taskCheckHHMM = "";
        if (entry.taskLoopEligible && !entry.qrActive && !entry.qrPending) {
          entry.nextFireTime = 0;
          entry.nextFireHHMM = "";
        }
      }
      if (hadQR && !entry.qrCodeID) cancelQRLoop(entry);
      // Old registries only stored the remaining count. Before the first
      // fire none were consumed. Otherwise infer conservatively on migration.
      if (entry.configuredReschedules == null && entry.calcFireTime < now) {
        entry.reschedulesUsed = Math.max(entry.reschedulesUsed || 0,
          exp.maxReschedules - Number(entry.maxReschedules));
      }
      entry.configuredReschedules = exp.maxReschedules;
      entry.reschedulesUsed ??= 0;
      entry.maxReschedules = Math.max(0, exp.maxReschedules - entry.reschedulesUsed);
      if (entry.reschedulesUsed > exp.maxReschedules && entry.nextFireTime > now &&
          entry.nextFireTime > entry.calcFireTime) {
        if (hasTaskLoop(entry)) setTaskCheck(entry, 0);
        else if (!entry.qrActive && !entry.qrPending) entry.nextFireTime = 0;
      }
      const deadline = rescheduleDeadline(entry);
      if (entry.taskCheckFireTime > deadline) setTaskCheck(entry, 0);
      if (!hasTaskLoop(entry) && entry.nextFireTime > entry.calcFireTime && entry.nextFireTime > deadline) {
        entry.nextFireTime = 0;
        entry.nextFireHHMM = "";
      }
    }
    if (entry.taskSatisfied) {
      setTaskCheck(entry, 0);
      cancelQRLoop(entry);
    } else if (entry.qrActive && (!entry.qrRestartFireTime || entry.qrRestartFireTime < nowMinute)) {
      scheduleQRLoop(entry, now, input.iosAlarms);
    }
    syncScannerPointers(entry);
    retireReplacedAlarms(entry, previous, input.iosAlarms);
    for (const slot of ownedAlarmSlots(entry)) {
      if (slot.epoch < nowMinute) queueCleanupIOSAlarm(entry, slot, input.iosAlarms);
      else if (!entry.taskSatisfied && slot.epoch >= now && slot.epoch <= now + WINDOW_FUTURE_SEC) {
        // Refresh timezone mirrors and retire Clock times created before travel.
        const currentHHMM = epochToHHMMString(slot.epoch);
        if (slot.hhmm !== currentHHMM) {
          if (!entry.retiredAlarmTimes.some((x) => x.hhmm === slot.hhmm)) entry.retiredAlarmTimes.push(slot);
          queueDeleteIOSByStoredHHMMIfUnique(input.iosAlarms, entry.alarmName, slot.hhmm, slot.epoch);
        }
        queueAddIOSIfMissing(input.iosAlarms, entry.alarmName, slot.epoch);
      }
    }
    for (const [field, mirror] of [["nextFireTime", "nextFireHHMM"], ["taskCheckFireTime", "taskCheckHHMM"],
      ["qrRestartFireTime", "qrRestartHHMM"], ["qrFallbackFireTime", "qrFallbackHHMM"]]) {
      entry[mirror] = entry[field] > 0 ? epochToHHMMString(entry[field]) : "";
    }
    syncScannerPointers(entry);
    cleanupRetiredAlarms(entry, input.iosAlarms);
  }
  for (const [key, exp] of expected) {
    if (registry.has(key) || exp.calcFireTime < now) continue;
    // An occurrence that was never scheduled owns no Clock alarm. Leave a
    // personal alarm with a coincidentally matching name and time alone.
    if (calendarSettings.skipAlarmsDuringSleep && duringSleep(sleepWindowsFor(schedule, exp), exp.calcFireTime)) continue;
    const entry = ensureRegistryEntryShape(deepClone(exp));
    registry.set(key, entry);
    queueAddIOSIfMissing(input.iosAlarms, entry.alarmName, entry.nextFireTime);
  }
  return Array.from(registry.values());
}

function nativeSoundRelativePath(name) {
  let relative = String(name || 'marimba.mp3').replace(/\\/g, '/').replace(/^\/+/, '');
  for (const prefix of ['Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones/',
    'OpenHabits/Calendar Alarms/Alarm Tones/', 'Alarm Tones/']) {
    if (relative.startsWith(prefix)) { relative = relative.slice(prefix.length); break; }
  }
  if (!relative || relative.split('/').some(x => !x || x === '.' || x === '..'))
    throw new Error('Invalid QR sound path.');
  return 'Alarm Tones/' + relative;
}
async function notifyNativeQRStart(fm, registryPath, scannerLastOpenedPath, activationIDs) {
  if (!activationIDs.size) return;
  // The player requests this banner once, just before its first clip.
  // Re-read the registry here because a task refresh or scan may have reset it.
  const identifier = 'calendar-alarms-qr-menu-v1';
  const deadline = Date.now() + 1200;
  const step = async operation => {
    const remaining = deadline - Date.now();
    if (!(remaining > 0)) throw new Error('QR startup notification timed out.');
    return withTimeout(operation(), remaining);
  };
  try {
    const activeRows = () => {
      const rows = JSON.parse(readRequiredState(fm, registryPath));
      if (!Array.isArray(rows)) throw new Error('Invalid QR notification registry.');
      return rows.filter(row => row.qrActive === true && !row.taskSatisfied);
    };
    const rows = activeRows();
    // A competing Engine commit, scan or completion may have superseded us.
    if (!rows.some(row => activationIDs.has(row.nativePlaybackID))) return;
    const local = FileManager.local();
    const uxPath = local.joinPath(local.cacheDirectory(), identifier + '.json');
    const ux = local.fileExists(uxPath) ? JSON.parse(local.readString(uxPath)) : {};
    const scannerMuteUntil = Date.parse(readRequiredState(fm, scannerLastOpenedPath)) + 15000;
    // Scanner owns its mute/return timing. Never reset it to post this banner.
    if (Number(ux?.silenceUntil) > Date.now() || Number(ux?.reminderAt) > Date.now() ||
        scannerMuteUntil > Date.now()) return;
    if (typeof Notification === 'undefined') throw new Error('Notifications are unavailable.');
    const notification = new Notification();
    notification.identifier = identifier;
    notification.title = rows.length === 1 ? String(rows[0].alarmName || 'QR alarm') : 'QR alarms active';
    notification.body = rows.length === 1
      ? 'Scan your QR code to stop the alarm. Tap for Scan or Silence for 15 seconds.'
      : 'Scan to stop: ' + rows.map(row => String(row.alarmName || 'QR alarm')).join(', ') + '. Tap for options.';
    notification.sound = null;
    notification.openURL = 'shortcuts://run-shortcut?name=' + encodeURIComponent('Calendar Alarms QR Scanner');
    // Scheduling the same identifier replaces it without first cancelling a
    // pending Silence reminder. There is no asynchronous gap before this call.
    await step(() => notification.schedule());
    // Completion while the system schedules the banner must not leave a stale
    // prompt. Use the same total budget and touch only the QR notification.
    if (!activeRows().length) {
      await step(() => Notification.removePending([identifier]));
      if (!activeRows().length) await step(() => Notification.removeDelivered([identifier]));
    }
  } catch (error) {
    addError('WARN: QR startup notification unavailable; alarm playback preserved. ' + String(error));
  }
}

function prepareReliableQRHandoff(registry) {
  const key = alarm => `${alarm.name}|||${alarm.hh}:${alarm.mm}`;
  const activeRows = registry.filter(entry => entry.qrActive && !entry.taskSatisfied);
  // A previous native invocation may have failed after registry commit while
  // the original Clock alarm is still ringing. Retrying must preserve that
  // handoff even though lastHandledFireTime has already consumed its firing.
  for (const entry of activeRows) {
    const recent = ownedAlarmSlots(entry, true).concat(entry.retiredAlarmTimes || []);
    if (Number(entry.lastHandledFireTime) > 0) recent.push({epoch: entry.lastHandledFireTime,
      hhmm: epochToHHMMString(entry.lastHandledFireTime)});
    for (const slot of recent) {
      if (slot.epoch > nowEpoch() || nowEpoch() - slot.epoch > FIRED_ALARM_GRACE_SEC) continue;
      const clock = `${entry.alarmName}|||${slot.hhmm}`;
      if (output.alarmsToDelete.some(alarm => key(alarm) === clock)) deferredQRDeletes.set(clock, registryKey(entry));
    }
  }
  const deferred = new Set([...deferredQRDeletes].filter(([, owner]) =>
    activeRows.some(entry => registryKey(entry) === owner)).map(([clock]) => clock));
  const recovery = new Map();
  for (const entry of activeRows) {
    for (const [time, mirror] of [["qrRestartFireTime", "qrRestartHHMM"], ["qrFallbackFireTime", "qrFallbackHHMM"]]) {
      if (!(Number(entry[time]) > nowEpoch() + 2) || entry.sleepSkippedFireTimes?.includes(entry[time])) continue;
      const clock = parseHHMMString(entry[mirror]) || epochToHHMM(entry[time]);
      const alarm = {name: entry.alarmName, hh: clock.hh, mm: clock.mm};
      if (!deferred.has(key(alarm))) recovery.set(key(alarm), alarm);
    }
  }
  output.qrFallbackAlarmsToVerify = Array.from(recovery.values());
  if (activeRows.length && !recovery.size) {
    output.qrLoop = false;
    addError("WARN: No separate QR recovery alarm is ready; existing Clock alarms were preserved.");
  }
  output.alarmsToDelete = output.alarmsToDelete.filter(alarm => {
    if (!deferred.has(key(alarm))) return true;
    const owner = deferredQRDeletes.get(key(alarm));
    const entry = activeRows.find(row => registryKey(row) === owner);
    const hasRecovery = entry && output.qrFallbackAlarmsToVerify.some(next => next.name === entry.alarmName);
    if (hasRecovery) output.alarmsToDeleteBeforePlayback.push(alarm);
    else {
      output.qrLoop = false;
      addError(`WARN: QR recovery alarm is unavailable for "${alarm.name}"; the ringing Clock alarm was preserved.`);
    }
    return false;
  });
  const addKey = alarm => {
    const match = String(alarm.time).match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return "";
    const hour = Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0);
    return `${alarm.name}|||${pad2(hour)}:${match[2]}`;
  };
  // Never create a same-slot duplicate that the final handoff would delete.
  output.alarmsToAdd = output.alarmsToAdd.filter(alarm => !deferred.has(addKey(alarm)));
  const additions = new Set(output.alarmsToAdd.map(addKey));
  output.alarmsToDelete = output.alarmsToDelete.filter(alarm => {
    if (!additions.has(key(alarm))) return true;
    output.alarmsToDeleteBeforeAdd.push(alarm);
    return false;
  });
}

// ---------- MAIN ----------
// This is a notification-only callback from the native player's first-clip
// branch. Never run scheduling, calendar reads or registry writes on this path.
if (typeof args.shortcutParameter?.notifyQRStart === "string") {
  try {
    const id = args.shortcutParameter.notifyQRStart.trim();
    if (id) {
      const files = getFileManager();
      const dir = resolveOpenHabitsDirs(files, resolveShortcutsRootOrThrow(files)).calendarAlarms;
      await notifyNativeQRStart(files, files.joinPath(dir, FILES.registry),
        files.joinPath(dir, FILES.scannerLastOpened), new Set([id]));
    }
  } catch (error) {
    addError("WARN: QR startup notification unavailable: " + String(error));
  }
  Script.setShortcutOutput(JSON.stringify({errorRegistry: errors.join("\n")}));
  Script.complete();
  return;
}

// The foreground menu displays a small schedule summary. Never cache event
// notes or the user's unrelated Clock alarms for this purpose.
function menuSummary(schedule, registry, now) {
  const upcoming = [];
  for (const e of registry) {
    if (e.taskSatisfied || (e.silenceAlarm && !e.qrCodeID)) continue;
    const source = schedule.sources.get(registryKey(e));
    if (!source) continue;
    const next = ownedAlarmSlots(e).map(s => s.epoch)
      .filter(t => t > now && t <= now + WINDOW_FUTURE_SEC).sort((a,b) => a-b)[0];
    if (next) upcoming.push({...source, name:e.alarmName, at:next*1000, original:e.calcFireTime*1000});
  }
  upcoming.sort((a,b) => a.at-b.at);
  return {upcoming:upcoming.slice(0,12), wake:schedule.wake, configured:schedule.configured};
}

function menuClockPlan(out) {
  const key = (name, time) => JSON.stringify([name,time]);
  const add = new Set(out.alarmsToAdd.map(a => {
    const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(a.time);
    if (!m) throw Error("Invalid alarm time");
    const hour = Number(m[1])%12 + (m[3].toUpperCase()==="PM"?12:0);
    return key(a.name, pad2(hour)+":"+m[2]);
  }));
  const remove = new Set([...(out.alarmsToDeleteBeforeAdd || []),
    ...(out.alarmsToDeleteBeforePlayback || []), ...out.alarmsToDelete]
    .map(a => key(a.name, a.hh+":"+a.mm)));
  // A disabled alarm may be deleted and re-created at the same time.
  for (const k of add) remove.delete(k);
  return {add:[...add], remove:[...remove]};
}

// A manual sync invokes this branch with a second native Clock snapshot.
// There is no calendar fetch, scheduling, cleanup or playback on this path.
function confirmMenuClock(key, alarms) {
  const device = FileManager.local();
  const path = name => device.joinPath(device.cacheDirectory(), name);
  const pending = JSON.parse(device.readString(path("ca-manual-sync.json")));
  const status = JSON.parse(device.readString(path("ca-last-check.json")));
  if (pending.key !== key || status.request !== key || !status.ok || !status.plan ||
      status.lastSync < pending.started || Date.now()-pending.started > 120000) return;
  const all = new Map();
  for (const a of alarms) {
    const id=JSON.stringify([a.name,a.hh+":"+a.mm]);
    const rows=all.get(id)||[];
    rows.push(a.isEnabled);
    all.set(id,rows);
  }
  const {add,remove}=status.plan;
  const verified=add.every(k=>all.get(k)?.length===1 && all.get(k)[0]) && remove.every(k=>!all.has(k));
  const result={key, verified, add:add.length, remove:remove.length, checked:status.lastSync};
  device.writeString(path("ca-confirmed-sync.json"), JSON.stringify(result));
}

let scheduleChecked = false, scheduleAttempted = false, menuSchedule, homeSummary;
let input;
try {
  input = parseEngineInput(args.shortcutParameter);
  output.completionOnly = input.completionOnly;
  output.qrHandoffVersion = input.reliableQRHandoff ? 1 : 0;
} catch (e) {
  output.errorRegistry = `ERR: ${String(e)}`;
  Script.setShortcutOutput(JSON.stringify(output));
  Script.complete();
  return;
}
const verifyClock = /^ca-sync-[a-f0-9-]{36}$/.exec(input.taskLogResponseRaw.trim());
if (verifyClock) {
  try { confirmMenuClock(verifyClock[0],input.iosAlarms); } catch (_) {} // Menu handles missing confirmation.
  Script.setShortcutOutput(JSON.stringify(output));
  Script.complete();
  return;
}
const fm = getFileManager();

let baseDir;
try {
  const shortcutsRoot = resolveShortcutsRootOrThrow(fm);
  baseDir = resolveOpenHabitsDirs(fm, shortcutsRoot).calendarAlarms;
} catch (e) {
  addError(`ERR: ${String(e)}`);
  output.errorRegistry = errors.join("\n");
  Script.setShortcutOutput(JSON.stringify(output));
  Script.complete();
  return;
}

const registryPath = fm.joinPath(baseDir, FILES.registry);
const lockPath = fm.joinPath(baseDir, FILES.lock);
const scannerLastOpenedPath = fm.joinPath(baseDir, FILES.scannerLastOpened);
const menuLastOpenedPath = fm.joinPath(baseDir, FILES.menuLastOpened);
const menuOpenStatusPath = fm.joinPath(baseDir, FILES.menuOpenStatus);
const settingsPath = fm.joinPath(baseDir, SETTINGS_FILENAME);

try {
// Validate settings before changing state. Completion cleanup does not use calendars.
if (!input.completionOnly) calendarSettings = await loadCalendarSettings(fm, settingsPath);

// Phase A — Setup files
await ensureFile(fm, registryPath, "[]");
await ensureFile(fm, lockPath, "");
await ensureFile(fm, scannerLastOpenedPath, new Date(0).toISOString());
await ensureFile(fm, menuLastOpenedPath, new Date(0).toISOString());
await ensureFile(fm, menuOpenStatusPath, "false");

// Load registry
let registryBefore = await loadRegistry(fm, registryPath);
registryBefore = dropRegistryDuplicatesRandom(registryBefore);
let registryAfter = deepClone(registryBefore);

// The existing completion-only Shortcut route reads Clock and performs
// cleanup without starting playback, syncing the Calendar or running triggers.
const scanTicket = /^confirm-qr-scan\/(\d+-\d+)$/.exec(input.taskLogResponseRaw.trim())?.[1];
if (scanTicket || !input.completionOnly) confirmScannedChecks(registryAfter, input.iosAlarms, scanTicket);
if (!input.completionOnly) registryAfter = expireRegistryEntries(registryAfter, input.iosAlarms);
if (!scanTicket) await applyTaskLogCompletions(input, registryAfter);
if (!input.completionOnly) {
  // A freshly enabled rule or edited Sleep event also applies when this
  // invocation was launched by a pending Clock alarm from the old schedule.
  let schedule;
  if (calendarSettings.skipAlarmsDuringSleep) {
    scheduleAttempted = true;
    schedule = await buildCalendarSchedule(nowEpoch());
    // An older registry has no verified Sleep decisions to fall back on.
    if (!schedule && registryAfter.some(entry => !Array.isArray(entry.sleepWindows))) {
      throw new Error("Sleep intervals could not be read from Calendar.");
    }
  }
  updateSleepSkips(registryAfter, schedule, input.iosAlarms, true);
  cleanupScannedQRLoops(registryAfter, input.iosAlarms);
  serializeExistingQRLoops(registryAfter, input.iosAlarms);
  const fast = await tryFastPath(input, registryAfter);
  // Without fresh Calendar data, only service an already armed, verified
  // firing. A standalone sync must not modify the previous schedule.
  if (schedule === null && !fast.handled) throw new Error("Sleep intervals could not be read from Calendar.");
  if (!fast.handled || schedule) {
    scheduleAttempted = true;
    schedule ??= await buildCalendarSchedule(nowEpoch());
    registryAfter = runVerifier(input, registryAfter, schedule);
    scheduleChecked = !!schedule;
    menuSchedule = schedule;
  }
  updateSleepSkips(registryAfter, schedule, input.iosAlarms);
}

// Migrate an already-active occurrence once; restarts retain this activation ID.
if (input.nativePlaybackV2 && !input.completionOnly) {
  for (const entry of registryAfter) {
    if (entry.qrActive === true && !String(entry.nativePlaybackID || "").trim())
      entry.nativePlaybackID = UUID.string();
  }
}

// Write registry back under lock using diff patch
let committedRegistry = registryBefore;
let commitOK = true;
if (registryMigrationNeeded || !registryEquals(registryBefore, registryAfter)) {
  const patch = computeRegistryPatch(registryBefore, registryAfter);
  const lock = await acquireLock(fm, lockPath);

  if (lock.ok) {
    try {
      const onDiskNow = await loadRegistry(fm, registryPath);
      const merged = applyRegistryPatch(onDiskNow, patch, input.iosAlarms);
      const cleaned = dropRegistryDuplicatesRandom(merged);
      commitOK = await safeWriteString(fm, registryPath, JSON.stringify(cleaned));
      if (commitOK) committedRegistry = cleaned;
    } finally {
      await releaseLock(fm, lockPath, lock.id);
    }
  } else commitOK = false;
} else committedRegistry = registryAfter;
if (!commitOK) {
  scheduleChecked = false;
  if (!errors.length) addError("ERR: Calendar schedule could not be committed.");
  output.alarmsToAdd = [];
  output.alarmsToDelete = [];
  output.triggerShortcutsToRunDetailed = [];
  output.qrLoop = false;
} else {
  filterOutputAgainstCommittedSchedule(committedRegistry, input.iosAlarms, registryBefore, input.completionOnly);
  if (scheduleChecked) {
    try { homeSummary = menuSummary(menuSchedule, committedRegistry, nowEpoch()); } catch (_) {}
  }
  output.qrLoop = !input.completionOnly && committedRegistry.some((entry) => entry.qrActive);
  const nextQR = committedRegistry.filter((entry) => entry.qrActive && entry.qrRestartFireTime > 0)
    .map((entry) => entry.qrRestartFireTime).sort((a, b) => a - b)[0];
  output.nextLoopStart = nextQR ? epochToShortcutTimestamp(nextQR) : "";
}

dedupeOutputOps();
if (input.reliableQRHandoff && commitOK) prepareReliableQRHandoff(committedRegistry);

// The native player receives a snapshot only after a successful registry commit.
// It claims its separate owner file after trigger work, file preparation and mute.
// No Scriptable call is needed between native audio clips.
if (input.nativePlaybackV2 && !input.completionOnly && commitOK && output.qrLoop) {
  try {
    const row = committedRegistry.filter(x => x.qrActive === true)
      .sort((a,b) => (Number(a.firstQRFireTime) || 0) - (Number(b.firstQRFireTime) || 0))[0];
    const next = Math.min(...committedRegistry.filter(x => x.qrActive === true && Number(x.qrRestartFireTime) > 0)
      .map(x => Number(x.qrRestartFireTime)));
    // Preserve the existing one-second playback allowance in addition to buffer.
    const deadline = next * 1000 - (input.restartBufferSeconds + 1) * 1000;
    if (row && String(row.nativePlaybackID || '').trim() && Number.isFinite(deadline) && deadline > Date.now()) {
      output.nativePlaybackPlan = {enabled: 1, activationID: row.nativePlaybackID,
        soundPath: nativeSoundRelativePath(row.qrSoundPath),
        volume: Math.min(1, Math.max(0, Number(row.qrVol ?? 40) / 100)),
        clipDeadlineISO: new Date(deadline).toISOString(), ownerID: UUID.string()};
    }
  } catch (error) { addError('ERR: native playback preparation failed: ' + String(error)); }
}

if (output.nativePlaybackPlan.enabled === 1) {
  const previousIDs = new Set(registryBefore.map(row => row.nativePlaybackID));
  // Restarts retain their ID. Only an ID proposed by this run and still active
  // after the commit may post; rejected concurrent proposals cannot duplicate it.
  const startedIDs = new Set(registryAfter.filter(row => row.qrActive === true &&
    row.nativePlaybackID && !previousIDs.has(row.nativePlaybackID)).map(row => row.nativePlaybackID));
  if (input.deferQRBanner) {
    // Only a newly committed activation gets a banner. The native player
    // passes this ID back after trigger work, mute and clip-fit checks.
    const plan = output.nativePlaybackPlan;
    plan.qrBannerID = startedIDs.has(plan.activationID) ? plan.activationID : "";
  } else {
    // A previous shortcut version may still be installed while iCloud syncs.
    await notifyNativeQRStart(fm, registryPath, scannerLastOpenedPath, startedIDs);
  }
}

// Finalize output
dedupeOutputOps();
} catch (e) {
  addError(`ERR: alarm state unavailable; existing Clock alarms were preserved. ${String(e)}`);
  output.nativePlaybackPlan = {enabled: 0};
  output.alarmsToAdd = [];
  output.alarmsToDelete = [];
  output.alarmsToDeleteBeforeAdd = [];
  output.alarmsToDeleteBeforePlayback = [];
  output.qrFallbackAlarmsToVerify = [];
  output.triggerShortcutsToRun = [];
  output.triggerShortcutsToRunDetailed = [];
  output.qrLoop = false;
}
function finalizeErrorRegistry(errLines) {
  if (!Array.isArray(errLines) || errLines.length === 0) return "";

  let s = errLines.join("\n");

  // normalize newlines, strip zero-width/BOM, and remove trailing/leading whitespace
  s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(ZERO_WIDTH_RE, "").trim();

  // if it became empty after cleanup, ensure it's EXACTLY ""
  return s;
}

output.errorRegistry = finalizeErrorRegistry(errors);
// Device-local planning receipt. Clock applies the returned changes after this
// script exits. Never report a trigger-only, failed or cleanup pass as a sync.
if (scheduleAttempted && !input.completionOnly && (scheduleChecked || output.errorRegistry)) {
  try {
    const device = FileManager.local();
    const receipt = device.joinPath(device.cacheDirectory(), "ca-last-check.json");
    let last = {};
    try { if (device.fileExists(receipt)) last = JSON.parse(device.readString(receipt)); } catch (_) {}
    const ok = scheduleChecked && !output.errorRegistry;
    let request, plan;
    try {
      const ticket = device.joinPath(device.cacheDirectory(), "ca-manual-sync.json");
      if (ok && device.fileExists(ticket)) {
        const pending = JSON.parse(device.readString(ticket));
        if (pending.started <= Date.now() && Date.now()-pending.started <= 120000) {
          request = pending.key;
          plan = menuClockPlan(output);
        }
      }
    } catch (_) {}
    device.writeString(receipt, JSON.stringify({
      request, plan, previousSync:last.lastSync||null, home:ok ? homeSummary : last.home,
      lastSync: ok ? Date.now() : last.lastSync || null, checkedAt: Date.now(),
      ok, issue: ok ? "" : output.errorRegistry.slice(0, 600),
      add: output.alarmsToAdd.length, remove: output.alarmsToDelete.length
    }));
  } catch (_) {} // A diagnostics failure must never prevent alarm delivery.
}
Script.setShortcutOutput(JSON.stringify(output));
Script.complete();
