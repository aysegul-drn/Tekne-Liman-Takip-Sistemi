(function () {
  'use strict';

  var tbody = document.getElementById('usersBody');
  var msg = document.getElementById('msg');
  var selfId = null;

  function showMsg(text, ok) {
    msg.textContent = text;
    msg.className = 'text-sm min-h-5 mb-3 ' + (ok ? 'text-emerald-300' : 'text-rose-300');
  }

  function request(path, method, body) {
    var opts = { method: method || 'GET', credentials: 'same-origin', headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'İşlem başarısız.');
        return data;
      });
    });
  }

  function cell(content) {
    var td = document.createElement('td');
    td.className = 'px-3 py-2 align-middle';
    if (content instanceof Node) td.appendChild(content);
    else td.textContent = content;
    return td;
  }

  function select(options, value, disabled, onChange) {
    var s = document.createElement('select');
    s.className = 'bg-slate-900 border border-slate-600 rounded-md px-2 py-1 text-xs disabled:opacity-50';
    s.disabled = disabled;
    options.forEach(function (o) {
      var opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      opt.selected = o.value === value;
      s.appendChild(opt);
    });
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  }

  function button(label, className, onClick, disabled) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.className = className;
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  function update(path, body, okText) {
    request(path, 'PATCH', body)
      .then(function () { showMsg(okText, true); load(); })
      .catch(function (err) { showMsg(err.message, false); load(); });
  }

  function render(users) {
    tbody.textContent = '';
    if (!users.length) {
      var empty = document.createElement('tr');
      empty.appendChild(cell('Henüz kullanıcı yok.'));
      tbody.appendChild(empty);
      return;
    }
    users.forEach(function (u) {
      var isSelf = u.id === selfId;
      var tr = document.createElement('tr');
      tr.appendChild(cell(u.email));
      tr.appendChild(cell(u.name || '-'));
      tr.appendChild(cell(u.created_at));

      tr.appendChild(cell(select(
        [{ value: 'user', label: 'Kullanıcı' }, { value: 'admin', label: 'Yönetici' }],
        u.role, isSelf,
        function (val) { update('/api/admin/users/' + u.id, { role: val }, 'Rol güncellendi.'); }
      )));

      tr.appendChild(cell(select(
        [{ value: 'active', label: 'Aktif' }, { value: 'disabled', label: 'Devre dışı' }],
        u.status, isSelf,
        function (val) { update('/api/admin/users/' + u.id, { status: val }, 'Durum güncellendi.'); }
      )));

      tr.appendChild(cell(button(
        'Sil',
        'px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-400/30 disabled:opacity-40 cursor-pointer',
        function () {
          if (!window.confirm(u.email + ' hesabı kalıcı olarak silinsin mi?')) return;
          request('/api/admin/users/' + u.id, 'DELETE')
            .then(function () { showMsg('Hesap silindi.', true); load(); })
            .catch(function (err) { showMsg(err.message, false); });
        },
        isSelf
      )));

      tbody.appendChild(tr);
    });
  }

  function load() {
    request('/api/admin/users')
      .then(function (data) {
        selfId = data.me;
        render(data.users);
      })
      .catch(function (err) { showMsg(err.message, false); });
  }

  load();
})();
