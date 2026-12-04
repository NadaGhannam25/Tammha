// ===== Project overview (project-overview.html) — connected to the API =====
// Project:      GET /projects/:id (workspace: project, team, leader, supervisors, viewer, progress, setupReadiness)
// Setup:        GET /projects/:id/setup → missing requirements; POST /projects/:id/setup/complete (team leader)
// Team (leader): GET /teams/:id/invitation (code + link), POST …/invitation/regenerate,
//               POST /teams/:id/student-invitations { studentNumber | universityEmail }, GET … (sent),
//               POST /team-invitations/:id/cancel, DELETE /teams/:id/members/:userId, PATCH /teams/:id/leader
// Member:       DELETE /teams/:id/members/<own id> = leave the team
// Supervision:  GET /projects/:id/supervision-requests, POST … { supervisorEmail } (leader), POST /supervision-requests/:id/cancel
(function () {
  'use strict';
  const Api = window.TammhaApi; const UI = window.TammhaUI; const S = window.TammhaSession; const D = window.TammhaDomain;
  const { T, L, esc } = UI;
  const $ = (id) => document.getElementById(id);
  // QA 51: objectives as a list of points (one field per objective)
  TammhaPoints.mount(document.getElementById('epGoals'), { placeholder: T('اكتب هدفًا من أهداف المشروع', 'Write a project objective'), addLabel: T('إضافة هدف', 'Add an objective') });
  let w = null;

  function render() {
    document.querySelectorAll('.overview-editor').forEach((x) => x.remove());
    $('ovOverview').hidden = false; $('ovGoals').hidden = false;
    const p = w.project;
    // every student of the team manages the project alike; the owner (the team LEADER)
    // also hands the ownership over and deletes the project
    const canManage = !!(w.viewer?.canManage ?? w.viewer?.isLeader); const isOwner = !!w.viewer?.isLeader;
    $('overviewProjectName').textContent = p.name;
    document.title = p.name;
    S.projectHeroProgress(w); // the completion, once, in the title bar
    // nothing written yet: the section stays empty (renderSetup shows what is missing)
    $('ovOverview').textContent = p.overview || p.description || '';
    // project details: the category and the type, each with its label (edited with the pencil)
    const D = window.TammhaDomain || {}; const lbl = (o) => (o ? T(o[0], o[1]) : '');
    const cat = lbl((D.PROJECT_CATEGORIES || {})[p.category]); const org = lbl((D.PROJECT_ORIGINS || {})[p.origin]);
    $('ovDetails').hidden = !(cat || org);
    $('ovDetails').innerHTML = `<div class="ov-sup__col"><span class="ov-sup__label">${esc(T('تصنيف المشروع', 'Project category'))}</span><b>${esc(cat || '—')}</b></div>
      <div class="ov-sup__col"><span class="ov-sup__label">${esc(T('نوع المشروع', 'Project type'))}</span><b>${esc(org || '—')}</b></div>`;
    const goals = (p.objectives || []).filter(Boolean);
    $('ovGoals').innerHTML = goals.length ? goals.map((g) => `<li>${esc(g)}</li>`).join('') : '';
    // a pencil (top-left) edits the idea and the objectives, for every student of the team
    // the details are edited from "Edit project details" (no pencils on the sections)
    document.querySelectorAll('.overview-edit').forEach((b) => { b.hidden = true; });
    const members = w.team?.members || [];
    // team: the Team Leader (who created the project, or received the leadership) first with the
    // badge; under the leader's name the leader sees two small options: add a member, invitation code
    const me = S.user;
    const sorted = [...members].sort((a, b) => (b.teamRole === 'LEADER') - (a.teamRole === 'LEADER'));
    $('ovTeam').innerHTML = sorted.map((m) => {
      const name = UI.personName(m.user); const lead = m.teamRole === 'LEADER';
      const tools = canManage && lead ? `<span class="team-member__tools">
          <button class="team-link" type="button" data-team-tool="ovInviteForm" aria-controls="ovInviteForm" aria-expanded="false">${esc(T('+ إضافة عضو', '+ Add member'))}</button>
          <button class="team-link" type="button" data-team-tool="ovInviteCode" aria-controls="ovInviteCode" aria-expanded="false">${esc(T('رمز الدعوة', 'Invitation code'))}</button></span>` : '';
      const actions = canManage && !lead && m.userId !== me.id ? `<span class="team-member__tools">${isOwner ? `<button class="team-link" type="button" data-make-leader="${esc(m.userId)}">${esc(T('تعيين قائدًا', 'Make leader'))}</button>` : ''}<button class="team-link team-link--danger" type="button" data-remove="${esc(m.userId)}">${esc(T('إزالة', 'Remove'))}</button></span>` : '';
      return `<div class="team-member${lead ? ' is-leader' : ''}">${UI.avatarHtml(m.user, 'team-member__avatar')}
        <div class="team-member__info"><span class="team-member__line"><span class="team-member__name">${esc(name)}</span>${lead ? `<span class="team-badge">${esc(T('قائد الفريق', 'Team Leader'))}</span>` : ''}</span>${tools}${actions}</div></div>`;
    }).join('');
    $('ovTeamTools').innerHTML = (canManage ? `<form class="team-tool" id="ovInviteForm" hidden novalidate>
          <label class="team-tool__label" for="ovInviteValue">${esc(T('الرقم الجامعي أو البريد الجامعي للزميل', "Classmate's student number or university email"))}</label>
          <div class="team-tool__row"><input id="ovInviteValue" autocomplete="off" placeholder="${esc(T('مثال: 441234567', 'e.g. 441234567'))}"/><button class="app-btn app-btn--primary" type="submit">${esc(T('إرسال دعوة', 'Send invitation'))}</button></div>
          <small class="app-field-error" id="ovInviteError" role="alert"></small>
        </form>
        <div class="team-tool" id="ovInviteCode" hidden aria-live="polite"></div>
        <ul class="team-pending" id="ovSentInvites"></ul>` : '') +
      // leave the project (not the last student) and, for the owner, delete it
      `<div class="team-exit">${canManage ? `<button class="team-exit__btn team-exit__btn--edit" type="button" data-edit-project>${esc(T('تعديل بيانات المشروع', 'Edit project details'))}</button>` : ''}${members.length > 1 ? `<button class="team-exit__btn" type="button" data-leave>${esc(T('مغادرة المشروع', 'Leave the project'))}</button>` : ''}${isOwner ? `<button class="team-exit__btn team-exit__btn--danger" type="button" data-delete-project>${esc(T('حذف المشروع', 'Delete the project'))}</button>` : ''}</div>`;
    if (canManage) loadSentInvitations();
    renderStrip({ cat, org, canManage }); renderSetup(); loadSupervision();
  }

  // the two leader options open one compact panel at a time under the team list
  function toggleTool(id) {
    document.querySelectorAll('[data-team-tool]').forEach((b) => {
      const open = b.dataset.teamTool === id && b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', String(open));
      const panel = $(b.dataset.teamTool); if (panel) panel.hidden = !open;
      if (open && id === 'ovInviteForm') $('ovInviteValue').focus();
      if (open && id === 'ovInviteCode') loadInvitationCode();
    });
  }

  async function loadInvitationCode() {
    const box = $('ovInviteCode'); if (!box) return;
    try {
      const inv = await Api.get(`/teams/${w.team.id}/invitation`);
      box.innerHTML = `<span class="team-tool__label">${esc(T('شارك الرمز أو الرابط مع فريقك', 'Share the code or the link with your team'))}</span>
        <div class="team-code"><code class="team-code__value" dir="ltr">${esc(inv.code)}</code>
          <button class="team-icon-btn" type="button" data-copy="${esc(inv.link)}" title="${esc(T('نسخ رابط الدعوة', 'Copy the invitation link'))}" aria-label="${esc(T('نسخ رابط الدعوة', 'Copy the invitation link'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"></path></svg></button><button class="team-icon-btn" type="button" data-regenerate title="${esc(T('إنشاء رمز جديد', 'Create a new code'))}" aria-label="${esc(T('إنشاء رمز جديد', 'Create a new code'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"></path><path d="M4 3v5h5"></path><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"></path><path d="M20 21v-5h-5"></path></svg></button></div>
        <small class="app-muted">${esc(T('الرمز الجديد يُبطل الرمز والرابط السابقين.', 'A new code makes the previous code and link stop working.'))}</small>`;
    } catch (e) { box.textContent = Api.message(e); }
  }
  async function loadSentInvitations() {
    try {
      const items = await Api.get(`/teams/${w.team.id}/student-invitations`);
      const pending = (items || []).filter((i) => i.status === 'PENDING');
      $('ovSentInvites').innerHTML = (pending.length ? `<li class="team-pending__head">${esc(T('دعوات بانتظار الرد', 'Pending invitations'))}</li>` : '') + pending.map((i) => `<li><span>${esc(i.invitee?.displayName || '')}</span><button class="team-link" type="button" data-cancel-invite="${esc(i.id)}">${esc(T('سحب الدعوة', 'Withdraw'))}</button></li>`).join('');
    } catch (e) { /* the list is optional */ }
  }

  // No "setup is not complete" panel: whatever is still missing is shown in its own section
  // ("not complete yet"). When nothing is missing the setup is completed quietly.
  const SECTION_OF = {
    PROJECT_OVERVIEW_REQUIRED: 'idea', PROJECT_DESCRIPTION_REQUIRED: 'idea',
    PROJECT_OBJECTIVES_REQUIRED: 'goals',
    SUPERVISOR_REQUEST_REQUIRED: 'supervisor', SUPERVISOR_APPROVAL_REQUIRED: 'supervisor',
    TEAM_LEADER_REQUIRED: 'team', EMAIL_NOT_VERIFIED: 'team', UNIVERSITY_IDENTITY_REQUIRED: 'team', TEAM_NAME_REQUIRED: 'team',
    HANDBOOK_REQUIRED: 'handbook', HANDBOOK_PROCESSING: 'handbook', HANDBOOK_FAILED: 'handbook',
    PROJECT_CATEGORY_REQUIRED: 'details', PROJECT_ORIGIN_REQUIRED: 'details',
  };
  const SECTION_EL = { idea: '.overview-panel--idea', goals: '.overview-panel--goals', details: '.overview-panel--details', supervisor: '#ovSupervision', team: '.overview-team' };
  async function renderSetup() {
    const box = $('ovSetup'); box.innerHTML = '';
    document.querySelectorAll('.ov-empty').forEach((x) => x.remove());
    if (w.project.setup?.completed) return;
    let missing = [];
    try { missing = (await Api.get(`/projects/${w.id}/setup`)).readiness?.missingRequirements || []; }
    catch (e) { return; } // nothing to mark; the sections still show their content
    const canManage = !!(w.viewer?.canManage ?? w.viewer?.isLeader);
    if (!missing.length) {
      if (canManage) Api.post(`/projects/${w.id}/setup/complete`, {}).then(() => { w.project.setup = { ...(w.project.setup || {}), completed: true }; S.invalidateProjects(); }).catch(() => {});
      return;
    }
    const groups = {};
    missing.forEach((m) => { const k = SECTION_OF[m] || 'details'; (groups[k] = groups[k] || []).push(m); });
    // an empty-state card inside the section: what is missing, and the way to add it
    const ADD = {
      idea: [T('أضف نبذة عن المشروع ليتعرّف عليه الفريق والمشرف.', 'Add the project overview for the team and the supervisor.'), 'idea'],
      goals: [T('أضف أهداف المشروع.', 'Add the project objectives.'), 'goals'],
      details: [T('اختر تصنيف المشروع ونوعه.', 'Choose the project category and type.'), 'details'],
      supervisor: [T('أرسل طلب إشراف إلى مشرفك الأكاديمي من الحقل أدناه.', 'Send a supervision request to your academic supervisor below.')],
      handbook: [T('اختر دليل المشروع من المكتبة أو ارفع دليل جامعتك.', "Choose the project handbook from the library or upload your university's.")],
    };
    const card = (k, codes) => {
      const [text, edit] = ADD[k] || [codes.map((c) => UI.setupRequirement(c)).join('، ')];
      const action = edit && canManage
        ? `<button class="ov-empty__btn" type="button" data-edit-panel="${edit}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"></path></svg><span>${esc(({ idea: T('إضافة النبذة', 'Add the overview'), goals: T('إضافة الأهداف', 'Add the objectives') })[edit] || T('إضافة', 'Add'))}</span></button>`
        : k === 'handbook' ? `<a class="ov-empty__btn" href="guide.html?project=${encodeURIComponent(w.id)}">${esc(T('اختيار الدليل', 'Choose'))}</a>` : '';
      return `<div class="ov-empty" role="note"><div class="ov-empty__body"><strong>${esc(T('لم يكتمل بعد', 'Not complete yet'))}</strong><span>${esc(text)}</span></div>${action}</div>`;
    };
    delete groups.details; delete groups.handbook; // both show in the summary strip
    Object.entries(groups).forEach(([k, codes]) => {
      const el = SECTION_EL[k] && document.querySelector(SECTION_EL[k]);
      const h = el && el.querySelector('h2');
      if (h) {
        if (k === 'idea') $('ovOverview').hidden = true;
        if (k === 'goals') $('ovGoals').hidden = true;
        if (k === 'details') $('ovDetails').hidden = true;
        h.insertAdjacentHTML('afterend', card(k, codes)); return;
      }
      // sections that are not on this page: the handbook and the project details
      const title = k === 'handbook' ? T('دليل المشروع', 'Project handbook') : T('بيانات المشروع', 'Project details');
      box.insertAdjacentHTML('beforeend', `<article class="overview-panel ov-missing"><h2>${esc(title)}</h2>${card(k, codes)}</article>`);
    });
  }

  // the summary strip at the top: category, type, supervisor and handbook, each in its tile;
  // what is still missing shows in orange with the way to add it
  function renderStrip({ cat, org, canManage }) {
    const box = $('ovStrip'); if (!box) return;
    const MISSING = T('لم يُحدَّد بعد', 'Not set yet');
    const PLUS = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"></path></svg>';
    const edit = (label) => (canManage ? `<button class="ov-tile__btn" type="button" data-edit-project>${PLUS}<span>${esc(label)}</span></button>` : '');
    const tile = (label, value, extra = '', missing = false) => `<div class="ov-tile"><span class="ov-tile__label">${esc(label)}</span><span class="ov-tile__value${missing ? ' is-missing' : ''}" title="${esc(value)}">${esc(value)}</span>${extra}</div>`;
    const sup = ((w.supervisors || [])[0] || {}).user || (w.supervisors || [])[0];
    const h = w.handbook || {}; const guideUrl = `guide.html?project=${encodeURIComponent(w.id)}`;
    // QA 51: the handbook tile shows only its name (no "choose / view" link)
    void guideUrl;
    const guide = h.state === 'READY' ? tile(T('دليل المشروع', 'Project handbook'), h.title || T('تم اختياره', 'Chosen'))
      : h.state === 'PROCESSING' ? tile(T('دليل المشروع', 'Project handbook'), T('قيد المعالجة', 'Processing'), '', true)
      : tile(T('دليل المشروع', 'Project handbook'), h.state === 'FAILED' ? T('تعذّرت قراءته', 'Could not be read') : MISSING, '', true);
    box.innerHTML = tile(T('تصنيف المشروع', 'Project category'), cat || MISSING, cat ? '' : edit(T('إضافة التصنيف', 'Add the category')), !cat)
      + tile(T('نوع المشروع', 'Project type'), org || MISSING, org ? '' : edit(T('إضافة النوع', 'Add the type')), !org)
      + (sup ? tile(T('المشرف الأكاديمي', 'Academic supervisor'), UI.personName(sup), sup.email ? `<a class="ov-tile__link" dir="ltr" href="mailto:${esc(sup.email)}">${esc(sup.email)}</a>` : '')
        : `<div class="ov-tile" id="ovSupTile"><span class="ov-tile__label">${esc(T('المشرف الأكاديمي', 'Academic supervisor'))}</span><span class="ov-tile__value is-missing">${esc(T('لا يوجد بعد', 'None yet'))}</span></div>`)
      + guide;
    // the supervisor section below stays only while there is no supervisor (it holds the request)
    $('ovSupervision').hidden = !!sup;
  }

  async function loadSupervision() {
    const body = $('ovSupBody'); const isLeader = !!(w.viewer?.canManage ?? w.viewer?.isLeader); // every student of the team
    const sup = ((w.supervisors || [])[0] || {}).user || (w.supervisors || [])[0]; // { userId, user } from the API
    // with a supervisor: two columns (title + name, e-mail label + e-mail); the section title
    // is the first column's label, so the heading itself is kept for screen readers only
    $('ovSupTitle').classList.toggle('visually-hidden', !!sup);
    if (sup) {
      body.innerHTML = `<div class="ov-sup"><div class="ov-sup__col"><span class="ov-sup__label">${esc(T('المشرف الأكاديمي', 'Academic supervisor'))}</span><b>${esc(UI.personName(sup))}</b></div>
        <div class="ov-sup__col"><span class="ov-sup__label">${esc(T('البريد الإلكتروني للمشرف', "Supervisor's email"))}</span><a dir="ltr" href="mailto:${esc(sup.email || '')}">${esc(sup.email || '')}</a></div></div>`;
      return;
    }
    try {
      const reqs = await Api.get(`/projects/${w.id}/supervision-requests`);
      const pending = (reqs || []).find((r) => r.status === 'PENDING');
      const rejected = (reqs || []).filter((r) => r.status === 'REJECTED');
      const st = document.querySelector('#ovSupTile .ov-tile__value'); if (st && pending) st.textContent = T('بانتظار الرد', 'Awaiting reply');
      // QA 45: a pending request shows like the supervisor box (columns), with the status in orange text
      const ps = pending && (pending.supervisor || {});
      let html = pending ? `<div class="ov-sup ov-sup--pending"><div class="ov-sup__col"><span class="ov-sup__label">${esc(T('اسم المشرف', 'Supervisor name'))}</span><b>${esc(UI.personName(ps))}</b></div>
        ${ps.email ? `<div class="ov-sup__col"><span class="ov-sup__label">${esc(T('البريد الإلكتروني', 'Email'))}</span><a dir="ltr" href="mailto:${esc(ps.email)}">${esc(ps.email)}</a></div>` : ''}
        <div class="ov-sup__col"><span class="ov-sup__label">${esc(T('حالة الطلب', 'Request status'))}</span><b class="ov-sup__pending">${esc(T('بانتظار الرد', 'Awaiting reply'))}</b></div>
        ${isLeader ? `<button class="ov-sup__cancel" type="button" data-cancel-request="${esc(pending.id)}">${esc(T('إلغاء الطلب', 'Cancel the request'))}</button>` : ''}</div>` : `<p class="app-muted">${esc(T('لا يوجد مشرف للمشروع بعد.', 'The project has no supervisor yet.'))}</p>`;
      if (rejected.length) html += `<p class="app-muted">${esc(T('اعتذر عن الإشراف:', 'Declined:'))} ${rejected.map((r) => esc(UI.personName(r.supervisor))).join('، ')}</p>`;
      if (isLeader && !pending) html += `<form class="app-inline-form" id="ovSupForm"><input id="ovSupEmail" type="email" autocomplete="off" placeholder="${esc(T('بريد المشرف الجامعي', "Supervisor's university email"))}" aria-label="${esc(T('بريد المشرف الجامعي', "Supervisor's university email"))}"/><button class="app-btn app-btn--primary" type="submit">${esc(T('إرسال طلب إشراف', 'Send supervision request'))}</button></form>`;
      body.innerHTML = html;
    } catch (e) { UI.state(body, 'error', { error: e }); }
  }

  async function reload() { w = await S.currentWorkspace(); render(); }

  document.addEventListener('submit', (e) => {
    if (e.target.id === 'ovInviteForm') {
      e.preventDefault();
      const v = $('ovInviteValue').value.trim(); const err = $('ovInviteError'); err.textContent = '';
      if (!v) { err.textContent = T('اكتب الرقم الجامعي أو البريد الجامعي.', 'Enter the student number or university email.'); $('ovInviteValue').focus(); return; }
      UI.busy(e.target.querySelector('button'), async () => {
        try {
          await Api.post(`/teams/${w.team.id}/student-invitations`, /@/.test(v) ? { universityEmail: v } : { studentNumber: v });
        } catch (er) { err.textContent = Api.message(er); return; }
        $('ovInviteValue').value = ''; UI.toast(T('أُرسلت الدعوة.', 'Invitation sent.'), 'success'); loadSentInvitations();
      });
    }
    if (e.target.id === 'ovSupForm') {
      e.preventDefault();
      // a wrong address shows under the field (red border, red text), not as a pop-up
      const input = $('ovSupEmail'); const form = e.target; const v = input.value.trim();
      const showErr = (msg) => {
        let er = $('ovSupError');
        if (!er) { er = document.createElement('small'); er.id = 'ovSupError'; er.className = 'field-error ov-sup-error'; form.after(er); }
        er.textContent = msg || ''; er.hidden = !msg;
        input.classList.toggle('is-invalid', !!msg); input.setAttribute('aria-invalid', String(!!msg));
      };
      const BAD = T('البريد الإلكتروني غير صحيح.', 'The email address is not valid.');
      if (!v || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { showErr(BAD); input.focus(); return; }
      showErr('');
      const btn = form.querySelector('button'); btn.disabled = true;
      Api.post(`/projects/${w.id}/supervision-requests`, { supervisorEmail: v })
        .then(async () => { UI.toast(T('أُرسل طلب الإشراف.', 'Supervision request sent.'), 'success'); await reload(); })
        .catch((err) => {
          showErr(['USER_NOT_FOUND', 'USER_NOT_SUPERVISOR', 'SUPERVISOR_NOT_FOUND'].includes(err.code)
            ? T('لم يتم العثور على حساب مشرف بهذا البريد الإلكتروني. يُرجى التحقق منه وإعادة المحاولة.', 'No supervisor account was found with this email. Please check it and try again.')
            : err.code === 'VALIDATION_ERROR' || err.status === 400 && !err.code ? BAD : Api.message(err));
          input.focus();
        })
        .finally(() => { btn.disabled = false; });
    }
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'ovSupEmail' && $('ovSupError')) { $('ovSupError').hidden = true; e.target.classList.remove('is-invalid'); } });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const d = t.dataset;
    if (d.teamTool) { toggleTool(d.teamTool); return; }
    if (t.classList.contains('team-icon-btn')) { t.classList.add('is-done'); setTimeout(() => t.classList.remove('is-done'), 1500); }
    if (d.copy) { navigator.clipboard?.writeText(d.copy).then(() => UI.toast(T('نُسخ الرابط.', 'Link copied.'), 'success'), () => UI.toast(d.copy)); }
    if ('regenerate' in d) UI.busy(t, async () => { await Api.post(`/teams/${w.team.id}/invitation/regenerate`, {}); loadInvitationCode(); });
    if (d.cancelInvite) UI.busy(t, async () => { await Api.post(`/team-invitations/${d.cancelInvite}/cancel`, {}); loadSentInvitations(); });
    if (d.remove && confirmAction(T('إزالة هذا العضو من الفريق؟', 'Remove this member from the team?'))) UI.busy(t, async () => { await Api.del(`/teams/${w.team.id}/members/${d.remove}`); await reload(); });
    if (d.makeLeader && confirmAction(T('نقل قيادة الفريق إلى هذا العضو؟ ستصبح عضوًا في الفريق.', 'Hand the team leadership to this member? You become a member.'))) UI.busy(t, async () => { await Api.patch(`/teams/${w.team.id}/leader`, { userId: d.makeLeader }); S.invalidateProjects(); await reload(); });
    if (d.editPanel || 'editProject' in d) openEditProject();
    if (d.panelCancel) render();
    if (d.panelSave) savePanel(d.panelSave, t);
    if ('leave' in d) confirmLeave();
    if ('deleteProject' in d) confirmDeleteProject();
    if (d.cancelRequest) UI.busy(t, async () => { await Api.post(`/supervision-requests/${d.cancelRequest}/cancel`, {}); await reload(); });
    if ('completeSetup' in d) UI.busy(t, async () => { await Api.post(`/projects/${w.id}/setup/complete`, {}); UI.toast(T('اكتمل إعداد المشروع.', 'Project setup completed.'), 'success'); await reload(); });
  });
  // ----- edit project details: the creation steps 1 (project) and 2 (team and supervisor) -----
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function setDate(id, value) {
    const el = $(id); const iso = value ? String(value).slice(0, 10) : '';
    el.dataset.iso = iso;
    if (!iso) { el.value = ''; return; }
    const [y, m, d] = iso.split('-').map(Number);
    el.value = document.documentElement.lang === 'en' ? `${MONTHS_EN[m - 1]} ${d}, ${y}` : `${d} ${MONTHS_AR[m - 1]} ${y}`;
  }
  const dateOf = (id) => $(id).dataset.iso || '';
  function epStep(n) {
    document.querySelectorAll('[data-ep-step]').forEach((b) => b.classList.toggle('is-active', b.dataset.epStep === String(n)));
    document.querySelectorAll('[data-ep-panel]').forEach((p) => { p.hidden = p.dataset.epPanel !== String(n); });
  }
  function epError(id, msg) {
    const el = $(id); const er = $(`${id}Error`);
    el.classList.toggle('is-invalid', !!msg); if (er) { er.textContent = msg || ''; er.hidden = !msg; }
    return !msg;
  }
  // project image (optional): kept, changed or removed with the other details
  let epImage; // undefined = unchanged, null = removed, string = new image
  function showEpImage(data) {
    const box = $('epImagePreview'); box.style.backgroundImage = data ? `url('${data}')` : ''; box.classList.toggle('has-image', !!data);
    $('epImageRemove').hidden = !data;
    $('epImagePickLabel').textContent = data ? T('تغيير الصورة', 'Change image') : T('رفع صورة', 'Upload image');
  }
  $('epImageFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    const err = $('epImageError'); err.hidden = true;
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { err.textContent = T('الصورة أكبر من 5MB.', 'The image is larger than 5 MB.'); err.hidden = false; return; }
    try { epImage = await UI.imageDataUrl(file); showEpImage(epImage); }
    catch (x) { err.textContent = T('اختر صورة PNG أو JPG أو WebP.', 'Choose a PNG, JPG or WebP image.'); err.hidden = false; }
  });
  $('epImageRemove').addEventListener('click', () => { epImage = null; showEpImage(null); });
  function openEditProject() {
    const p = w.project; const Dm = window.TammhaDomain || {};
    const opts = (map, cur, ph) => `<option value="">${esc(ph)}</option>` + Object.entries(map || {}).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(T(v[0], v[1]))}</option>`).join('');
    $('epName').value = p.name || ''; $('epDescription').value = p.description || '';
    $('epCategory').innerHTML = opts(Dm.PROJECT_CATEGORY_CHOICES || Dm.PROJECT_CATEGORIES, Dm.categoryChoice ? Dm.categoryChoice(p.category) : p.category, T('اختر التصنيف', 'Choose the category'));
    $('epOrigin').innerHTML = opts(Dm.PROJECT_ORIGINS, p.origin, T('اختر النوع', 'Choose the type'));
    setDate('epStart', p.startDate); setDate('epEnd', p.expectedCompletionDate || p.endDate);
    $('epGoals').value = (p.objectives || []).filter(Boolean).join('\n'); $('epAbout').value = p.overview || '';
    $('epTeam').value = w.team?.name || '';
    epImage = undefined; showEpImage(p.thumbnail || null); $('epImageError').hidden = true;
    const sup = ((w.supervisors || [])[0] || {}).user || (w.supervisors || [])[0];
    $('epSupervisor').innerHTML = sup
      ? `<b>${esc(UI.personName(sup))}</b>${sup.email ? `<small dir="ltr">${esc(sup.email)}</small>` : ''}`
      : `<span class="app-muted">${esc(T('لا يوجد مشرف بعد؛ يُرسل طلب الإشراف من قسم "المشرف الأكاديمي" في هذه الصفحة.', 'No supervisor yet; the supervision request is sent from the "Academic supervisor" section on this page.'))}</span>`;
    ['epName', 'epDescription', 'epCategory', 'epOrigin', 'epStart', 'epEnd', 'epGoals', 'epAbout', 'epTeam'].forEach((id) => epError(id, ''));
    epStep(1); $('editProjectModal').hidden = false; $('epName').focus();
  }
  const closeEditProject = () => { $('editProjectModal').hidden = true; };
  $('editProjectModal').addEventListener('click', (e) => {
    const s = e.target.closest('[data-ep-step]'); if (s) { epStep(s.dataset.epStep); return; }
    if (e.target.closest('[data-ep-close]') || e.target === $('editProjectModal')) closeEditProject();
  });
  $('editProjectForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => $(id).value.trim();
    const goals = v('epGoals').split(/\n+/).map((x) => x.replace(/^[\s\-•*\d.)]+/, '').trim()).filter(Boolean);
    const start = dateOf('epStart'); const end = dateOf('epEnd');
    // every problem shows under its field; the first step with a problem is opened
    const ok1 = [
      epError('epName', v('epName').length < 3 ? T('اسم المشروع 3 أحرف على الأقل', 'The project name needs at least 3 characters') : ''),
      epError('epDescription', v('epDescription') ? '' : T('الوصف المختصر مطلوب', 'Short description is required')),
      epError('epCategory', v('epCategory') ? '' : T('اختر تصنيف المشروع', 'Select the project category')),
      epError('epOrigin', v('epOrigin') ? '' : T('اختر نوع المشروع', 'Select the project type')),
      epError('epStart', start ? '' : T('تاريخ البدء مطلوب', 'Start date is required')),
      epError('epEnd', start && end && end <= start ? T('تاريخ الإنجاز يجب أن يكون بعد تاريخ البدء', 'The completion date must be after the start date') : ''),
      epError('epGoals', !goals.length ? T('هدف المشروع مطلوب', 'Project objective is required') : goals.length > 10 ? T('الحد الأقصى 10 أهداف', 'Up to 10 objectives') : goals.some((x) => x.length > 300) ? T('كل هدف 300 حرف بحد أقصى', 'Each objective is up to 300 characters') : ''),
      epError('epAbout', v('epAbout') ? '' : T('نبذة المشروع مطلوبة', 'Project overview is required'))
    ].every(Boolean);
    const ok2 = epError('epTeam', v('epTeam').length < 2 ? T('اسم قائد الفريق حرفان على الأقل', 'The team leader name needs at least 2 characters') : '');
    if (!ok1 || !ok2) { epStep(ok1 ? 2 : 1); return; }
    UI.busy(e.submitter || $('editProjectForm').querySelector('[type="submit"]'), async () => {
      try {
        const body = { name: v('epName'), description: v('epDescription'), category: v('epCategory'), origin: v('epOrigin'), startDate: start, expectedCompletionDate: end || null, objectives: goals, overview: v('epAbout') };
        if (epImage !== undefined) body.thumbnail = epImage;
        await Api.patch(`/projects/${w.id}`, body);
        if (w.team?.id && v('epTeam') !== (w.team.name || '')) await Api.patch(`/teams/${w.team.id}`, { name: v('epTeam') });
      } catch (err) { UI.toast(Api.message(err), 'error'); return; }
      closeEditProject(); UI.toast(T('حُفظت التعديلات.', 'Changes saved.'), 'success');
      S.invalidateProjects(); await reload();
    });
  });

  // a native confirm keeps the page simple and works in both languages
  function confirmAction(text) { return window.confirm(text); }

  // ----- edit the project idea / objectives in place -----
  function editPanel(kind, btn) {
    const panel = btn.closest('.overview-panel'); btn.hidden = true;
    panel.querySelector('.ov-empty')?.remove(); const pen = panel.querySelector('.overview-edit'); if (pen) pen.hidden = true;
    const p = w.project;
    if (kind === 'details') {
      const D = window.TammhaDomain || {};
      const opts = (map, cur) => `<option value="">${esc(T('اختر', 'Choose'))}</option>` + Object.entries(map || {}).map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(T(l[0], l[1]))}</option>`).join('');
      $('ovDetails').hidden = true; panel.querySelector('.overview-editor')?.remove();
      panel.insertAdjacentHTML('beforeend', `<div class="overview-editor ov-details-editor">
        <label><span>${esc(T('تصنيف المشروع', 'Project category'))}</span><select id="ovEdit_category">${opts(D.PROJECT_CATEGORY_CHOICES || D.PROJECT_CATEGORIES, D.categoryChoice ? D.categoryChoice(p.category) : p.category)}</select></label>
        <label><span>${esc(T('نوع المشروع', 'Project type'))}</span><select id="ovEdit_origin">${opts(D.PROJECT_ORIGINS, p.origin)}</select></label>
        <div class="overview-editor__actions"><button class="app-btn app-btn--primary" type="button" data-panel-save="details">${esc(T('حفظ', 'Save'))}</button><button class="app-btn" type="button" data-panel-cancel="1">${esc(T('إلغاء', 'Cancel'))}</button></div></div>`);
      $('ovEdit_category').focus();
      return;
    }
    const value = kind === 'idea' ? (p.overview || p.description || '') : (p.objectives || []).filter(Boolean).join('\n');
    const target = kind === 'idea' ? $('ovOverview') : $('ovGoals');
    target.hidden = true;
    panel.querySelector('.overview-editor')?.remove();
    panel.insertAdjacentHTML('beforeend', `<div class="overview-editor">
      <textarea id="ovEdit_${kind}" rows="${kind === 'idea' ? 4 : 5}" maxlength="${kind === 'idea' ? 5000 : 3100}" placeholder="${esc(kind === 'idea' ? T('اكتب نبذة عن المشروع', 'Write the project overview') : T('هدف واحد في كل سطر', 'One objective per line'))}">${esc(value)}</textarea>
      ${kind === 'goals' ? `<small class="app-muted">${esc(T('اكتب كل هدف في سطر مستقل (حتى 10 أهداف).', 'Write each objective on its own line (up to 10).'))}</small>` : ''}
      <div class="overview-editor__actions"><button class="app-btn app-btn--primary" type="button" data-panel-save="${kind}">${esc(T('حفظ', 'Save'))}</button><button class="app-btn" type="button" data-panel-cancel="1">${esc(T('إلغاء', 'Cancel'))}</button></div></div>`);
    const ta = panel.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function savePanel(kind, btn) {
    let body;
    if (kind === 'details') {
      const category = $('ovEdit_category').value; const origin = $('ovEdit_origin').value;
      if (!category || !origin) { UI.toast(T('اختر تصنيف المشروع ونوعه.', 'Choose the project category and type.'), 'error'); return; }
      body = { category, origin };
    }
    const text = kind === 'details' ? '' : $(`ovEdit_${kind}`).value.trim();
    if (kind === 'details') { /* body is ready */ }
    else if (kind === 'idea') {
      if (!text) { UI.toast(T('اكتب نبذة عن المشروع.', 'Write the project overview.'), 'error'); return; }
      body = { overview: text };
    } else {
      const list = text.split(/\n+/).map((x) => x.replace(/^[\s\-•*\d.)]+/, '').trim()).filter(Boolean);
      if (!list.length) { UI.toast(T('اكتب هدفًا واحدًا على الأقل.', 'Write at least one objective.'), 'error'); return; }
      if (list.length > 10) { UI.toast(T('الحد الأقصى 10 أهداف.', 'Up to 10 objectives.'), 'error'); return; }
      if (list.some((x) => x.length > 300)) { UI.toast(T('كل هدف 300 حرف بحد أقصى.', 'Each objective is up to 300 characters.'), 'error'); return; }
      body = { objectives: list };
    }
    UI.busy(btn, async () => {
      try { await Api.patch(`/projects/${w.id}`, body); }
      catch (err) { UI.toast(Api.message(err), 'error'); return; }
      UI.toast(T('تم الحفظ.', 'Saved.'), 'success');
      S.invalidateProjects(); await reload();
    });
  }

  // ----- leave the project: a warning, then the student leaves -----
  const Dlg = () => window.TammhaDialog;
  const btnRow = (cancel, okId, okLabel) => `<button class="tm-dialog__btn" type="button" data-close>${esc(cancel)}</button><button class="tm-dialog__btn tm-dialog__btn--danger" type="button" id="${okId}">${esc(okLabel)}</button>`;
  function confirmLeave() {
    const owner = !!w.viewer?.isLeader;
    const d = Dlg().open({
      image: 'assets/account-warning.png', tone: 'danger',
      title: T('مغادرة المشروع؟', 'Leave the project?'),
      // QA 51: formal wording, without listing what happens to each item
      body: `<p>${esc(T(`نود التنبيه إلى أن مغادرتك مشروع "${w.project.name}" تعني انتهاء وصولك إليه، مع بقاء ما أسهمت به سابقًا ضمن المشروع.`, `Please note that leaving the project "${w.project.name}" ends your access to it; your earlier contributions remain part of the project.`))}${owner ? ` ${esc(T('وبحكم أنك قائد الفريق، تنتقل قيادة المشروع إلى أقدم أعضائه.', 'As the team leader, the leadership passes to the earliest member of the team.'))}` : ''}</p>` +
        `<p class="tm-dialog__muted">${esc(T('ويمكنك العودة إلى المشروع لاحقًا برمز الدعوة من أحد أعضاء الفريق.', 'You can return to the project later with an invitation code from a team member.'))}</p>`,
      actions: btnRow(T('إلغاء', 'Cancel'), 'ovLeaveOk', T('مغادرة المشروع', 'Leave the project')),
    });
    d.querySelector('#ovLeaveOk').addEventListener('click', (ev) => UI.busy(ev.currentTarget, async () => {
      try { await Api.del(`/teams/${w.team.id}/members/${S.user.id}`); }
      catch (err) { Dlg().close(); UI.toast(Api.message(err), 'error'); return; }
      S.invalidateProjects(); location.href = 'projects.html';
    }));
  }

  // ----- delete the project (owner): a warning, a 6-digit code by e-mail, then deleted -----
  function confirmDeleteProject() {
    const d = Dlg().open({
      image: 'assets/project-warning.png', tone: 'danger',
      title: T('حذف المشروع', 'Delete the project'),
      // QA 51: formal wording, without listing the project's contents
      body: `<p>${esc(T(`نود التنبيه إلى أن حذف مشروع "${w.project.name}" إجراء نهائي لا يمكن التراجع عنه، وسيُرسل إشعار بالحذف إلى أعضاء الفريق عبر البريد الإلكتروني.`, `Please note that deleting the project "${w.project.name}" is final and cannot be undone. The team members will be notified of the deletion by email.`))}</p>` +
        `<p class="tm-dialog__muted">${esc(T('للمتابعة، سيُرسل رمز تحقق إلى بريدك الإلكتروني.', 'To continue, a verification code will be sent to your email.'))}</p>`,
      actions: btnRow(T('إلغاء', 'Cancel'), 'ovDeleteSend', T('متابعة الحذف', 'Continue')),
    });
    d.querySelector('#ovDeleteSend').addEventListener('click', (ev) => UI.busy(ev.currentTarget, async () => {
      try { await Api.post(`/projects/${w.id}/deletion/request`, {}); }
      catch (err) {
        if (err.code !== 'DELETION_CODE_RECENTLY_SENT') { UI.toast(Api.message(err), 'error'); return; }
      }
      askProjectCode();
    }));
  }
  function askProjectCode() {
    const d = Dlg().open({
      image: 'assets/account-code.png', tone: 'danger', title: T('أدخل رمز التأكيد', 'Enter the confirmation code'),
      body: `<p>${esc(T('أرسلنا رمزًا من 6 أرقام إلى بريدك الإلكتروني:', 'We sent a 6-digit code to your email:'))}</p><p class="tm-dialog__email" dir="ltr">${esc((S.user && S.user.email) || '')}</p>
        <label class="tm-dialog__code"><span class="visually-hidden">${esc(T('رمز التأكيد', 'Confirmation code'))}</span><input id="ovDeleteCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" dir="ltr" placeholder="••••••"></label>
        <p class="tm-dialog__error" id="ovDeleteError" role="alert"></p><p class="tm-dialog__muted">${esc(T('الرمز صالح لمدة 15 دقيقة.', 'The code is valid for 15 minutes.'))}</p>`,
      actions: btnRow(T('إلغاء', 'Cancel'), 'ovDeleteConfirm', T('حذف المشروع نهائيًا', 'Delete the project permanently')),
    });
    const input = d.querySelector('#ovDeleteCode'); const errEl = d.querySelector('#ovDeleteError');
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); errEl.textContent = ''; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') d.querySelector('#ovDeleteConfirm').click(); });
    d.querySelector('#ovDeleteConfirm').addEventListener('click', (ev) => {
      const code = input.value.trim();
      if (!/^\d{6}$/.test(code)) { errEl.textContent = T('اكتب الرمز المكوّن من 6 أرقام.', 'Type the 6-digit code.'); input.focus(); return; }
      UI.busy(ev.currentTarget, async () => {
        try { await Api.post(`/projects/${w.id}/deletion/confirm`, { code }); }
        catch (err) { errEl.textContent = err.code === 'DELETION_CODE_INVALID' ? T('الرمز غير صحيح أو انتهت صلاحيته.', 'The code is incorrect or has expired.') : Api.message(err); return; }
        S.invalidateProjects();
        Dlg().open({
          locked: true, image: 'assets/account-goodbye.png', title: T('تم حذف المشروع', 'Project deleted'),
          body: `<p>${esc(T(`تم حذف مشروع "${w.project.name}" نهائيًا، وأُرسل إشعار بذلك إلى أعضاء الفريق.`, `The project "${w.project.name}" has been deleted permanently, and the team members have been notified.`))}</p>`,
          actions: `<a class="tm-dialog__btn tm-dialog__btn--primary" href="projects.html">${esc(T('العودة إلى المشاريع', 'Back to projects'))}</a>`,
        });
      });
    });
  }

  S.ready.then(async () => {
    const main = document.querySelector('.overview-layout');
    try {
      w = await S.currentWorkspace();
      if (!w) { UI.state(main, 'empty', { title: T('لا توجد مشاريع بعد', 'No projects yet'), action: { href: 'projects.html?new=1', label: T('إنشاء مشروع', 'Create a project') } }); return; }
      render();
    } catch (e) { UI.state(main, 'error', { error: e, retry: () => location.reload() }); }
  });
})();
