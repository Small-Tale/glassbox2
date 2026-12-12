# Grouped Symbol Outline batch benchmark — 2026-12-12

GB2-7NHBMA measured committed TypeScript reads on local macOS with Apple Git
2.54.0. A disposable Git repository contained 120 TypeScript files with
one small declaration each. Each figure is the median of seven runs.

| Requested files | One Git process per blob | One Git process for the blobs | New HTTP outline batch |
| --- | ---: | ---: | ---: |
| 6 | 222.5 ms | 40.0 ms | 38.3 ms |
| 48 | 1,953.6 ms | 44.0 ms | 48.1 ms |
| 120 | 4,069.9 ms | 45.9 ms | 64.4 ms |

The Git-only columns come from the earlier source-read baseline. The HTTP
column measures a request and response through the real local host. It includes
loading the 120-file comparison roster, reading the requested blobs, parsing,
and serializing and decoding the response. Every returned declaration was
checked. The measurements are from separate runs, so they establish the
relative scaling rather than an end-to-end speedup of the current Workbench.
Rendering the grouped outline and revealing unrendered cards are owned by
GB2-5WBQE7.
