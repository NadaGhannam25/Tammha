// ===== Tasks page (tasks.html) — connected to the API =====
// Compact task rows; "عرض" opens a details panel. Everything comes from the backend:
//   GET    /tasks?projectId=…            tasks of the selected project (all pages)
//   PATCH  /tasks/:id                    status (assignee only, QA 61); the leader edits owner / date / stage
//   POST   /tasks                        new task (Team Leader)          DELETE /tasks/:id (Team Leader)
//   GET/POST /tasks/:id/comments, PATCH/DELETE /tasks/:id/comments/:commentId
//   GET    /tasks/:id/feedback           written supervisor feedback (read-only here)
//   GET/POST /tasks/:id/attachments, DELETE /tasks/:id/attachments/:id  project files linked to the task
//          (Team Leader or the task's owner link them; everyone in the project opens them)
// The rules shown here (allowed status changes, who may change what) mirror the backend, which
// checks them again: an error from the server is shown and nothing is changed locally.
(function () {
  'use strict';
  const body = document.getElementById('tasksBody');
  if (!body) return;
  const Api = window.TammhaApi; const UI = window.TammhaUI; const S = window.TammhaSession; const D = window.TammhaDomain;
  const { T, L, esc } = UI;
  const $ = (id) => document.getElementById(id);

  let w = null; let isLeader = false; let me = null; let members = []; let stages = [];
  let tasks = [];
  const todayIso = UI.isoDay(new Date());
  const label = (code) => L((D.TASK_STATUSES[code] || D.TASK_STATUSES.TODO).label);
  const isOverdue = (t) => D.isOverdue(t.status, t.due, todayIso);
  const pill = (code) => `<span class="task-status task-status--${(D.TASK_STATUSES[code] || D.TASK_STATUSES.TODO).cls}">${esc(label(code))}</span>`;
  const late = `<span class="task-status task-status--overdue">${esc(T('متأخرة', 'Overdue'))}</span>`;
  const pillFor = (t) => (isOverdue(t) ? late : pill(t.status));
  const drawerPill = (t) => `${pill(t.status)}${isOverdue(t) ? ` ${late}` : ''}`;
  const FILTERS = {
    all: () => true,
    open: (t) => D.isOpenTask(t.status) && t.status !== 'IN_REVIEW',
    IN_REVIEW: (t) => t.status === 'IN_REVIEW',
    COMPLETED: (t) => t.status === 'COMPLETED',
    overdue: isOverdue
  };
  const toView = (t) => ({
    id: t.id, name: t.title, description: t.description || '', status: t.status, priority: t.priority,
    due: t.dueDate ? UI.isoDay(t.dueDate) : '', assigneeId: t.assignedStudentId || null,
    assignee: t.assignedStudent ? UI.personName(t.assignedStudent) : T('لم يُحدَّد', 'Not assigned'),
    stageId: t.milestone?.id || null, stage: t.milestone?.title || '', source: t.source
  });

  let filter = 'all';
  let query = '';
  let stageFilter = ''; // '' = every stage, 'none' = tasks without a stage, else a stage id
  const inStage = (task) => !stageFilter || (stageFilter === 'none' ? !task.stageId : task.stageId === stageFilter);
  function render() {
    const visible = tasks.filter((task) => (FILTERS[filter] || FILTERS.all)(task) && inStage(task) && (!query || `${task.name} ${task.description} ${task.assignee} ${task.stage}`.toLowerCase().includes(query)));
    body.innerHTML = visible.map((task) => `
      <div class="tasks-row" role="row">
        <div class="tasks-row__main" role="cell"><strong><bdi>${esc(task.name)}</bdi></strong></div>
        <span class="tasks-row__stage" role="cell">${esc(task.stage || '—')}</span>
        <span role="cell">${esc(task.assignee)}</span>
        <span role="cell">${pillFor(task)}</span>
        <span class="${isOverdue(task) ? 'tasks-row__due--late' : ''}" role="cell">${esc(task.due ? UI.fmtDate(task.due) : '—')}</span>
        <span role="cell"><button class="tasks-row__open" data-task-open="${esc(task.id)}" type="button">${esc(T('عرض', 'View'))}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M15 5 8 12l7 7"></path></svg></button></span>
      </div>`).join('');
    body.closest('.tasks-table')?.classList.toggle('is-empty', visible.length === 0);
    $('tasksEmpty').hidden = visible.length !== 0;
    const [et, ex] = tasks.length
      ? [T('لا توجد مهام في هذا القسم حتى الآن', 'No tasks in this section yet'), T('تُعرض المهام في هذا القسم عند توفرها.', 'Tasks are shown in this section when there are any.')]
      : [T('لا توجد مهام حتى الآن', 'No tasks yet'), T('تُعرض مهام المشروع هنا عند إضافتها.', 'The project tasks are shown here once they are added.')];
    $('tasksEmpty').innerHTML = `<img class="app-state__img" src="assets/empty-tasks.webp" alt="" aria-hidden="true"><strong>${esc(et)}</strong><p>${esc(ex)}</p>`;
    document.querySelectorAll('[data-count]').forEach((el) => { el.textContent = tasks.filter((t) => inStage(t) && (FILTERS[el.dataset.count] || FILTERS.all)(t)).length; });
  }
  // stage filter: every stage of the project, in order, plus "without a stage" when such tasks exist
  function fillStageFilter() {
    const sel = $('tasksStageFilter'); if (!sel) return;
    const keep = stageFilter;
    const none = tasks.some((t) => !t.stageId);
    sel.innerHTML = `<option value="">${esc(T('كل المراحل', 'All stages'))}</option>` + stages.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('')
      + (none ? `<option value="none">${esc(T('بدون مرحلة', 'No stage'))}</option>` : '');
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : '';
    stageFilter = sel.value;
    sel.closest('.tasks-stage-filter').hidden = !stages.length;
  }
  $('tasksStageFilter')?.addEventListener('change', (event) => { stageFilter = event.target.value; render(); });

  async function loadTasks() {
    UI.state(body, 'loading');
    $('tasksEmpty').hidden = true;
    try {
      const all = []; let page = 1; let pages = 1;
      do {
        const r = await Api.get('/tasks', { query: { projectId: w.id, limit: 100, page, sortBy: 'dueDate', sortOrder: 'asc' } });
        all.push(...(r.items || [])); pages = r.meta?.totalPages || 1; page += 1;
      } while (page <= pages && page < 20);
      tasks = all.map(toView);
      render();
    } catch (e) { UI.state(body, 'error', { error: e, retry: loadTasks }); }
  }

  document.querySelectorAll('[data-task-filter]').forEach((button) => button.addEventListener('click', () => {
    filter = button.dataset.taskFilter;
    document.querySelectorAll('[data-task-filter]').forEach((b) => { const active = b === button; b.classList.toggle('is-active', active); b.setAttribute('aria-selected', String(active)); });
    render();
  }));
  $('tasksSearch')?.addEventListener('input', (event) => { query = event.target.value.trim().toLowerCase(); render(); });

  // ----- Details panel -----
  // One panel per task: facts at the top, then the edit fields, the attachments, the supervisor's
  // notes and the comments. Every change (status, date, owner, stage, attachments) is kept in the
  // panel and saved together with "حفظ التغييرات" at the end; "تم تنفيذ المهمة" completes the task.
  const drawer = $('taskDrawer'); const statusSelect = $('taskStatusSelect');
  const commentForm = $('taskCommentForm'); const commentText = $('taskCommentText'); const commentError = $('taskCommentError');
  let current = null; let comments = []; let editing = null;
  let attached = []; let pendingDocs = []; let pendingFiles = []; let removed = new Set();
  const canEditTask = (task) => isLeader || task.assigneeId === me.id;
  const PRIORITY_LABEL = (code) => (D.PRIORITIES[code] ? L(D.PRIORITIES[code]) : '—');
  const daysWord = (n) => T(n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يومًا`, n === 1 ? '1 day' : `${n} days`);
  function deadline(task) {
    if (!task.due || D.CLOSED_TASK_STATUSES?.includes?.(task.status) || ['COMPLETED', 'CANCELLED'].includes(task.status)) return '<span class="task-deadline">—</span>';
    const diff = Math.round((new Date(`${task.due}T00:00:00`) - new Date(`${todayIso}T00:00:00`)) / 86400000);
    if (diff < 0) return `<span class="task-deadline is-late">${esc(T(`متأخرة ${diff === -2 ? 'يومين' : daysWord(-diff)}`, `${daysWord(-diff)} late`))}</span>`;
    if (diff === 0) return `<span class="task-deadline is-today">${esc(T('التسليم اليوم', 'Due today'))}</span>`;
    return `<span class="task-deadline is-ok">${esc(T(`باقي ${daysWord(diff)}`, `${daysWord(diff)} left`))}</span>`;
  }

  function renderStatus(task) {
    $('taskDrawerStatus').innerHTML = pill(task.status);
    $('taskDrawerDeadline').innerHTML = deadline(task);
    const canChange = !!task.assigneeId && task.assigneeId === me.id; // QA 61: only the assignee changes the status
    const options = canChange ? D.nextTaskStatuses(task.status, isLeader) : [];
    statusSelect.innerHTML = `<option value="">${esc(label(task.status))}</option>` + options.map((code) => `<option value="${code}">${esc(label(code))}</option>`).join('');
    $('taskStatusWrap').hidden = options.length === 0;
    $('taskComplete').hidden = !options.includes('COMPLETED');
  }
  function renderEditFields(task) {
    document.querySelectorAll('[data-leader-field]').forEach((el) => { el.hidden = !isLeader; });
    $('taskEditBlock').hidden = !canEditTask(task) || (!isLeader && $('taskStatusWrap').hidden);
    $('taskFooter').hidden = !canEditTask(task) && $('taskComplete').hidden;
    $('taskSaveRow').hidden = !canEditTask(task);
    $('taskDelete').hidden = !isLeader;
    $('taskEditDue').classList.remove('is-invalid'); $('taskEditDueError').hidden = true;
    if (!isLeader) return;
    $('taskEditAssignee').innerHTML = `<option value="">${esc(T('غير مُسنَدة', 'Unassigned'))}</option>` + members.map((m) => `<option value="${esc(m.userId)}"${m.userId === task.assigneeId ? ' selected' : ''}>${esc(m.label)}</option>`).join('');
    $('taskEditStage').innerHTML = `<option value="">${esc(T('بدون مرحلة', 'No stage'))}</option>` + stages.map((st) => `<option value="${esc(st.id)}"${st.id === task.stageId ? ' selected' : ''}>${esc(st.title)}</option>`).join('');
    // the date picker shows the Arabic date and keeps the ISO date in data-iso (QA 41)
    $('taskEditDue').dataset.iso = task.due || ''; $('taskEditDue').value = task.due ? UI.fmtDate(task.due) : '';
  }
  async function renderFeedback(task) {
    const list = $('taskFeedbackList');
    list.innerHTML = `<li class="task-drawer__none">${esc(T('جارٍ التحميل…', 'Loading…'))}</li>`;
    try {
      const r = await Api.get(`/tasks/${task.id}/feedback`);
      const items = r.items || r || [];
      list.innerHTML = items.length ? items.map((f) => `<li class="task-card"><div class="task-comment__meta"><b>${esc(UI.personName(f.givenBy || f.author || f.supervisor))}</b><time>${esc(UI.fmtDateTime(f.createdAt))}</time></div><p>${esc(f.comment || f.content || '')}</p></li>`).join('')
        : `<li class="task-drawer__none">${esc(T('لم يكتب المشرف ملاحظات على هذه المهمة.', 'The supervisor has not written feedback on this task.'))}</li>`;
    } catch (e) { list.innerHTML = `<li class="task-drawer__none">${esc(Api.message(e))}</li>`; }
  }
  function renderComments() {
    $('taskCommentCount').textContent = comments.length ? `(${comments.length})` : '';
    $('taskDrawerComments').innerHTML = comments.length ? comments.map((c) => {
      const mine = c.isMine; const canDelete = mine || isLeader;
      if (editing === c.id) {
        return `<li class="task-comment task-card is-editing"><form data-edit-form="${esc(c.id)}"><label class="visually-hidden" for="editComment">${esc(T('تعديل التعليق', 'Edit the comment'))}</label><textarea id="editComment" maxlength="2000" rows="2">${esc(c.content)}</textarea><div class="task-comment__actions"><button data-save-edit type="submit">${esc(T('حفظ', 'Save'))}</button><button data-cancel-edit type="button">${esc(T('إلغاء', 'Cancel'))}</button></div></form></li>`;
      }
      return `<li class="task-comment task-card"><div class="task-comment__meta"><b>${esc(UI.personName(c.author))}</b><time>${esc(UI.fmtDateTime(c.createdAt))}</time>${c.edited ? `<em>(${esc(T('معدَّل', 'edited'))})</em>` : ''}</div><p>${esc(c.content)}</p>${mine || canDelete ? `<div class="task-comment__actions">${mine ? `<button data-edit-comment="${esc(c.id)}" type="button">${esc(T('تعديل', 'Edit'))}</button>` : ''}${canDelete ? `<button class="is-danger" data-delete-comment="${esc(c.id)}" type="button">${esc(T('حذف', 'Delete'))}</button>` : ''}</div>` : ''}</li>`;
    }).join('') : `<li class="task-drawer__none">${esc(T('لا توجد تعليقات.', 'No comments.'))}</li>`;
    const ta = $('editComment'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  async function loadComments(task) {
    $('taskDrawerComments').innerHTML = `<li class="task-drawer__none">${esc(T('جارٍ التحميل…', 'Loading…'))}</li>`;
    try { const r = await Api.get(`/tasks/${task.id}/comments`, { query: { limit: 100 } }); comments = r.items || r || []; renderComments(); }
    catch (e) { $('taskDrawerComments').innerHTML = `<li class="task-drawer__none">${esc(Api.message(e))}</li>`; }
  }
  // ----- attachments: project files linked to the task; new ones are kept until "save" -----
  let projectDocs = null;
  const fileIcon = (name) => (window.TammhaDocs ? window.TammhaDocs.icon(name || '') : `assets/${/\.pdf$/i.test(name || '') ? 'file-pdf' : /\.(png|jpe?g)$/i.test(name || '') ? 'file-image' : 'file-txt'}.png`);
  function drawFiles(task) {
    const list = $('taskDrawerFiles'); const edit = canEditTask(task);
    const rows = [
      ...attached.filter((a) => !removed.has(a.id)).map((a) => `<li class="task-file${a.approved ? ' is-approved' : ''}"><img alt="" src="${fileIcon(a.fileName)}"/><span class="task-file__name"><strong dir="auto">${esc(a.title)}${a.approved ? ` <span class="task-file__ok">${esc(T('معتمد', 'Approved'))}</span>` : ''}</strong><small dir="auto">${esc(a.fileName)} · ${esc(UI.fmtSize(a.fileSize))}</small></span>
        <button class="team-link" type="button" data-open-doc="${esc(a.documentId)}">${esc(T('فتح', 'Open'))}</button>${edit ? `<button class="team-link team-link--danger" type="button" data-detach="${esc(a.id)}">${esc(T('إزالة', 'Remove'))}</button>` : ''}</li>`),
      ...pendingDocs.map((d) => `<li class="task-file is-pending"><img alt="" src="${fileIcon(d.fileName)}"/><span class="task-file__name"><strong dir="auto">${esc(d.title)}</strong><small dir="auto">${esc(d.fileName || '')}</small></span><button class="team-link team-link--danger" type="button" data-unpick-doc="${esc(d.id)}">${esc(T('إزالة', 'Remove'))}</button></li>`),
      ...pendingFiles.map((f, i) => `<li class="task-file is-pending"><img alt="" src="${fileIcon(f.name)}"/><span class="task-file__name"><strong dir="auto">${esc(f.name)}</strong><small>${esc(UI.fmtSize(f.size))}</small></span><button class="team-link team-link--danger" type="button" data-unpick-file="${i}">${esc(T('إزالة', 'Remove'))}</button></li>`)
    ];
    list.innerHTML = rows.length ? rows.join('') : `<li class="task-drawer__none">${esc(T('لا توجد مرفقات لهذه المهمة.', 'This task has no attachments.'))}</li>`;
    drawReview(task);
    if (!edit) return;
    const linked = new Set([...attached.filter((a) => !removed.has(a.id)).map((a) => a.documentId), ...pendingDocs.map((d) => d.id)]);
    const free = (projectDocs || []).filter((d) => !linked.has(d.id));
    $('taskAttachSelect').innerHTML = `<option value="">${esc(free.length ? T('أو اختر ملفًا من ملفات المشروع', 'Or choose a project file') : T('لا توجد ملفات أخرى في المشروع', 'No other project files'))}</option>` + free.map((d) => `<option value="${esc(d.id)}">${esc(d.title)} — ${esc(d.fileName || '')}</option>`).join('');
    $('taskAttachSelect').disabled = !free.length;
    $('taskAttachSelect').hidden = !free.length; // QA 41: no empty "no other files" box
    $('taskAttachPicker').hidden = !free.length; // QA 46: one upload button; the project files list shows under it only when there are files
  }
  // ----- QA 41: supervisor review of the task's files -----
  let review = null;
  function drawReview(task) {
    const fact = $('taskReviewFact'); const dd = $('taskDrawerReview'); const card = $('taskReviewCard');
    const st = review && review.status;
    fact.hidden = !st || st === 'NONE';
    dd.textContent = st === 'APPROVED' ? T('معتمد', 'Approved') : st === 'REQUESTED' ? T('بانتظار مراجعة المشرف', 'Waiting for the supervisor') : '';
    dd.className = st === 'APPROVED' ? 'is-approved' : st === 'REQUESTED' ? 'is-waiting' : '';
    card.innerHTML = review && review.note ? `<li class="task-card"><div class="task-comment__meta"><b>${esc(UI.personName(review.requestedBy))}</b><small class="task-card__tag">${esc(T('طلب مراجعة', 'Review request'))}</small><time>${esc(UI.fmtDateTime(review.requestedAt))}</time></div><p>${esc(review.note)}</p></li>` : '';
    const saved = attached.filter((a) => !removed.has(a.id));
    // ask when nothing is waiting; after an approval, again only for a file added later
    const newer = st === 'APPROVED' && saved.some((a) => !a.approved && review.approvedAt && new Date(a.createdAt) > new Date(review.approvedAt));
    $('taskReviewReq').hidden = !(task && saved.length && (w.supervisors || []).length && (!st || st === 'NONE' || newer));
  }
  async function loadReview(task) {
    review = null; drawReview(task);
    try { const r = await Api.get(`/tasks/${encodeURIComponent(task.id)}/review`); if (current === task) { review = r; drawReview(task); } } catch (e) { /* the drawer works without it */ }
  }
  $('taskReviewNote').addEventListener('input', () => { if ($('taskReviewNote').value.trim()) { $('taskReviewNote').classList.remove('is-invalid'); $('taskReviewNoteError').hidden = true; } });
  $('taskReviewSend').addEventListener('click', () => {
    const task = current; if (!task) return;
    const note = $('taskReviewNote').value.trim();
    if (!note) { $('taskReviewNote').classList.add('is-invalid'); $('taskReviewNoteError').hidden = false; $('taskReviewNote').focus(); return; }
    UI.busy($('taskReviewSend'), async () => {
      review = await Api.post(`/tasks/${encodeURIComponent(task.id)}/review`, { note });
      $('taskReviewNote').value = ''; attached = await Api.get(`/tasks/${encodeURIComponent(task.id)}/attachments`);
      drawFiles(task); UI.toast(T('أُرسل طلب المراجعة إلى المشرف.', 'The review request was sent to the supervisor.'), 'success');
    });
  });
  async function renderAttachments(task) {
    const list = $('taskDrawerFiles');
    list.innerHTML = `<li class="task-drawer__none">${esc(T('جارٍ التحميل…', 'Loading…'))}</li>`;
    $('taskAttachBox').hidden = true; $('taskAttachPicker').hidden = true;
    try { attached = await Api.get(`/tasks/${encodeURIComponent(task.id)}/attachments`); }
    catch (e) { if (current === task) list.innerHTML = `<li class="task-drawer__none">${esc(Api.message(e))}</li>`; return; }
    if (current !== task) return;
    if (canEditTask(task)) {
      try { if (!projectDocs) { const r = await Api.get('/documents', { query: { projectId: w.id } }); projectDocs = Array.isArray(r) ? r : r.items || []; } } catch (e) { projectDocs = []; }
      if (current !== task) return;
      $('taskAttachBox').hidden = false;
    }
    drawFiles(task);
  }
  async function openDocument(id, button) {
    // the tab opens at the click (no pop-up blocker), the signed link is set when it arrives
    const tab = window.open('', '_blank');
    await UI.busy(button, async () => {
      try {
        const d = await Api.get(`/documents/${encodeURIComponent(id)}`);
        if (!d.signedUrl) throw new Api.ApiError({ code: 'STORAGE_ERROR' });
        if (tab) { tab.opener = null; tab.location.href = d.signedUrl; } else window.location.href = d.signedUrl;
      } catch (e) { if (tab) tab.close(); throw e; }
    });
  }
  $('taskDrawerFiles').addEventListener('click', (event) => {
    const task = current; if (!task) return;
    const open = event.target.closest('[data-open-doc]');
    if (open) { openDocument(open.dataset.openDoc, open); return; }
    const detach = event.target.closest('[data-detach]'); if (detach) removed.add(detach.dataset.detach);
    const unDoc = event.target.closest('[data-unpick-doc]'); if (unDoc) pendingDocs = pendingDocs.filter((d) => d.id !== unDoc.dataset.unpickDoc);
    const unFile = event.target.closest('[data-unpick-file]'); if (unFile) pendingFiles.splice(Number(unFile.dataset.unpickFile), 1);
    if (detach || unDoc || unFile) drawFiles(task);
  });
  $('taskAttachSelect').addEventListener('change', (event) => {
    const d = (projectDocs || []).find((x) => x.id === event.target.value); if (!d || !current) return;
    pendingDocs.push(d); drawFiles(current);
  });
  $('taskAttachFile').addEventListener('change', (event) => {
    const files = [...(event.target.files || [])];
    const big = files.find((f) => f.size > 25 * 1024 * 1024); const empty = files.find((f) => f.size === 0);
    if (big || empty) UI.toast(big ? T(`حجم الملف "${big.name}" يتجاوز 25MB.`, `"${big.name}" is larger than 25 MB.`) : T(`الملف "${empty.name}" فارغ.`, `"${empty.name}" is empty.`), 'error');
    pendingFiles.push(...files.filter((f) => f.size > 0 && f.size <= 25 * 1024 * 1024));
    event.target.value = ''; if (current) drawFiles(current);
  });

  function openTask(id) {
    const task = tasks.find((t) => t.id === id); if (!task) return;
    current = task; editing = null; comments = [];
    attached = []; pendingDocs = []; pendingFiles = []; removed = new Set();
    $('taskDrawerProject').textContent = w.name;
    $('taskDrawerTitle').textContent = task.name;
    $('taskDrawerAssignee').textContent = task.assignee;
    $('taskDrawerDue').textContent = task.due ? UI.fmtDate(task.due) : '—';
    $('taskDrawerStage').textContent = task.stage || (task.source === 'AI_SUGGESTION' ? T('من دليل المشروع', 'From the project handbook') : '—');
    $('taskDrawerPriority').textContent = PRIORITY_LABEL(task.priority);
    $('taskDrawerDescription').textContent = task.description || T('لا يوجد وصف.', 'No description.');
    $('taskReviewNote').value = ''; $('taskReviewNote').classList.remove('is-invalid'); $('taskReviewNoteError').hidden = true;
    renderStatus(task); renderEditFields(task); renderFeedback(task); loadComments(task); renderAttachments(task); loadReview(task);
    commentText.value = ''; setCommentError(false);
    drawer.hidden = false;
    $('closeTaskDrawer').focus();
  }
  const closeDrawer = () => { drawer.hidden = true; current = null; editing = null; };
  body.addEventListener('click', (event) => { const button = event.target.closest('[data-task-open]'); if (button) openTask(button.dataset.taskOpen); });
  $('closeTaskDrawer').addEventListener('click', closeDrawer);
  drawer.addEventListener('click', (event) => { if (event.target === drawer) closeDrawer(); });
  function replace(t) { const v = toView(t); const i = tasks.findIndex((x) => x.id === v.id); if (i >= 0) tasks[i] = v; else tasks.unshift(v); current = v; return v; }

  // ----- one save for the whole task -----
  // extra = { status } when "تم تنفيذ المهمة" is pressed: the pending changes are saved first
  async function saveTask(button, extra = {}) {
    const task = current; if (!task) return;
    const patch = {};
    const to = extra.status || statusSelect.value;
    if (to && to !== task.status) {
      if (!D.canChangeTaskStatus(task.status, to, isLeader)) { statusSelect.focus(); return; }
      patch.status = to;
    }
    if (isLeader) {
      const dueEl = $('taskEditDue'); const due = dueEl.dataset.iso || (/^\d{4}-\d{2}-\d{2}$/.test(dueEl.value) ? dueEl.value : ''); const assignee = $('taskEditAssignee').value || null; const stage = $('taskEditStage').value || null;
      if (!due) { $('taskEditDue').classList.add('is-invalid'); $('taskEditDueError').hidden = false; $('taskEditDue').focus(); return; }
      if (due !== (task.due || '')) patch.dueDate = due;
      if (assignee !== (task.assigneeId || null)) patch.assignedStudentId = assignee;
      if (stage !== (task.stageId || null)) patch.milestoneId = stage;
    }
    const filesChanged = pendingDocs.length || pendingFiles.length || removed.size;
    if (!Object.keys(patch).length && !filesChanged) { UI.toast(T('لا توجد تغييرات للحفظ.', 'There are no changes to save.'), 'info'); return; }
    await UI.busy(button, async () => {
      const id = encodeURIComponent(task.id);
      for (const a of removed) await Api.del(`/tasks/${id}/attachments/${encodeURIComponent(a)}`);
      removed = new Set();
      while (pendingFiles.length) {
        const f = pendingFiles[0];
        const fd = new FormData(); fd.append('file', f); fd.append('projectId', w.id); fd.append('title', f.name.replace(/\.[^.]+$/, '') || f.name); fd.append('category', 'GENERAL');
        const doc = await Api.upload('POST', '/documents/upload', fd, { loader: { label: T('جارٍ رفع الملف…', 'Uploading the file…') } });
        projectDocs = null; pendingFiles.shift();
        pendingDocs.push({ id: (doc.document || doc).id, title: f.name, fileName: f.name });
      }
      while (pendingDocs.length) { await Api.post(`/tasks/${id}/attachments`, { documentId: pendingDocs[0].id }); pendingDocs.shift(); }
      let v = task;
      if (Object.keys(patch).length) v = replace(await Api.patch(`/tasks/${id}`, patch));
      render(); UI.tasksChanged();
      openTask(v.id);
      UI.toast(patch.status === 'COMPLETED' ? T('اكتملت المهمة.', 'Task completed.') : T('حُفظت المهمة.', 'Task saved.'), 'success');
    });
  }
  $('taskSave').addEventListener('click', () => saveTask($('taskSave')));
  $('taskComplete').addEventListener('click', () => saveTask($('taskComplete'), { status: 'COMPLETED' }));
  ['input', 'change'].forEach((ev) => $('taskEditDue').addEventListener(ev, () => { if ($('taskEditDue').value) { $('taskEditDue').classList.remove('is-invalid'); $('taskEditDueError').hidden = true; } }));
  $('taskDelete').addEventListener('click', async () => {
    const task = current; if (!task) return;
    if (!(await UI.confirm({ title: T('حذف المهمة', 'Delete the task'), text: T(`هل أنت متأكد من حذف مهمة «${task.name}»؟ لا يمكن التراجع عن هذا الإجراء.`, `Are you sure you want to delete the task "${task.name}"? This cannot be undone.`) }))) return;
    UI.busy($('taskDelete'), async () => { await Api.del(`/tasks/${task.id}`); tasks = tasks.filter((t) => t.id !== task.id); closeDrawer(); render(); UI.tasksChanged(); UI.toast(T('حُذفت المهمة.', 'Task deleted.'), 'success'); });
  });

  function setCommentError(on) { commentText.classList.toggle('is-invalid', on); commentText.setAttribute('aria-invalid', String(on)); commentError.hidden = !on; }
  commentText.addEventListener('input', () => { if (commentText.value.trim()) setCommentError(false); });
  commentForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const task = current; const text = commentText.value.trim();
    if (!text) { setCommentError(true); commentText.focus(); return; }
    UI.busy(commentForm.querySelector('button'), async () => {
      comments.push(await Api.post(`/tasks/${task.id}/comments`, { content: text }));
      commentText.value = ''; renderComments();
    });
  });
  $('taskDrawerComments').addEventListener('click', (event) => {
    const task = current; if (!task) return;
    const edit = event.target.closest('[data-edit-comment]'); const del = event.target.closest('[data-delete-comment]');
    if (edit) { editing = edit.dataset.editComment; renderComments(); }
    if (event.target.closest('[data-cancel-edit]')) { editing = null; renderComments(); }
    if (del) UI.busy(del, async () => { await Api.del(`/tasks/${task.id}/comments/${del.dataset.deleteComment}`); comments = comments.filter((c) => c.id !== del.dataset.deleteComment); renderComments(); });
  });
  $('taskDrawerComments').addEventListener('submit', (event) => {
    event.preventDefault();
    const task = current; const form = event.target.closest('[data-edit-form]'); if (!task || !form) return;
    const text = form.querySelector('textarea').value.trim();
    if (!text) { form.querySelector('textarea').classList.add('is-invalid'); return; }
    UI.busy(form.querySelector('[type="submit"]'), async () => {
      const updated = await Api.patch(`/tasks/${task.id}/comments/${form.dataset.editForm}`, { content: text });
      comments = comments.map((c) => (c.id === updated.id ? updated : c)); editing = null; renderComments();
    });
  });

  // ----- Add task (Team Leader) -----
  const modal = $('taskModal'); const form = $('taskForm'); const nameInput = $('taskName'); const nameError = $('taskNameError');
  const showModal = async () => {
    members = await S.assignees(w); // fresh: a member who just joined can be chosen
    $('taskAssignee').innerHTML = `<option value="">${esc(T('اختر المسؤول', 'Choose the owner'))}</option>` + members.map((m) => `<option value="${esc(m.userId)}">${esc(m.label)}</option>`).join('');
    $('taskStage').innerHTML = `<option value="">${esc(stages.length ? T('اختر المرحلة', 'Choose the stage') : T('لا توجد مراحل بعد', 'No stages yet'))}</option>` + stages.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join('');
    modal.hidden = false; nameInput.focus();
  };
  // every field is required: each problem shows under its own field (no summary box)
  const REQ = [
    ['taskAssignee', 'taskAssigneeError', () => !!$('taskAssignee').value, ['اختر المسؤول عن المهمة', 'Choose who owns the task']],
    ['taskStage', 'taskStageError', () => !stages.length || !!$('taskStage').value, ['اختر مرحلة المهمة', 'Choose the task stage']],
    ['taskDescription', 'taskDescriptionError', () => !!$('taskDescription').value.trim(), ['اكتب وصف المهمة', 'Write the task description']],
    ['taskDue', 'taskDueError', () => !!($('taskDue').dataset.iso || $('taskDue').value), ['حدد تاريخ التسليم', 'Choose the due date']]
  ];
  function setFieldError(id, errId, on, msg) {
    const el = $(id); const er = $(errId); if (!el || !er) return;
    el.classList.toggle('is-invalid', on); el.setAttribute('aria-invalid', String(on));
    if (msg) er.textContent = T(...msg); er.hidden = !on;
  }
  REQ.forEach(([id, errId, ok]) => ['input', 'change'].forEach((ev) => $(id).addEventListener(ev, () => { if (ok()) setFieldError(id, errId, false); })));
  const hideModal = () => { modal.hidden = true; form.reset(); setNameError(false); REQ.forEach(([id, errId]) => setFieldError(id, errId, false)); };
  function setNameError(on) { nameInput.classList.toggle('is-invalid', on); nameInput.setAttribute('aria-invalid', String(on)); nameError.hidden = !on; }
  $('openTaskModal').addEventListener('click', showModal);
  $('closeTaskModal').addEventListener('click', hideModal);
  $('cancelTaskModal').addEventListener('click', hideModal);
  modal.addEventListener('click', (event) => { if (event.target === modal) hideModal(); });
  nameInput.addEventListener('input', () => { if (nameInput.value.trim()) setNameError(false); });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    let first = null;
    if (name.length < 3) { setNameError(true); first = nameInput; }
    for (const [id, errId, ok, msg] of REQ) { const bad = !ok(); setFieldError(id, errId, bad, msg); if (bad && !first) first = $(id); }
    if (first) { first.focus(); return; }
    const due = $('taskDue').dataset.iso || $('taskDue').value || undefined;
    UI.busy(form.querySelector('[type="submit"]'), async () => {
      const t = await Api.post('/tasks', {
        projectId: w.id, title: name, description: $('taskDescription').value.trim() || undefined,
        assignedStudentId: $('taskAssignee').value || undefined, milestoneId: $('taskStage').value || undefined,
        status: $('taskStatus').value, priority: $('taskPriority').value, dueDate: due
      });
      replace(t); hideModal(); render(); UI.tasksChanged(); UI.toast(T('أُضيفت المهمة.', 'Task added.'), 'success');
    });
  });
  document.addEventListener('keydown', (event) => { if (event.key !== 'Escape') return; if (!modal.hidden) hideModal(); else closeDrawer(); });

  function pickProject(list) {
    document.querySelector('.tasks-toolbar').hidden = true;
    document.querySelector('.tasks-table').hidden = true;
    const box = document.createElement('section');
    box.className = 'tasks-pick'; box.setAttribute('aria-labelledby', 'tasksPickTitle');
    box.innerHTML = `<h2 id="tasksPickTitle">${esc(T('اختر المشروع', 'Choose a project'))}</h2><p>${esc(T('اختر المشروع لعرض مهامه.', 'Choose a project to see its tasks.'))}</p>
      <div class="tasks-pick__list">${list.map((x) => { const pct = Math.round(x.progress?.percent ?? 0); return `<a class="tasks-pick__item" href="tasks.html?project=${encodeURIComponent(x.id)}">
        ${UI.projectImageSlot(x.project, false, 'tasks-pick__img')}<span class="tasks-pick__text"><b>${esc(x.name)}</b><small>${esc(x.team?.name || '')}</small></span>
        <span class="tasks-pick__pct">${pct}%</span></a>`; }).join('')}</div>`;
    document.querySelector('.tasks-toolbar').before(box);
  }

  // while the page loads only the usual loading animation shows; the tabs and the table appear together
  const boot = $('tasksBoot'); if (boot) UI.state(boot, 'loading');
  const booted = () => { document.querySelector('.tasks-main-content')?.classList.remove('is-booting'); boot?.remove(); };
  S.ready.then(async () => {
    me = S.user;
    try {
      // no project chosen yet: choose the project first,
      // then its tasks are shown
      if (!new URLSearchParams(location.search).get('project')) {
        const list = await S.projects();
        if (list.length) { pickProject(list); return; }
      }
      w = await S.currentWorkspace();
      if (!w) { UI.state(body, 'empty', { image: 'assets/empty-tasks.webp', title: T('لا توجد مشاريع حتى الآن', 'No projects yet'), text: T('تُعرض المهام هنا بعد إنشاء مشروع أو الانضمام إليه.', 'Tasks are shown here once you create or join a project.'), action: { href: 'projects.html?new=1', label: T('إنشاء مشروع', 'Create a project') } }); $('openTaskModal').hidden = true; return; }
      // every student of the team manages the tasks alike (the owner has no extra rights here)
      isLeader = !!(w.viewer?.canManage ?? w.viewer?.isLeader);
      $('openTaskModal').hidden = !isLeader;
      // QA 41: the project is chosen on the picker page; no second project list in the title bar
      // independent requests run together (not one after another)
      const [m, st] = await Promise.all([
        S.assignees(w), // leader (also yourself) + every active member, from the API
        Api.get('/milestones', { query: { projectId: w.id, limit: 100 } }).then((r) => r.items || []).catch(() => []),
        loadTasks()
      ]);
      members = m; stages = st.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      fillStageFilter(); render();
      booted();
      const open = new URLSearchParams(location.search).get('task'); if (open) openTask(open);
    } catch (e) { booted(); UI.state(body, 'error', { error: e, retry: () => location.reload() }); } finally { booted(); }
  }, () => booted());
})();
