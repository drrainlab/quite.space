// Space navigation: the views a space offers, in the order that space
// thinks about them.
//
// The old form was a segmented control of five glass pills, sitting
// beside the title and looking like a <select>: it hid the top-level
// architecture (a person could not see what a space can even do), and it
// put the space's OWN way of being — the map for a field space, the
// bench for a workshop — on the same footing as views that space may
// never open.
//
// SPACE MODE DECIDES (ADR-029, extended here from order to visibility).
// A space declares what it is centred on; that declaration orders the
// tabs, chooses which are worth a tab at all, and names the one creation
// act that belongs to the view on screen. Nothing below the UI reads any
// of it — the protocol has no idea these tabs exist, and a space whose
// mode this build cannot read simply gets the ordinary order.
//
// The composition is computed WHEN A SPACE OPENS, never while somebody
// works in it: navigation that rearranges itself under a moving hand is
// worse than navigation that is merely imperfect.

// navBuiltFor is the space the current strip was built for. The rebuild
// is keyed on it so a poll tick — which calls the header refresh every
// couple of seconds — cannot rearrange the tabs mid-gesture.
let navBuiltFor = null;

// Order per declared centre. The centre's own view leads; the rest
// follow in the order that mode tends to reach for them.
// UI-1 added files and links: derived views of the same log, placed
// where a messenger's hand expects them — right after the conversation.
// UX-2: MATERIALS is where a person goes to find what was published
// before — posts, files, links — one view, filters inside. The posts
// FEED still exists as a view (an article opens there); it just is not a
// tab of its own any more.
const NAV_ORDER = {
  chat: ['chat', 'materials', 'shelf', 'objects', 'field', 'posts'],
  objects: ['objects', 'chat', 'materials', 'shelf', 'field', 'posts'],
  field: ['field', 'chat', 'materials', 'objects', 'shelf', 'posts'],
  // A studio's works ARE objects (releases → tracks → sessions), so the
  // objects view is what "audio" centres on.
  audio: ['objects', 'chat', 'materials', 'shelf', 'field', 'posts'],
  telemetry: ['chat', 'objects', 'materials', 'shelf', 'field', 'posts'],
  members: ['chat', 'materials', 'shelf', 'objects', 'field', 'posts'],
};

// How many views earn a tab; the rest live behind "···". Four is what
// fits a phone without wrapping, and the fifth is nearly always the one
// this space does not use.
// UI-2, the owner looking at the strip: "show them all if possible". On a
// wide screen it is possible — the strip shares one row with the room's
// name and scrolls sideways if a long title crowds it — so every view is a
// tab and there is no overflow to open. A phone keeps four and the "···".
const NAV_TABS_PHONE = 4;
function navTabCount() {
  return (typeof compactScreen === 'function' && compactScreen()) ? NAV_TABS_PHONE : 99;
}

// The one creation act that belongs to each view. Chat has none — its
// composer is already at the bottom of the screen, and a second "write"
// button above would be a decoy. The shelf has none either: things
// arrive on it from elsewhere.
const NAV_PRIMARY = {
  posts: { label: 'ui.nav.act.post', act: () => openComposer() },
  materials: { label: 'ui.nav.act.post', act: () => openComposer() },
  objects: { label: 'ui.nav.act.object', act: () => openObjectEditor(null) },
  field: { label: 'ui.nav.act.marker', act: () => fieldArmMarker() },
};

// A quiet glyph per centre, used in the header and in the space list.
// Marks, not stickers: they take the text's colour and weight.
const NAV_MODE_GLYPH = {
  chat: '', objects: '▣', field: '⌖', audio: '♫', telemetry: '∿', members: '◇',
};

function navCentre(char) {
  const c = char && char.central;
  return NAV_ORDER[c] ? c : 'chat';
}

function navModeGlyph(char) {
  return NAV_MODE_GLYPH[navCentre(char)] || '';
}

// applySpaceNav rebuilds the tab strip for the space being opened.
// Called from the space-header refresh, which already holds the
// character; it returns the landing view so the caller can decide
// whether a fresh space should open on it.
function applySpaceNav(char) {
  const sw = document.getElementById('viewSwitch');
  if (!sw) return 'chat';
  const order = NAV_ORDER[navCentre(char)];
  const shown = order.slice(0, navTabCount());
  const hidden = order.slice(navTabCount());

  sw.innerHTML = '';
  for (const v of shown) sw.appendChild(navTab(v));

  if (hidden.length) {
    // "···" is the overflow, not a menu of extras: everything in it is a
    // real view, and opening one moves it into the strip for as long as
    // this space is open — the person's own use outranks the mode's
    // guess about what they need.
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'space-tab space-more';
    more.textContent = '···';
    more.dataset.hidden = hidden.join(',');
    more.title = hidden.map(v => t('ui.convbar.view.' + v)).join(' · ');
    more.onclick = (ev) => {
      ev.stopPropagation();
      navOpenOverflow(more, more.dataset.hidden.split(','));
    };
    sw.appendChild(more);
  }
  navMarkActive(typeof pubView !== 'undefined' ? pubView : 'chat');
  return order[0];
}

function navLabelTab(b) {
  const label = t('ui.convbar.view.' + b.dataset.v);
  b.title = label;
  b.setAttribute('aria-label', label);
}

function navTab(v) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'space-tab';
  b.dataset.v = v;
  const icons = document.getElementById('spaceViewIcons').content;
  const icon = icons.querySelector(`[data-view="${v}"]`);
  b.appendChild(icon.cloneNode(true));
  navLabelTab(b);
  b.onclick = () => switchView(v);
  return b;
}

function navOpenOverflow(anchor, hidden) {
  document.querySelectorAll('.space-more-menu').forEach(m => m.remove());
  const menu = document.createElement('div');
  menu.className = 'space-more-menu';
  for (const v of hidden) {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = t('ui.convbar.view.' + v);
    item.onclick = () => {
      menu.remove();
      switchView(v);
    };
    menu.appendChild(item);
  }
  const r = anchor.getBoundingClientRect();
  menu.style.top = Math.round(r.bottom + 4) + 'px';
  document.body.appendChild(menu);
  menu.style.left = Math.max(8, Math.min(Math.round(r.left), innerWidth - menu.offsetWidth - 8)) + 'px';
  setTimeout(() => {
    const off = () => { menu.remove(); document.removeEventListener('click', off); };
    document.addEventListener('click', off);
  }, 0);
}

// navRelabel: the strip is built once per space with the language of that
// moment, and a language switch used to leave it there — "чат · посты"
// under an English interface, "Chat · Posts" under a Russian one, with
// only a tab promoted later wearing the new tongue. Relabel in place:
// the tabs, the "···" hint, and the view's creation button.
function navRelabel() {
  document.querySelectorAll('#viewSwitch .space-tab[data-v]').forEach(navLabelTab);
  const more = document.querySelector('#viewSwitch .space-more');
  if (more && more.dataset.hidden) {
    more.title = more.dataset.hidden.split(',').filter(Boolean).map(v => t('ui.convbar.view.' + v)).join(' · ');
  }
  const sel = document.querySelector('#viewSwitch .space-tab.sel');
  if (sel && sel.dataset.v) navApplyPrimary(sel.dataset.v);
}

function navMarkActive(v) {
  // A workspace or a deep link can open a view behind the phone's overflow.
  const sw = document.getElementById('viewSwitch');
  const more = sw?.querySelector('.space-more');
  const hidden = more?.dataset.hidden?.split(',') || [];
  if (hidden.includes(v) && !sw.querySelector('.space-tab[data-v="' + v + '"]')) {
    const last = more.previousElementSibling;
    hidden[hidden.indexOf(v)] = last.dataset.v;
    last.replaceWith(navTab(v));
    more.dataset.hidden = hidden.join(',');
    more.title = hidden.map(id => t('ui.convbar.view.' + id)).join(' · ');
  }
  document.querySelectorAll('#viewSwitch .space-tab[data-v]').forEach(b => {
    const active = b.dataset.v === v;
    b.classList.toggle('sel', active);
    b.setAttribute('aria-pressed', String(active));
  });
  navApplyPrimary(v);
}

// navApplyPrimary swaps the header's one creation button to whatever the
// view on screen actually creates. A "New post" button hanging over a
// map was an action from somebody else's context.
function navApplyPrimary(v) {
  const btn = document.getElementById('viewPrimary');
  if (!btn) return;
  // The directory's own act outranks the view's: adding a space IS what
  // a catalog is for (CAT-0b), and it is offered wherever you stand.
  const addSpace = document.getElementById('addSpaceBtn');
  if (addSpace && addSpace.dataset.live === '1') {
    btn.style.display = 'none';
    return;
  }
  const p = NAV_PRIMARY[v];
  // Read-only is not a reason to hide the map or the objects — only the
  // acts. A visitor still sees everything; they are simply not offered a
  // door that answers 403.
  const writable = !document.body.classList.contains('space-readonly');
  if (!p || !writable) { btn.style.display = 'none'; return; }
  btn.style.display = '';
  btn.textContent = '+ ' + t(p.label);
  btn.onclick = () => p.act();
}
