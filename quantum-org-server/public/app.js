(function () {
  const TOKEN_KEY       = 'clan-data-server-token';
  const FAST_REFRESH_MS = 60_000;  // health + stats + activity — every 60 s
  const SLOW_REFRESH_MS = 300_000; // members, ships, blueprints, leaderboard — every 5 min

  const authGate   = document.getElementById('auth-gate');
  const dashboard  = document.getElementById('dashboard');
  const tokenInput = document.getElementById('token-input');
  const tokenSave  = document.getElementById('token-save');
  const authStatus = document.getElementById('auth-status');

  let token = localStorage.getItem(TOKEN_KEY) || '';
  let isAdmin = false;
  let fastTimer = null;
  let slowTimer = null;

  // ── Helpers ────────────────────────────────────────────────────────────────

  function setStatus(msg, kind) {
    authStatus.textContent = msg;
    authStatus.className = kind || '';
  }

  async function api(path, opts) {
    const res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(opts && opts.headers) },
    });
    if (!res.ok) {
      const answer = await res.json().catch(() => null);
      const err = new Error((answer && answer.error) || 'HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z'));
    return isNaN(d.getTime()) ? '—' : esc(d.toLocaleString());
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  // The two largest units, e.g. "15h 51m", "3d 4h", "2mo 5d", "1y 3mo".
  // A month is a twelfth of a year, so twelve of them always roll over into one.
  function fmtUptime(seconds) {
    const MIN = 60, HOUR = 60 * MIN, DAY = 24 * HOUR, YEAR = 365.25 * DAY, MONTH = YEAR / 12;
    const units = [[YEAR, 'y'], [MONTH, 'mo'], [DAY, 'd'], [HOUR, 'h'], [MIN, 'm']];
    const i = units.findIndex(([size]) => seconds >= size);
    if (i === -1) return '0m';
    const [size, label] = units[i];
    const main = Math.floor(seconds / size) + label;
    if (i === units.length - 1) return main;
    const [nextSize, nextLabel] = units[i + 1];
    const rest = Math.floor((seconds % size) / nextSize);
    return rest ? main + ' ' + rest + nextLabel : main;
  }

  function fmtUec(n) {
    if (n == null || n === 0) return '—';
    return Number(n).toLocaleString() + ' UEC';
  }

  function renderRows(tbodyId, emptyId, rows, mapper) {
    const tbody = document.querySelector('#' + tbodyId + ' tbody');
    const emptyEl = document.getElementById(emptyId);
    tbody.innerHTML = '';
    if (!rows || !rows.length) {
      if (emptyEl) emptyEl.hidden = false;
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    for (const row of rows) {
      const tr = document.createElement('tr');
      tr.innerHTML = mapper(row);
      tbody.appendChild(tr);
    }
  }

  // ── Tab navigation ─────────────────────────────────────────────────────────

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(s => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'settings') loadSettings();
    });
  });

  // ── Member management ──────────────────────────────────────────────────────

  async function change(path, method, body) {
    try {
      return await api(path, { method, body: JSON.stringify(body || {}) });
    } catch (e) {
      handleAuthError(e); // anything else, such as "already handled", shows after the refresh
      return null;
    } finally {
      if (token) {
        refreshSlow();
        refreshFast(); // this also changes the member count, stats and activity
      }
    }
  }

  const button = (kind, action, id, text) =>
    '<button class="btn-' + kind + '" data-action="' + action + '" data-id="' + esc(id) + '">' + text + '</button>';

  const ACTIONS = {
    'approve-member': id => change('/api/requests/member/' + id, 'POST', { approve: true }),
    'reject-member':  id => change('/api/requests/member/' + id, 'POST', { approve: false }),
    'approve-link':   id => change('/api/requests/link/' + id, 'POST', { approve: true }),
    'reject-link':    id => change('/api/requests/link/' + id, 'POST', { approve: false }),
    'remove':         id => change('/api/members/' + id + '/status', 'PATCH', { status: 'rejected' }),
    'restore':        id => change('/api/members/' + id + '/status', 'PATCH', { status: 'approved' }),
    'token': async id => {
      const created = await change('/api/members/' + id + '/token', 'POST');
      if (created) showNewToken(created);
    },
  };

  /** Shows everything the member has to fill in, named like the fields in the app. */
  async function showNewToken({ username, token: memberToken, replaced, serverId }) {
    // The address an officer saved for members, or else the one this page is open on.
    const saved = await api('/api/connection').then(c => c.serverUrl, () => null);
    const onlyHere = !saved && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    document.getElementById('new-token-label').textContent =
      'For ' + username + '. Copy it now, the token is only shown once. Send it to them privately. In the app, they open Settings, Org sync, and paste all of it into any field there.' +
      (onlyHere ? ' Replace the Server URL with the address members use, because this one only works on this computer.' : '') +
      (replaced ? ' Their earlier token has stopped working.' : '');
    const value = document.getElementById('new-token-value');
    value.value = [
      'Your handle: ' + username,
      'Server URL: ' + (saved || location.origin),
      'Server ID: ' + serverId,
      'Auth token: ' + memberToken,
    ].join('\n');
    document.getElementById('new-token').hidden = false;
    value.select();
  }

  document.getElementById('add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('add-name');
    const error = document.getElementById('add-error');
    const submit = e.target.querySelector('button');
    submit.disabled = true;
    error.textContent = '';
    try {
      showNewToken(await api('/api/members', { method: 'POST', body: JSON.stringify({ username: name.value }) }));
      name.value = '';
      refreshSlow();
      refreshFast();
    } catch (err) {
      if (!handleAuthError(err)) error.textContent = err.message;
    } finally { submit.disabled = false; }
  });

  // ── Personal tokens ────────────────────────────────────────────────────────

  const NUDGE_KEY = 'org-token-nudge-hidden';
  const nudge = document.getElementById('token-nudge');
  let approved = [];
  let personalOnly = true;

  async function refreshTokenAdvice(members) {
    if (!isAdmin) { nudge.hidden = true; return; }
    approved = members.filter(m => m.status === 'approved');
    try {
      personalOnly = (await api('/api/settings')).personalTokensOnly === 'true';
      showTokenAdvice();
    } catch (e) { handleAuthError(e); }
  }

  function showTokenAdvice() {
    const missing = approved.filter(m => !m.has_token).map(m => m.username);
    const names = missing.slice(0, 10).join(', ') + (missing.length > 10 ? ' and ' + (missing.length - 10) + ' more' : '');
    document.getElementById('personal-only-missing').textContent = !missing.length ? '' :
      (personalOnly ? 'These members can\'t sync, because they have no token of their own: '
        : 'Give these members their own token first, or they can\'t sync any more: ') + names +
      '. Create one under Members, or have them use /token in Discord.';

    // Hiding it lasts until everyone has a token, because then there is something new to say.
    const state = missing.length ? 'missing' : 'ready';
    nudge.dataset.state = state;
    nudge.hidden = personalOnly || localStorage.getItem(NUDGE_KEY) === state;
    document.getElementById('token-nudge-text').innerHTML = missing.length
      ? '<strong>Members can pose as each other.</strong> With the shared token, anyone can upload under the name of a member who has no token of their own. That is ' +
        missing.length + ' of ' + approved.length + ' now.'
      : '<strong>You can switch off the shared token.</strong> ' + (approved.length ? 'Every member has their own token now. ' : '') +
        'Until you do, anyone with the shared token can ask to join under any name.';
  }

  document.getElementById('token-nudge-open').addEventListener('click', () => {
    document.getElementById('settings-tab').click();
    document.getElementById('member-tokens').scrollIntoView();
  });
  document.getElementById('token-nudge-hide').addEventListener('click', () => {
    localStorage.setItem(NUDGE_KEY, nudge.dataset.state);
    nudge.hidden = true;
  });

  // Deleting can't be undone, so it asks in a dialog that says what will be lost.
  const deleteDialog = document.getElementById('delete-dialog');
  const deleteConfirm = document.getElementById('delete-confirm');
  function askToDelete(id, username) {
    document.getElementById('delete-title').textContent = 'Delete all data of ' + username + '?';
    document.getElementById('delete-error').textContent = '';
    deleteConfirm.dataset.id = id;
    deleteDialog.showModal();
  }
  document.getElementById('delete-cancel').addEventListener('click', () => deleteDialog.close());
  deleteConfirm.addEventListener('click', async () => {
    deleteConfirm.disabled = true;
    try {
      await api('/api/members/' + deleteConfirm.dataset.id, { method: 'DELETE' });
      deleteDialog.close();
      hideNewToken();
      refreshSlow();
      refreshFast();
    } catch (e) {
      handleAuthError(e);
      document.getElementById('delete-error').textContent = 'Not deleted: ' + e.message;
    } finally { deleteConfirm.disabled = false; }
  });

  document.getElementById('allow-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('allow-name');
    const status = document.getElementById('allow-status');
    try {
      await api('/api/deleted-members/allow', { method: 'POST', body: JSON.stringify({ username: name.value }) });
      status.textContent = name.value.trim() + ' can join again. They will wait for approval after their app next uploads something.';
      name.value = '';
      refreshSlow();
    } catch (err) {
      handleAuthError(err);
      status.textContent = err.message;
    }
  });

  // One listener for all rows: the server's Content-Security-Policy blocks inline onclick handlers
  document.getElementById('tab-members').addEventListener('click', e => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    if (action === 'delete') {
      askToDelete(id, btn.closest('tr').cells[0].textContent);
      return;
    }
    const question = { 'Remove': 'Really remove?', 'Replace token': 'Really replace?' }[btn.textContent];
    if (question) {
      btn.textContent = question; // a second click goes ahead
      return;
    }
    btn.disabled = true;
    ACTIONS[action](id);
  });

  function hideNewToken() {
    document.getElementById('new-token').hidden = true;
    document.getElementById('new-token-value').value = '';
  }
  document.getElementById('new-token-done').addEventListener('click', hideNewToken);

  function renderPending(pending) {
    document.getElementById('pending-section').hidden = !pending.length;
    const badge = document.getElementById('pending-badge');
    badge.hidden = !pending.length;
    badge.textContent = pending.length;

    renderRows('pending-table', null, pending, r =>
      '<td>' + esc(r.username) + '</td>' +
      '<td>' + (r.kind === 'link' ? 'Discord user <strong>' + esc(r.discordName) + '</strong> says this is them' : 'New member') + '</td>' +
      '<td>' + fmtTime(r.createdAt) + '</td>' +
      '<td>' + button('approve', 'approve-' + r.kind, r.id, 'Approve') + button('reject', 'reject-' + r.kind, r.id, 'Reject') + '</td>'
    );
  }

  function renderMembers(members, settings) {
    renderRows('members-table', 'members-empty', members.filter(m => m.status === 'approved'), m =>
      '<td>' + esc(m.username) + '</td>' +
      '<td>' + (isCollected(settings, 'shareActivity') ? esc(m.session_count) : '—') + '</td>' +
      '<td>' + (settings.fleetIsAnonymous || !isCollected(settings, 'shareShips') ? '—' : esc(m.ship_count)) + '</td>' +
      '<td>' + fmtTime(m.last_seen) + '</td>' +
      (isAdmin
        ? '<td>' + (m.has_discord ? 'Linked' : '—') + '</td>' +
          '<td>' + (m.has_token ? 'Yes' : '—') + '</td>' +
          '<td>' + esc(m.app_version || '—') + '</td>' +
          '<td>' + button('pending', 'token', m.id, m.has_token ? 'Replace token' : 'Create token') +
            button('reject', 'remove', m.id, 'Remove') + button('reject', 'delete', m.id, 'Delete data') + '</td>'
        : '')
    );
    document.querySelectorAll('.admin-only').forEach(el => { el.hidden = !isAdmin; });

    refreshTokenAdvice(members);
    showOldApps(members.filter(m => m.status === 'approved' && m.app_is_old).map(m => m.username));

    const removed = members.filter(m => m.status === 'rejected');
    document.getElementById('removed-section').hidden = !removed.length;
    renderRows('removed-table', null, removed, m =>
      '<td>' + esc(m.username) + '</td>' +
      '<td>' + fmtTime(m.last_seen) + '</td>' +
      '<td>' + button('approve', 'restore', m.id, 'Restore') + button('reject', 'delete', m.id, 'Delete data') + '</td>'
    );
  }

  function showOldApps(names) {
    const hint = document.getElementById('old-apps');
    hint.hidden = !isAdmin || !names.length;
    hint.textContent = 'Still on an older version of the app: ' +
      names.slice(0, 10).join(', ') + (names.length > 10 ? ' and ' + (names.length - 10) + ' more' : '') +
      '. What they share still arrives, but they miss what is new. Ask them to update.';
  }

  function renderDeleted({ count }) {
    // Stays visible after the last one is let back in, so the confirmation can be read.
    if (count) document.getElementById('deleted-section').hidden = false;
    document.getElementById('deleted-hint').textContent = !count ? 'No names are blocked any more.' :
      (count === 1 ? '1 deleted name is' : count + ' deleted names are') +
      ' blocked from uploading. The server doesn\'t keep the names, so type one to let that person back in.';
  }

  // ── Operations ─────────────────────────────────────────────────────────────

  function renderOps(ops) {
    document.getElementById('ops-empty').hidden = ops.length > 0;
    document.getElementById('ops-list').innerHTML = ops.map(op =>
      '<article class="op">' +
        '<h3>' + esc(op.title) + '</h3>' +
        '<p class="hint">' + esc(new Date(op.startsAt).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })) + '</p>' +
        (op.description ? '<p>' + esc(op.description) + '</p>' : '') +
        '<table><tbody>' + op.roles.map(role => {
          const people = op.signups.filter(s => s.role === role.name);
          return '<tr><th>' + esc(role.name) + '</th>' +
            '<td>' + people.length + (role.slots ? ' / ' + role.slots : '') + '</td>' +
            '<td>' + (people.map(s => esc(s.name) + (s.ship ? ' <small>(' + esc(s.ship) + ')</small>' : '')).join(', ') || '—') + '</td></tr>';
        }).join('') + '</tbody></table>' +
      '</article>').join('');
  }

  // ── Goals ──────────────────────────────────────────────────────────────────

  const goalActivity = document.getElementById('goal-activity');
  const goalError = document.getElementById('goal-error');
  let goalMaterials = null;

  const scu = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });

  function renderGoals(goals) {
    document.getElementById('goals-empty').hidden = goals.length > 0;
    document.getElementById('goals-list').innerHTML = goals.map(g => {
      const state = g.isReached ? '<span class="pill goal-reached">Reached</span>' : g.isOver ? '<span class="pill">Ended</span>' : '';
      const until = g.endsAt ? (g.isOver ? 'Ended ' : 'Until ') + fmtTime(g.endsAt) : 'Since ' + fmtTime(g.createdAt);
      return '<article class="goal">' +
        '<div class="goal-heading"><h3>' + esc(g.title) + ' ' + state + '</h3>' + (isAdmin ? button('pending', 'close-goal', g.id, 'Close') : '') + '</div>' +
        (g.note ? '<p>' + esc(g.note) + '</p>' : '') +
        '<progress max="' + esc(g.amount) + '" value="' + esc(Math.min(g.progress, g.amount)) + '" aria-label="' + esc(g.title) + '"></progress>' +
        '<p class="goal-numbers"><span><strong>' + scu(g.progress) + '</strong> / ' + scu(g.amount) + ' SCU, ' +
          Math.floor(g.progress / g.amount * 100) + '%</span><span class="hint">' + until + '</span></p>' +
        '<p class="hint">' + (g.members.map(m => esc(m.username) + ' ' + scu(m.amount)).join(', ') || 'Nobody has logged any yet.') + '</p>' +
      '</article>';
    }).join('');
  }

  async function refreshGoals() {
    try { renderGoals(await api('/api/goals')); } catch (e) { handleAuthError(e); }
  }

  async function suggestMaterials() {
    try {
      goalMaterials = goalMaterials || await api('/api/goals/materials');
      document.getElementById('goal-materials').replaceChildren(...goalMaterials[goalActivity.value].map(name => new Option('', name)));
    } catch (e) { handleAuthError(e); } // typing a name still works
  }
  goalActivity.addEventListener('change', suggestMaterials);
  document.getElementById('goal-material').addEventListener('focus', suggestMaterials);

  document.getElementById('goal-form').addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target;
    const submit = form.querySelector('button');
    const value = id => document.getElementById(id).value.trim();
    submit.disabled = true;
    goalError.textContent = '';
    try {
      await api('/api/goals', {
        method: 'POST',
        body: JSON.stringify({
          activity: goalActivity.value,
          material: value('goal-material') || null,
          amount: Number(value('goal-amount')),
          note: value('goal-note'),
          endsAt: value('goal-ends') ? new Date(value('goal-ends')).toISOString() : null,
        }),
      });
      form.reset();
      refreshGoals();
    } catch (err) {
      if (!handleAuthError(err)) goalError.textContent = err.message;
    } finally { submit.disabled = false; }
  });

  document.getElementById('goals-list').addEventListener('click', async e => {
    const btn = e.target.closest('button[data-action="close-goal"]');
    if (!btn) return;
    if (btn.textContent === 'Close') { btn.textContent = 'Really close?'; return; } // a second click goes ahead
    btn.disabled = true;
    goalError.textContent = '';
    try {
      await api('/api/goals/' + btn.dataset.id + '/close', { method: 'POST' });
    } catch (err) {
      if (!handleAuthError(err)) goalError.textContent = 'Not closed: ' + err.message;
    }
    refreshGoals();
  });

  // ── Settings ───────────────────────────────────────────────────────────────

  async function loadSettings() {
    try {
      const settings = await api('/api/settings');
      document.getElementById('setting-org-name').value = settings.clanName ?? '';
      document.getElementById('personal-only').checked = settings.personalTokensOnly === 'true';
      renderConnection(await api('/api/connection'));
      renderSharing(settings);
      renderAnonymousFleet(settings);
      renderDiscord(await api('/api/discord'));
      renderLastWipe((await api('/api/wipe')).last);
      const windows = await api('/api/start-with-windows');
      el('windows-section').hidden = !windows.supported;
      el('windows-start').checked = windows.enabled;
    } catch (e) { handleAuthError(e); }
  }

  // ── Secure connection ──────────────────────────────────────────────────────

  const connectionAddress = document.getElementById('connection-address');
  const connectionStatus = document.getElementById('connection-saved');
  const connectionKind = () => document.querySelector('[name=connection-kind]:checked').value;

  const HOME_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[(::1\]|f[cd]|fe80)|[^.]+$)|\.(local|lan|home|internal)$/;

  function showConnectionKind() {
    const own = connectionKind() === 'own';
    document.getElementById('connection-label').textContent = own ? 'Address members use' : 'Domain name';
    connectionAddress.placeholder = own ? '203.0.113.7' : 'org.example.com';
    document.getElementById('connection-hint').textContent = own
      ? 'The IP address or name in the http:// address members use now. If they connect from outside your home, that is your public IP address, and your router has to forward the port.'
      : 'Set up the proxy first. The server then checks whether the domain name leads here.';
  }

  function renderConnection(c) {
    document.querySelector('[name=connection-kind][value=' + (c.ownCertificate ? 'own' : 'domain') + ']').checked = true;
    // Before anything is saved, the address this page was opened at is a good guess, unless it only works on this computer.
    const here = /^(localhost|127\.|\[::1\])/.test(location.hostname) ? '' : location.host;
    connectionAddress.value = c.address ? c.address.replace('https://', '') : here;
    document.getElementById('connection-result').hidden = !c.serverUrl;
    document.getElementById('connection-url').value = c.serverUrl || '';
    document.getElementById('connection-url-hint').hidden = !c.ownCertificate;
    document.getElementById('connection-proxy').hidden = !c.untrustedProxy;
    document.getElementById('connection-proxy-setting').textContent = 'TRUST_PROXY=' + c.untrustedProxy;
    showConnectionKind();
  }

  document.querySelectorAll('[name=connection-kind]').forEach(radio => radio.addEventListener('change', showConnectionKind));

  document.getElementById('connection-form').addEventListener('submit', async e => {
    e.preventDefault();
    connectionStatus.className = '';
    connectionStatus.textContent = 'Saving…';
    try {
      const saved = await api('/api/connection', {
        method: 'PATCH',
        body: JSON.stringify({ address: connectionAddress.value, ownCertificate: connectionKind() === 'own' }),
      });
      renderConnection(saved);
      connectionStatus.className = saved.reachable === false ? 'err-text' : 'ok-text';
      connectionStatus.textContent = saved.reachable === false
        ? 'Saved, but the server couldn\'t reach itself at this address. Open it in a browser from outside your network to check it.'
        : saved.reachable ? 'Saved. The address works.' : 'Saved!';
    } catch (err) {
      if (handleAuthError(err)) return;
      connectionStatus.className = 'err-text';
      connectionStatus.textContent = 'Not saved: ' + err.message;
    }
  });

  document.getElementById('connection-copy').addEventListener('click', async () => {
    const url = document.getElementById('connection-url');
    url.select();
    // Browsers only offer the clipboard to encrypted pages. Elsewhere, the older way still works.
    try { await navigator.clipboard.writeText(url.value); } catch { document.execCommand('copy'); }
    document.getElementById('connection-copy').textContent = 'Copied';
    setTimeout(() => { document.getElementById('connection-copy').textContent = 'Copy'; }, 2000);
  });

  if (location.protocol === 'http:' && !HOME_HOST.test(location.hostname)) {
    document.getElementById('auth-unencrypted').hidden = false;
    document.getElementById('auth-encrypted-link').href = 'https://' + location.host + '/';
  }

  // ── Game wipe ──────────────────────────────────────────────────────────────

  const wipeTime = document.getElementById('wipe-time');
  let wipeNow = ''; // what the time field starts with. Left alone, it means this very moment
  let wipeCount = 0;

  const wipedAt = () => (wipeTime.value === wipeNow ? undefined : new Date(wipeTime.value).toISOString());

  async function countWipe() {
    const request = ++wipeCount;
    if (!wipeTime.value) return;
    try {
      const at = wipedAt();
      const { counts } = await api('/api/wipe' + (at ? '?wipedAt=' + encodeURIComponent(at) : ''));
      if (request !== wipeCount) return; // the time was changed again
      document.getElementById('wipe-blueprints-label').textContent = 'Blueprints: ' + counts.blueprints + ' over all members';
      document.getElementById('wipe-ships-label').textContent = 'Ships: ' + counts.ships + ' over all members';
    } catch (e) {
      if (!handleAuthError(e)) document.getElementById('wipe-error').textContent = e.message;
    }
  }

  const wipedParts = ({ blueprints, ships }) => [blueprints && 'blueprints', ships && 'ships'].filter(Boolean).join(' and ');

  function renderLastWipe(last) {
    document.getElementById('wipe-undo').hidden = !last;
    document.getElementById('wipe-status').textContent = !last ? '' :
      'Last wiped on ' + fmtTime(last.at) + ': ' + wipedParts(last) + '. Undo makes members\' apps send them again.';
  }

  document.getElementById('wipe-open').addEventListener('click', () => {
    const now = new Date();
    wipeNow = new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    wipeTime.value = wipeTime.max = wipeNow;
    document.getElementById('wipe-blueprints').checked = document.getElementById('wipe-ships').checked = true;
    document.getElementById('wipe-blueprints-label').textContent = 'Blueprints';
    document.getElementById('wipe-ships-label').textContent = 'Ships';
    document.getElementById('wipe-error').textContent = '';
    document.getElementById('wipe-dialog').showModal();
    countWipe();
  });
  wipeTime.addEventListener('change', countWipe);
  document.getElementById('wipe-cancel').addEventListener('click', () => document.getElementById('wipe-dialog').close());

  document.getElementById('wipe-form').addEventListener('submit', async e => {
    e.preventDefault();
    const confirm = document.getElementById('wipe-confirm');
    confirm.disabled = true;
    try {
      await api('/api/wipe', {
        method: 'POST',
        body: JSON.stringify({
          wipedAt: wipedAt(),
          blueprints: document.getElementById('wipe-blueprints').checked,
          ships: document.getElementById('wipe-ships').checked,
        }),
      });
      document.getElementById('wipe-dialog').close();
      loadSettings();
      refreshSlow();
    } catch (err) {
      if (!handleAuthError(err)) document.getElementById('wipe-error').textContent = 'Not cleared: ' + err.message;
    } finally { confirm.disabled = false; }
  });

  document.getElementById('wipe-undo').addEventListener('click', async () => {
    try {
      const what = wipedParts(await api('/api/wipe/undo', { method: 'POST' }));
      renderLastWipe(null);
      document.getElementById('wipe-status').textContent =
        'Undone. ' + what[0].toUpperCase() + what.slice(1) + ' come back as members open their app, which needs version 2.0.';
      refreshSlow();
    } catch (err) {
      if (!handleAuthError(err)) document.getElementById('wipe-status').textContent = err.message;
    }
  });

  document.getElementById('personal-only').addEventListener('change', async e => {
    const status = document.getElementById('personal-only-status');
    const on = e.target.checked;
    try {
      await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ personalTokensOnly: on }) });
      status.textContent = on ? 'Saved. The shared token no longer works.' : 'Saved. The shared token works again.';
      personalOnly = on;
      showTokenAdvice();
    } catch (err) {
      e.target.checked = !on;
      if (!handleAuthError(err)) status.textContent = 'Could not save. Try again in a moment.';
    }
  });

  // ── What the org collects ──────────────────────────────────────────────────

  const SHARES = {
    shareActivity: {
      title: 'Stop collecting runs and earnings?',
      deletes: 'This deletes every run, payout and total this server has, for all members, and can\'t be undone. The activity feed, leaderboards, stats and goals go away.',
      returns: 'If you turn it on again, it starts from zero. Apps only send what is logged from then on.',
    },
    shareBlueprints: {
      title: 'Stop collecting blueprints?',
      deletes: 'This deletes the blueprints of all members from this server, and can\'t be undone here.',
      returns: 'If you turn it on again, members\' apps send them again the next time they are open.',
    },
    shareShips: {
      title: 'Stop collecting ships?',
      deletes: 'This deletes the ships of all members from this server, and can\'t be undone here. Ships people already added to an operation stay there.',
      returns: 'If you turn it on again, members\' apps send them again the next time they are open.',
    },
  };
  const shareBoxes = [...document.querySelectorAll('[data-share]')];
  const shareDialog = document.getElementById('share-dialog');
  const shareStatus = document.getElementById('share-status');
  const isCollected = (settings, key) => settings[key] !== 'false';

  /** Hides the tabs of what isn't collected. */
  function renderSharing(settings) {
    const [activity, blueprints, ships] = Object.keys(SHARES).map(key => isCollected(settings, key));
    shareBoxes.forEach(box => { box.checked = isCollected(settings, box.dataset.share); });
    document.getElementById('activity-off').hidden = activity;
    document.getElementById('leaderboard').hidden = !activity;
    document.getElementById('stats-row').dataset.activity = activity;
    const shown = { activity: activity || blueprints, blueprints, ships, goals: activity };
    for (const [name, isShown] of Object.entries(shown)) {
      const tab = document.querySelector('.tab[data-tab="' + name + '"]');
      tab.hidden = !isShown;
      if (!isShown && tab.classList.contains('active')) document.querySelector('.tab[data-tab="overview"]').click();
    }
  }

  async function saveShare(key, on) {
    await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ [key]: on }) });
    renderSharing(await api('/api/settings'));
    refreshSlow();
    refreshFast();
  }

  shareBoxes.forEach(box => box.addEventListener('change', async () => {
    const key = box.dataset.share;
    shareStatus.textContent = '';
    if (!box.checked) {
      box.checked = true; // until it is confirmed
      document.getElementById('share-title').textContent = SHARES[key].title;
      document.getElementById('share-deletes').textContent = SHARES[key].deletes;
      document.getElementById('share-return').textContent = SHARES[key].returns;
      document.getElementById('share-error').textContent = '';
      document.getElementById('share-confirm').dataset.share = key;
      shareDialog.showModal();
      return;
    }
    try {
      await saveShare(key, true);
      shareStatus.textContent = 'Saved. ' + (key === 'shareActivity' ? 'What members log from now on arrives here.' : 'It fills up as members open their app.');
    } catch (err) {
      box.checked = false;
      if (!handleAuthError(err)) shareStatus.textContent = 'Could not save. Try again in a moment.';
    }
  }));
  document.getElementById('share-cancel').addEventListener('click', () => shareDialog.close());
  document.getElementById('share-confirm').addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await saveShare(e.target.dataset.share, false);
      shareDialog.close();
      shareStatus.textContent = 'Turned off, and deleted from this server.';
    } catch (err) {
      if (!handleAuthError(err)) document.getElementById('share-error').textContent = 'Not turned off: ' + err.message;
    } finally { e.target.disabled = false; }
  });

  // ── Anonymous fleet ────────────────────────────────────────────────────────

  const anonymousFleet = document.getElementById('anonymous-fleet');
  const anonymousStatus = document.getElementById('anonymous-fleet-status');
  const anonymousDialog = document.getElementById('anonymous-dialog');

  function renderAnonymousFleet({ anonymousFleet: on, anonymousFleetMembers: count }) {
    anonymousFleet.checked = on === 'true';
    const members = count === 1 ? '1 member has' : count + ' members have';
    anonymousStatus.textContent = !count ? '' : on === 'true'
      ? members + ' also asked for this in their own app, so the fleet stays anonymous if you turn this off.'
      : 'The fleet is anonymous now, because ' + members + ' asked for this in their own app.';
  }

  async function saveAnonymousFleet(on) {
    await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ anonymousFleet: on }) });
    renderAnonymousFleet(await api('/api/settings'));
    refreshSlow();
  }

  anonymousFleet.addEventListener('change', async () => {
    if (anonymousFleet.checked) {
      anonymousFleet.checked = false; // until it is confirmed
      document.getElementById('anonymous-error').textContent = '';
      anonymousDialog.showModal();
      return;
    }
    try {
      await saveAnonymousFleet(false);
      if (!anonymousStatus.textContent) anonymousStatus.textContent = 'Saved. Ships have their owners again.';
    } catch (err) {
      anonymousFleet.checked = true;
      if (!handleAuthError(err)) anonymousStatus.textContent = 'Could not save. Try again in a moment.';
    }
  });
  document.getElementById('anonymous-cancel').addEventListener('click', () => anonymousDialog.close());
  document.getElementById('anonymous-confirm').addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await saveAnonymousFleet(true);
      anonymousDialog.close();
    } catch (err) {
      if (!handleAuthError(err)) document.getElementById('anonymous-error').textContent = 'Not saved: ' + err.message;
    } finally { e.target.disabled = false; }
  });

  // ── Start with Windows ─────────────────────────────────────────────────────

  document.getElementById('windows-start').addEventListener('change', async e => {
    const on = e.target.checked;
    e.target.disabled = true;
    try {
      await api('/api/start-with-windows', { method: 'PATCH', body: JSON.stringify({ enabled: on }) });
      el('windows-status').textContent = on ? 'Saved. The server starts the next time you sign in.' : 'Saved. The server no longer starts by itself.';
    } catch (err) {
      e.target.checked = !on;
      if (!handleAuthError(err)) el('windows-status').textContent = 'Not saved: ' + err.message;
    } finally { e.target.disabled = false; }
  });

  const postRows = [...document.querySelectorAll('.post-row')].map(el => ({
    category: el.dataset.category,
    toggle: el.querySelector('input'),
    channel: el.querySelector('select'),
  }));

  const el = id => document.getElementById(id);

  function showResult(id, text, ok) {
    el(id).textContent = text;
    el(id).className = ok ? 'ok-text' : 'err-text';
    if (ok) setTimeout(() => { el(id).textContent = ''; }, 2500);
  }

  const BOT_STATUS = {
    online:     'The bot is online.',
    starting:   'The bot is starting…',
    restarting: 'The bot stopped and is about to start again. If this keeps happening, see the server\'s log.',
    bad_token:  'Discord doesn\'t accept this token. Reset it in the developer portal and paste the new one.',
    separate:   'A bot that runs separately is connected. To let this server run it instead, stop that one first, then paste its token here.',
    stopped:    'The bot is off.',
  };

  let shownBot = '';   // what the pickers were last filled from, so refreshing doesn't undo someone's choice
  let shownPosts = '';

  function fillSelect(select, options, value) {
    select.replaceChildren(...options.map(([text, v]) => new Option(text, v)));
    select.value = value ?? '';
  }

  function fillRoles(guilds, value) {
    const guild = guilds.find(g => g.id === el('bot-guild').value);
    fillSelect(el('bot-role'), [['None', ''], ...(guild ? guild.roles : []).map(r => [r.name, r.id])], value);
    if (el('bot-role').selectedIndex < 0) el('bot-role').value = '';
  }

  function renderBot(bot) {
    const chosen = bot.guilds.some(g => g.id === bot.guildId);
    let status = BOT_STATUS[bot.state];
    if (bot.state === 'online' && bot.problem) status = bot.problem;
    else if (bot.state === 'online' && !bot.guilds.length) status = 'The bot is online. Next, add it to your Discord server.';
    else if (bot.state === 'online' && !chosen) status = 'The bot is online. Next, pick your Discord server below and save.';
    el('bot-status').textContent = status;
    el('bot-status').dataset.state = bot.state === 'online' && (bot.problem || !chosen) ? 'starting' : bot.state;

    el('bot-token').placeholder = bot.hasToken ? 'Saved. Paste a new one to replace it' : '';
    el('bot-token-help').hidden = bot.hasToken && bot.state !== 'bad_token';
    el('bot-toggle').hidden = !bot.hasToken;
    el('bot-toggle').textContent = bot.enabled ? 'Turn off' : 'Turn on';

    el('bot-setup').hidden = !(bot.hasToken && bot.enabled && bot.inviteUrl);
    if (bot.inviteUrl) el('bot-invite').href = bot.inviteUrl;
    el('bot-invite-hint').textContent = bot.guilds.length ? '' : 'It appears here right after.';

    const key = JSON.stringify([bot.guilds, bot.guildId, bot.officerRoleId, bot.timeZone]);
    if (key === shownBot) return;
    shownBot = key;
    fillSelect(el('bot-guild'), [['Pick a server', ''], ...bot.guilds.map(g => [g.name, g.id])], bot.guildId);
    if (!chosen) el('bot-guild').value = bot.guilds.length === 1 ? bot.guilds[0].id : '';
    fillRoles(bot.guilds, bot.officerRoleId);
    el('bot-guild').onchange = () => fillRoles(bot.guilds, '');

    // Until a server is chosen, suggest the time zone of whoever is setting it up
    const zone = bot.guildId ? bot.timeZone : Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zones = [...new Set(['UTC', zone, ...Intl.supportedValuesOf('timeZone')])];
    fillSelect(el('bot-zone'), zones.map(z => [z.replaceAll('_', ' '), z]), zone);
  }

  function renderDiscord({ posts, channels, bot, nextSummaryAt }) {
    renderBot(bot);
    el('discord-posts').hidden = !channels.length;

    const key = JSON.stringify([posts, channels]);
    if (key === shownPosts) return;
    shownPosts = key;
    el('summary-hint').textContent =
      'Activity and top members of the last 7 days, every ' +
      new Date(nextSummaryAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' }) + ' your time.';

    for (const { category, toggle, channel } of postRows) {
      const { enabled, channelId } = posts[category];
      toggle.checked = enabled;
      const options = [['Pick a channel', ''], ...channels.map(c => ['#' + c.name + (c.canPost ? '' : ' (bot can\'t post here)'), c.id])];
      if (channelId && !channels.some(c => c.id === channelId)) options.push(['Channel no longer available', channelId]);
      fillSelect(channel, options, channelId);
    }
  }

  // Setting up the bot is a back and forth with Discord, so keep up while Settings is open
  setInterval(async () => {
    if (!isAdmin || document.hidden || !el('tab-settings').classList.contains('active')) return;
    try { renderDiscord(await api('/api/discord')); } catch (e) { handleAuthError(e); }
  }, 3000);

  async function saveBot(changes, resultId) {
    try {
      renderBot(await api('/api/discord/bot', { method: 'PATCH', body: JSON.stringify(changes) }));
      if (resultId) showResult(resultId, 'Saved!', true);
      return true;
    } catch (e) {
      if (!handleAuthError(e)) showResult(resultId || 'bot-token-saved', e.message, false);
      return false;
    }
  }

  el('bot-token-form').addEventListener('submit', async e => {
    e.preventDefault();
    const value = el('bot-token').value.trim();
    if (!value) { showResult('bot-token-saved', 'Paste the bot\'s token first.', false); return; }
    if (await saveBot({ token: value, enabled: true }, 'bot-token-saved')) el('bot-token').value = '';
  });
  el('bot-toggle').addEventListener('click', () => saveBot({ enabled: el('bot-toggle').textContent === 'Turn on' }));
  el('bot-form').addEventListener('submit', e => {
    e.preventDefault();
    if (!el('bot-guild').value) { showResult('bot-saved', 'Pick your Discord server first.', false); return; }
    saveBot({
      guildId: el('bot-guild').value,
      officerRoleId: el('bot-role').value || null,
      timeZone: el('bot-zone').value,
    }, 'bot-saved');
  });

  document.getElementById('discord-form').addEventListener('submit', async e => {
    e.preventDefault();
    const show = (text, ok) => showResult('discord-saved', text, ok);
    const unset = postRows.find(r => r.toggle.checked && !r.channel.value);
    if (unset) {
      show('Pick a channel for each post you switch on.', false);
      unset.channel.focus();
      return;
    }
    try {
      await api('/api/discord', {
        method: 'PATCH',
        body: JSON.stringify(Object.fromEntries(postRows.map(r =>
          [r.category, { enabled: r.toggle.checked, channelId: r.channel.value || null }]))),
      });
      show('Saved!', true);
    } catch (e) {
      if (!handleAuthError(e)) show('Could not save. Try again in a moment.', false);
    }
  });

  document.getElementById('settings-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          clanName: document.getElementById('setting-org-name').value.trim(),
        }),
      });
      const saved = document.getElementById('settings-saved');
      saved.hidden = false;
      setTimeout(() => { saved.hidden = true; }, 2500);
      // Reflect org name change immediately in the header
      const name = document.getElementById('setting-org-name').value.trim();
      if (name) document.getElementById('org-title').textContent = name;
    } catch (e) { handleAuthError(e); }
  });

  // ── Data refresh ───────────────────────────────────────────────────────────

  function handleAuthError(e) {
    if (e.status === 401) {
      signOut(e.message, 'error');
      return true;
    }
    return false;
  }

  // Runs every 60 s — health, stats, activity feed, goals
  async function refreshFast() {
    refreshGoals();
    try {
      const [health, clanStats, activity] = await Promise.all([
        api('/api/health'),
        api('/api/stats/clan?period=week'),
        api('/api/stats/activity/recent?limit=50'),
      ]);

      const orgName = health.clanName || 'Quantum Org Server';
      document.getElementById('org-title').textContent = orgName;
      document.title = orgName + ' — Dashboard';

      document.getElementById('server-info').innerHTML =
        '<span>' + esc(health.serverId) + '</span> · uptime ' +
        fmtUptime(health.uptimeSeconds);

      document.getElementById('stats-row').innerHTML = [
        ['Members',          health.memberCount],
        ...(document.getElementById('stats-row').dataset.activity === 'false' ? [] : [
          ['Active this week', clanStats.activeMembers],
          ['Sessions (week)',  clanStats.sessionCount],
        ]),
      ].map(([label, value]) =>
        '<div class="stat">' +
          '<div class="value">' + esc(value) + '</div>' +
          '<div class="label">' + esc(label) + '</div>' +
        '</div>'
      ).join('');

      renderRows('activity-table', 'activity-empty', activity, a =>
        '<td>' + fmtTime(a.occurred_at) + '</td>' +
        '<td>' + esc(a.username || '—') + '</td>' +
        '<td>' + esc(a.activity_type) + '</td>' +
        '<td>' + esc(a.description) + '</td>' +
        '<td class="amount">' + (a.amount ? fmtUec(a.amount) : '—') + '</td>'
      );

      authGate.hidden = true;
      dashboard.hidden = false;
    } catch (e) { handleAuthError(e); }
  }

  const boardMetric = document.getElementById('board-metric');
  const boardPeriod = document.getElementById('board-period');

  async function refreshLeaderboard() {
    const metric = boardMetric.value;
    const period = boardPeriod.value;
    try {
      const board = await api('/api/leaderboard/' + metric + '?limit=10&period=' + period);
      if (metric !== boardMetric.value || period !== boardPeriod.value) return; // a newer pick is loading
      document.getElementById('board-unit').textContent = board.unit === 'count' ? 'Sessions' : board.unit;
      renderRows('leaderboard-table', 'leaderboard-empty', board.entries.filter(e => e.value > 0), e =>
        '<td class="rank">' + esc(e.rank) + '</td>' +
        '<td>' + esc(e.username) + '</td>' +
        '<td>' + esc(Number(e.value).toLocaleString()) + '</td>'
      );
    } catch (e) { handleAuthError(e); }
  }

  boardMetric.addEventListener('change', refreshLeaderboard);
  boardPeriod.addEventListener('change', refreshLeaderboard);

  // ── Ships and blueprints ───────────────────────────────────────────────────

  // Turns "ship_weapon" into "Ship weapon".
  const categoryLabel = c => { const words = String(c).replace(/_/g, ' '); return words.charAt(0).toUpperCase() + words.slice(1); };

  // A table with a button for each category and headings that sort it. Keeps both when the data is refreshed.
  function categoryTable({ id, nameKey, categoryKey, categories, sort, mapper }) {
    const buttons = document.getElementById(id + '-categories');
    const headings = document.querySelectorAll('#' + id + '-table th[data-sort]');
    let rows = [];
    let category = '';

    function render() {
      const count = c => rows.filter(r => r[categoryKey] === c).length;
      const shown = categories.filter(c => count(c) || c === category);
      const hadFocus = buttons.contains(document.activeElement);
      buttons.hidden = shown.length < 2 && !category;
      buttons.innerHTML = ['', ...shown].map(c =>
        '<button type="button" data-category="' + esc(c) + '" aria-pressed="' + (c === category) + '">' +
        esc(c ? categoryLabel(c) : 'All') + ' <small>' + (c ? count(c) : rows.length) + '</small></button>').join('');
      if (hadFocus) buttons.querySelector('[aria-pressed="true"]').focus();

      headings.forEach(th => {
        if (th.dataset.sort === sort.key) th.setAttribute('aria-sort', sort.descending ? 'descending' : 'ascending');
        else th.removeAttribute('aria-sort');
      });
      const byName = (a, b) => a[nameKey].localeCompare(b[nameKey], undefined, { numeric: true });
      const order = (a, b) => (typeof a[sort.key] === 'number' ? a[sort.key] - b[sort.key] : String(a[sort.key]).localeCompare(String(b[sort.key]), undefined, { numeric: true }));
      renderRows(id + '-table', id + '-empty', rows
        .filter(r => !category || r[categoryKey] === category)
        .sort((a, b) => order(a, b) * (sort.descending ? -1 : 1) || byName(a, b)), mapper);
      if (rows.length) document.getElementById(id + '-empty').hidden = true; // that text is for when there is nothing at all
    }

    buttons.addEventListener('click', e => {
      const button = e.target.closest('button');
      if (button) { category = button.dataset.category; render(); }
    });
    headings.forEach(th => th.querySelector('button').addEventListener('click', () => {
      sort = { key: th.dataset.sort, descending: sort.key === th.dataset.sort && !sort.descending };
      render();
    }));
    return { show(newRows) { rows = newRows; render(); } };
  }

  const shipsTable = categoryTable({
    id: 'ships', nameKey: 'name', categoryKey: 'type', sort: { key: 'count', descending: true },
    categories: ['combat', 'trading', 'mining', 'salvage', 'medical', 'support', 'racing', 'multi', 'other'], // ShipType in ships.ts
    mapper: s =>
      '<td>' + esc(s.name) + '</td>' +
      '<td>' + esc(categoryLabel(s.type)) + '</td>' +
      '<td>' + (s.scu_capacity ? esc(s.scu_capacity) : '—') + '</td>' +
      '<td>' + esc(s.count) + '</td>' +
      '<td>' + (s.owners.length ? esc(s.owners.map(o => o.username + (o.count > 1 ? ' ×' + o.count : '')).join(', ')) : '—') + '</td>',
  });

  const blueprintsTable = categoryTable({
    id: 'blueprints', nameKey: 'product_name', categoryKey: 'category', sort: { key: 'product_name', descending: false },
    categories: ['armour', 'weapon', 'attachment', 'ship_weapon', 'ship_component', 'ship_tool', 'other'], // BlueprintCategory in catalogue.ts
    mapper: b =>
      '<td>' + esc(b.product_name) + '</td>' +
      '<td>' + esc(categoryLabel(b.category)) + '</td>' +
      '<td>' + esc(b.owners) + '</td>' +
      '<td>' + esc((b.members || []).join(', ')) + '</td>',
  });

  // Runs every 5 min — members (all statuses), ships, blueprints, leaderboard
  async function refreshSlow() {
    try {
      const [members, requests, deleted, ships, blueprints, ops, settings] = await Promise.all([
        api('/api/members?limit=500&status=' + (isAdmin ? 'all' : 'approved')),
        isAdmin ? api('/api/requests') : [],
        isAdmin ? api('/api/deleted-members') : { count: 0 },
        api('/api/members/ships'),
        api('/api/blueprints'),
        api('/api/ops'),
        api('/api/settings'),
        refreshLeaderboard(),
      ]);

      renderSharing(settings);
      renderPending(requests);
      renderMembers(members, settings);
      renderDeleted(deleted);
      renderOps(ops);

      document.getElementById('ships-anonymous').hidden = !settings.fleetIsAnonymous;
      shipsTable.show(ships);
      blueprintsTable.show(blueprints.map(b => ({ ...b, owners: (b.members || []).length })));
    } catch (e) { handleAuthError(e); }
  }

  function startPolling() {
    stopPolling();
    refreshSlow();
    refreshFast();
    slowTimer = setInterval(() => refreshIfVisible(refreshSlow), SLOW_REFRESH_MS);
    fastTimer = setInterval(() => refreshIfVisible(refreshFast), FAST_REFRESH_MS);
  }

  // A dashboard left open in a background tab catches up once someone looks at it again
  let missed = new Set();
  function refreshIfVisible(refresh) {
    if (document.hidden) missed.add(refresh); else refresh();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !fastTimer) return;
    const due = missed;
    missed = new Set();
    due.forEach(refresh => refresh());
  });

  function stopPolling() {
    if (fastTimer) { clearInterval(fastTimer); fastTimer = null; }
    if (slowTimer) { clearInterval(slowTimer); slowTimer = null; }
  }

  // ── Auth ───────────────────────────────────────────────────────────────────

  function signOut(message, kind) {
    stopPolling();
    localStorage.removeItem(TOKEN_KEY);
    token = '';
    isAdmin = false;
    hideNewToken();
    tokenInput.value = '';
    dashboard.hidden = true;
    authGate.hidden = false;
    setStatus(message || '', kind);
  }

  // Finds out what the token may do before loading anything that depends on it
  async function connect() {
    try {
      isAdmin = (await api('/api/session')).isAdmin;
    } catch (e) {
      if (!handleAuthError(e)) setStatus('Could not reach the server. Try again in a moment.', 'error');
      return;
    }
    localStorage.setItem(TOKEN_KEY, token);
    document.getElementById('view-only').hidden = isAdmin;
    document.getElementById('settings-tab').hidden = !isAdmin;
    if (!isAdmin && document.getElementById('settings-tab').classList.contains('active')) {
      document.querySelector('.tab[data-tab="overview"]').click();
    }
    startPolling();
  }

  tokenSave.addEventListener('click', () => {
    const value = tokenInput.value.trim();
    if (!value) { setStatus('Enter a token.', 'error'); return; }
    token = value;
    setStatus('Connecting…', '');
    connect();
  });

  document.getElementById('sign-out').addEventListener('click', () => signOut());
  document.getElementById('admin-sign-in').addEventListener('click', () => {
    signOut();
    tokenInput.focus();
  });

  tokenInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') tokenSave.click();
  });

  if (token) {
    tokenInput.value = token;
    connect();
  }
})();
