# Changelog

## [Unreleased]

- Organize Plugins settings around installed renderers and explicit file type associations (GB2-EP9QE5, GB2-PV6GH4).
- Display static HTML renderer previews in isolated Workbench frames (GB2-T6MTGV).
- Show registered image renderer previews for associated comparison sides and discussion attachments (GB2-TKS6TB).
- Show risk and guidance results above each comparison card's diff and offer Render Diagram in diagram cards (GB2-8S4R03).
- Add opt-in static HTML output to the registered renderer host API (GB2-X6RHMP).
- Add the local host API for registered image renderers and file-type associations (GB2-0QZ09Y).
- Show declarations from unrendered cards in the grouped Symbol Outline (GB2-5WBQE7).
- Add a batched Git source endpoint for the grouped Symbol Outline (GB2-7NHBMA).
- Offer Symbol Outline across multi-file comparison cards, grouped by file, and show a chosen declaration in its card (GB2-T8EFA6).
- Move the diff line cursor to the first or last line with Home and End, including in long diffs (GB2-TXVC77).
- Upgrade Kerf to 5.0.0-beta.160 so reopened dialogs finish animating and backward text selections survive rerenders (GB2-25PZVT).
- Upgrade Kerf to 5.0.0-beta.159: settings section headings sit closer to their rows, and Safari keeps Tab inside narrow overlay rails (GB2-YF2W1P).
- Find across every multi-file comparison card, with one count and stepping from card to card (GB2-K06SPH).
- Show threads under their lines in multi-file comparison cards, and comment on a card's line by clicking it or with the line cursor (GB2-N7C83S).
- Keep every key press while moving the diff line cursor quickly (GB2-N7C83S).
- List Antigravity's models from the native `agy models`, falling back to the bundled list (GB2-8N4SEA).
- Keep the newest AI Tools and Code Guidance change when the page is left or reloaded mid-save (GB2-WJ48JJ).
- Hide Backup AI Providers in AI Tools when no other provider could be added (GB2-F92J49).
- Open one review for `glassbox-cli <path> <path>` run inside a repository with a path outside it, instead of crashing Git (GB2-AK3EMN).
- Click a diff line to comment on it, or move a keyboard line cursor and press Enter; the gutter comment button is gone (GB2-3M3676).
- Let demo-capture PNG repeats differ by a few one- or two-step anti-aliased pixels, keeping SVGs byte-exact (GB2-HFAR1V, GB2-PZWSBY).
- Offer Codex, OpenCode and Antigravity as AI providers when they are installed, each reviewing through a call that sends only the diff (GB2-M95XMG).
- Choose each AI provider's effort level beside its model in AI Tools (GB2-04KFSP).
- Rename AI Settings to AI Tools, keep a model for each provider, and add, reorder and remove backups from a list (GB2-PRF4V6).
- Select several changed files with Cmd/Ctrl-click and Shift-click, or Shift with the arrow keys (GB2-51GSNA).
- Mark several selected files reviewed or unreviewed at once, and copy all their paths (GB2-CT90CY).
- Show every selected file's diff as a card in a sunken comparison, loading cards as you scroll (GB2-NXF851).
- Show an image card's before and after images in the multi-file comparison, with Focus and zoom per card (GB2-JP199Z).
- Show a long card's whole diff in the multi-file comparison, rendering only the rows near the viewport (GB2-2N5PPJ).
- Select and copy hundreds of lines of a long diff: a selection keeps its rows rendered while you drag past the screen (GB2-CZRG57).
- Keep a new comment's text when another line is clicked; only an empty new comment moves (GB2-1AFY7W).
- Type a new line comment at once: its field takes focus when it opens (GB2-6W6YAX).
- Open a long diff quickly: a diff over 1,000 rows renders only the rows near the viewport, so a 20,000-line change shows in about a second instead of seven (GB2-SS93CC).
- Choose a plugin tool path with the platform file dialog in the desktop app (GB2-HY9XHM).
- Keep the Inspector rail in Settings, empty and collapsible, instead of removing it (GB2-26T0DM).
- Choose the diagram renderer and tool paths in Settings > Plugins; a saved path applies without a restart, and an environment variable still takes precedence (GB2-8YY3TM). The in-app environment-variable instructions are gone (GB2-CTHYR6).
- Rename the Diagram Renderers settings section to Plugins (GB2-GDQG2Y).
- Save each AI Settings change as you make it; the Save and Cancel buttons are gone (GB2-F9EGVV).
- Select every Code Guidance topic by default until you save a selection (GB2-4Y32Y4).
- Detect installed AI tools such as Claude Code without launch configuration, including from the desktop app, and use Claude Code by default until you choose a provider. `GLASSBOX_AI_TRUSTED_PROVIDERS` is no longer needed (`GB2-NH3MXH`).

- Keep the comparison toolbar visible in Settings and return to the review by choosing a view mode (`GB2-V2FW0A`).

- Try approved AI backup providers when Claude Code reports rate limiting or temporary API unavailability (`GB2-P10SC5`).

- Preview Graphviz comparisons and feedback attachments offline without installing Graphviz (`GB2-E6WHK0`).

- Preview Mermaid comparisons and feedback attachments offline without installing a CLI (`GB2-PJDHH4`).

- Choose how long to keep saved reviews and limit new stores to the 50 most recent by default (`GB2-XKXKJ7`).

- Choose approved backup providers for temporarily unavailable AI analysis (`GB2-RSB3JP`).
- Find installed diagram tools from the local adapter even when the desktop launches with a reduced PATH (`GB2-C1S8YM`).
- Link to official renderer installation guides and offer Homebrew commands in Settings (`GB2-W6XE14`).
- Explain why AI provider options are missing in Settings (`GB2-VKSE5E`).
- Preview System, Light, and Dark using the Glassbox Workbench (`GB2-JFHNMS`).
- Put Appearance under General in Settings (`GB2-8S6WPV`).
- Keep the Changed Files warning and file order control within the sidebar (`GB2-HDQVDB`).
- Label Settings storage and cleanup consistently with Saved Reviews (`GB2-9RC6EJ`).
- Use the active Apple Git tool directly for local reviews when macOS would select its system launcher (`GB2-WQA9P2`).
- Read tracked and untracked file lists together when loading local Git reviews (`GB2-HSS5FP`).
- Shorten Git file selection by discovering the worktree root and HEAD together (`GB2-HGV8Q6`).
- Load local Git comparisons faster when switching files, especially with untracked files (`GB2-GPZFM8`).
- Give Filter Changed Files a pill shape (`GB2-QFKJXZ`).
- Keep comparison toolbar controls in place while the next file loads (`GB2-FN6VPH`).
- Show Mark Reviewed and Mark as Unreviewed as ordinary commands in File Actions (`GB2-TDFRCB`).
- Give Share Feedback a visible label and blue primary treatment at the right end of the footer (`GB2-EDHX7F`).
- Open Appearance, AI Settings, Diagram Renderers, and Feedback Storage from one Settings view (`GB2-JKAS6E`).
- Remove the separate sort description below the Changed Files order control (`GB2-D9QA41`).
- Keep Files Reviewed in the Changed Files sidebar footer as you scroll the file list (`GB2-B9XP5J`).
- Move the Change action next to the branch in Changed Files (`GB2-Z07HBE`).
- Change the comparison source in a dedicated dialog over the current diff (`GB2-J2XKG7`).
- Switch between Git Repository and Files or Folders directly in the Comparison Source dialog (`GB2-EF1RN3`).
- Align the review branch and comparison description, and tighten their vertical gap (`GB2-Y0TYF5`, `GB2-1ARCKX`).
- Put Previous and Next File Visit before the filename in the comparison toolbar (`GB2-PN1BAW`).
- Put Symbol Outline between the file-visit controls and filename (`GB2-ECR1PB`).
- Dismiss Symbol Outline with its header Close button or Escape (`GB2-G9DS96`).
- Copy the analysis provider path from the icon beside it in AI Settings (`GB2-Q4G2JE`).
- Open changed-file commands from a row’s context menu or the sidebar toolbar’s File Actions menu (`GB2-AYPW18`).
- Give Path, Risk and Narrative equal space in the file-order control (`GB2-BVA182`).
- Find an existing Hot Sheet ticket from Recent, by ID, or by text when exporting review feedback (`GB2-EZ11TB`).
- Dismiss Saved Reviews with its header Close button or Escape (`GB2-JBF9HY`).
- Keep every selected-file action reachable at the minimum Changed Files rail width (`GB2-C36Q8A`).
- Put Find in Diff at the right end of the comparison toolbar (`GB2-WSVY2Y`).
- Show Previous Match and Next Match only while Find in Diff is open (`GB2-B4GDNE`).
- Center the selected-file actions, even when they wrap in the Changed Files rail (`GB2-6B3RH6`).
- Open the unstaged Git diff when running `glassbox-cli` without arguments inside a checkout. Open the Workbench when launched outside Git (`GB2-NVSFAP`, `GB2-90EZYR`).
- Keep local rebuilds working when `sccache` cannot run the Rust compiler (`GB2-5T4RVM`).
- Add UX Review’s Capture Region action to the local component catalog (`GB2-DVQ6Z1`).
- Give every Glassbox component a catalog entry and label multi-component review examples as compositions (`GB2-4883VJ`).

- Add development and production rebuild commands that install `glassbox-cli`. Pass two Git revisions to open their comparison directly in the browser (`GB2-EVPW1F`).
- Capture the complete Workbench flow inventory in the internal version comparison suite (`GB2-K4E9CS`).
- Keep filenames readable in the compact Changed Files rail when sorting by Risk or Narrative (`GB2-EAARSN`).
- Use an approved Claude Code installation for review analysis through the Hot Sheet 2 structured-call capability (`GB2-Z31YHP`).
- Toggle a Code Guidance topic by clicking anywhere in its checkbox row in AI Settings (`GB2-JNTCQF`).
- Use a robot icon for AI Settings (`GB2-CGPX0D`).
- Keep Add Comment legible above the diff line number on hover and keyboard focus (`GB2-910CAJ`).
