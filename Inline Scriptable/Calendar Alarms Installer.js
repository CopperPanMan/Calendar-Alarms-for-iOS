// Calendar Alarms — Script + Alarm Tone Installer
//
// Intended to run INLINE from a Scriptable action inside the setup Shortcut.
//
// Behavior:
// - Looks for Calendar Alarm Engine.js
// - Looks for Calendar Alarm QR Scanner.js
// - Looks for Calendar Alarms Runtime.js and Calendar Alarms Menu.js
// - Installs one validated release, backing up changed scripts first
// - Looks for the Scriptable bookmark named "Shortcuts"
// - Creates:
//     Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones
//   if needed
// - Downloads the six built-in alarm tones if missing
// - Preserves settings, tones and edits made within the same release
// - Returns JSON describing what happened

// ---------------------------------------------------------
// Repository configuration
// ---------------------------------------------------------

const REPO_OWNER = "CopperPanMan";
const REPO_NAME = "Calendar-Alarms-for-iOS";

// DEVELOPMENT:
// Use "main" while actively developing.
//
// RELEASE:
// Change this to a release tag such as "v1.0.0".
const VERSION = "main";

// ---------------------------------------------------------
// Script files
// ---------------------------------------------------------

const FILES = [
{
name: "Calendar Alarm Engine.js",
marker: "Script.setShortcutOutput",
},
{
name: "Calendar Alarm QR Scanner.js",
marker: "Script.setShortcutOutput",
},
{
name: "Calendar Alarms Menu.js",
marker: "Script.setShortcutOutput",
},
{
name: "Calendar Alarms Runtime.js",
marker: "Script.setShortcutOutput",
},
];

// ---------------------------------------------------------
// Alarm tone files
// ---------------------------------------------------------

// Folder inside the GitHub repository containing the MP3 files.
const SOUND_SOURCE_DIRECTORY = "qr alarm ringtones";

const SOUND_FILES = [
"marimba.mp3",
"ocean.mp3",
"siren.mp3",
"sonar.mp3",
"marimba electric.mp3",
"spring forest.mp3",
];

// Scriptable bookmark that should point to:
//
// iCloud Drive / Shortcuts
//
const SHORTCUTS_BOOKMARK = "Shortcuts";

// ---------------------------------------------------------
// Result object
// ---------------------------------------------------------

const result = {
ok: true,

// Preserve the original installer output.
installed: [],
alreadyPresent: [],
errors: [],

// Alarm-tone-specific output.
soundsInstalled: [],
soundsMissing: [],
warnings: [],
soundsAlreadyPresent: [],
};

// ---------------------------------------------------------
// Pick Scriptable's scripts directory
// ---------------------------------------------------------

function getScriptDirectory() {
// Calendar Alarms already relies heavily on iCloud, so prefer
// Scriptable's iCloud documents directory.
try {
const fm = FileManager.iCloud();
const dir = fm.documentsDirectory();

if (dir) {
  return {
    fm,
    dir,
    storage: "iCloud",
  };
}

} catch (e) {
// Fall through to local storage.
}

const fm = FileManager.local();

return {
fm,
dir: fm.documentsDirectory(),
storage: "local",
};
}

// ---------------------------------------------------------
// GitHub helpers
// ---------------------------------------------------------

function rawGitHubURL(relativePath) {
// Encode each path component individually.
// This preserves "/" while correctly encoding spaces.
const encodedPath = relativePath
.split("/")
.map(part => encodeURIComponent(part))
.join("/");

return (
`https://raw.githubusercontent.com/` +
`${REPO_OWNER}/${REPO_NAME}/${VERSION}/${encodedPath}`
);
}

async function downloadScript(file) {
const url = rawGitHubURL(file.name);

const req = new Request(url);
req.timeoutInterval = 20;

const source = await req.loadString();
const status = req.response?.statusCode ?? 0;

if (status !== 200) {
throw new Error(
`GitHub returned HTTP ${status} for ${file.name}`
);
}

// Basic sanity checks so a bad response never becomes
// a Scriptable script.
if (
typeof source !== "string" ||
source.length < 100 ||
!source.includes(file.marker)
) {
throw new Error(
`Downloaded contents of ${file.name} did not look like the expected script.`
);
}

return source;
}

async function downloadSound(fileName) {
const relativePath =
`${SOUND_SOURCE_DIRECTORY}/${fileName}`;

const url = rawGitHubURL(relativePath);

const req = new Request(url);
req.timeoutInterval = 4;

// MP3 files are binary, so download raw Data.
const data = await req.load();
const status = req.response?.statusCode ?? 0;

if (status !== 200) {
throw new Error(
`GitHub returned HTTP ${status} for ${fileName}`
);
}

if (!data || data.length === 0) {
throw new Error(
`Downloaded contents of ${fileName} were empty.`
);
}

return data;
}

// ---------------------------------------------------------
// Install Scriptable scripts
// ---------------------------------------------------------

const BUNDLE = /* CALENDAR_ALARMS_SOURCES */ null;
const RELEASE = BUNDLE?.version || "upgrade-1-" + VERSION;
result.version = RELEASE;
result.updated = [];

async function installScripts(backupRoot) {
  const {fm, dir, storage} = getScriptDirectory();
  result.storage = storage;
  result.directory = dir;
  const marker = fm.joinPath(dir, ".calendar-alarms-release.txt");
  const read = path => {
    if (!fm.fileExists(path)) return null;
    if (fm.isFileDownloaded && !fm.isFileDownloaded(path))
      throw Error("Download the existing Calendar Alarms scripts from iCloud in Files, then retry.");
    return fm.readString(path);
  };
  const previous = read(marker);
  const changed = [];
  const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
  const files = FILES.slice();
  // Some earlier installations used this alternate Scriptable name.
  if (fm.fileExists(fm.joinPath(dir, "Calendar Alarm Engine 2.js")))
    files.push({...FILES[0], alias:"Calendar Alarm Engine 2.js"});
  const sources = new Map();
  for (const file of files) {
    const name = file.alias || file.name;
    const path = fm.joinPath(dir, name);
    if (previous === RELEASE && fm.fileExists(path)) {
      result.alreadyPresent.push(name);
      continue;
    }
    const old = read(path);
    if (!sources.has(file.name)) {
      const source = BUNDLE ? BUNDLE.sources[file.name] : await downloadScript(file);
      if (typeof source !== "string" || source.length < 100 || !source.includes(file.marker))
        throw Error("Invalid script " + file.name);
      new AsyncFunction(source);
      sources.set(file.name,source);
    }
    const code = sources.get(file.name);
    if (code === old) result.alreadyPresent.push(name);
    else changed.push({name, path, old, code});
  }
  const archive = soundFM.joinPath(backupRoot,"Backups/Upgrade-" + Date.now());
  for (const file of changed) {
    if (file.old === null) continue;
    if (!result.backup) {
      if (soundFM.fileExists(archive)) throw Error("Another installation is running.");
      soundFM.createDirectory(archive,true);
      result.backup = archive;
    }
    const backup = soundFM.joinPath(archive,file.name);
    soundFM.writeString(backup,file.old);
    if (soundFM.readString(backup) !== file.old) throw Error("Could not back up " + file.name);
  }

  // Commit the marker last. If a write fails, restore the previous set.
  const applied = [];
  if (previous !== RELEASE) changed.push({path:marker,old:previous,code:RELEASE});
  try {
    for (const file of changed) {
      if (read(file.path) !== file.old) throw Error("The installation changed. Please retry.");
      applied.push(file);
      fm.writeString(file.path,file.code);
      if (fm.readString(file.path) !== file.code) throw Error("Verification failed for " + (file.name || "release marker"));
    }
  } catch (error) {
    for (const file of applied.reverse()) {
      try {
        if (file.old !== null) fm.writeString(file.path,file.old);
        else if (fm.fileExists(file.path)) fm.remove(file.path);
      } catch (_) { result.errors.push("Restore " + (file.name || "version") + " from " + archive); }
    }
    throw error;
  }
  for (const file of applied) if (file.name)
    (file.old === null ? result.installed : result.updated).push(file.name);
}
// ---------------------------------------------------------
// Locate / create the Alarm Tones directory
// ---------------------------------------------------------

let soundFM = null;
let alarmTonesDir = null;
let scriptsRoot;

try {
soundFM = FileManager.iCloud();

if (!soundFM.bookmarkExists(SHORTCUTS_BOOKMARK)) {
throw new Error(
`The Scriptable bookmark "${SHORTCUTS_BOOKMARK}" was not found.`  +
`It should point to the iCloud Drive Shortcuts folder.`
);
}

const shortcutsDir =
soundFM.bookmarkedPath(SHORTCUTS_BOOKMARK);

// Target:
//
// Shortcuts/
//   OpenHabits/
//     Calendar Alarms/
//       Alarm Tones/
//
const openHabitsDir = soundFM.joinPath(
shortcutsDir,
"OpenHabits"
);

const calendarAlarmsDir = soundFM.joinPath(
openHabitsDir,
"Calendar Alarms"
);

scriptsRoot = calendarAlarmsDir;
alarmTonesDir = soundFM.joinPath(
calendarAlarmsDir,
"Alarm Tones"
);

// Create all missing intermediate directories.
if (!soundFM.fileExists(alarmTonesDir)) {
soundFM.createDirectory(
alarmTonesDir,
true
);
}

if (
!soundFM.fileExists(alarmTonesDir) ||
!soundFM.isDirectory(alarmTonesDir)
) {
throw new Error(
"Could not create the Calendar Alarms/Alarm Tones directory."
);
}

result.soundDirectory =
"Shortcuts/OpenHabits/Calendar Alarms/Alarm Tones";

} catch (e) {
result.ok = false;

result.errors.push(
`Alarm Tones directory: ${String(e)}`
);

// Prevent sound installation if the directory setup failed.
soundFM = null;
alarmTonesDir = null;
}

// ---------------------------------------------------------
// The menu and scheduler must be usable even if GitHub is unavailable.
// Keep the bookmark and script transaction mandatory. Fetch missing tones
// concurrently so an offline launch waits for only one timeout.
if (result.ok) {
  try { await installScripts(scriptsRoot); }
  catch (error) { result.ok = false; result.errors.push(String(error)); }
}

async function installTone(fileName) {
  try {
    const destination = soundFM.joinPath(alarmTonesDir, fileName);
    if (soundFM.fileExists(destination)) return "existing";
    const data = await downloadSound(fileName);
    if (soundFM.fileExists(destination)) return "existing";
    soundFM.write(destination, data);
    if (!soundFM.fileExists(destination)) throw Error("File was not saved.");
    return "installed";
  } catch (error) {
    return {warning: fileName + ": " + String(error)};
  }
}

if (result.ok) {
  const outcomes = await Promise.all(SOUND_FILES.map(installTone));
  outcomes.forEach((outcome, i) => {
    const name = SOUND_FILES[i];
    if (outcome === "existing") result.soundsAlreadyPresent.push(name);
    else if (outcome === "installed") result.soundsInstalled.push(name);
    else {
      result.soundsMissing.push(name);
      result.warnings.push(outcome.warning);
    }
  });
}
result.menuStatus = result.ok ? "ready" : "stop";
result.menuURL = "scriptable:///run/Calendar%20Alarms%20Menu";
if (result.soundsMissing.length)
  result.menuURL += "?missingTones=" + encodeURIComponent(result.soundsMissing.join(", "));
Script.setShortcutOutput(JSON.stringify(result));
