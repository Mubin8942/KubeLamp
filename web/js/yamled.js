'use strict';
/* A small YAML editor: the <textarea> stays the source of truth (forms keep reading
   .value), with a coloured copy of the text drawn underneath it, line numbers, Tab /
   Shift+Tab to indent, Enter that keeps the indentation, Ctrl/Cmd+S to save, and the
   line of a YAML error marked. Plain text, no build step.

     const ed = yamlEditor(textarea, { onSave, onChange });
     ed.value / ed.value = …;  ed.markError(message)  // "yaml: line 12: …" marks line 12 */

const YAML_HL = (() => {
  const escH = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const span = (cls, s) => s ? `<span class="y-${cls}">${escH(s)}</span>` : '';
  // a value after "key:" or "- ": the scalar, then a comment if any
  function value(v) {
    if (!v) return '';
    const lead = v.match(/^\s*/)[0];
    let rest = v.slice(lead.length), out = escH(lead);
    // anchors, aliases and tags first
    let m;
    while ((m = rest.match(/^([&*][^\s,[\]{}]+|![^\s]*)(\s*)/))) {
      out += span(m[1][0] === '!' ? 'tag' : 'anchor', m[1]) + m[2];
      rest = rest.slice(m[0].length);
    }
    if (!rest) return out;
    if (/^[|>][-+0-9]*\s*(#.*)?$/.test(rest)) { // block scalar indicator
      const c = rest.indexOf('#');
      return out + span('punc', c < 0 ? rest : rest.slice(0, c)) + (c < 0 ? '' : span('com', rest.slice(c)));
    }
    if ((m = rest.match(/^("(?:[^"\\]|\\.)*"?|'(?:[^']|'')*'?)(.*)$/))) { // quoted
      return out + span('str', m[1]) + tail(m[2]);
    }
    // plain scalar: up to " #"
    const c = rest.search(/\s#/);
    const sc = c < 0 ? rest : rest.slice(0, c), cm = c < 0 ? '' : rest.slice(c);
    const t = sc.trim();
    let cls = 'str';
    if (/^(true|false|yes|no|on|off|True|False|TRUE|FALSE)$/.test(t)) cls = 'bool';
    else if (/^(null|Null|NULL|~)$/.test(t)) cls = 'null';
    else if (/^[-+]?(\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|\.\d+|0x[0-9a-fA-F]+|0o[0-7]+|\.inf|\.nan)$/.test(t)) cls = 'num';
    else if (/^[[{]/.test(t)) cls = 'flow';
    return out + span(cls, sc) + (cm ? span('com', cm) : '');
  }
  const tail = s => {
    if (!s) return '';
    const c = s.search(/\s*#/);
    return c < 0 ? escH(s) : escH(s.slice(0, c)) + span('com', s.slice(c));
  };
  // one line; block: {indent} while inside a | or > block
  function line(l, st) {
    if (st.block !== null) {
      const ind = l.match(/^ */)[0].length;
      if (!l.trim() || ind > st.block) return span('str', l);
      st.block = null;
    }
    if (/^\s*#/.test(l)) return span('com', l);
    if (/^(---|\.\.\.)(\s|$)/.test(l)) return span('doc', l.slice(0, 3)) + tail(l.slice(3));
    let m = l.match(/^(\s*)((?:-\s+)*)(.*)$/);
    let out = escH(m[1]) + (m[2] ? m[2].replace(/-/g, '<span class="y-punc">-</span>') : '');
    const body = m[3];
    const ind = m[1].length + m[2].length;
    // key: value  (key plain or quoted)
    const k = body.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"][^#]*?|<<)(\s*)(:)(\s.*|$)/);
    if (k && !/^[[{]/.test(body)) {
      const v = k[4];
      if (/^\s*[|>][-+0-9]*\s*(#.*)?$/.test(v)) st.block = ind;
      return out + span('key', k[1]) + k[2] + span('punc', ':') + value(v);
    }
    if (/^[|>][-+0-9]*\s*$/.test(body)) st.block = ind - 1;
    return out + value(body);
  }
  return text => {
    const st = { block: null };
    return text.split('\n').map(l => line(l, st)).join('\n');
  };
})();

function yamlEditor(ta, { onSave, onChange } = {}) {
  if (ta._ye) return ta._ye;
  const wrap = document.createElement('div');
  wrap.className = 'ye' + (ta.readOnly ? ' ro' : '');
  if (ta.getAttribute('rows')) wrap.style.setProperty('--ye-rows', ta.getAttribute('rows'));
  wrap.innerHTML = '<div class="ye-gut" aria-hidden="true"></div><div class="ye-main"><pre class="ye-hl" aria-hidden="true"></pre></div>';
  ta.before(wrap);
  $('.ye-main', wrap).appendChild(ta);
  ta.classList.add('ye-ta');
  ta.spellcheck = false;
  ta.setAttribute('wrap', 'off');
  ta.setAttribute('autocapitalize', 'off');
  ta.setAttribute('autocomplete', 'off');
  const gut = $('.ye-gut', wrap), hl = $('.ye-hl', wrap);
  let errLine = 0, frame = 0;
  const draw = () => {
    frame = 0;
    const v = ta.value;
    hl.innerHTML = YAML_HL(v) + '\n ';
    const n = v.split('\n').length;
    let g = '';
    for (let i = 1; i <= n; i++) g += i === errLine ? `<b>${i}</b>\n` : i + '\n';
    gut.innerHTML = g;
    sync();
  };
  const sync = () => { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; gut.scrollTop = ta.scrollTop; };
  const later = () => { if (!frame) frame = requestAnimationFrame(draw); };
  ta.addEventListener('input', () => { errLine = 0; wrap.classList.remove('bad'); later(); onChange && onChange(ta.value); });
  ta.addEventListener('scroll', sync);
  ta.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave && onSave(); return; }
    if (ta.readOnly) return;
    const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
    const ls = v.lastIndexOf('\n', s - 1) + 1; // start of the current line
    if (e.key === 'Tab') {
      e.preventDefault();
      if (s === en && !e.shiftKey) { document.execCommand('insertText', false, '  '); return; }
      // indent / outdent every selected line
      const le = en > s && v[en - 1] === '\n' ? en - 1 : en;
      const block = v.slice(ls, le);
      const out = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
      ta.setSelectionRange(ls, le);
      document.execCommand('insertText', false, out);
      ta.setSelectionRange(ls, ls + out.length);
    } else if (e.key === 'Enter' && !e.shiftKey && s === en) {
      const cur = v.slice(ls, s);
      let ind = cur.match(/^\s*/)[0];
      if (/^\s*-\s/.test(cur) && /:\s*$/.test(cur)) ind += '    ';      // "- name:" → inside the item
      else if (/:\s*([|>][-+]?)?\s*$/.test(cur)) ind += '  ';             // "key:" → one level in
      else if (/^\s*-\s+\S/.test(cur)) ind = ind + '  ';                  // next to a list item's fields
      e.preventDefault();
      document.execCommand('insertText', false, '\n' + ind);
    }
  });
  draw();
  const ed = {
    wrap,
    get value() { return ta.value; },
    set value(v) { ta.value = v; errLine = 0; wrap.classList.remove('bad'); draw(); },
    refresh: draw,
    // "yaml: line 12: did not find expected key" → mark line 12 and scroll to it
    markError(msg) {
      const m = /line (\d+)/i.exec(msg || '');
      errLine = m ? +m[1] : 0;
      wrap.classList.toggle('bad', !!msg);
      draw();
      if (errLine) {
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
        ta.scrollTop = Math.max(0, (errLine - 3) * lh);
        sync();
      }
    },
  };
  ta._ye = ed;
  return ed;
}
