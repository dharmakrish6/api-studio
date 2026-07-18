/* Store — every byte of workspace data lives in localStorage. Nothing leaves this machine. */
const Store = (() => {
  const KEY = 'techieqa.apistudio.v1';

  const blankRequest = (over = {}) => ({
    id: Mock.uuid(),
    name: over.name || 'New request',
    folderId: over.folderId || null,
    method: over.method || 'GET',
    url: over.url || '',
    params: over.params || [],        // {key, value, enabled}
    headers: over.headers || [],      // {key, value, enabled}
    bodyType: over.bodyType || 'none', // none | json | text | form | multipart
    body: over.body || '',
    multipart: over.multipart || [],  // {id, enabled, key, type:'text'|'file', value, filename, contentType, size, dataBase64, path}
    auth: over.auth || { type: 'none', token: '', username: '', password: '', apiKeyName: '', apiKeyValue: '', apiKeyIn: 'header' },
    tests: over.tests || [],          // {id, type, property, operator, expected, enabled}
    preScript: over.preScript || '',  // runs before the request is built/sent
    script: over.script || '',        // runs after the response arrives
    autoMockEmpty: over.autoMockEmpty !== false, // fill empty JSON body fields with mock data at send time
    docs: over.docs || ''
  });

  const blankCollection = (name = 'New collection') => ({
    id: Mock.uuid(),
    name,
    variables: {},   // collection-scoped {{vars}}
    folders: [],     // {id, name}
    requests: []     // each request may carry folderId
  });

  const blankEnv = (name = 'New environment') => ({ id: Mock.uuid(), name, vars: {} });

  const defaults = () => {
    const sample = blankCollection('Sample — JSONPlaceholder');
    sample.variables = { baseUrl: 'https://jsonplaceholder.typicode.com' };
    sample.requests = [
      blankRequest({
        name: 'List users', method: 'GET', url: '{{baseUrl}}/users',
        tests: [
          { id: Mock.uuid(), type: 'status', property: '', operator: 'equals', expected: '200', enabled: true },
          { id: Mock.uuid(), type: 'responseTime', property: '', operator: 'lessThan', expected: '2000', enabled: true },
          { id: Mock.uuid(), type: 'jsonpath', property: '[0].id', operator: 'exists', expected: '', enabled: true }
        ]
      }),
      blankRequest({
        name: 'Get user by id', method: 'GET', url: '{{baseUrl}}/users/{{userId}}',
        tests: [
          { id: Mock.uuid(), type: 'status', property: '', operator: 'equals', expected: '200', enabled: true },
          { id: Mock.uuid(), type: 'jsonpath', property: 'address.city', operator: 'exists', expected: '', enabled: true }
        ]
      }),
      blankRequest({
        name: 'Create post (mock data)', method: 'POST', url: '{{baseUrl}}/posts',
        headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
        bodyType: 'json',
        body: JSON.stringify({ title: '{{$randomSentence}}', author: '{{$randomName}}', email: '{{$randomEmail}}', userId: '{{$randomInt}}' }, null, 2),
        tests: [{ id: Mock.uuid(), type: 'status', property: '', operator: 'equals', expected: '201', enabled: true }],
        script: "// Chain values into the next request:\n// env.set('lastPostId', response.json().id);\ntest('created id returned', response.json().id !== undefined);"
      })
    ];

    const dev = blankEnv('Dev');
    dev.vars = { userId: '3', apiKey: 'dev-key-123' };
    const stage = blankEnv('Staging');
    stage.vars = { userId: '7', apiKey: 'stage-key-456' };

    return {
      collections: [sample],
      environments: [dev, stage],
      globals: {},           // always-on variables
      activeEnvId: dev.id,
      history: [],
      ui: { view: 'request', activeCollectionId: sample.id, activeRequestId: sample.requests[0].id }
    };
  };

  let state;
  try {
    state = JSON.parse(localStorage.getItem(KEY)) || defaults();
  } catch { state = defaults(); }
  if (!state.collections) state = defaults();
  // migrations for workspaces created before folders / ws / grpc existed
  state.grpc ||= [];
  state.ws ||= [];
  state.collections.forEach(c => {
    c.folders ||= [];
    c.requests.forEach(r => { if (r.folderId === undefined) r.folderId = null; });
  });

  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch (e) { console.warn('localStorage save failed (quota?):', e.message); return false; }
  };

  /* ------- lookups ------- */
  const getCollection = id => state.collections.find(c => c.id === id);
  const getRequest = id => {
    for (const c of state.collections) {
      const r = c.requests.find(r => r.id === id);
      if (r) return { collection: c, request: r };
    }
    return null;
  };
  const activeEnv = () => state.environments.find(e => e.id === state.activeEnvId) || null;

  /* ------- variable resolution -------
     Order: {{$dynamic}} → locals (pre-request vars.set) → active environment → globals → collection variables */
  function resolveVars(text, collection, locals) {
    if (typeof text !== 'string' || !text.includes('{{')) return text;
    return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (m, name) => {
      if (name.startsWith('$')) {
        const gen = Mock.dynamics[name];
        return gen ? gen() : m;
      }
      if (locals && name in locals) return locals[name];
      const env = activeEnv();
      if (env && name in env.vars) return env.vars[name];
      if (name in state.globals) return state.globals[name];
      if (collection && collection.variables && name in collection.variables) return collection.variables[name];
      return m; // leave unresolved so it's visible
    });
  }

  function unresolvedVars(text, collection) {
    const out = [];
    if (typeof text !== 'string') return out;
    const resolved = resolveVars(text, collection);
    const re = /\{\{\s*([^}]+?)\s*\}\}/g;
    let m;
    while ((m = re.exec(resolved))) out.push(m[1]);
    return out;
  }

  function pushHistory(entry) {
    state.history.unshift(entry);
    if (state.history.length > 60) state.history.length = 60;
    save();
  }

  function exportAll() {
    return JSON.stringify({
      app: 'TechieQA API Studio', version: 1, exportedAt: new Date().toISOString(),
      collections: state.collections, environments: state.environments, globals: state.globals
    }, null, 2);
  }

  function importAll(json) {
    const data = JSON.parse(json);
    if (!data.collections) throw new Error('Not a valid API Studio export file.');
    state.collections = data.collections;
    state.environments = data.environments || [];
    state.globals = data.globals || {};
    state.activeEnvId = state.environments[0]?.id || null;
    state.ui.activeCollectionId = state.collections[0]?.id || null;
    state.ui.activeRequestId = state.collections[0]?.requests[0]?.id || null;
    save();
  }

  return {
    state, save, blankRequest, blankCollection, blankEnv,
    getCollection, getRequest, activeEnv,
    resolveVars, unresolvedVars, pushHistory, exportAll, importAll,
    reset: () => { localStorage.removeItem(KEY); location.reload(); }
  };
})();
