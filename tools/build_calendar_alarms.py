"""Build Calendar Alarms without changing Shortcuts, Calendar or user files."""
import argparse
import hashlib
from contextlib import contextmanager
import json
from pathlib import Path
import plistlib
import uuid

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parent
MENU = "Calendar Alarms Menu"
SCRIPTABLE = dict(AppIntentIdentifier="UnifiedRunScriptIntent", Name="Scriptable",
                  BundleIdentifier="dk.simonbs.Scriptable", TeamIdentifier="8NQFWJHC63")
EDIT_EVENT = dict(AppIntentIdentifier="EditEventIntent", Name="Calendar",
                  BundleIdentifier="com.apple.mobilecal", TeamIdentifier="0000000000")
INCOMING = dict(Type="ExtensionInput")


def var(name):
    return dict(Type="Variable", VariableName=name)


def as_type(item, kind=None):
    if not kind:
        return item
    return dict(item, Aggrandizements=[dict(Type="WFCoercionVariableAggrandizement",
                                            CoercionItemClass="WF" + kind + "ContentItem")])


def attachment(item, kind=None):
    return dict(WFSerializationType="WFTextTokenAttachment", Value=as_type(item, kind))


def inline(item, kind=None, prefix=""):
    pos = len(prefix.encode("utf-16-le")) // 2
    value = dict(string=prefix + "\ufffc", attachmentsByRange={"{%d, 1}" % pos: as_type(item, kind)})
    return dict(WFSerializationType="WFTextTokenString", Value=value)


def build(installer=None):
    actions = []

    def uid(action):
        key = "Calendar Alarms/menu/" + str(len(actions)) + "/" + action
        return str(uuid.uuid5(uuid.NAMESPACE_URL, key)).upper()

    def add(action, label="", **params):
        ident = action if action.startswith(("dk.", "com.")) else "is.workflow.actions." + action
        params["UUID"] = uid(ident)
        if label:
            params["CustomOutputName"] = label
        actions.append(dict(WFWorkflowActionIdentifier=ident, WFWorkflowActionParameters=params))
        return dict(Type="ActionOutput", OutputUUID=params["UUID"], OutputName=label)

    @contextmanager
    def when(x, match=None, condition=4):
        group = uid("if")
        kind = None
        fields = {}
        if isinstance(match, int):
            kind = "Number"
            fields["WFNumberValue"] = str(match)
        elif match is not None:
            kind = "String"
            fields["WFConditionalActionString"] = match if isinstance(match, str) else inline(match, "String")
        inp = dict(Type="Variable", Variable=attachment(x, kind))
        add("conditional", WFCondition=condition, WFInput=inp,
            WFControlFlowMode=0, GroupingIdentifier=group, **fields)
        yield
        add("conditional", WFControlFlowMode=2, GroupingIdentifier=group)

    def value(d, key):
        return add("getvalueforkey", d["OutputName"] + " " + key, WFInput=attachment(d), WFDictionaryKey=key)

    def text(label, content):
        return add("gettext", label, WFTextActionText=content)

    def stop(message):
        add("output", WFOutput=message if isinstance(message, str) else inline(message, "String"))

    def run_menu(input_ref, label):
        raw = add("dk.simonbs.Scriptable.UnifiedRunScriptIntent", label + " Raw",
                  AppIntentDescriptor=SCRIPTABLE, OpenWhenRun=False, ShowWhenRun=False,
                  savedScript=dict(identifier=MENU, title=dict(key=MENU), symbol=dict(systemName="curlybraces")),
                  inputType="text", text=attachment(input_ref, "String"), **{"Show-text": True})
        d = add("detect.dictionary", label, WFInput=attachment(raw))
        with when(value(d, "ok"), "stop"):
            stop(value(d, "message"))
        return d

    def set_state(state):
        add("setvariable", WFVariableName="Lookup", WFInput=attachment(text("Lookup " + state, state)))

    def lookup(source, start, end, title, expected):
        # Match inside the repeat. On device, Find + title + a text comparison
        # against Count did not reliably identify a recurring occurrence.
        group = uid("each")
        add("repeat.each", WFControlFlowMode=0, GroupingIdentifier=group, WFInput=attachment(source))
        item = var("Repeat Item")

        def prop(field):
            return add("properties.calendarevents", source["OutputName"] + " " + field,
                       WFInput=attachment(item), WFContentItemPropertyName=field)

        def distance(field, date):
            return add("gettimebetweendates", source["OutputName"] + " " + field + " Difference",
                       WFInput=inline(prop(field)), WFTimeUntilFromDate=inline(date), WFTimeUntilUnit="Seconds")

        with when(prop("Title"), title):
            with when(distance("Start Date", start), 0):
                with when(distance("End Date", end), 0):
                    # Prefix both versions so genuinely empty notes can match.
                    current = text("Notes to compare", inline(prop("Notes"), "String", "notes|"))
                    with when(current, expected):
                        with when(var("Lookup"), "matched"):
                            stop("More than one event matched. No changes made.")
                        add("setvariable", WFVariableName="SelectedEvent", WFInput=attachment(item))
                        set_state("matched")
        add("repeat.each", WFControlFlowMode=2, GroupingIdentifier=group)

    if installer is None:
        installer = (ROOT / "Inline Scriptable" / "Calendar Alarms Installer.js").read_text()
        files = ("Calendar Alarm Engine.js", "Calendar Alarm QR Scanner.js",
                 "Calendar Alarms Menu.js", "Calendar Alarms Runtime.js")
        sources = {name: (ROOT / name).read_text() for name in files}
        version = hashlib.sha256(json.dumps(sources, sort_keys=True).encode()).hexdigest()[:20]
        marker = "/* CALENDAR_ALARMS_SOURCES */ null"
        if installer.count(marker) != 1:
            raise RuntimeError("Missing Calendar Alarms installer placeholder")
        installer = installer.replace(marker, json.dumps(dict(version=version, sources=sources)))
    with when(INCOMING, condition=101):
        raw = add("dk.simonbs.Scriptable.UnifiedRunScriptIntent", "Install Report",
                  AppIntentDescriptor=SCRIPTABLE, source="javaScript", javaScript=installer,
                  OpenWhenRun=False, ShowWhenRun=False)
        report = add("detect.dictionary", "Install", WFInput=attachment(raw))
        with when(value(report, "menuStatus"), "stop"):
            errors = value(report, "errors")
            add("showresult", Text=inline(errors, "String", "Check Calendar Alarms setup\n"))
            add("exit")
        url = add("getvalueforkey", "Open Menu", WFInput=attachment(report), WFDictionaryKey="menuURL")
        add("openurl", WFInput=inline(url))
        add("exit")

    token = add("text.match", "Edit Request", WFInput=attachment(INCOMING, "String"),
                text=inline(INCOMING, "String"), WFMatchTextPattern=r"^ca-edit-[a-f0-9-]{36}$")
    with when(token, condition=100):
        edit = run_menu(token, "Edit")
        with when(value(edit, "ok"), "ready"):
            start = add("detect.date", "Starts", WFInput=attachment(value(edit, "startISO"), "String"))
            end = add("detect.date", "Ends", WFInput=attachment(value(edit, "endISO"), "String"))
            title, expected = value(edit, "title"), value(edit, "expected")
            new_notes, scope = value(edit, "notes"), value(edit, "scope")
            set_state("looking")
            with when(value(edit, "today"), "yes"):
                rule = dict(Property="Start Date", Operator=1002, Values=dict(Unit=16, Number="7"),
                            Removable=False, Bounded=True)
                predicate = dict(WFActionParameterFilterPrefix=1, WFContentPredicateBoundedDate=False,
                                 WFActionParameterFilterTemplates=[rule])
                add("nothing")
                events = add("filter.calendarevents", "Today", WFContentItemFilter=dict(
                    WFSerializationType="WFContentPredicateTableTemplate", Value=predicate))
                lookup(events, start, end, title, expected)
            with when(var("Lookup"), "looking"):
                events = add("getupcomingevents", "Selected Day", WFDateSpecifier="Specified Day",
                             WFSpecifiedDate=inline(start), WFGetUpcomingItemCount=500)
                lookup(events, start, end, title, expected)
            with when(var("Lookup"), "matched"):
                for span in ("this", "future"):
                    with when(scope, span):
                        add("com.apple.mobilecal.EditEventIntent", AppIntentDescriptor=EDIT_EVENT,
                            event=attachment(var("SelectedEvent")), note=inline(new_notes, "String"),
                            span=span, OpenWhenRun=False, ShowWhenRun=False,
                            **{"Show-note": True, "Show-span": True})
                add("delay", WFDelayTime=1)
                check = run_menu(value(edit, "verify"), "Verified")
                with when(value(check, "ok"), "saved"):
                    engine = text("Scheduler", "Calendar Alarm Engine")
                    empty = add("nothing", "No Input")
                    add("runworkflow", WFWorkflowName=attachment(engine), WFWorkflow=attachment(engine),
                        WFShowWorkflow=False, WFInput=attachment(empty))
                    warning = value(check, "warning")
                    with when(warning, condition=100):
                        stop(warning)
                    stop("saved")
                stop("Check Calendar before retrying. The edit could not be confirmed.")
            stop("No unique event matched the saved details. Check Shortcuts calendar access and reopen the event.")
        stop("Reopen Calendar Alarms to start a fresh edit.")

    # Keep the extra read of Clock exclusive to manual sync. The first
    # invocation runs the normal schedule. The second receives only an ID.
    sync = add("text.match", "Manual Sync", WFInput=attachment(INCOMING, "String"),
               text=inline(INCOMING, "String"), WFMatchTextPattern=r"^ca-sync-[a-f0-9-]{36}$")
    with when(sync, condition=100):
        engine = text("Sync Engine", "Calendar Alarm Engine")
        empty = add("nothing", "Empty Sync Input")
        add("runworkflow", WFWorkflowName=attachment(engine), WFWorkflow=attachment(engine),
            WFShowWorkflow=False, WFInput=attachment(empty))
        verify = text("Clock Check", inline(sync, "String"))
        add("runworkflow", WFWorkflowName=attachment(engine), WFWorkflow=attachment(engine),
            WFShowWorkflow=False, WFInput=attachment(verify))
        stop("checked")

    # An explicit editor request reads text only. Never open the scanned URL or
    # pass it to QR dismissal, and leave all automation input paths untouched.
    scan = add("text.match", "Import QR", WFInput=attachment(INCOMING, "String"),
               text=inline(INCOMING, "String"), WFMatchTextPattern=r"^ca-qr-import-[a-f0-9-]{36}$")
    with when(scan, condition=100):
        stop(add("scanbarcode", "Code Text"))

    # All alarm/scan input paths retain the original Shortcut Input (including
    # dictionary values). No WebView, installer or calendar edit in this branch.
    actions.extend(json.loads((TOOLS / "background-actions.json").read_text()))
    return dict(WFWorkflowActions=actions, WFWorkflowClientVersion="4610",
                WFWorkflowHasOutputFallback=False, WFWorkflowHasShortcutInputVariables=True,
                WFWorkflowMinimumClientVersion=3010, WFWorkflowMinimumClientVersionString="3010",
                WFQuickActionSurfaces=[], WFWorkflowTypes=["WFWorkflowTypeShowInSearch"],
                WFWorkflowInputContentItemClasses=["WFStringContentItem", "WFDictionaryContentItem"],
                WFWorkflowOutputContentItemClasses=["WFStringContentItem", "WFDictionaryContentItem"],
                WFWorkflowIcon=dict(WFWorkflowIconGlyphNumber=61440, WFWorkflowIconStartColor=463140863))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_bytes(plistlib.dumps(build(), fmt=plistlib.FMT_BINARY))
