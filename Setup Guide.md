# Calendar Alarms Setup Guide

Plan your events in **Calendar**. Choose their alarms in **Calendar Alarms**. Start with one alarm on your phone, then try the web editor when a bigger screen would help.

[Install](#1-one-time-setup) · [First alarm](#2-try-your-first-alarm-on-iphone) · [Desktop planning](#3-plan-on-a-larger-screen-optional) · [More features](#4-choose-what-to-try-next)

## 1) One-Time Setup

### A) Install Apps to your iPhone

- Install [**Apple Shortcuts**](https://apps.apple.com/us/app/shortcuts/id1462947752).
- Install [**Scriptable**](https://apps.apple.com/us/app/scriptable/id1405459188).

### B) Create a Scriptable Bookmark

On your iPhone, go to **Scriptable → Settings → File Bookmarks → Add (+)** and select **iCloud Drive → Shortcuts**. Make sure the bookmark is named exactly **Shortcuts**. This tells the system where to look for the relevant files.

### C) Download the Shortcuts

Install all five shortcuts together. **Calendar Alarms** is the one to open. Add **CA Wake Times** to your Home Screen if you want to pick a wake time directly. Engine, QR Scanner and qrClockCloser handle the background work and existing QR codes.

> [!IMPORTANT]
> **Menu preview** — The iCloud links below still distribute the previous **Calendar Alarms Actions** shortcut. For the menu, use the [Calendar Alarms build](Shortcut%20Actions/Calendar%20Alarms.md) in its place and install the four matching scripts. If you already have Calendar Alarms, follow the [upgrade steps](Guides/Troubleshooting%20and%20Maintenance.md#update-an-existing-installation). Renaming an old download alone will not add the menu.

Choose the set for your iOS version.

<details>
<summary><strong>iOS 27 and Newer</strong></summary>

Add this set to Shortcuts. Keep the names shown.

- **[Calendar Alarm Engine](https://www.icloud.com/shortcuts/bd3dfa4e04e44fcc982f9148c80738ec)**
  - The core of the system. It keeps your calendar alarms synced with the Clock app and manages their behavior when they trigger. The menu calls it when you tap **Sync Alarms**.
- **[Calendar Alarms QR Scanner](https://www.icloud.com/shortcuts/549b8a24d92640a7a3bf4bb452ef8398)**
  - Handles QR alarm interactions, including displaying the scanning interface and verifying scanned codes.
- **[Calendar Alarms Actions](https://www.icloud.com/shortcuts/d0728203fbd24bd5a7cf1b1f2c90fea3)**
  - Previous release. Use **Calendar Alarms** instead for the menu preview.
- **[CA Wake Times](https://www.icloud.com/shortcuts/492ae0379a6a42f19a772edc90a8684f)**
  - Quickly change your next wake time with a time picker by shifting a recurring **Sleep** calendar event and its attached alarms.
  - **Why use it?** It lets you use Calendar Alarms for your wake-up alarm and move multiple sleep and wake alarms with one tap, without leaving your Home Screen. See the [Wake Times Reference](Feature%20Reference.md#wake-times) for setup instructions.
- **[CA qrClockCloser](https://www.icloud.com/shortcuts/5af9813c91af4577b8083300bee917e1)**
  - Returns you to the Home Screen if you open Clock while a QR alarm is active, discouraging you from disabling its upcoming retries.
  - **Why use it?** QR alarms schedule a restart two minutes later and a backup four minutes later. **CA qrClockCloser** makes it harder to break this loop by disabling upcoming alarms in Clock. See [QR Alarms](Guides/QR%20Alarms.md) for behavior and limitations.

You can place the shortcuts in a folder called **Calendar Alarms** to keep them organized.

</details>

<details>
<summary><strong>iOS 26 and Earlier</strong></summary>

Add this set to Shortcuts. Keep the names shown.

- **[Calendar Alarm Engine](https://www.icloud.com/shortcuts/84e6caf0c4d64392921fb149416aa8a3)**
  - The core of the system. It keeps your calendar alarms synced with the Clock app and manages their behavior when they trigger. The menu calls it when you tap **Sync Alarms**.
- **[Calendar Alarms QR Scanner](https://www.icloud.com/shortcuts/549b8a24d92640a7a3bf4bb452ef8398)**
  - Handles QR alarm interactions, including displaying the scanning interface and verifying scanned codes.
- **[Calendar Alarms Actions](https://www.icloud.com/shortcuts/80573b78818e443aab807e5df832acb1)**
  - Previous release. Use **Calendar Alarms** instead for the menu preview.
- **[CA Wake Times](https://www.icloud.com/shortcuts/492ae0379a6a42f19a772edc90a8684f)**
  - Quickly change your next wake time with a time picker by shifting a recurring **Sleep** calendar event and its attached alarms.
  - **Why use it?** It lets you use Calendar Alarms for your wake-up alarm and move multiple sleep and wake alarms with one tap, without leaving your Home Screen. See [Wake Times](Feature%20Reference.md#wake-times) for setup instructions.
- **[CA qrClockCloser](https://www.icloud.com/shortcuts/ba752cdb8368467f81b21fc62abc5f1d)**
  - Returns you to the Home Screen if you open Clock while a QR alarm is active, discouraging you from disabling its upcoming retries.
  - **Why use it?** QR alarms schedule a restart two minutes later and a backup four minutes later. **CA qrClockCloser** makes it harder to break this loop by disabling upcoming alarms in Clock. See [QR Alarms](Guides/QR%20Alarms.md) for behavior and limitations.

You can place the shortcuts in a folder called **Calendar Alarms** to keep them organized.

Upgrading to iOS 27 later? You don’t need to reinstall anything. Your existing shortcuts and automations will continue to work.

</details>

### D) Turn On the Automations

Automations tell your phone to run shortcuts at various times or under specific conditions. You’ll need a few to finish the installation.

<details>
<summary><strong>iOS 27 and Newer</strong></summary>

Turn on the automations inside the following two shortcuts. Open each shortcut, tap **Edit** to view its actions, expand each automation action, and turn it on.

- **Calendar Alarm Engine**
  - **When Any Alarm Goes Off** — handles active alarm behavior
  - **When Calendar Is Closed** — syncs Calendar changes to Clock
  - **Time of Day** — check the selected time for your daily backup sync
- **CA qrClockCloser** (recommended)
  - **When Clock Is Opened** — discourages disabling upcoming QR retries

Once you’ve turned on the three core automations—and the fourth if you use QR protection—you’re finished with this section.

</details>

<details>
<summary><strong>iOS 26 and Earlier</strong></summary>

Create the first **three automations** below in the Shortcuts app by tapping **Automation** at the bottom, followed by the **+** button. If you use QR protection, create the optional fourth automation as well:

1. **Time of Day (12:10 a.m.)** → **Repeat Daily** → **Run Immediately** → run **Calendar Alarm Engine**
   - Performs a daily backup sync.
2. **Alarm** → **When Any Alarm Goes Off** → **Run Immediately** → run **Calendar Alarm Engine**
   - Handles active alarm behavior.
3. **App** → when **Calendar** is closed → **Run Immediately** → run **Calendar Alarm Engine**
   - Syncs Calendar changes to Clock.
   - **Note:** You can use a different calendar app for this automation, but it may not work correctly if your edited event has not yet synced to Apple Calendar when you close that app.
4. *(Optional, recommended for QR alarms)* **App** → when **Clock** is opened → **Run Immediately** → run **CA qrClockCloser**
   - Discourages disabling upcoming QR retries in Clock.

Once you’ve created the first three automations—and the fourth if you use QR protection—you’re finished with this section.

</details>

### E) Open Calendar Alarms

1. Run **Calendar Alarms** with no input. Allow access to the calendars and files you intend to use. The installer adds missing scripts and built-in tones. Data lives in **iCloud Drive → Shortcuts → OpenHabits → Calendar Alarms**.
2. Tap **Sync Alarms** and check the timestamp. If you want to ignore a calendar or skip other alarms during Sleep, choose **Settings → Save & Sync**.
3. For wake alarms, follow [Wake Times](Feature%20Reference.md#wake-times). Try **Change Wake Time** or tap **CA Wake Times** directly.

If you have the previous iCloud version, run **Calendar Alarms Actions**, choose any calendars to ignore, and tap **I'm Finished**. Use **Calendar Alarm Engine** for manual sync and the web editor to make changes. If you use OpenHabits reminders, check the [background refresh receiver](Guides/OpenHabits%20Integration.md#connect-once).

---

## 2) Try your first alarm on iPhone

1. In **Apple Calendar**, create a private, timed event named **Test Event** starting about ten minutes from now. Choose a calendar you have enabled. Keep it separate from a real appointment. If you are testing near midnight, check the date.
2. Open **Calendar Alarms → Manage Alarms → All events**. Select the date and tap **Test Event**. You can also use **Choose a Calendar Event** on the welcome card.
3. Tap **Add Alarm**. Leave the time at the event’s start. Tap **Review Changes → This Event Only**. Allow Calendar access in Shortcuts and Scriptable when prompted.
4. Open **Clock → Alarms**. Look for **Test Event** at the time you chose. If it is missing, tap **Sync Alarms** and check [Troubleshooting](Guides/Troubleshooting%20and%20Maintenance.md#no-alarm-appears-in-clock).
5. In Calendar, move the event ten minutes later and close Calendar. Once the automation finishes, check Clock. The same alarm should have moved and the original time should be gone.
6. To clean up, delete just your disposable Test Event in Calendar and close the app. Check Clock again. You can also keep the event and use **Remove Alarm** in Calendar Alarms.

If you have the previous iCloud shortcut, use the web editor below to add the alarm in step 3. Close Calendar to sync.

## 3) Plan on a larger screen (optional)

1. Open the [Calendar Alarm Editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/) beside your calendar. Apple Calendar on Mac or a web calendar that syncs to Apple Calendar on your phone can both work.
2. For a new setup, add all alarms for **one event** together. For an existing one, load its Notes into the editor first. Adjust offsets, QR dismissal, reminders and actions. Print any QR codes you need.
3. Choose **Copy Output**. Replace just that event’s old alarm block, keeping ordinary notes outside it. Repeat for any other events. Use Calendar’s recurrence options when saving a recurring event.
4. Wait until the updated notes appear in Apple Calendar on your iPhone. Tap **Sync Alarms** once. You can now adjust individual alarms from **Manage Alarms** without going back to the web editor.

## 4) Choose what to try next

- [Wake times](Feature%20Reference.md#wake-times) — attach bedtime and wake alarms to a repeating Sleep event, then move them together.
- [QR alarms](Guides/QR%20Alarms.md) — try a code you can reach before placing it in another room.
- [Actions](Guides/Actions.md) — show a message or start a timer.
- [Rescheduling](Guides/Rescheduling.md) — postpone an alarm while driving or in a meeting.
- [OpenHabits Metrics](Guides/OpenHabits%20Integration.md) — repeat a reminder until you log the task.

Test each feature with your phone unlocked and approve the relevant permissions before relying on it.

## Optional advanced demo and permissions check

Run the demo to see Calendar Alarms in action and finish granting permissions. You’ll try a regular alarm, an alarm that automatically runs actions, and a QR alarm that you dismiss by scanning a code.

If possible, keep this guide open on a computer or tablet so your iPhone is free to scan the demo QR code. If you only have your iPhone, the demo page explains how to skip the QR alarm.

> [!IMPORTANT]
> **About reliability:** Calendar Alarms rely on Apple's Shortcuts app, which can sometimes silently delay or skip your automations. The result is that sometimes, an alarm may sound without running its configured actions, or QR alarm sounds may alternate between two minutes of playback and two minutes of silence. Keep these known issues in mind during the demo.

<details>
<summary><strong>More about reliability and known Shortcuts bugs</strong></summary>

Shortcuts sometimes silently delays or skips automations, particularly when the battery is low, the system is under heavy load, or the device is older. Calendar Alarms includes workarounds wherever possible, but it cannot force iOS to run an automation that the system delays or skips.

The specific failures below are caused by bugs and limitations in Apple’s Shortcuts app, not by errors in Calendar Alarms’ shortcuts or code. These issues need to be fixed by Apple.

- **Configured actions occasionally fail to run after an alarm goes off.** The alarm sounds, but its follow-up actions do not run. This is uncommon, but possible.
- **A QR alarm’s repeating sounds alternate between two minutes of silence and two minutes of playback.** This is very common and was first observed after the iOS 27 update.

</details>

### Run the Demo

1. In **Apple Calendar on your iPhone**, create an event named **Demo** that starts at any time today. Use a calendar that Calendar Alarms is not set to ignore.
2. Open [**Demo Alarms**](Guides/Demo%20Alarms.md) in another tab and copy the configuration block into the event’s notes. **You don’t need to understand or edit the code**—it just contains the settings for the demo alarms. Keep the demo page open for the alarm explanations and QR code.
3. Set the event’s start time to **two minutes from now**. For example, if it is currently 3:07 p.m., set it to 3:09 p.m.
4. Return to your Home Screen to trigger the calendar sync. Approve any permission requests, choosing **Always Allow**, **Always Delete**, or **Allow Access** when offered. Then open the **Clock** app. You should see three new alarms—or two if you skipped the QR alarm—each one minute apart, starting at the event’s start time. If they do not appear, follow [No alarm appears in Clock](Guides/Troubleshooting%20and%20Maintenance.md#no-alarm-appears-in-clock) before continuing.
5. Let the alarms run and approve any additional permission requests. Follow the explanations on the demo page, and scan its QR code to finish the QR alarm if you included it.
6. **Run the demo a second time:** move the event’s start time to two minutes from now, return to your Home Screen, and let the alarms run again. With the initial permissions granted, this run should be smoother and more representative of normal use.

For your own events, use [Manage Alarms](Guides/Calendar%20Alarms%20Menu.md) or the [web editor](https://copperpanman.github.io/Calendar-Alarms-for-iOS/). Keep one alarm block per event.

> [!NOTE]
> The demo covers permissions used by the features you tested. If you skipped the QR alarm, test one separately before relying on it. **OpenHabits reminders and task-based alarms** may also request additional permissions because they access files and send data off-device. Test those features once with your iPhone unlocked and approve every request before relying on them while it is locked.

## Learn More

Installation and testing are complete. Choose your next feature in the [Feature Reference and FAQ](Feature%20Reference.md), which links to QR alarms, actions, rescheduling, OpenHabits integration, and wake-time setup. For problems or existing-installation updates, use [Troubleshooting and Maintenance](Guides/Troubleshooting%20and%20Maintenance.md).
