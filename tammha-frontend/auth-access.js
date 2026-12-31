// Login / register: account type (student or academic supervisor) and validation.
// Same rules as the backend: everyone signs in with the university e-mail. Students register with
// their university e-mail + student ID; academic supervisors register with a university e-mail of
// the chosen university (no student ID). Both verify the e-mail before full access; supervisor
// accounts created by the university administration still use the activation e-mail.
// A red border and a short message appear only for real errors.
(function () {
  const form = document.querySelector('[data-auth-form]');
  if (!form) return;
  const card = form.closest('.auth-access-card');
  const radios = [...form.querySelectorAll('input[name="accountType"]')];
  const fields = () => [...form.querySelectorAll('input:not([type="radio"])')].filter((input) => !input.disabled);
  const ROLES = ['student', 'supervisor'];
  // Personal mailboxes are refused (same list as the backend: university-email-domains.ts).
  const PERSONAL_DOMAINS = ['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.sa', 'outlook.com', 'outlook.sa', 'live.com', 'live.sa', 'msn.com', 'yahoo.com', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'zoho.com', 'tutanota.com', 'hey.com', 'qq.com', '163.com'];
  const PERSONAL_LABELS = ['gmail', 'googlemail', 'hotmail', 'outlook', 'live', 'yahoo', 'icloud', 'protonmail', 'proton', 'aol', 'gmx', 'yandex'];
  // " Name@Uni.Edu.Sa " -> "uni.edu.sa"; exact matching only, like the server
  const domainOf = (email) => String(email || '').trim().toLowerCase().split('@').pop().replace(/\.+$/, '');
  const isPersonal = (d) => PERSONAL_DOMAINS.includes(d) || PERSONAL_LABELS.includes(d.split('.')[0]);
  // wake the server while the visitor types: after a quiet period the first request can be slow
  try { const base = (window.TAMMHA_CONFIG || {}).apiBaseUrl; if (base) fetch(base.replace(/\/+$/, '') + '/health', { cache: 'no-store' }).catch(() => {}); } catch (e) { /* ignore */ }

  // ----- show / hide the password (eye button inside the field) -----
  const EYE = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6A17.3 17.3 0 0 0 2 12s3.5 7 10 7a10.3 10.3 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const en = () => document.documentElement.lang === 'en';
  form.querySelectorAll('input[type="password"]').forEach((input) => {
    input.dataset.pw = '1';
    const wrap = document.createElement('span'); wrap.className = 'pw-field';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    const eye = document.createElement('button'); eye.type = 'button'; eye.className = 'pw-eye'; eye.innerHTML = EYE;
    const label = () => { const shown = input.type === 'text'; eye.setAttribute('aria-pressed', String(shown)); eye.setAttribute('aria-label', shown ? (en() ? 'Hide the password' : 'إخفاء كلمة المرور') : (en() ? 'Show the password' : 'إظهار كلمة المرور')); };
    label();
    eye.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; eye.innerHTML = input.type === 'text' ? EYE_OFF : EYE; label(); input.focus(); });
    wrap.appendChild(eye);
  });
  const verifyNotice = document.querySelector('[data-verify-notice]');
  if (verifyNotice && new URLSearchParams(location.search).get('verify') === '1') verifyNotice.hidden = false;

  // ----- Account type -----
  // the supervisor background is loaded early, so switching shows it at once
  try { new Image().src = 'assets/auth-background-supervisor.jpg'; } catch (e) { /* ignore */ }
  function setRole(role) {
    if (!ROLES.includes(role)) role = 'student';
    const i = ROLES.indexOf(role);
    radios.forEach((radio) => { radio.checked = radio.value === role; });
    card.classList.toggle('is-supervisor', role === 'supervisor');
    // the supervisor account type has its own background picture
    document.body.classList.toggle('auth-role-supervisor', role === 'supervisor');
    form.querySelectorAll('[data-role-field]').forEach((label) => {
      const on = label.dataset.roleField === role;
      label.hidden = !on;
      (label.matches('input, button') ? [label] : [...label.querySelectorAll('input, button')]).forEach((input) => {
        input.disabled = !on;
        if (!on && input.matches('input') && input.closest('label')) setError(input, '');
      });
    });
    form.querySelectorAll('[data-role-text]').forEach((el) => { el.textContent = el.dataset.roleText.split('|')[i]; });
    form.querySelectorAll('[data-role-placeholder]').forEach((el) => { el.placeholder = el.dataset.rolePlaceholder.split('|')[i]; });
    document.querySelectorAll('[data-role-link]').forEach((a) => { a.href = a.getAttribute('href').split('?')[0] + (role === 'supervisor' ? '?role=supervisor' : ''); });
    const url = new URL(location.href);
    if (role === 'supervisor') url.searchParams.set('role', 'supervisor'); else url.searchParams.delete('role');
    history.replaceState(null, '', url);
  }
  const role = () => (radios.find((radio) => radio.checked) || {}).value || 'student';

  // ----- Validation -----
  function setError(input, message) {
    const label = input.closest('label');
    if (!label) return;
    let note = label.querySelector('.field-error');
    if (!note) {
      if (!message) return;
      note = document.createElement('small');
      note.className = 'field-error';
      label.appendChild(note);
    }
    note.textContent = message || '';
    note.hidden = !message;
    input.classList.toggle('is-invalid', !!message);
    input.setAttribute('aria-invalid', String(!!message));
  }

  function check(input) {
    const value = input.value.trim();
    if (!value) return 'هذا الحقل مطلوب';
    if (input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return isEnglish() ? 'Enter a valid university email.' : 'أدخل بريدًا جامعيًا صحيحًا';
    // sign-in stays open for older accounts on a personal address (they correct it after signing in)
    if (input.type === 'email' && form.dataset.authForm === 'register' && isPersonal(domainOf(value))) return isEnglish() ? 'Personal emails (Gmail, Outlook, Hotmail, Yahoo, iCloud …) are not accepted. Use your official university email.' : 'لا يُقبل البريد الشخصي (Gmail وOutlook وHotmail وYahoo وiCloud وغيرها). استخدم بريدك الجامعي الرسمي.';
    if (input.hasAttribute('data-university-email') && uniSelect && uniSelect.value) {
      const u = universities.find((x) => x.id === uniSelect.value); const domains = (u && u.emailDomains) || [];
      if (!domains.length) return isEnglish() ? 'Registration is not available for this university yet. Contact support@tammha.site.' : 'التسجيل غير متاح لهذه الجامعة حاليًا. تواصل معنا عبر support@tammha.site.';
      if (!domains.includes(domainOf(value))) return isEnglish() ? `This email does not belong to the selected university. Accepted: ${domains.map((x) => '@' + x).join(', ')}` : `هذا البريد لا يتبع الجامعة المختارة. المقبول: ${domains.map((x) => '@' + x).join('، ')}`;
    }
    if (input.hasAttribute('data-student-number') && !/^[A-Za-z0-9-]{4,30}$/.test(value)) return 'أدخل الرقم الجامعي كما في بطاقتك الجامعية';
    if (form.dataset.authForm === 'register' && input.dataset.pw) {
      const [password, confirmation] = form.querySelectorAll('input[data-pw]');
      if (input === password && (value.length < 8 || !/[A-Za-z\u0600-\u06FF]/.test(value) || !/\d/.test(value))) return 'كلمة المرور 8 أحرف على الأقل، وتحتوي على حرف ورقم';
      if (input === confirmation && value !== password.value.trim()) return 'كلمتا المرور غير متطابقتين';
    }
    return '';
  }

  form.addEventListener('input', (event) => {
    const input = event.target;
    if (input.classList && input.classList.contains('is-invalid')) setError(input, check(input));
  });
  radios.forEach((radio) => radio.addEventListener('change', () => setRole(radio.value)));
  setRole(new URLSearchParams(location.search).get('role'));

  // ----- University list (register) -----
  // Only listed universities whose official e-mail domains are configured: the e-mail
  // entered must belong to the selected one (checked here and again by the server).
  const uniSelect = form.querySelector('[data-university]');
  let universities = [];
  const clean = (s) => String(s == null ? '' : s).replace(/[<>&"]/g, '');
  const uniLabel = (u) => (isEnglish() ? (u.nameEn || u.name) : (u.nameAr || u.name));
  const emailInput = form.querySelector('[data-university-email]');
  function hintDomains() {
    if (!emailInput || !uniSelect) return;
    const u = universities.find((x) => x.id === uniSelect.value);
    const d = u && u.emailDomains && u.emailDomains[0];
    emailInput.placeholder = d ? `name@${d}` : (role() === 'supervisor' ? 'name@university.edu.sa' : 'name@stu.edu.sa');
    if (emailInput.value.trim()) setError(emailInput, check(emailInput));
  }
  function renderUniversities() {
    if (!uniSelect) return;
    const en = isEnglish();
    const keep = uniSelect.value;
    const collator = new Intl.Collator(en ? 'en' : 'ar');
    const listed = universities
      .filter((u) => !u.isCustom && u.registrationOpen !== false && (u.emailDomains || []).length)
      .sort((a, b) => collator.compare(uniLabel(a), uniLabel(b)));
    let html = `<option value="">${en ? 'Select the university' : 'اختر الجامعة'}</option>`;
    html += listed.map((u) => `<option value="${clean(u.id)}">${clean(uniLabel(u))}</option>`).join('');
    uniSelect.innerHTML = html;
    if (keep && [...uniSelect.options].some((o) => o.value === keep)) uniSelect.value = keep;
    hintDomains();
  }
  if (uniSelect) {
    uniSelect.addEventListener('change', () => { setError(uniSelect, ''); hintDomains(); });
    renderUniversities();
    new MutationObserver(renderUniversities).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  }
  if (uniSelect && window.TammhaApi) {
    window.TammhaApi.get('/universities', { auth: false }).then((list) => {
      universities = Array.isArray(list) ? list : [];
      renderUniversities();
    }).catch((e) => showFormError(window.TammhaApi.message(e)));
  }

  // ----- Server errors -----
  let formError = form.querySelector('.auth-access-error');
  function showFormError(text) {
    if (!formError) { formError = document.createElement('p'); formError.className = 'auth-access-error'; formError.setAttribute('role', 'alert'); form.querySelector('.auth-access-primary').before(formError); }
    formError.textContent = text || ''; formError.hidden = !text;
  }
  const params = new URLSearchParams(location.search);
  if (params.get('expired') === '1') showFormError(isEnglish() ? 'The session has ended. Please sign in again.' : 'انتهت الجلسة. سجّل الدخول مجددًا.');
  function isEnglish() { return document.documentElement.lang === 'en'; }
  // a relative page of this site only (never another origin)
  function nextPage(fallback) {
    const n = params.get('next') || '';
    return /^[a-z0-9-]+\.html([?#].*)?$/i.test(n) && !/^(login|register)\.html/i.test(n) ? n : fallback;
  }
  const homeOf = (user) => (user.role === 'SUPERVISOR' ? 'supervisor.html' : 'dashboard.html');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let firstInvalid = null;
    fields().forEach((input) => {
      const message = check(input);
      setError(input, message);
      if (message && !firstInvalid) firstInvalid = input;
    });
    if (uniSelect && !uniSelect.disabled && !uniSelect.value) {
      setError(uniSelect, isEnglish() ? 'Select the university' : 'اختر الجامعة');
      firstInvalid = firstInvalid || uniSelect;
    }
    if (firstInvalid) { firstInvalid.focus(); return; }
    const Api = window.TammhaApi;
    const submit = form.querySelector('.auth-access-primary');
    showFormError('');
    submit.disabled = true;
    try {
      if (form.dataset.authForm === 'login') {
        const [email, password] = [form.querySelector('input[type="email"]').value.trim(), form.querySelector('input[data-pw]').value];
        // from the click until the next page opens: only the Tammha logo and "جارٍ تسجيل الدخول"
        // on a plain screen (no waiting messages); on an error the form comes back with the message
        window.addEventListener('pageshow', (ev) => { if (ev.persisted) { document.querySelectorAll('.tm-loader--solid').forEach((n) => n.remove()); document.body.classList.remove('tm-loading'); } }, { once: true });
        const signing = window.TammhaLoader ? window.TammhaLoader.show({ solid: true, showSlow: false, label: isEnglish() ? 'Signing in…' : 'جارٍ تسجيل الدخول…' }) : null;
        let res;
        try {
          // the server may be waking up or restarting after an update: the first tries can fail
          // to connect, so the sign-in is tried again a few times before showing an error
          for (let attempt = 0; ; attempt++) {
            const chosen = (radios.find ? radios.find((r) => r.checked) : Array.from(radios).find((r) => r.checked));
            const role = chosen && chosen.value === 'supervisor' ? 'SUPERVISOR' : 'STUDENT';
            try { res = await Api.post('/auth/login', { email, password, role }, { auth: false }); break; }
            catch (err) {
              if (err.code !== 'NETWORK_ERROR' || attempt >= 4) throw err;
              await new Promise((r) => setTimeout(r, 2500 + attempt * 2500));
            }
          }
        } catch (err) {
          if (signing) signing.fail();
          throw err;
        }
        Api.saveTokens(res.tokens, res.user);
        if (res.user.emailVerified === false) { location.href = 'verify-email.html?pending=1'; return; }
        // the account decides the pages, whatever account type was ticked
        location.href = res.user.role === 'SUPERVISOR' ? (/^supervisor/.test(nextPage('')) ? nextPage('') : 'supervisor.html') : nextPage(homeOf(res.user));
        return;
      }
      // students and academic supervisors register themselves with their university e-mail;
      // a supervisor has no student number. The e-mail is verified before full access.
      const isSupervisor = role() === 'supervisor';
      const inputs = form.querySelectorAll('input:not([type="radio"])');
      const fullName = form.querySelector('input[autocomplete="name"]').value.trim().split(/\s+/);
      const email = form.querySelector('[data-university-email]').value.trim().toLowerCase();
      const body = {
        firstName: fullName[0],
        lastName: fullName.slice(1).join(' ') || undefined,
        email,
        password: form.querySelectorAll('input[data-pw]')[0].value,
        universityId: uniSelect.value,
        role: isSupervisor ? 'SUPERVISOR' : 'STUDENT',
        ...(isSupervisor ? {} : { studentNumber: form.querySelector('[data-student-number]').value.trim(), accountEmailIsUniversityEmail: true })
      };
      const res = await Api.post('/auth/register', body, { auth: false, loader: { label: isEnglish() ? 'Creating the account…' : 'جارٍ إنشاء الحساب…' } });
      Api.saveTokens(res.tokens, res.user);
      location.href = `verify-email.html?pending=1&email=${encodeURIComponent(email)}`;
    } catch (e) {
      const Api2 = window.TammhaApi;
      if (form.dataset.authForm === 'login' && e.status === 401) showFormError(isEnglish() ? 'The email or password is incorrect.' : 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      else if (e.status === 400 && /password/i.test(e.message || '')) showFormError(isEnglish() ? 'The password needs 8–128 characters with at least one letter and one digit.' : 'كلمة المرور من 8 إلى 128 حرفًا، وتحتوي على حرف ورقم على الأقل.');
      else if (['PERSONAL_EMAIL_NOT_ALLOWED', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH', 'UNIVERSITY_EMAIL_DOMAINS_NOT_CONFIGURED', 'INVALID_EMAIL', 'EMAIL_ALREADY_REGISTERED'].includes(e.code) && form.querySelector('[data-university-email]')) {
        const input = form.querySelector('[data-university-email]');
        setError(input, Api2.message(e)); input.focus();
      }
      else if (e.code === 'LOGIN_ROLE_MISMATCH') showFormError(isEnglish() ? 'Incorrect account type. Please try again.' : 'نوع الدخول غير صحيح. يرجى إعادة المحاولة.');
      else if (e.code === 'NETWORK_ERROR') showFormError(isEnglish() ? 'The server is not answering right now (it may be starting or updating). Wait a minute and try again.' : 'الخادم لا يستجيب حاليًا، وقد يكون قيد التشغيل أو التحديث. انتظر دقيقة ثم أعد المحاولة.');
      else showFormError(Api2.message(e));
    } finally {
      submit.disabled = false;
    }
  });
})();
