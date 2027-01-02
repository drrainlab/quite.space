// Terminal is a projection over the existing window, not a second router.
// showScreen owns the main column; switchView owns views inside a space.
const TERMINAL = (() => {
  const ids = ['talk', 'spaces', 'field', 'instruments', 'network'];
  const views = { talk: 'chat', spaces: 'posts', field: 'field', instruments: 'instruments' };
  const el = id => document.getElementById(id);
  const title = id => t('term.' + id);
  const dialog = el('dlgTerminal'), query = el('termQuery');
  let screen = 'conversation', started = false, pending = null, relay = null;
  let explicit = false, outsideRoom = null;
  const inRoom = () => screen === 'conversation';
  const visibleChat = () => inRoom() && !document.hidden && current === seenSpace && pubView === 'chat' ? current : null;
  let viewing = null;
  function syncAttention() {
    const room = visibleChat();
    if (room === viewing) return;
    viewing = room;
    HOST.visibleSpace(room);
    api('/api/attention/viewing', { method: 'POST', body: JSON.stringify({ space: room || '' }) })
      .catch(() => { if (viewing === room) viewing = undefined; });
  }
  const start = () => ids.includes(PLACE.start()) ? PLACE.start() : 'auto';
  const workspace = () => {
    if (screen === 'network') return screen;
    if (screen === 'catalog' || screen === 'preview') return 'spaces';
    return ids.find(id => views[id] === pubView) || 'spaces';
  };

  function update(snapshot) {
    relay = snapshot;
    if (!started) {
      started = true;
      const home = start();
      if (inRoom() && home !== 'auto') {
        if (!views[home]) showScreen(home);
        else if (current) {
          explicit = true;
          pending = { id: current, view: views[home] };
        }
      }
    }
    // A space created or joined directly from a global workspace wins.
    if (!inRoom() && current && current !== outsideRoom) showScreen('conversation');
    if (!current && inRoom()) showScreen('empty');
    paint();
  }

  function screenChanged(which) {
    started = true;
    const wasRoom = inRoom();
    screen = which;
    if (!inRoom()) {
      outsideRoom = current;
      if (wasRoom) {
        if (pubView === 'field' || pubView === 'posts') switchView('chat');
        setReading(false);
        if (compactPane === 'info') closePane();
      }
    }
    paint();
  }

  // Bind a requested projection to its target. A later deep link must not
  // inherit the map or publication requested for a different space.
  function landing(fallback) {
    const next = pending;
    pending = null;
    return next && next.id === current ? next.view : fallback;
  }

  function enter(id, view) {
    const requested = view || (explicit && inRoom() ? views[workspace()] : null);
    if (current !== id && pubView === 'field') switchView('chat');
    current = id;
    rendered(seenSpace);
    showScreen('conversation');
    pending = requested ? { id, view: requested } : null;
    if (seenSpace === id && requested) {
      pending = null;
      if (pubView !== requested) switchView(requested, false);
    }
  }

  function rendered(space) {
    const waiting = current !== space;
    const content = el('content');
    if (content.inert !== waiting) content.inert = waiting;
    content.classList.toggle('term-changing', waiting);
    syncAttention();
  }

  function open(id) {
    started = true;
    if (dialog.open) dialog.close();
    if (compactPane) setPanel(compactPane, true);
    if (id === 'network') {
      if (screen !== id) showScreen(id);
      return;
    }
    if (!current) {
      if (id === 'spaces') openDiscover();
      else showScreen('empty');
      return;
    }
    explicit = true;
    const returning = !inRoom();
    if (returning) showScreen('conversation');
    if (seenSpace !== current) pending = { id: current, view: views[id] };
    else if (pubView !== views[id]) switchView(views[id]);
    if (returning || seenSpace !== current) refresh();
    paint();
  }

  const write = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };

  function row(icon) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'term-row';
    const mark = document.createElement('span');
    mark.className = 'term-icon';
    mark.append(icon);
    const copy = document.createElement('span');
    copy.append(document.createElement('strong'), document.createElement('small'));
    btn.append(mark, copy);
    return btn;
  }

  function label(button, name, detail) {
    write(button.querySelector('strong'), name);
    write(button.querySelector('small'), detail);
  }

  function icon(id) {
    const mark = { spaces: 'layers', network: 'orbit', instruments: 'wave' }[id];
    if (mark) {
      const holder = document.createElement('span');
      holder.innerHTML = spaceIconSVG(mark, 24);
      return holder.firstElementChild;
    }
    const icons = el('spaceViewIcons').content;
    return icons.querySelector('[data-view="' + views[id] + '"]').cloneNode(true);
  }

  function paint() {
    syncAttention();
    if (typeof TALK !== 'undefined') TALK.sync();
    const active = workspace();
    write(el('termCurrent'), screen === 'signals' ? t('ui.sig.title') : title(active));
    if (screen === 'network') paintNetwork();
    if (!dialog.open) return;
    const sp = currentSpace();
    const hints = {
      talk: sp ? spaceName(sp) : t('term.talkHint'),
      spaces: t('term.spacesHint'),
      field: t('term.fieldHint'),
      instruments: t('term.instrumentsHint'),
      network: el('connText').textContent,
    };
    for (const id of ids) {
      const btn = el('term-' + id);
      label(btn, title(id), hints[id]);
      btn.setAttribute('aria-current', String(id === active && screen !== 'signals'));
    }
    write(el('termSignalCount'), QR.unseen > 0 ? String(QR.unseen) : '');
  }

  // Only names and the previews already available to Navigator. No query
  // leaves this window, and a poll never replaces a focused result.
  function search() {
    const term = query.value.trim().toLocaleLowerCase();
    const results = el('termResults');
    results.replaceChildren();
    results.hidden = !term;
    el('termWorkspaces').hidden = !!term;
    if (!term) return;
    for (const sp of spacesCache) {
      const name = spaceName(sp), preview = sp.last?.text || '';
      if (![name, preview].some(s => s.toLocaleLowerCase().includes(term))) continue;
      const avatar = document.createElement('span');
      avatar.innerHTML = spaceAvatarSVG(sp, 32);
      const btn = row(avatar);
      label(btn, name, preview);
      btn.onclick = () => {
        if (!spacesCache.some(item => item.id === sp.id)) return search();
        dialog.close();
        NAV.onOpen(sp.id, 'chat');
      };
      results.append(btn);
    }
    if (!results.childElementCount) results.textContent = t('term.none');
  }

  function show() {
    if (dialog.open || document.querySelector('dialog[open]')) return;
    query.value = '';
    search();
    el('termStart').value = start();
    dialog.showModal();
    paint();
    el('termChoices').scrollTop = 0;
    if (compactScreen()) el('termClose').focus({ preventScroll: true });
    else query.focus();
  }

  function keys(event) {
    if (event.isComposing || event.target === el('termStart')) return;
    if (event.key === 'Enter' && event.target === query) {
      event.preventDefault();
      if (query.value.trim()) el('termResults').querySelector('button')?.click();
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const choices = [...el('termChoices').querySelectorAll('div:not([hidden]) > button')];
    if (!choices.length) return;
    event.preventDefault();
    const i = choices.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? i + 1 : (i < 0 ? choices.length - 1 : i - 1);
    (choices[next] || query).focus();
  }

  function paintNetwork() {
    const { lan = {}, radio = {}, connectivity = {} } = status || {};
    const mode = connectivity.mode || 'auto';
    const wide = mode === 'auto' || mode === 'internet';
    const rf = mode === 'auto' || mode === 'radio';
    const linked = n => t('term.peers', { count: n });
    const text = (id, enabled, live, caption, detail = '') => {
      const btn = el('path-' + id);
      const known = status && !connectivity.unreadable;
      btn.classList.toggle('is-up', !!(known && enabled && live));
      label(btn, t(id === 'lan' ? 'term.lan' : 'ui.set.tab.' + id),
        !known ? title('unknown') : !enabled ? title('disabled') : caption);
      write(btn.querySelector('.term-meta'), known && enabled ? detail : '');
    };
    write(el('netHeadline'), el('connText').textContent);
    text('lan', wide, lan.bound > 0, lan.bound ? linked(lan.bound)
      : lan.listening ? title('listening') : t('conn.off'), lan.listening && lan.port ? ':' + lan.port : '');
    const reachable = relay?.active && relay.reachable === true;
    text('relay', wide && !relay?.blocked, reachable, !relay ? title('unknown')
      : reachable ? title('connected') : !relay.active || relay.reachable === false ? t('conn.off') : title('unknown'));
    const stats = radio.transfer;
    text('radio', rf, radio.connected && radio.peer_links > 0,
      radio.connected ? (radio.carrier || title('connected')) + ' · ' + linked(radio.peer_links || 0) : t('conn.off'),
      radio.connected && stats ? t('term.frames', { tx: stats.framesOut || 0, rx: stats.framesIn || 0 }) : '');
  }

  function mount() {
    for (const id of ids) {
      const btn = row(icon(id));
      btn.id = 'term-' + id;
      btn.onclick = () => open(id);
      el('termWorkspaces').append(btn);
      const option = new Option(title(id), id);
      option.dataset.i18n = 'term.' + id;
      el('termStart').append(option);
    }
    const settings = () => { showSettingsCat('relay'); openSettings(); };
    const actions = { lan: () => dlgLan.showModal(), relay: settings, radio: openGateway };
    for (const [id, action] of Object.entries(actions)) {
      const mark = document.createElement('span');
      mark.innerHTML = CONN_MARKS[id];
      const btn = row(mark.firstElementChild);
      btn.id = 'path-' + id;
      btn.onclick = action;
      const meta = document.createElement('span');
      meta.className = 'term-meta';
      btn.append(meta);
      el('netPaths').append(btn);
    }
    el('netPolicy').onclick = settings;
    el('termSwitch').onclick = show;
    el('termClose').onclick = () => dialog.close();
    el('termSignals').prepend(el('signalsBtn').querySelector('svg').cloneNode(true));
    el('termSignals').onclick = () => { dialog.close(); openSignals(); };
    el('termStart').onchange = event => PLACE.setStart(event.target.value);
    el('termCreate').onclick = openWizard;
    el('termJoin').onclick = openJoinDialog;
    query.oninput = search;
    dialog.addEventListener('keydown', keys);
    dialog.addEventListener('close', () => { query.value = ''; search(); });
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k' && !e.isComposing) {
        if (document.querySelector('dialog[open]:not(#dlgTerminal)')) return;
        e.preventDefault();
        if (dialog.open) query.focus(); else show();
      }
    });
    paint();
  }

  const ready = new Promise(resolve => document.addEventListener('DOMContentLoaded', () => {
    mount();
    resolve();
  }, { once: true }));
  return { ready, open, paint, screenChanged, inRoom, update, landing, enter, rendered, visibleChat, syncAttention };
})();
