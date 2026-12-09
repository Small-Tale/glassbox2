# Workbench review and navigation

[`review-source.ts`](review-source.ts) owns opening, source fields, the
changed-file list, and the active file. [`review-link.ts`](review-link.ts)
parses startup links. [`review-navigator.tsx`](review-navigator.tsx) shows
the files, [`file-order.ts`](file-order.ts) orders them, and
[`review-progress.ts`](review-progress.ts) tracks reviewed marks.
[`review-workbench.tsx`](review-workbench.tsx) composes the review regions.
Several files can be selected: [`file-selection.ts`](file-selection.ts) holds the rules and
[`review-file-selection.ts`](review-file-selection.ts) applies the tree's requests (GB2-51GSNA);
[`file-action-menu.ts`](file-action-menu.ts) builds the file commands for them (GB2-CT90CY); and
[`selected-files-view.tsx`](selected-files-view.tsx) shows their diffs as cards, which
[`selected-files.ts`](selected-files.ts) loads in batches (GB2-NXF851); an image card loads both sides and keeps its own
Media Diff view (GB2-JP199Z), and a long card keeps its own window of rendered rows, following the pane that scrolls
the cards (GB2-2N5PPJ).
[`source-dialog.tsx`](source-dialog.tsx) opens the Comparison Source dialog, connects dismissal state, and
renders Open Comparison in the footer (GB2-J2XKG7).
[`source-form.tsx`](source-form.tsx) owns the fields, validation banner, and submit handler
and keeps the fields on the alert's border and text guides (GB2-KE7PAG).

[`review-history.ts`](review-history.ts) records visits and scroll position.
[`definition-navigation.ts`](definition-navigation.ts) opens linked
definitions, and [`symbol-outline.ts`](symbol-outline.ts) loads declarations
for the chosen side. The [diff folder](../diff/README.md) owns the content once
a file is selected.

To change the first selected file, start at `open` in
[`review-source.ts`](review-source.ts) and keep the request-order and
nonempty-list checks. Run `node --test tests/review-source.test.mjs tests/review-history.test.mjs`
from `clients/web`. The [commit-range walkthrough](../../../../../docs/developer-guide.md#change-the-initial-selection)
shows the related built Workbench case.
