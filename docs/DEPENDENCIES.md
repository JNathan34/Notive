# Dependency record

Snapshot reviewed on 12 December 2026. Direct npm versions and declared licences below are drawn from the registry and the [lockfile](../package-lock.json). They describe this snapshot. For a later build repeat the release checks rather than assuming these versions are still current.

Use a maintained Node 26 release with npm. The repository uses [Node's built-in TypeScript support](https://nodejs.org/api/typescript.html), [SQLite](https://nodejs.org/api/sqlite.html) and [crypto](https://nodejs.org/api/crypto.html). Shared and server modules use explicit TypeScript extensions and erasable types. The web app uses [React](https://react.dev/versions), [Vite](https://vite.dev/guide/), [CodeMirror](https://codemirror.net/docs/), [Dexie](https://dexie.org/docs/), [Marked](https://marked.js.org/), [DOMPurify](https://github.com/cure53/DOMPurify), [Fastify](https://fastify.dev/docs/latest/) for the server and the [official MCP SDK](https://ts.sdk.modelcontextprotocol.io/v2/). The UI uses semantic controls and authored CSS to minimize runtime dependencies. Vite and TypeScript native bindings must be installed for the actual build architecture.

| Package                                                                                                  | Pinned version | Declared licence        | Use         |
| -------------------------------------------------------------------------------------------------------- | -------------- | ----------------------- | ----------- |
| [@codemirror/autocomplete](https://www.npmjs.com/package/@codemirror/autocomplete/v/6.20.4)              | 6.20.4         | MIT                     | Application |
| [@codemirror/commands](https://www.npmjs.com/package/@codemirror/commands/v/6.11.2)                      | 6.11.2         | MIT                     | Application |
| [@codemirror/lang-css](https://www.npmjs.com/package/@codemirror/lang-css/v/6.3.1)                       | 6.3.1          | MIT                     | Application |
| [@codemirror/lang-html](https://www.npmjs.com/package/@codemirror/lang-html/v/6.4.12)                    | 6.4.12         | MIT                     | Application |
| [@codemirror/lang-javascript](https://www.npmjs.com/package/@codemirror/lang-javascript/v/6.2.5)         | 6.2.5          | MIT                     | Application |
| [@codemirror/lang-json](https://www.npmjs.com/package/@codemirror/lang-json/v/6.0.2)                     | 6.0.2          | MIT                     | Application |
| [@codemirror/lang-markdown](https://www.npmjs.com/package/@codemirror/lang-markdown/v/6.5.3)             | 6.5.3          | MIT                     | Application |
| [@codemirror/lang-python](https://www.npmjs.com/package/@codemirror/lang-python/v/6.2.1)                 | 6.2.1          | MIT                     | Application |
| [@codemirror/lang-yaml](https://www.npmjs.com/package/@codemirror/lang-yaml/v/6.1.3)                     | 6.1.3          | MIT                     | Application |
| [@codemirror/language](https://www.npmjs.com/package/@codemirror/language/v/6.13.1)                      | 6.13.1         | MIT                     | Application |
| [@codemirror/state](https://www.npmjs.com/package/@codemirror/state/v/6.7.6)                             | 6.7.6          | MIT                     | Application |
| [@codemirror/view](https://www.npmjs.com/package/@codemirror/view/v/6.44.3)                              | 6.44.3         | MIT                     | Application |
| [@fastify/cookie](https://www.npmjs.com/package/@fastify/cookie/v/11.1.5)                                | 11.1.5         | MIT                     | Application |
| [@fastify/helmet](https://www.npmjs.com/package/@fastify/helmet/v/13.2.1)                                | 13.2.1         | MIT                     | Application |
| [@fastify/rate-limit](https://www.npmjs.com/package/@fastify/rate-limit/v/11.3.0)                        | 11.3.0         | MIT                     | Application |
| [@fastify/static](https://www.npmjs.com/package/@fastify/static/v/11.0.0)                                | 11.0.0         | MIT                     | Application |
| [@fontsource-variable/inter](https://www.npmjs.com/package/@fontsource-variable/inter/v/5.3.1)           | 5.3.1          | OFL-1.1                 | Application |
| [@fontsource-variable/newsreader](https://www.npmjs.com/package/@fontsource-variable/newsreader/v/5.3.1) | 5.3.1          | OFL-1.1                 | Application |
| [@lezer/highlight](https://www.npmjs.com/package/@lezer/highlight/v/1.2.5)                               | 1.2.5          | MIT                     | Application |
| [@lezer/markdown](https://www.npmjs.com/package/@lezer/markdown/v/1.8.3)                                 | 1.8.3          | MIT                     | Application |
| [@modelcontextprotocol/node](https://www.npmjs.com/package/@modelcontextprotocol/node/v/2.1.2)           | 2.1.2          | Apache-2.0              | Application |
| [@modelcontextprotocol/server](https://www.npmjs.com/package/@modelcontextprotocol/server/v/2.5.0)       | 2.5.0          | Apache-2.0              | Application |
| [@zip.js/zip.js](https://www.npmjs.com/package/@zip.js/zip.js/v/2.25.1)                                  | 2.25.1         | BSD-3-Clause            | Application |
| [beautiful-mermaid](https://www.npmjs.com/package/beautiful-mermaid/v/1.1.3)                             | 1.1.3          | MIT                     | Application |
| [d3-force](https://www.npmjs.com/package/d3-force/v/3.0.1)                                               | 3.0.1          | ISC                     | Application |
| [dexie](https://www.npmjs.com/package/dexie/v/4.4.7)                                                     | 4.4.7          | Apache-2.0              | Application |
| [diff](https://www.npmjs.com/package/diff/v/9.0.0)                                                       | 9.0.0          | BSD-3-Clause            | Application |
| [dompurify](https://www.npmjs.com/package/dompurify/v/3.5.1)                                             | 3.5.1          | (MPL-2.0 OR Apache-2.0) | Application |
| [fastify](https://www.npmjs.com/package/fastify/v/5.12.9)                                                | 5.12.9         | MIT                     | Application |
| [jose](https://www.npmjs.com/package/jose/v/6.3.1)                                                       | 6.3.1          | MIT                     | Application |
| [katex](https://www.npmjs.com/package/katex/v/0.19.1)                                                    | 0.19.1         | MIT                     | Application |
| [lucide-react](https://www.npmjs.com/package/lucide-react/v/1.91.0)                                      | 1.91.0         | ISC                     | Application |
| [marked](https://www.npmjs.com/package/marked/v/18.4.1)                                                  | 18.4.1         | MIT                     | Application |
| [marked-footnote](https://www.npmjs.com/package/marked-footnote/v/1.4.0)                                 | 1.4.0          | MIT                     | Application |
| [node-diff3](https://www.npmjs.com/package/node-diff3/v/4.0.0)                                           | 4.0.0          | MIT                     | Application |
| [oauth4webapi](https://www.npmjs.com/package/oauth4webapi/v/3.8.9)                                       | 3.8.9          | MIT                     | Application |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438)                                         | 6.5.438        | Apache-2.0              | Application |
| [react](https://www.npmjs.com/package/react/v/19.3.1)                                                    | 19.3.1         | MIT                     | Application |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1)                                            | 19.3.1         | MIT                     | Application |
| [yaml](https://www.npmjs.com/package/yaml/v/2.9.1)                                                       | 2.9.1          | ISC                     | Application |
| [zod](https://www.npmjs.com/package/zod/v/4.6.7)                                                         | 4.6.7          | MIT                     | Application |
| [@modelcontextprotocol/client](https://www.npmjs.com/package/@modelcontextprotocol/client/v/2.5.0)       | 2.5.0          | Apache-2.0              | Development |
| [@playwright/test](https://www.npmjs.com/package/@playwright/test/v/1.66.0)                              | 1.66.0         | Apache-2.0              | Development |
| [@types/d3-force](https://www.npmjs.com/package/@types/d3-force/v/3.0.10)                                | 3.0.10         | MIT                     | Development |
| [@types/node](https://www.npmjs.com/package/@types/node/v/26.6.12)                                       | 26.6.12        | MIT                     | Development |
| [@types/react](https://www.npmjs.com/package/@types/react/v/19.3.3)                                      | 19.3.3         | MIT                     | Development |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom/v/19.3.0)                              | 19.3.0         | MIT                     | Development |
| [axe-core](https://www.npmjs.com/package/axe-core/v/4.14.1)                                              | 4.14.1         | MPL-2.0                 | Development |
| [fake-indexeddb](https://www.npmjs.com/package/fake-indexeddb/v/6.2.9)                                   | 6.2.9          | Apache-2.0              | Development |
| [prettier](https://www.npmjs.com/package/prettier/v/3.10.2)                                              | 3.10.2         | MIT                     | Development |
| [typescript](https://www.npmjs.com/package/typescript/v/7.0.2)                                           | 7.0.2          | Apache-2.0              | Development |
| [vite](https://www.npmjs.com/package/vite/v/8.4.2)                                                       | 8.4.2          | MIT                     | Development |
| [vitest](https://www.npmjs.com/package/vitest/v/5.1.2)                                                   | 5.1.2          | MIT                     | Development |

## Packaging review

- The dependency tree includes [elkjs](https://github.com/kieler/elkjs) through [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid). Review the [EPL 2.0](https://www.eclipse.org/legal/epl-2.0/) notice and source availability requirements for the exact port and upstream layout code in any distributed build. Check the KaTeX fonts, variable font OFL notices, icon attribution and the terms of transitive components. Registry metadata alone is insufficient.
- Rust and platform dependencies have independent terms. Review [the desktop manifest](../apps/desktop/src-tauri/Cargo.toml), [Tauri](https://github.com/tauri-apps/tauri), the OS webview and all resolved Cargo dependencies on the build host. Direct pins exist but the first reviewed Cargo.lock and transitive licence report remain outstanding.
- Recreate the npm dependency tree on each target. Run `npm ci --ignore-scripts`, `npm ls --all`, `npm audit` and applicable Cargo checks. Collect a versioned inventory with `npm sbom --sbom-format cyclonedx` and review bundled notices, source offers, the selected base image and licence compatibility before publication. The registry advisory query could not be completed in the staging browser. No clean vulnerability report is claimed.
- Keep packages private until the [licence decision](LICENSE-OPTIONS.md). Bundle appropriate notices and source access with any approved release. The portable evaluation build includes a separate third-party notice file.
