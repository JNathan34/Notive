# Dependency record

The original 12 December 2026 snapshot below lists direct dependencies from the registry and [lockfile](../package-lock.json). The 19 December build added SimpleWebAuthn to the [Workers dependencies](../cloudflare/package-lock.json). That day a local check submitted only public package names and versions to npm’s bulk advisory service. It returned no matches for the four lockfiles. The 20 December build retained the exact four lockfile hashes. Its regenerated inventories cover 213 installed workspace dependencies, two desktop build packages, 96 mobile packages and 107 Worker dependencies. Recheck before distributing.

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

## Separate builds

| Component                                                                                            | Direct pins                                                                                                                                                                                                   | What to check                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Cloudflare lock](../cloudflare/package-lock.json)                                                   | @simplewebauthn/server 14.2.1, cookie 2.0.2, @types/node 26.6.12, Miniflare 5.20261208.1, Wrangler 4.173.1                                                                                                    | MIT for the first four. Wrangler declares MIT OR Apache-2.0. Check local workerd 1.20261208.1 against every staged configuration.                          |
| [Mobile lock](../mobile/package-lock.json)                                                           | Capacitor Android, core, CLI and retained iOS package 9.2.0, @xmldom/xmldom 0.9.12, plist 3.1.1, xcode 4.0.0                                                                                                  | MIT except xcode (Apache-2.0). The [Android build](MOBILE.md) uses JDK 25 and a checksum-pinned Gradle wrapper. Only Android is in scope for verification. |
| [Desktop CLI lock](../apps/desktop/tools/package-lock.json)                                          | @tauri-apps/cli 2.13.0                                                                                                                                                                                        | Apache-2.0 OR MIT. See [Windows builds](../apps/desktop/BUILD.md) for toolchain packages, the WebView2 loader and NSIS checks.                             |
| [Rust manifest](../apps/desktop/src-tauri/Cargo.toml) · [lock](../apps/desktop/src-tauri/Cargo.lock) | Tauri 2.13.0, tauri-build 2.8.0, tauri-plugin-dialog 2.9.0, cap-std 4.0.3, serde 1.0.230, sha2 0.11.3, unicode-normalization 0.1.26, keyring-core and windows-native-keyring-store 1.1.0, windows-sys 0.101.0 | Use the target-specific graph. Private Windows review builds include RUST-DEPENDENCIES.csv, third-party licence texts and standard library notices.        |

## Reproduce the dependency review

Use a clean review directory with Node 26 and no private registry credentials. Inspect changes to package scripts and lockfile sources before installation. The following POSIX example writes versioned CycloneDX inventory files outside the source tree. npm audit queries the configured registry. Keep inventories internal and review paths and identifiers before sharing.

```sh
set -eu
report=$(mktemp -d)
for dir in . cloudflare mobile apps/desktop/tools; do
  name=$(basename "$dir")
  [ "$dir" != . ] || name=workspace
  npm --prefix "$dir" ci --ignore-scripts --no-fund --no-audit
  npm --prefix "$dir" ls --all > "$report/$name-tree.txt"
  npm --prefix "$dir" audit --audit-level=high
  npm --prefix "$dir" sbom --sbom-format cyclonedx > "$report/$name-0.1.0.cdx.json"
done
```

On 20 December the root, Cloudflare, mobile and desktop CLI locks contained 254, 163, 96 and 12 integrity-bearing registry records respectively. The advisory result above is dated 19 December. The root registry URLs and integrity strings were compared with upstream records. [Progress](../PROGRESS.md) records the dated checks. Advisory reports can change independently of the lockfile. The Windows Cargo audit found no known vulnerability and flagged an [unmaintained chrono dependency](https://rustsec.org/advisories/RUSTSEC-2026-0543) outside the compiled Windows graph. Repeat the [target-specific checks](../apps/desktop/BUILD.md#checks-and-acceptance) after changing targets or dependencies.

## Packaging review

- The dependency tree includes [elkjs](https://github.com/kieler/elkjs) through [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid). Review the [EPL 2.0](https://www.eclipse.org/legal/epl-2.0/) notice and source availability requirements for the exact port and upstream layout code in any distributed build. Check the KaTeX fonts, variable font OFL notices, icon attribution and the terms of transitive components. Registry metadata alone is insufficient.
- The [notice builder](../scripts/notices.ts) collects licence texts for the app. The Windows review package also pins the hashes of its separate notice files. Check Rust, Android, runtime, installer, font and system webview terms on each target. A change in the target or transitive graph requires a fresh inventory.
- Inspect the selected base images and scan the actual runtime images before distribution. Keep a record of advisories, mitigations and acceptance decisions. The [licence decision](LICENSE-OPTIONS.md) remains with the owner. No release or source licence is granted by these notices.
