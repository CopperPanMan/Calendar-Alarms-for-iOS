# Calendar Alarms

The shortcut replaces **Calendar Alarms Actions**. The [builder](../tools/build_calendar_alarms.py) and its [background actions](../tools/background-actions.json) are the authoritative native source. Scriptable handles the menu and edits the alarm data in memory. Reviewed alarm edits use the native Shortcuts **Edit Event** action to write Notes. Event creation and event details use the native calendar cards in Scriptable.

## Build on a Mac

From a checkout, run the following in Terminal. This creates a private copy for testing with your own Apple account.

```sh
out="$(mktemp -d)"
python3 tools/build_calendar_alarms.py "$out/source.shortcut"
shortcuts sign --mode people-who-know-me --input "$out/source.shortcut" --output "$out/Calendar Alarms.shortcut"
open "$out/Calendar Alarms.shortcut"
```

Use the exact shortcut name **Calendar Alarms**. For a branch build, copy the four JavaScript files from that same revision into Scriptable before launching. The [inline installer](../Inline%20Scriptable/Calendar%20Alarms%20Installer.js) loads missing files from main and leaves installed files alone. Keep private signed files off the repository. The published iCloud links need to be replaced separately after device testing.

## Action sequence

Keep dictionary outputs bound to **Get Dictionary from Input** and preserve the original Shortcut Input in the final branch. Run Scriptable in the background except for the menu URL. For dynamic shortcut names use Text followed by Run Shortcut. Bind both name fields to that text.

### 1. Launch without input

1. If Shortcut Input has no value, run **Calendar Alarms Installer.js** inline.
2. Get Dictionary from the report. If `menuStatus` is `stop`, show the errors and stop.
3. Open `scriptable:///run/Calendar%20Alarms%20Menu`, then stop. The rest of this screen runs in the foreground Scriptable menu.
4. The menu reads events once for the selected date window with extra days for offsets. **Alarms** sorts by fire time and **Events** by event start. An alarm row keeps the original Notes index for review. The date controls, tabs, search and expansion update the same WebView.
5. **New Event** presents a timed, unsaved calendar draft with `presentEdit()`. If that fails, offer an explicit blank `CalendarEvent.presentCreate()` card. Recheck the returned occurrence and open **Add Alarm**. Closing the alarm form leaves the event in place.
6. An event title rechecks the current occurrence and presents its native editor. Verify the returned details and refresh the calendar. Request sync for changed alarm-bearing or Sleep events. Do not automatically retry a write.
7. **Change Wake Time** checks the same Sleep window used by **CA Wake Times** and runs it without input for the native picker. Manual **Sync** and Settings saves use the verification path below.

### 2. Save a reviewed edit

1. Match the entire Shortcut Input against `^ca-edit-[a-f0-9-]{36}$`. Only matches enter this branch. Pass the token as Text to **Calendar Alarms Menu**. Read the resulting dictionary. If stopped, return the message. Require `ready`.
2. Get Dates from the verified start and end ISO values. Read the title, original notes comparison string, replacement notes and scope. Set Lookup to `looking`.
3. If the event starts today, **Find Calendar Events** with Start Date is Today. Run the matching sequence below. If Lookup is still `looking`, **Get Upcoming Events** for the specified day of the verified start, then repeat the matching sequence.
4. Require Lookup to equal `matched`. Otherwise stop and return the lookup error.
5. If scope is `this`, run **Edit Event** with Event = SelectedEvent, Notes = replacement notes, Span = **This Event**. If scope is `future`, use the same action with Span = **Future Events**. Do not set Title, Start Date, End Date, Alarms or Recurrence Rule.
6. Wait one second. Run **Calendar Alarms Menu** with the verification token. The script rereads Calendar. If confirmation is missing, stop with a warning and never resubmit.
7. On `saved`, run **Calendar Alarm Engine** with an explicit Nothing input. Stop and output the series warning if any, otherwise output `saved`.

For each of the two lookups, repeat these actions with each native Calendar Event.

- Get Title of Repeat Item and compare with the verified title.
- Get Start Date, then Get Time Between Dates in seconds against the verified start. Require zero. Repeat for End Date.
- Get Notes. Prefix it with `notes|` and compare with the matching string in the approved draft.
- If already matched, stop with an ambiguity message. Otherwise set SelectedEvent to **Repeat Item** and Lookup to `matched`. Finish checking the remaining candidates before editing.

When the Calendar read-back succeeds, the menu script stores the result under the current edit ID before returning. The foreground menu consumes the matching result once, including series warnings. Missing text alone does not trigger another write.

### 3. Confirm a manual sync

1. Match the entire original Shortcut Input against the manual sync token pattern in the builder. If the match has no value, skip this branch.
2. Create **Text** with **Calendar Alarm Engine**, then **Nothing**. Run the shortcut by that name with the explicit Nothing result. This applies the regular schedule.
3. Put the matched sync token into **Text**. Run **Calendar Alarm Engine** by the same name with that text. The second run uses the native Clock snapshot to verify planned additions and deletions. It returns before scheduling, cleanup and playback.
4. Stop and output **checked**. The menu shows counts only for a fresh matching verification. The extra Clock read applies to manual sync and Settings saves only.

### 4. Import a QR code in the editor

Place these five actions between the manual sync branch and background calls. They handle **Scan Existing Code** only. The regular **Calendar Alarms QR Scanner** continues to handle dismissal.

1. **Match Text** on the original Shortcut Input as text with `^ca-qr-import-[a-f0-9-]{36}$`. Name the result **Import QR**.
2. **If** Import QR has any value.
3. **Scan QR/Bar Code** and name the result **Code Text**.
4. **Stop and Output** Code Text as text. Never open the scanned URL.
5. **End If**. Leave the original background actions unchanged.

Scriptable checks the receiver and ID before applying a scanned value. Cancellation or an unsupported QR code leaves the draft’s ID intact. QR generation and sharing use the menu itself. The location and metric pickers also run there. None of these interactions requires a new automation.

### 5. Background calls

Get `alarmsToAdd` and `action` from the original input. For `create_alarms`, repeat with each requested addition, get its time and name, create a non-repeating Clock alarm with snooze off, then stop after the loop. This supports replacement task checks after a scan. The Engine verifies the new Clock slot before retiring the old one.

For the remaining calls, follow this sequence. Use the original Shortcut Input even after checking for a menu token. The [actions schema](../Calendar%20Alarms%20Actions%20Schema.md) lists the public inputs.

```text
GET CURRENT FOCUS:
    → Focus
DICTIONARY:
    op: action (Text)
    input: Shortcut Input
    focus: Focus (Name; Text)
    refreshed: No (Boolean)
    → ActionRequest
RUN SCRIPT: Calendar Alarms Runtime
    Parameter: ActionRequest
    → PreparedAction
SET VARIABLE: Plan to PreparedAction
GET DICTIONARY VALUE:
    Dictionary: Plan
    Key: refresh
    → PlanRefresh (Boolean)
IF: PlanRefresh is Yes
    TEXT: fetch_new_cache
        → FetchNewCache
    TEXT: OpenHabits
        → OpenHabitsName
    RUN SHORTCUT: OpenHabitsName
        Input: FetchNewCache (Text)
        → RefreshResult (Dictionary)
    GET DICTIONARY VALUE:
        Dictionary: RefreshResult
        Key: cacheOK
        → RefreshCacheOK (Number)
    DICTIONARY:
        op: action (Text)
        input: Shortcut Input
        focus: Focus (Name; Text)
        refreshed: Yes (Boolean)
        cacheOK: RefreshCacheOK (Number)
        → RefreshedRequest
    RUN SCRIPT: Calendar Alarms Runtime
        Parameter: RefreshedRequest
        → RefreshedAction
    SET VARIABLE: Plan to RefreshedAction
END IF

GET DICTIONARY VALUE:
    Dictionary: Plan
    Key: speak
    → PlanSpeak (Boolean)
IF: PlanSpeak is Yes
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: message
        → PlanMessage (Text)
    SET VOLUME:
        Volume: Plan (Dictionary → Get Value for Key: speechLevel)
        // Runtime returns a 0–1 media-volume fraction; missing speechVolume defaults to 50%.
    MAKE SPOKEN AUDIO FROM TEXT: PlanMessage
        → SpokenAudio
    PLAY SOUND: SpokenAudio
END IF
GET DICTIONARY VALUE:
    Dictionary: Plan
    Key: show
    → PlanShow (Boolean)
IF: PlanShow is Yes
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: title
        → PlanTitle (Text)
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: message
        → PlanMessage2 (Text)
    SHOW NOTIFICATION:
        Title: PlanTitle
        Body: PlanMessage2
END IF

GET DICTIONARY VALUE:
    Dictionary: Plan
    Key: kind
    → PlanKind (Text)
IF: PlanKind is timer_start
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: minutes
        → PlanMinutes (Number)
    START TIMER:
        Duration: PlanMinutes minutes
END IF
IF: PlanKind is timer_cancel
    CANCEL CURRENT TIMER
END IF
IF: PlanKind is focus_on
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: name
        → PlanName (Text)
    SET FOCUS:
        Focus: PlanName
        On until turned off
END IF
IF: PlanKind is focus_off
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: name
        → PlanName2 (Text)
    SET FOCUS:
        Focus: PlanName2
        Off
END IF
IF: PlanKind is filters_on
    SET COLOR FILTERS: On
END IF
IF: PlanKind is filters_off
    SET COLOR FILTERS: Off
END IF
IF: PlanKind is brightness
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: level
        → PlanLevel (Number)
    SET BRIGHTNESS: PlanLevel
END IF
IF: PlanKind is appearance_dark
    SET APPEARANCE: Dark
END IF
IF: PlanKind is appearance_light
    SET APPEARANCE: Light
END IF
IF: PlanKind is open_app
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: appName
        → PlanAppName (Text)
    OPEN APP: PlanAppName
END IF
IF: PlanKind is open_url
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: url
        → PlanUrl (Text)
    OPEN URLS: PlanUrl
END IF
IF: PlanKind is open_home_screen
    GET DEVICE DETAILS:
        Detail: Is Locked
        → Locked
    IF: Locked is No
        GO TO HOME SCREEN
    END IF
END IF
IF: PlanKind is open_lock_screen
    LOCK SCREEN
END IF
IF: PlanKind is volume
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: level
        → PlanLevel2 (Number)
    SET VOLUME:
        Media volume: PlanLevel2
END IF
IF: PlanKind is silent_on
    SET SILENT MODE: On
END IF
IF: PlanKind is silent_off
    SET SILENT MODE: Off
END IF
IF: PlanKind is haptic
    VIBRATE DEVICE
END IF
IF: PlanKind is sound
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: file
        → PlanFile (Text)
    DICTIONARY:
        op: sound_file (Text)
        file: PlanFile
        → SoundRequest
    RUN SCRIPT: Calendar Alarms Runtime
        Parameter: SoundRequest
        Output Type: File
        → SoundFile
    PLAY SOUND: SoundFile
END IF

IF: PlanKind is task_alarm_reset
    GET DICTIONARY VALUE:
        Dictionary: Plan
        Key: ok
        → PlanOk (Boolean)
    IF: PlanOk is Yes
        GET DICTIONARY VALUE:
            Dictionary: Plan
            Key: allComplete
            → PlanAllComplete (Boolean)
        IF: PlanAllComplete is Yes
            GET DICTIONARY VALUE:
                Dictionary: Plan
                Key: engineInput
                → PlanEngineInput (Text)
            RUN SHORTCUT: Calendar Alarm Engine
                Input: PlanEngineInput
                → CleanupResult (Dictionary)
            GET DICTIONARY VALUE:
                Dictionary: CleanupResult
                Key: errorRegistry
                → CleanupErrors (Text)
            IF: CleanupErrors is [blank]
                SHOW NOTIFICATION:
                    Body: Alarm Reset due to Task Completion.
            END IF
        END IF
    OTHERWISE
        GET DICTIONARY VALUE:
            Dictionary: Plan
            Key: error
            → PlanError (Text)
        SHOW NOTIFICATION:
            Body: PlanError
    END IF
END IF
STOP AND OUTPUT:
    Output: Plan (Dictionary)
```
