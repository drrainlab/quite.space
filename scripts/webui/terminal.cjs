// Exercise the shipped classic scripts without a browser or a location fix.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function client(home) {
  const calls = [], fixes = [], elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', classList: { toggle() {}, remove() {} },
      querySelector: selector => element(id + selector),
      append() {}, before() {}, reset() {}, removeAttribute() {}, replaceChildren() {},
    });
    return elements.get(id);
  }
  const ctx = vm.createContext({
    window: {}, document: { getElementById: element, addEventListener() {} },
    current: 'a', seenSpace: null, pubView: 'chat', compactPane: null, status: null,
    currentSpace: () => ({ id: 'a', owned: false }), localeName: () => 'en', AbortController,
    PLACE: { start: () => home }, HOST: { visibleSpace() {} },
    api: async url => { calls.push(url); }, t: key => key, setReading() {},
    setInterval: () => 1, clearInterval() {}, localStorage: { getItem: () => '1' },
    navigator: { geolocation: { getCurrentPosition: cb => fixes.push(cb) } },
    showScreen: which => ctx.shell.screenChanged(which),
    switchView(view) { ctx.pubView = view; if (view !== 'field') ctx.fieldTeardown(); },
    refresh() {},
  });
  for (const file of ['field.js', 'terminal.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../clients/web-ui/assets', file), 'utf8'),
      ctx, { filename: file });
  }
  ctx.shell = vm.runInContext('TERMINAL', ctx);
  return { ctx, calls, fixes, shell: ctx.shell };
}

{
  const { shell } = client('future-view');
  shell.update(null);
  assert.equal(shell.landing('objects'), 'objects', 'unknown preferences preserve the space default');
}
{
  const { shell, ctx } = client('instruments');
  shell.update(null);
  assert.equal(shell.landing('chat'), 'instruments');
  ctx.pubView = 'instruments';
  shell.enter('b');
  assert.equal(shell.landing('chat'), 'instruments', 'changing rooms keeps the chosen workspace');
  shell.enter('a', 'chat');
  assert.equal(shell.landing('objects'), 'chat', 'a message target overrides the workspace');
}
{
  const { shell } = client('network');
  shell.update(null);
  shell.update(null);
  assert.equal(shell.inRoom(), false);
  shell.enter('b', 'objects');
  assert.equal(shell.inRoom(), true);
  assert.equal(shell.landing('chat'), 'objects');
}
{
  const { ctx, shell, calls } = client('auto');
  ctx.seenSpace = ctx.current;
  shell.update(null);
  assert.equal(shell.visibleChat(), 'a');
  shell.open('instruments');
  assert.equal(shell.visibleChat(), null);
  shell.open('talk');
  ctx.document.hidden = true;
  shell.syncAttention();
  assert.equal(shell.visibleChat(), null);
  assert.equal(calls.filter(path => path === '/api/attention/viewing').length, 4);
}
{
  const { shell, ctx, fixes, calls } = client('field');
  shell.update(null);
  ctx.pubView = shell.landing('chat');
  ctx.fieldOnEnter(false);
  assert.equal(fixes.length, 0, 'a launch preference is not location consent');
  ctx.fieldStartSharing();
  ctx.fieldCheckin(false);
  shell.enter('b', 'chat');
  const fix = { coords: { latitude: 0, longitude: 0 } };
  fixes[0](fix);
  fixes[1](fix);
  assert.deepEqual(calls, ['/api/spaces/a/checkin'], 'only the explicit check-in goes to the original room');
  ctx.pubView = 'field';
  ctx.fieldStartSharing();
  ctx.fieldTeardown();
  ctx.fieldStartSharing();
  fixes[2](fix);
  assert.equal(calls.length, 1, 'a revoked GPS callback must not resume when sharing restarts');
}
console.log('terminal workspace checks passed');
