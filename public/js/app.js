/* App — UI wiring. Views: request, runner, perf, mock, env. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const S = Store.state;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtBytes = n => n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n > 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';
  const fmtMs = n => n >= 1000 ? (n / 1000).toFixed(2) + ' s' : Math.round(n) + ' ms';

  function toast(msg, type = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }
  const copy = async (text, msg = 'Copied to clipboard') => {
    try { await navigator.clipboard.writeText(text); toast(msg, 'ok'); }
    catch { toast('Copy failed — clipboard blocked', 'err'); }
  };

  function highlightJson(text) {
    try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { return esc(text); }
    return esc(text).replace(/("(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(\.\d+)?([eE][+-]?\d+)?)/g, m => {
      let cls = 'json-num';
      if (m.startsWith('"')) cls = m.endsWith(':') ? 'json-key' : 'json-str';
      else if (m === 'true' || m === 'false') cls = 'json-bool';
      else if (m === 'null') cls = 'json-null';
      return `<span class="${cls}">${m}</span>`;
    });
  }

  /* ============================================================
     VIEW SWITCHING
  ============================================================ */
  function setView(view) {
    S.ui.view = view; Store.save();
    $$('#rail button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $$('.main .view').forEach(v => v.classList.toggle('active', v.dataset.view === view));
    if (view === 'runner') renderRunnerSelects();
    if (view === 'ws') renderWsView();
    if (view === 'grpc') renderGrpcView();
    if (view === 'perf') renderPerfSelects();
    if (view === 'env') renderEnvView();
    if (view === 'mock') renderMockView();
  }
  $('#rail').addEventListener('click', e => {
    const b = e.target.closest('button'); if (b) setView(b.dataset.view);
  });

  /* ============================================================
     SIDEBAR — collections & history
  ============================================================ */
  let sidebarMode = 'collections';
  const openCols = new Set();

  function renderSidebar() {
    const body = $('#sidebarBody');
    if (sidebarMode === 'history') {
      $('#sidebarTitle').textContent = 'History';
      $('#btnNewCollection').style.display = 'none';
      body.innerHTML = S.history.length ? S.history.map((h, i) => `
        <div class="hist-item" data-hist="${i}" title="${esc(h.url)}">
          <span class="method-chip m-${esc(h.method)}">${esc(h.method)}</span>
          <span class="u">${esc(h.url.replace(/^https?:\/\//, ''))}</span>
          <span class="st" style="color:${h.status >= 200 && h.status < 400 ? 'var(--pass)' : 'var(--fail)'}">${h.status ?? '—'}</span>
        </div>`).join('') : '<div class="empty">No requests sent yet.</div>';
      return;
    }
    $('#sidebarTitle').textContent = 'Collections';
    $('#btnNewCollection').style.display = '';
    if (!S.collections.length) {
      body.innerHTML = '<div class="empty"><b>No collections</b>Click ＋ above, or Import Swagger.</div>';
      return;
    }
    const reqItem = r => `
            <div class="req-item ${r.id === S.ui.activeRequestId ? 'active' : ''}" data-req="${r.id}">
              <span class="method-chip m-${esc(r.method)}">${esc(r.method)}</span>
              <span class="nm">${esc(r.name)}</span>
              <button class="ghost icon del" data-act="delreq" title="Delete">✕</button>
            </div>`;
    body.innerHTML = S.collections.map(c => `
      <div class="col-block ${openCols.has(c.id) ? 'open' : ''}" data-col="${c.id}">
        <div class="col-head">
          <span class="caret">▶</span>
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</span>
          <span class="count">${c.requests.length}</span>
          <span class="col-actions">
            <button class="ghost icon" data-act="add" title="Add request">＋</button>
            <button class="ghost icon" data-act="addfolder" title="New folder">📁</button>
            <button class="ghost icon" data-act="rename" title="Rename">✎</button>
            <button class="ghost icon" data-act="delcol" title="Delete collection">🗑</button>
          </span>
        </div>
        <div class="req-list">
          ${c.requests.filter(r => !r.folderId).map(reqItem).join('')}
          ${(c.folders || []).map(f => `
            <div class="folder-head" data-folder="${f.id}">
              <span class="fico">📁</span><span class="fname">${esc(f.name)}</span>
              <span class="f-actions">
                <button class="ghost icon" data-act="addreqf" title="Add request in this folder">＋</button>
                <button class="ghost icon" data-act="renfolder" title="Rename folder">✎</button>
                <button class="ghost icon" data-act="delfolder" title="Delete folder (requests move to root)">🗑</button>
              </span>
            </div>
            <div class="folder-reqs">${c.requests.filter(r => r.folderId === f.id).map(reqItem).join('') || '<div class="empty" style="padding:6px;font-size:11.5px">empty folder</div>'}</div>`).join('')}
          ${!c.requests.length && !(c.folders || []).length ? '<div class="empty" style="padding:8px">Empty — add a request.</div>' : ''}
        </div>
      </div>`).join('');
  }

  $('#btnSidebarMode').addEventListener('click', () => {
    sidebarMode = sidebarMode === 'collections' ? 'history' : 'collections';
    $('#btnSidebarMode').textContent = sidebarMode === 'collections' ? '🕘' : '📁';
    $('#btnSidebarMode').title = sidebarMode === 'collections' ? 'Show history' : 'Show collections';
    renderSidebar();
  });

  $('#btnNewCollection').addEventListener('click', () => {
    const name = prompt('Collection name:', 'My APIs');
    if (!name) return;
    const c = Store.blankCollection(name);
    S.collections.push(c); openCols.add(c.id); Store.save(); renderSidebar();
  });

  $('#sidebarBody').addEventListener('click', e => {
    const hist = e.target.closest('[data-hist]');
    if (hist) { loadHistoryEntry(S.history[Number(hist.dataset.hist)]); return; }

    const colEl = e.target.closest('[data-col]');
    if (!colEl) return;
    const col = Store.getCollection(colEl.dataset.col);
    const act = e.target.closest('[data-act]')?.dataset.act;

    if (act === 'add') {
      const r = Store.blankRequest({ name: 'New request' });
      col.requests.push(r);
      S.ui.activeCollectionId = col.id; S.ui.activeRequestId = r.id;
      openCols.add(col.id); Store.save(); renderSidebar(); renderRequest(); setView('request');
      return;
    }
    if (act === 'rename') {
      const name = prompt('Rename collection:', col.name);
      if (name) { col.name = name; Store.save(); renderSidebar(); }
      return;
    }
    if (act === 'delcol') {
      if (!confirm(`Delete collection "${col.name}" and its ${col.requests.length} request(s)?`)) return;
      S.collections = S.collections.filter(c => c.id !== col.id);
      Store.state.collections = S.collections;
      if (col.requests.some(r => r.id === S.ui.activeRequestId)) S.ui.activeRequestId = null;
      Store.save(); renderSidebar(); renderRequest();
      return;
    }
    if (act === 'addfolder') {
      const name = prompt('Folder name:', 'New folder');
      if (name) { (col.folders ||= []).push({ id: Mock.uuid(), name }); openCols.add(col.id); Store.save(); renderSidebar(); }
      return;
    }
    const folderEl = e.target.closest('[data-folder]');
    if (act === 'addreqf' && folderEl) {
      const r = Store.blankRequest({ folderId: folderEl.dataset.folder });
      col.requests.push(r);
      S.ui.activeCollectionId = col.id; S.ui.activeRequestId = r.id;
      openCols.add(col.id); Store.save(); renderSidebar(); renderRequest(); setView('request');
      return;
    }
    if (act === 'renfolder' && folderEl) {
      const f = (col.folders || []).find(x => x.id === folderEl.dataset.folder);
      const name = prompt('Rename folder:', f.name);
      if (name) { f.name = name; Store.save(); renderSidebar(); }
      return;
    }
    if (act === 'delfolder' && folderEl) {
      const f = (col.folders || []).find(x => x.id === folderEl.dataset.folder);
      if (!confirm(`Delete folder "${f.name}"? Its requests move back to the collection root.`)) return;
      col.requests.forEach(r => { if (r.folderId === f.id) r.folderId = null; });
      col.folders = col.folders.filter(x => x.id !== f.id);
      Store.save(); renderSidebar();
      return;
    }
    if (act === 'delreq') {
      const reqEl = e.target.closest('[data-req]');
      const r = col.requests.find(x => x.id === reqEl.dataset.req);
      if (!confirm(`Delete request "${r.name}"?`)) return;
      col.requests = col.requests.filter(x => x.id !== r.id);
      if (S.ui.activeRequestId === r.id) S.ui.activeRequestId = null;
      Store.save(); renderSidebar(); renderRequest();
      return;
    }
    const reqEl = e.target.closest('[data-req]');
    if (reqEl) {
      S.ui.activeCollectionId = col.id; S.ui.activeRequestId = reqEl.dataset.req;
      Store.save(); renderSidebar(); renderRequest(); setView('request');
      return;
    }
    // toggle open
    if (openCols.has(col.id)) openCols.delete(col.id); else openCols.add(col.id);
    renderSidebar();
  });

  function loadHistoryEntry(h) {
    if (!h) return;
    const found = Store.getRequest(S.ui.activeRequestId);
    let target;
    if (found) target = found;
    else {
      let c = S.collections[0];
      if (!c) { c = Store.blankCollection('Scratch'); S.collections.push(c); }
      const r = Store.blankRequest({}); c.requests.push(r);
      S.ui.activeCollectionId = c.id; S.ui.activeRequestId = r.id;
      target = { collection: c, request: r };
    }
    Object.assign(target.request, {
      name: h.name || `${h.method} ${h.url.slice(0, 40)}`,
      method: h.method, url: h.url,
      headers: (h.headers || []).map(x => ({ ...x })),
      bodyType: h.bodyType || 'none', body: h.body || ''
    });
    Store.save(); renderSidebar(); renderRequest(); setView('request');
    toast('Loaded from history');
  }

  /* ============================================================
     REQUEST EDITOR
  ============================================================ */
  const cur = () => Store.getRequest(S.ui.activeRequestId);

  function renderRequest() {
    const found = cur();
    $('#reqEmpty').style.display = found ? 'none' : '';
    $('#reqEditor').style.display = found ? '' : 'none';
    if (!found) return;
    const { collection, request: r } = found;

    const rFolder = (collection.folders || []).find(f => f.id === r.folderId);
    $('#reqCrumb').textContent = `${collection.name} /${rFolder ? ` 📁 ${rFolder.name} /` : ''}`;
    $('#reqFolder').innerHTML = `<option value="">(no folder)</option>` +
      (collection.folders || []).map(f => `<option value="${f.id}" ${r.folderId === f.id ? 'selected' : ''}>📁 ${esc(f.name)}</option>`).join('');
    $('#reqFolder').style.display = (collection.folders || []).length ? '' : 'none';
    $('#reqName').value = r.name;
    $('#reqMethod').value = r.method;
    $('#reqMethod').className = 'method m-' + r.method;
    $('#reqUrl').value = r.url;
    $('#bodyType').value = r.bodyType;
    $('#reqBody').value = r.body;
    syncBodyMode(r);
    $('#reqScript').value = r.script || '';
    $('#reqPreScript').value = r.preScript || '';
    $('#autoMockToggle').checked = r.autoMockEmpty !== false;
    $('#authType').value = r.auth?.type || 'none';

    renderKV($('#kvParams'), r.params, 'params');
    renderKV($('#kvHeaders'), r.headers, 'headers');
    renderAuthFields(r);
    renderAsserts(r);
    updateFlags(r);
    updateVarWarn();
  }

  function updateFlags(r) {
    const n = arr => (arr || []).filter(x => x.enabled !== false && x.key).length || '';
    $('#flagParams').textContent = n(r.params);
    $('#flagHeaders').textContent = n(r.headers);
    $('#flagBody').textContent = r.bodyType === 'multipart'
      ? ((r.multipart || []).filter(f => f.enabled !== false && f.key).length || '')
      : (r.bodyType !== 'none' && r.body.trim() ? '●' : '');
    $('#flagAuth').textContent = r.auth?.type !== 'none' ? '●' : '';
    $('#flagTests').textContent = (r.tests || []).filter(t => t.enabled !== false).length || '';
    $('#flagScript').textContent = ((r.script || '').trim() || (r.preScript || '').trim()) ? '●' : '';
  }

  function updateVarWarn() {
    const found = cur(); if (!found) return;
    const { collection, request: r } = found;
    const missing = new Set();
    [r.url, r.body, ...(r.params || []).flatMap(p => [p.key, p.value]), ...(r.headers || []).flatMap(h => [h.key, h.value]),
     ...(r.bodyType === 'multipart' ? (r.multipart || []).flatMap(f => [f.key, f.value]) : [])]
      .forEach(t => Store.unresolvedVars(t, collection).forEach(v => missing.add(v)));
    $('#varWarn').textContent = missing.size
      ? `⚠ Unresolved variables: ${[...missing].map(v => `{{${v}}}`).join(', ')} — define them in an environment, globals, or collection variables.`
      : '';
  }

  // key-value editors (params / headers / env vars / globals)
  function renderKV(container, rows, kind) {
    const head = kind === 'params' || kind === 'headers'
      ? `<div class="kv-row kv-head"><span></span><span>Key</span><span>Value</span><span></span></div>` : '';
    container.innerHTML = head + rows.map((row, i) => `
      <div class="kv-row" data-i="${i}">
        <input type="checkbox" ${row.enabled === false ? '' : 'checked'} data-f="enabled" />
        <input type="text" value="${esc(row.key)}" placeholder="key" data-f="key" />
        <input type="text" value="${esc(row.value)}" placeholder="value" data-f="value" />
        <button class="ghost icon rm" data-rm="${i}">✕</button>
      </div>`).join('') + `
      <div class="kv-row">
        <span></span>
        <input type="text" placeholder="＋ key" data-new="key" />
        <input type="text" placeholder="value" data-new="value" />
        <span></span>
      </div>`;

    container.oninput = e => {
      const rowEl = e.target.closest('.kv-row');
      if (e.target.dataset.new !== undefined && e.target.value !== '') {
        rows.push({ key: '', value: '', enabled: true });
        const idx = rows.length - 1;
        rows[idx][e.target.dataset.new] = e.target.value;
        Store.save(); renderKV(container, rows, kind);
        const again = container.querySelector(`.kv-row[data-i="${idx}"] [data-f="${e.target.dataset.new}"]`);
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
        afterKVChange(kind);
        return;
      }
      const i = Number(rowEl?.dataset.i);
      if (Number.isNaN(i)) return;
      const f = e.target.dataset.f;
      rows[i][f] = f === 'enabled' ? e.target.checked : e.target.value;
      Store.save(); afterKVChange(kind);
    };
    container.onclick = e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { rows.splice(Number(rm.dataset.rm), 1); Store.save(); renderKV(container, rows, kind); afterKVChange(kind); }
    };
  }
  function afterKVChange(kind) {
    const found = cur();
    if (found && (kind === 'params' || kind === 'headers')) { updateFlags(found.request); updateVarWarn(); }
  }

  function renderAuthFields(r) {
    const a = r.auth;
    const F = (label, id, type = 'text', ph = '') => `
      <div class="form-row"><label>${label}</label>
      <input type="${type}" id="${id}" value="${esc(a[id.replace('auth_', '')] || '')}" placeholder="${ph}" style="flex:1;max-width:420px" /></div>`;
    let html = '';
    if (a.type === 'bearer') html = F('Token', 'auth_token', 'text', '{{token}} works here too');
    if (a.type === 'basic') html = F('Username', 'auth_username') + F('Password', 'auth_password', 'password');
    if (a.type === 'apikey') html = F('Key name', 'auth_apiKeyName', 'text', 'X-API-Key') + F('Key value', 'auth_apiKeyValue', 'text', '{{apiKey}}') + `
      <div class="form-row"><label>Add to</label>
        <select id="auth_apiKeyIn"><option value="header" ${a.apiKeyIn === 'header' ? 'selected' : ''}>Header</option><option value="query" ${a.apiKeyIn === 'query' ? 'selected' : ''}>Query param</option></select>
      </div>`;
    if (!html) html = '<p class="hint">No authentication will be attached to this request.</p>';
    $('#authFields').innerHTML = html;
    $('#authFields').oninput = e => {
      const key = e.target.id.replace('auth_', '');
      if (key) { r.auth[key] = e.target.value; Store.save(); updateFlags(r); }
    };
  }

  /* --- assertion builder --- */
  const ASSERT_DEFS = {
    status:       { label: 'Status code',    ops: ['equals', 'notEquals', 'lessThan', 'is2xx'], prop: false, exp: op => op !== 'is2xx' },
    responseTime: { label: 'Response time',  ops: ['lessThan'], prop: false, exp: () => true },
    header:       { label: 'Header',         ops: ['exists', 'equals', 'contains'], prop: 'Header name', exp: op => op !== 'exists' },
    jsonpath:     { label: 'JSON path',      ops: ['exists', 'notExists', 'equals', 'contains', 'greaterThan', 'lessThan', 'isType', 'lengthEquals'], prop: 'e.g. data[0].id', exp: op => !['exists', 'notExists'].includes(op) },
    bodyText:     { label: 'Body text',      ops: ['contains', 'notContains', 'equals'], prop: false, exp: () => true }
  };

  function renderAsserts(r) {
    const list = $('#assertList');
    if (!(r.tests || []).length) {
      list.innerHTML = '<div class="empty" style="padding:14px"><b>No assertions yet</b>Add checks like “status equals 200” or “JSON path data[0].id exists”.</div>';
      return;
    }
    list.innerHTML = r.tests.map((t, i) => {
      const def = ASSERT_DEFS[t.type];
      return `
      <div class="assert-row" data-i="${i}">
        <input type="checkbox" ${t.enabled === false ? '' : 'checked'} data-f="enabled" />
        <select data-f="type">${Object.entries(ASSERT_DEFS).map(([k, d]) => `<option value="${k}" ${k === t.type ? 'selected' : ''}>${d.label}</option>`).join('')}</select>
        <input type="text" data-f="property" value="${esc(t.property)}" placeholder="${def.prop || '—'}" ${def.prop ? '' : 'disabled'} />
        <select data-f="operator">${def.ops.map(o => `<option ${o === t.operator ? 'selected' : ''}>${o}</option>`).join('')}</select>
        <input type="text" data-f="expected" value="${esc(t.expected)}" placeholder="expected" ${def.exp(t.operator) ? '' : 'disabled'} />
        <button class="ghost icon" data-rm="${i}">✕</button>
      </div>`;
    }).join('');

    list.oninput = e => {
      const i = Number(e.target.closest('.assert-row')?.dataset.i);
      if (Number.isNaN(i)) return;
      const f = e.target.dataset.f;
      const t = r.tests[i];
      t[f] = f === 'enabled' ? e.target.checked : e.target.value;
      if (f === 'type') { t.operator = ASSERT_DEFS[t.type].ops[0]; t.property = ''; t.expected = ''; renderAsserts(r); }
      if (f === 'operator') renderAsserts(r);
      Store.save(); updateFlags(r);
    };
    list.onclick = e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { r.tests.splice(Number(rm.dataset.rm), 1); Store.save(); renderAsserts(r); updateFlags(r); }
    };
  }

  $('#btnAddAssert').addEventListener('click', () => {
    const found = cur(); if (!found) return;
    found.request.tests.push({ id: Mock.uuid(), type: 'status', property: '', operator: 'equals', expected: '200', enabled: true });
    Store.save(); renderAsserts(found.request); updateFlags(found.request);
  });

  /* --- simple field bindings --- */
  const bind = (sel, field, extra) => $(sel).addEventListener('input', e => {
    const found = cur(); if (!found) return;
    found.request[field] = e.target.value; Store.save();
    extra && extra(found.request, e);
  });
  bind('#reqName', 'name', () => renderSidebar());
  bind('#reqUrl', 'url', () => updateVarWarn());
  bind('#reqBody', 'body', r => { updateFlags(r); updateMockSuggest(r); });
  bind('#reqScript', 'script', r => updateFlags(r));
  bind('#reqPreScript', 'preScript', r => updateFlags(r));
  $('#reqMethod').addEventListener('change', e => {
    const found = cur(); if (!found) return;
    found.request.method = e.target.value;
    e.target.className = 'method m-' + e.target.value;
    Store.save(); renderSidebar();
  });
  $('#bodyType').addEventListener('change', e => {
    const found = cur(); if (!found) return;
    found.request.bodyType = e.target.value; Store.save(); updateFlags(found.request);
    syncBodyMode(found.request);
  });

  /* --- multipart body editor --- */
  function syncBodyMode(r) {
    const mp = r.bodyType === 'multipart';
    $('#reqBody').style.display = mp ? 'none' : '';
    $('#btnBeautify').style.display = mp ? 'none' : '';
    $('#multipartEditor').style.display = mp ? '' : 'none';
    $('#bodyHint').textContent = r.bodyType === 'form' ? 'One key=value per line.' : '';
    $('#autoMockWrap').style.display = r.bodyType === 'json' ? '' : 'none';
    updateMockSuggest(r);
    if (mp) renderMultipart(r);
  }

  function renderMultipart(r) {
    if (!r.multipart) r.multipart = [];
    const list = $('#mpList');
    if (!r.multipart.length) {
      list.innerHTML = '<div class="empty" style="padding:12px"><b>No fields yet</b>Add text fields and file fields below — they\'re sent as multipart/form-data.</div>';
      return;
    }
    list.innerHTML = `<div class="mp-row kv-head"><span></span><span>Field name</span><span>Type</span><span>Value / file</span><span></span></div>` +
      r.multipart.map((f, i) => `
      <div class="mp-row" data-i="${i}">
        <input type="checkbox" ${f.enabled === false ? '' : 'checked'} data-f="enabled" />
        <input type="text" value="${esc(f.key)}" placeholder="field name" data-f="key" />
        <select data-f="type"><option value="text" ${f.type !== 'file' ? 'selected' : ''}>Text</option><option value="file" ${f.type === 'file' ? 'selected' : ''}>File</option></select>
        ${f.type === 'file' ? `
          <div class="mp-file-cell">
            <button class="ghost" data-pick="${i}">Choose…</button>
            <span class="mp-file-name ${f.filename ? 'picked' : ''}" title="${esc(f.filename)}">${f.filename ? `${esc(f.filename)} · ${fmtBytes(f.size || 0)}` : 'no file selected'}</span>
            ${f.filename ? `<button class="ghost icon" data-clearfile="${i}" title="Remove file">⌫</button>` : ''}
          </div>` :
          `<input type="text" value="${esc(f.value || '')}" placeholder="value — {{vars}} and {{$mock}} work" data-f="value" />`}
        <button class="ghost icon" data-rm="${i}">✕</button>
      </div>`).join('');

    list.oninput = e => {
      const i = Number(e.target.closest('.mp-row')?.dataset.i);
      if (Number.isNaN(i)) return;
      const f = e.target.dataset.f; if (!f) return;
      r.multipart[i][f] = f === 'enabled' ? e.target.checked : e.target.value;
      if (f === 'type') {
        // reset file payload when switching types
        Object.assign(r.multipart[i], { value: '', filename: '', contentType: '', size: 0, dataBase64: '' });
        renderMultipart(r);
      }
      Store.save(); updateFlags(r);
    };
    list.onclick = e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { r.multipart.splice(Number(rm.dataset.rm), 1); Store.save(); renderMultipart(r); updateFlags(r); return; }
      const clear = e.target.closest('[data-clearfile]');
      if (clear) {
        Object.assign(r.multipart[Number(clear.dataset.clearfile)], { filename: '', contentType: '', size: 0, dataBase64: '' });
        Store.save(); renderMultipart(r); return;
      }
      const pick = e.target.closest('[data-pick]');
      if (pick) pickFileInto(r, Number(pick.dataset.pick));
    };
  }

  function pickFileInto(r, index) {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = () => {
      const file = input.files[0]; if (!file) return;
      if (file.size > 8 * 1024 * 1024) { toast('File too large (max 8 MB) — localStorage can\'t hold it', 'err'); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const f = r.multipart[index]; if (!f) return;
        f.filename = file.name;
        f.contentType = file.type || 'application/octet-stream';
        f.size = file.size;
        f.dataBase64 = String(reader.result).split(',')[1] || '';
        const saved = Store.save();
        renderMultipart(r); updateFlags(r);
        if (!saved) {
          Object.assign(f, { filename: '', contentType: '', size: 0, dataBase64: '' });
          Store.save(); renderMultipart(r);
          toast('Could not persist this file — localStorage is full. Try a smaller file or remove other large fields.', 'err');
        } else if (file.size > 2 * 1024 * 1024) {
          toast('File attached. Note: files over ~2 MB eat localStorage quickly — Export regularly.', '');
        } else {
          toast(`${file.name} attached`, 'ok');
        }
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }

  $('#btnMpAddText').addEventListener('click', () => {
    const found = cur(); if (!found) return;
    (found.request.multipart ||= []).push({ id: Mock.uuid(), enabled: true, type: 'text', key: '', value: '' });
    Store.save(); renderMultipart(found.request);
  });
  $('#btnMpAddFile').addEventListener('click', () => {
    const found = cur(); if (!found) return;
    (found.request.multipart ||= []).push({ id: Mock.uuid(), enabled: true, type: 'file', key: 'file', filename: '', contentType: '', size: 0, dataBase64: '' });
    Store.save(); renderMultipart(found.request);
  });
  $('#authType').addEventListener('change', e => {
    const found = cur(); if (!found) return;
    found.request.auth.type = e.target.value; Store.save();
    renderAuthFields(found.request); updateFlags(found.request);
  });
  $('#btnBeautify').addEventListener('click', () => {
    const found = cur(); if (!found) return;
    try {
      found.request.body = JSON.stringify(JSON.parse(found.request.body), null, 2);
      $('#reqBody').value = found.request.body; Store.save(); toast('Formatted', 'ok');
    } catch { toast('Body is not valid JSON', 'err'); }
  });
  $('#reqFolder').addEventListener('change', e => {
    const found = cur(); if (!found) return;
    found.request.folderId = e.target.value || null;
    Store.save(); renderSidebar(); renderRequest();
  });
  $('#btnSaveReq').addEventListener('click', () => { Store.save(); toast('Saved — everything auto-saves to localStorage anyway', 'ok'); });
  $('#btnCurl').addEventListener('click', () => {
    const found = cur(); if (!found) return;
    copy(Engine.toCurl(Engine.buildRequest(found.request, found.collection)), 'cURL copied');
  });

  // tabs
  $('#reqTabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('#reqTabs button').forEach(x => x.classList.toggle('active', x === b));
    $$('.editor-top .tabpane').forEach(p => p.classList.toggle('active', p.dataset.tab === b.dataset.tab));
  });

  /* --- empty JSON field detection + fill suggestion --- */
  function updateMockSuggest(r) {
    const bar = $('#mockSuggest');
    if (!r || r.bodyType !== 'json' || !r.body.trim()) { bar.style.display = 'none'; return; }
    const empty = Engine.findEmptyJsonFields(r.body);
    if (!empty || !empty.length) { bar.style.display = 'none'; return; }
    const names = empty.slice(0, 6).map(f => f.path).join(', ') + (empty.length > 6 ? ` +${empty.length - 6} more` : '');
    bar.style.display = '';
    bar.innerHTML = `✱ ${empty.length} empty field${empty.length > 1 ? 's' : ''} (${esc(names)}) — ` +
      (r.autoMockEmpty !== false
        ? `will be <b>auto-mocked at send time</b>. Replace with real data for stable, meaningful tests. `
        : `auto-mock is off; the request will send them empty. `) +
      `<button class="ghost" id="btnFillMock" style="padding:2px 8px">Fill with mock values now</button>`;
    $('#btnFillMock').onclick = () => {
      const res = Engine.autoMockJson(r.body);
      r.body = res.body;
      $('#reqBody').value = r.body;
      Store.save(); updateFlags(r); updateMockSuggest(r);
      toast(`Filled ${res.filled.length} field(s) with mock data — review and swap in real values where it matters`, 'ok');
    };
  }

  $('#autoMockToggle').addEventListener('change', e => {
    const found = cur(); if (!found) return;
    found.request.autoMockEmpty = e.target.checked;
    Store.save(); updateMockSuggest(found.request);
  });

  /* --- send --- */
  let lastResp = null;
  async function sendCurrent() {
    const found = cur(); if (!found) return;
    const { collection, request: r } = found;
    if (!r.url.trim()) { toast('Enter a URL first', 'err'); return; }

    const btn = $('#btnSend');
    btn.disabled = true; btn.classList.add('busy'); btn.textContent = 'Sending…';
    try {
      const { built, resp, tests, logs, autoMocked } = await Engine.execute(r, collection);
      lastResp = { resp, tests, logs, built, autoMocked };
      renderResponse(resp, tests, logs, autoMocked);
      if (autoMocked && autoMocked.length) toast(`✱ Auto-mocked ${autoMocked.length} empty field(s): ${autoMocked.slice(0,4).map(f => f.path).join(', ')}${autoMocked.length > 4 ? '…' : ''} — update the Body with real data`, '');
      Store.pushHistory({
        at: Date.now(), name: r.name, method: r.method, url: built.url,
        status: resp.ok ? resp.status : null,
        headers: r.headers, bodyType: r.bodyType, body: r.body
      });
      if (sidebarMode === 'history') renderSidebar();
    } catch (e) {
      toast('Send failed: ' + e.message, 'err');
    } finally {
      btn.disabled = false; btn.classList.remove('busy'); btn.textContent = 'Send';
    }
  }
  $('#btnSend').addEventListener('click', sendCurrent);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && S.ui.view === 'request') { e.preventDefault(); sendCurrent(); }
  });

  let respTab = 'body', respRaw = false;
  function renderResponse(resp, tests, logs, autoMocked) {
    const head = $('#respHead');
    const panel = $('#respPanel');

    if (!resp.ok) {
      panel.style.setProperty('--rail-color', 'var(--fail)');
      panel.style.setProperty('--rail-glow', 'rgba(248,113,113,.45)');
      head.innerHTML = `<span class="pill s5">NETWORK ERROR</span><span class="meta">${fmtMs(resp.time)}</span>`;
      $('#respBody').innerHTML = `<pre class="code" style="color:var(--fail)">${esc(resp.error)}</pre>
        <p class="hint">Check the URL, your connectivity, or whether the API requires a VPN/auth.</p>`;
      return;
    }
    const cls = 's' + Math.floor(resp.status / 100);
    const color = resp.status < 300 ? 'var(--pass)' : resp.status < 400 ? 'var(--m-put)' : resp.status < 500 ? 'var(--warn)' : 'var(--fail)';
    panel.style.setProperty('--rail-color', color);
    panel.style.setProperty('--rail-glow', color.replace(')', ',.45)').replace('var(--pass)', 'rgba(52,211,153,.45)').replace('var(--fail)', 'rgba(248,113,113,.45)').replace('var(--warn)', 'rgba(251,191,36,.45)').replace('var(--m-put)', 'rgba(96,165,250,.45)'));

    const passed = tests.filter(t => t.pass).length;
    const testBadge = tests.length
      ? `<span class="meta" style="color:${passed === tests.length ? 'var(--pass)' : 'var(--fail)'}">Tests <b>${passed}/${tests.length}</b></span>` : '';

    const mockChip = (autoMocked && autoMocked.length)
      ? `<span class="meta" style="color:var(--warn)" title="These empty body fields were filled with mock data for this send only — put real values in the Body tab for stable tests">✱ auto-mocked: ${esc(autoMocked.map(f => f.path).slice(0, 3).join(', '))}${autoMocked.length > 3 ? '…' : ''}</span>` : '';
    head.innerHTML = `
      <span class="pill ${cls}">${resp.status} ${esc(resp.statusText)}</span>
      <span class="meta">⏱ <b>${fmtMs(resp.time)}</b></span>
      <span class="meta">⇩ <b>${fmtBytes(resp.size)}</b></span>
      ${testBadge}${mockChip}
      <div class="resp-tabs">
        <button data-rt="body" class="${respTab === 'body' ? 'active' : ''}">Body</button>
        <button data-rt="headers" class="${respTab === 'headers' ? 'active' : ''}">Headers (${Object.keys(resp.headers).length})</button>
        <button data-rt="tests" class="${respTab === 'tests' ? 'active' : ''}">Tests (${tests.length})</button>
        <button data-rt="raw" title="Toggle pretty/raw">${respRaw ? 'Pretty' : 'Raw'}</button>
        <button data-rt="copy" title="Copy body">⧉</button>
      </div>`;

    head.querySelector('.resp-tabs').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const rt = b.dataset.rt;
      if (rt === 'copy') { copy(resp.body, 'Response body copied'); return; }
      if (rt === 'raw') { respRaw = !respRaw; }
      else respTab = rt;
      renderResponse(resp, tests, logs, autoMocked);
    };

    const bodyEl = $('#respBody');
    if (respTab === 'headers') {
      bodyEl.innerHTML = `<pre class="code">${Object.entries(resp.headers).map(([k, v]) => `<span class="json-key">${esc(k)}</span>: ${esc(v)}`).join('\n')}</pre>`;
    } else if (respTab === 'tests') {
      bodyEl.innerHTML = (tests.length ? tests.map(t => `
        <div class="test-result ${t.pass ? 'pass' : 'fail'}">
          <span class="dot">${t.pass ? '●' : '●'}</span>
          <span class="nm">${esc(t.name)}</span>
          <span class="act">${t.pass ? 'passed' : 'got: ' + esc(t.actual)}</span>
        </div>`).join('') : '<div class="empty">No assertions on this request — add some in the Tests tab.</div>')
        + (logs && logs.length ? `<pre class="code" style="margin-top:10px;color:var(--text-dim)">${esc(logs.join('\n'))}</pre>` : '');
    } else {
      const looksJson = /^[\[{"]/.test((resp.body || '').trim());
      bodyEl.innerHTML = `<pre class="code">${respRaw || !looksJson ? esc(resp.body || '(empty body)') : highlightJson(resp.body)}</pre>`;
    }
  }

  /* ============================================================
     COLLECTION RUNNER
  ============================================================ */
  let lastReport = null;
  function renderRunnerSelects() {
    $('#runCollection').innerHTML = S.collections.flatMap(c => {
      const opts = [`<option value="${c.id}">${esc(c.name)} — all (${c.requests.length})</option>`];
      (c.folders || []).forEach(f => {
        const n = c.requests.filter(r => r.folderId === f.id).length;
        opts.push(`<option value="${c.id}::${f.id}">${esc(c.name)} / 📁 ${esc(f.name)} (${n})</option>`);
      });
      return opts;
    }).join('');
  }
  function resolveRunScope(value) {
    const [colId, folderId] = String(value).split('::');
    const base = Store.getCollection(colId);
    if (!base) return null;
    if (!folderId) return base;
    const f = (base.folders || []).find(x => x.id === folderId);
    return { ...base, name: `${base.name} / ${f ? f.name : 'folder'}`, requests: base.requests.filter(r => r.folderId === folderId) };
  }

  $('#btnRun').addEventListener('click', async () => {
    const col = resolveRunScope($('#runCollection').value);
    if (!col || !col.requests.length) { toast('Pick a collection or folder that has requests', 'err'); return; }
    const iterations = Math.max(1, Number($('#runIterations').value) || 1);
    const total = col.requests.length * iterations;
    const log = $('#runLog'); log.innerHTML = '';
    $('#runSummaryCard').style.display = 'none';
    $('#btnRun').disabled = true;
    $('#runProgress').style.width = '0%';
    let done = 0;

    lastReport = await Engine.runCollection(col, {
      iterations,
      delayMs: Number($('#runDelay').value) || 0,
      stopOnFailure: $('#runStopOnFail').checked
    }, entry => {
      done++;
      $('#runProgress').style.width = (done / total * 100) + '%';
      const ok = !entry.error && entry.failed === 0;
      const row = document.createElement('div');
      row.className = 'run-row';
      row.innerHTML = `
        <span class="t">#${entry.iteration}</span>
        <span class="method-chip m-${esc(entry.method)}">${esc(entry.method)}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(entry.url)}">${esc(entry.name)}</span>
        <span class="t">${entry.status ?? '—'}</span>
        <span class="t">${fmtMs(entry.time || 0)}</span>
        <span class="badge ${ok ? 'ok' : 'ko'}">${entry.error ? 'ERROR' : `${entry.passed}/${entry.passed + entry.failed} pass`}</span>
        ${entry.autoMocked && entry.autoMocked.length ? `<span style="grid-column:1/-1;color:var(--warn);font-size:11.5px">✱ auto-mocked: ${esc(entry.autoMocked.join(', '))} — replace with real data</span>` : ''}
        ${entry.tests.length || entry.error ? `<details><summary>details</summary><div style="margin-top:6px">${
          entry.error ? `<div class="test-result fail"><span class="dot">●</span><span class="nm">${esc(entry.error)}</span></div>` :
          entry.tests.map(t => `<div class="test-result ${t.pass ? 'pass' : 'fail'}"><span class="dot">●</span><span class="nm">${esc(t.name)}</span><span class="act">${t.pass ? 'passed' : 'got: ' + esc(t.actual)}</span></div>`).join('')
        }</div></details>` : ''}`;
      log.appendChild(row);
      log.parentElement.scrollTop = log.parentElement.scrollHeight;
    });

    $('#btnRun').disabled = false;
    $('#btnExportReport').disabled = false;
    const T = lastReport.totals;
    $('#runSummaryCard').style.display = '';
    $('#runSummary').innerHTML = `
      <div class="stat"><div class="v">${T.requests}</div><div class="l">Requests</div></div>
      <div class="stat good"><div class="v">${T.passed}</div><div class="l">Assertions passed</div></div>
      <div class="stat ${T.failed ? 'bad' : ''}"><div class="v">${T.failed}</div><div class="l">Assertions failed</div></div>
      <div class="stat ${T.errors ? 'bad' : ''}"><div class="v">${T.errors}</div><div class="l">Network errors</div></div>
      <div class="stat accent"><div class="v">${fmtMs(T.timeMs)}</div><div class="l">Total time</div></div>`;
    toast(T.failed || T.errors ? 'Run finished with failures' : 'Run finished — all green', T.failed || T.errors ? 'err' : 'ok');
  });

  $('#btnExportReport').addEventListener('click', () => {
    if (!lastReport) return;
    download(`run-report-${Date.now()}.json`, JSON.stringify(lastReport, null, 2));
  });

  /* ============================================================
     PERFORMANCE
  ============================================================ */
  let perfCancel = null;
  function renderPerfSelects() {
    $('#perfCollection').innerHTML = S.collections.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    renderPerfReqs();
  }
  function renderPerfReqs() {
    const col = Store.getCollection($('#perfCollection').value);
    $('#perfRequest').innerHTML = (col?.requests || []).map(r => `<option value="${r.id}">${esc(r.method)} · ${esc(r.name)}</option>`).join('');
  }
  $('#perfCollection').addEventListener('change', renderPerfReqs);

  $('#btnPerf').addEventListener('click', async () => {
    const col = Store.getCollection($('#perfCollection').value);
    const req = col?.requests.find(r => r.id === $('#perfRequest').value);
    if (!req) { toast('Pick a request to load-test', 'err'); return; }
    const iterations = Math.min(5000, Math.max(1, Number($('#perfIterations').value) || 50));
    const concurrency = Math.min(100, Math.max(1, Number($('#perfConcurrency').value) || 5));

    $('#btnPerf').disabled = true; $('#btnPerfCancel').disabled = false;
    $('#perfProgress').style.width = '0%';
    $('#perfStatsCard').style.display = 'none';
    $('#perfChartsCard').style.display = 'none';

    const { run, cancel } = await Engine.runPerformance(req, col, { iterations, concurrency },
      (done, total) => { $('#perfProgress').style.width = (done / total * 100) + '%'; });
    perfCancel = cancel;

    const { samples, stats } = await run;
    perfCancel = null;
    $('#btnPerf').disabled = false; $('#btnPerfCancel').disabled = true;

    $('#perfStatsCard').style.display = '';
    $('#perfStats').innerHTML = `
      <div class="stat"><div class="v">${stats.total}</div><div class="l">Requests</div></div>
      <div class="stat good"><div class="v">${stats.success}</div><div class="l">Success</div></div>
      <div class="stat ${stats.errors ? 'bad' : ''}"><div class="v">${stats.errorRate.toFixed(1)}%</div><div class="l">Error rate</div></div>
      <div class="stat accent"><div class="v">${stats.rps.toFixed(1)}</div><div class="l">Req / sec</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.avg)}</div><div class="l">Avg</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.min)}</div><div class="l">Min</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.p50)}</div><div class="l">p50</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.p90)}</div><div class="l">p90</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.p95)}</div><div class="l">p95</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.p99)}</div><div class="l">p99</div></div>
      <div class="stat"><div class="v">${fmtMs(stats.max)}</div><div class="l">Max</div></div>`;

    $('#perfChartsCard').style.display = '';
    drawLatencyChart($('#chartLatency'), samples);
    drawHistogram($('#chartHist'), samples);
    toast('Performance run complete', 'ok');
  });
  $('#btnPerfCancel').addEventListener('click', () => { if (perfCancel) { perfCancel.flag = true; toast('Cancelling after in-flight requests…'); } });

  const cssVar = (n, fb) => (getComputedStyle(document.documentElement).getPropertyValue(n) || fb || '').trim() || fb;
  function chartCtx(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }
  function drawLatencyChart(canvas, samples) {
    const { ctx, w, h } = chartCtx(canvas);
    const data = samples.slice().sort((a, b) => a.i - b.i);
    const max = Math.max(...data.map(s => s.time), 1);
    const pad = 34;
    ctx.strokeStyle = cssVar('--line-soft', '#262E45'); ctx.fillStyle = cssVar('--text-faint', '#6B7492'); ctx.font = '10px monospace';
    for (let g = 0; g <= 4; g++) {
      const y = pad + (h - pad * 1.6) * g / 4;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - 8, y); ctx.stroke();
      ctx.fillText(Math.round(max * (1 - g / 4)) + 'ms', 2, y + 3);
    }
    ctx.beginPath();
    data.forEach((s, i) => {
      const x = pad + (w - pad - 12) * (data.length === 1 ? 0.5 : i / (data.length - 1));
      const y = pad + (h - pad * 1.6) * (1 - s.time / max);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = cssVar('--accent', '#8B7CF8'); ctx.lineWidth = 1.6; ctx.stroke();
    data.forEach((s, i) => {
      if (s.status >= 200 && s.status < 400) return;
      const x = pad + (w - pad - 12) * (data.length === 1 ? 0.5 : i / (data.length - 1));
      const y = pad + (h - pad * 1.6) * (1 - s.time / max);
      ctx.fillStyle = cssVar('--fail', '#F87171'); ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fill();
    });
  }
  function drawHistogram(canvas, samples) {
    const { ctx, w, h } = chartCtx(canvas);
    const times = samples.filter(s => s.status >= 200 && s.status < 400).map(s => s.time);
    if (!times.length) { ctx.fillStyle = cssVar('--text-faint', '#6B7492'); ctx.fillText('No successful samples', 20, 30); return; }
    const bins = 24, min = Math.min(...times), max = Math.max(...times) || 1;
    const counts = new Array(bins).fill(0);
    times.forEach(t => counts[Math.min(bins - 1, Math.floor((t - min) / ((max - min) || 1) * bins))]++);
    const peak = Math.max(...counts);
    const pad = 30, bw = (w - pad - 12) / bins;
    ctx.font = '10px monospace';
    counts.forEach((c, i) => {
      const bh = (h - pad * 1.6) * c / peak;
      ctx.fillStyle = cssVar('--accent', '#8B7CF8');
      ctx.fillRect(pad + i * bw + 1, h - pad - bh, bw - 2, bh);
    });
    ctx.fillStyle = cssVar('--text-faint', '#6B7492');
    ctx.fillText(Math.round(min) + 'ms', pad, h - 8);
    ctx.fillText(Math.round(max) + 'ms', w - 52, h - 8);
  }

  /* ============================================================
     MOCK DATA VIEW
  ============================================================ */
  let mockFields = [
    { name: 'id', type: 'uuid' }, { name: 'name', type: 'fullName' },
    { name: 'email', type: 'email' }, { name: 'city', type: 'city' }, { name: 'active', type: 'boolean' }
  ];
  let lastMock = null;

  function renderMockView() {
    $('#mockFields').innerHTML = mockFields.map((f, i) => `
      <div class="mock-row" data-i="${i}">
        <input type="text" value="${esc(f.name)}" placeholder="field name" data-f="name" />
        <select data-f="type">
          <option value="index" ${f.type === 'index' ? 'selected' : ''}>Row number</option>
          ${Object.entries(Mock.fieldTypes).map(([k, d]) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${d.label}</option>`).join('')}
        </select>
        <button class="ghost icon" data-rm="${i}">✕</button>
      </div>`).join('');

    $('#mockFields').oninput = e => {
      const i = Number(e.target.closest('.mock-row')?.dataset.i);
      if (!Number.isNaN(i)) mockFields[i][e.target.dataset.f] = e.target.value;
    };
    $('#mockFields').onclick = e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { mockFields.splice(Number(rm.dataset.rm), 1); renderMockView(); }
    };

    $('#dynTable').innerHTML = Object.entries(Mock.dynamics).map(([k, gen]) =>
      `<div class="dyn-item" data-var="${k}" title="Click to copy {{${k}}}"><span class="k">{{${k}}}</span><span class="ex">${esc(gen())}</span></div>`).join('');
    $('#dynTable').onclick = e => {
      const it = e.target.closest('[data-var]');
      if (it) copy(`{{${it.dataset.var}}}`, `{{${it.dataset.var}}} copied — paste it into any URL, header or body`);
    };
  }

  $('#btnAddMockField').addEventListener('click', () => { mockFields.push({ name: '', type: 'word' }); renderMockView(); });
  $('#btnGenMock').addEventListener('click', () => {
    const count = Math.min(1000, Math.max(1, Number($('#mockCount').value) || 5));
    lastMock = Mock.generateDataset(mockFields.filter(f => f.name), count);
    $('#mockPreview').innerHTML = highlightJson(JSON.stringify(lastMock, null, 2));
    $('#btnCopyMock').disabled = $('#btnDownloadMock').disabled = false;
    toast(`${count} row(s) generated`, 'ok');
  });
  $('#btnCopyMock').addEventListener('click', () => copy(JSON.stringify(lastMock, null, 2), 'Mock data copied'));
  $('#btnDownloadMock').addEventListener('click', () => download(`mock-data-${Date.now()}.json`, JSON.stringify(lastMock, null, 2)));

  /* ============================================================
     ENVIRONMENTS
  ============================================================ */
  let selectedEnvId = S.activeEnvId;

  function renderEnvTopbar() {
    $('#envSelect').innerHTML = '<option value="">No environment</option>' +
      S.environments.map(e => `<option value="${e.id}" ${e.id === S.activeEnvId ? 'selected' : ''}>${esc(e.name)}</option>`).join('');
  }
  $('#envSelect').addEventListener('change', e => {
    S.activeEnvId = e.target.value || null; Store.save();
    updateVarWarn(); renderEnvView();
    toast(`Active environment: ${Store.activeEnv()?.name || 'none'}`);
  });

  function objToRows(obj) { return Object.entries(obj).map(([key, value]) => ({ key, value, enabled: true })); }
  function rowsToObj(rows) { const o = {}; rows.forEach(r => { if (r.key) o[r.key] = r.value; }); return o; }

  function renderEnvView() {
    renderEnvTopbar();
    if (!S.environments.find(e => e.id === selectedEnvId)) selectedEnvId = S.environments[0]?.id || null;
    $('#envList').innerHTML = S.environments.map(e => `
      <span class="env-tag ${e.id === selectedEnvId ? 'sel' : ''}" data-env="${e.id}">
        ${e.id === S.activeEnvId ? '<span class="on">●</span>' : ''}${esc(e.name)}
        <span style="color:var(--text-faint);font-weight:400">${Object.keys(e.vars).length}</span>
      </span>`).join('') || '<span class="hint">No environments yet.</span>';

    const env = S.environments.find(e => e.id === selectedEnvId);
    $('#envVarsTitle').textContent = env ? `Variables — ${env.name}` : 'Variables';
    if (env) {
      const rows = objToRows(env.vars);
      renderKV($('#envVars'), rows, 'env');
      const sync = () => { env.vars = rowsToObj(rows); Store.save(); updateVarWarn(); };
      $('#envVars').addEventListener('input', sync);
      $('#envVars').addEventListener('click', sync);
    } else $('#envVars').innerHTML = '<div class="empty">Select or create an environment.</div>';

    const gRows = objToRows(S.globals);
    renderKV($('#globalVars'), gRows, 'globals');
    const gSync = () => { S.globals = rowsToObj(gRows); Store.state.globals = S.globals; Store.save(); updateVarWarn(); };
    $('#globalVars').addEventListener('input', gSync);
    $('#globalVars').addEventListener('click', gSync);
  }

  $('#envList').addEventListener('click', e => {
    const tag = e.target.closest('[data-env]');
    if (tag) { selectedEnvId = tag.dataset.env; renderEnvView(); }
  });
  $('#btnNewEnv').addEventListener('click', () => {
    const name = prompt('Environment name:', 'Production');
    if (!name) return;
    const env = Store.blankEnv(name);
    S.environments.push(env); selectedEnvId = env.id;
    if (!S.activeEnvId) S.activeEnvId = env.id;
    Store.save(); renderEnvView();
  });
  $('#btnActivateEnv').addEventListener('click', () => {
    if (!selectedEnvId) return;
    S.activeEnvId = selectedEnvId; Store.save(); renderEnvView(); updateVarWarn();
    toast(`Active environment: ${Store.activeEnv()?.name}`, 'ok');
  });
  $('#btnRenameEnv').addEventListener('click', () => {
    const env = S.environments.find(e => e.id === selectedEnvId); if (!env) return;
    const name = prompt('Rename environment:', env.name);
    if (name) { env.name = name; Store.save(); renderEnvView(); }
  });
  $('#btnDeleteEnv').addEventListener('click', () => {
    const env = S.environments.find(e => e.id === selectedEnvId); if (!env) return;
    if (!confirm(`Delete environment "${env.name}"?`)) return;
    S.environments = S.environments.filter(e => e.id !== env.id);
    Store.state.environments = S.environments;
    if (S.activeEnvId === env.id) S.activeEnvId = S.environments[0]?.id || null;
    selectedEnvId = S.environments[0]?.id || null;
    Store.save(); renderEnvView();
  });

  /* ============================================================
     SWAGGER IMPORT
  ============================================================ */
  const modal = $('#swaggerModal');
  $('#btnImportSwagger').addEventListener('click', () => { modal.classList.add('open'); $('#swaggerUrl').focus(); });
  $('#swaggerCancel').addEventListener('click', () => modal.classList.remove('open'));
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('open'); });

  $('#swaggerGo').addEventListener('click', async () => {
    const url = $('#swaggerUrl').value.trim();
    const raw = $('#swaggerJson').value.trim();
    const btn = $('#swaggerGo');
    btn.disabled = true; btn.textContent = 'Importing…';
    try {
      let spec;
      if (raw) spec = JSON.parse(raw);
      else if (url) spec = await Engine.fetchSpec(url);
      else throw new Error('Provide a spec URL or paste the JSON.');

      const col = Engine.importSwagger(spec);
      S.collections.push(col);
      openCols.add(col.id);
      S.ui.activeCollectionId = col.id;
      S.ui.activeRequestId = col.requests[0]?.id || null;
      Store.save();
      modal.classList.remove('open');
      $('#swaggerUrl').value = ''; $('#swaggerJson').value = '';
      renderSidebar(); renderRequest(); setView('request');
      toast(`Imported "${col.name}" — ${col.requests.length} requests created`, 'ok');
    } catch (e) {
      toast('Import failed: ' + e.message, 'err');
    } finally {
      btn.disabled = false; btn.textContent = 'Create collection';
    }
  });

  /* ============================================================
     WORKSPACE EXPORT / IMPORT
  ============================================================ */
  function download(filename, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
  }
  $('#btnExport').addEventListener('click', () => download(`api-studio-workspace-${Date.now()}.json`, Store.exportAll()));
  $('#btnImport').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      Store.importAll(await f.text());
      location.reload();
    } catch (err) { toast('Import failed: ' + err.message, 'err'); }
  });

  /* ============================================================
     WEBSOCKET
  ============================================================ */
  let wsBridge = null, wsMsgs = [];
  let wsCfg = { url: '', protocols: '', insecure: false, headers: [] };

  function renderWsView() {
    const savedSel = $('#wsSaved').value;
    $('#wsSaved').innerHTML = '<option value="">— unsaved —</option>' + S.ws.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    $('#wsSaved').value = savedSel || '';
    $('#wsUrl').value = wsCfg.url;
    $('#wsProtocols').value = wsCfg.protocols;
    $('#wsInsecure').checked = !!wsCfg.insecure;
    renderKV($('#wsHeaders'), wsCfg.headers, 'headers');
    renderWsLog();
  }
  function wsSetStatus(txt, cls) { $('#wsStatus').innerHTML = `<span class="pill ${cls}">${esc(txt)}</span>`; }
  function wsLogPush(dir, data, size) {
    wsMsgs.unshift({ dir, ts: new Date(), data: String(data), size });
    if (wsMsgs.length > 200) wsMsgs.length = 200;
    renderWsLog();
  }
  function renderWsLog() {
    $('#wsLog').innerHTML = wsMsgs.length ? wsMsgs.map(m => `
      <div class="ws-row">
        <span class="dir ${m.dir}">${m.dir === 'in' ? '↓' : m.dir === 'out' ? '↑' : '·'}</span>
        <span class="ts">${m.ts.toLocaleTimeString()}</span>
        <span class="payload">${esc(m.data)}</span>
        <span class="sz">${m.size != null ? fmtBytes(m.size) : ''}</span>
      </div>`).join('') : '<div class="empty">Not connected.</div>';
    const rx = wsMsgs.filter(m => m.dir === 'in').length, tx = wsMsgs.filter(m => m.dir === 'out').length;
    $('#wsCounter').textContent = (rx || tx) ? `${rx} received · ${tx} sent` : '';
  }

  $('#wsUrl').addEventListener('input', e => wsCfg.url = e.target.value);
  $('#wsProtocols').addEventListener('input', e => wsCfg.protocols = e.target.value);
  $('#wsInsecure').addEventListener('change', e => wsCfg.insecure = e.target.checked);

  $('#wsConnect').addEventListener('click', () => {
    if (wsBridge) { try { wsBridge.send(JSON.stringify({ type: 'close' })); wsBridge.close(); } catch { } return; }
    const target = Store.resolveVars(wsCfg.url.trim(), null);
    if (!/^wss?:\/\//i.test(target)) { toast('Enter a ws:// or wss:// URL', 'err'); return; }
    const headers = {};
    wsCfg.headers.forEach(h => { if (h.enabled !== false && h.key) headers[Store.resolveVars(h.key, null)] = Store.resolveVars(h.value || '', null); });
    const q = new URLSearchParams({
      target, headers: JSON.stringify(headers),
      protocols: wsCfg.protocols.trim(), insecure: wsCfg.insecure ? '1' : '0'
    });
    wsBridge = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/relay/ws?${q}`);
    wsSetStatus('connecting…', 's3');
    $('#wsConnect').textContent = 'Disconnect';
    wsBridge.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'open') {
        wsSetStatus('connected' + (m.protocol ? ` · ${m.protocol}` : ''), 's2');
        $('#wsSend').disabled = false; $('#wsPing').disabled = false;
        wsLogPush('sys', 'connected → ' + target);
      }
      if (m.type === 'message') wsLogPush('in', m.binary ? `(binary, base64) ${m.data.slice(0, 160)}${m.data.length > 160 ? '…' : ''}` : m.data, m.size);
      if (m.type === 'pong') wsLogPush('sys', 'pong');
      if (m.type === 'error') { wsLogPush('sys', 'error: ' + m.error); wsSetStatus('error', 's5'); }
      if (m.type === 'close') wsLogPush('sys', `closed (${m.code}${m.reason ? ' · ' + m.reason : ''})`);
    };
    wsBridge.onclose = () => {
      wsBridge = null;
      wsSetStatus('disconnected', 's0');
      $('#wsConnect').textContent = 'Connect';
      $('#wsSend').disabled = true; $('#wsPing').disabled = true;
    };
  });
  $('#wsSend').addEventListener('click', () => {
    if (!wsBridge) return;
    const data = Store.resolveVars($('#wsComposer').value, null);
    if (!data) return;
    wsBridge.send(JSON.stringify({ type: 'send', data }));
    wsLogPush('out', data, new Blob([data]).size);
  });
  $('#wsPing').addEventListener('click', () => wsBridge && wsBridge.send(JSON.stringify({ type: 'ping' })));
  $('#wsClearLog').addEventListener('click', () => { wsMsgs = []; renderWsLog(); });

  $('#wsSave').addEventListener('click', () => {
    const name = prompt('Name this WebSocket endpoint:', wsCfg.url.replace(/^wss?:\/\//, '').slice(0, 40) || 'WS endpoint');
    if (!name) return;
    S.ws.push({ id: Mock.uuid(), name, ...JSON.parse(JSON.stringify(wsCfg)) });
    Store.save(); renderWsView(); toast('WebSocket endpoint saved', 'ok');
  });
  $('#wsSaved').addEventListener('change', e => {
    const w = S.ws.find(x => x.id === e.target.value);
    if (!w) return;
    wsCfg = JSON.parse(JSON.stringify({ url: w.url, protocols: w.protocols || '', insecure: !!w.insecure, headers: w.headers || [] }));
    renderWsView(); $('#wsSaved').value = w.id;
  });
  $('#wsDelete').addEventListener('click', () => {
    const id = $('#wsSaved').value; if (!id) return;
    const w = S.ws.find(x => x.id === id);
    if (!confirm(`Delete saved endpoint "${w.name}"?`)) return;
    S.ws = S.ws.filter(x => x.id !== id); Store.state.ws = S.ws;
    Store.save(); $('#wsSaved').value = ''; renderWsView();
  });

  /* ============================================================
     gRPC
  ============================================================ */
  let grpcCfg = { proto: '', address: 'localhost:50051', service: '', method: '', message: '{}', metadata: [], tls: false, insecure: false, timeout: 30000 };
  let grpcServices = [];

  function renderGrpcView() {
    const savedSel = $('#grpcSaved').value;
    $('#grpcSaved').innerHTML = '<option value="">— unsaved —</option>' + S.grpc.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
    $('#grpcSaved').value = savedSel || '';
    $('#grpcProto').value = grpcCfg.proto;
    $('#grpcAddress').value = grpcCfg.address;
    $('#grpcTls').checked = !!grpcCfg.tls;
    $('#grpcInsecure').checked = !!grpcCfg.insecure;
    $('#grpcTimeout').value = grpcCfg.timeout;
    $('#grpcMessage').value = grpcCfg.message;
    renderKV($('#grpcMetadata'), grpcCfg.metadata, 'headers');
    renderGrpcSelects();
  }
  function renderGrpcSelects() {
    $('#grpcCallCard').style.display = (grpcServices.length || grpcCfg.service) ? '' : 'none';
    $('#grpcService').innerHTML = grpcServices.map(sv => `<option ${sv.name === grpcCfg.service ? 'selected' : ''}>${esc(sv.name)}</option>`).join('')
      || (grpcCfg.service ? `<option selected>${esc(grpcCfg.service)}</option>` : '');
    const svc = grpcServices.find(sv => sv.name === ($('#grpcService').value || grpcCfg.service));
    $('#grpcMethod').innerHTML = (svc ? svc.methods : []).map(m => `<option ${m.name === grpcCfg.method ? 'selected' : ''}>${esc(m.name)}</option>`).join('')
      || (grpcCfg.method ? `<option selected>${esc(grpcCfg.method)}</option>` : '');
    updateStreamBadge();
  }
  const currentGrpcMethod = () => grpcServices.find(sv => sv.name === $('#grpcService').value)?.methods.find(m => m.name === $('#grpcMethod').value);
  function updateStreamBadge() {
    const m = currentGrpcMethod();
    $('#grpcStreamBadge').textContent = m ? (m.requestStream ? '⚠ client-streaming (unsupported)' : m.responseStream ? '≋ server-streaming' : '→ unary') : '';
  }
  function applyGrpcSample() {
    const m = currentGrpcMethod();
    if (m) { grpcCfg.message = JSON.stringify(m.sample ?? {}, null, 2); $('#grpcMessage').value = grpcCfg.message; }
  }

  $('#grpcProto').addEventListener('input', e => grpcCfg.proto = e.target.value);
  $('#grpcAddress').addEventListener('input', e => grpcCfg.address = e.target.value);
  $('#grpcTls').addEventListener('change', e => grpcCfg.tls = e.target.checked);
  $('#grpcInsecure').addEventListener('change', e => grpcCfg.insecure = e.target.checked);
  $('#grpcTimeout').addEventListener('input', e => grpcCfg.timeout = Number(e.target.value) || 30000);
  $('#grpcMessage').addEventListener('input', e => grpcCfg.message = e.target.value);
  $('#grpcService').addEventListener('change', () => { grpcCfg.service = $('#grpcService').value; grpcCfg.method = ''; renderGrpcSelects(); grpcCfg.method = $('#grpcMethod').value; applyGrpcSample(); });
  $('#grpcMethod').addEventListener('change', () => { grpcCfg.method = $('#grpcMethod').value; updateStreamBadge(); applyGrpcSample(); });

  $('#grpcUpload').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.proto,text/plain';
    input.onchange = async () => {
      const f = input.files[0]; if (!f) return;
      grpcCfg.proto = await f.text();
      $('#grpcProto').value = grpcCfg.proto;
      toast(`${f.name} loaded — now Parse proto`, 'ok');
    };
    input.click();
  });

  $('#grpcParse').addEventListener('click', async () => {
    grpcCfg.proto = $('#grpcProto').value;
    if (!grpcCfg.proto.trim()) { toast('Paste or upload a .proto first', 'err'); return; }
    const btn = $('#grpcParse'); btn.disabled = true; btn.textContent = 'Parsing…';
    try {
      const r = await fetch('/relay/grpc/describe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proto: grpcCfg.proto }) }).then(x => x.json());
      if (!r.ok) throw new Error(r.error);
      grpcServices = r.services;
      grpcCfg.service = grpcServices[0].name;
      grpcCfg.method = grpcServices[0].methods[0]?.name || '';
      renderGrpcSelects(); applyGrpcSample();
      toast(`Found ${grpcServices.length} service(s), ${grpcServices.reduce((n, sv) => n + sv.methods.length, 0)} method(s)`, 'ok');
    } catch (e) { toast('Parse failed: ' + e.message, 'err'); }
    finally { btn.disabled = false; btn.textContent = 'Parse proto ⤵'; }
  });

  $('#grpcInvoke').addEventListener('click', async () => {
    const m = currentGrpcMethod();
    let message;
    try { message = JSON.parse(Store.resolveVars($('#grpcMessage').value || '{}', null)); }
    catch (e) { toast('Message is not valid JSON: ' + e.message, 'err'); return; }
    const metadata = {};
    grpcCfg.metadata.forEach(h => { if (h.enabled !== false && h.key) metadata[Store.resolveVars(h.key, null)] = Store.resolveVars(h.value || '', null); });
    const btn = $('#grpcInvoke'); btn.disabled = true; btn.textContent = 'Invoking…';
    try {
      const r = await fetch('/relay/grpc/invoke', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proto: grpcCfg.proto, service: $('#grpcService').value, method: $('#grpcMethod').value,
          address: Store.resolveVars(grpcCfg.address, null), message, metadata,
          tls: grpcCfg.tls, insecure: grpcCfg.insecure, timeout: grpcCfg.timeout
        })
      }).then(x => x.json());
      $('#grpcRespCard').style.display = '';
      if (!r.ok) {
        $('#grpcRespTitle').textContent = `Error${r.codeName ? ` · ${r.codeName}` : ''} · ${Math.round(r.time)} ms`;
        $('#grpcResponse').innerHTML = `<span style="color:var(--fail)">${esc(r.error)}</span>` +
          (r.messages && r.messages.length ? '\n\nPartial stream:\n' + highlightJson(JSON.stringify(r.messages, null, 2)) : '');
      } else if (r.streaming) {
        $('#grpcRespTitle').textContent = `Stream · ${r.messages.length} message(s)${r.truncated ? ' (truncated)' : ''} · ${Math.round(r.time)} ms`;
        $('#grpcResponse').innerHTML = highlightJson(JSON.stringify(r.messages, null, 2));
      } else {
        $('#grpcRespTitle').textContent = `Response · ${Math.round(r.time)} ms`;
        $('#grpcResponse').innerHTML = highlightJson(JSON.stringify(r.response, null, 2));
      }
    } catch (e) { toast('Invoke failed: ' + e.message, 'err'); }
    finally { btn.disabled = false; btn.textContent = '⬡ Invoke'; }
  });

  $('#grpcSave').addEventListener('click', () => {
    const name = prompt('Name this gRPC request:', `${grpcCfg.service.split('.').pop() || 'gRPC'}.${grpcCfg.method || ''}`.replace(/\.$/, '') || 'gRPC call');
    if (!name) return;
    grpcCfg.service = $('#grpcService').value; grpcCfg.method = $('#grpcMethod').value;
    S.grpc.push({ id: Mock.uuid(), name, ...JSON.parse(JSON.stringify(grpcCfg)), services: JSON.parse(JSON.stringify(grpcServices)) });
    Store.save(); renderGrpcView(); toast('gRPC request saved', 'ok');
  });
  $('#grpcSaved').addEventListener('change', e => {
    const g = S.grpc.find(x => x.id === e.target.value);
    if (!g) return;
    const { id, name, services, ...cfg } = JSON.parse(JSON.stringify(g));
    grpcCfg = cfg;
    grpcServices = services || [];
    renderGrpcView(); $('#grpcSaved').value = g.id;
  });
  $('#grpcDelete').addEventListener('click', () => {
    const id = $('#grpcSaved').value; if (!id) return;
    const g = S.grpc.find(x => x.id === id);
    if (!confirm(`Delete saved gRPC request "${g.name}"?`)) return;
    S.grpc = S.grpc.filter(x => x.id !== id); Store.state.grpc = S.grpc;
    Store.save(); $('#grpcSaved').value = ''; renderGrpcView();
  });

  /* ============================================================
     BOOT
  ============================================================ */
  /* ---- theme ---- */
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    $('#btnTheme').textContent = t === 'light' ? '🌙' : '☀️';
    $('#btnTheme').title = t === 'light' ? 'Switch to dark theme' : 'Switch to light theme';
  }
  $('#btnTheme').addEventListener('click', () => {
    const t = (S.ui.theme || document.documentElement.dataset.theme) === 'light' ? 'dark' : 'light';
    S.ui.theme = t; Store.save(); applyTheme(t);
  });
  applyTheme(S.ui.theme || (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));

  S.collections.forEach(c => openCols.add(c.id));
  renderEnvTopbar();
  renderSidebar();
  renderRequest();
  renderMockView();
  setView(S.ui.view && ['request', 'ws', 'grpc', 'runner', 'perf', 'mock', 'env'].includes(S.ui.view) ? S.ui.view : 'request');
})();
