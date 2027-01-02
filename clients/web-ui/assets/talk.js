// Talk uses the existing navigator, room membership and rendered history.
// Nothing typed into either search field leaves this window.
const TALK = (() => {
  const byId = id => document.getElementById(id);
  const icon = name => byId('talkIcons').content.querySelector('[data-icon="' + name + '"]').cloneNode(true);
  const active = () => TERMINAL.inRoom() && pubView === 'chat';
  const fold = value => (value || '').normalize().toLocaleLowerCase();

  function inbox(spaces, pins, filter, query, name) {
    const order = new Map(pins.map((p, i) => [p.terminal, i]));
    const needle = fold(query.trim());
    return spaces.filter(s => {
      if (filter === 'direct' && (!s.dyad || s.ai)) return false;
      if (filter === 'groups' && (s.dyad || s.ai || s.kind === 'directory')) return false;
      return !needle || [name(s), s.title, s.display_title, s.id, s.last?.text].some(v => fold(v).includes(needle));
    }).sort((a, b) => (order.get(a.id) ?? pins.length) - (order.get(b.id) ?? pins.length)
      || (b.last?.at || 0) - (a.last?.at || 0));
  }

  function grouped(prev, e) {
    if (!prev || !(e.author_full || e.author) || (prev.author_full || prev.author) !== (e.author_full || e.author) ||
        prev.produced_by !== e.produced_by || prev.external?.address !== e.external?.address) return false;
    const dt = e.created_at - prev.created_at;
    return !!prev.created_at && dt >= 0 && dt < 300 && dayKey(prev.created_at) === dayKey(e.created_at);
  }

  let room, following = true, logHeight = 0;
  let hits = [], selected = -1;
  function showViews(open) {
    byId('talkViewsBtn').setAttribute('aria-expanded', String(open));
    byId('convbar').classList.toggle('views-open', open);
  }
  function sync() {
    const id = active() ? current : null;
    if (room === id) return;
    const changed = !!room !== !!id;
    room = id;
    logHeight = 0;
    document.body.classList.toggle('talk-mode', !!room);
    closeFind(false);
    showViews(false);
    byId('talkLatest').hidden = true;
    if (changed) NAV.repaint();
  }

  function row(id) {
    return byId('log').querySelector('.entry[data-eid="' + cssId(id) + '"]');
  }
  function jump(id, flash = true) {
    const target = row(id);
    if (!target) return;
    PLACE.stopRestore();
    const log = byId('log');
    const box = target.getBoundingClientRect();
    const offset = Math.max(12, (log.clientHeight - box.height) / 2);
    log.scrollTop += box.top - log.getBoundingClientRect().top - offset;
    if (flash) {
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 1200);
    }
    updateFloor();
  }
  function updateFloor() {
    const log = byId('log');
    if (!room || !log.clientHeight) return;
    logHeight = log.clientHeight;
    const distance = log.scrollHeight - log.clientHeight - log.scrollTop;
    following = distance <= 40;
    byId('talkLatest').hidden = distance < Math.min(100, log.clientHeight / 3);
  }
  function feed() {
    if (!room) return;
    if (!byId('talkFind').hidden) search(true);
    updateFloor();
  }

  function select(index, move = true) {
    hits[selected]?.classList.remove('talk-hit');
    const n = hits.length;
    selected = n ? (index + n) % n : -1;
    const hit = hits[selected];
    const query = byId('talkNeedle').value.trim();
    byId('talkCount').textContent = n ? (selected + 1) + ' / ' + n : query ? '0' : '';
    byId('talkPrev').disabled = byId('talkNext').disabled = n < 2;
    hit?.classList.add('talk-hit');
    highlight(hit, query);
    if (hit && move) jump(hit.dataset.eid, false);
  }

  // Keep selection, links and players intact. Older WebViews still get
  // the row marker even if they cannot highlight individual words.
  function highlight(hit, query) {
    if (!window.CSS?.highlights || !window.Highlight) return;
    CSS.highlights.delete('talk-match');
    if (!hit || !query) return;
    const ranges = new Highlight();
    const needle = fold(query);
    for (const root of hit.querySelectorAll('.body, .who-name')) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const text = fold(node.data);
        if (text.length !== node.length) continue;
        const offset = text.indexOf(needle);
        if (offset < 0) continue;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + needle.length);
        ranges.add(range);
      }
    }
    CSS.highlights.set('talk-match', ranges);
  }
  function search(refresh = false) {
    const prior = hits[selected];
    prior?.classList.remove('talk-hit');
    const needle = fold(byId('talkNeedle').value.trim());
    hits = needle ? [...byId('log').querySelectorAll('.entry[data-eid]')].filter(el =>
      fold(el.querySelector('.body')?.textContent).includes(needle) ||
      fold(el.querySelector('.who-name')?.textContent).includes(needle)) : [];
    selected = -1;
    const keep = refresh && prior ? hits.findIndex(el => el.dataset.eid === prior.dataset.eid) : -1;
    select(keep < 0 ? hits.length - 1 : keep, !refresh);
  }
  function openFind() {
    showViews(false);
    byId('talkFindBtn').setAttribute('aria-expanded', 'true');
    byId('talkFind').hidden = false;
    byId('talkNeedle').focus();
    byId('talkNeedle').select();
    search();
  }
  function closeFind(restoreFocus) {
    hits[selected]?.classList.remove('talk-hit');
    highlight(null);
    hits = [];
    selected = -1;
    byId('talkNeedle').value = '';
    byId('talkFind').hidden = true;
    byId('talkFindBtn').setAttribute('aria-expanded', 'false');
    if (restoreFocus) byId('talkFindBtn').focus({ preventScroll: true });
  }

  // Let the browser own vertical scrolling, text selection and edge navigation.
  function enableSwipe(log) {
    let drag;
    let consumed;
    const reset = () => {
      if (!drag) return;
      drag.msg.classList.remove('reply-drag', 'reply-ready');
      drag.msg.style.removeProperty('--reply-x');
      drag = null;
    };
    log.addEventListener('pointerdown', e => {
      consumed = null;
      reset();
      if (e.pointerType !== 'touch' || !e.isPrimary || e.clientX < 24 || !compactScreen() ||
          e.target.closest('button,a,input,video,audio,img,pre,table,[contenteditable]')) return;
      const msg = e.target.closest('.msg');
      if (msg?.querySelector('.reply-act')) drag = { msg, x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    log.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = Math.abs(e.clientY - drag.y);
      if (dx < -5 || dy > Math.max(8, dx) || !window.getSelection().isCollapsed) return reset();
      if (dx < 8 && !drag.moving) return;
      drag.moving = true;
      drag.msg.classList.add('reply-drag');
      drag.msg.style.setProperty('--reply-x', Math.min(64, Math.max(0, dx * 0.7)) + 'px');
      drag.msg.classList.toggle('reply-ready', dx >= 54);
    });
    log.addEventListener('pointercancel', reset);
    log.addEventListener('pointerup', e => {
      if (drag?.id !== e.pointerId) return;
      const button = drag.msg.classList.contains('reply-ready') && drag.msg.querySelector('.reply-act');
      reset();
      if (button) {
        consumed = button.closest('.msg');
        button.click();
      }
    });
    // Some WebViews synthesize a click after a horizontal gesture.
    log.addEventListener('click', e => {
      if (!e.detail || !consumed?.contains(e.target)) return;
      consumed = null;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const log = byId('log');
    const find = byId('talkFind');
    // On a narrow screen, anchor to the visible column rather than the
    // right edge of a potentially one-word message or a tiled photo.
    function placeTools(e) {
      const msg = e.target.closest('.msg');
      if (!msg || msg.contains(e.relatedTarget)) return;
      const bubble = msg.querySelector('.bubble');
      const bar = msg.querySelector('.mk');
      if (!bar || !bubble) return;
      const bounds = log.getBoundingClientRect();
      const anchor = bubble.getBoundingClientRect();
      const above = anchor.top - bounds.top;
      const narrow = anchor.right + 220 > bounds.right || compactScreen();
      msg.classList.toggle('tools-inline', narrow);
      if (narrow) {
        const left = Math.max(bounds.left + 10, Math.min(anchor.left, bounds.right - 268));
        bar.style.left = (left - anchor.left) + 'px';
        bar.style.top = (above >= 52 ? -49 : Math.max(0, 6 - above)) + 'px';
      } else {
        bar.style.removeProperty('left');
        bar.style.removeProperty('top');
      }
    }
    log.addEventListener('pointerover', placeTools);
    log.addEventListener('focusin', placeTools);
    document.addEventListener('pointerdown', e => {
      if (!room) return;
      const current = log.querySelector('.msg.acting');
      if (current && !current.contains(e.target)) current.classList.remove('acting');
    });
    byId('talkFindBtn').onclick = () => find.hidden ? openFind() : closeFind(true);
    byId('talkClose').onclick = () => closeFind(true);
    byId('talkPrev').onclick = () => select(selected - 1);
    byId('talkNext').onclick = () => select(selected + 1);
    byId('talkNeedle').oninput = () => search();
    byId('talkNeedle').onkeydown = e => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        select(selected + (e.shiftKey ? 1 : -1));
      }
    };
    byId('talkViewsBtn').onclick = () => {
      closeFind(false);
      showViews(!byId('convbar').classList.contains('views-open'));
    };
    document.addEventListener('keydown', e => {
      if (!room || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
      if ((e.metaKey || e.ctrlKey) && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        openFind();
      } else if (e.key === 'Escape' && !find.hidden) {
        e.preventDefault();
        closeFind(true);
      } else if (e.key === 'Escape' && byId('convbar').classList.contains('views-open')) {
        showViews(false);
        byId('talkViewsBtn').focus();
      }
    });
    byId('talkLatest').onclick = () => {
      PLACE.stopRestore();
      log.scrollTop = log.scrollHeight;
      updateFloor();
    };
    // A keyboard resize can dispatch scroll *before* ResizeObserver.
    // Keep the old follow state until we have handled the new height.
    const layout = () => {
      if (!room || !log.clientHeight) return;
      if (following && find.hidden && logHeight && logHeight !== log.clientHeight) {
        log.scrollTop = log.scrollHeight;
      }
      updateFloor();
    };
    log.addEventListener('scroll', layout, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(layout).observe(log);
    window.visualViewport?.addEventListener('resize', layout);
    enableSwipe(log);
  });

  return { icon, active, sync, inbox, grouped, row, jump, feed };
})();
