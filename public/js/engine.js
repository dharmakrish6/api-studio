/* Engine — sending requests, evaluating tests, collection runs, performance runs, Swagger import. */
const Engine = (() => {

  /* ---------- build the concrete request from the editor model ---------- */
  function buildRequest(reqModel, collection, locals) {
    const R = t => Store.resolveVars(t, collection, locals);
    let url = R(reqModel.url.trim());

    const qs = (reqModel.params || [])
      .filter(p => p.enabled !== false && p.key)
      .map(p => `${encodeURIComponent(R(p.key))}=${encodeURIComponent(R(p.value || ''))}`);

    const headers = {};
    (reqModel.headers || []).forEach(h => {
      if (h.enabled !== false && h.key) headers[R(h.key)] = R(h.value || '');
    });

    // Auth
    const a = reqModel.auth || { type: 'none' };
    if (a.type === 'bearer' && a.token) headers['Authorization'] = 'Bearer ' + R(a.token);
    if (a.type === 'basic') headers['Authorization'] = 'Basic ' + btoa(`${R(a.username || '')}:${R(a.password || '')}`);
    if (a.type === 'apikey' && a.apiKeyName) {
      if (a.apiKeyIn === 'query') qs.push(`${encodeURIComponent(R(a.apiKeyName))}=${encodeURIComponent(R(a.apiKeyValue || ''))}`);
      else headers[R(a.apiKeyName)] = R(a.apiKeyValue || '');
    }

    if (qs.length) url += (url.includes('?') ? '&' : '?') + qs.join('&');

    // Body
    let body = null;
    let multipart = null;
    if (!['GET', 'HEAD'].includes(reqModel.method)) {
      if (reqModel.bodyType === 'multipart' && (reqModel.multipart || []).length) {
        multipart = reqModel.multipart
          .filter(f => f.enabled !== false && f.key)
          .map(f => f.type === 'file'
            ? { type: 'file', name: R(f.key), filename: R(f.filename || 'file'), contentType: f.contentType || 'application/octet-stream', dataBase64: f.dataBase64 || '', path: f.path || '' }
            : { type: 'text', name: R(f.key), value: R(f.value || '') });
        // Content-Type must be set by the multipart encoder (it carries the boundary) — drop any manual one.
        for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type') delete headers[k];
      } else if (reqModel.bodyType === 'json' && reqModel.body.trim()) {
        body = R(reqModel.body);
        if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
      } else if (reqModel.bodyType === 'text' && reqModel.body.trim()) {
        body = R(reqModel.body);
      } else if (reqModel.bodyType === 'form' && reqModel.body.trim()) {
        body = R(reqModel.body).split('\n').filter(Boolean).map(line => {
          const i = line.indexOf('=');
          const k = i === -1 ? line : line.slice(0, i);
          const v = i === -1 ? '' : line.slice(i + 1);
          return `${encodeURIComponent(k.trim())}=${encodeURIComponent(v.trim())}`;
        }).join('&');
        if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    }

    return { method: reqModel.method, url, headers, body, multipart };
  }

  /* Build a FormData object from a resolved multipart array (Node 18+ / browsers). */
  function toFormData(multipart) {
    const fd = new FormData();
    for (const f of multipart) {
      if (f.type === 'file') {
        let bytes = null;
        if (f.dataBase64) {
          bytes = typeof Buffer !== 'undefined'
            ? Buffer.from(f.dataBase64, 'base64')
            : Uint8Array.from(atob(f.dataBase64), c => c.charCodeAt(0));
        } else if (f.path && typeof require !== 'undefined') {
          bytes = require('fs').readFileSync(f.path); // CLI: file field can point at a file on disk
        }
        fd.append(f.name, new Blob([bytes || new Uint8Array()], { type: f.contentType }), f.filename);
      } else {
        fd.append(f.name, f.value ?? '');
      }
    }
    return fd;
  }

  async function send(built, timeout = 120000) {
    if (typeof window === 'undefined') return nodeSend(built, timeout); // CLI / headless mode
    const res = await fetch('/relay/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...built, timeout })
    });
    return res.json();
  }

  /* Direct sender used when running under Node (CLI runner) — mirrors the server proxy. */
  async function nodeSend(built, timeout = 120000) {
    const started = Date.now();
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), timeout);
    try {
      const opts = { method: built.method, headers: built.headers || {}, redirect: 'follow', signal: controller.signal };
      if (built.multipart && built.multipart.length) {
        opts.body = toFormData(built.multipart); // fetch adds the Content-Type + boundary
      } else if (built.body !== null && built.body !== '' && built.body !== undefined && !['GET', 'HEAD'].includes(built.method)) opts.body = built.body;
      const r = await fetch(built.url, opts);
      const buf = Buffer.from(await r.arrayBuffer());
      const headers = {};
      r.headers.forEach((v, k) => { headers[k] = v; });
      return { ok: true, status: r.status, statusText: r.statusText, headers, time: Date.now() - started, size: buf.length, body: buf.toString('utf8') };
    } catch (e) {
      return { ok: false, error: e.name === 'AbortError' ? 'Request timed out' : (e.cause?.message || e.message), time: Date.now() - started };
    } finally { clearTimeout(t); }
  }

  /* ---------- tiny JSON path: user.items[0].name / [2].id ---------- */
  function jsonPath(obj, path) {
    if (path === '' || path === '$') return obj;
    const parts = path.replace(/^\$\.?/, '').match(/[^.\[\]]+|\[\d+\]/g) || [];
    let cur = obj;
    for (let p of parts) {
      if (cur === undefined || cur === null) return undefined;
      if (p.startsWith('[')) p = p.slice(1, -1);
      cur = cur[/^\d+$/.test(p) ? Number(p) : p];
    }
    return cur;
  }

  /* ---------- assertion evaluation ---------- */
  function evalAssertions(tests, resp) {
    const results = [];
    let json, jsonErr = null;
    const parseJson = () => {
      if (json !== undefined || jsonErr) return json;
      try { json = JSON.parse(resp.body); } catch (e) { jsonErr = e; }
      return json;
    };

    for (const t of (tests || [])) {
      if (t.enabled === false) continue;
      let pass = false, actual = '', name = '';
      try {
        switch (t.type) {
          case 'status': {
            actual = String(resp.status);
            const exp = Number(t.expected);
            if (t.operator === 'equals') pass = resp.status === exp;
            if (t.operator === 'notEquals') pass = resp.status !== exp;
            if (t.operator === 'lessThan') pass = resp.status < exp;
            if (t.operator === 'is2xx') { pass = resp.status >= 200 && resp.status < 300; }
            name = t.operator === 'is2xx' ? 'Status is 2xx' : `Status ${t.operator} ${t.expected}`;
            break;
          }
          case 'responseTime': {
            actual = `${Math.round(resp.time)} ms`;
            pass = resp.time < Number(t.expected);
            name = `Response time < ${t.expected} ms`;
            break;
          }
          case 'header': {
            const val = Object.entries(resp.headers || {}).find(([k]) => k.toLowerCase() === String(t.property).toLowerCase())?.[1];
            actual = val === undefined ? '(missing)' : val;
            if (t.operator === 'exists') pass = val !== undefined;
            if (t.operator === 'equals') pass = val === t.expected;
            if (t.operator === 'contains') pass = (val || '').includes(t.expected);
            name = `Header "${t.property}" ${t.operator} ${t.expected || ''}`.trim();
            break;
          }
          case 'bodyText': {
            actual = `${(resp.body || '').length} chars`;
            if (t.operator === 'contains') pass = (resp.body || '').includes(t.expected);
            if (t.operator === 'notContains') pass = !(resp.body || '').includes(t.expected);
            if (t.operator === 'equals') pass = (resp.body || '') === t.expected;
            name = `Body ${t.operator} "${t.expected}"`;
            break;
          }
          case 'jsonpath': {
            const j = parseJson();
            if (jsonErr) { pass = false; actual = 'Body is not valid JSON'; }
            else {
              const v = jsonPath(j, t.property);
              actual = v === undefined ? '(undefined)' : JSON.stringify(v);
              if (t.operator === 'exists') pass = v !== undefined;
              if (t.operator === 'notExists') pass = v === undefined;
              if (t.operator === 'equals') pass = String(v) === t.expected || JSON.stringify(v) === t.expected;
              if (t.operator === 'contains') pass = String(v ?? '').includes(t.expected);
              if (t.operator === 'greaterThan') pass = Number(v) > Number(t.expected);
              if (t.operator === 'lessThan') pass = Number(v) < Number(t.expected);
              if (t.operator === 'isType') pass = (Array.isArray(v) ? 'array' : typeof v) === t.expected;
              if (t.operator === 'lengthEquals') pass = (v?.length ?? -1) === Number(t.expected);
            }
            name = `$.${t.property} ${t.operator} ${t.expected || ''}`.trim();
            break;
          }
        }
      } catch (e) { pass = false; actual = 'error: ' + e.message; }
      results.push({ name, pass, actual });
    }
    return results;
  }

  /* ---------- auto-mock: fill empty JSON body fields with plausible data ----------
     Infers the generator from the field name so `email: ""` becomes a mock email,
     `phone: null` a phone number, etc. Only '' and null are treated as empty —
     0, false and [] are assumed intentional. */
  function inferMockValue(key) {
    const k = String(key).toLowerCase();
    const D = Mock.dynamics;
    const has = (...words) => words.some(w => k.includes(w));
    if (has('email', 'mail')) return D['$randomEmail']();
    if (has('firstname', 'first_name')) return D['$randomFirstName']();
    if (has('lastname', 'last_name', 'surname')) return D['$randomLastName']();
    if (has('username', 'user_name', 'login', 'handle')) return D['$randomUserName']();
    if (has('fullname', 'name')) return D['$randomName']();
    if (has('phone', 'mobile')) return D['$randomPhone']();
    if (has('city', 'town')) return D['$randomCity']();
    if (has('country', 'nation')) return D['$randomCountry']();
    if (has('company', 'org', 'employer')) return D['$randomCompany']();
    if (has('job', 'role', 'designation')) return D['$randomJobTitle']();
    if (has('address', 'street')) return `${Math.floor(Math.random() * 300) + 1} ${D['$randomWord']()} street`;
    if (has('uuid', 'guid', 'token', 'apikey', 'api_key', 'secret')) return D['$uuid']();
    if (k === 'id' || k.endsWith('id')) return D['$uuid']();
    if (has('date', 'time', 'created', 'updated', 'timestamp') || k.endsWith('at')) return D['$isoDate']();
    if (has('url', 'link', 'website', 'avatar', 'image')) return D['$randomUrl']();
    if (has('price', 'amount', 'cost', 'total', 'salary', 'fee')) return Number(D['$randomPrice']());
    if (has('age')) return Math.floor(Math.random() * 52) + 18;
    if (has('count', 'qty', 'quantity')) return Math.floor(Math.random() * 100);
    if (has('zip', 'pincode', 'postal')) return String(Math.floor(Math.random() * 90000) + 10000);
    if (has('color', 'colour')) return D['$randomColor']();
    if (k === 'ip' || has('ipaddress', 'ip_address')) return D['$randomIP']();
    if (has('active', 'enabled', 'verified') || k.startsWith('is') || k.startsWith('has')) return Math.random() < 0.5;
    if (has('description', 'comment', 'message', 'note', 'summary', 'bio', 'title', 'content')) return D['$randomSentence']();
    return D['$randomWord']();
  }

  /* Scan a JSON string for empty ('' / null) fields. Returns [{path, key}], or null if not valid JSON. */
  function findEmptyJsonFields(bodyString) {
    let json;
    try { json = JSON.parse(bodyString); } catch { return null; }
    const found = [];
    const walk = (node, path) => {
      if (Array.isArray(node)) node.forEach((v, i) => { if (v && typeof v === 'object') walk(v, `${path}[${i}]`); });
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          const p = path ? `${path}.${k}` : k;
          if (v === '' || v === null) found.push({ path: p, key: k });
          else if (v && typeof v === 'object') walk(v, p);
        }
      }
    };
    walk(json, '');
    return found;
  }

  /* Fill empty fields in a JSON string with inferred mock data.
     Returns { body, filled: [{path, key, value}] } — body unchanged if nothing to fill or invalid JSON. */
  function autoMockJson(bodyString) {
    let json;
    try { json = JSON.parse(bodyString); } catch { return { body: bodyString, filled: [] }; }
    const filled = [];
    const walk = (node, path) => {
      if (Array.isArray(node)) node.forEach((v, i) => { if (v && typeof v === 'object') walk(v, `${path}[${i}]`); });
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          const p = path ? `${path}.${k}` : k;
          if (v === '' || v === null) {
            node[k] = inferMockValue(k);
            filled.push({ path: p, key: k, value: node[k] });
          } else if (v && typeof v === 'object') walk(v, p);
        }
      }
    };
    walk(json, '');
    return { body: filled.length ? JSON.stringify(json, null, 2) : bodyString, filled };
  }

  /* ---------- pre-request script sandbox ----------
     Runs before the request is built. Available:
       request  — mutable: method, url, body, bodyType, params[], headers[], autoMockEmpty (bool),
                  plus setHeader(k,v), setParam(k,v), autoMock() (fill empty JSON fields now)
       vars     — per-execution variables: vars.set('k', v) → {{k}} (highest priority, this run only)
       env      — active environment: get/set (persists)
       globals  — get/set (persists)
       mock     — mock.email(), mock.name(), mock.uuid(), mock.int(min,max), mock.get('$randomCity'), …
       log(...) — appears in the response Tests tab / CLI output */
  function buildMockHelper() {
    const D = Mock.dynamics;
    return {
      get: name => (D[name.startsWith('$') ? name : '$' + name] || (() => ''))(),
      uuid: () => D['$uuid'](),
      email: () => D['$randomEmail'](),
      name: () => D['$randomName'](),
      firstName: () => D['$randomFirstName'](),
      lastName: () => D['$randomLastName'](),
      username: () => D['$randomUserName'](),
      phone: () => D['$randomPhone'](),
      city: () => D['$randomCity'](),
      country: () => D['$randomCountry'](),
      company: () => D['$randomCompany'](),
      word: () => D['$randomWord'](),
      sentence: () => D['$randomSentence'](),
      bool: () => Math.random() < 0.5,
      int: (min = 0, max = 1000) => Math.floor(Math.random() * (max - min + 1)) + min,
      float: (min = 0, max = 1000) => Number((Math.random() * (max - min) + min).toFixed(2)),
      isoDate: () => D['$isoDate'](),
      timestamp: () => D['$timestamp']()
    };
  }

  function runPreScript(script, working, locals, logs) {
    const errors = [];
    if (!script || !script.trim()) return errors;
    const request = working; // direct mutation is the point
    request.setHeader = (k, v) => {
      const h = (working.headers ||= []).find(x => x.key.toLowerCase() === String(k).toLowerCase());
      if (h) { h.value = String(v); h.enabled = true; } else working.headers.push({ key: k, value: String(v), enabled: true });
    };
    request.setParam = (k, v) => {
      const p = (working.params ||= []).find(x => x.key === k);
      if (p) { p.value = String(v); p.enabled = true; } else working.params.push({ key: k, value: String(v), enabled: true });
    };
    request.autoMock = () => {   // manual fill; distinct from the autoMockEmpty boolean,
      const r = autoMockJson(working.body);   // which scripts may set to false to skip auto-fill
      working.body = r.body;
      return r.filled;
    };
    const vars = { set: (k, v) => { locals[k] = String(v); }, get: k => locals[k] };
    const env = {
      get: k => Store.activeEnv()?.vars[k],
      set: (k, v) => { const e = Store.activeEnv(); if (e) { e.vars[k] = String(v); Store.save(); } }
    };
    const globals = {
      get: k => Store.state.globals[k],
      set: (k, v) => { Store.state.globals[k] = String(v); Store.save(); }
    };
    const log = (...args) => logs.push('[pre] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' '));
    try {
      new Function('request', 'vars', 'env', 'globals', 'mock', 'log', `"use strict";\n${script}`)(request, vars, env, globals, buildMockHelper(), log);
    } catch (e) {
      errors.push({ name: 'Pre-request script error', pass: false, actual: e.message });
    }
    delete working.setHeader; delete working.setParam; delete working.autoMock;
    return errors;
  }

  /* ---------- test script sandbox ----------
     Available: response {status,statusText,time,size,headers,text,json()},
                env.get/set, globals.get/set, test(name, condition), log(...) */
  function runScript(script, resp, logs, locals) {
    const results = [];
    if (!script || !script.trim()) return results;
    const response = {
      status: resp.status, statusText: resp.statusText, time: resp.time, size: resp.size,
      headers: resp.headers || {}, text: resp.body,
      json() { try { return JSON.parse(resp.body); } catch { return null; } }
    };
    const vars = { set: (k, v) => { if (locals) locals[k] = String(v); }, get: k => locals ? locals[k] : undefined };
    const env = {
      get: k => Store.activeEnv()?.vars[k],
      set: (k, v) => { const e = Store.activeEnv(); if (e) { e.vars[k] = String(v); Store.save(); } }
    };
    const globals = {
      get: k => Store.state.globals[k],
      set: (k, v) => { Store.state.globals[k] = String(v); Store.save(); }
    };
    const test = (name, cond) => results.push({ name: String(name), pass: !!cond, actual: '' });
    const log = (...args) => logs && logs.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' '));
    try {
      new Function('response', 'env', 'globals', 'vars', 'test', 'log', `"use strict";\n${script}`)(response, env, globals, vars, test, log);
    } catch (e) {
      results.push({ name: 'Script error', pass: false, actual: e.message });
    }
    return results;
  }

  /* ---------- single execution pipeline ----------
     working copy → pre-request script → auto-mock empty JSON fields → build → send → assertions + post-response script */
  async function execute(reqModel, collection) {
    // deep working copy so scripts and auto-mock never touch the saved request
    const working = JSON.parse(JSON.stringify(reqModel));
    const locals = {};
    const logs = [];
    let tests = [];

    tests = tests.concat(runPreScript(working.preScript, working, locals, logs));

    let autoMocked = [];
    if (working.autoMockEmpty !== false && working.bodyType === 'json' && working.body && working.body.trim()) {
      const r = autoMockJson(working.body);
      working.body = r.body;
      autoMocked = r.filled;
      if (autoMocked.length) logs.push(`[auto-mock] filled empty field${autoMocked.length > 1 ? 's' : ''}: ${autoMocked.map(f => `${f.path}=${JSON.stringify(f.value)}`).join(', ')} — replace with real data for stable tests`);
    }

    const built = buildRequest(working, collection, locals);
    const resp = await send(built);
    if (resp.ok) {
      tests = tests.concat(evalAssertions(working.tests, resp));
      tests = tests.concat(runScript(working.script, resp, logs, locals));
    }
    return { built, resp, tests, logs, autoMocked };
  }

  /* ---------- collection runner ---------- */
  async function runCollection(collection, opts, onStep) {
    const { iterations = 1, delayMs = 0, stopOnFailure = false } = opts;
    const report = {
      collection: collection.name, startedAt: new Date().toISOString(),
      iterations, results: [], totals: { requests: 0, passed: 0, failed: 0, errors: 0, timeMs: 0 }
    };
    outer:
    for (let it = 1; it <= iterations; it++) {
      for (const req of collection.requests) {
        const started = performance.now();
        let entry;
        try {
          const { built, resp, tests, autoMocked } = await execute(req, collection);
          const failed = tests.filter(t => !t.pass).length;
          entry = {
            iteration: it, name: req.name || `${req.method} ${req.url}`, method: req.method, url: built.url,
            status: resp.ok ? resp.status : null, time: resp.time,
            error: resp.ok ? null : resp.error,
            tests, passed: tests.length - failed, failed,
            autoMocked: (autoMocked || []).map(f => f.path)
          };
          report.totals.requests++;
          report.totals.passed += entry.passed;
          report.totals.failed += entry.failed;
          if (!resp.ok) report.totals.errors++;
        } catch (e) {
          entry = { iteration: it, name: req.name || `${req.method} ${req.url}`, method: req.method, url: req.url, status: null, time: performance.now() - started, error: e.message, tests: [], passed: 0, failed: 0 };
          report.totals.requests++; report.totals.errors++;
        }
        report.results.push(entry);
        onStep && onStep(entry, report);
        if (stopOnFailure && (entry.failed > 0 || entry.error)) break outer;
        if (delayMs) await new Promise(r => setTimeout(r, delayMs));
      }
    }
    report.finishedAt = new Date().toISOString();
    report.totals.timeMs = report.results.reduce((s, r) => s + (r.time || 0), 0);
    return report;
  }

  /* ---------- performance runner (worker-pool concurrency) ---------- */
  async function runPerformance(reqModel, collection, opts, onProgress) {
    const { iterations = 50, concurrency = 5 } = opts;
    const samples = [];
    let dispatched = 0;
    const startedAll = performance.now();
    const cancel = { flag: false };

    async function worker() {
      while (!cancel.flag) {
        const idx = dispatched++;
        if (idx >= iterations) return;
        const built = buildRequest(reqModel, collection); // rebuild → fresh mock vars each hit
        try {
          const resp = await send(built, 60000);
          samples.push({ i: idx, time: resp.time, status: resp.ok ? resp.status : 0, error: resp.ok ? null : resp.error });
        } catch (e) {
          samples.push({ i: idx, time: 0, status: 0, error: e.message });
        }
        onProgress && onProgress(samples.length, iterations, samples);
      }
    }

    const run = Promise.all(Array.from({ length: Math.min(concurrency, iterations) }, worker))
      .then(() => {
        const wall = performance.now() - startedAll;
        return { samples, stats: computeStats(samples, wall), wallMs: wall };
      });
    return { run, cancel };
  }

  function computeStats(samples, wallMs) {
    const ok = samples.filter(s => s.status >= 200 && s.status < 400);
    const times = ok.map(s => s.time).sort((a, b) => a - b);
    const pct = p => times.length ? times[Math.min(times.length - 1, Math.floor(p / 100 * times.length))] : 0;
    const sum = times.reduce((a, b) => a + b, 0);
    return {
      total: samples.length,
      success: ok.length,
      errors: samples.length - ok.length,
      errorRate: samples.length ? ((samples.length - ok.length) / samples.length * 100) : 0,
      min: times[0] || 0,
      max: times[times.length - 1] || 0,
      avg: times.length ? sum / times.length : 0,
      p50: pct(50), p90: pct(90), p95: pct(95), p99: pct(99),
      rps: wallMs ? samples.length / (wallMs / 1000) : 0
    };
  }

  /* ---------- Swagger / OpenAPI import (JSON specs) ---------- */
  async function fetchSpec(url) {
    const resp = await send({ method: 'GET', url, headers: { Accept: 'application/json' }, body: null });
    if (!resp.ok) throw new Error('Could not fetch spec: ' + resp.error);
    try { return JSON.parse(resp.body); }
    catch { throw new Error('Spec is not valid JSON. (YAML specs: convert to JSON first — most APIs also expose /swagger.json or /openapi.json)'); }
  }

  function schemaExample(schema, spec, depth = 0) {
    if (!schema || depth > 6) return null;
    if (schema.$ref) {
      const ref = schema.$ref.replace('#/', '').split('/').reduce((o, k) => o?.[k], spec);
      return schemaExample(ref, spec, depth + 1);
    }
    if (schema.example !== undefined) return schema.example;
    if (schema.default !== undefined) return schema.default;
    if (schema.enum) return schema.enum[0];
    if (schema.allOf) return Object.assign({}, ...schema.allOf.map(s => schemaExample(s, spec, depth + 1) || {}));
    if (schema.oneOf || schema.anyOf) return schemaExample((schema.oneOf || schema.anyOf)[0], spec, depth + 1);
    switch (schema.type) {
      case 'object': {
        const o = {};
        Object.entries(schema.properties || {}).forEach(([k, v]) => { o[k] = schemaExample(v, spec, depth + 1); });
        return o;
      }
      case 'array': return [schemaExample(schema.items, spec, depth + 1)];
      case 'integer': case 'number': return 0;
      case 'boolean': return true;
      case 'string':
        if (schema.format === 'date-time') return '{{$isoDate}}';
        if (schema.format === 'email') return '{{$randomEmail}}';
        if (schema.format === 'uuid') return '{{$uuid}}';
        return 'string';
      default: return schema.properties ? schemaExample({ ...schema, type: 'object' }, spec, depth) : null;
    }
  }

  function importSwagger(spec) {
    const title = spec.info?.title || 'Imported API';
    const col = Store.blankCollection(title);

    // base URL (OpenAPI 3 servers / Swagger 2 host+basePath)
    let baseUrl = '';
    if (spec.servers?.length) baseUrl = spec.servers[0].url;
    else if (spec.host) baseUrl = `${(spec.schemes && spec.schemes[0]) || 'https'}://${spec.host}${spec.basePath || ''}`;
    col.variables.baseUrl = baseUrl || 'https://api.example.com';

    const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
    for (const [p, item] of Object.entries(spec.paths || {})) {
      for (const m of methods) {
        const op = item[m];
        if (!op) continue;
        const tag = (op.tags && op.tags[0]) ? `[${op.tags[0]}] ` : '';
        const name = tag + (op.summary || op.operationId || `${m.toUpperCase()} ${p}`);
        const url = '{{baseUrl}}' + p.replace(/\{([^}]+)\}/g, '{{$1}}');

        const params = [];
        const headers = [];
        const allParams = [...(item.parameters || []), ...(op.parameters || [])];
        for (const prm of allParams) {
          const def = prm.$ref ? prm.$ref.replace('#/', '').split('/').reduce((o, k) => o?.[k], spec) : prm;
          if (!def) continue;
          if (def.in === 'query') params.push({ key: def.name, value: String(def.example ?? def.schema?.example ?? ''), enabled: !!def.required });
          if (def.in === 'header') headers.push({ key: def.name, value: '', enabled: !!def.required });
        }

        let bodyType = 'none', body = '', multipart = [];
        const rb = op.requestBody;
        if (rb) {
          const content = rb.content || {};
          const mpContent = content['multipart/form-data'];
          const jsonContent = content['application/json'] || (!mpContent && Object.values(content)[0]);
          if (mpContent?.schema?.properties) {
            bodyType = 'multipart';
            for (const [propName, propSchema] of Object.entries(mpContent.schema.properties)) {
              const isFile = propSchema.type === 'string' && ['binary', 'base64'].includes(propSchema.format);
              multipart.push(isFile
                ? { id: Mock.uuid(), enabled: true, type: 'file', key: propName, filename: '', contentType: 'application/octet-stream', dataBase64: '' }
                : { id: Mock.uuid(), enabled: true, type: 'text', key: propName, value: String(schemaExample(propSchema, spec) ?? '') });
            }
          } else if (jsonContent?.schema) {
            bodyType = 'json';
            body = JSON.stringify(schemaExample(jsonContent.schema, spec) ?? {}, null, 2);
          }
        } else {
          const bodyParam = allParams.find(x => x.in === 'body'); // Swagger 2
          if (bodyParam?.schema) {
            bodyType = 'json';
            body = JSON.stringify(schemaExample(bodyParam.schema, spec) ?? {}, null, 2);
          }
          const formParams = allParams.filter(x => x.in === 'formData'); // Swagger 2 multipart
          if (formParams.length) {
            bodyType = 'multipart';
            multipart = formParams.map(fp => fp.type === 'file'
              ? { id: Mock.uuid(), enabled: !!fp.required, type: 'file', key: fp.name, filename: '', contentType: 'application/octet-stream', dataBase64: '' }
              : { id: Mock.uuid(), enabled: !!fp.required, type: 'text', key: fp.name, value: String(fp.example ?? '') });
          }
        }

        col.requests.push(Store.blankRequest({
          name, method: m.toUpperCase(), url, params, headers, bodyType, body, multipart,
          docs: op.description || '',
          tests: [{ id: Mock.uuid(), type: 'status', property: '', operator: 'lessThan', expected: '400', enabled: true }]
        }));
      }
    }
    if (!col.requests.length) throw new Error('No operations found in this spec.');
    return col;
  }

  /* ---------- cURL export ---------- */
  function toCurl(built) {
    const parts = [`curl -X ${built.method} '${built.url}'`];
    Object.entries(built.headers || {}).forEach(([k, v]) => parts.push(`-H '${k}: ${String(v).replace(/'/g, "'\\''")}'`));
    if (built.multipart && built.multipart.length) {
      built.multipart.forEach(f => parts.push(f.type === 'file'
        ? `-F '${f.name}=@${f.path || f.filename};type=${f.contentType}'`
        : `-F '${f.name}=${String(f.value ?? '').replace(/'/g, "'\\''")}'`));
    } else if (built.body) parts.push(`-d '${String(built.body).replace(/'/g, "'\\''")}'`);
    return parts.join(' \\\n  ');
  }

  return { buildRequest, toFormData, send, execute, evalAssertions, runPreScript, runScript, autoMockJson, findEmptyJsonFields, inferMockValue, jsonPath, runCollection, runPerformance, computeStats, fetchSpec, importSwagger, toCurl };
})();

/* Node (CLI) export — ignored by browsers */
if (typeof module !== "undefined" && module.exports) module.exports = Engine;
