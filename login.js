(function () {
  'use strict';

  var MESSAGES = {
    google: 'Google ile giriş tamamlanamadı. Lütfen tekrar deneyin.',
    unverified: 'Google hesabınızın e-posta adresi doğrulanmamış.',
    disabled: 'Hesabınız devre dışı bırakılmış. Yönetici ile iletişime geçin.',
    password_account: 'Bu e-posta ile şifreli bir hesap var. Lütfen e-posta ve şifrenizle giriş yapın.'
  };

  var mode = 'login';
  var tabLogin = document.getElementById('tabLogin');
  var tabRegister = document.getElementById('tabRegister');
  var form = document.getElementById('authForm');
  var nameField = document.getElementById('nameField');
  var nameInput = document.getElementById('name');
  var emailInput = document.getElementById('email');
  var passwordInput = document.getElementById('password');
  var pwHint = document.getElementById('pwHint');
  var errorBox = document.getElementById('formError');
  var submitBtn = document.getElementById('submitBtn');

  function showError(text) {
    errorBox.textContent = text;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.add('hidden');
  }

  function setMode(next) {
    mode = next;
    var isRegister = mode === 'register';
    tabLogin.className = 'py-2 rounded-lg text-xs font-semibold cursor-pointer ' + (isRegister ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-sky-500 text-slate-950');
    tabRegister.className = 'py-2 rounded-lg text-xs font-semibold cursor-pointer ' + (isRegister ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700');
    nameField.classList.toggle('hidden', !isRegister);
    pwHint.classList.toggle('hidden', !isRegister);
    passwordInput.autocomplete = isRegister ? 'new-password' : 'current-password';
    submitBtn.textContent = isRegister ? 'Hesap Oluştur' : 'Giriş Yap';
    clearError();
  }

  tabLogin.addEventListener('click', function () { setMode('login'); });
  tabRegister.addEventListener('click', function () { setMode('register'); });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearError();

    var body = {
      email: emailInput.value.trim(),
      password: passwordInput.value
    };
    if (mode === 'register') {
      body.name = nameInput.value.trim();
      if (body.password.length < 8) {
        showError('Şifre en az 8 karakter olmalıdır.');
        return;
      }
    }

    submitBtn.disabled = true;
    fetch(mode === 'register' ? '/api/register' : '/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || 'Bir hata oluştu.');
          return data;
        });
      })
      .then(function () {
        location.replace('/');
      })
      .catch(function (err) {
        showError(err.message);
        submitBtn.disabled = false;
      });
  });

  fetch('/api/config', { credentials: 'same-origin' })
    .then(function (res) { return res.json(); })
    .then(function (cfg) {
      if (cfg.google) document.getElementById('googleSection').classList.remove('hidden');
    })
    .catch(function () {});

  var params = new URLSearchParams(location.search);
  var errorKey = params.get('error');
  if (errorKey) showError(MESSAGES[errorKey] || MESSAGES.google);

  setMode('login');
})();
