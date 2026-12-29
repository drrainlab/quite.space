// @ts-check
// Quick links in the UI (SP-1).
//
// Two jobs, deliberately kept apart the way the node keeps them apart:
// minting a link (for a new conversation or an explicitly chosen room)
// and opening one (in join, next to the pass it is an alternative to).
//
// The one thing this file must never do is smooth over what a quick link
// costs. It is the only sharing path in the app that puts anything on a
// relay, and it is the only one that expires in minutes. Both facts are shown
// at the moment of the choice, not buried in a tooltip.

/** @typedef {{link:string, phrase:string, hint:string, space:string, title:string, expires_at:number, relay_note:string, relay?:string, segment?:boolean}} QuickLinkInfo */

/** Disable a button for the length of an await. */
async function qlBusy(btn, fn) {
  if (!btn) return fn();
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = '…';
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = was; }
}

/** The words currently on screen. Held only to copy them; never stored. */
let qlCurrent = null;
let qlPreview = null;
let qlGeneration = 0;

// Keep the bearer words in the fragment: neither the site nor HTTP
// unfurlers need them. Old quiet:// links still paste and open directly.
function qlNativeLink(raw) {
  const m = /^(?:quiet:\/\/|https:\/\/quite\.space\/join\/#)([a-z]{3,12}(?:\.[a-z]{3,12}){4})\/?$/i.exec(raw);
  return m ? 'quiet://' + m[1].toLowerCase() : '';
}

function resetLinkPreview() {
  qlGeneration++;
  qlPreview = null;
  const box = document.getElementById('joinPreview');
  box.replaceChildren();
  box.style.display = 'none';
  document.getElementById('joinWordsHint').textContent = '';
  const btn = document.getElementById('joinLinkBtn');
  btn.disabled = false;
  btn.textContent = t('ui.join.openLink');
}

function showQuickLink(raw) {
  const link = qlNativeLink(raw);
  if (!link) return false;
  document.getElementById('dlgWelcome')?.close();
  openJoinDialog();
  document.getElementById('joinAny').value = link;
  joinAnyInput();
  return true;
}

// Consume native handoffs only in the unlocked application. Never fetch
// the single-use invitation (or join it) just because a URL was opened.
if (typeof window !== 'undefined') {
  window.quietInvite = showQuickLink;
  async function takeLaunch() {
    try {
      const { link } = await api('/api/quicklinks/consume-launch', { method: 'POST' });
      if (link) showQuickLink(link);
    } catch { /* No desktop handoff on older nodes. */ }
  }
  window.addEventListener('quiet-invite', takeLaunch);
  document.addEventListener('DOMContentLoaded', takeLaunch, { once: true });
  document.addEventListener('click', event => {
    const anchor = event.target.closest?.('a[href]');
    if (anchor && showQuickLink(anchor.getAttribute('href'))) event.preventDefault();
  });
  document.getElementById('dlgJoin').addEventListener('close', resetLinkPreview);
}

// The link's kind, chosen here and described in DEVICES — see the markup
// for why that word and not "people".
let qlKind = 'just-us';
let qlApproval = '';
let qlTarget = '';

function qlSetTarget(space) {
  qlTarget = space?.id || '';
  document.getElementById('qlTitle').hidden = !!space;
  document.getElementById('qlTarget').textContent = space
    ? t('hub.link.into', { title: space.display_title || space.title || space.id.slice(0, 12) })
    : t('hub.link.new');
  document.getElementById('qlOut').style.display = qlCurrent?.target === qlTarget ? '' : 'none';
  document.getElementById('qlFeedback').textContent = '';
  qlSetKind(qlKind);
  qlLoadIssued();
}

function qlSetKind(kind) {
  qlKind = kind;
  document.querySelectorAll('#qlKind button').forEach((b) =>
    b.classList.toggle('sel', b.dataset.v === kind));
  const group = kind === 'a-few';
  document.getElementById('qlGroupOpts').hidden = !group;
  document.getElementById('qlKindNote').textContent = t(group ? 'hub.link.group' : 'hub.link.one');
}

function qlSetApproval(mode) {
  qlApproval = mode;
  document.querySelectorAll('#qlApproval button').forEach((b) =>
    b.classList.toggle('sel', b.dataset.v === mode));
}

async function mintQuickLink() {
  const btn = document.getElementById('qlMintBtn');
  if (btn.disabled) return;
  const target = qlTarget;
  if (hubIntentNow === 'space-link') {
    const space = currentSpace();
    if (!target || target !== passSpace || target !== space?.id || !space.owned || space.visibility) {
      alert(t('hub.link.changed'));
      return;
    }
  } else if (hubIntentNow !== 'new' || target) return;
  await qlBusy(btn, async () => {
    try {
      const body = target ? { space: target } : { title: document.getElementById('qlTitle').value.trim() };
      if (qlKind === 'a-few') {
        body.max_uses = Number(document.getElementById('qlMaxUses').value);
        body.ttl_hours = Number(document.getElementById('qlTtl').value);
        body.approval = qlApproval;
      }
      /** @type {QuickLinkInfo} */
      const info = await api('/api/quicklinks', { method: 'POST', body: JSON.stringify(body) });
      apStopSend();
      qlCurrent = { ...info, target };
      document.getElementById('qlFeedback').textContent = '';
      document.getElementById('qlPhrase').textContent = info.phrase;
      document.getElementById('qlLink').textContent = 'https://quite.space/join/#' + info.link.slice('quiet://'.length);
      document.getElementById('qlPhrase').classList.remove('spent');
      document.getElementById('qlDestination').textContent = t('hub.link.destination', { title: info.title || info.space.slice(0, 12) });
      document.getElementById('qlNote').textContent = info.relay
        ? t('hub.link.relay', { relay: info.relay }) + (info.segment ? ' ' + t('hub.link.radio') : '')
        : info.relay_note;
      qlTickExpiry();
      document.getElementById('qlOut').style.display = target === qlTarget ? '' : 'none';
      qlLoadIssued();
    } catch (err) {
      // The node's refusal explains itself — a missing relay, mainly — so
      // show it rather than a generic failure.
      alert(err.message);
    }
  });
}

/** Count the link down, because ten minutes is short enough to matter. */
let qlExpiryTimer = null;
function qlTickExpiry() {
  const el = document.getElementById('qlExpiry');
  if (!el || !qlCurrent) return;
  const left = qlCurrent.expires_at - Math.floor(Date.now() / 1000);
  if (left <= 0) {
    apStopSend();
    qlCurrent = null;
    el.textContent = t('hub.link.expired');
    document.getElementById('qlPhrase').classList.add('spent');
    document.getElementById('qlLink').textContent = '';
    if (qlExpiryTimer) { clearInterval(qlExpiryTimer); qlExpiryTimer = null; }
    return;
  }
  const m = Math.floor(left / 60), s = left % 60;
  el.textContent = t('hub.link.until', { time: m + ':' + String(s).padStart(2, '0') });
  if (!qlExpiryTimer) qlExpiryTimer = setInterval(qlTickExpiry, 1000);
}

async function qlCopy() {
  if (!qlCurrent || qlCurrent.target !== qlTarget || Date.now() >= qlCurrent.expires_at * 1000) return;
  const ok = await copyText(document.getElementById('qlLink').textContent);
  document.getElementById('qlFeedback').textContent = t(ok ? 'ui.me.ql.copied' : 'ui.me.ql.copyFailed');
}

function qlPlaySound() {
  if (AP_TX) { apStopSend(); return; }
  if (!qlCurrent || qlCurrent.target !== qlTarget || Date.now() >= qlCurrent.expires_at * 1000) return;
  // The frozen word list has unique four-letter prefixes. Five words
  // plus separators fit in one checked block without losing any bits.
  const words = qlCurrent.phrase.split(' ').map(w => w.slice(0, 4)).join('.');
  const msg = document.getElementById('qlFeedback');
  try {
    AP_TX = apPlay(apToBase64Url(new TextEncoder().encode(words)), apStopSend, true);
    document.getElementById('qlPlay').textContent = t('ui.dev.stop');
    msg.textContent = AP_TX.seconds.toFixed(2) + ' s';
  } catch (e) { msg.textContent = e.message; }
}

/** What this device has handed out. The words are not here — by design. */
async function qlLoadIssued() {
  const box = document.getElementById('qlIssued');
  if (!box) return;
  try {
    const r = await api('/api/quicklinks');
    const list = (r.quicklinks || []).filter(q => !qlTarget || q.space === qlTarget);
    if (!list.length) { box.innerHTML = ''; return; }
    const now = Math.floor(Date.now() / 1000);
    box.innerHTML = '<p class="hint" style="margin-top:12px">' + t('hub.link.issued') + '</p>' +
      list.slice(0, 6).map(q => {
        const live = !q.withdrawn && q.expires_at > now;
        const state = q.withdrawn ? 'withdrawn' : (live ? 'live' : 'expired');
        return `<div class="ql-row">` +
          `<span class="ql-state ${state}">${t('hub.link.' + (state === 'expired' ? 'stale' : state))}</span>` +
          `<span class="ql-note">${esc(q.note || new Date(q.issued_at * 1000).toLocaleString())}</span>` +
          // The hint is locally minted, so this one was never reachable —
          // but it is the same shape as the injectable ones (esc() is an
          // HTML escaper standing in a JavaScript string, which the
          // attribute's own HTML decode undoes), and leaving it would
          // leave a template for the next person who copies a row.
          (live ? `<button class="btn-plain" data-hint="${esc(q.hint)}"
            onclick="qlWithdraw(this.dataset.hint)">${t('pass.revoke')}</button>` : '') +
          `</div>`;
      }).join('');
  } catch { /* the list is a courtesy; its absence is not an error worth shouting */ }
}

async function qlWithdraw(hint) {
  try {
    const r = await api('/api/quicklinks/' + encodeURIComponent(hint), { method: 'DELETE' });
    if (qlCurrent?.hint === hint) {
      apStopSend();
      qlCurrent = null;
      document.getElementById('qlOut').style.display = 'none';
    }
    // Say exactly what withdrawing did, including what it could not do.
    if (r && r.note) alert(r.note);
    qlLoadIssued();
  } catch (err) { alert(err.message); }
}

// ---- the other end: opening a link ----

function joinSetMode(m) {
  document.querySelectorAll('#joinMode button').forEach(b =>
    b.classList.toggle('sel', b.dataset.m === m));
  document.getElementById('joinLinkPane').style.display = m === 'link' ? '' : 'none';
  document.getElementById('joinPassPane').style.display = m === 'pass' ? '' : 'none';
  document.getElementById('joinTitle').textContent =
    t(m === 'link' ? 'ui.join.title_link' : 'ui.join.title_pass');
}

/**
 * Tell the person how far along they are, and never correct their words for
 * them. A silently "fixed" word derives a different key and fails as "link
 * not found", which sends someone to debug their network instead of their
 * typing.
 */
async function qlOnWordsInput() {
  const el = /** @type {HTMLInputElement} */ (document.getElementById('joinWords'));
  const hint = document.getElementById('joinWordsHint');
  const raw = el.value.trim();
  if (!raw) { hint.textContent = ''; return; }
  const parts = raw.replace(/^quiet:\/\//, '').split(/[.\s\-_]+/).filter(Boolean);
  if (parts.length < 5) {
    const generation = qlGeneration;
    const last = parts[parts.length - 1] || '';
    let sug = [];
    if (last.length >= 2) {
      try {
        const r = await api('/api/quicklinks/words?prefix=' + encodeURIComponent(last));
        sug = r.words || [];
      } catch { /* suggestions are optional */ }
    }
    if (generation !== qlGeneration) return;
    hint.textContent = `${parts.length} of 5 words` +
      (sug.length ? ` · maybe: ${sug.slice(0, 4).join(', ')}` : '');
  } else if (parts.length > 5) {
    hint.textContent = `${parts.length} words — a quick link is exactly 5.`;
  } else {
    hint.textContent = t('hub.link.received');
  }
}

/**
 * Resolve the words, then SHOW what they lead to and wait. Fetching and
 * joining are separate on the node for a reason, and the UI keeps that seam:
 * nobody should be signed into a space because they pasted something.
 */
// qlIntentLine says what kind of door this was, now that we know. A
// personal link is already spent; a shared one is still open, and pretending
// otherwise in either direction would be a lie the guest could act on.
function qlIntentLine(p) {
  const many = (p.max_uses || 1) > 1;
  if (!many) return t('hub.link.claimed');
  return t('hub.link.shared', { n: p.max_uses }) + (p.expires_at
    ? ' ' + t('hub.link.valid', { date: new Date(p.expires_at * 1000).toLocaleString() }) : '');
}

async function enterWithLink() {
  const el = /** @type {HTMLInputElement} */ (document.getElementById('joinWords'));
  const btn = document.getElementById('joinLinkBtn');
  const words = el.value.trim();
  if (!words || btn.disabled) return;
  apStopListening();
  const generation = qlGeneration;
  btn.disabled = true;
  let p;
  try {
    if (qlPreview && qlPreview.words === words) {
      document.getElementById('joinPass').value = qlPreview.pass;
      await requestEntry();
      return;
    }
    btn.textContent = '…';
    p = await api('/api/quicklinks/resolve', { method: 'POST', body: JSON.stringify({ words }) });
  } catch (err) {
    if (generation === qlGeneration) document.getElementById('joinWordsHint').textContent = err.message;
    return;
  } finally {
    if (generation === qlGeneration) {
      btn.disabled = false;
      btn.textContent = t('ui.join.openLink');
    }
  }
  if (generation !== qlGeneration || !p) return;
  p.max_uses ??= p.MaxUses;
  p.approval ??= p.Approval;
  p.expires_at ??= p.ExpiresAt;

  // "claims" is the honest word: the pass verifies itself against the space's
  // own key at join time, these two strings do not.
  const box = document.getElementById('joinPreview');
  box.innerHTML =
    '<div class="ql-preview">' +
    `<p class="hint">${t('hub.link.from')}</p>` +
    `<p class="ql-from">${esc(p.from || t('conv.member'))}</p>` +
    `<p class="hint">${t('hub.link.space')}</p>` +
    `<p class="ql-space">${esc(p.space || t('hub.link.untitled'))}</p>` +
    // The FIRST moment the kind of door is knowable is now — the guest
    // could not have been told before resolving, so the button never
    // claimed. Say it here.
    `<p class="hint">${esc(qlIntentLine(p))}</p>` +
    // This used to say the host must accept you. They do not: the owner's
    // device admits a valid request automatically and unattended. Saying
    // otherwise described a security model the code does not implement —
    // and a person deciding whether to enter deserves the real one. When
    // host approval ships, the sentence comes back for links that ask for
    // it, and will then be true.
    `<p class="hint">${t(p.approval === 'host' ? 'hub.link.ask' : 'hub.link.confirm')}</p>` +
    '</div>';
  box.style.display = '';
  btn.textContent = t('ui.join.enter');
  qlPreview = { words, pass: p.pass_link };
}

if (typeof window !== 'undefined') {
  Object.assign(window, {
    mintQuickLink, qlCopy, qlWithdraw, qlLoadIssued, qlSetKind, qlSetApproval,
    refreshDoor, decideDoor,
    joinSetMode, enterWithLink, qlOnWordsInput,
  });
}

// ---- the door: people waiting for you to decide ----

// Someone knocking is the only place a pending entry is ever visible, and
// accepting them leaves no trace elsewhere — so this shows both who is
// waiting and, briefly, who was just let in.
async function refreshDoor() {
  const strip = document.getElementById('doorStrip');
  if (!strip) return;
  let rows = [];
  try {
    rows = await api('/api/entry-requests');
  } catch { strip.hidden = true; return; }
  const waiting = (rows || []).filter((r) => r.state === 'pending');
  if (!waiting.length) {
    // The same strip carries the other kind of asking (ADR-027): somebody
    // wanting a conversation rather than a room. A door is a door.
    if (await refreshKnockStrip(strip)) return;
    strip.hidden = true; strip.innerHTML = ''; return;
  }

  const r = waiting[0];
  const who = esc(r.name || 'somebody');
  strip.innerHTML =
    `<span><b>${who}</b> is at the door</span>` +
    (waiting.length > 1 ? `<span class="hint">+${waiting.length - 1} more</span>` : '') +
    `<button id="doorYes">let in</button>` +
    `<button id="doorNo">not now</button>`;
  strip.hidden = false;
  document.getElementById('doorYes').onclick = () => decideDoor(r.request_id, true);
  document.getElementById('doorNo').onclick = () => decideDoor(r.request_id, false);
}

// A KNOCK IS NOT A JOIN REQUEST, and the strip says so: it names the room
// that makes this person not a stranger, shows their own sentence as their
// words, and offers the third answer the ADR insists on — the one that
// means "and do not ask again", which is the only one that is remembered.
async function refreshKnockStrip(strip) {
  let knocks = [];
  try {
    ({ knocks } = await api('/api/knocks'));
  } catch { return false; }
  if (!knocks || !knocks.length) return false;
  const k = knocks[0];
  const who = esc(k.name || t('knock.somebody'));
  const via = esc(k.via_title || t('knock.aSharedRoom'));
  strip.innerHTML =
    `<span>${t('knock.wants', { who: `<b>${who}</b>`, via: `<i>${via}</i>` })}</span>` +
    (k.line ? `<span class="knock-line">«${esc(k.line)}»</span>` : '') +
    (knocks.length > 1 ? `<span class="hint">+${knocks.length - 1}</span>` : '') +
    `<button id="knockYes">${esc(t('knock.letIn'))}</button>` +
    `<button id="knockNo">${esc(t('knock.notNow'))}</button>` +
    `<button id="knockNever" class="btn-plain">${esc(t('knock.never'))}</button>`;
  strip.hidden = false;
  document.getElementById('knockYes').onclick = () => answerKnock(k.id, 'let_in');
  document.getElementById('knockNo').onclick = () => answerKnock(k.id, 'not_now');
  document.getElementById('knockNever').onclick = () => answerKnock(k.id, 'do_not_ask');
  return true;
}

async function answerKnock(kid, answer) {
  try {
    await api(`/api/knocks/${encodeURIComponent(kid)}/answer`,
      { method: 'POST', body: JSON.stringify({ answer }) });
  } catch (err) { alert(err.message); }
  refreshDoor();
  if (typeof refresh === 'function') refresh();
}

async function decideDoor(reqID, admit) {
  try {
    await api(`/api/entry-requests/${encodeURIComponent(reqID)}/decide`,
      { method: 'POST', body: JSON.stringify({ admit }) });
  } catch (err) { alert(err.message); }
  refreshDoor();
  if (typeof refresh === 'function') refresh();
}
