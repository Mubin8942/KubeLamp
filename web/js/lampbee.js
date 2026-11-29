'use strict';
/* LampBee: the assistant. A floating button on every page opens a chat; answers stream
   from /api/agent/chat as one JSON event per line. Changes come back as confirmation
   cards and only run when the user presses Confirm. Admins configure it under
   Tools → Configure LampBee. */

const LB_ICON = `<svg viewBox="0 0 32 32" aria-hidden="true"><ellipse cx="11" cy="10" rx="5.5" ry="4" class="lb-wing" transform="rotate(-25 11 10)"/><ellipse cx="21" cy="10" rx="5.5" ry="4" class="lb-wing" transform="rotate(25 21 10)"/>
  <ellipse cx="16" cy="18.5" rx="7.5" ry="9" class="lb-body"/><path d="M9.2 15.5h13.6M8.6 19.5h14.8M9.4 23.5h13.2" class="lb-stripe"/><circle cx="13.3" cy="13.2" r="1.1" class="lb-eye"/><circle cx="18.7" cy="13.2" r="1.1" class="lb-eye"/></svg>`;

const LampBee = (() => {
  let st = { conv: '', items: [] }, status = null, busy = null, open = false;
  const KEY = 'kl.lampbee';
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ conv: st.conv, items: st.items.slice(-200), open })); } catch {} };
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s) { st = { conv: s.conv || '', items: s.items || [] }; open = !!s.open; } } catch {}

  // ---- a small, safe markdown: escape first, then code blocks, inline code, bold, lists
  function md(text) {
    const parts = String(text).split(/```[\w-]*\n?/);
    return parts.map((p, i) => {
      if (i % 2) return `<pre class="lb-code">${esc(p.replace(/\n$/, ''))}</pre>`;
      const lines = esc(p).split('\n');
      let out = '', list = '';
      const close = () => { if (list) { out += `</${list}>`; list = ''; } };
      for (const raw of lines) {
        let l = raw.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
        let m;
        if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += `<li>${m[1]}</li>`; continue; }
        if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += `<li>${m[1]}</li>`; continue; }
        close();
        if ((m = /^#{1,4}\s+(.*)$/.exec(l))) { out += `<div class="lb-h">${m[1]}</div>`; continue; }
        out += l.trim() ? `<p>${l}</p>` : '';
      }
      close();
      return out;
    }).join('');
  }

  // ---- the floating button and panel
  const fab = document.createElement('button');
  fab.className = 'lb-fab'; fab.id = 'lbFab'; fab.type = 'button'; fab.hidden = true;
  fab.title = 'Ask LampBee · drag to move it up or down, double-click to put it back'; fab.setAttribute('aria-label', 'Ask LampBee');
  fab.innerHTML = LB_ICON;
  const panel = document.createElement('section');
  panel.className = 'lb-panel'; panel.id = 'lbPanel'; panel.hidden = true; panel.setAttribute('aria-label', 'LampBee chat');
  panel.innerHTML = `<header class="lb-head"><span class="lb-logo">${LB_ICON}</span><div><b>LampBee</b><span class="lb-sub" id="lbSub"></span></div><span class="grow"></span>
      <button type="button" class="icon-btn" id="lbNew" title="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
      <button type="button" class="icon-btn" id="lbClose" title="Close (Esc)"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button></header>
    <div class="lb-msgs" id="lbMsgs" aria-live="polite"></div>
    <form class="lb-form" id="lbForm"><textarea id="lbIn" rows="1" placeholder="Ask about your clusters…" spellcheck="true"></textarea>
      <button type="submit" class="btn primary" id="lbSend">Send</button></form>
    <div class="lb-ctx" id="lbCtx"></div>`;
  document.body.append(fab, panel);
  const msgs = $('#lbMsgs', panel), input = $('#lbIn', panel);

  // The bee floats at a fixed spot on the right edge, above everything (the terminal too):
  // by default just above the terminal's minimised bar, so it never covers it. Drag it up
  // or down along the edge; the spot is remembered, a double-click puts it back.
  const POS = 'kl.lampbee.y', DEF = 74, SIZE = 52;
  let y = DEF; // distance from the bottom of the window, px
  try { const v = +localStorage.getItem(POS); if (v > 0) y = v; } catch {}
  const clampY = v => Math.max(12, Math.min(window.innerHeight - SIZE - 60, v));
  const place = () => {
    y = clampY(y);
    fab.style.bottom = y + 'px';
    if (panel.hidden) return;
    // the chat opens above the bee when it fits, else below it, else beside it (to its left),
    // always inside the window
    const h = panel.offsetHeight, vh = window.innerHeight, gap = 10;
    const clampB = v => Math.max(12, Math.min(vh - h - 60, v));
    if (y + SIZE + gap + h <= vh - 60) { panel.style.bottom = (y + SIZE + gap) + 'px'; panel.style.right = '20px'; }
    else if (y - gap - h >= 12) { panel.style.bottom = (y - gap - h) + 'px'; panel.style.right = '20px'; }
    else { panel.style.bottom = clampB(y + SIZE / 2 - h / 2) + 'px'; panel.style.right = (20 + SIZE + gap) + 'px'; }
  };
  window.addEventListener('resize', place);

  let drag = null;
  fab.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    drag = { startY: e.clientY, y0: y, moved: false };
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = drag.startY - e.clientY;
    if (!drag.moved && Math.abs(dy) < 5) return; // a click, not a drag
    drag.moved = true;
    fab.classList.add('dragging');
    y = clampY(drag.y0 + dy);
    place();
  });
  const endDrag = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    fab.classList.remove('dragging');
    if (moved) {
      try { localStorage.setItem(POS, String(Math.round(y))); } catch {}
      fab.dataset.justDragged = '1';
      setTimeout(() => { delete fab.dataset.justDragged; }, 0);
    }
  };
  fab.addEventListener('pointerup', endDrag);
  fab.addEventListener('pointercancel', endDrag);
  fab.addEventListener('dblclick', () => { y = DEF; try { localStorage.removeItem(POS); } catch {} place(); });
  // keyboard: Alt+Up / Alt+Down moves it too
  fab.addEventListener('keydown', e => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    y = clampY(y + (e.key === 'ArrowUp' ? 24 : -24));
    try { localStorage.setItem(POS, String(Math.round(y))); } catch {}
    place();
  });

  // a small wiggle every 30 s while the chat is closed (not for reduced motion)
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!calm) setInterval(() => {
    if (fab.hidden || !panel.hidden || drag || document.hidden) return;
    fab.classList.remove('shake'); void fab.offsetWidth; fab.classList.add('shake');
  }, 30000);
  fab.addEventListener('animationend', () => fab.classList.remove('shake'));

  const ctxNow = () => { const r = parseRoute(); return { cluster: r.ctx || '', namespace: r.ctx ? S.ns || '' : '' }; };
  const showCtx = () => {
    const c = ctxNow();
    $('#lbCtx', panel).innerHTML = c.cluster ? `Page: <b>${esc(shortName(c.cluster))}</b>${c.namespace ? ` · <b>${esc(c.namespace)}</b>` : ''} <span>· LampBee acts with your own access</span>` : 'LampBee acts with your own cluster access';
  };
  window.addEventListener('hashchange', showCtx);

  function setOpen(v) {
    open = v; panel.hidden = !v; fab.classList.toggle('on', v); save();
    if (v) { showCtx(); render(); place(); setTimeout(() => input.focus(), 30); }
  }
  fab.addEventListener('click', () => { if (!fab.dataset.justDragged) setOpen(panel.hidden); });
  $('#lbClose', panel).addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setOpen(false); });
  $('#lbNew', panel).addEventListener('click', async () => {
    if (busy) busy.abort();
    if (st.conv) { try { await send('POST', 'agent/reset', { conv: st.conv }); } catch {} }
    st = { conv: '', items: [] }; save(); render(); input.focus();
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#lbForm', panel).requestSubmit(); } });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight) + 'px'; });
  $('#lbForm', panel).addEventListener('submit', e => {
    e.preventDefault();
    if (busy) { busy.abort(); return; }
    const text = input.value.trim();
    if (!text) return;
    input.value = ''; input.style.height = 'auto';
    ask(text);
  });

  // ---- rendering the transcript
  function itemHTML(it, i) {
    switch (it.kind) {
      case 'user': return `<div class="lb-row me"><div class="lb-bubble">${esc(it.text)}</div></div>`;
      case 'bot': return `<div class="lb-row"><div class="lb-bubble bot">${md(it.text)}</div></div>`;
      case 'status': return `<div class="lb-status">${it.live ? '<span class="spin"></span>' : '<span class="lb-dot"></span>'}${esc(it.text)}</div>`;
      case 'error': return `<div class="lb-note err">${esc(it.text)}</div>`;
      case 'result': return `<div class="lb-note ${it.ok ? 'ok' : 'err'}">${esc(it.text)}</div>`;
      case 'logs': return `<details class="lb-logs" ${it.lines.length ? 'open' : ''}><summary><span>${esc(it.title)}</span>
          <span class="grow"></span><button type="button" class="linkish" data-copy="${i}">copy</button><button type="button" class="linkish" data-dl="${i}">download</button></summary>
          <pre>${it.lines.length ? it.lines.map(l => `<span class="${/\b(error|exception|fatal|panic|fail|traceback)\b|level=error/i.test(l) ? 'e' : ''}">${esc(l)}</span>`).join('\n') : '<span class="muted">no lines</span>'}</pre></details>`;
      case 'ask': return `<div class="lb-ask"><div class="lb-bubble bot">${md(it.text)}</div>${it.options.length ? `<div class="lb-opts">${it.options.map((o, k) =>
          `<button type="button" class="btn sm" data-opt="${i}:${k}" ${it.done ? 'disabled' : ''}>${esc(o)}</button>`).join('')}</div>` : ''}</div>`;
      case 'confirm': return `<div class="lb-card ${it.danger ? 'danger' : ''}"><div class="lb-card-t">${esc(it.title)}?</div>
          <dl>${it.details.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
          ${it.state ? `<div class="muted">${esc(it.state)}</div>` : `<div class="lb-card-a"><button type="button" class="btn ${it.danger ? 'danger solid' : 'primary'}" data-yes="${i}">Confirm</button>
          <button type="button" class="btn ghost" data-no="${i}">Cancel</button></div>`}</div>`;
    }
    return '';
  }
  function render() {
    if (panel.hidden) return;
    const firstUse = !st.items.length;
    msgs.innerHTML = firstUse ? `<div class="lb-hello">${LB_ICON}<b>Hi, I'm LampBee.</b><p>Ask me about your clusters in plain words. For example:</p>
        ${['What needs attention in this namespace?', 'Show error logs of the info deployment in info-mz-stage for the last hour', 'Restart the info deployment in info-mz-stage', 'Why is my pod Pending?']
          .map(s => `<button type="button" class="chip" data-try="${esc(s)}">${esc(s)}</button>`).join('')}
        <p class="muted">I look things up with your own access. Restarts and other changes always ask you to confirm first.</p></div>`
      : st.items.map(itemHTML).join('');
    msgs.scrollTop = msgs.scrollHeight;
    $('#lbSend', panel).textContent = busy ? 'Stop' : 'Send';
    $('#lbSend', panel).classList.toggle('danger', !!busy);
  }
  msgs.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.try) { input.value = b.dataset.try; input.focus(); return; }
    if (b.dataset.opt && !busy) {
      const [i, k] = b.dataset.opt.split(':').map(Number);
      st.items[i].done = true;
      ask(st.items[i].options[k]);
      return;
    }
    if (b.dataset.yes || b.dataset.no) return confirmCard(+(b.dataset.yes ?? b.dataset.no), !!b.dataset.yes);
    const logs = st.items[+(b.dataset.copy ?? b.dataset.dl)];
    if (logs && b.dataset.copy) { e.preventDefault(); navigator.clipboard.writeText(logs.lines.join('\n')).then(() => toast('Log lines copied')); }
    if (logs && b.dataset.dl) { e.preventDefault(); downloadText(`lampbee-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`, logs.lines.join('\n') + '\n', 'text/plain'); }
  });

  // ---- talking to the server: one JSON event per line
  async function stream(path, body, onEvent) {
    busy = new AbortController(); render();
    try {
      const r = await fetch(apiURL(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: busy.signal });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `${r.status} ${r.statusText}`); }
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (line.trim()) { try { onEvent(JSON.parse(line)); } catch {} }
        }
      }
    } catch (e) {
      st.items.push({ kind: 'error', text: e.name === 'AbortError' ? 'Stopped.' : e.message });
    } finally {
      busy = null;
      st.items.forEach(it => { if (it.kind === 'status') it.live = false; });
      save(); render();
    }
  }
  function onEvent(ev) {
    const live = st.items.filter(it => it.kind === 'status' && it.live);
    live.forEach(it => { it.live = false; });
    switch (ev.t) {
      case 'conv': st.conv = ev.conv; break;
      case 'status': st.items.push({ kind: 'status', text: ev.text, live: true }); break;
      case 'logs': st.items.push({ kind: 'logs', title: ev.title, lines: ev.lines || [] }); break;
      case 'ask': st.items.push({ kind: 'ask', text: ev.text, options: ev.options || [] }); break;
      case 'confirm': st.items.push({ kind: 'confirm', id: ev.id, title: ev.title, details: ev.details || [], danger: !!ev.danger }); break;
      case 'message': st.items.push({ kind: 'bot', text: ev.text }); break;
      case 'result': st.items.push({ kind: 'result', ok: !!ev.ok, text: ev.text }); break;
      case 'error': st.items.push({ kind: 'error', text: ev.text }); break;
    }
    save(); render();
  }
  function ask(text) {
    // an unanswered card or question is closed by a new message
    st.items.forEach(it => { if (it.kind === 'confirm' && !it.state) it.state = 'Not confirmed.'; if (it.kind === 'ask') it.done = true; });
    st.items.push({ kind: 'user', text });
    save(); render();
    const c = ctxNow();
    stream('agent/chat', { conv: st.conv, message: text, cluster: c.cluster, namespace: c.namespace }, onEvent);
  }
  function confirmCard(i, approve) {
    const it = st.items[i];
    if (!it || it.state || busy) return;
    it.state = approve ? 'Confirmed…' : 'Cancelled.';
    save(); render();
    stream('agent/confirm', { conv: st.conv, id: it.id, approve }, ev => {
      if (ev.t === 'result') it.state = approve ? (ev.ok ? 'Confirmed.' : 'Confirmed, but it failed.') : 'Cancelled.';
      onEvent(ev);
    });
  }

  async function refresh() {
    try { status = await api('agent/status'); } catch { status = null; }
    const on = !!(status && status.enabled);
    fab.hidden = !on;
    if (!on) panel.hidden = true;
    else {
      $('#lbSub', panel).textContent = `${status.model}${status.allowChanges ? '' : ' · read-only'}`;
      place();
      if (open && panel.hidden) setOpen(true);
    }
    return status;
  }
  return { refresh, open: () => setOpen(true), md };
})();

// ---------------------------------------------------------------- Tools → Configure LampBee (admins)
async function viewLampBeeConfig() {
  let d;
  try { d = await api('agent/config'); } catch (e) {
    main.innerHTML = `<div class="empty-state"><h2>Configure LampBee</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  const draw = () => {
    const c = d.config;
    main.innerHTML = `<div class="page-head"><div><div class="crumbs">Tools</div><h1>Configure LampBee</h1>
        <div class="sub"><span>${c.enabled ? stLabel('on for everyone', 'good') : stLabel('off', 'warning')}</span>${c.updated && c.updatedBy ? `<span class="muted">changed ${age(c.updated)} ago by ${esc(c.updatedBy)}</span>` : ''}</div></div></div>
      <div class="lbc">
      <section class="card"><h3>Assistant</h3>
        <label class="ck"><input type="checkbox" id="lcOn" ${c.enabled ? 'checked' : ''}> Turn LampBee on for everyone (the button at the bottom right of every page)</label>
        <label class="ck"><input type="checkbox" id="lcChg" ${c.allowChanges ? 'checked' : ''} ${d.readOnly ? 'disabled' : ''}> Allow changes: restart, scale, delete a pod, always after the user confirms${d.readOnly ? ' <small class="muted">(KubeLamp runs read-only)</small>' : ''}</label>
        <p class="muted">LampBee acts with each user's own cluster access, never more. Questions and the cluster data it looks up (names, logs, events) are sent to the AI provider below.</p></section>
      <section class="card"><h3>AI provider</h3><div class="al-grid">
        <label class="ct-f"><span>Provider</span><select id="lcProv"><option value="openrouter">OpenRouter</option><option value="github">GitHub Models</option><option value="groq">Groq</option><option value="openai">OpenAI</option><option value="custom">Other OpenAI-compatible API (Ollama, vLLM, …)</option></select></label>
        <label class="ct-f al-full"><span>API URL</span><input type="text" id="lcUrl" value="${esc(c.baseUrl || '')}" spellcheck="false"></label>
        <label class="ct-f al-full"><span>API key ${d.keySet ? '<small class="muted">saved, never shown: type a new one to replace it</small>' : ''}</span>
          <input type="password" id="lcKey" autocomplete="new-password" placeholder="${d.keySet ? '•••••• saved: leave empty to keep' : 'sk-or-…'}" spellcheck="false"></label>
        <div class="ct-f al-full"><span>Model <small class="muted">must support tool calling</small></span>
          <span class="al-inl"><input type="text" id="lcModel" value="${esc(c.model || '')}" placeholder="e.g. anthropic/… (load the list)" spellcheck="false" style="flex:1;min-width:260px">
          <button type="button" class="btn" id="lcLoad">Load models</button></span>
          <select id="lcPick" hidden data-label="Models"></select></div>
        <label class="ck al-full"><input type="checkbox" id="lcTLS" ${c.insecureTLS ? 'checked' : ''}> Skip TLS certificate check (an internal gateway with a private certificate)</label>
      </div></section>
      <section class="card"><h3>Limits and instructions</h3><div class="al-grid">
        <label class="ct-f"><span>Tool steps per question</span><input type="number" id="lcSteps" min="1" max="20" value="${c.maxSteps || 8}"></label>
        <label class="ct-f"><span>Questions per user per hour</span><input type="number" id="lcLimit" min="1" max="1000" value="${c.userLimit || 60}"></label>
        <label class="ct-f al-full"><span>Extra instructions for LampBee <small class="muted">optional, e.g. team conventions</small></span><textarea id="lcInstr" rows="4" maxlength="4000">${esc(c.instructions || '')}</textarea></label>
      </div></section>
      <div class="err-line" id="lcErr"></div>
      <div class="al-row"><button type="button" class="btn primary" id="lcSave">Save</button><button type="button" class="btn" id="lcTest">Test connection</button>
        ${d.keySet ? '<button type="button" class="btn ghost danger" id="lcClear">Remove API key</button>' : ''}<span class="muted" id="lcTestOut"></span></div></div>`;
    $('#lcProv').value = c.provider || 'openrouter';
    // a model belongs to its provider: switching provider (or API URL) clears the model and the loaded list
    const resetModels = hint => {
      $('#lcModel').value = '';
      $('#lcModel').placeholder = hint;
      const s = $('#lcPick'); s.innerHTML = ''; s.value = ''; s.hidden = true;
    };
    const MODEL_HINT = { openrouter: 'e.g. openai/gpt-4.1-mini (load the list)', github: 'e.g. openai/gpt-4.1-mini (load the list)', groq: 'e.g. openai/gpt-oss-120b (load the list)',
      openai: 'e.g. gpt-4.1-mini (load the list)', custom: 'e.g. qwen2.5:14b for Ollama (load the list)' };
    $('#lcModel').placeholder = MODEL_HINT[c.provider || 'openrouter'] || '';
    $('#lcProv').addEventListener('change', e => {
      const u = d.providers[e.target.value];
      $('#lcUrl').value = u || ''; $('#lcUrl').placeholder = u ? '' : 'https://your-gateway.example/v1';
      resetModels(MODEL_HINT[e.target.value] || '');
      $('#lcErr').textContent = '';
    });
    let urlWas = $('#lcUrl').value;
    $('#lcUrl').addEventListener('change', e => { if (e.target.value.trim() !== urlWas.trim()) { urlWas = e.target.value; resetModels(MODEL_HINT[$('#lcProv').value] || ''); } });
    $('#lcModel').addEventListener('input', () => { const s = $('#lcPick'); if (s.value && s.value !== $('#lcModel').value) s.value = ''; });
    $('#lcLoad').onclick = async ev => {
      const b = ev.currentTarget; b.disabled = true; b.textContent = 'Loading…';
      try {
        const ms = await send('POST', 'agent/models', { provider: $('#lcProv').value, baseUrl: $('#lcUrl').value, apiKey: $('#lcKey').value });
        const s = $('#lcPick');
        s.innerHTML = `<option value="">${ms.length} chat models…</option>` + ms.map(m => `<option value="${esc(m.id)}">${esc(m.id)}${m.context ? ` (${Math.round(m.context / 1000)}k)` : ''}${m.tier ? ` · ${esc(m.tier)} tier` : ''}${m.tools ? '' : ' · tool use unknown'}</option>`).join('');
        s.hidden = false;
        s.value = [...s.options].some(o => o.value === $('#lcModel').value) ? $('#lcModel').value : '';
        s.onchange = () => { if (s.value) $('#lcModel').value = s.value; };
      } catch (e) { $('#lcErr').textContent = e.message; }
      b.disabled = false; b.textContent = 'Load models';
    };
    const body = extra => ({ enabled: $('#lcOn').checked, allowChanges: $('#lcChg').checked, provider: $('#lcProv').value, baseUrl: $('#lcUrl').value.trim(),
      apiKey: $('#lcKey').value.trim(), model: $('#lcModel').value.trim(), insecureTLS: $('#lcTLS').checked, maxSteps: +$('#lcSteps').value || 0,
      userLimit: +$('#lcLimit').value || 0, instructions: $('#lcInstr').value, ...extra });
    const saveIt = async extra => {
      $('#lcErr').textContent = '';
      try { d = await send('PUT', 'agent/config', body(extra)); draw(); toast('LampBee settings saved'); LampBee.refresh(); return true; }
      catch (e) { $('#lcErr').textContent = e.message; return false; }
    };
    $('#lcSave').onclick = () => saveIt();
    $('#lcClear')?.addEventListener('click', async () => {
      if (await confirmDanger('Remove the API key', 'Remove the saved API key? LampBee is turned off until a new key is saved.', 'Remove')) saveIt({ clearKey: true, enabled: false });
    });
    $('#lcTest').onclick = async ev => {
      const b = ev.currentTarget; b.disabled = true; $('#lcTestOut').textContent = 'Asking the model…';
      try { const r = await send('POST', 'agent/test'); $('#lcTestOut').innerHTML = `${stLabel('works', 'good')} ${esc(r.model)} answered “${esc(r.reply)}” in ${r.ms} ms`; }
      catch (e) { $('#lcTestOut').innerHTML = `${stLabel('failed', 'critical')} ${esc(e.message)}`; }
      b.disabled = false;
    };
  };
  draw();
}
