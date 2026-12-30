# Calendar Alarms for iOS

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

**Calendar Alarms for iOS lets you place real iOS Clock alarms onto your calendar events.**

You can add multiple alarms to any event, and each alarm can be made to go off at any time before, at, or after the start or end of the event. Move the event, and its alarms move with it. Delete the event, and its alarms are deleted, too. It works with any calendar available in Apple Calendar, including shared calendars.

Alarms can also do things ordinary Clock alarms can't: require a QR code to turn off, intelligently reschedule if you're driving, at the wrong location, or in a meeting, show notifications, start timers, change settings, or even run your own Apple Shortcuts.

Calendar Alarms is free, open source, and combines capabilities that are spread across multiple subscription-based iOS alarm apps (and several that aren't available in them at all) in one system. This doesn’t change your ability to use your Clock or Calendar apps like you normally do.

## How Does This Work?

Plan your schedule in **Calendar**. Decide when it should get your attention in **Calendar Alarms**.

1. Choose an existing event or make one in Apple Calendar. Open **Calendar Alarms → Manage Alarms → All events**. Choose the date and tap the event.
2. Tap **Add Alarm** or choose an existing alarm. Set when it should ring relative to the event’s start or end.
3. Review the change. For a recurring event you can apply it once or to this and future events when available.

Alarms live in your event’s Notes. Calendar Alarms saves the change and runs a sync. Closing Calendar and the daily automation also sync your schedule. For a manual check, open **Calendar Alarms → Sync Alarms**. The menu shows the last successful schedule check without sending routine notifications.

The [iPhone menu](Guides/Calendar%20Alarms%20Menu.md) shows the next scheduled alarm and the end of your next Sleep event. Tap either to change it. Keep **CA Wake Times** on your Home Screen for the quick picker.

**Planning a whole week?** Use the [web editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/) beside your desktop calendar for multiple alarms, task checks and printable QR codes. Copy each event’s configuration into its Notes. The same alarms open on your iPhone. Everyday setup and editing can happen entirely on your phone.

> **Preview** — The menu is available in the [new shortcut build](Shortcut%20Actions/Calendar%20Alarms.md). The published iCloud links still include the previous **Calendar Alarms Actions** shortcut. With that version, use the web editor and paste the configuration into Notes.

## What Am I Installing?

Install all five Apple Shortcuts together, set up their automations, and add the free Scriptable app. Open **Calendar Alarms** for everyday use. You can also put **CA Wake Times** directly on your Home Screen for a quick native picker. Everything runs on your own iPhone and iCloud account, with the only exception being the optional OpenHabits Metrics integration described below.

You don't need to understand or write any code. Once installed, the system is your copy: you can inspect it, modify it, build on it, or ignore the technical parts entirely.

Try [one alarm on your iPhone](Setup%20Guide.md#2-try-your-first-alarm-on-iphone), then move its event and watch the alarm follow it in Clock.

## Feature Highlights

- **Shift multiple alarms by shifting one event**

  Move all five of your staggered wake-up alarms forward or back in time at the same time, just by moving the event they live on.

- **Force yourself to physically go to a location**

  Require yourself to scan a QR code in the bathroom before your wake alarm will stop.

- **Set alarms months in advance, right on the event that matters**

  Add multiple alarms to leave for a flight in six months, remind you to follow up on a meeting next week, or prepare for a doctor's appointment, directly inside that calendar event. On the day of the alarm, it will be automatically scheduled in the Clock app and deleted afterward.

- **Run actions or your own shortcuts when alarms go off**

  Configure actions directly in the Editor—such as custom notifications, timers, Focus and display settings, opening apps, and much more—or run a custom Apple Shortcut to set your thermostat when you wake up, turn your lights on at the end of your commute, or do almost anything else Shortcuts can control.

- **Keep the Clock app clean automatically**

  If an event is deleted or in the past, its outdated alarms are automatically deleted. If the event is moved, or you change time zones, its alarms are updated to the correct new local time for you.

- **Get notified only when it makes sense**

  Using rescheduling features, you can make alarms automatically reschedule themselves if you’re driving, in a conflicting meeting, or not yet at the right location. With an OpenHabits integration, alarms can even repeat on a cadence until you have logged that you completed a task.

- **Set alarms for other people through shared calendars**

  Share a calendar with another Calendar Alarms user and either person can add or edit alarm-configured events on it. That means you can schedule alarms for a partner, coordinate reminders with a coworker, or have someone else place an alarm directly onto your calendar. Each person can choose which shared calendars Calendar Alarms should pay attention to.

## You Can Go Much Further Than the Editor

The Alarm Editor is meant to make Calendar Alarms usable without understanding the machinery underneath it. But the alarm configuration is ultimately just structured JSON, which also makes it very easy for AI to create.

For example, you can give an AI a link to [this repository](https://github.com/CopperPanMan/Calendar-Alarms-for-iOS) plus a trip itinerary, explain how you want to be paced through the trip, and ask it to generate an importable calendar file containing the events, alarms, reminders, timers, and other actions for the entire trip.

You can then paste any individual event’s alarms back into the Editor to adjust them visually.

## Ready to Install?

Start on your iPhone with one event, move it and check Clock. The guide also covers desktop planning and an optional demo for advanced features.

### [**→ Setup Guide**](Setup%20Guide.md)

Already installed? Choose what you want to do in the [Feature Reference](Feature%20Reference.md).

<details>
<summary><strong>Read more about Calendar Alarms</strong></summary>

## Want the Full OpenHabits System?

If you want one comprehensive productivity "OS," I recommend you use this with its sibling, [OpenHabits Metrics](https://github.com/CopperPanMan/OpenHabits-Metrics).

OpenHabits Metrics is a task and data tracker (and optional screen-time manager) that lets you log and read data from a Google Sheet using your iPhone, Notion, and much more.

When integrated, Calendar Alarms can check whether OpenHabits tasks have been completed. An alarm can keep reminding you until a task is done, or skip itself entirely if you've already completed it. OpenHabits can also use the same data to control app and website access across your devices.

## Why Did I Make This?

Hi, I’m Mike, founder of [Sierra Mille](https://www.sierramille.com/). I struggled to control my attention and wanted a way to build my own personal “Jarvis”—a system that could passively help keep me on track and let me make decisions for my future self while I was thinking clearly, instead of relying on willpower in the moment.

OpenHabits Metrics and Calendar Alarms both live under the OpenHabits umbrella. Development grew out of a broader interest in designing environments, digital and physical, that make the right behavior easier than the wrong one.

## Future Development, Android Support, and Licensing

### Future development

Calendar Alarms currently does everything I built it to do, so I don't have a roadmap of planned new features. I'll continue maintaining it for my own use, and contributions are welcome.

### Android support

There is currently no Android version. Contributions toward Android support are welcome, whether as part of this project or as a linked repo.

### Licensing

Calendar Alarms is open source under the [**Apache License 2.0**](LICENSE). The source is publicly available and may be used, modified, and shared subject to that license.

Bug fixes, improvements, integrations, documentation, and other contributions are welcome. If you build something useful around OpenHabits, feel free to open an issue or pull request.

Third-party services should make clear that they are independent and should not imply that they are official Calendar Alarms products or services.

</details>
