# Git review inputs

Glassbox's Git comparison core discovers the worktree from a path inside it.
Working-tree review compares the current files to HEAD and adds non-ignored
untracked files. An unborn repository uses the empty tree. Staged and unstaged
review compare the index against HEAD and the worktree against the index,
respectively. A path-limited working-tree review uses repo-relative Git pathspecs.

The Workbench opens the Comparison Source dialog when starting without a comparison.
Use **Change** beside the branch to open it later. The current comparison stays
visible while editing its source and remains active after canceling (`GB2-J2XKG7`).
If the repository folder is missing, the dialog keeps the entered path and asks
the reviewer to check it and try again (`GB2-W65NZN`).

A commit review compares a commit to its first parent, or to the empty tree
for a root commit. A range compares the two resolved commits. A branch review
compares the merge base of the selected branch and HEAD against HEAD. Revision
resolution occurs before running the diff.

Results include the repository root, ordered file changes with relative old
and new paths, and the raw unified patch. Git supplies the rename resulting
paths and detects binary changes. Review commands disable external diff and
text conversion and isolate the application-selected repository from inherited
Git subprocess state. Text hunk parsing and media presentation are tracked in
`HS2-B7QRKJ` and launch routing in `HS2-TSQ44F`.

## Git difftool

After installing the [local browser launcher](hosting.md#local-rebuild-and-launch),
`glassbox-cli <before> <after>` opens a repository-based commit range in the
browser when both arguments resolve to commits. An explicit
`GLASSBOX_DIFFTOOL_CLIENT` value or Git options such as `--dir-diff` select the
Git difftool behavior below.

`glassbox-cli` runs Git's difftool with Glassbox selected for that invocation.
Git interprets revision, pathspec and difftool arguments. For example:

```sh
glassbox-cli --no-prompt HEAD -- src/
glassbox-cli --dir-diff main HEAD
```

Provide `git` and `glassbox-desktop` on PATH for the desktop client.
To run the browser host instead, set `GLASSBOX_DIFFTOOL_CLIENT` to the
`glassbox-server` executable and `GLASSBOX_WEB_ASSETS` to the built web
directory. Use absolute paths when setting either variable. The browser
host prints its loopback address. Stop it from the terminal when done.

One `glassbox-cli` invocation is one review (`HS2-559FEK`). The wrapper always
asks Git for directory mode, so Git launches the client once for every changed
file in that run, lists the files in a stable order and keeps their temporary
inputs until the client exits. Separate invocations, including concurrent runs
in the same repository, are separate reviews. The client runs in the foreground
and the wrapper reports client failures. It defaults to real directory copies;
Git's other flags, such as `--symlinks`, can override that.

`--no-index` compares two paths outside Git, as `git diff --no-index` does,
for example `glassbox-cli --no-index /tmp/empty src` (`GB2-KQ2651`). Git
refuses directory mode with `--no-index`, so the wrapper asks Git for one
launch per changed file instead and, without prompting, groups those launches
into one review the way the registered default does (below). Each file is
named by its path under the compared folder, so an empty folder against a
populated one lists every file. Two files open as one pair. Like
`git diff --no-index`, the command exits 1 when the paths differ; a client
failure stops Git with its own error. Passing `--dir-diff` with `--no-index`
gets Git's refusal. Inside a repository, Git also compares two paths without the index on its own
when at least one of them lies outside the worktree, for example
`glassbox-cli ../old ../new`. The wrapper recognizes the same case, using
Git's rule (exactly two arguments after the options, one outside the
worktree), and opens one review as with `--no-index` (`GB2-AK3EMN`). Outside
any repository, `--no-index` must be given, as Git requires.

Plain `git difftool` with the registered default also opens one review per run
(`GB2-FXJSSM`), although Git starts the tool once per file and deletes each
file's temporary inputs when the tool returns. Git numbers the files of a run
(`GIT_DIFF_PATH_COUNTER` of `GIT_DIFF_PATH_TOTAL`), and the registered entry
passes the run's process id (`$PPID`, the same `git diff` for every file) and the
file's repository path (`$MERGED`). On Windows the shell's `$PPID` is not a per-run
key, so `glassbox-cli` keys the run by the creation time of the nearest `git.exe`
above it, the same `git diff` for every file (`GB2-3VR7XA`). Every file but the last is copied into a
private staging folder (`glassbox-difftool-<id>` under the temporary directory)
and its launch returns at once; the last file opens the client once on the two
staged folders, which it compares as a directory pair, waits for it, and removes
the folder. Separate and concurrent runs have different process ids, so they are
separate reviews. The first file of a run starts its folder empty and removes
Glassbox staging folders older than a day, so an interrupted run leaves nothing
that reaches the next one. A run of one file, a launch without the numbering
(an older registered entry, or `--dir-diff`, which Git does not number) and
every other case open the client per launch, as before. Limits: a renamed file
shows as a modification of its new path, a run stopped before its last file
never opens the client, and on Windows a launch with no `git.exe` ancestor opens
its own review as before.

Glassbox is always the selected tool (`HS2-40BYH7`). `glassbox-cli` forwards
its arguments to `git difftool` in order, after its own fixed options, and
Git interprets revisions, ranges, `--cached` and similar, pathspecs after `--`
and paths with spaces exactly as it does for `git difftool`. It rejects, before
Git or the client runs, the options that would choose a different tool or stop
a tool from launching: `-t`, `--tool`, `-x`, `--extcmd`, `-g`, `--gui`,
`--no-gui` and `--tool-help`, in any spelling Git accepts, including
unambiguous long-option abbreviations (`--to=vimdiff`) and short-option
clusters (`-dt vimdiff`). Everything after `--` is a pathspec and is never
read as an option, so a file named `-t` can still be compared.

To use plain `git difftool --tool=glassbox`, configure the following tool
entry in the desired Git config scope. The wrapper needs no persistent config.

```ini
[difftool "glassbox"]
    cmd = GLASSBOX_DIFFTOOL_SESSION="$PPID" GLASSBOX_DIFFTOOL_PATH="$MERGED" glassbox-cli --git-difftool "$LOCAL" "$REMOTE"
```

The shorter entry `glassbox-cli --git-difftool "$LOCAL" "$REMOTE"` still works but
opens one review per file.

### Default Git difftool

To make plain `git difftool` open Glassbox, register it in one Git
configuration scope that you name (`HS2-HVP8Q1`):

```sh
glassbox-cli --register-git-difftool --global   # every repository for this user
glassbox-cli --register-git-difftool --local    # the current repository only
glassbox-cli --unregister-git-difftool --global
glassbox-cli --unregister-git-difftool --local
```

The scope is required and the command reports which one it changed; it never
edits the other scope or the system configuration. `glassbox-cli` must be on
`PATH` when Git runs, because the tool entry calls it by name.

- Registering writes the tool entry above and sets `diff.tool` to `glassbox`.
  If `diff.tool` was a different tool, the command keeps it in
  `difftool.glassbox.previousDefault` and reports that. All other settings,
  including `difftool.prompt` and other tools' entries, are untouched.
- Registering again changes nothing. It refuses, and writes nothing, when a
  `difftool.glassbox.cmd` that Glassbox did not write already exists. An entry
  written by an earlier version (the shorter one above) is Glassbox's own, so
  registering updates it to the grouping entry and unregistering removes it.
- Unregistering sets `diff.tool` back to the saved default, or removes it when
  none was saved. If `diff.tool` has since been changed to another tool, it is
  left alone and the command says so. It removes only the entries it can show
  are its own and succeeds when nothing is registered.
- Registration does not set `difftool.trustExitCode`, which is global to every
  tool. Plain `git difftool` therefore ignores a client failure unless you pass
  `--trust-exit-code`; `glassbox-cli` always does.

The shared host exposes the current launch paths through
`GET /api/v1/difftool`, available only when started by difftool.
The workbench opens that source automatically and lists the changed files
(`HS2-KGVXT8`). It displays the comparison immediately when difftool
supplies exactly one changed file (`HS2-Y8769S`).

## Selecting several files (`GB2-51GSNA`)

The Changed Files tree follows Kerf's multiple-selection grammar. A plain click
opens one file and selects only it. Cmd-click on macOS, or Ctrl-click elsewhere,
adds a file and opens it, or removes it. Shift-click selects the visible range
from the anchor. On a focused row, Shift+Up/Down and Shift+Home/End extend the
range and Cmd/Ctrl+A selects every visible file.

With one file selected, the comparison shows that file with all its tools.
Opening a file any other way, through file history, the next-file shortcut or a
new comparison, selects just that file.

### Several files in the comparison (`GB2-NXF851`)

With two or more files selected, the comparison turns into a sunken surface that
holds one rounded card per file, in the order of the Changed Files list, and its
title reads "N Files". Each card names the file and its status and shows the
file's diff in the comparison's layout and wrap settings, which the toolbar
keeps (Side by Side, Inline, Wrap, Settings). The analysis tools and Diagram act
on one file and are not offered here (`GB2-8S4R03` plans them per card).

Symbol Outline lists declarations for every supported selected file in one tree, including cards that have yet to render
grouped by file, in list order (`GB2-T8EFA6`). A file whose language has no
declarations support, or that has none, has no group. The Before and After switch
applies to every file, and an added or deleted file keeps its only side. The
filter runs across all files. Choosing a declaration that a card's lines show
marks that line in its card and puts the line cursor on it, rendering the row
first in a long card. A declaration outside the card's changed lines opens its
file alone at the declaration, as the one-file outline does.
Choosing a declaration in an unrendered card loads that card before revealing its line. Use **Show More Files** to fill the gap above the revealed card without displacing the declaration automatically (GB2-5WBQE7).

Find runs through every rendered text card in list order (`GB2-K06SPH`). Its
readout counts the matches across all of them ("3 of 12"), and Enter, Shift+Enter
and the step buttons move from card to card, wrapping at either end. Reaching a
match scrolls to it; in a long card that renders only the rows near the viewport,
reaching a match first renders its row. Cards that have not rendered yet join the
count as scrolling renders them.

Each text card shows its file's threads under their lines, as the one-file view
does, and takes comments the same way (`GB2-N7C83S`). A click on a card's line,
or Enter on the line cursor, opens a new comment anchored to that card's file at
that card's revision. A click on a thread under a card's line opens the thread
in the Inspector, alone and with its usual `file · After line N` label. Either
action first saves an edit in progress, then points the Inspector at that card's
file; the file selection and the cards stay as they are, and an unsaved new
comment with text stays open instead. Moving, replying and relocating then act
on that file as in the one-file view. Each card's threads load once as the card
shows and refresh whenever its file's discussion loads or saves.

Cards render six at a time. Only rendered cards load their content, and the next
six render as the end of the list comes within a screen of view; Show More Files
does the same from the keyboard. Every card shows its whole diff. A card whose
diff is longer than 400 rows renders only the rows near the comparison's
viewport, as a long one-file diff does past 1,000 rows (`GB2-2N5PPJ`); the card
does not scroll on its own, so the comparison's scrolling reads it from top to
end. A click on a file in the list shows that file alone with all its tools.

An image card shows its before and after images side by side (`GB2-JP199Z`).
Each image card keeps its own view: **Focus Before Image** or **Focus After
Image** shows one side in that card, **Exit Focus** brings both back, and
Ctrl or Cmd with the wheel zooms that card's images. The other image modes and
region comments stay with the one-file view, which a click on the file in the
list opens.

## Changed-file actions

Open **File Actions** from the Changed Files toolbar for the selected file.
Right-clicking a file or pressing Shift+F10 on its focused row opens the same
commands (`GB2-AYPW18`). Inside a group of selected files the menu keeps the
group and acts on the row it opened on; outside it, it selects just that row.

With several files selected, both menus act on all of them (`GB2-CT90CY`). Mark
Reviewed marks each one at the content the host has now, in one write, and reads
Mark N Files as Unreviewed when every one is reviewed already. Copy Relative
Paths and Copy Absolute Paths copy one path per line, in list order. Reveal in
File Manager and Open in Default Editor act on one file at a time, so they are
disabled with that reason. A file that has left the changed-file list refuses
the whole batch, so no partial set is stored. Copy its relative or absolute
path, reveal it in the file manager, or open it in the system’s default application.
The web and Tauri clients resolve absolute paths and desktop
actions through the shared local host. Git comparisons resolve the selected
path under the repository’s working tree. Direct comparisons use the selected
entry’s after side, falling back to the before side for deletions. The host
reports when a comparison path has no live file for a desktop action. Git
difftool inputs represent comparison snapshots, so that mode offers the
display path only.

## File order

The navigator's **Order Files** control switches the changed-file list between **Path** (the folder tree, the
default), **Risk** and **Narrative** (`HS2-5P1B23`). The three segments share the order bar equally (`GB2-BVA182`).
Each segment has a fixed order and a tooltip describing it (`GB2-D9QA41`).
Risk lists files highest aggregate risk first under
"Highest Risk First", each with a High, Medium or Low Risk badge and its rationale; ties fall back to path order.
Narrative lists the files in the narrative analysis's order under "Review in This Order", numbered Step 1, Step 2
and so on with each step's reason. Choosing an order runs that analysis if it has not run for this comparison, and
the list says it is working until the result arrives; Risk also fills in when the Risk Analysis toolbar control
is turned on.

No file is hidden by an order: files the analysis did not reach stay listed after the ordered ones under
"Not Analyzed" or "Not in the Narrative", files whose analysis failed are listed apart under "Analysis Failed"
with the reason, and an unavailable or failed analysis shows its message with every file under the unreached
heading. Path returns to the folder tree. Selecting, filtering, reviewed marks and file actions work the same in
every order. Risk and Narrative rows give the filename its own line, with the risk or step badge and detail beneath it.
Hover over a filename to see its full path when the rail truncates it (`GB2-EAARSN`).

## Review progress

Select a changed file and choose **Mark Reviewed** from File Actions to record that
you have reviewed it (`HS2-FTEQVQ`). A reviewed file shows a check beside its status badge, and the
navigator's fixed footer shows Files Reviewed with a count such as "1 of 12" while the list scrolls
(`GB2-B9XP5J`). Choose **Mark as Unreviewed** to clear the mark (`GB2-TDFRCB`).
Progress is tracked per file.

- A mark belongs to the comparison it was made in, identified the way saved reviews identify it, and
  persists in the per-user settings file under `reviewProgress`, so reopening the same comparison
  shows it again and another comparison starts empty.
- A mark records the revision of the content you reviewed: the text revision, both image
  revisions, or a fixed marker for binary and unavailable Git LFS files. The host checks each marked
  file when the comparison opens. A file whose content changed since the mark shows "Changed Since
  Reviewed" instead of a check and is not counted until you review it again. Binary files carry no
  revision of their own, so a changed binary stays reviewed.
- `POST /api/v1/review/progress` lists the marks for a source as `reviewed` or `changed`.
  `POST /api/v1/review/progress/mark` sets or clears one; it answers 409 when the revision the client
  shows is no longer current, so a mark is never stored against content you did not see.
  `POST /api/v1/review/progress/mark-batch` takes `{source, files: [{index, path}], reviewed}` for
  several selected files and stores their current revisions, or clears them, in one write
  (`GB2-CT90CY`). `POST /api/v1/review/file/paths` returns the absolute paths of several files in
  request order.

## File navigation history

Previous File Visit and Next File Visit sit before the filename in the comparison toolbar (`GB2-PN1BAW`).
Symbol Outline follows those controls and sits immediately before the filename when shown (`GB2-ECR1PB`).
On compact widths, open Symbol Outline from More Tools.
While another file loads in the same review, its filename replaces the previous
one and the previous comparison controls stay in place. Settings and file
history remain available. Controls that depend on the file stay disabled until
Glassbox knows what the new file supports (`GB2-FN6VPH`).
Use Command-`[` or Command-`]` on macOS, or Alt-Left and Alt-Right
on Windows and Linux. Each visit remembers its vertical comparison
scroll and horizontal text scroll. Visiting another file after moving
back clears forward visits. Opening a comparison starts a new history
(`HS2-2275EE`).
