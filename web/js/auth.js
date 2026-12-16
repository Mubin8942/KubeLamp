'use strict';
/* Sign-in, the forced password change, the user menu, and (for admins) user management. */

const Auth = (() => {
  let shown = false;

  const screen = (inner) => {
    $('#authScreen')?.remove();
    const el = document.createElement('div');
    el.id = 'authScreen';
    el.className = 'auth-screen';
    el.innerHTML = `<div class="auth-card card">${inner}</div>`;
    document.body.appendChild(el);
    document.body.classList.add('auth-on');
    return el;
  };
  const close = () => { $('#authScreen')?.remove(); document.body.classList.remove('auth-on'); shown = false; };
  const head = (title, sub) => `<div class="auth-head"><img src="logo.png" alt="" width="48" height="48"><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div>`;
  const post = async (path, body) => {
    const r = await fetch(apiURL(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw httpErr(r, d);
    return d;
  };

  // resolves with the signed-in user
  function signIn(message) {
    if (shown) return new Promise(() => {});
    shown = true;
    S.timers.forEach(clearInterval); S.timers = []; S.abort?.abort();
    return new Promise(resolve => {
      const el = screen(`${head('Sign in to KubeLamp', message ? esc(message) : 'Use the account your administrator gave you.')}
        <form class="auth-form" id="authForm" autocomplete="on">
          <label class="kc-f"><span>Username</span><input type="text" id="auUser" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
          <label class="kc-f"><span>Password</span><input type="password" id="auPass" autocomplete="current-password" required></label>
          <div class="auth-err" id="auErr" role="alert"></div>
          <button class="btn primary auth-go" type="submit">Sign in</button>
        </form>`);
      $('#auUser', el).focus();
      $('#authForm', el).addEventListener('submit', async e => {
        e.preventDefault();
        const b = $('.auth-go', el); b.disabled = true; $('#auErr', el).textContent = '';
        try {
          const d = await post('auth/login', { username: $('#auUser', el).value.trim(), password: $('#auPass', el).value });
          close();
          resolve(d.user);
        } catch (err) {
          $('#auErr', el).textContent = err.message;
          $('#auPass', el).value = ''; $('#auPass', el).focus();
        } finally { b.disabled = false; }
      });
    });
  }

  // forced (temporary password) or voluntary; resolves with the updated user, or null if cancelled
  function changePassword(user, forced) {
    shown = true;
    return new Promise(resolve => {
      const el = screen(`${head(forced ? 'Choose your password' : 'Change password',
        forced ? `Hi <b>${esc(user.username)}</b> — you signed in with a temporary password. Set your own to continue.` : `Signed in as <b>${esc(user.username)}</b>. Other browsers are signed out after the change.`)}
        <form class="auth-form" id="pwForm">
          <input type="text" autocomplete="username" value="${esc(user.username)}" hidden>
          <label class="kc-f"><span>${forced ? 'Temporary password' : 'Current password'}</span><input type="password" id="pwCur" autocomplete="current-password" required></label>
          <label class="kc-f"><span>New password</span><input type="password" id="pwNew" autocomplete="new-password" minlength="8" required></label>
          <label class="kc-f"><span>Repeat new password</span><input type="password" id="pwRep" autocomplete="new-password" minlength="8" required></label>
          <p class="muted auth-hint">At least 8 characters, not your username.</p>
          <div class="auth-err" id="pwErr" role="alert"></div>
          <button class="btn primary auth-go" type="submit">${forced ? 'Set password and continue' : 'Change password'}</button>
          <button class="btn ghost" type="button" id="pwAlt">${forced ? 'Sign out' : 'Cancel'}</button>
        </form>`);
      $('#pwCur', el).focus();
      $('#pwAlt', el).onclick = async () => { if (forced) { await signOut(); } else { close(); resolve(null); } };
      $('#pwForm', el).addEventListener('submit', async e => {
        e.preventDefault();
        const err = $('#pwErr', el);
        if ($('#pwNew', el).value !== $('#pwRep', el).value) { err.textContent = 'The new passwords don\'t match.'; return; }
        const b = $('.auth-go', el); b.disabled = true; err.textContent = '';
        try {
          const d = await post('auth/password', { current: $('#pwCur', el).value, new: $('#pwNew', el).value });
          close();
          toast('Password changed');
          resolve(d.user);
        } catch (x) { err.textContent = x.message; } finally { b.disabled = false; }
      });
    });
  }

  async function signOut() {
    await fetch(apiURL('auth/logout'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    try { sessionStorage.clear(); } catch {}
    location.replace(location.pathname); // fresh page: nothing of the old user stays in memory
  }

  // before the app starts: a signed-in user who has a real password
  async function ready() {
    let user = null;
    const r = await fetch(apiURL('auth/me'));
    if (r.ok) user = (await r.json()).user;
    if (!user) user = await signIn();
    while (user.mustChange) user = await changePassword(user, true) || user;
    return user;
  }

  function menu(anchor) {
    const u = S.info?.user || {};
    openPop(anchor, [
      { head: `${u.username || ''} · ${u.role || 'user'}${u.role === 'operations' && !u.canEdit ? ' (view)' : ''}` },
      { label: 'Settings', icon: ICON.edit, run: () => { location.hash = '#/settings'; } },
      { label: 'Change password', icon: ICON.edit, run: () => changePassword(u, false) },
      'sep',
      { label: 'Sign out', icon: ICON.del, run: signOut },
    ]);
  }

  return { signIn, changePassword, signOut, ready, menu };
})();

// ------------------------------------------------------------------ admin: users (Settings page)
const ROLE_OPTS = [
  ['user', 'User — their own kubeconfigs and clusters'],
  ['operations', 'Operations — admin managed kubeconfigs'],
  ['admin', 'Admin — also manages users and server settings'],
];
const roleSelect = (id, cur) => `<label class="field">Role<select id="${id}">${ROLE_OPTS.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const roleCell = u => u.role === 'admin' ? '<span class="kind">admin</span>'
  : u.role === 'operations' ? `<span class="kind">operations</span> ${(u.scopes || ['view']).map(x => `<span class="chip">${esc(x)}</span>`).join(' ')}${u.kubeconfig ? '' : ' ' + stLabel('No kubeconfig', 'warning')}`
  : 'user';
const fmtSize = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';

// The Operations section of the Add user / Update permissions dialogs: the kubeconfig the
// admin manages for the user, and the scopes. state.kc holds a newly chosen file.
function opsBox(cur, scopes) {
  const edit = (scopes || []).includes('edit');
  const file = cur ? `<div class="ops-file">${KC_ICON.file}<div class="ops-file-main"><b>${esc(cur.name)}</b>
      <span class="muted">${cur.contexts.length} context${cur.contexts.length === 1 ? '' : 's'}${cur.contexts.length ? ' · ' + esc(cur.contexts.join(', ')) : ''} · ${fmtSize(cur.size)}${cur.updated ? ' · ' + age(cur.updated) + ' ago' : ''}</span>
      ${cur.error ? `<span class="crit-t">${esc(cur.error)}</span>` : ''}</div><button type="button" class="btn sm" data-ops-replace>Replace</button></div>` : '';
  return `<div class="ops-box" data-ops>
    <div class="ops-sec"><span class="ops-h">Kubeconfig <small class="muted">KubeLamp keeps it; the user never sees or downloads it</small></span>
      <div data-ops-cur>${file}</div>
      <div data-ops-pick ${cur ? 'hidden' : ''}>
        <label class="kc-drop ops-drop">${KC_ICON.upload}<b data-ops-label>Drop the kubeconfig here</b><span class="muted">or click to choose · <a href="#" data-ops-paste>paste it instead</a></span>
          <input type="file" data-ops-file accept=".yaml,.yml,.conf,.config,.kubeconfig,text/yaml,text/plain,*/*"></label>
        <div data-ops-pastebox hidden><textarea data-ops-text rows="8" spellcheck="false" placeholder="apiVersion: v1&#10;kind: Config&#10;…"></textarea></div>
      </div></div>
    <div class="ops-sec"><span class="ops-h">Scopes</span>
      <div class="ops-scopes">
        <label class="ops-scope on"><input type="checkbox" checked disabled> <span><b>View</b>
          <small>Every page, pod logs, pod exec, File transfer, File explorer, Pod Connectivity Inspector and a read-only kubectl console. No YAML edit, scale, restart, delete or Run now.</small></span></label>
        <label class="ops-scope ${edit ? 'on' : ''}"><input type="checkbox" data-ops-edit ${edit ? 'checked' : ''}> <span><b>Edit</b>
          <small>Also edit YAML, scale, restart, delete, cordon and run CronJobs: everything the kubeconfig itself allows.</small></span></label>
      </div></div></div>`;
}
function bindOps(d, state) {
  const box = $('[data-ops]', d);
  if (!box) return;
  const pick = $('[data-ops-pick]', box), label = $('[data-ops-label]', box);
  $('[data-ops-replace]', box)?.addEventListener('click', () => { pick.hidden = false; $('[data-ops-cur]', box).hidden = true; });
  const take = async f => {
    if (!f) return;
    state.kc = { name: f.name, yaml: await f.text() };
    label.textContent = `${f.name} · ${fmtSize(f.size)} — ready`;
    pick.querySelector('.ops-drop').classList.add('ok');
  };
  $('[data-ops-file]', box).addEventListener('change', e => take(e.target.files[0]));
  const drop = $('.ops-drop', box);
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); });
  $('[data-ops-paste]', box).addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    $('[data-ops-pastebox]', box).hidden = false; drop.hidden = true;
    const ta = $('[data-ops-text]', box);
    state.ed = yamlEditor(ta, {});
    ta.focus();
  });
  const ed = $('[data-ops-edit]', box);
  ed.addEventListener('change', () => ed.closest('.ops-scope').classList.toggle('on', ed.checked));
  state.read = () => {
    const pasted = $('[data-ops-pastebox]', box).hidden ? '' : $('[data-ops-text]', box).value;
    const kc = pasted.trim() ? { name: 'kubeconfig', yaml: pasted } : state.kc;
    return { kc, scopes: ed.checked ? ['view', 'edit'] : ['view'] };
  };
}
// shows the Operations section only while that role is selected
function bindRoleSwitch(d, sel, slot, cur, scopes, state) {
  const sync = () => {
    if (sel.value === 'operations') {
      if (!$('[data-ops]', slot)) { slot.innerHTML = opsBox(cur, scopes); bindOps(d, state); }
      slot.hidden = false;
    } else slot.hidden = true;
  };
  sel.addEventListener('change', sync);
  sync();
}

async function usersSection(box) {
  const me = S.info?.user || {};
  const load = async () => {
    let list;
    try { list = await api('users'); } catch (e) { box.innerHTML = `<p class="crit-t">${esc(e.message)}</p>`; return; }
    box.innerHTML = `<div class="tbl-wrap"><table class="t"><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>
      ${list.map(u => `<tr data-id="${esc(u.id)}"><td class="name">${esc(u.username)}${u.id === me.id ? ' <span class="tag cur">you</span>' : ''}</td>
        <td>${roleCell(u)}</td>
        <td>${u.mustChange ? stLabel('Temporary password', 'warning') : stLabel('Active', 'good')}</td>
        <td class="muted">${age(u.created)} ago</td>
        <td class="act"><button class="icon-btn" data-menu title="Actions">${ICON.more}</button></td></tr>`).join('')}</tbody></table></div>`;
    $$('[data-menu]', box).forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const u = list.find(x => x.id === b.closest('tr').dataset.id);
      const self = u.id === me.id;
      openPop(b, [
        ...(self ? [] : [{ label: 'Update permissions…', icon: ICON.scale, run: () => perms(u) }]),
        ...(u.role === 'operations' ? [{ label: u.kubeconfig ? 'Replace kubeconfig…' : 'Add kubeconfig…', icon: ICON.edit, run: () => perms(u, true) }] : []),
        { label: 'Reset password…', icon: ICON.edit, run: () => resetPw(u) },
        ...(self ? [] : ['sep', { label: 'Delete user', icon: ICON.del, danger: true, run: () => del(u) }]),
      ]);
    }));
  };
  const genPw = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, x => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 55]).join(''); };
  const pwField = (id) => `<label class="field">Temporary password<span class="pw-row"><input type="text" id="${id}" autocomplete="off" spellcheck="false" minlength="8">
    <button type="button" class="btn sm" data-gen="${id}">Generate</button></span><small>They must change it the first time they sign in. Share it with them privately.</small></label>`;
  const bindGen = d => $$('[data-gen]', d).forEach(b => b.addEventListener('click', () => { $('#' + b.dataset.gen, d).value = genPw(); }));
  const add = () => {
    const st = {};
    return modal({
      title: 'Add user',
      body: `<label class="field">Username<input type="text" id="nuName" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
        ${pwField('nuPw')}
        ${roleSelect('nuRole', 'user')}<div data-ops-slot hidden></div>`,
      init: d => { bindGen(d); bindRoleSwitch(d, $('#nuRole', d), $('[data-ops-slot]', d), null, ['view'], st); },
      actions: [{ label: 'Cancel', value: false }, { label: 'Add user', kind: 'primary', submit: true, run: async d => {
        const role = $('#nuRole', d).value;
        const body = { username: $('#nuName', d).value.trim(), password: $('#nuPw', d).value, role };
        if (role === 'operations') {
          const o = st.read();
          if (!o.kc) throw new Error('Choose or paste the kubeconfig this user will work with.');
          body.kubeconfig = o.kc; body.scopes = o.scopes;
        }
        await send('POST', 'users', body);
        return true;
      } }],
    }).then(ok => { if (ok) { toast('User added'); load(); } });
  };
  // role, scopes and (for Operations) the kubeconfig; kcOnly opens it to replace the file
  const perms = (u, kcOnly) => {
    const st = {};
    const self = u.id === me.id;
    return modal({
      title: `${kcOnly ? (u.kubeconfig ? 'Replace kubeconfig' : 'Add kubeconfig') : 'Update permissions'} for ${u.username}`,
      body: `${self ? '' : roleSelect('upRole', u.role)}<div data-ops-slot hidden></div>
        <p class="muted ops-note">Applies on their next click; they stay signed in (except when they become or stop being an admin). Open consoles follow the new scopes at the next command.</p>`,
      init: d => {
        const sel = $('#upRole', d) || { value: u.role, addEventListener() {} };
        bindRoleSwitch(d, sel, $('[data-ops-slot]', d), u.kubeconfig, u.scopes, st);
        if (kcOnly) $('[data-ops-replace]', d)?.click();
      },
      actions: [{ label: 'Cancel', value: false }, { label: 'Save permissions', kind: 'primary', submit: true, run: async d => {
        const role = $('#upRole', d)?.value || u.role;
        const body = { role };
        if (role === 'operations') {
          const o = st.read();
          if (!o.kc && !u.kubeconfig) throw new Error('Choose or paste the kubeconfig this user will work with.');
          if (o.kc) body.kubeconfig = o.kc;
          body.scopes = o.scopes;
        } else if (u.role === 'operations' && !await confirmDanger(`Stop managing ${u.username}'s access?`,
          'The kubeconfig you gave them is removed from the server. As a ' + (role === 'admin' ? 'admin' : 'user') + ' they add their own kubeconfigs.', 'Continue')) return false;
        await send('PUT', 'users/' + enc(u.id), body);
        return true;
      } }],
    }).then(ok => { if (ok) { toast(`Permissions saved for ${u.username}`); load(); } });
  };
  const resetPw = u => modal({
    title: `Reset password for ${u.username}`, body: pwField('rpPw') + '<p>They are signed out everywhere.</p>', init: bindGen,
    actions: [{ label: 'Cancel', value: false }, { label: 'Reset password', kind: 'primary', submit: true, run: async d => {
      await send('PUT', 'users/' + enc(u.id), { password: $('#rpPw', d).value }); return true;
    } }],
  }).then(ok => { if (ok) { toast(`Password reset for ${u.username}`); load(); } });
  const del = async u => {
    if (!await confirmDanger(`Delete ${u.username}?`, 'They are signed out, and their kubeconfigs are deleted from the server. This can\'t be undone.')) return;
    try { await send('DELETE', 'users/' + enc(u.id)); toast(`Deleted ${u.username}`); load(); } catch (e) { toast(e.message, 'err'); }
  };
  $('#usersAdd')?.addEventListener('click', add);
  await load();
}
