# ⚡ TechieQA API Studio

A **local-first API client** — everything Postman gives you for day-to-day API testing, running entirely on your machine. Collections, environments, assertions and history live in your **browser's localStorage**; the tiny Node server only proxies requests so CORS never gets in your way. No accounts, no cloud sync, no telemetry.

## Quick start — standalone executables (no Node.js needed)

Grab the binary for your platform from `dist/` (or the platform zip), run it, and your browser opens automatically:

| Platform | File | How to run |
|---|---|---|
| Windows | `techieqa-api-studio-win-x64.exe` | Double-click (if SmartScreen warns: *More info → Run anyway*) |
| macOS (Apple Silicon) | `techieqa-api-studio-macos-arm64` | First time: `chmod +x <file> && codesign --sign - <file>`, then `./<file>` (or right-click → Open to pass Gatekeeper) |
| macOS (Intel) | `techieqa-api-studio-macos-x64` | `chmod +x <file>` then `./<file>` (right-click → Open the first time) |
| Linux | `techieqa-api-studio-linux-x64` | `chmod +x <file>` then `./<file>` |

The app starts on **http://localhost:4700** (auto-hops to the next port if busy). Keep the terminal/console window open while you work; Ctrl+C quits. Set `PORT=5000` to pick a port, `NO_OPEN=1` to skip auto-opening the browser.

> The one-line `codesign --sign -` on Apple Silicon is required because these binaries were cross-built on Linux; building on a Mac with `npm run package:mac` signs them automatically.

### Building the executables yourself

```bash
npm install
npm run package          # all 4 targets → dist/
npm run package:win      # or per-platform
npm run package:mac
npm run package:linux
```

Uses [@yao-pkg/pkg] to bundle Node 22 + the server + the UI into a single file per platform. Cross-building works from any OS.

## Quick start — from source

```bash
npm install
npm start
```

Open **http://localhost:4700** — a sample collection (JSONPlaceholder) with working assertions and a mock-data POST is preloaded so you can hit **Send** immediately.

> Requires Node.js 18+ (uses the built-in `fetch`). Change the port with `PORT=5000 npm start`.

## What's inside

| Area | What you get |
|---|---|
| **Manual validation** | Method/URL bar, query params, headers, JSON / raw / form / **multipart (file upload)** bodies, auth (Bearer, Basic, API key), pretty + raw response view, cURL export (`-F` for multipart), Ctrl/Cmd+Enter to send |
| **Assertions (no-code)** | Status, response time, header, body text, and JSON-path checks (`data[0].id exists`, `total greaterThan 10`, `items lengthEquals 5`…) evaluated on every Send |
| **Request scripting** | **Pre-request** scripts mutate the outgoing request (`request.setHeader()`, `request.body`, `vars.set()` for per-run `{{variables}}`, `mock.*` generators) and **post-response** scripts assert & chain (`test()`, `response.json()`, `env.set()`). Both run in the GUI, Runner and CLI |
| **Auto-mock empty fields** | Empty (`""`/`null`) JSON body parameters are detected live in the Body tab and filled at send time with values inferred from the field name (`email` → mock email, `amount` → number, `createdAt` → ISO date…), with a visible nudge to replace them with real data. Toggle per request, fill manually with one click, or control from a pre-request script (`request.autoMock()` / `request.autoMockEmpty = false`) |
| **Automation** | Collection Runner: N iterations, delay, stop-on-failure, live log, pass/fail summary, exportable JSON report |
| **Performance** | Iterations × concurrency worker pool, min/avg/p50/p90/p95/p99/max, error rate, req/sec, latency + histogram charts |
| **Mock data** | `{{$randomEmail}}`, `{{$uuid}}`, `{{$randomName}}`… usable anywhere in a request, plus a dataset generator (design a schema → generate up to 1000 rows → copy/download JSON) |
| **File uploads** | Multipart form-data editor: mix text and file fields; files persist base64 inside the request (localStorage + workspace exports), so uploads work in the Runner, Performance view **and the CLI**; `Content-Type` boundary handled automatically; CLI file fields can also reference disk paths (`"path": "./data.png"`) to keep exports small |
| **Swagger import** | Paste an OpenAPI/Swagger **JSON** link (e.g. `https://petstore3.swagger.io/api/v3/openapi.json`) or raw JSON — one request per operation, `{{baseUrl}}` collection variable, path params become `{{variables}}`, example bodies from schemas, `multipart/form-data` operations (and Swagger 2 `formData`) become ready file-upload requests, default `status < 400` assertion |
| **gRPC** | Paste or upload a `.proto`, parse it to discover services & methods, get an auto-generated sample message (nested types included), then invoke **unary** and **server-streaming** calls with metadata, TLS/insecure toggles and timeouts. Save calls for reuse. Client/bidi streaming and multi-file proto imports aren't supported yet |
| **WebSocket** | Connect to `ws://`/`wss://` endpoints through the local bridge (so **custom headers** and subprotocols work — plain browsers can't do that), send frames with `{{vars}}`/`{{$mock}}` resolution, ping, and watch a live in/out message log. Save endpoints for reuse |
| **Folders** | Organize requests into folders inside a collection (create/rename/delete from the sidebar, move requests from the editor). The Runner and CLI can target a whole collection **or a single folder** with configurable iterations (`--folder "Auth"`) |
| **Environments** | Dev/Staging/Prod variable sets + always-on Globals + per-collection variables, switchable from the top bar; unresolved `{{vars}}` are flagged before you send |
| **Themes** | Dark and light themes — toggle from the top bar (☀️/🌙); follows your OS preference on first run; charts recolor to match |
| **Access protection** | Set `STUDIO_USER` + `STUDIO_PASS` env vars to require login (HTTP Basic + a signed cookie for the WebSocket bridge). **Required for any public deployment** — see [DEPLOY.md](DEPLOY.md) for Hostinger instructions |
| **History** | Last 60 sends, one click to reload |
| **Backup** | Export/Import the whole workspace as a JSON file |

## Variable resolution order

`{{name}}` resolves through: **dynamic `{{$…}}` mocks → per-run `vars.set()` locals → active environment → globals → collection variables** (the CLI's `--var` overrides sit just below locals). Unresolved variables stay visible and are warned about under the URL bar.

## CLI runner — collections in CI/CD

The same binary (or `node server.js`) doubles as a headless runner. Export your workspace from the GUI (top bar → **Export**), commit it to your repo, and gate your pipeline on it:

```bash
api-studio run workspace.json --env Staging --report-junit results.xml
```

Assertions, test scripts and `env.set()` chaining behave exactly as in the GUI. **Exit code 0** when everything passes, **1** on any failure — so the pipeline step fails naturally.

```
-c, --collection <name>   Run only this collection (repeatable; default: all)
-f, --folder <name>       Run only this folder within the selected collection(s)
-e, --env <name>          Environment to activate
-v, --var key=value       Override/add a variable (repeatable, highest priority — perfect for CI secrets)
-n, --iterations <n>      Repeat each collection n times
-d, --delay <ms>          Delay between requests
    --bail                Stop on first failure
    --report-junit <file> JUnit XML (GitLab CI, Jenkins, GitHub Actions)
    --report-json <file>  Full machine-readable report
    --report-html <file>  Self-contained dark-themed HTML report
    --list                Show collections & environments in the file
-k, --insecure            Skip TLS verification
```

### GitLab CI

```yaml
api-tests:
  image: node:22-alpine
  script:
    - npm ci
    - node server.js run workspace.json --env Staging -v apiKey=$API_KEY --report-junit results.xml
  artifacts:
    when: always
    reports:
      junit: results.xml
```

### GitHub Actions

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm ci
- run: node server.js run workspace.json --env Staging -v apiKey=${{ secrets.API_KEY }} --report-junit results.xml
- uses: dorny/test-reporter@v1
  if: always()
  with: { name: API tests, path: results.xml, reporter: java-junit }
```

Or skip Node entirely in CI — drop the Linux executable into your repo/image and call `./techieqa-api-studio-linux-x64 run workspace.json …`.

## Project layout

```
server.js            Entry: GUI server, /relay proxy, WebSocket bridge, gRPC endpoints; dispatches to the CLI
cli.js               Headless runner: console output + JUnit/JSON/HTML reports
public/
  index.html         App shell (5 views: Requests, Runner, Performance, Mock Data, Environments)
  css/app.css        Design system
  js/mock.js         Dynamic variables + dataset generator
  js/store.js        State model + localStorage persistence + variable resolution
  js/engine.js       Request building, assertions, script sandbox, runner, perf, Swagger import
  js/app.js          UI controller
```

## Notes

- The proxy forwards requests server-side, so any API reachable from your machine works — no CORS extensions needed.
- Performance runs re-resolve mock variables per iteration, so each payload is unique. Only load-test systems you own.
- YAML specs aren't parsed — most APIs also expose `/swagger.json` or `/openapi.json`; use that URL.
- localStorage caps around 5 MB per origin; use Export for long-term backups.

---
Built for QA engineers who want their API workbench fast, offline, and theirs. 🧪
