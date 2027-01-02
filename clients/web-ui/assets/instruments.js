// The same verified member declarations and observation snapshot as the
// space panel. Never poll from here, keep a time series or infer a unit.
const INSTRUMENTS = (() => {
  const panel = document.getElementById('qiReadings');
  const usb = document.getElementById('qiUsb');
  const error = document.getElementById('qiError');
  let sample = null, layout = '', plug = '', busy = false;

  function update(space, members, readings, stand) {
    sample = { space, members, readings, stand, at: Date.now() };
    if (pubView === 'instruments') show();
  }

  function show() {
    if (!sample || current !== sample.space) {
      panel.replaceChildren();
      usb.replaceChildren();
      error.textContent = layout = plug = '';
      return;
    }
    const { space, members, readings, stand } = sample;
    const sp = currentSpace();
    const writable = !!sp && !sp.frozen && (!sp.visibility || !!sp.can_write);
    // Keep focus and the selected port through every change in readings.
    const key = JSON.stringify([space, localeName(), writable, members.map(m =>
      [m.instrument_id, m.name, m.kind, m.instruments])]);
    if (key !== layout) {
      layout = key;
      error.textContent = '';
      panel.replaceChildren(...members.map(m => instrument(space, m, writable)));
      if (!members.length) {
        panel.innerHTML = '<div class="term-blank">' + spaceIconSVG('wave', 50) +
          '<h3>' + esc(t('qi.empty')) + '</h3></div>';
      }
    }
    members.forEach((m, i) => paint(panel.children[i], m, readings[m.instrument_id] || {}));
    const state = stand?.status;
    const ports = stand?.ports || [];
    const usbKey = JSON.stringify([space, localeName(), writable, !!stand, ports,
      state?.space, state?.armed, state?.port, state?.state, PROTOCOL && state?.last_error]);
    if (usbKey !== plug) {
      plug = usbKey;
      socket(space, writable, stand, ports);
    }
  }

  function instrument(space, m, writable) {
    const node = document.createElement('section');
    const name = m.name || m.instrument_id.slice(0, 10);
    node.innerHTML = '<div class="qi-head">' + spaceIconSVG('signal', 26) +
      '<h3>' + esc(name) + '</h3><span class="qi-simulation" hidden>' +
      esc(t('honesty.simulated')) + '</span></div><div class="qi-values"></div>';
    const values = node.querySelector('.qi-values');
    for (const ch of m.instruments || []) {
      const row = document.createElement('div');
      row.innerHTML = '<span>' + esc(ch.label || ch.channel) + '</span><strong></strong><small></small>';
      values.append(row);
    }
    if (!values.childElementCount) values.textContent = t('instr.never');
    if (writable) {
      const actions = document.createElement('div');
      actions.className = 'qi-actions';
      const share = button(t('qi.toChat'), () => draft(space, name, m));
      share.prepend(document.getElementById('spaceViewIcons').content.querySelector('[data-view="chat"]').cloneNode(true));
      const remove = button(t('instr.remove'), () => run(space, async () => {
        if (!await askConfirm(t('qi.detach', { name }), { ok: t('instr.remove') }) || current !== space) return;
        await api('/api/spaces/' + space + '/instruments/' + m.instrument_id, { method: 'DELETE' });
      }));
      remove.classList.add('qi-remove');
      actions.append(share, remove);
      node.append(actions);
    }
    return node;
  }

  function reading(ch, o) {
    if (!o || !['number', 'boolean', 'enum'].includes(ch.kind)) return '';
    if (ch.kind === 'boolean' && ['on', 'off'].includes(o.display)) return t('qi.' + o.display);
    return o.display;
  }

  function draft(space, name, m) {
    if (space !== current || sample.space !== space || currentSpace()?.frozen || currentSpace()?.can_write === false) return;
    const obs = sample.readings[m.instrument_id] || {};
    const lines = [];
    for (const ch of m.instruments || []) {
      const o = obs[ch.channel], value = reading(ch, o);
      if (!value) continue;
      const time = new Date(sample.at - o.age_seconds * 1000).toLocaleString(localeName());
      const tags = [time];
      if (o.simulated) tags.push(t('honesty.simulated'));
      if (o.freshness !== 'current') tags.push(t('qi.old'));
      lines.push((ch.label || ch.channel) + ': ' + value + ' (' + tags.join(' · ') + ')');
    }
    if (!lines.length) return;
    appendDraft([name, ...lines].join('\n'));
  }

  function appendDraft(text) {
    TERMINAL.open('talk');
    const box = document.getElementById('text');
    box.value += (box.value ? '\n\n' : '') + text;
    growComposer(box);
    box.focus();
    box.scrollTop = box.scrollHeight;
  }

  function paint(node, m, obs) {
    node.querySelector('.qi-simulation').hidden = !Object.values(obs).some(o => o.simulated);
    const rows = node.querySelector('.qi-values').children;
    const share = node.querySelector('.qi-actions button');
    if (share) share.disabled = !(m.instruments || []).some(ch => reading(ch, obs[ch.channel]));
    (m.instruments || []).forEach((ch, index) => {
      const o = obs[ch.channel];
      const known = ['number', 'boolean', 'enum'].includes(ch.kind);
      const live = known && o?.freshness === 'current';
      const row = rows[index];
      const value = reading(ch, o) || '—';
      const age = known && o ? (live ? '' : t('qi.old') + ' · ') + relTime(o.age_seconds)
        : t(known ? 'instr.never' : 'term.unknown');
      row.classList.toggle('qi-current', live);
      if (row.children[1].textContent !== value) row.children[1].textContent = value;
      if (row.children[2].textContent !== age) row.children[2].textContent = age;
    });
  }

  function button(label, action) {
    const btn = document.createElement('button');
    btn.className = 'btn-plain';
    btn.type = 'button';
    btn.textContent = label;
    btn.onclick = action;
    return btn;
  }

  async function run(space, action) {
    if (busy || space !== current) return;
    busy = true;
    error.textContent = '';
    try {
      await action();
      if (current === space) await refreshSpace();
    } catch (e) {
      if (current === space) error.textContent = String(e.message || e);
    } finally { busy = false; }
  }

  function socket(space, writable, stand, ports) {
    usb.replaceChildren();
    if (!stand || !writable) return;
    const state = stand.status || {};
    const here = state.space === space;
    const title = document.createElement('h3');
    title.textContent = t('qi.usb');
    usb.append(title);
    if (!state.armed && !ports.length) {
      usb.append(t('qi.noPort'));
      return;
    }
    if (state.armed) {
      const status = document.createElement('span');
      const word = !here ? 'elsewhere' : state.state === 'listening' ? 'listening' : 'waiting';
      status.textContent = state.port.split('/').pop() + ' · ' + t('instr.usb.' + word);
      if (PROTOCOL && state.last_error) status.textContent += ' · ' + state.last_error;
      usb.append(status);
      if (here) {
        usb.append(button(t('instr.usb.detach'), () => run(space, () =>
          api('/api/instruments/serial', { method: 'DELETE' }))));
        return;
      }
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', t('qi.port'));
    for (const port of state.armed ? [state.port] : ports) {
      select.append(new Option(port.split('/').pop(), port));
    }
    if (!state.armed) usb.append(select);
    const attach = button(t(state.armed ? 'instr.usb.rebind' : 'instr.usb.connect'), () => run(space, async () => {
      const port = select.value;
      if (state.armed && !await askConfirm(t('qi.move'))) return;
      if (!port || space !== current || !attach.isConnected) return;
      await api('/api/spaces/' + space + '/instruments/serial', {
        method: 'POST', body: JSON.stringify({ port }),
      });
    }));
    attach.className = 'btn-tinted';
    usb.append(attach);
  }

  return { update, show, appendDraft };
})();
