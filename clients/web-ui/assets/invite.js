// UX-3 — THE INVITE HUB and the one-field door.
//
// Choose the destination before the carrier. Existing spaces can issue a
// pass directly or park it for ten minutes behind a five-word link.

let hubIntentNow = '';
let hubCarrierNow = 'link';

function hubOpen(intent) {
  const dlg = document.getElementById('dlgPass');
  if (!dlg) return;
  // Initialise the pass pane even when opening "new" from Me. Otherwise
  // switching tabs could reuse the last space's pass.
  const s = currentSpace();
  if (s?.owned && !s.visibility) openPass(s);
  if (intent === 'new' || !s?.owned || s.visibility) hubIntent('new');
  if (!dlg.open) dlg.showModal();
}

function hubIntent(intent) {
  if (typeof apStopSend === 'function') apStopSend();
  const space = typeof currentSpace === 'function' ? currentSpace() : null;
  const canSpace = !!(space?.owned && !space.visibility && space.id === passSpace);
  const intoSpace = intent !== 'new';
  if (intoSpace && !canSpace) return;
  hubIntentNow = intent;
  const bSpace = document.getElementById('hubIntentSpace');
  const bNew = document.getElementById('hubIntentNew');
  if (bSpace) { bSpace.hidden = !canSpace; bSpace.classList.toggle('sel', intoSpace); }
  if (bNew) bNew.classList.toggle('sel', intent === 'new');
  const paneSpace = document.getElementById('hubSpace');
  const paneNew = document.getElementById('hubNew');
  if (paneSpace) paneSpace.hidden = intent !== 'space';
  if (paneNew) paneNew.hidden = intent === 'space';
  const kind = document.getElementById('spaceInviteKind');
  kind.hidden = !intoSpace;
  kind.querySelectorAll('button').forEach((btn, i) => {
    const active = i === (intent === 'space-link' ? 1 : 0);
    btn.classList.toggle('sel', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (intent === 'space') hubCarrier(hubCarrierNow);
  else qlSetTarget(intoSpace ? space : null);
}

// The carriers of a minted pass: link (the code), QR, sound. One shown at
// a time; the tabs appear only once there is something to carry.
function hubCarrier(c) {
  if (c !== 'sound' && typeof apStopSend === 'function') apStopSend();
  hubCarrierNow = c;
  const ready = document.getElementById('passReady');
  const tabs = document.getElementById('hubCarriers');
  if (!ready || !tabs) return;
  const minted = ready.style.display !== 'none';
  tabs.hidden = !minted;
  if (!minted) return;
  tabs.querySelectorAll('button').forEach(b => b.classList.toggle('sel', b.dataset.c === c));
  const code = ready.querySelector('.pass-code');
  const qr = ready.querySelector('.pass-qr-view');
  const snd = document.getElementById('apSend');
  if (code) code.hidden = c !== 'link';
  if (qr) qr.hidden = c !== 'qr';
  if (snd) snd.hidden = c !== 'sound';
}

// THE ONE FIELD. A quick link is five words (with or without quiet://);
// a pass is a long opaque string. Tell them apart here, feed the engine
// that already handles each, and never make the person choose a mode.
function joinAnyInput() {
  const el = document.getElementById('joinAny');
  if (!el) return;
  resetLinkPreview();
  const raw = el.value.trim();
  const v = qlNativeLink(raw) || raw;
  const words = v.replace(/^quiet:\/\//i, '');
  const looksLikeWords = v === '' || /^[a-zA-Z][a-zA-Z .\-]{0,80}$/.test(words) && words.split(/[ .]+/).filter(Boolean).length <= 8;
  const mode = looksLikeWords ? 'link' : 'pass';
  if (typeof joinSetMode === 'function') joinSetMode(mode);
  document.getElementById('joinWords').value = '';
  document.getElementById('joinPass').value = '';
  if (mode === 'link') {
    const w = document.getElementById('joinWords');
    if (w) { w.value = v; if (typeof qlOnWordsInput === 'function') qlOnWordsInput(); }
  } else {
    const pz = document.getElementById('joinPass');
    if (pz) pz.value = v;
  }
}

function meToggle(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = !el.hidden;
}

if (typeof window !== 'undefined') {
  window.hubOpen = hubOpen; window.hubIntent = hubIntent; window.hubCarrier = hubCarrier;
  window.joinAnyInput = joinAnyInput; window.meToggle = meToggle;
}
