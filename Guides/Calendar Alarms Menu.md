# Calendar Alarms on iPhone

Open **Calendar Alarms** to see today's schedule. You can [set up your first alarm](#try-your-first-alarm) entirely on iPhone. For larger scheduling changes, open the [online editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/) beside your calendar on a computer.

## Try your first alarm

After [installing the shortcuts and automations](../Setup%20Guide.md), tap **Sync** and check the timestamp. If your version has **Alarms** and **Events**, follow the steps here in place of the older **Manage Alarms** instructions.

1. Open **Events → New Event**. Create a private, timed **Test Event** about ten minutes from now on an enabled calendar. Check the date if you are near midnight. Leave guests and Calendar alerts empty.
2. Save the event. In **Add Alarm**, leave the alarm at the event’s start. Tap **Review Changes → This Event Only**. Allow Calendar access in Shortcuts and Scriptable when prompted.
3. Check **Clock → Alarms** for **Test Event** at the time you chose. If it is missing, tap **Sync** and check [Troubleshooting](Troubleshooting%20and%20Maintenance.md#no-alarm-appears-in-clock).
4. Return to **Events**, tap the event title and move it ten minutes later. Save and check Clock. The alarm should move with the event and the original time should disappear.
5. Delete only your test event in Calendar and close Calendar. Check Clock again. To keep the event, use **Remove Alarm** on its alarm row instead.

**Where the alarm lives.** Calendar Alarms saves a settings block in the event’s Notes. Leave that block intact in Calendar. Anyone who can read the event can also read those settings, including location names and coordinates.

Use **Settings → Setup checklist** to review the latest sync and confirm your automations. To test the closing automation, move your test event in Apple Calendar and close Calendar, then check Clock without tapping Sync. The [advanced demo](../Setup%20Guide.md#optional-advanced-demo-and-permissions-check) is optional. It uses a sample Notes block to demonstrate automatic actions, permission requests and QR dismissal. You can create everyday alarms entirely on your phone without pasting code.

## Find a time or an event

- **Alarms** sorts by the time each alarm is set to fire. Tap a time to edit that alarm. Earlier times fold under **Earlier today**. Today's list also previews up to three alarms for tomorrow. The next alarm gets a blue highlight when it matches the latest synced schedule.
- **Events** groups alarms under the date their parent event begins. It includes events with no alarms. Tap a title to edit that event in the iOS calendar card, **＋** beside it to add an alarm, or an indented alarm to edit it. Expand a longer list to see more. In the 14-day view, tap the alarm count to expand an event.
- **Date** works across both views. Tap the arrows to move one day, or tap the date to choose **Today**, **Next 14 Days** or **Choose Date**. The 14 days include today. The magnifying glass searches event titles, calendars and alarm names in the selected date or range.
- **Settings** is under the gear. It includes Sleep behavior, calendars to ignore, troubleshooting, the setup guide and the online editor.

A 6 PM Wednesday reminder attached to Thursday's midnight Sleep event appears in **Alarms** on Wednesday and **Events** on Thursday. Tap the event name in the alarm editor to jump to its group, then use **‹ Back** to return. If you've modified the draft, the menu asks before discarding it.

## Create or change an event

1. Choose a date and open **Events → New Event**. The native iOS card starts with a suggested 30-minute time slot on that date. Choose the actual time, calendar, title and optional repeat rule. The blank card is available if your device cannot open a timed draft. Check Calendar before repeating an interrupted save.
2. Save the event. After Calendar confirms it, **Add Alarm** opens for that event. Cancelling the alarm leaves the saved event in Calendar. Apple Calendar alerts are separate from Clock alarms.
3. To move or rename an event, tap its title in **Events**. Use Apple's recurrence options when prompted. Leave the alarm block in Notes intact. A change to an alarm-bearing event or Sleep requests a sync. If Calendar cannot confirm an edit or deletion, inspect the event and use **Sync**.

**Change Wake Time** appears on the one eligible Sleep event for the existing **CA Wake Times** picker. That picker moves the event and its associated alarms together. Tapping an individual wake alarm only edits that alarm. You can still run **CA Wake Times** directly from your Home Screen and use its existing presets.

## Add or change an alarm

1. Tap **Add Alarm → Choose an event**. Search by title or calendar on the selected day, change dates or choose **New Event**. Your draft stays open while you choose. In **Events**, tap **＋** beside an event to start with that event selected.
2. Give the alarm a name and choose when it should ring relative to the event’s start or end. Check the large time and date preview, especially for alarms that cross midnight. Turn off **Enabled** to keep an alarm for later.
3. Open any optional section below the preview. Each heading summarizes its current settings. Open **Actions** for automatic dismissal.
4. Tap **Review Changes** and check the before and after values. Pick **This Event Only** or **This and Future Events** when available. **Remove Alarm** uses the same review. Cancelling leaves the alarm configuration unchanged. A new event you already saved stays in Calendar.

Tap an existing alarm to edit it. Its parent stays fixed. **Duplicate Alarm** copies the draft into a new slot with a different name. Choose an event and review the actions, conditions and QR code before saving the copy. Copies initially use the same QR code.

### Optional alarm settings

- **QR dismissal.** Turn on **Require a scan** to generate an editable ID. Choose **Show QR Code** to share, print or save an image. **Scan Existing Code** reads a Calendar Alarms ID without launching the scanned URL or dismissing a live alarm. If the scanner is unavailable, type the existing ID. Print a new code whenever you change the ID. Multiple alarms sharing a code can be dismissed together. Add scan-specific actions under **After scanning**.
- **OpenHabits tasks.** Select metrics by name or enter one ID at a time. All selected metrics must be complete. Sync OpenHabits to refresh the list. The picker uses local metric names and IDs. Use the same picker in an OpenHabits reminder action.
- **Conditions.** Choose calendars to avoid, Driving Focus and location rules. Use **Add Location** to enter coordinates or request the current position. Choose a radius of 1–500 meters and an optional name. **Save as Favorite on This Device** stores a local copy for reuse. Tap **Done** to apply the place to the draft. Removing a favorite leaves existing alarms unchanged.
- **Follow-ups.** Set the maximum number of additional attempts and check the plain-language explanation. Conditions and tasks share that limit. Fixed timing retries blocked alarms at the chosen interval. Smart timing can use an estimate such as the end of a meeting. QR restarts have separate rules.
- **Actions.** Select **Automatically dismiss the Clock alarm** to dismiss Clock while still running actions. Clock may ring briefly. A QR alarm still requires a scan. Use the arrows to reorder actions. Tap one to edit its settings or remove it.

The editor changes the selected alarm inside the existing Notes block and preserves the surrounding text and other alarms. A series edit applies the **whole resulting Notes field** to the chosen dates. Calendar may notify invitees. Choose a single-date edit for exceptions. The menu checks matching events up to 62 days ahead for different times, durations or notes and offers only a single-date edit when it finds a conflict. Scriptable cannot reliably identify every recurrence exception.

If Calendar asks you to choose another event, cancel. Reopen changed, excluded, read-only or ambiguous events in Apple Calendar. Check the saved notes before retrying an interrupted edit. **Sync** can run without repeating an edit.

## What gets synced

This agenda shows configured times, including dates beyond the normal 24-hour Clock window. It can show a follow-up that the latest schedule associates with an alarm. It excludes personal Clock alarms. Conditions, completed tasks and QR retries can affect which alarms sound. Confirm important times in Clock.

**Sync** checks the resulting Clock changes. It reports **Already up to date**, **Sync complete** with confirmed changes, or a warning. Background syncs stay quiet. **Settings → Troubleshooting** shows the last successful sync and setup checks. Sync also refreshes the events held in memory while browsing.

Turn on **Skip other alarms during Sleep** to skip alarms strictly inside another enabled calendar's event named **Sleep**. The Sleep event's own alarms and both boundary times remain eligible. A later sync can restore future times when Sleep moves. Past rings are not replayed.

A reviewed alarm edit sends a short-lived identifier through Shortcuts. The draft lives in Scriptable's local cache until used or discarded and expires after two minutes. A local receipt can confirm a verified save even when Shortcuts returns no text. If only the selected date was confirmed, check the next occurrence before changing anything else. The agenda receives summaries and the selected alarm definitions, with ordinary notes kept out of the WebView.

## Before relying on the new flow

Use a disposable recurring event with notes and two alarms. Check one-date edits, then edit a different occurrence and its successors. Move one occurrence and check that its exception survives. Try QR dismissal, task checks and the Home Screen wake picker separately. If **Edit Event** is unavailable on your iOS version, use the web editor and paste the alarm block into Calendar.
