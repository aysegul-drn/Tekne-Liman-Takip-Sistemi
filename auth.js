(function () {
  'use strict';

  // Üst çubuktaki oturum kutusu: kullanıcı adı, (yöneticiyse) yönetim linki ve çıkış butonu.
  var box = document.getElementById('authBox');
  if (!box) return;

  fetch('/api/me', { credentials: 'same-origin' })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (!data || !data.user) return;
      document.getElementById('authUser').textContent = data.user.name || data.user.email;
      if (data.user.role === 'admin') document.getElementById('adminLink').classList.remove('hidden');
      box.classList.remove('hidden');
      box.classList.add('flex');
    })
    .catch(function () {});

  document.getElementById('btnLogout').addEventListener('click', function () {
    fetch('/api/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    }).finally(function () {
      location.replace('/login.html');
    });
  });
})();
