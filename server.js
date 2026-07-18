/**
 * TechieQA API Studio — local server
 * 1. Serves the UI from /public
 * 2. Proxies API calls (POST /relay/proxy) so the browser never hits CORS walls.
 *    Nothing is logged or stored server-side; all workspace data lives in localStorage.
 */
const express = require('express');
const path = require('path');

/* ---- entry dispatch: `run` / `--help` go to the CLI, anything else starts the GUI server ---- */
const argv = process.argv.slice(2);
if (argv[0] === 'run') {
  require('./cli.js')(argv.slice(1));
  return;
}
if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
  console.log(`
  TechieQA API Studio

  Start the GUI (default):     api-studio            → opens http://localhost:4700
  Run collections headless:    api-studio run <workspace.json> [options]
                               api-studio run --help   for all CLI options

  Env vars: PORT=5000 (server port), NO_OPEN=1 (don't auto-open browser)
`);
  return;
}

const app = express();
const PORT = process.env.PORT || 4700;

app.use(express.json({ limit: '25mb' }));

/* ================= access protection (for public deployments) =================
   Local use needs nothing. When deploying to the internet, ALWAYS set:
     STUDIO_USER=you  STUDIO_PASS=strong-password
   Without protection, /relay/proxy is an open proxy anyone can abuse (SSRF).
   HTTP requests use Basic auth; the WebSocket upgrade is authorized via a
   signed cookie issued after a successful Basic auth. */
const nodeCrypto = require('crypto');
const AUTH_USER = process.env.STUDIO_USER || '';
const AUTH_PASS = process.env.STUDIO_PASS || '';
const AUTH_ENABLED = !!(AUTH_USER && AUTH_PASS);
const AUTH_SECRET = nodeCrypto.randomBytes(24).toString('hex');
const sessionToken = () => nodeCrypto.createHmac('sha256', AUTH_SECRET).update(`${AUTH_USER}:${AUTH_PASS}`).digest('hex');

function basicAuthOk(header) {
  if (!header || !header.startsWith('Basic ')) return false;
  const raw = Buffer.from(header.slice(6), 'base64').toString();
  const idx = raw.indexOf(':');
  if (idx === -1) return false;
  const u = raw.slice(0, idx), p = raw.slice(idx + 1);
  const eq = (a, b) => a.length === b.length && nodeCrypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  return eq(u, AUTH_USER) && eq(p, AUTH_PASS);
}
function cookieAuthOk(cookieHeader) {
  const m = /(?:^|;\s*)studio_auth=([a-f0-9]{64})/.exec(cookieHeader || '');
  return !!m && m[1] === sessionToken();
}
function requestAuthOk(req) {
  return !AUTH_ENABLED || basicAuthOk(req.headers.authorization) || cookieAuthOk(req.headers.cookie);
}

app.use((req, res, next) => {
  if (!AUTH_ENABLED) return next();
  if (requestAuthOk(req)) {
    res.setHeader('Set-Cookie', `studio_auth=${sessionToken()}; Path=/; HttpOnly; SameSite=Strict`);
    return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="TechieQA API Studio"').status(401).send('Authentication required.');
});

app.use(express.static(path.join(__dirname, 'public')));

// Headers the fetch API manages itself — forwarding them causes errors.
const FORBIDDEN_HEADERS = new Set([
  'host', 'content-length', 'connection', 'keep-alive', 'transfer-encoding',
  'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-authenticate'
]);

app.post('/relay/proxy', async (req, res) => {
  const { method = 'GET', url, headers = {}, body = null, multipart = null, timeout = 120000 } = req.body || {};

  if (!url || !/^https?:\/\//i.test(url)) {
    return res.json({ ok: false, error: 'A valid http(s) URL is required.', time: 0 });
  }

  const cleanHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!FORBIDDEN_HEADERS.has(String(k).toLowerCase()) && v !== undefined && v !== null) {
      cleanHeaders[k] = String(v);
    }
  }
  if (Array.isArray(multipart) && multipart.length) {
    // the FormData encoder must own Content-Type (it carries the boundary)
    for (const k of Object.keys(cleanHeaders)) if (k.toLowerCase() === 'content-type') delete cleanHeaders[k];
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(Number(timeout) || 120000, 300000));
  const started = process.hrtime.bigint();

  try {
    const opts = {
      method: String(method).toUpperCase(),
      headers: cleanHeaders,
      redirect: 'follow',
      signal: controller.signal
    };
    if (Array.isArray(multipart) && multipart.length && !['GET', 'HEAD'].includes(opts.method)) {
      const fd = new FormData();
      for (const f of multipart) {
        if (f.type === 'file') {
          const buf = f.dataBase64 ? Buffer.from(f.dataBase64, 'base64')
                    : f.path ? require('fs').readFileSync(f.path)  // local tool: file fields may reference disk paths
                    : Buffer.alloc(0);
          fd.append(f.name, new Blob([buf], { type: f.contentType || 'application/octet-stream' }), f.filename || 'file');
        } else {
          fd.append(f.name, f.value ?? '');
        }
      }
      opts.body = fd;
    } else if (body !== null && body !== '' && !['GET', 'HEAD'].includes(opts.method)) {
      opts.body = body;
    }

    const upstream = await fetch(url, opts);
    const buf = Buffer.from(await upstream.arrayBuffer());
    const time = Number(process.hrtime.bigint() - started) / 1e6;

    const respHeaders = {};
    upstream.headers.forEach((v, k) => { respHeaders[k] = v; });

    res.json({
      ok: true,
      status: upstream.status,
      statusText: upstream.statusText,
      headers: respHeaders,
      time: Math.round(time * 10) / 10,
      size: buf.length,
      body: buf.toString('utf8')
    });
  } catch (err) {
    const time = Number(process.hrtime.bigint() - started) / 1e6;
    const msg = err.name === 'AbortError' ? 'Request timed out' : (err.cause?.message || err.message);
    res.json({ ok: false, error: msg, time: Math.round(time * 10) / 10 });
  } finally {
    clearTimeout(timer);
  }
});

app.get('/relay/health', (_req, res) => res.json({ ok: true, name: 'TechieQA API Studio' }));

/* ================= WebSocket bridge =================
   Browsers can't set custom headers on WebSocket connections, so the UI
   connects to ws://localhost:PORT/relay/ws?target=...&headers=...&protocols=...
   and this bridge opens the upstream socket (with headers) and pipes frames
   both ways as JSON control messages. */
const { WebSocketServer, WebSocket: WSClient } = require('ws');
const wss = new WebSocketServer({ noServer: true });

function attachWsBridge(server) {
  server.on('upgrade', (req, socket, head) => {
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch { return socket.destroy(); }
    if (u.pathname !== '/relay/ws') return socket.destroy();
    if (!requestAuthOk(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, client => bridgeWs(client, u));
  });
}

function bridgeWs(client, u) {
  const target = u.searchParams.get('target') || '';
  if (!/^wss?:\/\//i.test(target)) {
    client.send(JSON.stringify({ type: 'error', error: 'target must be a ws:// or wss:// URL' }));
    return client.close();
  }
  let headers = {};
  try { headers = JSON.parse(u.searchParams.get('headers') || '{}'); } catch { }
  const protocols = (u.searchParams.get('protocols') || '').split(',').map(s => s.trim()).filter(Boolean);
  const insecure = u.searchParams.get('insecure') === '1';

  let upstream;
  try {
    upstream = new WSClient(target, protocols, { headers, rejectUnauthorized: !insecure, handshakeTimeout: 15000 });
  } catch (e) {
    client.send(JSON.stringify({ type: 'error', error: e.message }));
    return client.close();
  }
  const safe = obj => { try { client.send(JSON.stringify(obj)); } catch { } };
  upstream.on('open', () => safe({ type: 'open', protocol: upstream.protocol || '' }));
  upstream.on('message', (data, isBinary) => safe(isBinary
    ? { type: 'message', binary: true, data: Buffer.from(data).toString('base64'), size: data.length }
    : { type: 'message', binary: false, data: data.toString(), size: Buffer.byteLength(data.toString()) }));
  upstream.on('close', (code, reason) => { safe({ type: 'close', code, reason: reason ? reason.toString() : '' }); client.close(); });
  upstream.on('error', e => safe({ type: 'error', error: e.message }));
  upstream.on('pong', () => safe({ type: 'pong' }));

  client.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (upstream.readyState !== 1) { if (m.type === 'send') safe({ type: 'error', error: 'upstream not connected' }); return; }
    if (m.type === 'send') upstream.send(m.binary ? Buffer.from(m.data, 'base64') : m.data);
    if (m.type === 'ping') upstream.ping();
    if (m.type === 'close') upstream.close(1000, 'closed by user');
  });
  client.on('close', () => { try { upstream.terminate(); } catch { } });
}

/* ================= gRPC =================
   Proto files are parsed with @grpc/proto-loader; calls are made with
   @grpc/grpc-js. Unary and server-streaming methods are supported. */
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const os = require('os');
const fsx = require('fs');

function loadProtoDef(protoContent) {
  const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'apistudio-proto-'));
  const file = path.join(dir, 'main.proto');
  fsx.writeFileSync(file, protoContent);
  try {
    const def = protoLoader.loadSync(file, {
      keepCase: true, longs: String, enums: String, defaults: true, oneofs: true, includeDirs: [dir]
    });
    return { def, pkg: grpc.loadPackageDefinition(def) };
  } finally {
    try { fsx.rmSync(dir, { recursive: true, force: true }); } catch { }
  }
}

function resolveTypeDef(typeName, def) {
  const tn = String(typeName || '').replace(/^\./, '');
  if (!tn) return null;
  if (def[tn]) return def[tn];
  const key = Object.keys(def).find(k => k === tn || k.endsWith('.' + tn));
  return key ? def[key] : null;
}

function sampleFromType(typeDesc, def, depth = 0) {
  if (!typeDesc || depth > 5) return {};
  const out = {};
  for (const f of typeDesc.field || []) {
    let v;
    switch (f.type) {
      case 'TYPE_STRING': v = 'string'; break;
      case 'TYPE_BOOL': v = true; break;
      case 'TYPE_BYTES': v = ''; break;
      case 'TYPE_ENUM': v = resolveTypeDef(f.typeName, def)?.type?.value?.[0]?.name ?? 0; break;
      case 'TYPE_MESSAGE': {
        const td = resolveTypeDef(f.typeName, def);
        v = td ? sampleFromType(td.type, def, depth + 1) : {};
        break;
      }
      case 'TYPE_DOUBLE': case 'TYPE_FLOAT': v = 0.0; break;
      default: v = 0;
    }
    out[f.name] = f.label === 'LABEL_REPEATED' ? [v] : v;
  }
  return out;
}

app.post('/relay/grpc/describe', (req, res) => {
  try {
    const { proto } = req.body || {};
    if (!proto || !proto.trim()) throw new Error('Provide the .proto file content.');
    const { def } = loadProtoDef(proto);
    const services = [];
    for (const [name, entry] of Object.entries(def)) {
      if (entry.format) continue; // message/enum types have a .format; services don't
      const methods = Object.entries(entry).map(([mName, m]) => ({
        name: mName,
        requestStream: !!m.requestStream,
        responseStream: !!m.responseStream,
        requestType: m.requestType?.type?.name || '',
        sample: sampleFromType(m.requestType?.type, def)
      }));
      if (methods.length) services.push({ name, methods });
    }
    if (!services.length) throw new Error('No services found in this proto.');
    res.json({ ok: true, services });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

app.post('/relay/grpc/invoke', (req, res) => {
  const { proto, service, method, address, message = {}, metadata = {}, tls = false, insecure = false, timeout = 30000, maxStream = 100 } = req.body || {};
  let client;
  const started = Date.now();
  const done = payload => { try { client && client.close(); } catch { } res.json({ ...payload, time: Date.now() - started }); };
  try {
    if (!address) throw new Error('gRPC server address is required (host:port).');
    const { pkg } = loadProtoDef(proto);
    const Svc = String(service).split('.').reduce((o, k) => (o ? o[k] : undefined), pkg);
    if (!Svc || !Svc.service) throw new Error(`Service "${service}" not found in proto.`);
    const mdef = Object.entries(Svc.service).find(([n]) => n === method)?.[1];
    if (!mdef) throw new Error(`Method "${method}" not found on ${service}.`);
    if (mdef.requestStream) throw new Error('Client/bidirectional streaming is not supported yet — unary and server-streaming only.');

    const creds = tls
      ? (insecure
        ? grpc.credentials.createSsl(null, null, null, { checkServerIdentity: () => undefined })
        : grpc.credentials.createSsl())
      : grpc.credentials.createInsecure();
    client = new Svc(String(address).replace(/^grpcs?:\/\//, ''), creds);

    const md = new grpc.Metadata();
    for (const [k, v] of Object.entries(metadata)) if (k) md.set(k, String(v));
    const opts = { deadline: Date.now() + Math.min(Number(timeout) || 30000, 300000) };

    if (!mdef.responseStream) {
      client[method](message, md, opts, (err, response) => {
        if (err) return done({ ok: false, error: err.details || err.message, code: err.code, codeName: grpc.status[err.code] || '' });
        done({ ok: true, streaming: false, response });
      });
    } else {
      const call = client[method](message, md, opts);
      const messages = [];
      let finished = false;
      const finish = payload => { if (!finished) { finished = true; done(payload); } };
      call.on('data', m => {
        messages.push(m);
        if (messages.length >= maxStream) { call.cancel(); finish({ ok: true, streaming: true, truncated: true, messages }); }
      });
      call.on('end', () => finish({ ok: true, streaming: true, truncated: false, messages }));
      call.on('error', e => {
        if (e.code === grpc.status.CANCELLED && messages.length) return; // our own truncation
        finish({ ok: false, error: e.details || e.message, code: e.code, codeName: grpc.status[e.code] || '', messages });
      });
    }
  } catch (e) {
    done({ ok: false, error: e.message });
  }
});

/* ---- executable-friendly startup ----
   Opens the default browser automatically and walks to the next
   port if the preferred one is busy (e.g. a second instance). */
function openBrowser(url) {
  if (process.env.NO_OPEN) return;
  const { exec } = require('child_process');
  const cmd = process.platform === 'win32' ? `start "" "${url}"`
            : process.platform === 'darwin' ? `open "${url}"`
            : `xdg-open "${url}"`;
  exec(cmd, () => { /* best effort — the URL is printed either way */ });
}

function start(port, attemptsLeft = 10) {
  const server = app.listen(port, () => {
    attachWsBridge(server);
    const url = `http://localhost:${port}`;
    console.log('');
    console.log('  \u26A1 TechieQA API Studio is running');
    console.log(`     Open  \u2192  ${url}`);
    console.log('     All collections, environments & history stay in your browser (localStorage).');
    console.log('     Keep this window open while you work. Ctrl+C to quit.');
    console.log('');
    openBrowser(url);
  });
  server.on('error', err => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      console.log(`  Port ${port} is busy — trying ${port + 1}…`);
      start(port + 1, attemptsLeft - 1);
    } else {
      console.error('  Could not start:', err.message);
      process.exit(1);
    }
  });
}

start(Number(PORT));
