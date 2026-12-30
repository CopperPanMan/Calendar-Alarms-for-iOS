# OpenHabits integration

[Feature Reference](../Feature%20Reference.md) · [OpenHabits Metrics](https://github.com/CopperPanMan/OpenHabits-Metrics)

Calendar Alarms works on its own. Connect OpenHabits Metrics when you want reminders about your tracked tasks or alarms that return until those tasks are complete. App blocking is optional.

## Connect once

1. Finish [OpenHabits Metrics setup](https://github.com/CopperPanMan/OpenHabits-Metrics/blob/main/Repo%20Docs/setup.md) and successfully log one metric.
2. Run **OpenHabits** without input once to install its scripts. Choose **Sync OpenHabits** in the menu. Keep the **Shortcuts** bookmark. You can use this integration without app blocking.
3. In [Calendar Alarms](../Shortcut%20Actions/Calendar%20Alarms.md), find the block under **If PlanRefresh**. Older downloads may still say **Update Lockout Cache**. Set its receiver and any matching shortcut-name check to **OpenHabits**. Keep the original action as the input to both Runtime calls.
4. Test a reminder and a task alarm with your phone unlocked. Allow file and network access when prompted. Keep any older helpers until your other shortcuts have migrated.

### Background refresh

Pass the literal text `fetch_new_cache` to **OpenHabits**. Empty input opens the menu. The result is a dictionary containing numeric `cacheOK`. Only 1 means success. The refresh may reuse a snapshot from the last 15 seconds. It never runs the Engine. Calendar Alarms reads `iCloud Drive/Shortcuts/OpenHabits/OpenHabits Metrics/lockoutCache.json` and independently checks its age and completion data. It needs no additional connection settings.

For a custom logging action, use **OpenHabits** and pass a [metric batch or menu command as text](https://github.com/CopperPanMan/OpenHabits-Metrics/blob/main/Repo%20Docs/guides/build-your-own-shortcuts.md). Keep **Calendar Alarms** as the receiver for `openhabits_reminder` and `task_alarm_reset`. Their metric IDs and input objects stay the same.

## Find your metric IDs

Open your OpenHabits configuration editor and look under **Metrics → Metric ID**. Copy that ID, not the display name or Sheet row number. It must match exactly and exist in your applied configuration. See [Create and log metrics](https://github.com/CopperPanMan/OpenHabits-Metrics/blob/main/Repo%20Docs/guides/metrics.md).

For example, **Started Day** can have the ID `started_day`. Examples here work only if those IDs exist in your configuration.

## Repeat until a task is complete

1. In the [Alarm Editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/), create an alarm and open **Advanced Settings → Task Looping**.
2. Choose **+ Add Metric ID** and enter the metric ID. Expand **Where to find your Metric ID** in the Editor for copying instructions. Add more IDs if every listed task must be completed.
3. Set **Repeat interval (minutes)** to a positive interval, such as `30` minutes. Under **Advanced Settings → Follow-up limits**, set **Maximum follow-ups** to the number of additional attempts you want, such as `2`. When using Fixed or Smart timing under **Follow-up limits**, set a **Rescheduling window (minutes)** long enough for the task attempts; context postponements and task repetitions share that deadline.
4. Leave **Check Tasks First Time** checked to skip an alarm whose tasks are already complete. Uncheck it to make the initial eligible fire run without a completion check; later task checks still check completion.
5. Paste the configuration into the calendar event and sync.

With an interval of 30 and two reschedules, an incomplete task can prompt initially and twice more, roughly 30 minutes apart, provided no context gates alter the schedule. It does not repeat indefinitely. All listed IDs must have explicit complete status; a missing metric or failed refresh does not establish completion.

When an alarm also requires a QR scan, an outstanding task check moves relative to the scan. For a ten-minute interval, scanning at 7:03 moves the next eligible task check to 7:13. The original follow-up deadline still applies. The system keeps the earlier check until it confirms the replacement in Clock. Scanning alone does not complete the task.

Completion comes from Metrics' effective-day completion state. A nonempty logged value can count as complete, including `0`; a numeric target is not automatically a completion rule. Use a dedicated completion or timestamp metric for “I did this task.”

### Test it

Use an uncompleted test metric, a two-minute task interval, and one reschedule. Schedule the alarm a few minutes ahead. Let the first fire run, then log that metric using its iOS logger. **OpenHabits** forwards the confirmed recording response to **Calendar Alarm Engine** for completion cleanup. Check that it stops the correct task without firing any QR scan actions.

A phone correction for the current tracking day can also clear completed tasks after a successful refresh. Earlier days do not trigger cleanup. Sheet or Notion changes do not launch an iPhone shortcut. The next task check refreshes completion. To check sooner, choose **Sync OpenHabits** and run **Calendar Alarm Engine**. Confirm the task stops repeating, then restore the real interval.

### Combine task looping with QR

Add QR properties as described in [QR Alarms](QR%20Alarms.md). Scanning stops the **current QR instance**, while the independent task check remains scheduled. If the task is incomplete at that check, it can start another QR instance.

The two-minute QR restart and four-minute backup maintain prompting; they do not consume task reschedules or move the task deadline. If a retry and task check coincide, one Clock alarm serves both purposes. Scanning intentionally preserves that shared task check. Completing all task IDs stops the task chain; scanning alone does not log completion.

## Show or speak a reminder

Add an **OpenHabits Reminder** action on trigger or on QR scan. Enter the **Metric IDs** separated by commas, for example `exercise_time, floss_time`, and choose **Show**, **Speak**, or **Speak + Show**. Spaces after commas are fine; use IDs from your own configuration. The field's **?** icon explains the format, and **Example and setup** expands a sample message and connection guidance. This action reports incomplete tasks; it does not enable task looping by itself.

For example, a silent non-QR alarm with an OpenHabits Reminder for `started_day` can announce that you still need to start your day. For ordinary spoken reminders, each announcement has a 50% chance of using a shorter version, such as “Log Floss. 12 current points, 4-day streak.” The longer version can also mention the reward for logging the task. Both versions include the deadline when configured. Urgent reminders retain the time remaining and what is at stake. Display-only reminders use the full wording. Completed, unscheduled, expired, and unknown metrics are omitted. An empty reminder can therefore produce no message. Do Not Disturb displays the message instead of speaking it.

Test with an incomplete scheduled metric, then log it and refresh the cache. Confirm it disappears from the next reminder. Reminder output uses fresh cached state where possible, with automatic refresh when stale or missing.

You do not need a separate **Task Alarm Resetter** Shortcut or the old inline reminder/completion scripts. The current **Calendar Alarms** and **Calendar Alarms Runtime** handle those operations.

For connection problems, see [OpenHabits troubleshooting](Troubleshooting%20and%20Maintenance.md#openhabits-reminders-or-task-checks-fail). For direct action calls, see the [Actions JSON Schema](../Calendar%20Alarms%20Actions%20Schema.md#openhabits-reminder).
