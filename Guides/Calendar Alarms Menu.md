# Calendar Alarms on iPhone

Open **Calendar Alarms**. Use **‹ Back** to go back one screen, **Cancel** to discard the current edit and the system close button to exit. [Try a first alarm](../Setup%20Guide.md#2-try-your-first-alarm-on-iphone) using just your phone. Create events in Apple Calendar.

**Next alarm** opens the scheduled alarm in the editor. This summary uses the last schedule, skips silent background actions and expired times, and excludes personal Clock alarms. **Next wake-up** opens the wake picker and shows the end of Sleep, which can differ from the first wake alarm. Refresh stale information with **Sync Alarms**. You can also plan several changes in the [web editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/) and adjust the same alarms later on your phone.

| Goal | Where to go |
| --- | --- |
| Apply calendar changes now | **Sync Alarms** |
| Move the next Sleep event and its alarms | **Change Wake Time** |
| Edit an upcoming alarm | **Manage Alarms → With alarms** |
| Add an alarm to an existing event | **Manage Alarms → All events**, select a date, then an event |
| Ignore calendars or skip alarms during sleep | **Settings → Save & Sync** |
| See the last schedule check or a reported problem | **Troubleshooting** |

**CA Wake Times** still works directly from a Home Screen icon with the same native picker. Both entry points use that shortcut and its presets. To change the preset list, edit the List in CA Wake Times once.

## Change one alarm

1. Open **Manage Alarms**. **Upcoming** covers today and the next 13 days. Tap the date or use the arrows for one day, or choose **Today**. Switch between **With alarms** and **All events** without losing the date. Search by event, calendar or alarm name. For an overnight event, use the day it starts.

2. Tap an event, then tap an alarm or **Add Alarm**. Set the time relative to the start or end. **Enabled** keeps the alarm configuration when you turn it off.
3. Optionally configure QR dismissal, OpenHabits task checks, conditions, retries, and ordered actions at the alarm or after a matching scan. Use the [web editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/) for printing QR codes, desktop setup and custom configurations.
4. Tap **Review Changes**. Pick **This Event Only** or, for a recurring event, **This and Future Events**. To delete a single alarm, use **Remove Alarm** and review the same scope options. Cancel before choosing a scope to leave Calendar unchanged.

The editor changes the selected alarm inside the existing Notes block and preserves the surrounding text and other alarms. Calendar applies the **whole resulting Notes field** to the chosen dates. It may notify invitees. Make a single-date edit if different occurrences need different notes. The menu checks matching events up to 62 days ahead for different times, durations or notes, and offers only a single-date edit when it finds a conflict. This is a precaution. Scriptable cannot reliably identify every recurrence exception. Check important exceptions in Calendar, especially on a different account or far in the future.

If Calendar asks you to choose another event, cancel. A changed, excluded, read-only or ambiguous event should be reopened in Calendar. After an interruption, check the saved notes before retrying. **Sync Alarms** is safe to use without repeating an edit.

## What gets synced

Manual **Sync Alarms** checks Clock after applying changes. You’ll see **Already up to date** or **Sync complete** with the changes it verified. If the changes could not be verified, check Clock before relying on them. Background syncs stay quiet and record the successful schedule check. The timestamp does not guarantee a particular alarm will sound.

An edit has its own short-lived confirmation. The menu can show a verified save even when Shortcuts returns no text. If Calendar saved the selected date but the next occurrence could not be verified, inspect that date before changing anything else.

Turn on **Skip other alarms during Sleep** to skip other alarms strictly inside an enabled calendar's event named **Sleep**. Its own alarms still run. Both boundary times remain eligible. A later sync can restore still-future times when Sleep moves. Skipped past rings are not replayed.

The edit callback sends a short-lived identifier through Shortcuts. The draft lives in Scriptable's local cache until used or discarded. A draft left by an interruption becomes invalid after two minutes. The local menu receives event summaries and the selected alarm definitions. It does not receive the rest of your calendar notes.

## Before relying on the new flow

Use a disposable recurring event with other notes and two alarms. Check one-date edits, then edit a different occurrence and its successors. Move one occurrence and check that its time stays unchanged. Test QR, task reminders and the Home Screen wake picker separately. If **Edit Event** is unavailable on your version of iOS, continue editing Notes in Calendar with the web editor. The two native save scopes have been tested on one iPhone with a five-date test series. Other OS versions and calendar providers still need validation.
