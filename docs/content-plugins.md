# Content renderer plugins

## File preview support

The scope decision in `GB2-SFTETH` covers any associated file type, including
UTF-8 text and binary files. A renderer plugin can turn a file into an image
preview (SVG or a supported raster format) or an isolated static HTML document.
Glassbox associates each file type with one installed renderer plugin. A person can
choose a different plugin by replacing that association.

The host contract for registered renderers is described below (`GB2-0QZ09Y`).
`GB2-TKS6TB` adds the Workbench image preview. Use **Show Before Plugin Preview**
or **Show After Plugin Preview** for an associated side of a comparison. In a
discussion, use **Show Plugin Preview** on an associated attachment. Each preview
can be hidden independently. A failed preview leaves the original content
available and offers a retry.

The selected-file response includes a `plugin_preview` array of available sides.
An associated discussion attachment includes `plugin_preview: true`. These
fields are omitted when no plugin applies. The Workbench requests the renderer
revision and output when a person chooses to show a preview.

`GB2-X6RHMP` supplies the static HTML host contract. The Workbench displays
those documents in an isolated preview frame (`GB2-T6MTGV`).

### Registered image renderer host contract

The loopback host exposes the registry at `GET /api/v1/settings/renderer-registry`.
Its `choose` flag reports that the host can open a native file picker. On that
host, `POST /api/v1/settings/renderer-registry/choose` returns a draft
`{"path":"…"}` or `204` when cancelled. The selection leaves the registry
alone until a registration is submitted (`GB2-Z0J28R`).
`PUT /api/v1/settings/renderer-registration/{id}` accepts a renderer name and an
absolute executable path in `{"name":"Example","executable":"/path/to/renderer"}`.
Send `null` to remove the registration and its associations. `PUT
/api/v1/settings/renderer-association` accepts `{"file_type":".psd","renderer":"example"}`.
Set `renderer` to `null` to clear that association. The host matches a
case-insensitive final extension first, then a known MIME type, and uses one
registered executable. The legacy diagram configuration remains available.

`POST /api/v1/review/renderer-preview` accepts a `target`. A comparison target
has `kind: "comparison"`, the usual selected-file shape in `file`, and `side`
set to `before` or `after`. An attachment target has `kind: "attachment"` and
the usual discussion attachment selector in `attachment`. Sending the target
alone returns the renderer name and revision. Send the target again with that
`revision` to request the image. A changed source or executable association
returns `409`. A missing renderer or side returns `404`, oversized input
returns `413`, and unavailable or invalid renderer output returns `422`.

The registered executable receives one version-2 JSON request on stdin and
writes one JSON response on stdout. The host starts the executable in an empty
temporary directory. The executable runs with the host user's permissions.

```json
{
  "version": 2,
  "extension": "psd",
  "content_type": null,
  "source_base64": "AP8Q"
}
```

`extension` omits the leading dot. Either metadata field can be `null`. The
response uses the same version and either a rendered image or an unavailable
outcome.

```json
{
  "version": 2,
  "outcome": {
    "status": "rendered",
    "image": { "content_type": "image/svg+xml", "data_base64": "PHN2Zy8+" }
  }
}
```

For unsupported files, use `{"version":2,"outcome":{"status":"unavailable"}}`.
Each preview accepts up to 20 MiB of source bytes and 4 MiB of decoded image
bytes. The renderer gets ten seconds to respond, with at most 6 MiB on stdout.
PNG and WebP must match their signature. SVG must be UTF-8 with an SVG opening
element, optionally preceded by an XML declaration. The endpoint returns the
image as JSON fields `content_type` and `data_base64` for display in an image
element. The original comparison and attachment routes remain available.

### Static HTML renderer output

A client that can display an isolated static document can send `accept_html: true`
with its revision-bound request. The host passes that field on to the renderer.
The renderer can return a regular image or the following document outcome:

```json
{
  "version": 2,
  "outcome": {
    "status": "rendered_html",
    "document": {
      "content_type": "text/html",
      "data_base64": "PHA+UmVwb3J0PC9wPg=="
    }
  }
}
```

The host parses the UTF-8 document and keeps static markup for text, lists,
tables, and embedded PNG, JPEG, or WebP images. It removes script, form,
navigation and remote resource markup and applies its own document styles.
Both decoded input and sanitized document have a 4 MiB limit. The host rejects
input with more than 16,384 entity markers (`&`) before parsing. The response
is JSON with `content_type: "text/html"` and the sanitized `data_base64`.
The Workbench displays the document in a frame with no sandbox exceptions.
The original file view remains available beneath the preview.
Requests without the HTML opt-in still receive images only and get `422` if a
renderer attempts to return a document.

## Shipped diagram rendering

Glassbox recognizes Graphviz (`.dot`, `.gv`), Mermaid (`.mmd`, `.mermaid`),
and PlantUML (`.puml`, `.plantuml`). They open as source comparisons. Render
Diagram opens the available sides in the image viewer when Glassbox has a
built-in or configured renderer. Show Diagram Source returns to the text diff. A failed
render keeps the text comparison open.

The thread inspector uses the same renderer for diagram attachments. Preview
shows the diagram and exposes its source. If the renderer is absent or fails,
the original UTF-8 source is shown directly. Diagram visuals use image
elements with opaque data URLs. The app does not insert renderer markup
into the workbench document.

### Plugins settings

**Settings → Plugins** lists installed renderer executables and explicit file
type associations (`GB2-EP9QE5`, `GB2-PV6GH4`). Use **Install Plugin…** to add a
named renderer from an absolute path. The desktop picker fills the draft path.
Use **Associate File Type…** to choose the renderer for an exact extension or
MIME type. Open an association to replace its renderer or clear it.

An existing diagram adapter appears as **Legacy Diagram Renderer**. Open it to
edit its saved executable and tool paths (`GB2-8YY3TM`, `GB2-HY9XHM`). Changes
apply on commit. In the desktop app, its **Choose…** button opens the native
picker and saves the selection. Automatically detected tool paths appear as
placeholders. A path explicitly set by the host's environment is read-only.

The host reports diagram readiness at `GET /api/v1/settings/renderers`.
**Check Again** refreshes detected tools. The legacy endpoints are
`PUT /api/v1/settings/plugins/{key}` to save or clear a path and
`POST /api/v1/settings/plugins/{key}/choose` to select and save a path on a
desktop host. The supported keys are `renderer`, `graphviz`, `mermaid`, `java`,
and `plantuml_jar`. The host checks file presence without running a tool.

### External renderer contract

Set `GLASSBOX_CONTENT_RENDERER` to the absolute path of a trusted executable
before starting the host, or edit the path for an existing legacy adapter. The executable runs with the host user's
permissions. The host sends one UTF-8 JSON object to stdin and closes stdin.
The executable writes a single reply to stdout and exits. Format IDs are
`graphviz`, `mermaid`, and `plantuml`.

```json
{ "version": 1, "format": "graphviz", "source": "digraph { a -> b }" }
```

```json
{
  "version": 1,
  "outcome": {
    "status": "rendered",
    "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"
  }
}
```

For an unsupported or failed input, reply with
`{"version":1,"outcome":{"status":"unavailable"}}`. The host bounds source
content to 1 MiB, the response to 4 MiB, and each rendering process to 10
seconds. A renderer that starts additional tools owns their cancellation and
cleanup.

The host invokes the renderer on request. Git comparisons send the selected
side contents from the comparison source. For an attachment, the host checks
the review, file, thread, and attachment identity before reading the content.

Run the real-host regression with
`cargo test --locked -p glassbox-server --test http renders_selected_diagrams_and_falls_back_for_attached_sources`.
The test compiles a renderer fixture and exercises all three formats and the
attachment fallback.

### Local adapter

Build the optional adapter with
`cargo build --locked -p glassbox-render-local`. Enter the resulting executable in
`target/debug` (`.exe` on Windows) as the **Renderer Path**, or point
`GLASSBOX_CONTENT_RENDERER` at it. The adapter checks explicit paths first, then known absolute installation
locations (`GB2-C1S8YM`). An empty or invalid explicit setting prevents
automatic lookup for that requirement. Discovery does not use the review
directory or search PATH. For Java it uses an absolute JAVA_HOME when one
is set. On macOS it
checks the standard Homebrew prefixes. On Linux it checks system binary
directories and the system PlantUML JAR locations. On Windows it checks
installed Graphviz and PlantUML locations under Program Files and the
per-user npm command location for Mermaid. Plugins distinguishes
automatically found tools from explicit paths, using the same checks as
rendering.

| Format   | Configuration                                                                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Graphviz | `GLASSBOX_GRAPHVIZ_EXECUTABLE` points to [Graphviz dot](https://graphviz.org/doc/info/command.html).                                                                          |
| Mermaid  | `GLASSBOX_MERMAID_EXECUTABLE` points to [Mermaid CLI](https://github.com/mermaid-js/mermaid-cli).                                                                             |
| PlantUML | `GLASSBOX_JAVA_EXECUTABLE` points to Java and `GLASSBOX_PLANTUML_JAR` points to the jar. The adapter starts PlantUML in its [SANDBOX profile](https://plantuml.com/security). |

The adapter runs each tool in a fresh temporary directory with a
seven-second deadline. It uses a process group on Unix and a job object
on Windows to clean up tools and their child processes on timeout.
Missing tools, failed commands, and oversized outputs leave source
available through the normal fallback. Configure tools from installations
you trust. Tool binaries and distribution are tracked separately from
the Glassbox adapter.

`cargo test --locked -p glassbox-render-local` exercises dispatch, bounds,
and failure handling. With the four tool paths configured, run
`cargo test --locked -p glassbox-render-local renders_real_tools -- --ignored`
to smoke test the installed engines.

The **Local diagram tools** workflow runs that smoke test on macOS, Linux,
and Windows with installed engines. The regular CI runs the adapter
fixtures on all three platforms.

### Built-in Graphviz evaluation

GB2-JQE7NC compared native Graphviz with two WebAssembly packages. A local
macOS run tested one synthetic DOT graph with a cluster, an HTML-style node
label, shaped nodes, and labeled directed edges. An XML parser confirmed that
all six labels appeared in each SVG. The layouts differed slightly.

| Candidate                       | Observed SVG                       | Packaging and license                                                                                                                                                                 |
| ------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native `dot` 12.2.1             | 2,432 bytes, view box 362.80 × 101 | Fits the adapter already used by comparisons and attachments. Requires platform-specific executables, runtime libraries, Graphviz notices, and installed-package smoke tests.         |
| `@viz-js/viz` 3.31.0            | 2,557 bytes, view box 371 × 101    | The ESM entry is 1,188,719 bytes and bundles Graphviz 16.1.0. The JavaScript wrapper declares MIT. Review included component provenance and Graphviz's license before redistribution. |
| `@hpcc-js/wasm-graphviz` 1.32.0 | 2,545 bytes, view box 371 × 101    | The ESM entry is 830,549 bytes and bundles Graphviz 16.1.0. The wrapper declares Apache-2.0. The tarball includes third-party notices for Graphviz and its dependencies.              |

The test used `dot -Tsvg`, Viz.js `renderString(source, { format: 'svg' })`,
and HPCC `Graphviz.load()` followed by `dot(source)`. It covered ordinary
directed DOT and SVG output. It did not check font parity, image-bearing
graphs, other layout engines, or installed Glassbox packages.

The maintainer chose the browser Worker for the Workbench
(`GB2-E6WHK0`). The pinned HPCC package adds about 0.83 MB of source
JavaScript with its embedded WASM. Graphviz and Mermaid share the same
terminable Worker and source limits, and only the requested engine loads.
The Graphviz renderer supports the documented layout engines through DOT's
`layout` attribute, with `dot` as the default. It uses Graphviz's font metrics
and emits the requested text fonts into an opaque image. The packaged version
can lay out text, nodes, edges, and HTML-style labels offline. A graph that
references an external image or shape file remains readable as source.
Glassbox does not supply those files to the Worker.

Graphviz notices ship under `notices/graphviz/`. To use a native or custom
renderer, configure the trusted adapter as described above. Its explicit
paths retain priority. Signed installed-artifact checks remain in
`GB2-8DQGCY`.

- [Native Graphviz SVG support](https://graphviz.org/docs/outputs/svg/)
- [Graphviz license](https://graphviz.org/license/)
- [Viz.js API and Graphviz configuration](https://viz-js.com/api/)
- [HPCC Graphviz package](https://github.com/hpcc-systems/hpcc-js-wasm/tree/main/packages/graphviz)

### Built-in Mermaid evaluation

GB2-MR6SYM compared the official Mermaid JavaScript library with the Mermaid
CLI on macOS. The experiment used an ordinary flowchart with a labeled
decision and a sequence diagram showing a request and reply. An XML parser
verified SVG structure, a view box, and expected labels in all six outputs.

| Candidate                                 |     Flowchart | Sequence diagram | Distribution                                                                                                                  |
| ----------------------------------------- | ------------: | ---------------: | ----------------------------------------------------------------------------------------------------------------------------- |
| Mermaid 12.4.1 JavaScript API in Chromium |  34,472 bytes |     23,349 bytes | ES module and its local chunks, using the browser already hosting the Workbench.                                              |
| Mermaid 12.4.1 JavaScript API in WebKit   |  34,458 bytes |     23,349 bytes | Same module and chunks. The flowchart view box differed slightly between browsers.                                            |
| Mermaid CLI 12.2.0 with local Chromium    | 199,976 bytes |    190,102 bytes | A Node CLI with a Puppeteer peer dependency and a compatible Chromium installation. It fits the existing subprocess protocol. |

Both Mermaid packages declare MIT. The tested Puppeteer peer was 25.19.0
and declares Apache-2.0. Distribution must include notices for the selected
package and its bundled dependencies. The browser run served the modules
locally and blocked requests to other origins. All runs selected strict
security and disabled HTML labels. The outputs above are sample SVG sizes,
not estimates of release-download size.

The `GB2-PJDHH4` sandbox test rendered official Mermaid in an opaque frame.
A controlled 225 ms task delayed the parent’s 35 ms timer to at least
225 ms in Chromium and WebKit. The official library required a document
and could not render in a dedicated Worker. The maintainer selected Merman
instead, an independent implementation of Mermaid syntax.

### Built-in Mermaid rendering

The Workbench bundles Merman's render-only WASM and lazily loads it in a
dedicated module Worker. Both comparison sides and attachment previews
use the shared diagram Worker. The host still checks the selected file and expected
revision, or the review thread and attachment, before sending the UTF-8
source to the client. A nonempty explicit host adapter or Mermaid executable
setting takes precedence. For the external Mermaid executable, configure
the trusted local adapter as well.

The worker runs with the constrained resource profile and the resvg-safe
SVG pipeline. The host and Worker cap each source at 1 MiB, the client caps
each SVG at 4 MiB, and the Workbench terminates the job after ten seconds
or when the user leaves the preview. Mermaid syntax the built-in renderer
cannot handle remains readable as source. Images use the existing opaque
SVG URL and cannot execute the markup in the Workbench document. The
Worker and its WASM load from the local app with no CDN. The built asset
bundle includes the dependency license and notices under `notices/merman/`.
Clean-install verification from signed distribution artifacts is tracked in
`GB2-8DQGCY`.

- [Merman Web and Worker integration](https://github.com/Latias94/merman/blob/main/platforms/web/README.md)
- [Mermaid browser API and strict mode](https://mermaid.js.org/config/usage.html)
- [Mermaid CLI and Chromium usage](https://github.com/mermaid-js/mermaid-cli)
