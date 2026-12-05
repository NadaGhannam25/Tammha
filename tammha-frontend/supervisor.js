// ===== Tammha — Supervisor experience =====
// Role: monitor + review + feedback + meetings + guidance.
// The supervisor never creates, assigns, reassigns or deletes student tasks, never manages the team,
// never completes project setup and never applies AI-generated tasks. Those stay with the Team Leader.
// Every list comes from the API (api.js / session.js); every action is a server call followed by a
// reload, so what is shown is always what the server stored. No sample data, no localStorage records.
(function () {
  'use strict';

  // ---------- Language ----------
  const LANG_KEY = 'tammha-settings-language';
  let lang = 'ar';
  try { lang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ar'; } catch (e) { /* storage unavailable */ }
  const L = (v) => (Array.isArray(v) ? v[lang === 'en' ? 1 : 0] : v);
  const T = (ar, en) => (lang === 'en' ? en : ar);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const MONTHS = [['يناير', 'Jan'], ['فبراير', 'Feb'], ['مارس', 'Mar'], ['أبريل', 'Apr'], ['مايو', 'May'], ['يونيو', 'Jun'], ['يوليو', 'Jul'], ['أغسطس', 'Aug'], ['سبتمبر', 'Sep'], ['أكتوبر', 'Oct'], ['نوفمبر', 'Nov'], ['ديسمبر', 'Dec']];
  const WEEKDAYS = [['الأحد', 'Sun'], ['الاثنين', 'Mon'], ['الثلاثاء', 'Tue'], ['الأربعاء', 'Wed'], ['الخميس', 'Thu'], ['الجمعة', 'Fri'], ['السبت', 'Sat']];
  const parse = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDate = (iso) => { if (!iso) return '—'; const d = parse(iso); return lang === 'en' ? `${L(MONTHS[d.getMonth()])} ${d.getDate()}, ${d.getFullYear()}` : `${d.getDate()} ${L(MONTHS[d.getMonth()])} ${d.getFullYear()}`; };
  const fmtShort = (iso) => { if (!iso) return '—'; const d = parse(iso); return lang === 'en' ? `${L(MONTHS[d.getMonth()])} ${d.getDate()}` : `${d.getDate()} ${L(MONTHS[d.getMonth()])}`; };
  const fmtTime = (hm) => { if (!hm) return ''; const [H, M] = hm.split(':').map(Number); const h = H % 12 || 12; return `${String(h).padStart(2, '0')}:${String(M).padStart(2, '0')} ${H >= 12 ? T('م', 'PM') : T('ص', 'AM')}`; };
  const addMinutes = (hm, mins) => { const [H, M] = hm.split(':').map(Number); const t = H * 60 + M + mins; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

  // ---------- Session + API ----------
  const Api = window.TammhaApi; const S = window.TammhaSession; const UI = window.TammhaUI;
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (v) => { if (!v) return ''; const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const timeOf = (v) => { const d = new Date(v); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const TODAY = dayOf(new Date());
  const daysFrom = (iso) => Math.round((parse(iso) - parse(TODAY)) / 86400000);
  const relDay = (iso) => {
    if (!iso) return '';
    const n = daysFrom(iso);
    if (n === 0) return T('اليوم', 'Today');
    if (n === 1) return T('غدًا', 'Tomorrow');
    if (n === -1) return T('أمس', 'Yesterday');
    if (n > 1) return lang === 'en' ? `In ${n} days` : (n === 2 ? 'بعد يومين' : n <= 10 ? `بعد ${n} أيام` : `بعد ${n} يومًا`);
    const a = -n; return lang === 'en' ? `${a} days ago` : (a === 2 ? 'قبل يومين' : a <= 10 ? `قبل ${a} أيام` : `قبل ${a} يومًا`);
  };

  const ME = { id: '', name: '' };
  const PEOPLE = {}; // userId -> display name (from the API responses)
  const remember = (u) => { if (u && u.id) PEOPLE[u.id] = UI.personName(u); return u ? u.id : null; };
  // Shared vocabulary (domain.js = the backend's codes). No local status keys.
  const D = window.TammhaDomain;
  const CATEGORY = D.PROJECT_CATEGORIES;
  const ORIGIN = D.PROJECT_ORIGINS;

  let db = { projects: [], files: [], feedback: [], meetings: [], requests: [], notifications: [], unread: 0 };
  const NOTIF_GROUP = (t) => (t === 'SUPERVISION_REQUESTED' ? 'request' : /^(DOCUMENT_|SUBMISSION_)/.test(t) ? 'file' : /^MEETING_/.test(t) ? 'meeting' : t === 'FEEDBACK_RECEIVED' ? 'feedback' : /^(TASK_|COMMENT_)/.test(t) ? 'task' : 'project');
  const items = (r) => (Array.isArray(r) ? r : (r && r.items) || []);

  // a refresh in the background (the page already shows the saved copy) does not hold the loading screen
  let background = false;
  const get = (path) => Api.get(path, background ? { loader: false } : {});
  async function loadProject(pid) {
    const q = `projectId=${encodeURIComponent(pid)}`;
    const [ws, tasks, ms, docs, fb, meets] = await Promise.all([
      get(`/projects/${encodeURIComponent(pid)}`), get(`/tasks?${q}&limit=100`), get(`/milestones?${q}&limit=100`),
      get(`/documents?${q}`), get(`/feedback?${q}&limit=100`), get(`/meetings?${q}&limit=100&includeCancelled=true`)
    ]);
    const pr = ws.project || ws;
    const members = (ws.team && ws.team.members) || [];
    members.forEach((m) => remember(m.user));
    const leader = remember(ws.leader) || (members.find((m) => m.teamRole === 'LEADER') || {}).userId || null;
    const stages = items(ms).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((m) => ({ id: m.id, name: m.title, milestone: m.title, desc: m.description || '', to: dayOf(m.dueDate), status: m.status, progress: (m.progress && m.progress.percent) || 0 }));
    const p = {
      id: pr.id, name: pr.name, status: pr.status, category: pr.category, origin: pr.origin, raw: pr,
      progress: Math.round((ws.progress && ws.progress.percent) || 0),
      start: dayOf(pr.startDate), end: dayOf(pr.expectedCompletionDate || pr.endDate),
      desc: pr.overview || pr.description || '', goals: pr.objectives || [], teamName: ws.team ? ws.team.name : '',
      leader, members: members.filter((m) => m.userId !== leader).map((m) => m.userId), stages,
      tasks: items(tasks).map((t) => ({ id: t.id, title: t.title, description: t.description || '', who: remember(t.assignedStudent) || t.assignedStudentId, priority: t.priority, status: t.status, due: dayOf(t.dueDate), stageName: t.milestone ? t.milestone.title : '', stageId: t.milestoneId || (t.milestone ? t.milestone.id : '') }))
    };
    const files = items(docs).map((d) => ({ id: d.id, project: pid, name: d.title || d.fileName, fileName: d.fileName, status: d.reviewStatus || 'SUBMITTED', by: remember(d.uploadedBy) || d.uploadedById, date: dayOf(d.createdAt), version: d.currentVersion || 1, size: UI.fmtSize(d.fileSize), taskId: d.taskId || null, link: d.fileType === 'text/uri-list', stageName: d.milestone ? d.milestone.title : '' }));
    const feedback = items(fb).map((f) => ({ id: f.id, project: f.projectId || pid, scope: f.documentId ? 'DOCUMENT' : f.taskId ? 'TASK' : f.milestoneId ? 'STAGE' : 'PROJECT', file: f.documentId, fileName: f.document ? f.document.title || f.document.fileName : '', task: f.taskId, taskName: f.task ? f.task.title : '', stage: f.milestoneId || null, stageName: f.milestone ? f.milestone.title : '', status: f.status, by: remember(f.supervisor) || f.supervisorId, date: dayOf(f.createdAt), at: f.createdAt, text: f.comment || '' }));
    const now = Date.now();
    const meetings = items(meets).map((m) => ({ id: m.id, project: m.projectId || pid, title: m.title, agenda: m.description || '', date: dayOf(m.scheduledAt), time: timeOf(m.scheduledAt), duration: m.durationMinutes, status: m.status,
      upcoming: (m.status === 'SCHEDULED' || m.status === 'ONGOING') && new Date(m.endsAt || m.scheduledAt).getTime() > now, // QA 46: a meeting in progress keeps «انضمام»
      isParticipant: !!m.isParticipant, canJoin: !!(m.join && m.join.isOpen && m.isParticipant), opensAt: m.join && m.join.opensAt, canManage: !!m.canManage,
      people: (m.participants || []).map((x) => remember(x.user) || x.userId).filter(Boolean),
      attendees: (m.participants || []).map((x) => ({ id: remember(x.user) || x.userId, came: x.attendance === 'ATTENDED' || !!x.joinedAt })).filter((x) => x.id), hasNotes: !!m.hasNotes, scheduledAt: m.scheduledAt }));
    return { p, files, feedback, meetings };
  }

  async function load() {
    const [sup, inc, notes] = await Promise.all([
      get('/projects/supervised'), get('/supervision-requests/incoming'), get('/notifications?limit=100')
    ]);
    const ids = items(sup).map((x) => (x.project ? x.project.id : x.id));
    const parts = await Promise.all(ids.map(loadProject));
    const next = { projects: [], files: [], feedback: [], meetings: [], requests: [], notifications: [], unread: 0 };
    parts.forEach((x) => { next.projects.push(x.p); next.files.push(...x.files); next.feedback.push(...x.feedback); next.meetings.push(...x.meetings); });
    next.feedback.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    next.requests = items(inc).filter((r) => r.status === 'PENDING').map((r) => ({ id: r.id, projectId: r.project && r.project.id, name: r.project ? r.project.name : '', about: (r.project && r.project.description) || '', leader: remember(r.requestedBy), leaderEmail: (r.requestedBy && r.requestedBy.email) || '', date: dayOf(r.createdAt), desc: r.message || '' }));
    next.notifications = items(notes).map((n) => { const v = S.notificationText(n); const d = n.data || {}; return { id: n.id, type: NOTIF_GROUP(n.type), rawType: n.type, title: v.title, text: v.text, project: d.projectId || null, data: d, date: dayOf(n.createdAt), time: timeOf(n.createdAt), at: n.createdAt, read: !!(n.isRead || n.readAt) }; });
    next.unread = Number(notes && notes.unreadCount != null ? notes.unreadCount : next.notifications.filter((n) => !n.read).length);
    db = next;
    saveCopy();
  }
  // a copy of the data for this browser tab, so moving between supervisor pages shows at once
  const COPY_KEY = 'tammha-sv-copy';
  function saveCopy() {
    try { sessionStorage.setItem(COPY_KEY, JSON.stringify({ uid: ME.id, at: Date.now(), db, people: PEOPLE })); } catch (e) { /* storage full or off */ }
  }
  function readCopy() {
    try {
      const c = JSON.parse(sessionStorage.getItem(COPY_KEY) || 'null');
      if (!c || c.uid !== ME.id || Date.now() - c.at > 15 * 60000) return false;
      db = c.db; Object.assign(PEOPLE, c.people || {}); return true;
    } catch (e) { return false; }
  }
  // a server action, then a fresh copy of the data and a redraw
  async function act(button, run, done) {
    const go = async () => {
      try { await run(); } catch (e) { UI.toast(Api.message(e), 'error'); return false; }
      try { await load(); } catch (e) { UI.toast(Api.message(e), 'error'); }
      renderShell(); if (done) done(); return true;
    };
    return button ? new Promise((resolve) => UI.busy(button, async () => resolve(await go()))) : go();
  }

  // ---------- Helpers ----------
  const project = (id) => db.projects.find((p) => p.id === id);
  const person = (k) => (k && PEOPLE[k]) || '—';
  const isOverdue = (t) => D.isOverdue(t.status, t.due, TODAY);
  const overdueTasks = (p) => p.tasks.filter(isOverdue);
  const pendingFiles = () => db.files.filter((f) => D.WAITING_REVIEW.includes(f.status) && project(f.project));
  const params = new URLSearchParams(location.search);
  const qs = (s, r = document) => r.querySelector(s);
  const qsa = (s, r = document) => [...r.querySelectorAll(s)];
  const ICONS = {
    arrow: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M15 5 8 12l7 7"></path></svg>',
    meet: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M15 8.5 20 6v12l-5-2.5M4 5h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"></path></svg>',
    flag: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 21V4m0 0h11l-2 4 2 4H5"></path></svg>',
    clock: '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"></circle><path d="M12 7.5V12l3 2"></path></svg>',
    file: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"></path><path d="M14 3.5v4h4"></path></svg>',
    note: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"></path><path d="M8 13h4M8 17h7"></path><path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L14.5 12.3l-3.6.8.8-3.6Z"></path></svg>',
    task: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect height="16" rx="3" width="16" x="4" y="4"></rect><path d="m8.5 12 2.5 2.5 4.5-5"></path></svg>',
    request: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19"></path><circle cx="10" cy="7.5" r="3.5"></circle><path d="M19 8v6M16 11h6"></path></svg>',
    lock: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect height="10" rx="2" width="14" x="5" y="10"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>',
    download: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4v11m-4-4 4 4 4-4M5 20h14"></path></svg>',
    eye: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"></path><circle cx="12" cy="12" r="3"></circle></svg>'
  };
  const fileIcon = (f) => `<img alt="" class="sv-file-icon" src="${esc(f.link ? 'assets/file-link.png' : window.TammhaDocs ? window.TammhaDocs.icon(f.fileName || f.name) : 'assets/file-txt.png')}"/>`;

  // Project status / stage status (stage OVERDUE is derived from its end date, never stored).
  const STATUS = D.PROJECT_STATUSES;
  const stageStatus = (st) => (st.status !== 'COMPLETED' && st.status !== 'CANCELLED' && st.to && st.to < TODAY ? D.STAGE_STATUSES.OVERDUE : D.STAGE_STATUSES[st.status] || D.STAGE_STATUSES.PENDING);
  const TASK_STATUS = (t) => (isOverdue(t) ? { cls: 'overdue', label: T('متأخرة', 'Overdue') } : { cls: (D.TASK_STATUSES[t.status] || D.TASK_STATUSES.TODO).cls, label: L((D.TASK_STATUSES[t.status] || D.TASK_STATUSES.TODO).label) });
  const PRIORITY = D.PRIORITIES;
  const REVIEW = D.DOCUMENT_STATUSES;
  const SCOPE = D.FEEDBACK_TARGETS;
  // Review tabs on the reviews page group the document statuses.
  const REVIEW_TAB = { pending: D.WAITING_REVIEW, changes: ['CHANGES_REQUESTED', 'REJECTED'], approved: ['APPROVED'] };
  // QA 43: the reviews page lists only the files sent for review (not the ones kept for the team)
  const inReviewTab = (f, k) => (k === 'all' ? f.status !== 'UPLOADED' : (REVIEW_TAB[k] || []).includes(f.status));

  const pill = (cls, text) => `<span class="task-status task-status--${cls}">${esc(text)}</span>`;
  // QA 42: a file kept for the team only (not sent for review) shows "—"
  const reviewPill = (f, inDrawer) => { if (f.status === 'UPLOADED') return inDrawer ? '' : '<span class="sv-review sv-review--none">—</span>'; const r = REVIEW[f.status] || REVIEW.SUBMITTED; return `<span class="sv-review sv-review--${r.cls}">${esc(L(r.label))}</span>`; };
  const bar = (v, done) => `<div class="project-progress__track sv-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v}"><span${done ? ' class="is-completed"' : ''} style="width:${v}%"></span></div>`;
  const avatar = (k) => `<span class="sv-avatar" title="${esc(person(k))}">${esc(UI.initial(person(k)))}</span>`;
  // empty states: an icon that matches what is missing (projects, files, dates, tasks, notes, ...)
  const EMPTY_ICONS = {
    folder: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z"></path></svg>',
    calendar: '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"></rect><path d="M8 3v4M16 3v4M3 10h18"></path></svg>',
    bell: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z"></path><path d="M10 20a2 2 0 0 0 4 0"></path></svg>',
    stages: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 21V4"></path><path d="M5 4h11l-2 4 2 4H5"></path></svg>',
    inbox: '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 13l2.5-7.5A2 2 0 0 1 7.4 4h9.2a2 2 0 0 1 1.9 1.5L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"></path><path d="M3 13h5l1.5 2.5h5L16 13h5"></path></svg>',
  };
  // pictures for the common empty states (projects and files, tasks and stages, meetings)
  const pic = (name) => `<img class="sv-empty__img" src="assets/${name}.webp" alt="">`;
  const emptyIcon = (title) => {
    const t = String(title);
    // notes first: "No notes on this project" also contains the word "project"
    if (/ملاحظات|ملاحظة|feedback|notes?\b/i.test(t)) return pic('sv-empty-notes');
    if (/مشاريع|مشروع|project/i.test(t)) return pic('sv-empty-folder');
    if (/ملف|مراجع|file|review/i.test(t)) return pic('sv-empty-folder');
    if (/مواعيد|dates/i.test(t)) return pic('sv-empty-meetings');
    if (/اجتماع|meeting/i.test(t)) return pic('sv-empty-meetings');
    if (/مراحل|stage/i.test(t)) return pic('sv-empty-tasks');
    if (/مهام|task/i.test(t)) return pic('sv-empty-tasks');
    if (/ملاحظات|feedback/i.test(t)) return pic('sv-empty-notes');
    if (/إشعار|notification/i.test(t)) return EMPTY_ICONS.bell;
    if (/طلب|request/i.test(t)) return ICONS.request;
    return EMPTY_ICONS.inbox;
  };
  const empty = (title, text) => `<div class="sv-empty"><span aria-hidden="true" class="sv-empty__icon">${emptyIcon(title)}</span><strong>${esc(title)}</strong>${text ? `<p>${esc(text)}</p>` : ''}</div>`;

  // ---------- Toast ----------
  function toast(text, kind) {
    if (UI && UI.toast) { UI.toast(text, kind || 'success'); return; }
    let el = qs('#svToast');
    if (!el) { el = document.createElement('div'); el.id = 'svToast'; el.className = 'sv-toast'; el.setAttribute('role', 'status'); document.body.append(el); }
    el.textContent = text; el.classList.add('is-on');
    clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('is-on'), 2600);
  }

  // ---------- Static translations ----------
  function translateStatic() {
    if (lang !== 'en') return;
    qsa('[data-en]').forEach((el) => { el.dataset.ar = el.textContent; el.textContent = el.dataset.en; });
    qsa('[data-en-placeholder]').forEach((el) => { el.placeholder = el.dataset.enPlaceholder; });
    qsa('[data-en-aria-label]').forEach((el) => { el.setAttribute('aria-label', el.dataset.enAriaLabel); });
    qsa('[data-en-title]').forEach((el) => { el.title = el.dataset.enTitle; });
    const tt = qs('title[data-en]'); if (tt) document.title = tt.dataset.en;
  }

  // ---------- Shell: profile name, unread badge ----------
  function renderShell() {
    qsa('[data-me-name]').forEach((el) => { el.textContent = ME.name; });
    qsa('[data-me-title]').forEach((el) => { el.textContent = T('مشرف أكاديمي', 'Academic supervisor'); });
    const unread = db.unread;
    qsa('[data-unread]').forEach((el) => { el.textContent = unread > 99 ? '99+' : unread; el.hidden = unread === 0; });
    const reqs = db.requests.length;
    qsa('[data-requests]').forEach((el) => { el.textContent = reqs; el.hidden = reqs === 0; });
  }

  // ---------- Drawer (task details / file review) ----------
  const drawer = qs('#svDrawer');
  function openDrawer(kicker, title, html) {
    qs('#svDrawerKicker').textContent = kicker;
    qs('#svDrawerTitle').textContent = title;
    qs('#svDrawerBody').innerHTML = html;
    drawer.hidden = false;
    qs('#svDrawerClose').focus();
  }
  const closeDrawer = () => { if (drawer) drawer.hidden = true; };
  if (drawer) {
    qs('#svDrawerClose').addEventListener('click', closeDrawer);
    drawer.addEventListener('click', (e) => { if (e.target === drawer) closeDrawer(); });
  }

  function openTask(p, i) {
    const t = p.tasks[i]; if (!t) return; const s = TASK_STATUS(t);
    const related = db.feedback.filter((f) => f.task === t.id);
    openDrawer(L(p.name), L(t.title), `
      <dl class="task-drawer__facts">
        <div><dt>${T('المسؤول', 'Assigned to')}</dt><dd>${esc(person(t.who))}</dd></div>
        <div><dt>${T('الحالة', 'Status')}</dt><dd>${pill(s.cls, s.label)}</dd></div>
        <div><dt>${T('الأولوية', 'Priority')}</dt><dd>${esc(PRIORITY[t.priority] ? L(PRIORITY[t.priority]) : '—')}</dd></div>
        <div><dt>${T('تاريخ التسليم', 'Due date')}</dt><dd class="${isOverdue(t) ? 'sv-late' : ''}">${fmtDate(t.due)}</dd></div>
        <div><dt>${T('المرحلة', 'Stage')}</dt><dd>${esc(t.stageName || '—')}</dd></div>
        <div id="svTaskReviewFact" hidden><dt>${T('اعتماد المشرف', 'Supervisor approval')}</dt><dd id="svTaskReview"></dd></div>
      </dl>
      <section class="task-drawer__block"><h3>${T('الوصف', 'Description')}</h3>${t.description ? `<p>${esc(t.description)}</p>` : `<p class="sv-system">${T('لم يكتب الفريق وصفًا لهذه المهمة.', 'The team has not written a description for this task.')}</p>`}</section>
      <section class="task-drawer__block"><h3>${T('المرفقات', 'Attachments')}</h3><ul class="task-drawer__files" id="svTaskFiles"><li class="sv-system">${T('جارٍ التحميل…', 'Loading…')}</li></ul></section>
      <section class="task-drawer__block"><h3>${T('تعليقات الفريق', 'Team comments')}</h3><ul class="task-cards" id="svTaskComments"><li class="sv-system">${T('جارٍ التحميل…', 'Loading…')}</li></ul></section>
      <section class="task-drawer__block"><h3>${T('ملاحظاتك على المهمة', 'Your notes on this task')}</h3>
        <ul class="task-cards task-review-card" id="svTaskReviewCard"></ul>
        ${related.length ? `<ul class="task-cards">${related.map((f) => `<li class="task-card"><div class="task-comment__meta"><b>${esc(person(f.by))}</b><time>${esc(fmtDate(f.date))}</time></div><p>${esc(f.text)}</p></li>`).join('')}</ul>` : `<p class="sv-system">${T('لا توجد ملاحظات بعد.', 'No notes yet.')}</p>`}
        <form class="sv-inline-form" data-task-note="${i}"><label class="visually-hidden" for="svTaskNote">${T('ملاحظة', 'Note')}</label><textarea id="svTaskNote" placeholder="${T('اكتب ملاحظة للفريق عن هذه المهمة…', 'Write a note to the team about this task…')}" rows="3"></textarea><small class="field-error" hidden>${T('اكتب الملاحظة أولًا', 'Write the note first')}</small><button class="sv-btn" type="submit">${T('إرسال الملاحظة', 'Send note')}</button></form>
      </section>`);
    // the team's comments and the files linked to the task, read-only for the supervisor
    const tid = encodeURIComponent(t.id);
    get(`/tasks/${tid}/comments?limit=100`).then((r) => {
      const box = qs('#svTaskComments'); if (!box) return; const list = items(r);
      box.innerHTML = list.length ? list.map((c) => `<li class="task-card"><div class="task-comment__meta"><b>${esc(UI.personName(c.author))}</b><time>${esc(fmtDate(dayOf(c.createdAt)))}</time></div><p>${esc(c.content)}</p></li>`).join('')
        : `<li class="sv-system">${T('لا توجد تعليقات من الفريق.', 'No comments from the team.')}</li>`;
    }).catch((e) => { const box = qs('#svTaskComments'); if (box) box.innerHTML = `<li class="sv-system">${esc(Api.message(e))}</li>`; });
    // QA 41: the team's review request and the files: the supervisor approves one of them
    let review = null; let files = [];
    const drawReview = () => {
      const st = review && review.status;
      const fact = qs('#svTaskReviewFact'); const dd = qs('#svTaskReview'); const card = qs('#svTaskReviewCard');
      if (fact) { fact.hidden = !st || st === 'NONE'; dd.textContent = st === 'APPROVED' ? T('معتمد', 'Approved') : st === 'REQUESTED' ? T('بانتظار مراجعتك', 'Waiting for your review') : ''; dd.className = st === 'APPROVED' ? 'is-approved' : st === 'REQUESTED' ? 'is-waiting' : ''; }
      if (card) card.innerHTML = review && review.note ? `<li class="task-card"><div class="task-comment__meta"><b>${esc(UI.personName(review.requestedBy))}</b><small class="task-card__tag">${T('طلب مراجعة', 'Review request')}</small><time>${esc(fmtDate(dayOf(review.requestedAt)))}</time></div><p>${esc(review.note)}</p></li>` : '';
      const box = qs('#svTaskFiles'); if (!box) return;
      box.innerHTML = files.length ? files.map((a) => `<li class="task-file${a.approved ? ' is-approved' : ''}">${fileIcon({ fileName: a.fileName, link: a.fileType === 'text/uri-list' })}<span class="task-file__name"><strong dir="auto">${esc(a.title)}</strong><small dir="auto">${esc(a.fileName)}</small></span><span class="sv-file-btns"><button class="sv-open-file" type="button" data-sv-open-doc="${esc(a.documentId)}">${T('فتح', 'Open')}</button>${a.approved ? `<span class="sv-approve-file is-done" aria-label="${T('ملف معتمد', 'Approved file')}">${T('معتمد', 'Approved')}</span>` : `<button class="sv-approve-file" type="button" data-sv-approve="${esc(a.id)}">${T('اعتماد الملف', 'Approve the file')}</button>`}</span></li>`).join('')
        : `<li class="sv-system">${T('لا توجد مرفقات لهذه المهمة.', 'This task has no attachments.')}</li>`;
      qsa('[data-sv-open-doc]', box).forEach((b) => b.addEventListener('click', () => window.TammhaDocs.openDocument(b.dataset.svOpenDoc, false).catch((e) => toast(Api.message(e), 'error'))));
      qsa('[data-sv-approve]', box).forEach((b) => b.addEventListener('click', () => {
        // QA 46: one click: lock the buttons, show the result at once, refresh the lists behind
        if (b.disabled) return;
        const all = qsa('[data-sv-approve]', box); all.forEach((x) => { x.disabled = true; }); b.textContent = T('جارٍ الاعتماد…', 'Approving…');
        (async () => {
          try { review = await Api.post(`/tasks/${tid}/review/approve`, { attachmentId: b.dataset.svApprove }); files = await get(`/tasks/${tid}/attachments`); }
          catch (er) { toast(Api.message(er), 'error'); all.forEach((x) => { x.disabled = false; }); b.textContent = T('اعتماد الملف', 'Approve the file'); return; }
          drawReview(); toast(T('اعتُمد الملف وأُبلغ الفريق.', 'The file was approved and the team was told.'));
          try { await load(); renderShell(); } catch (er) { /* refreshed on the next visit */ }
        })();
      }));
    };
    Promise.all([get(`/tasks/${tid}/attachments`), get(`/tasks/${tid}/review`).catch(() => null)]).then(([r, rv]) => {
      files = Array.isArray(r) ? r : items(r); review = rv; drawReview();
    }).catch((e) => { const box = qs('#svTaskFiles'); if (box) box.innerHTML = `<li class="sv-system">${esc(Api.message(e))}</li>`; });
    qs('[data-task-note]').addEventListener('submit', (e) => {
      e.preventDefault();
      const ta = qs('#svTaskNote'), err = e.target.querySelector('.field-error');
      const text = ta.value.trim();
      ta.classList.toggle('is-invalid', !text); err.hidden = !!text;
      if (!text) { ta.focus(); return; }
      act(e.target.querySelector('[type="submit"]'), () => addFeedback({ task: t.id, text }), () => {
        const np = project(p.id); if (np) openTask(np, np.tasks.findIndex((x) => x.id === t.id));
        toast(T('أُرسلت الملاحظة إلى الفريق.', 'Your note was sent to the team.'));
        if (openTask.onChange) openTask.onChange();
      });
    });
  }

  // One target per note: a task, a document or the project (the backend refuses two targets).
  function addFeedback({ project: pid, file, task, stage, text, status }) {
    const body = { comment: text || undefined };
    if (task) body.taskId = task; else if (stage) body.milestoneId = stage; else if (file) body.documentId = file; else body.projectId = pid;
    if (status) body.status = status;
    return Api.post('/feedback', body);
  }

  function openFile(id, onChange) {
    const f = db.files.find((x) => x.id === id);
    if (!f) { toast(T('هذا الملف غير متاح لك أو حُذف.', 'This file is not available to you or was deleted.'), 'error'); return; }
    const p = project(f.project);
    const notes = db.feedback.filter((x) => x.file === f.id);
    const rel = f.taskId && p.tasks.find((t) => t.id === f.taskId);
    const taskName = rel ? rel.title : '—';
    openDrawer(L(p.name), L(f.name), `
      <div class="sv-file-head">${fileIcon(f)}<div><strong>${esc(L(f.name))}</strong><small>${f.link ? `<span dir="ltr">${esc(f.fileName || '')}</span>` : `${T('النسخة', 'Version')} ${f.version} · <span dir="ltr">${esc(f.size)}</span>`}</small></div>${reviewPill(f, true)}</div>
      <div class="sv-file-actions"><button class="sv-btn sv-btn--ghost" data-act="view" type="button">${ICONS.eye}${f.link ? T('فتح الرابط', 'Open link') : T('عرض الملف', 'View file')}</button>${f.link ? '' : `<button class="sv-btn sv-btn--ghost" data-act="download" type="button">${ICONS.download}${T('تنزيل', 'Download')}</button>`}</div>
      <dl class="task-drawer__facts">
        <div><dt>${T('المسؤول', 'Responsible')}</dt><dd>${esc(person(f.by))}</dd></div>
        <div><dt>${T('تاريخ الرفع', 'Uploaded')}</dt><dd>${fmtDate(f.date)}</dd></div>
        <div><dt>${T('المهمة المرتبطة', 'Related task')}</dt><dd>${esc(taskName)}</dd></div>
        <div><dt>${T('النوع', 'Type')}</dt><dd>${esc(f.link ? T('رابط', 'Link') : window.TammhaDocs ? window.TammhaDocs.type(f.fileName) : '')}</dd></div>
      </dl>
      ${f.link ? '' : `<section class="task-drawer__block"><h3>${T('النسخ', 'Versions')}</h3>
        <ol class="sv-versions" id="svVersions"><li><small>${T('جارٍ تحميل النسخ…', 'Loading versions…')}</small></li></ol>
      </section>`}
      <section class="task-drawer__block"><h3>${T('الملاحظات', 'Feedback')}</h3>
        ${notes.length ? `<ul class="task-drawer__comments">${notes.map((n) => `<li><b>${esc(person(n.by))} · ${fmtDate(n.date)}${n.status && REVIEW[n.status] ? ` · ${esc(L(REVIEW[n.status].label))}` : ''}</b>${n.text ? `<p>${esc(n.text)}</p>` : ''}</li>`).join('')}</ul>` : `<p class="sv-muted">${T('لا توجد ملاحظات على هذا الملف بعد.', 'No feedback on this file yet.')}</p>`}
      </section>
      ${D.WAITING_REVIEW.includes(f.status) ? `<section class="task-drawer__block"><h3>${T('مراجعتك', 'Your review')}</h3>
        <form class="sv-inline-form" id="svReviewForm"><label class="visually-hidden" for="svReviewNote">${T('ملاحظة', 'Comment')}</label><textarea id="svReviewNote" placeholder="${T('اكتب ملاحظتك على الملف…', 'Write your comment on the file…')}" rows="3"></textarea><small class="field-error" hidden>${T('اكتب ما المطلوب تعديله', 'Explain what needs to change')}</small>
          <div class="sv-review-actions"><button class="sv-btn sv-btn--approve" data-review="APPROVED" type="submit">${T('اعتماد الملف', 'Approve file')}</button><button class="sv-btn sv-btn--ghost" data-review="CHANGES_REQUESTED" type="submit">${T('طلب تعديل', 'Request changes')}</button><button class="sv-btn sv-btn--text sv-btn--outline" data-review="comment" type="submit">${T('إرسال ملاحظة فقط', 'Comment only')}</button></div>
        </form>
      </section>` : ''}`);
    qsa('[data-act]', drawer).forEach((b) => b.addEventListener('click', () => {
      window.TammhaDocs.openDocument(f.id, b.dataset.act === 'download').catch((e) => toast(Api.message(e), 'error'));
    }));
    (async () => {
      const box = qs('#svVersions'); if (!box) return;
      try {
        const vs = items(await Api.get(`/documents/${encodeURIComponent(f.id)}/versions`));
        box.innerHTML = vs.length ? vs.map((v, i) => `<li><div><strong>${T('النسخة', 'Version')} ${esc(v.version)}${i === 0 ? ` <em>${T('الحالية', 'current')}</em>` : ''}</strong><small>${fmtDate(dayOf(v.createdAt))} · <span dir="ltr">${esc(v.fileName || '')}</span></small></div>${v.downloadUrl || v.signedUrl ? `<a aria-label="${T('تنزيل النسخة', 'Download version')} ${esc(v.version)}" class="sv-icon-btn" href="${esc(v.downloadUrl || v.signedUrl)}" rel="noopener" target="_blank">${ICONS.download}</a>` : ''}</li>`).join('') : `<li><small>${T('لا توجد نسخ.', 'No versions.')}</small></li>`;
      } catch (e) { box.innerHTML = `<li><small class="sv-late">${esc(Api.message(e))}</small></li>`; }
    })();
    const form = qs('#svReviewForm') || document.createElement('form'); // no review section unless the file waits for review
    // QA 46: the note is optional for «اعتماد الملف» and «طلب تعديل» (required only for «إرسال ملاحظة فقط»);
    // one click is enough: the whole form locks at once, the result shows right away, the data reloads behind.
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.dataset.busy) return;
      const btn = e.submitter || form.querySelector('[type="submit"]');
      const action = (btn && btn.dataset.review) || 'comment';
      const ta = qs('#svReviewNote'), err = form.querySelector('.field-error');
      const text = ta.value.trim();
      const bad = action === 'comment' && !text;
      ta.classList.toggle('is-invalid', bad); err.hidden = !bad;
      if (bad) { err.textContent = T('اكتب الملاحظة أولًا', 'Write the comment first'); ta.focus(); return; }
      form.dataset.busy = '1';
      const controls = qsa('button, textarea', form); controls.forEach((c) => { c.disabled = true; });
      const label = btn ? btn.textContent : '';
      if (btn) { btn.classList.add('is-busy'); btn.textContent = action === 'APPROVED' ? T('جارٍ الاعتماد…', 'Approving…') : action === 'CHANGES_REQUESTED' ? T('جارٍ الإرسال…', 'Sending…') : T('جارٍ الإرسال…', 'Sending…'); }
      try {
        await addFeedback({ file: f.id, text, status: action === 'comment' ? undefined : action });
      } catch (er) {
        // the decision was already saved (e.g. a second click from another tab): show the file as it is now
        if (er && er.code === 'SUBMISSION_STATUS_UNCHANGED') { toast(T('هذا القرار محفوظ مسبقًا.', 'This decision is already saved.')); }
        else {
          toast(Api.message(er), 'error');
          controls.forEach((c) => { c.disabled = false; }); if (btn) { btn.classList.remove('is-busy'); btn.textContent = label; } delete form.dataset.busy; return;
        }
      }
      toast(action === 'APPROVED' ? T('اعتُمد الملف وأُبلغ الفريق.', 'File approved and the team was notified.') : action === 'CHANGES_REQUESTED' ? T('طُلب التعديل وأُبلغ الفريق.', 'Changes requested and the team was notified.') : T('أُرسلت الملاحظة.', 'Comment sent.'), 'success');
      if (action !== 'comment') { f.status = action; const pill = qs('.sv-file-head .sv-review'); if (pill) pill.outerHTML = reviewPill(f, true); qs('#svReviewForm')?.closest('section')?.remove(); }
      else { ta.value = ''; }
      try { await load(); } catch (er) { /* the list refreshes on the next visit */ }
      renderShell(); openFile(id, onChange); onChange && onChange();
    });
  }

  // ---------- Feedback modal ----------
  const fbModal = qs('#svFeedbackModal');
  function openFeedback(pid, onDone) {
    // one target per note: the whole project, one stage, one task or one file
    const sel = qs('#fbProject'); const scopeSel = qs('#fbScope'); const wrap = qs('#fbTargetWrap'); const target = qs('#fbTarget');
    sel.innerHTML = db.projects.map((p) => `<option value="${esc(p.id)}"${p.id === pid ? ' selected' : ''}>${esc(L(p.name))}</option>`).join('');
    const KIND = {
      STAGE: [T('المرحلة', 'Stage'), () => (project(sel.value)?.stages || []).map((x) => [x.id, x.name]), T('لا توجد مراحل في هذا المشروع بعد.', 'This project has no stages yet.')],
      TASK: [T('المهمة', 'Task'), () => (project(sel.value)?.tasks || []).map((t) => [t.id, L(t.title)]), T('لا توجد مهام في هذا المشروع بعد.', 'This project has no tasks yet.')],
      FILE: [T('الملف', 'File'), () => db.files.filter((f) => f.project === sel.value).map((f) => [f.id, L(f.name)]), T('لا توجد ملفات في هذا المشروع بعد.', 'This project has no files yet.')]
    };
    const sync = () => {
      const k = KIND[scopeSel.value]; wrap.hidden = !k; qs('#fbTargetError').hidden = true; target.classList.remove('is-invalid');
      if (!k) return;
      qs('#fbTargetLabel').textContent = k[0];
      const list = k[1]();
      target.innerHTML = `<option value="">${esc(T('اختر', 'Choose'))} ${esc(k[0])}</option>` + list.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('');
    };
    scopeSel.value = 'STAGE'; // QA 42: a note is about a stage, a task or a file
    scopeSel.onchange = sync; sel.onchange = sync; target.onchange = () => { if (target.value) { qs('#fbTargetError').hidden = true; target.classList.remove('is-invalid'); } };
    sync();
    qs('#fbText').value = ''; qs('#fbText').classList.remove('is-invalid'); qs('#fbTextError').hidden = true;
    fbModal.hidden = false; qs('#fbText').focus();
    fbModal.onDone = onDone; fbModal.kinds = KIND;
  }
  if (fbModal) {
    const close = () => { fbModal.hidden = true; };
    qsa('[data-close-feedback]').forEach((b) => b.addEventListener('click', close));
    fbModal.addEventListener('click', (e) => { if (e.target === fbModal) close(); });
    qs('#fbForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const scope = qs('#fbScope').value; const k = (fbModal.kinds || {})[scope]; const target = qs('#fbTarget');
      const ta = qs('#fbText'); const text = ta.value.trim();
      let first = null;
      if (k && !target.value) {
        const err = qs('#fbTargetError'); err.textContent = target.options.length > 1 ? `${T('اختر', 'Choose')} ${k[0]}` : k[2]; err.hidden = false;
        target.classList.add('is-invalid'); first = target;
      }
      ta.classList.toggle('is-invalid', !text); qs('#fbTextError').hidden = !!text;
      if (!text && !first) first = ta;
      if (first) { first.focus(); return; }
      const id = k ? target.value : undefined;
      act(e.submitter || qs('#fbForm [type="submit"]'), () => addFeedback({ project: qs('#fbProject').value, file: scope === 'FILE' ? id : undefined, task: scope === 'TASK' ? id : undefined, stage: scope === 'STAGE' ? id : undefined, text }), () => {
        close(); toast(T('أُرسلت الملاحظة إلى الفريق.', 'Your feedback was sent to the team.'));
        fbModal.onDone && fbModal.onDone();
      });
    });
  }

  // ---------- Confirm dialog ----------
  function confirmBox(title, text, okLabel, onOk, withReason) {
    const box = qs('#svConfirm');
    qs('#svConfirmTitle').textContent = title; qs('#svConfirmText').textContent = text;
    qs('#svConfirmOk').textContent = okLabel;
    const reason = qs('#svConfirmReasonWrap'); reason.hidden = !withReason; qs('#svConfirmReason').value = '';
    box.hidden = false; qs('#svConfirmOk').focus();
    const close = () => { box.hidden = true; };
    qs('#svConfirmCancel').onclick = close;
    box.onclick = (e) => { if (e.target === box) close(); };
    qs('#svConfirmOk').onclick = () => { close(); onOk(qs('#svConfirmReason').value.trim()); };
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeDrawer();
    ['#svFeedbackModal', '#svConfirm', '#svMeetingModal'].forEach((s) => { const el = qs(s); if (el) el.hidden = true; });
  });

  // ---------- Project card ----------
  // a project card like the student's: picture, name, team and leader, where the team has reached, progress
  function projectCard(p, onDashboard) {
    const current = p.stages.find((s) => s.status === 'IN_PROGRESS') || p.stages.find((s) => s.status !== 'COMPLETED' && s.status !== 'CANCELLED');
    const done = p.status === 'COMPLETED';
    const stageText = current ? L(current.milestone) : (p.stages.length ? T('اكتملت كل المراحل', 'All stages completed') : T('لم تُضف مراحل بعد', 'No stages yet'));
    const href = `supervisor-project.html?p=${encodeURIComponent(p.id)}`;
    return `<article class="project-card sv-project-card2">${UI.projectImageSlot(p.raw || { id: p.id, name: p.name }, false, 'project-card__visual')}<div class="project-card__body">
      <div class="project-card__topline"><div><h3>${esc(L(p.name))}</h3><p>${esc(p.teamName || '')}</p></div>
      <a aria-label="${esc(T('فتح المشروع', 'Open project'))}" class="round-arrow" href="${href}">${ICONS.arrow}</a></div>
      ${onDashboard ? '' : `<dl class="sv-pfacts">
        <div><dt>${T('قائد الفريق', 'Team leader')}</dt><dd>${esc(person(p.leader))}</dd></div>
        <div><dt>${T('المرحلة الحالية', 'Current stage')}</dt><dd>${esc(stageText)}</dd></div>
      </dl>`}
      <div class="progress-row"><div aria-label="${esc(T(`نسبة إنجاز المشروع ${p.progress} بالمئة`, `Project completion ${p.progress} percent`))}" class="progress-track${done ? ' is-done' : ''}"><span style="width: ${p.progress}%"></span></div><strong>${p.progress}%</strong></div>

    </div></article>`;
  }

  // projects page: the student's project-list card (same order: identity, completion, footer),
  // with the team leader and the current stage in the line under the name
  const STATUS_CLS = { PLANNING: 'progress', IN_PROGRESS: 'progress', REVIEW: 'progress', COMPLETED: 'completed', ARCHIVED: 'archived' };
  function projectListCard(p) {
    const current = p.stages.find((s) => s.status === 'IN_PROGRESS') || p.stages.find((s) => s.status !== 'COMPLETED' && s.status !== 'CANCELLED');
    const stageText = current ? L(current.milestone) : (p.stages.length ? T('اكتملت كل المراحل', 'All stages completed') : T('لم تُضف مراحل بعد', 'No stages yet'));
    const meta = [`${T('قائد الفريق', 'Team leader')}: ${person(p.leader)}`, `${T('المرحلة الحالية', 'Current stage')}: ${stageText}`].join(' · ');
    const pct = p.progress;
    const href = `supervisor-project.html?p=${encodeURIComponent(p.id)}`;
    const updated = p.raw && p.raw.updatedAt;
    return `<article class="projects-list-card sv-list-card" data-status="${esc(p.status)}">
      <div class="project-identity">${UI.projectImageSlot(p.raw || { id: p.id, name: p.name }, false, 'project-identity__image')}
        <div class="project-identity__text"><h2>${esc(L(p.name))}</h2><p>${esc(p.teamName || '')}</p><p class="sv-list-card__meta">${esc(meta)}</p></div>
        <span class="project-status project-status--${STATUS_CLS[p.status] || 'progress'}">${esc(L((STATUS[p.status] || STATUS.PLANNING).label))}</span></div>
      <div class="project-progress"><div class="project-progress__label"><span>${esc(T('نسبة الإنجاز', 'Completion'))}</span><strong>${pct}%</strong></div>
        <div aria-label="${esc(T('نسبة إنجاز المشروع', 'Project completion'))}" aria-valuemax="100" aria-valuemin="0" aria-valuenow="${pct}" class="project-progress__track" role="progressbar"><span${pct >= 100 ? ' class="is-completed"' : ''} style="width:${pct}%"></span></div></div>
      <div class="project-card-foot"><span class="project-updated">${updated ? `${esc(T('آخر تحديث', 'Last updated'))} ${esc(UI.fmtDate(updated))}` : ''}</span>
        <a class="project-card-action" href="${href}">${esc(T('فتح المشروع', 'Open project'))}</a></div></article>`;
  }

  // ======================================================================
  // Pages
  // ======================================================================
  const page = document.body.dataset.svPage;

  // ----- Dashboard -----
  function renderDashboard() {
    const reqs = db.requests.length;
    const notice = qs('#svRequestNotice');
    notice.hidden = !reqs;
    if (reqs) notice.innerHTML = `${ICONS.request}<span>${lang === 'en' ? `You have ${reqs} new supervision request${reqs > 1 ? 's' : ''}.` : reqs === 1 ? 'لديك طلب إشراف جديد.' : reqs === 2 ? 'لديك طلبا إشراف جديدان.' : `لديك ${reqs} طلبات إشراف جديدة.`}</span><a href="supervisor-projects.html?view=requests">${T('مراجعة الطلبات', 'Review requests')}</a>`;

    const active = db.projects.filter((p) => p.status !== 'COMPLETED');
    qs('#svDashProjects').innerHTML = active.length ? active.slice(0, 2).map((p) => projectCard(p, true)).join('') : empty(T('لا توجد مشاريع نشطة', 'No active projects'), T('عند قبول طلب إشراف سيظهر المشروع هنا.', 'Accepted supervision requests appear here.'));

    const files = pendingFiles();
    qs('#svDashReviews').innerHTML = files.length ? `<ul class="sv-list">${files.map((f) => `<li><button class="sv-list__row" data-file="${esc(f.id)}" type="button">${fileIcon(f)}<span class="sv-list__main"><strong>${esc(L(f.name))}</strong><small>${esc(L(project(f.project).name))} · ${esc(person(f.by))} · ${relDay(f.date)}</small></span><span class="sv-list__go">${T('فتح', 'Open')}${ICONS.arrow}</span></button></li>`).join('')}</ul>` : empty(T('لا توجد ملفات بانتظارك', 'Nothing waiting for review'), T('تظهر هنا الملفات التي يرفعها الطلاب لمراجعتك.', 'Files the students upload for your review appear here.'));
    qsa('[data-file]', qs('#svDashReviews')).forEach((b) => b.addEventListener('click', () => openFile(b.dataset.file, renderDashboard)));

    // Agenda: meetings, milestones and stage deadlines in the next weeks
    const agenda = [];
    db.meetings.filter((m) => m.upcoming && project(m.project)).forEach((m) => agenda.push({ date: m.date, kind: 'meet', title: L(m.title), sub: `${L(project(m.project).name)} · ${fmtTime(m.time)}`, href: `supervisor-meetings.html` }));
    db.projects.filter((p) => p.status !== 'COMPLETED').forEach((p) => p.stages.forEach((s) => {
      if (s.status === 'COMPLETED' || s.status === 'CANCELLED' || !s.to || s.to < TODAY) return;
      agenda.push({ date: s.to, kind: 'flag', title: L(s.milestone), sub: L(p.name), href: `supervisor-project.html?p=${encodeURIComponent(p.id)}&tab=stages` });
    }));
    agenda.sort((a, b) => a.date.localeCompare(b.date));
    paintCalendar();
    if (qs('#svAgenda')) qs('#svAgenda').innerHTML = agenda.length ? `<ul class="sv-agenda">${agenda.slice(0, 5).map((i) => `<li><a href="${i.href}"><span class="sv-agenda__date"><b>${parse(i.date).getDate()}</b><small>${L(MONTHS[parse(i.date).getMonth()])}</small></span><span class="sv-agenda__icon">${ICONS[i.kind]}</span><span class="sv-list__main"><strong>${esc(i.title)}</strong><small>${esc(i.sub)}</small></span></a></li>`).join('')}</ul>` : empty(T('لا مواعيد قادمة', 'No upcoming dates'));

    const od = [];
    db.projects.forEach((p) => p.tasks.forEach((t, i) => { if (isOverdue(t)) od.push({ p, t, i }); }));
    od.sort((a, b) => String(a.t.due).localeCompare(String(b.t.due)));
    qs('#svOverdue').innerHTML = od.length ? `<ul class="sv-list">${od.map(({ p, t, i }) => `<li><button class="sv-list__row" data-task="${esc(p.id)}|${i}" type="button"><span class="sv-list__main"><strong>${esc(L(t.title))}</strong><small>${esc(L(p.name))}</small></span><span class="sv-late sv-nowrap">${fmtShort(t.due)}</span></button></li>`).join('')}</ul>` : empty(T('لا توجد مهام متأخرة', 'No overdue tasks'), T('تظهر هنا مهام الفرق التي تجاوزت موعد تسليمها.', 'Team tasks past their due date appear here.'));
    qsa('[data-task]').forEach((b) => b.addEventListener('click', () => { const [pid, i] = b.dataset.task.split('|'); openTask(project(pid), Number(i)); }));

    const fb = db.feedback.filter((f) => project(f.project)).slice(0, 3);
    qs('#svActivity').innerHTML = fb.length ? `<ul class="sv-feed">${fb.map((f) => `<li><div class="sv-feed__meta sv-feed__meta--split"><strong>${esc(L(project(f.project).name))}</strong><span>${fmtShort(f.date)}</span></div><p>${esc(f.text || (f.status && REVIEW[f.status] ? L(REVIEW[f.status].label) : ''))}</p></li>`).join('')}</ul>` : empty(T('لا توجد ملاحظات بعد', 'No feedback yet'), T('تظهر هنا آخر ملاحظاتك للفرق.', 'Your latest feedback to the teams appears here.'));
  }

  // the calendar (same as the student's): meetings, stage deadlines and task due dates of the projects
  function paintCalendar() {
    if (!window.TammhaCalendar) return;
    const key = (iso) => { const d = parse(iso); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
    const map = {}; const add = (iso, item) => { if (!iso) return; (map[key(iso)] = map[key(iso)] || []).push(item); };
    db.meetings.filter((m) => project(m.project) && m.status !== 'CANCELLED').forEach((m) => add(m.date, { type: 'meeting', title: L(m.title), status: T('اجتماع', 'Meeting'), statusCls: 'meeting', meta: `${L(project(m.project).name)} · ${fmtTime(m.time)}`, href: 'supervisor-meetings.html' }));
    db.projects.forEach((p) => {
      p.stages.forEach((st) => { if (st.to && st.status !== 'CANCELLED') add(st.to, { type: 'task', title: L(st.milestone), status: T('نهاية مرحلة', 'Stage due'), statusCls: st.status === 'COMPLETED' ? 'done' : 'progress', meta: L(p.name), href: `supervisor-project.html?p=${encodeURIComponent(p.id)}&tab=stages` }); });
      p.tasks.forEach((t) => { if (t.due && t.status !== 'CANCELLED') { const s = TASK_STATUS(t); add(t.due, { type: 'task', title: L(t.title), status: s.label, statusCls: s.cls, meta: `${L(p.name)}${t.who ? ` · ${person(t.who)}` : ''}`, href: `supervisor-project.html?p=${encodeURIComponent(p.id)}&tab=tasks` }); } });
    });
    window.TammhaCalendar.setItems(map);
  }

  // ----- Projects + requests -----
  function renderProjects() {
    const tabs = qsa('[data-view]');
    // supervision requests: a strip above the projects, only while there are requests (no empty box)
    const askedRequests = params.get('view') === 'requests';
    let reqOpen = askedRequests;
    let view = askedRequests ? 'all' : (params.get('view') || 'all');
    const VIEW_STATUS = { progress: 'IN_PROGRESS', completed: 'COMPLETED' };
    const draw = () => {
      tabs.forEach((t) => { const on = t.dataset.view === view; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on)); });
      const grid = qs('#svProjectsGrid'), reqs = qs('#svRequests');
      reqs.hidden = !db.requests.length;
      reqs.classList.toggle('is-open', reqOpen);
      reqs.innerHTML = db.requests.length ? `<button aria-expanded="${reqOpen}" class="sv-requests__bar" data-toggle-requests type="button"><span>${esc(T(`طلبات إشراف جديدة (${db.requests.length})`, `New supervision requests (${db.requests.length})`))}</span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="sv-requests__list">` + db.requests.map((r) => `<article class="sv-request sv-request--row">
          <span class="sv-request__logo" aria-hidden="true">${esc((r.name || '؟').trim().charAt(0))}</span>
          <div class="sv-request__main"><h2>${esc(r.name)}</h2>${r.about || r.desc ? `<p dir="auto">${esc(r.about || r.desc)}</p>` : ''}</div>
          <div class="sv-request__by"><small>${T('مقدّم الطلب', 'Requested by')}</small><b>${esc(person(r.leader))}</b></div>
          <span class="sv-request__date">${fmtDate(r.date)}</span>
          <div class="sv-request__actions"><button class="sv-btn sv-btn--ghost" data-request-details="${esc(r.id)}" type="button">${T('التفاصيل', 'Details')}</button><button class="sv-btn sv-btn--ghost sv-btn--reject" data-reject="${esc(r.id)}" type="button">${T('رفض', 'Reject')}</button><button class="sv-btn" data-accept="${esc(r.id)}" type="button">${T('قبول الإشراف', 'Accept supervision')}</button></div>
        </article>`).join('') + '</div>' : '';
      const bar = qs('[data-toggle-requests]', reqs); if (bar) bar.addEventListener('click', () => { reqOpen = !reqOpen; draw(); });
      qsa('[data-accept]', reqs).forEach((b) => b.addEventListener('click', () => accept(b)));
      qsa('[data-request-details]', reqs).forEach((b) => b.addEventListener('click', () => openRequest(b.dataset.requestDetails)));
      qsa('[data-reject]', reqs).forEach((b) => b.addEventListener('click', () => reject(b.dataset.reject)));
      const list = db.projects.filter((p) => view === 'all' || p.status === VIEW_STATUS[view]);
      grid.innerHTML = list.length ? list.map(projectListCard).join('') : empty(T('لا توجد مشاريع هنا', 'No projects here'), T('تظهر هنا المشاريع التي تشرف عليها حسب حالتها.', 'The projects you supervise appear here by their status.'));
    };
    function recount() { /* the filters show no numbers */ }
    function accept(b) {
      const r = db.requests.find((x) => x.id === b.dataset.accept);
      if (!r) return;
      act(b, () => Api.post(`/supervision-requests/${encodeURIComponent(r.id)}/accept`, {}), () => {
        closeDrawer(); view = 'all'; recount(); draw();
        toast(T(`قبلت الإشراف على "${r.name}"، وأصبح ضمن مشاريعك.`, `You now supervise "${r.name}".`));
      });
    }
    function reject(id) {
      const r = db.requests.find((x) => x.id === id); if (!r) return;
      confirmBox(T(`رفض طلب "${r.name}"؟`, `Reject "${r.name}"?`), T('سيُبلَّغ قائد الفريق بالرفض ليختار مشرفًا آخر.', 'The Team Leader will be told so they can choose another supervisor.'), T('رفض الطلب', 'Reject request'), (reason) => {
        act(null, () => Api.post(`/supervision-requests/${encodeURIComponent(r.id)}/reject`, reason ? { note: reason } : {}), () => {
          closeDrawer(); recount(); draw(); toast(T('رُفض الطلب وأُبلغ قائد الفريق.', 'Request rejected and the Team Leader was notified.'));
        });
      }, true);
    }
    // a supervision request opens in a side panel with its details (also from the bell: ?request=<id>)
    function openRequest(id) {
      const r = db.requests.find((x) => x.id === id); if (!r) return;
      const row = (label, value) => (value ? `<div class="sv-req-detail"><dt>${esc(label)}</dt><dd>${value}</dd></div>` : '');
      openDrawer(T('طلب إشراف', 'Supervision request'), r.name, `<dl class="sv-req-details">
          ${row(T('المشروع', 'Project'), esc(r.name))}
          ${row(T('مقدّم الطلب', 'Requested by'), `${esc(person(r.leader))}${r.leaderEmail ? `<small dir="ltr">${esc(r.leaderEmail)}</small>` : ''}`)}
          ${row(T('تاريخ الطلب', 'Sent on'), esc(fmtDate(r.date)))}
          ${row(T('وصف المشروع', 'About the project'), esc(r.about))}
          ${row(T('رسالة الفريق', 'Message from the team'), esc(r.desc))}
        </dl>
        <div class="sv-request__actions sv-req-actions"><button class="sv-btn sv-btn--ghost" data-reject-one type="button">${T('رفض', 'Reject')}</button><button class="sv-btn" data-accept="${esc(r.id)}" data-accept-one type="button">${T('قبول الإشراف', 'Accept supervision')}</button></div>`);
      const body = qs('#svDrawerBody');
      body.querySelector('[data-accept-one]').addEventListener('click', (e) => accept(e.currentTarget));
      body.querySelector('[data-reject-one]').addEventListener('click', () => reject(r.id));
    }
    tabs.forEach((t) => t.addEventListener('click', () => { view = t.dataset.view; draw(); }));
    draw();
    if (askedRequests && db.requests.length) qs('#svRequests').scrollIntoView({ block: 'start' });
    if (params.get('request')) openRequest(params.get('request'));
  }

  // ----- Project page -----
  function renderProject() {
    let p = project(params.get('p')) || db.projects[0];
    if (!p) {
      const main = qs('#svTabPanel') || qs('main');
      if (main) main.innerHTML = empty(T('لا توجد مشاريع تحت إشرافك بعد', 'No projects under your supervision yet'), T('عند قبول طلب إشراف سيظهر المشروع هنا.', 'Accepted supervision requests appear here.'));
      qs('#svProjName').textContent = T('لا يوجد مشروع', 'No project'); qs('#svProjMeta').textContent = '';
      ['#svAddFeedback', '#svAskAi', '#svScheduleMeeting'].forEach((sel) => { const el = qs(sel); if (el) el.hidden = true; });
      return;
    }
    qs('#svProjName').textContent = L(p.name);
    qs('#svProjMeta').textContent = ''; qs('#svProjMeta').hidden = true;
    // the completion as on the student's project pages: label, bar and percentage under the name
    qs('#svProjProgress').hidden = true;
    const heroText = qs('.project-detail-hero__content');
    let heroBar = heroText.querySelector('.project-hero-progress');
    if (!heroBar) { heroBar = document.createElement('div'); heroBar.className = 'project-hero-progress'; heroText.append(heroBar); }
    heroBar.innerHTML = `<span class="project-hero-progress__label">${esc(T('نسبة الإنجاز', 'Completion'))}</span>
      <span class="project-hero-progress__track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.progress}" aria-label="${esc(T(`نسبة إنجاز المشروع ${p.progress} بالمئة`, `Project completion ${p.progress} percent`))}"><span style="width:${p.progress}%"></span></span>
      <strong dir="ltr">${p.progress}%</strong>`;
    // QA 41: no "اسأل المساعد" button: the tabs take the whole width
    openTask.onChange = () => { p = project(p.id) || p; };
    document.title = L(p.name);
    const tabs = qsa('[data-tab]');
    const body = qs('#svTabPanel');
    // QA 42: every tab sits in a white card with a title, as on the student's pages
    const card = (title, sub, inner, extra = '') => `<section class="sv-tab-card"><div class="sv-tab-card__head"><div class="section-head"><h2>${title}</h2><p>${sub}</p></div>${extra}</div>${inner}</section>`;
    const panels = {
      overview() {
        return `<div class="sv-overview">
          <div class="sv-overview__main">
            <article class="overview-panel"><h2>${T('نبذة عن المشروع', 'About the project')}</h2><p>${esc(p.desc || T('لم يُضف وصف بعد.', 'No description yet.'))}</p></article>
            <article class="overview-panel"><h2>${T('أهداف المشروع', 'Project objectives')}</h2>${p.goals.length ? `<ul class="overview-goals">${p.goals.map((g) => `<li>${esc(L(g))}</li>`).join('')}</ul>` : `<p class="sv-muted">${T('لم يحدّد الفريق أهداف المشروع بعد.', 'The team has not set the project objectives yet.')}</p>`}</article>
            <section class="overview-stats sv-facts" aria-label="${T('بيانات المشروع', 'Project details')}">
              <div class="overview-stat"><span>${T('التصنيف', 'Category')}</span><strong>${esc(CATEGORY[p.category] ? L(CATEGORY[p.category]) : '—')}</strong></div>
              <div class="overview-stat"><span>${T('نوع المشروع', 'Project origin')}</span><strong>${esc(ORIGIN[p.origin] ? L(ORIGIN[p.origin]) : '—')}</strong></div>
              <div class="overview-stat"><span>${T('تاريخ البدء', 'Start date')}</span><strong>${fmtDate(p.start)}</strong></div>
              <div class="overview-stat"><span>${T('الإنجاز المتوقع', 'Expected completion')}</span><strong>${fmtDate(p.end)}</strong></div>
              <div class="overview-stat overview-stat--status"><span>${T('الحالة', 'Status')}</span><strong>${esc(L((STATUS[p.status] || STATUS.PLANNING).label))}</strong></div>
            </section>
            <section class="overview-panel sv-supervisor-box" aria-label="${T('المشرف الأكاديمي', 'Academic supervisor')}"><div><h3>${T('المشرف الأكاديمي', 'Academic supervisor')}</h3><p>${esc(UI.personName(S.user || {}))}</p></div>${S.user && S.user.email ? `<div><h3>${T('البريد الإلكتروني للمشرف', "Supervisor's email")}</h3><p><a href="mailto:${esc(S.user.email)}" dir="ltr">${esc(S.user.email)}</a></p></div>` : ''}</section>
          </div>
          <aside class="sv-overview__side">
            <section class="overview-panel"><h2>${T('الفريق', 'Team')}</h2><ul class="sv-team-list">${[p.leader, ...p.members].filter(Boolean).map((k, i) => `<li>${avatar(k)}<strong>${esc(person(k))}${i === 0 ? ` <span class="sv-leader-tag">${T('قائد الفريق', 'Team Leader')}</span>` : ''}</strong></li>`).join('')}</ul></section>
          </aside>
        </div>`;
      },
      stages() {
        if (!p.stages.length) return empty(T('لم يضف قائد الفريق مراحل بعد', 'The Team Leader has not added stages yet'), T('تظهر هنا مراحل المشروع ومواعيدها عندما يضيفها الفريق.', 'The project stages and their dates appear here when the team adds them.'));
        return card(T('المراحل', 'Stages'), T('مراحل المشروع وحالتها ومواعيدها، وكم مهمة اكتملت في كل مرحلة.', 'The project stages, their status and dates, and how many tasks are done in each.'), `<div class="sv-table" role="table" aria-label="${T('مراحل المشروع', 'Project stages')}">
          <div class="sv-row sv-row--head sv-row--stages" role="row"><span role="columnheader">${T('المرحلة', 'Stage')}</span><span role="columnheader">${T('تاريخ الاستحقاق', 'Due date')}</span><span role="columnheader">${T('الوصف', 'Description')}</span><span role="columnheader">${T('الحالة', 'Status')}</span><span role="columnheader">${T('الإنجاز', 'Progress')}</span><span role="columnheader"><span class="visually-hidden">${T('المهام', 'Tasks')}</span></span></div>
          ${p.stages.map((s, i) => `<div class="sv-row sv-row--stages" role="row"><span role="cell"><b class="sv-step sv-step--plain">${i + 1}.</b><strong>${esc(L(s.name))}</strong></span><span role="cell">${fmtDate(s.to)}</span><span role="cell">${s.desc ? esc(s.desc) : '—'}</span><span role="cell">${pill(stageStatus(s).cls, L(stageStatus(s).label))}</span><span role="cell" class="sv-row__bar">${bar(s.status === 'COMPLETED' ? 100 : s.progress, s.status === 'COMPLETED')}<b>${s.status === 'COMPLETED' ? 100 : s.progress}%</b></span><span role="cell"><button class="sv-stage-tasks" type="button" data-stage-tasks="${esc(s.id)}">${T('المهام', 'Tasks')}</button></span></div>`).join('')}
        </div>`);
      },
      tasks() {
        const stage = stageFilter && p.stages.find((x) => x.id === stageFilter);
        const rows = p.tasks.map((t, i) => ({ t, i })).filter(({ t }) => (stageFilter === 'none' ? !t.stageId && !t.stageName : !stage || t.stageId === stage.id || (!t.stageId && t.stageName === stage.name))).sort((a, b) => Number(isOverdue(b.t)) - Number(isOverdue(a.t)) || String(a.t.due).localeCompare(String(b.t.due)));
        const opts = `<option value="">${T('كل المراحل', 'All stages')}</option>${p.stages.map((x) => `<option value="${esc(x.id)}"${stage && stage.id === x.id ? ' selected' : ''}>${esc(L(x.name))}</option>`).join('')}<option value="none"${stageFilter === 'none' ? ' selected' : ''}>${T('بدون مرحلة', 'No stage')}</option>`;
        const filterBox = `<label class="sv-stage-select"><span>${T('المرحلة', 'Stage')}</span><select data-stage-select>${opts}</select></label>`;
        return card(T('المهام', 'Tasks'), T('مهام المشروع وتوزيعها على أعضاء الفريق، وحالة كل مهمة وموعد تسليمها.', 'The project tasks, who has them, their status and due dates.'), `
          ${rows.length ? `<div class="tasks-table sv-tasks" role="table" aria-label="${T('مهام المشروع', 'Project tasks')}">
          <div class="tasks-row tasks-row--head sv-task-row" role="row"><span role="columnheader">${T('المهمة', 'Task')}</span><span role="columnheader">${T('المرحلة', 'Stage')}</span><span role="columnheader">${T('المسؤول', 'Assigned to')}</span><span role="columnheader">${T('الأولوية', 'Priority')}</span><span role="columnheader">${T('الحالة', 'Status')}</span><span role="columnheader">${T('تاريخ التسليم', 'Due date')}</span><span role="columnheader"><span class="visually-hidden">${T('عرض', 'View')}</span></span></div>
          ${rows.map(({ t, i }) => { const s = TASK_STATUS(t); return `<div class="tasks-row sv-task-row" role="row"><div class="tasks-row__main" role="cell"><strong><bdi>${esc(L(t.title))}</bdi></strong></div><span class="sv-task-stage" role="cell">${esc(t.stageName || '—')}</span><span role="cell">${esc(person(t.who))}</span><span role="cell">${esc(PRIORITY[t.priority] ? L(PRIORITY[t.priority]) : '—')}</span><span role="cell">${pill(s.cls, s.label)}</span><span class="${isOverdue(t) ? 'tasks-row__due--late' : ''}" role="cell">${fmtDate(t.due)}</span><span role="cell"><button class="tasks-row__open" data-open-task="${i}" type="button">${T('عرض', 'View')}${ICONS.arrow}</button></span></div>`; }).join('')}
          </div>` : stage ? empty(T('لا توجد مهام في هذه المرحلة', 'No tasks in this stage'), T('تظهر هنا مهام المرحلة عندما يضيفها الفريق.', 'The stage tasks appear here when the team adds them.')) : empty(T('لم يضف قائد الفريق مهامًا بعد', 'The Team Leader has not added tasks yet'), T('تظهر هنا مهام المشروع وحالتها عندما يضيفها الفريق.', 'The project tasks and their status appear here when the team adds them.'))}`, filterBox);
      },
      files() {
        const files = db.files.filter((f) => f.project === p.id);
        return card(T('الملفات', 'Files'), T('ملفات المشروع وحالة مراجعتها، ومن رفعها، والمرحلة التابعة لها.', 'The project files, their review status, who uploaded them and their stage.'), files.length ? fileTable(files, false) : empty(T('لا توجد ملفات في هذا المشروع', 'No files in this project'), T('تظهر هنا ملفات المشروع عندما يرفعها الفريق.', 'The project files appear here when the team uploads them.')));
      },
      feedback() {
        const list = db.feedback.filter((f) => f.project === p.id);
        return `<section class="sv-tab-card"><div class="sv-tab-card__head"><div class="section-head"><h2>${T('الملاحظات', 'Feedback')}</h2><p>${T('ملاحظاتك للفريق على المشروع ومهامه وملفاته، تصلهم فور إضافتها.', 'Your feedback to the team on the project, its tasks and files; they receive it at once.')}</p></div><button class="sv-btn" data-new-feedback type="button">${T('+ ملاحظة جديدة', '+ New feedback')}</button></div>
          ${list.length ? `<ul class="sv-feed sv-feed--full">${list.map(feedItem).join('')}</ul>` : empty(T('لا توجد ملاحظات بعد', 'No feedback yet'), T('تظهر هنا ملاحظاتك للفريق بعد إضافتها.', 'Your feedback to the team appears here once added.'))}</section>`;
      },
      meetings() {
        const list = db.meetings.filter((m) => m.project === p.id).sort((a, b) => b.date.localeCompare(a.date));
        return `<section class="sv-tab-card"><div class="sv-tab-card__head"><div class="section-head"><h2>${T('الاجتماعات', 'Meetings')}</h2><p>${T('اجتماعات المشروع مع الفريق، والانضمام إليها في وقتها.', 'The project meetings with the team, and joining them on time.')}</p></div><a class="sv-btn" href="supervisor-meetings.html?new=${encodeURIComponent(p.id)}">${T('+ جدولة اجتماع', '+ Schedule meeting')}</a></div>
          ${list.length ? meetingTable(list) : empty(T('لا توجد اجتماعات بعد', 'No meetings yet'), T('تظهر هنا اجتماعات المشروع عند جدولتها.', 'The project meetings appear here when they are scheduled.'))}</section>`;
      }
    };
    let stageFilter = '';
    function show(tab) {
      p = project(p.id) || p;
      if (tab !== 'tasks') stageFilter = '';
      tabs.forEach((t) => { const on = t.dataset.tab === tab; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on)); });
      body.innerHTML = panels[tab]();
      qsa('[data-open-task]', body).forEach((b) => b.addEventListener('click', () => openTask(p, Number(b.dataset.openTask))));
      qsa('[data-file]', body).forEach((b) => b.addEventListener('click', () => openFile(b.dataset.file, () => show(tab))));
      qsa('[data-new-feedback]', body).forEach((b) => b.addEventListener('click', () => openFeedback(p.id, () => show('feedback'))));
      qsa('[data-stage-tasks]', body).forEach((b) => b.addEventListener('click', () => { stageFilter = b.dataset.stageTasks; show('tasks'); }));
      qsa('[data-all-tasks]', body).forEach((b) => b.addEventListener('click', () => { stageFilter = ''; show('tasks'); }));
      qsa('[data-stage-select]', body).forEach((sel) => sel.addEventListener('change', () => { stageFilter = sel.value; show('tasks'); }));
      bindMeetingActions(body, () => show(tab));
      history.replaceState(null, '', `?p=${encodeURIComponent(p.id)}&tab=${tab}`);
    }
    tabs.forEach((t) => t.addEventListener('click', () => { stageFilter = ''; show(t.dataset.tab); }));
    show(panels[params.get('tab')] ? params.get('tab') : 'overview');
  }

  const feedItem = (f) => {
    // the project in blue on top, then who wrote it and when, what it is about (grey) and the text
    const scope = f.scope === 'DOCUMENT' ? `${L(SCOPE.DOCUMENT)}: ${f.fileName || '—'}` : f.scope === 'TASK' ? `${L(SCOPE.TASK)}: ${f.taskName || '—'}` : f.scope === 'STAGE' ? `${L(SCOPE.STAGE)}: ${f.stageName || '—'}` : T('المشروع كامل', 'The whole project');
    const decision = f.status && REVIEW[f.status] ? ` · ${L(REVIEW[f.status].label)}` : '';
    const pr = project(f.project);
    return `<li>${pr ? `<span class="sv-feed__project">${esc(L(pr.name))}</span>` : ''}<time class="sv-feed__date">${fmtDate(f.date)}</time><div class="sv-feed__meta"><strong>${esc(person(f.by))}</strong><span class="sv-feed__scope">${esc(scope)}${esc(decision)}</span></div>${f.text ? `<p>${esc(f.text)}</p>` : ''}</li>`;
  };

  function fileTable(files, withProject) {
    return `<div class="sv-table" role="table" aria-label="${T('الملفات', 'Files')}">
      <div class="sv-row sv-row--head sv-row--files${withProject ? ' sv-row--files-p' : ''}" role="row"><span role="columnheader">${T('الملف', 'File')}</span>${withProject ? `<span role="columnheader">${T('المشروع', 'Project')}</span>` : ''}<span role="columnheader">${T('المسؤول', 'Responsible')}</span><span role="columnheader">${T('المرحلة', 'Stage')}</span><span role="columnheader">${T('التاريخ', 'Date')}</span><span role="columnheader">${T('حالة المراجعة', 'Review status')}</span><span role="columnheader"><span class="visually-hidden">${T('مراجعة', 'Review')}</span></span></div>
      ${files.map((f) => `<div class="sv-row sv-row--files${withProject ? ' sv-row--files-p' : ''}" role="row"><span role="cell" class="sv-row__file">${fileIcon(f)}<strong>${esc(L(f.name))}</strong></span>${withProject ? `<span role="cell">${esc(L(project(f.project).name))}</span>` : ''}<span role="cell">${esc(person(f.by))}</span><span role="cell" class="sv-file-stage">${esc(f.stageName || '—')}</span><span role="cell">${fmtDate(f.date)}</span><span role="cell">${reviewPill(f)}</span><span role="cell"><button class="tasks-row__open" data-file="${esc(f.id)}" type="button">${T('فتح', 'Open')}${ICONS.arrow}</button></span></div>`).join('')}
    </div>`;
  }

  // ----- Reviews -----
  function renderReviews() {
    let filter = params.get('filter') || 'all';
    const sel = qs('#svReviewProject');
    sel.innerHTML = `<option value="">${T('كل المشاريع', 'All projects')}</option>` + db.projects.map((p) => `<option value="${esc(p.id)}">${esc(L(p.name))}</option>`).join('');
    const tabs = qsa('[data-review-filter]');
    const draw = () => {
      const base = db.files.filter((f) => project(f.project) && (!sel.value || f.project === sel.value));
      tabs.forEach((t) => {
        const k = t.dataset.reviewFilter; const on = k === filter;
        t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on));
        t.querySelector('[data-count]').textContent = base.filter((f) => inReviewTab(f, k)).length;
      });
      const list = base.filter((f) => inReviewTab(f, filter)).sort((a, b) => b.date.localeCompare(a.date));
      qs('#svReviewTable').innerHTML = list.length ? fileTable(list, true) : empty(filter === 'pending' ? T('لا توجد ملفات بانتظار مراجعتك', 'Nothing is waiting for your review') : T('لا توجد ملفات هنا', 'No files here'), filter === 'pending' ? T('تظهر هنا الملفات التي يرفعها الطلاب لمراجعتك واعتمادها.', 'Files the students upload for you to review and approve appear here.') : T('تظهر هنا ملفات المشاريع التي تشرف عليها حسب حالتها.', 'Files of the projects you supervise appear here by their status.'));
      qsa('[data-file]', qs('#svReviewTable')).forEach((b) => b.addEventListener('click', () => openFile(b.dataset.file, draw)));
    };
    tabs.forEach((t) => t.addEventListener('click', () => { filter = t.dataset.reviewFilter; draw(); }));
    sel.addEventListener('change', draw);
    draw();
    if (params.get('file')) openFile(params.get('file'), draw);
  }

  // ----- Meetings -----
  // Same list structure and icons as the student Meetings page (meetings.html), with supervisor actions.
  const KIND_VIDEO = '<svg viewBox="0 0 24 24"><rect height="12" rx="3" width="12" x="3" y="6"></rect><path d="m15 10 5-3v10l-5-3"></path></svg>';
  const KIND_TEAM = '<svg viewBox="0 0 24 24"><circle cx="8" cy="8" r="3"></circle><circle cx="16" cy="8" r="3"></circle><path d="M3 19c.7-3.2 2.5-5 5-5s4.3 1.8 5 5M11 19c.6-2.7 2.2-4.4 5-4.4 2.5 0 4.3 1.6 5 4.4"></path></svg>';
  function meetingTable(list) {
    return `<div class="meetings-list sv-meetings-list" role="table" aria-label="${T('الاجتماعات', 'Meetings')}">
      <div class="meeting-table-header" role="row"><span class="meeting-table-header__icon" role="columnheader"><span class="visually-hidden">${T('النوع', 'Type')}</span></span><span role="columnheader">${T('اسم الاجتماع', 'Meeting')}</span><span role="columnheader">${T('المشروع', 'Project')}</span><span role="columnheader">${T('التاريخ', 'Date')}</span><span role="columnheader">${T('الوقت', 'Time')}</span><span role="columnheader">${T('الإجراء', 'Action')}</span></div>
      ${list.map((m) => {
        const p = project(m.project) || { name: '', members: [], leader: null };
        const team = (m.people || []).length >= p.members.length + 1;
        const manage = m.canManage ? `<button aria-label="${T('تعديل', 'Edit')}" class="sv-icon-btn" data-edit-meeting="${esc(m.id)}" title="${T('تعديل', 'Edit')}" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z"></path></svg></button><button aria-label="${T('إلغاء الاجتماع', 'Cancel meeting')}" class="sv-icon-btn sv-icon-btn--danger" data-cancel-meeting="${esc(m.id)}" title="${T('إلغاء الاجتماع', 'Cancel meeting')}" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"></path></svg></button>` : '';
        const join = m.canJoin ? `<a class="meeting-action-button meeting-action-button--join" href="meeting-prejoin.html?id=${encodeURIComponent(m.id)}">${T('انضمام', 'Join')}</a>` : !m.isParticipant ? `<span class="sv-meeting-opens">${T('غير مدعو', 'Not invited')}</span>` : `<span class="app-chip app-chip--muted sv-meeting-opens" title="${T('يُفتح الانضمام قبل الموعد بنصف ساعة', 'Joining opens half an hour before the start')}">${m.opensAt ? T(`يُفتح ${UI.fmtTime(m.opensAt)}`, `Opens ${UI.fmtTime(m.opensAt)}`) : T('مجدول', 'Scheduled')}</span>`;
        const action = m.status === 'CANCELLED' ? `<span class="meeting-cancelled-text">${T('الاجتماع ملغي', 'Meeting cancelled')}</span>`
          : m.upcoming ? `${join}${manage}`
          : `<button class="meeting-action-button meeting-action-button--notes" data-notes="${esc(m.id)}" type="button">${T('عرض الملاحظات', 'View notes')}</button>`;
        return `<article class="meeting-list-card meeting-list-card--table${m.status === 'CANCELLED' ? ' is-cancelled' : ''}" role="row"><div class="meeting-list-card__kind" role="cell"><span class="meeting-kind-line"></span><span class="meeting-kind-icon" title="${team ? T('اجتماع الفريق', 'Team meeting') : T('اجتماع مرئي', 'Video meeting')}">${team ? KIND_TEAM : KIND_VIDEO}</span></div><div class="meeting-list-card__name" role="cell">${esc(L(m.title))}${m.agenda ? `<small>${esc(m.agenda)}</small>` : ''}</div><div class="meeting-list-card__supervisor" role="cell">${esc(L(p.name))}</div><div class="meeting-list-card__date" role="cell">${fmtDate(m.date)}</div><div class="meeting-list-card__time" role="cell">${fmtTime(m.time)} - ${fmtTime(addMinutes(m.time, m.duration))}</div><div class="meeting-list-card__action" role="cell">${action}</div></article>`;
      }).join('')}
    </div>`;
  }
  function bindMeetingActions(root, redraw) {
    qsa('[data-edit-meeting]', root).forEach((b) => b.addEventListener('click', () => openMeeting(db.meetings.find((m) => m.id === b.dataset.editMeeting), null, redraw)));
    qsa('[data-cancel-meeting]', root).forEach((b) => b.addEventListener('click', () => {
      const m = db.meetings.find((x) => x.id === b.dataset.cancelMeeting);
      confirmBox(T(`إلغاء "${m.title}"؟`, `Cancel "${m.title}"?`), T('سيصل إشعار بالإلغاء إلى المدعوين.', 'Invitees will be notified of the cancellation.'), T('إلغاء الاجتماع', 'Cancel meeting'), (reason) => {
        act(null, () => Api.post(`/meetings/${encodeURIComponent(m.id)}/cancel`, reason ? { reason } : {}), () => {
          redraw(); toast(T('أُلغي الاجتماع وأُبلغ الفريق.', 'Meeting cancelled and the team was notified.'));
        });
      }, true);
    }));
    qsa('[data-notes]', root).forEach((b) => b.addEventListener('click', () => openNotes(b.dataset.notes)));
  }
  // Meeting notes: GET / PUT /meetings/:id/notes (the supervisor's own notes; shared with the team, read-only for students)
  async function openNotes(id) {
    const m = db.meetings.find((x) => x.id === id);
    if (!m) return;
    const pr = project(m.project);
    const mins = Number(m.duration) || 0; const h = Math.floor(mins / 60); const r = mins % 60;
    const length = h ? T(`${h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : `${h} ساعات`}${r ? ` و${r} دقيقة` : ''}`, `${h} h${r ? ` ${r} min` : ''}`) : T(`${mins} دقيقة`, `${mins} min`);
    const past = !m.upcoming || m.status === 'COMPLETED';
    const people = (m.attendees || []).map((x) => `<li><span>${esc(person(x.id))}</span>${past && m.status !== 'CANCELLED' ? `<small class="${x.came ? 'is-came' : ''}">${x.came ? T('حضر', 'Attended') : T('لم يحضر', 'Did not attend')}</small>` : ''}</li>`).join('');
    const cancelled = m.status === 'CANCELLED';
    // same order as the students' panel: details, who was invited, the agenda, then the notes
    openDrawer(pr ? L(pr.name) : '', L(m.title), `<dl class="task-drawer__facts"><div><dt>${T('التاريخ', 'Date')}</dt><dd>${fmtDate(m.date)}</dd></div><div><dt>${T('الوقت', 'Time')}</dt><dd>${fmtTime(m.time)}</dd></div>${mins ? `<div><dt>${T('المدة', 'Length')}</dt><dd>${esc(length)}</dd></div>` : ''}</dl>
      <section class="task-drawer__block"><h3>${T('المدعوون', 'Invitees')}</h3>${people ? `<ul class="meeting-details__people">${people}</ul>` : '<p>—</p>'}</section>
      ${m.agenda ? `<section class="task-drawer__block"><h3>${T('جدول الأعمال', 'Agenda')}</h3>${(() => { const ps = m.agenda.split('\n').map((x) => x.trim()).filter(Boolean); return ps.length > 1 ? `<ul class="pts-view">${ps.map((x) => `<li dir="auto">${esc(x)}</li>`).join('')}</ul>` : `<p>${esc(m.agenda)}</p>`; })()}</section>` : ''}
      <section class="task-drawer__block"><h3>${T('ملاحظاتي على الاجتماع', 'My meeting notes')}</h3><p class="sv-muted sv-notes-hint">${T('تظهر ملاحظاتك لطلاب الفريق للقراءة فقط، وملاحظات الطلاب خاصة بهم.', 'The team students can read your notes (read-only); their own notes stay private.')}</p>
      <div id="svNotesSaved" hidden><ul class="task-cards"><li class="task-card"><div class="task-comment__meta"><b>${esc(UI.personName(S.user || {}))}</b><time id="svNotesSavedAt"></time></div><p id="svNotesSavedText" style="white-space:pre-line"></p></li></ul>${cancelled ? '' : `<button class="team-link sv-notes-edit" type="button" id="svNotesEdit">${T('تعديل الملاحظات', 'Edit the notes')}</button>`}</div>
      ${cancelled ? `<p id="svNotesText" style="white-space:pre-line">${T('جارٍ التحميل…', 'Loading…')}</p>` : `<form class="sv-inline-form sv-notes-form" id="svNotesForm"><label class="visually-hidden" for="svNotesInput">${T('ملاحظات الاجتماع', 'Meeting notes')}</label><textarea id="svNotesInput" maxlength="20000" rows="6" placeholder="${T('اكتب ملاحظاتك على الاجتماع…', 'Write your notes on the meeting…')}" disabled></textarea><small class="field-error" hidden>${T('اكتب الملاحظات أولًا', 'Write the notes first')}</small><div class="sv-notes-actions"><button class="sv-btn" type="submit">${T('حفظ', 'Save')}</button><button class="sv-btn sv-btn--ghost" data-notes-cancel type="button">${T('إلغاء', 'Cancel')}</button></div></form>`}
      <small class="sv-muted" id="svNotesMeta"></small></section>`);
    const form = qs('#svNotesForm'), input = qs('#svNotesInput'), text = qs('#svNotesText'), meta = qs('#svNotesMeta');
    let saved = ''; let savedAt = null;
    // QA 41: saved notes show as a bordered card (as the students see them); "edit" opens the box
    const showSaved = (on) => {
      const box = qs('#svNotesSaved'); if (!box) return;
      box.hidden = !on || !saved; if (form) form.hidden = on && !!saved;
      qs('#svNotesSavedText').textContent = saved; qs('#svNotesSavedAt').textContent = savedAt ? fmtDate(dayOf(savedAt)) : '';
      if (text && saved) text.hidden = true;
    };
    try {
      const n = await Api.get(`/meetings/${encodeURIComponent(id)}/notes`);
      saved = (n && n.exists && n.content) || ''; savedAt = n && n.exists ? n.updatedAt : null;
      if (text) text.textContent = saved || T('لم تُكتب ملاحظات.', 'No notes were written.');
      if (input) { input.value = saved; input.disabled = false; }
      meta.textContent = n && n.exists ? `${T('آخر تحديث', 'Last updated')}: ${fmtDate(dayOf(n.updatedAt))}` : '';
      showSaved(true);
    } catch (e) { if (text) text.textContent = Api.message(e); else meta.textContent = Api.message(e); }
    if (!form) return;
    qs('#svNotesEdit')?.addEventListener('click', () => { showSaved(false); qs('#svNotesSaved').hidden = true; form.hidden = false; input.focus(); });
    // "cancel" puts back what was saved
    qs('[data-notes-cancel]', form).addEventListener('click', () => { input.value = saved; input.classList.remove('is-invalid'); form.querySelector('.field-error').hidden = true; showSaved(true); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim(); const err = form.querySelector('.field-error');
      input.classList.toggle('is-invalid', !v); err.hidden = !!v;
      if (!v) { input.focus(); return; }
      act(form.querySelector('[type="submit"]'), () => Api.put(`/meetings/${encodeURIComponent(id)}/notes`, { content: v }), () => {
        saved = v; savedAt = new Date(); meta.textContent = `${T('آخر تحديث', 'Last updated')}: ${fmtDate(dayOf(new Date()))}`; showSaved(true);
        m.hasNotes = true; toast(T('حُفظت ملاحظات الاجتماع.', 'Meeting notes saved.'));
      });
    });
  }

  const mModal = qs('#svMeetingModal');
  function openMeeting(m, pid, redraw) {
    const editing = !!m;
    qs('#mHeading').textContent = editing ? T('تعديل الاجتماع', 'Edit meeting') : T('جدولة اجتماع', 'Schedule a meeting');
    qs('#mSubmit').textContent = editing ? T('حفظ التعديلات', 'Save changes') : T('جدولة الاجتماع', 'Schedule meeting');
    const projSel = qs('#mProject');
    projSel.innerHTML = db.projects.filter((p) => p.status !== 'COMPLETED' || (m && m.project === p.id)).map((p) => `<option value="${esc(p.id)}">${esc(L(p.name))}</option>`).join('');
    if (!projSel.options.length) { toast(T('لا توجد مشاريع نشطة تحت إشرافك.', 'There are no active projects under your supervision.'), 'error'); return; }
    projSel.value = m ? m.project : (pid && project(pid) ? pid : projSel.value);
    projSel.disabled = editing; // the project of a meeting cannot be changed
    const fillPeople = (checked) => {
      const p = project(projSel.value);
      const ids = p ? [p.leader, ...p.members].filter(Boolean) : [];
      qs('#mPeople').innerHTML = ids.length ? ids.map((k) => `<label class="sv-check"><input type="checkbox" value="${esc(k)}"${!checked || checked.includes(k) ? ' checked' : ''}/><span>${esc(person(k))}</span></label>`).join('') : `<small class="sv-muted">${T('لا يوجد أعضاء في الفريق بعد.', 'The team has no members yet.')}</small>`;
    };
    projSel.onchange = () => fillPeople(null);
    fillPeople(m ? m.people : null);
    qs('#mTitle').value = m ? m.title : '';
    // QA 52: the agenda as separate points
    if (window.TammhaPoints) TammhaPoints.mount(qs('#mAgenda'), { placeholder: T('اكتب نقطة من جدول الأعمال', 'Write an agenda point'), addLabel: T('إضافة نقطة', 'Add a point'), max: 10, maxLength: 190 });
    qs('#mAgenda').value = m ? m.agenda : '';
    qs('#mDuration').value = String(m ? m.duration : 60);
    const date = qs('#mDate'), time = qs('#mTime');
    date.dataset.iso = m ? m.date : ''; date.value = m ? fmtDate(m.date) : '';
    time.dataset.time = m ? m.time : ''; time.value = m ? fmtTime(m.time) : '';
    qsa('.is-invalid', mModal).forEach((el) => el.classList.remove('is-invalid'));
    qsa('.field-error', mModal).forEach((el) => { el.hidden = true; });
    const formErr = qs('#mFormError'); if (formErr) formErr.textContent = '';
    mModal.hidden = false; qs('#mTitle').focus();
    mModal.onSave = () => {
      const title = qs('#mTitle').value.trim(); const iso = date.dataset.iso || ''; const hm = time.dataset.time || '';
      const people = qsa('#mPeople input:checked').map((c) => c.value);
      const checks = [[qs('#mTitle'), !!title, '#mTitleError'], [date, !!iso, '#mDateError'], [time, !!hm, '#mTimeError']];
      checks.forEach(([el, ok, err]) => { el.classList.toggle('is-invalid', !ok); qs(err).hidden = ok; });
      const peopleOk = people.length > 0; qs('#mPeopleError').hidden = peopleOk;
      if (checks.some((c) => !c[1]) || !peopleOk) return;
      const when = new Date(`${iso}T${hm}:00`);
      if (!editing && when.getTime() < Date.now()) { time.classList.add('is-invalid'); const te = qs('#mTimeError'); te.textContent = T('اختر وقتًا لم يمضِ بعد', 'Choose a time that has not passed'); te.hidden = false; return; }
      const agendaText = qs('#mAgenda').value.trim();
      // the supervisor stays a participant (the server always keeps the organiser only)
      const body = { title, description: agendaText || (editing ? '' : undefined), durationMinutes: Number(qs('#mDuration').value), participantIds: [...new Set([ME.id, ...people])] };
      if (!editing || new Date(m.scheduledAt).getTime() !== when.getTime()) body.scheduledAt = when.toISOString();
      const submit = qs('#mSubmit');
      UI.busy(submit, async () => {
        try {
          if (editing) await Api.patch(`/meetings/${encodeURIComponent(m.id)}`, body);
          else await Api.post('/meetings', { projectId: projSel.value, ...body });
        } catch (e) {
          const msg = Api.message(e);
          if (formErr) formErr.textContent = msg; else toast(msg, 'error');
          return;
        }
        mModal.hidden = true;
        try { await load(); } catch (e) { /* the list keeps the old copy */ }
        renderShell(); redraw && redraw();
        toast(editing ? T('حُدّث الاجتماع وأُبلغ المدعوون.', 'Meeting updated and invitees were notified.') : T('جُدول الاجتماع وأُرسلت الدعوات.', 'Meeting scheduled and invitations were sent.'));
      });
    };
  }
  if (mModal) {
    const close = () => { mModal.hidden = true; };
    qsa('[data-close-meeting]').forEach((b) => b.addEventListener('click', close));
    mModal.addEventListener('click', (e) => { if (e.target === mModal) close(); });
    qs('#mForm').addEventListener('submit', (e) => { e.preventDefault(); mModal.onSave && mModal.onSave(); });
  }

  function renderMeetings() {
    let tab = 'all';
    const tabs = qsa('[data-meet-tab]');
    const draw = () => {
      const groups = {
        upcoming: db.meetings.filter((m) => m.upcoming && project(m.project)).sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt))),
        previous: db.meetings.filter((m) => m.status !== 'CANCELLED' && !m.upcoming && project(m.project)).sort((a, b) => String(b.scheduledAt).localeCompare(String(a.scheduledAt))),
        cancelled: db.meetings.filter((m) => m.status === 'CANCELLED' && project(m.project))
      };
      // all: upcoming first (soonest first), then the earlier ones (latest first), cancelled last
      groups.all = [...groups.upcoming, ...groups.previous, ...groups.cancelled];
      tabs.forEach((t) => { const on = t.dataset.meetTab === tab; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on)); });
      const list = groups[tab];
      const head = qs('#svMeetingsHeading'); if (head) head.textContent = { all: T('الاجتماعات', 'Meetings'), upcoming: T('الاجتماعات القادمة', 'Upcoming meetings'), previous: T('الاجتماعات السابقة', 'Previous meetings'), cancelled: T('الاجتماعات الملغاة', 'Cancelled meetings') }[tab];
      const lead = qs('#svMeetingsLead'); if (lead) lead.textContent = { all: T('مواعيد اجتماعات المشاريع التي تشرف عليها، والانضمام إليها في وقتها.', 'The meetings of the projects you supervise, and joining them on time.'), upcoming: T('الاجتماعات المجدولة القادمة مع فرق مشاريعك.', 'Your scheduled meetings with your project teams.'), previous: T('الاجتماعات التي انتهت، وملاحظاتك عليها.', 'Meetings that have ended, with your notes.'), cancelled: T('الاجتماعات التي أُلغيت.', 'Meetings that were cancelled.') }[tab];
      qs('#svMeetingsTable').innerHTML = list.length ? meetingTable(list) : empty(tab === 'upcoming' ? T('لا توجد اجتماعات قادمة', 'No upcoming meetings') : T('لا توجد اجتماعات هنا', 'No meetings here'), T('تظهر هنا اجتماعاتك مع الفرق عند جدولتها أو عند دعوتك إليها.', 'Your meetings with the teams appear here when scheduled or when you are invited.'));
      bindMeetingActions(qs('#svMeetingsTable'), draw);
    };
    tabs.forEach((t) => t.addEventListener('click', () => { tab = t.dataset.meetTab; draw(); }));
    qs('#svNewMeeting').addEventListener('click', () => openMeeting(null, null, () => { draw(); }));
    draw();
    if (params.get('new')) openMeeting(null, params.get('new'), () => { tab = 'upcoming'; draw(); });
    if (params.get('ended')) {
      const ended = db.meetings.find((m) => m.id === params.get('ended'));
      history.replaceState(null, '', location.pathname);
      if (ended) { toast(T(`غادرت اجتماع "${ended.title}". يمكنك تدوين الملاحظات الآن.`, `You left "${ended.title}". You can write the notes now.`)); openNotes(ended.id); }
    }
  }

  // ----- Notifications -----
  function renderNotifications() {
    let filter = 'all';
    const TYPE_ICON = { request: 'request', file: 'file', deadline: 'clock', feedback: 'note', task: 'task', meeting: 'meet', project: 'flag' };
    const target = (n) => {
      const d = n.data || {}; const pq = d.projectId ? `p=${encodeURIComponent(d.projectId)}` : '';
      if (n.rawType === 'SUPERVISION_REQUESTED') return 'supervisor-projects.html?view=requests';
      if (d.documentId) return `supervisor-reviews.html?file=${encodeURIComponent(d.documentId)}`;
      if (d.meetingId) return 'supervisor-meetings.html';
      if (d.taskId && pq) return `supervisor-project.html?${pq}&tab=tasks`;
      if (pq && project(d.projectId)) return `supervisor-project.html?${pq}`;
      return '#';
    };
    const groups = { all: () => true, unread: (n) => !n.read, request: (n) => n.type === 'request', file: (n) => n.type === 'file', meeting: (n) => n.type === 'meeting' };
    const tabs = qsa('[data-notif]');
    const draw = () => {
      tabs.forEach((t) => { const on = t.dataset.notif === filter; t.classList.toggle('is-active', on); t.setAttribute('aria-selected', String(on)); t.querySelector('[data-count]').textContent = db.notifications.filter(groups[t.dataset.notif]).length; });
      const list = db.notifications.filter(groups[filter]).sort((a, b) => String(b.at).localeCompare(String(a.at)));
      qs('#svNotifList').innerHTML = list.length ? `<ul class="sv-notifs">${list.map((n) => `<li class="${n.read ? '' : 'is-unread'}"><a data-notif-id="${esc(n.id)}" href="${esc(target(n))}"><span class="sv-agenda__icon">${ICONS[TYPE_ICON[n.type]] || ICONS.flag}</span><span class="sv-list__main"><strong>${esc(n.title)}</strong>${n.text ? `<span class="sv-notif__text">${esc(n.text)}</span>` : ''}<small>${n.project && project(n.project) ? `${esc(L(project(n.project).name))} · ` : ''}${relDay(n.date)} · ${fmtTime(n.time)}</small></span>${n.read ? '' : `<span class="visually-hidden">${T('غير مقروء', 'Unread')}</span>`}</a></li>`).join('')}</ul>` : empty(T('لا توجد إشعارات هنا', 'No notifications here'));
      qsa('[data-notif-id]').forEach((a) => a.addEventListener('click', async (e) => {
        const n = db.notifications.find((x) => x.id === a.dataset.notifId);
        if (!n || n.read) return;
        e.preventDefault();
        try { await Api.patch(`/notifications/${encodeURIComponent(n.id)}/read`, {}); } catch (err) { /* opening still works */ }
        n.read = true; db.unread = Math.max(0, db.unread - 1);
        if (a.getAttribute('href') !== '#') location.href = a.href; else { renderShell(); draw(); }
      }));
      qs('#svMarkAll').disabled = !db.notifications.some((n) => !n.read);
    };
    tabs.forEach((t) => t.addEventListener('click', () => { filter = t.dataset.notif; draw(); }));
    qs('#svMarkAll').addEventListener('click', () => act(qs('#svMarkAll'), () => Api.patch('/notifications/read-all', {}), draw));
    draw();
  }

  // ----- AI assistant (supervisor scope: guidance only; no task actions) -----
  function renderAssistant() {
    const sel = qs('#svAiProject');
    // never an empty box: "Choose the project" until one is chosen
    sel.innerHTML = `<option value="" disabled selected>${esc(T('اختر المشروع', 'Choose the project'))}</option>` + db.projects.map((p) => `<option value="${esc(p.id)}">${esc(L(p.name))}</option>`).join('');
    if (project(params.get('p'))) sel.value = params.get('p');
    const thread = qs('#svAiThread');
    if (!db.projects.length) {
      thread.innerHTML = empty(T('لا توجد مشاريع تحت إشرافك بعد', 'No projects under your supervision yet'), T('يعمل المساعد على مشاريعك المعتمدة فقط.', 'The assistant works only on projects you supervise.'));
      qsa('#svAiForm input, #svAiForm textarea, #svAiForm button, #svAiProject').forEach((el) => { el.disabled = true; });
      return;
    }
    // The assistant's role for the supervisor: a clear summary of the project. The AI summarises
    // the idea and where the team is; the facts (completion, team members, completed, remaining
    // and overdue tasks) are added from the project records themselves, so they are always exact
    // (team names are never sent to the AI).
    const PROMPTS = [
      ['summary', ['لخّص المشروع', 'Summarize the project'], ['لخّص فكرة المشروع باختصار، ثم وضّح أين وصل الفريق والمرحلة الحالية.', 'Briefly summarise the project idea, then say where the team is and the current stage.']],
      ['progress', ['أين وصل الفريق؟', 'Where is the team now?'], ['أين وصل الفريق في المشروع، وما المرحلة الحالية وما المتبقي فيها؟', 'Where is the team in the project, what is the current stage and what is left in it?']],
      ['tasks', ['المهام المكتملة والمتبقية والمتأخرة', 'Completed, remaining and overdue tasks'], ['لخّص حالة المهام: المكتملة والمتبقية والمتأخرة، وما أهم ما يحتاج متابعة.', 'Summarise the tasks: completed, remaining and overdue, and what most needs follow-up.']],
      ['handbook', ['هل يغطي المشروع متطلبات الدليل؟', 'Does the project cover the handbook requirements?']]
    ];
    const factsBlock = (pid) => {
      const p = project(pid); if (!p) return '';
      const live = p.tasks.filter((t) => t.status !== 'CANCELLED');
      const done = live.filter((t) => t.status === 'COMPLETED');
      const late = overdueTasks(p);
      const left = live.filter((t) => t.status !== 'COMPLETED' && !late.includes(t));
      const current = p.stages.find((x) => x.status === 'IN_PROGRESS') || p.stages.find((x) => x.status !== 'COMPLETED' && x.status !== 'CANCELLED');
      const names = (arr) => arr.slice(0, 6).map((t) => `<li>${esc(L(t.title))}${t.due ? ` <small>(${fmtShort(t.due)})</small>` : ''}</li>`).join('') + (arr.length > 6 ? `<li>${T(`و${arr.length - 6} غيرها`, `and ${arr.length - 6} more`)}</li>` : '');
      const team = [p.leader, ...p.members].filter(Boolean).map((k, i) => `${esc(person(k))}${i === 0 ? ` (${T('قائد الفريق', 'Team Leader')})` : ''}`).join('، ');
      return `<div class="sv-ai-facts"><p><b>${T('بيانات المشروع', 'Project facts')}</b></p><ul>
        <li><b>${T('نسبة الإنجاز', 'Completion')}:</b> ${p.progress}%</li>
        <li><b>${T('المرحلة الحالية', 'Current stage')}:</b> ${esc(current ? L(current.milestone) : T('لا توجد مرحلة جارية', 'No stage in progress'))}</li>
        <li><b>${T('أعضاء الفريق', 'Team members')}:</b> ${team || '—'}</li></ul>
        <p><b>${T('المهام المكتملة', 'Completed tasks')} (${done.length})</b></p>${done.length ? `<ul>${names(done)}</ul>` : `<p class="sv-muted">${T('لا توجد.', 'None.')}</p>`}
        <p><b>${T('المهام المتبقية', 'Remaining tasks')} (${left.length})</b></p>${left.length ? `<ul>${names(left)}</ul>` : `<p class="sv-muted">${T('لا توجد.', 'None.')}</p>`}
        <p><b>${T('المهام المتأخرة', 'Overdue tasks')} (${late.length})</b></p>${late.length ? `<ul>${names(late)}</ul>` : `<p class="sv-muted">${T('لا توجد.', 'None.')}</p>`}</div>`;
    };
    // No task-suggestion prompt: supervisors follow the project; creating and assigning tasks
    // belongs to the team (the backend also refuses TASK_BREAKDOWN for supervisors).
    qs('#svAiPrompts').innerHTML = PROMPTS.map(([k, t]) => `<button class="sv-chip" data-ai="${k}" type="button">${esc(L(t))}</button>`).join('');
    const say = (who, html) => {
      thread.insertAdjacentHTML('beforeend', `<div class="sv-msg sv-msg--${who}">${html}</div>`);
      // answers can be in either language: each line takes its own direction
      thread.lastElementChild.querySelectorAll('p, li, span.hb-quote').forEach((el) => el.setAttribute('dir', 'auto'));
      thread.scrollTop = thread.scrollHeight;
    };
    // Real answers from POST /ai-support/requests (PROJECT_QUESTION), built by the server from the
    // project records and the handbook. Supervisor answers never carry task suggestions, and nothing
    // here creates, assigns or changes anything: the answer is advice only.
    // QA 47: replies that are not an answer get their own card (out of scope / no info / missing data)
    const NOTE_ICONS = {
      OUT_OF_SCOPE: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
      NO_INFO: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/></svg>',
      INSUFFICIENT_DATA: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/></svg>'
    };
    // what is missing, from the project records themselves (the model's list is the fallback)
    const gapsOf = (pid) => {
      const p = project(pid); if (!p) return [];
      const out = [];
      if (!p.desc || String(L(p.desc)).trim().length < 30) out.push(T('نبذة واضحة عن فكرة المشروع', 'A clear overview of the project idea'));
      if (!(p.goals || []).length) out.push(T('أهداف المشروع', 'The project objectives'));
      if (!(p.stages || []).length) out.push(T('مراحل المشروع', 'The project stages'));
      if (!(p.tasks || []).length) out.push(T('مهام مسجّلة', 'Recorded tasks'));
      return out;
    };
    const noteCard = (g, pid) => {
      const type = g.replyType;
      if (type === 'OUT_OF_SCOPE') {
        return `<div class="ai-note ai-note--out"><span class="ai-note__icon">${NOTE_ICONS.OUT_OF_SCOPE}</span><div><b>${T('هذا السؤال خارج نطاق المساعد', 'This question is outside what the assistant covers')}</b><p>${T('أساعدك فقط فيما يخص المشاريع التي تشرف عليها: ملخص المشروع، وسير المراحل والمهام، والتوافق مع الدليل.', 'I can only help with the projects you supervise: the project summary, how the stages and tasks are going, and how it fits the handbook.')}</p><div class="ai-note__chips">${PROMPTS.filter(([k]) => k !== 'progress').map(([k, t]) => `<button class="ai-note__chip" data-ai-again="${k}" type="button">${esc(L(t))}</button>`).join('')}</div></div></div>`;
      }
      if (type === 'NO_INFO') {
        return `<div class="ai-note ai-note--unknown"><span class="ai-note__icon">${NOTE_ICONS.NO_INFO}</span><div><b>${T('لا تتوفر لدي معلومات عن هذا', 'I have no information about this')}</b><p>${T('إجابتي مبنية على بيانات المشروع ودليل الجامعة فقط، ولا يوجد فيهما ما يجيب عن سؤالك. يمكنك سؤالي عن المشروع أو عن متطلبات الدليل.', 'My answers come only from the project data and the university handbook, and neither holds the answer to this. You can ask me about the project or the handbook requirements.')}</p></div></div>`;
      }
      if (type === 'INSUFFICIENT_DATA') {
        const gaps = gapsOf(pid); const items = gaps.length ? gaps : (g.missingInfo || []);
        return `<div class="ai-note ai-note--missing"><span class="ai-note__icon">${NOTE_ICONS.INSUFFICIENT_DATA}</span><div><b>${T('البيانات غير كافية للإجابة', 'Not enough project data to answer')}</b><p>${T('لا تكفي المعلومات المسجّلة حاليًا لتقديم إجابة دقيقة.', 'The information recorded so far is not enough for an accurate answer.')}${items.length ? ` ${T('ينقص المشروع:', 'The project is missing:')}` : ''}</p>${items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}<p>${T('سيتمكن المساعد من الإجابة بعد أن يضيف الفريق هذه البيانات.', 'The assistant can answer once the team adds this data.')}</p></div></div>`;
      }
      return '';
    };
    const render = (r) => {
      const g = r.guidance || {};
      const note = noteCard(g, sel.value);
      if (note) return note;
      const list = (arr, fn) => (arr && arr.length ? `<ul>${arr.map((x) => `<li>${fn(x)}</li>`).join('')}</ul>` : '');
      let html = '';
      // a summary only: the answer (and its short summary); no recommendations or meeting points
      if (g.answer) html += `<p>${esc(g.answer)}</p>`;
      if (g.summary && g.summary !== g.answer) html += `<p>${esc(g.summary)}</p>`;
      if ((g.handbookReferences || []).length) html += `<p><b>${T('من دليل المشروع', 'From the project handbook')}</b></p>` + list(g.handbookReferences, (x) => `${x.page ? `${T('صفحة', 'Page')} ${esc(x.page)}: ` : ''}<span class="hb-quote">${esc(x.quote)}</span>`);
      if (!html) html = `<p>${T('لم يُرجع المساعد إجابة يمكن عرضها. أعد صياغة السؤال.', 'The assistant returned no answer that can be shown. Rephrase the question.')}</p>`;
      return html + `<p class="sv-muted"><small>${T('إجابة إرشادية من الذكاء الاصطناعي، لا تغيّر أي بيانات ولا تُعد تقييمًا. تحقّق من القرارات المهمة مع الدليل.', 'AI guidance only: it changes no data and is not an evaluation. Check important decisions against the handbook.')}</small></p>`;
    };
    let busy = false;
    const ask = async (text, question, withFacts) => {
      if (busy) return; busy = true;
      say('me', `<p>${esc(text)}</p>`);
      const typing = document.createElement('div'); typing.className = 'sv-msg sv-msg--ai sv-msg--typing'; typing.innerHTML = '<span></span><span></span><span></span>'; thread.append(typing); thread.scrollTop = thread.scrollHeight;
      const send = qs('#svAiForm [type="submit"]'); if (send) send.disabled = true;
      try {
        const r = await Api.post('/ai-support/requests', { projectId: sel.value, kind: 'PROJECT_QUESTION', question: question || text, language: lang }, { timeout: Math.max(Api.aiTimeout || 0, 150000) });
        typing.remove();
        if (r.status && r.status !== 'COMPLETED') say('ai', `<p class="sv-late">${esc(Api.message({ code: r.errorCode || 'AI_PROVIDER_UNAVAILABLE' }))}</p>`);
        else say('ai', render(r).replace('<p class="sv-muted"><small>', `${withFacts && !(r.guidance && r.guidance.replyType && r.guidance.replyType !== 'ANSWER') ? factsBlock(sel.value) : ''}<p class="sv-muted"><small>`));
      } catch (e) {
        typing.remove(); say('ai', `<p class="sv-late">${esc(Api.message(e))}</p>`);
      } finally { busy = false; if (send) send.disabled = false; }
    };
    const lock = (on) => qsa('#svAiForm input, #svAiForm textarea, #svAiForm button, #svAiPrompts button').forEach((el) => { el.disabled = on; });
    const greet = () => {
      // QA 42: before a project is chosen, the assistant greets the supervisor in its own message
      if (!sel.value) { lock(true); thread.innerHTML = ''; say('ai', `<p>${T('مرحبًا بك، أنا المساعد الذكي في منصة تممها. أساعدك في متابعة المشاريع التي تشرف عليها، من خلال تلخيص المشروع، ومتابعة سير المراحل والمهام، وقياس مدى توافق المشروع مع متطلبات الدليل.', 'Welcome, I am the smart assistant of the Tammha platform. I help you follow the projects you supervise: a summary of the project, how its stages and tasks are going, and how well it meets the handbook requirements.')}</p><p>${T('للبدء، يُرجى اختيار المشروع من القائمة الجانبية.', 'To begin, please choose the project from the side list.')}</p>`); return; }
      lock(false); thread.innerHTML = ''; say('ai', (() => { const n = esc(L(project(sel.value).name)); const me = esc(UI.personName(S.user || {})); return `<p>${T(`أهلًا ${me}، أنا المساعد الذكي في تممها.<br>أنت الآن في مشروع «${n}».<br>أقدر ألخّص لك المشروع، وأوضح أين وصل الفريق، والمهام المكتملة والمتبقية والمتأخرة، ومدى تغطية المشروع لمتطلبات الدليل. اختر سؤالًا جاهزًا أو اكتب سؤالك.`, `Hello ${me}, I am the Tammha smart assistant.<br>You are now in the project "${n}".<br>I can summarise the project, show where the team is, the completed, remaining and overdue tasks, and how well the project covers the handbook requirements. Choose a suggested question or type your own.`)}</p>`; })()); };
    thread.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ai-again]'); if (!b || busy) return;
      const pr = PROMPTS.find(([k]) => k === b.dataset.aiAgain);
      if (pr) ask(L(pr[1]), pr[2] ? L(pr[2]) : '', pr[0] !== 'handbook');
    });
    qsa('[data-ai]').forEach((b) => b.addEventListener('click', () => {
      const pr = PROMPTS.find(([k]) => k === b.dataset.ai);
      ask(b.textContent, pr && pr[2] ? L(pr[2]) : '', b.dataset.ai !== 'handbook');
    }));
    sel.addEventListener('change', greet);
    qs('#svAiForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = qs('#svAiInput'); const text = input.value.trim(); if (!text) return;
      if (text.length < 2) return;
      input.value = ''; ask(text);
    });
    greet();
  }

  // ----- Settings -----
  function renderSettings() {
    const u = S.user || {};
    qs('#sFirst').value = u.firstName || ''; qs('#sLast').value = u.lastName || ''; qs('#sEmail').value = u.email || '';
    qsa('.language-option').forEach((b) => b.addEventListener('click', () => {
      const next = b.dataset.language === 'en' ? 'en' : 'ar';
      if (next === lang) return;
      try { localStorage.setItem(LANG_KEY, next); } catch (e) { /* storage unavailable */ }
      location.reload();
    }));
    qs('#sProfileForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const first = qs('#sFirst').value.trim(); const err = qs('#sProfileError'); err.textContent = '';
      if (!first) { err.textContent = T('الاسم الأول مطلوب.', 'The first name is required.'); qs('#sFirst').focus(); return; }
      UI.busy(e.submitter || qs('#sProfileForm [type="submit"]'), async () => {
        try {
          const nu = await Api.patch('/users/me', { firstName: first, lastName: qs('#sLast').value.trim() || undefined });
          Api.saveUser(Object.assign({}, S.user, nu)); ME.name = UI.personName(nu); renderShell();
          toast(T('حُفظت التغييرات.', 'Changes saved.'));
        } catch (er) { err.textContent = Api.message(er); }
      });
    });
    // change password and delete account: account-security.js
  }

  // ---------- Boot ----------
  translateStatic();
  const PAGES = { dashboard: renderDashboard, projects: renderProjects, project: renderProject, reviews: renderReviews, meetings: renderMeetings, notifications: renderNotifications, assistant: renderAssistant, settings: renderSettings };
  S.ready.then(async (u) => {
    if (!u) return;
    ME.id = u.id; ME.name = UI.personName(u); remember(u);
    renderShell();
    if (page === 'settings') { renderSettings(); }
    // a saved copy (from another supervisor page in this tab) shows at once; the data is then
    // refreshed in the background and the page redrawn when nothing is open on it
    if (page !== 'settings' && readCopy()) {
      renderShell(); (PAGES[page] || (() => {}))();
      const before = JSON.stringify(db);
      background = true;
      try { await load(); } catch (e) { background = false; return; }
      background = false;
      if (JSON.stringify(db) === before) return;
      renderShell();
      // the dashboard is redrawn with the fresh data; other pages use it from the next visit or action
      const busy = [...document.querySelectorAll('#svDrawer, .meeting-modal')].some((n) => !n.hidden);
      if (page === 'dashboard' && !busy) renderDashboard();
      return;
    }
    // the page-wide loading screen (session.js) covers this first load: no second loader
    try { await load(); } catch (e) {
      const host = qs('main') || document.body;
      const box = document.createElement('div'); box.className = 'app-banner app-banner--error'; box.setAttribute('role', 'alert');
      box.innerHTML = `${esc(Api.message(e))} <button class="app-state__action" type="button">${T('إعادة المحاولة', 'Try again')}</button>`;
      box.querySelector('button').addEventListener('click', () => location.reload());
      host.prepend(box);
      return;
    }
    renderShell();
    if (page !== 'settings') (PAGES[page] || (() => {}))();
  });
})();
