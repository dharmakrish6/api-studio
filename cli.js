/**
 * TechieQA API Studio — headless CLI runner
 *
 *   api-studio run <workspace.json> [options]
 *
 * Runs collections from a workspace export (top bar → Export in the GUI)
 * using the exact same engine as the UI: assertions, test scripts and
 * env.set() chaining all work. Exit code 0 = all green, 1 = failures.
 */
'use strict';
const fs = require('fs');
const path = require('path');

/* ---------- tiny arg parser ---------- */
function parseArgs(args) {
  const o = {
    file: null, collections: [], folder: null, env: null, vars: {},
    iterations: 1, delay: 0, stopOnFailure: false, timeout: 120000,
    junit: null, json: null, html: null, list: false, insecure: false, help: false
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = () => { i++; return args[i]; };
    switch (a) {
      case '--collection': case '-c': o.collections.push(next()); break;
      case '--env': case '-e': o.env = next(); break;
      case '--folder': case '-f': o.folder = next(); break;
      case '--var': case '-v': {
        const kv = next() || '';
        const eq = kv.indexOf('=');
        if (eq === -1) throw new Error(`--var expects key=value, got "${kv}"`);
        o.vars[kv.slice(0, eq)] = kv.slice(eq + 1);
        break;
      }
      case '--iterations': case '-n': o.iterations = Math.max(1, Number(next()) || 1); break;
      case '--delay': case '-d': o.delay = Math.max(0, Number(next()) || 0); break;
      case '--timeout': o.timeout = Math.max(1000, Number(next()) || 120000); break;
      case '--stop-on-failure': case '--bail': o.stopOnFailure = true; break;
      case '--report-junit': o.junit = next(); break;
      case '--report-json': o.json = next(); break;
      case '--report-html': o.html = next(); break;
      case '--list': o.list = true; break;
      case '--insecure': case '-k': o.insecure = true; break;
      case '--help': case '-h': o.help = true; break;
      default:
        if (a.startsWith('-')) throw new Error(`Unknown option: ${a} (see --help)`);
        if (o.file) throw new Error(`Unexpected argument: ${a}`);
        o.file = a;
    }
  }
  return o;
}

const USAGE = `
  TechieQA API Studio — CLI runner

  Usage:
    api-studio run <workspace.json> [options]

  The workspace file is an Export from the GUI (top bar -> Export).

  Options:
    -c, --collection <name>   Run only this collection (repeatable; default: all)
    -f, --folder <name>       Run only this folder within the selected collection(s)
    -e, --env <name>          Environment to activate (name or id from the file)
    -v, --var key=value       Override/add a variable (repeatable, highest priority)
    -n, --iterations <n>      Run each collection n times (default 1)
    -d, --delay <ms>          Delay between requests (default 0)
        --timeout <ms>        Per-request timeout (default 120000)
        --bail                Stop on first failed request (alias --stop-on-failure)
        --report-junit <file> Write JUnit XML (for GitLab CI / Jenkins / GitHub Actions)
        --report-json <file>  Write the full run report as JSON
        --report-html <file>  Write a self-contained HTML report
        --list                List collections & environments in the file, then exit
    -k, --insecure            Skip TLS certificate verification
    -h, --help                Show this help

  Exit code: 0 when every assertion passes, 1 otherwise.

  Examples:
    api-studio run workspace.json --env Staging --report-junit results.xml
    api-studio run workspace.json -c "Allgo Appstore" -n 3 --bail
    api-studio run workspace.json -e Dev -v apiKey=\${API_KEY} --report-html report.html
`;

/* ---------- colors (disabled when not a TTY, e.g. CI logs that dislike ANSI) ---------- */
const tty = process.stdout.isTTY;
const paint = c => s => tty ? `\x1b[${c}m${s}\x1b[0m` : String(s);
const green = paint(32), red = paint(31), yellow = paint(33), dim = paint(90), bold = paint(1), cyan = paint(36);

/* ---------- Store shim: same resolution rules as the browser store ---------- */
function makeStoreShim(workspace, envName, overrides, Mock) {
  let env = null;
  if (envName) {
    env = (workspace.environments || []).find(e => e.name === envName || e.id === envName);
    if (!env) throw new Error(`Environment "${envName}" not found. Available: ${(workspace.environments || []).map(e => e.name).join(', ') || '(none)'}`);
    env = { ...env, vars: { ...env.vars } }; // copy so env.set() in scripts doesn't touch the file
  } else {
    env = { id: '_cli', name: '(cli)', vars: {} }; // scripts can still env.set()
  }
  const globals = { ...(workspace.globals || {}) };
  const state = { globals, environments: workspace.environments || [], collections: workspace.collections || [] };

  function resolveVars(text, collection, locals) {
    if (typeof text !== 'string' || !text.includes('{{')) return text;
    return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, name) => {
      if (name.startsWith('$')) {
        const gen = Mock.dynamics[name];
        return gen ? gen() : m;
      }
      if (locals && name in locals) return locals[name];              // pre-request vars.set
      if (name in overrides) return overrides[name];                  // --var wins over stored scopes
      if (env && name in env.vars) return env.vars[name];
      if (name in globals) return globals[name];
      if (collection && collection.variables && name in collection.variables) return collection.variables[name];
      return m;
    });
  }

  return { state, activeEnv: () => env, save: () => {}, resolveVars, unresolvedVars: () => [] };
}

/* ---------- report writers ---------- */
const xesc = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

function toJUnit(reports) {
  const suites = reports.map(rep => {
    const cases = [];
    for (const r of rep.results) {
      const cls = xesc(rep.collection);
      const prefix = rep.iterations > 1 ? `[iter ${r.iteration}] ` : '';
      if (r.error) {
        cases.push(`    <testcase classname="${cls}" name="${xesc(prefix + r.name)} :: request" time="${(r.time / 1000).toFixed(3)}">\n` +
          `      <error message="${xesc(r.error)}"/>\n    </testcase>`);
        continue;
      }
      if (!r.tests.length) {
        cases.push(`    <testcase classname="${cls}" name="${xesc(prefix + r.name)} :: request completed (${r.status})" time="${(r.time / 1000).toFixed(3)}"/>`);
        continue;
      }
      for (const t of r.tests) {
        cases.push(t.pass
          ? `    <testcase classname="${cls}" name="${xesc(prefix + r.name)} :: ${xesc(t.name)}" time="${(r.time / 1000).toFixed(3)}"/>`
          : `    <testcase classname="${cls}" name="${xesc(prefix + r.name)} :: ${xesc(t.name)}" time="${(r.time / 1000).toFixed(3)}">\n` +
            `      <failure message="${xesc('got: ' + (t.actual || 'assertion failed'))}"/>\n    </testcase>`);
      }
    }
    const tests = rep.results.reduce((s, r) => s + Math.max(1, r.tests.length), 0);
    return `  <testsuite name="${xesc(rep.collection)}" tests="${tests}" failures="${rep.totals.failed}" errors="${rep.totals.errors}" time="${(rep.totals.timeMs / 1000).toFixed(3)}" timestamp="${xesc(rep.startedAt)}">\n${cases.join('\n')}\n  </testsuite>`;
  });
  const T = sum(reports);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="TechieQA API Studio" tests="${T.tests}" failures="${T.failed}" errors="${T.errors}" time="${(T.timeMs / 1000).toFixed(3)}">\n${suites.join('\n')}\n</testsuites>\n`;
}

function sum(reports) {
  return reports.reduce((a, r) => ({
    tests: a.tests + r.results.reduce((s, x) => s + Math.max(1, x.tests.length), 0),
    requests: a.requests + r.totals.requests,
    passed: a.passed + r.totals.passed,
    failed: a.failed + r.totals.failed,
    errors: a.errors + r.totals.errors,
    timeMs: a.timeMs + r.totals.timeMs
  }), { tests: 0, requests: 0, passed: 0, failed: 0, errors: 0, timeMs: 0 });
}

function toHtml(reports, meta) {
  const T = sum(reports);
  const ok = !T.failed && !T.errors;
  const rows = reports.flatMap(rep => rep.results.map(r => {
    const good = !r.error && r.failed === 0;
    const details = r.error
      ? `<div class="t fail">✘ ${xesc(r.error)}</div>`
      : r.tests.map(t => `<div class="t ${t.pass ? 'pass' : 'fail'}">${t.pass ? '✔' : '✘'} ${xesc(t.name)}${t.pass ? '' : ` — got: ${xesc(t.actual)}`}</div>`).join('');
    return `<tr class="${good ? '' : 'bad'}"><td>${xesc(rep.collection)}</td><td>#${r.iteration}</td><td><span class="m">${xesc(r.method)}</span> ${xesc(r.name)}</td><td>${r.status ?? '—'}</td><td>${Math.round(r.time)} ms</td><td>${r.error ? 'ERROR' : `${r.passed}/${r.passed + r.failed}`}</td><td>${details}</td></tr>`;
  })).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>API Studio run report</title><style>
  body{font:14px/1.5 system-ui,sans-serif;background:#101420;color:#E7EAF4;margin:0;padding:28px}
  h1{font-size:19px;margin:0 0 4px}.sub{color:#9AA3BC;font-size:12.5px;margin-bottom:18px}
  .stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px}
  .stat{background:#1B2133;border:1px solid #262E45;border-radius:9px;padding:10px 16px;min-width:110px}
  .stat b{display:block;font-size:20px}.stat span{color:#6B7492;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
  .good b{color:#34D399}.badv b{color:#F87171}
  table{border-collapse:collapse;width:100%;background:#161B2A;border-radius:9px;overflow:hidden}
  th,td{padding:8px 12px;border-bottom:1px solid #1F2639;text-align:left;vertical-align:top;font-size:13px}
  th{color:#9AA3BC;font-size:11px;text-transform:uppercase;letter-spacing:.6px}
  tr.bad{background:rgba(248,113,113,.06)}
  .m{font-family:monospace;font-weight:700;font-size:11px;color:#8B7CF8}
  .t{font-size:12px}.t.pass{color:#34D399}.t.fail{color:#F87171}
  .banner{display:inline-block;padding:4px 14px;border-radius:16px;font-weight:700;margin-bottom:14px;
    background:${ok ? 'rgba(52,211,153,.15);color:#34D399' : 'rgba(248,113,113,.15);color:#F87171'}}
  </style></head><body>
  <h1>⚡ TechieQA API Studio — run report</h1>
  <div class="sub">${xesc(meta.file)} · env: ${xesc(meta.env || '(none)')} · ${xesc(new Date().toISOString())}</div>
  <div class="banner">${ok ? 'ALL PASSED' : 'FAILURES'}</div>
  <div class="stats">
    <div class="stat"><b>${T.requests}</b><span>requests</span></div>
    <div class="stat good"><b>${T.passed}</b><span>assertions passed</span></div>
    <div class="stat ${T.failed ? 'badv' : ''}"><b>${T.failed}</b><span>assertions failed</span></div>
    <div class="stat ${T.errors ? 'badv' : ''}"><b>${T.errors}</b><span>network errors</span></div>
    <div class="stat"><b>${(T.timeMs / 1000).toFixed(2)} s</b><span>total time</span></div>
  </div>
  <table><tr><th>Collection</th><th>Iter</th><th>Request</th><th>Status</th><th>Time</th><th>Tests</th><th>Details</th></tr>${rows}</table>
  </body></html>`;
}

/* ---------- main ---------- */
module.exports = async function cli(args) {
  let opts;
  try { opts = parseArgs(args); }
  catch (e) { console.error(red('  ' + e.message)); process.exit(2); }

  if (opts.help || (!opts.file && !opts.list)) { console.log(USAGE); process.exit(opts.help ? 0 : 2); }
  if (!opts.file) { console.error(red('  A workspace file is required. See --help')); process.exit(2); }
  if (opts.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

  let workspace;
  try { workspace = JSON.parse(fs.readFileSync(path.resolve(opts.file), 'utf8')); }
  catch (e) { console.error(red(`  Could not read workspace file: ${e.message}`)); process.exit(2); }
  if (!Array.isArray(workspace.collections)) {
    console.error(red('  Not a valid API Studio export (missing "collections"). Use the Export button in the GUI.'));
    process.exit(2);
  }

  if (opts.list) {
    console.log(bold('\n  Collections'));
    workspace.collections.forEach(c => {
      console.log(`    • ${c.name} ${dim(`(${c.requests.length} requests)`)}`);
      (c.folders || []).forEach(f => console.log(`        📁 ${f.name} ${dim(`(${c.requests.filter(r => r.folderId === f.id).length})`)}`));
    });
    console.log(bold('\n  Environments'));
    (workspace.environments || []).forEach(e => console.log(`    • ${e.name} ${dim(`(${Object.keys(e.vars || {}).length} vars)`)}`));
    console.log('');
    process.exit(0);
  }

  // Wire the shared engine into Node
  const Mock = require('./public/js/mock.js');
  global.Mock = Mock;
  global.Store = makeStoreShim(workspace, opts.env, opts.vars, Mock);
  global.performance = global.performance || { now: () => Date.now() };
  const Engine = require('./public/js/engine.js');

  let targets = workspace.collections;
  if (opts.collections.length) {
    targets = opts.collections.map(sel => {
      const c = workspace.collections.find(x => x.name === sel || x.id === sel);
      if (!c) { console.error(red(`  Collection "${sel}" not found. Available: ${workspace.collections.map(x => x.name).join(', ')}`)); process.exit(2); }
      return c;
    });
  }

  if (opts.folder) {
    targets = targets.map(c => {
      const f = (c.folders || []).find(x => x.name === opts.folder || x.id === opts.folder);
      if (!f) {
        console.error(red(`  Folder "${opts.folder}" not found in "${c.name}". Available: ${(c.folders || []).map(x => x.name).join(', ') || '(none)'}`));
        process.exit(2);
      }
      return { ...c, name: `${c.name} / ${f.name}`, requests: c.requests.filter(r => r.folderId === f.id) };
    });
  }

  console.log(bold(`\n  ⚡ TechieQA API Studio — CLI runner`));
  console.log(dim(`     workspace: ${opts.file}`));
  console.log(dim(`     env: ${opts.env || '(none)'}   iterations: ${opts.iterations}   collections: ${targets.map(c => c.name).join(', ')}\n`));

  const reports = [];
  for (const col of targets) {
    if (!col.requests.length) { console.log(yellow(`  ⊘ ${col.name} — empty, skipped`)); continue; }
    console.log(cyan(`  ▶ ${col.name}`));
    const report = await Engine.runCollection(col, {
      iterations: opts.iterations, delayMs: opts.delay, stopOnFailure: opts.stopOnFailure
    }, entry => {
      const ok = !entry.error && entry.failed === 0;
      const mark = ok ? green('✔') : red('✘');
      const testInfo = entry.error ? red(entry.error) : `${entry.passed}/${entry.passed + entry.failed} assertions`;
      const iter = opts.iterations > 1 ? dim(`[${entry.iteration}] `) : '';
      console.log(`    ${mark} ${iter}${entry.method.padEnd(6)} ${entry.name}  ${dim(`→ ${entry.status ?? '—'} in ${Math.round(entry.time)} ms ·`)} ${testInfo}`);
      if (entry.autoMocked && entry.autoMocked.length) console.log(yellow(`        ✱ auto-mocked empty fields: ${entry.autoMocked.join(', ')}`) + dim(' — replace with real data'));
      if (!ok) entry.tests.filter(t => !t.pass).forEach(t => console.log(red(`        ✘ ${t.name}`) + dim(` — got: ${t.actual}`)));
    });
    reports.push(report);
    console.log('');
  }

  const T = sum(reports);
  const ok = T.failed === 0 && T.errors === 0;
  console.log(bold(ok ? green(`  ✔ ALL GREEN`) : red(`  ✘ FAILURES`)) +
    `  ${T.requests} requests · ${green(T.passed + ' passed')}${T.failed ? ' · ' + red(T.failed + ' failed') : ''}${T.errors ? ' · ' + red(T.errors + ' errors') : ''} · ${(T.timeMs / 1000).toFixed(2)} s\n`);

  const write = (file, content, label) => {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, content);
    console.log(dim(`  ${label} → ${file}`));
  };
  if (opts.junit) write(opts.junit, toJUnit(reports), 'JUnit report');
  if (opts.json) write(opts.json, JSON.stringify({ meta: { file: opts.file, env: opts.env, at: new Date().toISOString() }, reports }, null, 2), 'JSON report');
  if (opts.html) write(opts.html, toHtml(reports, { file: opts.file, env: opts.env }), 'HTML report');
  if (opts.junit || opts.json || opts.html) console.log('');

  process.exit(ok ? 0 : 1);
};
