/* 拆解任务台前端（Electron 版）：选择录屏 -> 弹层建任务 -> 列表轮询
   与 Web 版差异：建任务不经上传，直接把本地文件路径交给主进程复制（clipApp.createTask）；
   其余接口仍是 fetch 相对路径，由主进程的 app:// 协议路由器响应。
   主题（clip.theme）与语言（clip.lang）存 localStorage，复核页同源共享。 */
'use strict';

const $ = (sel) => document.querySelector(sel);

/* ---------- 主题与语言 ---------- */

const THEME_KEY = 'clip.theme';
const LANG_KEY = 'clip.lang';

let lang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'zh';
const t = (zh, en) => (lang === 'en' ? en : zh);

function resolvedTheme() {
  const s = localStorage.getItem(THEME_KEY);
  if (s === 'dark' || s === 'light') return s;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  $('#btnTheme').textContent = theme === 'dark' ? '☀️' : '🌙';
  $('#btnTheme').setAttribute('aria-label',
    theme === 'dark' ? t('切换为浅色模式', 'Switch to light mode') : t('切换为深色模式', 'Switch to dark mode'));
}

// 未手动选择过主题时跟随系统变化
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  const s = localStorage.getItem(THEME_KEY);
  if (s !== 'dark' && s !== 'light') applyTheme();
});

function applyI18n() {
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  $('#btnLang').textContent = lang === 'en' ? '中' : 'EN';
  $('#subTitle').textContent = t('上传 App 操作录屏，自动拆解页面截图，人工复核打标',
    'Upload an app screen recording, auto-split it into page screenshots, then review and label');
  $('#dzMain').innerHTML = t('<strong>拖拽录屏到这里</strong>，或点击选择文件',
    '<strong>Drop a recording here</strong>, or click to choose a file');
  $('#dzHint').textContent = t('支持 mp4 / mov', 'mp4 / mov supported');
  $('#dropzone').setAttribute('aria-label', t('上传录屏：拖拽或点击选择 mp4 / mov 文件',
    'Upload recording: drag & drop or click to choose an mp4/mov file'));
  const stageOptions = {
    '': t('全部阶段', 'All stages'),
    processing: t('拆解中', 'Extracting'),
    pending_review: t('待复核', 'To review'),
    reviewed: t('复核完成', 'Reviewed'),
    failed: t('失败', 'Failed'),
  };
  [...$('#filterStage').options].forEach((o) => { o.textContent = stageOptions[o.value] ?? o.textContent; });
  $('#filterName').placeholder = t('搜索项目名…', 'Search projects…');
  $('#emptyText').textContent = t('还没有任务。把一段录屏拖进上面的虚线框，开始第一次拆解。',
    'No tasks yet. Drop a recording into the dashed box above to start.');
  $('#modalTitle').textContent = t('新建拆解任务', 'New extraction task');
  $('#btnCancel').textContent = t('取消', 'Cancel');
  $('#btnSubmit').textContent = t('开始拆解', 'Start extraction');
  $('#exportTitle').textContent = t('导出图片', 'Export images');
  $('#exportSelectAllText').textContent = t('全选', 'Select all');
  $('#exportDoneText').textContent = t('导出完成', 'Export complete');
  $('#btnOpenExport').textContent = t('在 Finder 中打开', 'Show in Finder');
  $('#btnCancelExport').textContent = t('取消', 'Cancel');
  $('#btnDoExport').textContent = t('导出', 'Export');
}

const dropzone = $('#dropzone');
const fileInput = $('#fileInput');
const modal = $('#uploadModal');
const modalError = $('#modalError');
const taskList = $('#taskList');
const emptyState = $('#emptyState');
const exportModal = $('#exportModal');
const exportList = $('#exportList');
const exportError = $('#exportError');
const exportResult = $('#exportResult');
const exportPath = $('#exportPath');
const exportSelectAll = $('#exportSelectAll');
const exportCount = $('#exportCount');
const btnDoExport = $('#btnDoExport');
const btnOpenExport = $('#btnOpenExport');

let pendingFiles = [];    // 弹层中待处理的文件 [{file, name, edited}]
let lastRendered = '';    // 上次渲染的数据签名，避免轮询时无谓重绘
let currentTasks = [];
let exportTask = null;
let exportItems = [];
let lastExportDir = '';

const VIDEO_RE = /\.(mp4|mov)$/i;

const STATUS_META = {
  processing:     { cls: 'processing',     zh: '拆解中',   en: 'Extracting' },
  pending_review: { cls: 'pending_review', zh: '待复核',   en: 'To review' },
  reviewed:       { cls: 'reviewed',       zh: '复核完成', en: 'Reviewed' },
  failed:         { cls: 'failed',         zh: '失败',     en: 'Failed' },
};
const statusMeta = (s) => STATUS_META[s] || STATUS_META.processing;
const STEPS = () => [t('拆解', 'Extract'), t('复核', 'Review')];
// 各状态对应阶段流进度：done = 已完成步数, current = 当前步下标（-1 无）
const STEP_STATE = {
  processing:     { done: 0, current: 0 },
  pending_review: { done: 1, current: 1 },
  reviewed:       { done: 2, current: -1 },
  failed:         { done: 0, current: 0, failed: true },
};

/* ---------- 顶部控制 ---------- */

$('#btnTheme').addEventListener('click', () => {
  localStorage.setItem(THEME_KEY, resolvedTheme() === 'dark' ? 'light' : 'dark');
  applyTheme();
});

$('#btnLang').addEventListener('click', () => {
  lang = lang === 'en' ? 'zh' : 'en';
  localStorage.setItem(LANG_KEY, lang);
  applyI18n();
  lastRendered = '';
  refresh(true);
  if (exportModal.open) renderExportList();
});

/* ---------- 上传区 ---------- */

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});
fileInput.addEventListener('change', () => {
  pickFiles(fileInput.files);
  fileInput.value = '';
});

// 多文件入口统一收口：过滤非视频文件并明确告知，绝不静默丢弃
function pickFiles(fileListLike) {
  const files = [...fileListLike];
  const valid = files.filter((f) => VIDEO_RE.test(f.name));
  const skipped = files.length - valid.length;
  if (skipped > 0) {
    showToast(t(`已忽略 ${skipped} 个不支持的文件（只支持 mp4 / mov）`,
      `Ignored ${skipped} unsupported file(s) (mp4/mov only)`));
  }
  if (valid.length) openModal(valid);
}

['dragenter', 'dragover'].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.add('dropzone--over');
  }));
['dragleave', 'drop'].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.remove('dropzone--over');
  }));
dropzone.addEventListener('drop', (e) => {
  if (e.dataTransfer.files.length) pickFiles(e.dataTransfer.files);
});

// 拖放脱靶保护：文件落在虚线框外时不触发窗口导航，而是当作正常投递
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  if (!dropzone.contains(e.target) && e.dataTransfer.files.length) pickFiles(e.dataTransfer.files);
});

/* ---------- 上传弹层 ---------- */

function defaultName(file) {
  const stem = file.name.replace(/\.[^.]+$/, '');
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `${stem}-${date}`;
}

function renderNameList() {
  $('#nameList').innerHTML = pendingFiles.map((p, i) => `
    <label class="namerow">${t('项目名', 'Project name')}${pendingFiles.length > 1 ? ` ${i + 1}` : ''}
      <span class="namerow__file">${esc(p.file.name)}（${(p.file.size / 1024 / 1024).toFixed(1)} MB）</span>
      <input type="text" data-i="${i}" maxlength="60" required value="${esc(p.name)}" />
    </label>`).join('');
}

function updateModalFileLine() {
  const total = pendingFiles.reduce((s, p) => s + p.file.size, 0);
  const mb = (total / 1024 / 1024).toFixed(1);
  $('#modalFile').textContent = pendingFiles.length === 1
    ? `${pendingFiles[0].file.name}（${mb} MB）`
    : t(`共 ${pendingFiles.length} 个文件（合计 ${mb} MB）`,
        `${pendingFiles.length} files (${mb} MB total)`);
}

function openModal(files) {
  $('#uploadForm').reset();
  pendingFiles = files.map((f) => ({ file: f, name: defaultName(f), edited: false }));
  updateModalFileLine();
  renderNameList();
  modalError.hidden = true;
  $('#btnSubmit').disabled = false;
  $('#btnSubmit').textContent = t('开始拆解', 'Start extraction');
  modal.showModal();
}

$('#nameList').addEventListener('input', (e) => {
  const i = Number(e.target.dataset.i);
  if (Number.isNaN(i) || !pendingFiles[i]) return;
  pendingFiles[i].name = e.target.value;
  pendingFiles[i].edited = true;
});

$('#btnCancel').addEventListener('click', () => modal.close());

$('#uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pendingFiles.length) return;
  const btn = $('#btnSubmit');
  btn.disabled = true;
  modalError.hidden = true;

  // 逐个建任务；失败时保留剩余文件在弹层里，已成功的任务已进列表。
  // 不经内存上传：把本地路径交给主进程直接复制，秒级完成
  while (pendingFiles.length) {
    const p = pendingFiles[0];
    const totalNow = pendingFiles.length;
    btn.textContent = totalNow > 1
      ? t(`建立任务中（还剩 ${totalNow} 个）…`, `Creating tasks (${totalNow} left)…`)
      : t('建立任务中…', 'Creating task…');

    try {
      const res = await window.clipApp.createTask({
        filePath: window.clipApp.pathForFile(p.file),
        name: p.name.trim(),
      });
      if (!res.ok) throw new Error(res.error || t('建任务失败', 'Failed to create task'));
    } catch (err) {
      modalError.textContent = t(
        `「${p.file.name}」${String(err.message || err)}；其余文件未处理，可修改后重试`,
        `"${p.file.name}" ${String(err.message || err)}; remaining files untouched, fix and retry`);
      modalError.hidden = false;
      updateModalFileLine();
      renderNameList();
      btn.disabled = false;
      btn.textContent = t('继续', 'Continue');
      return;
    }
    pendingFiles.shift();
    refresh(true);
  }
  modal.close();
});

/* ---------- 筛选 ---------- */

['#filterStage', '#filterName'].forEach((sel) =>
  $(sel).addEventListener('input', () => refresh(true)));

function applyFilters(tasks) {
  const stage = $('#filterStage').value;
  const q = $('#filterName').value.trim().toLowerCase();
  return tasks.filter((tk) =>
    (!stage || tk.status === stage) &&
    (!q || tk.name.toLowerCase().includes(q)));
}

/* ---------- 列表渲染 ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stepsHtml(status) {
  const st = STEP_STATE[status] || STEP_STATE.processing;
  return `<div class="steps">${STEPS().map((label, i) => {
    const cls = i < st.done ? 'step--done'
      : i === st.current ? (st.failed ? 'step--failed step--current' : 'step--current') : '';
    const mark = i < st.done ? '✓' : st.failed && i === st.current ? '✕' : i + 1;
    return `${i ? '<span class="step__bar" aria-hidden="true"></span>' : ''}
      <span class="step ${cls}"><span class="step__dot" aria-hidden="true">${mark}</span>${label}</span>`;
  }).join('')}</div>`;
}

function badgeHtml(tk) {
  const s = statusMeta(tk.status);
  const spin = tk.status === 'processing'
    ? `<span class="badge__spin" aria-hidden="true"></span>${tk.progress ?? 0}% · ` : '';
  return `<span class="badge badge--${s.cls}">${spin}${t(s.zh, s.en)}</span>`;
}

function actionsHtml(tk) {
  switch (tk.status) {
    case 'pending_review':
      return `<a class="btn btn--primary" href="/review/${tk.id}/">${t('进入复核', 'Start review')}</a>`;
    case 'reviewed':
      return `<a class="btn" href="/review/${tk.id}/">${t('查看复核', 'View review')}</a>
              <button class="btn" data-act="export">${t('导出图片', 'Export images')}</button>`;
    case 'failed':
      return `<button class="btn" data-act="retry" data-id="${tk.id}">${t('重试', 'Retry')}</button>`;
    default:
      return '';
  }
}

function menuHtml() {
  return `
    <button class="optionbtn" data-act="menu" aria-label="${t('更多操作', 'More actions')}" aria-expanded="false">⋯</button>
    <div class="taskmenu" hidden>
      <button type="button" data-act="delete" class="taskmenu__danger">${t('删除任务', 'Delete task')}</button>
    </div>`;
}

function metaHtml(tk) {
  const time = (tk.created_at || '').replace('T', ' ').slice(0, 16);
  let html = esc(time);
  if (tk.frame_total != null) {
    html += `<span class="sep">·</span><span class="task__stats">${
      t(`抽帧 ${tk.frame_total} → 保留 ${tk.frame_kept}`, `${tk.frame_total} frames → ${tk.frame_kept} kept`)}</span>`;
  }
  return html;
}

function render(tasks) {
  // innerHTML 重建会吞掉键盘焦点（轮询期间尤其致命），先记录焦点落点，重绘后恢复
  const active = document.activeElement;
  let restore = null;
  if (taskList.contains(active)) {
    restore = {
      taskId: active.closest('.task')?.dataset.id,
      act: active.dataset?.act,
      isLink: active.tagName === 'A',
    };
  }

  const visible = applyFilters(tasks);
  emptyState.hidden = tasks.length > 0;
  taskList.innerHTML = visible.map((tk) => `
    <article class="task" data-id="${tk.id}">
      <div class="task__main">
        <div class="task__top">
          <h2 class="task__name">${esc(tk.name)}</h2>
          ${badgeHtml(tk)}
        </div>
        <div class="task__meta">${metaHtml(tk)}</div>
        ${stepsHtml(tk.status)}
      </div>
      <div class="task__side">
        ${menuHtml()}
        <div class="task__quick">${actionsHtml(tk)}</div>
        ${tk.status === 'failed' && tk.error ? `<div class="task__error" title="${esc(tk.error)}">${esc(tk.error)}</div>` : ''}
      </div>
    </article>`).join('')
    || (tasks.length ? `<div class="empty"><p>${t('没有符合筛选条件的任务', 'No tasks match the filters')}</p></div>` : '');

  if (restore?.taskId) {
    const card = taskList.querySelector(`.task[data-id="${restore.taskId}"]`);
    if (card) {
      // 优先回到同一个操作；状态变了导致按钮消失时，退到同卡片第一个可交互元素
      const target = (restore.act && card.querySelector(`[data-act="${restore.act}"]`))
        || (restore.isLink && card.querySelector('a'))
        || card.querySelector('button, a');
      target?.focus();
    }
  }
}

function closeTaskMenus(exceptMenu) {
  taskList.querySelectorAll('.taskmenu').forEach((menu) => {
    if (menu === exceptMenu) return;
    menu.hidden = true;
    menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
  });
}

function taskById(taskId) {
  return currentTasks.find((tk) => tk.id === taskId);
}

taskList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const card = btn.closest('.task');
  const taskId = card?.dataset.id;

  if (btn.dataset.act === 'retry') {
    btn.disabled = true;
    await fetch(`/tasks/${btn.dataset.id}/retry`, { method: 'POST' }).catch(() => {});
    await refresh(true);
  } else if (btn.dataset.act === 'menu') {
    const menu = btn.nextElementSibling;
    const willOpen = menu.hidden;
    closeTaskMenus(menu);
    menu.hidden = !willOpen;
    btn.setAttribute('aria-expanded', String(willOpen));
  } else if (btn.dataset.act === 'delete' && taskId) {
    closeTaskMenus();
    const task = taskById(taskId);
    const msg = t(
      `删除任务「${task?.name || taskId}」？\n\n将删除该任务的视频、截图、manifest 和任务记录。此操作不可撤销。`,
      `Delete task "${task?.name || taskId}"?\n\nThis removes its video, screenshots, manifest and record. This cannot be undone.`);
    if (!confirm(msg)) return;
    btn.disabled = true;
    const res = await fetch(`/tasks/${taskId}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      const detail = await res?.json().catch(() => ({}));
      showToast(t(`删除失败：${detail?.detail || `HTTP ${res?.status || '未知错误'}`}`,
        `Delete failed: ${detail?.detail || `HTTP ${res?.status || 'network error'}`}`));
      btn.disabled = false;
      return;
    }
    showToast(t('任务已删除', 'Task deleted'));
    await refresh(true);
  } else if (btn.dataset.act === 'export' && taskId) {
    closeTaskMenus();
    const task = taskById(taskId);
    if (task) openExportModal(task);
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.task__side')) closeTaskMenus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTaskMenus();
});

/* ---------- 导出图片 ---------- */

function renderExportList() {
  const selected = exportItems.filter((item) => item.selected).length;
  exportCount.textContent = t(`${selected} / ${exportItems.length} 张已选择`,
    `${selected} / ${exportItems.length} selected`);
  exportSelectAll.checked = exportItems.length > 0 && selected === exportItems.length;
  exportSelectAll.indeterminate = selected > 0 && selected < exportItems.length;
  btnDoExport.disabled = selected === 0;
  exportList.innerHTML = exportItems.map((item, i) => `
    <label class="exportitem">
      <input type="checkbox" data-i="${i}" ${item.selected ? 'checked' : ''} />
      <img src="/review/${exportTask.id}/keyframes/${encodeURIComponent(item.filename)}" alt="" loading="lazy" />
      <span>
        <strong>${String(i + 1).padStart(3, '0')}</strong>
        <small>${esc(item.labels || t('未打标签', 'Unlabeled'))}</small>
      </span>
    </label>`).join('');
}

async function openExportModal(task) {
  exportTask = task;
  exportItems = [];
  lastExportDir = '';
  exportError.hidden = true;
  exportResult.hidden = true;
  btnOpenExport.disabled = true;
  btnDoExport.disabled = true;
  btnDoExport.textContent = t('加载中…', 'Loading…');
  exportList.innerHTML = `<div class="exportlist__empty">${t('正在读取复核结果…', 'Loading review results…')}</div>`;
  $('#exportIntro').textContent = t(`将导出「${task.name}」中复核保留的图片，并按当前顺序命名。`,
    `Kept screenshots of "${task.name}" will be exported, numbered in order.`);
  exportModal.showModal();

  try {
    const manifest = await (await fetch(`/review/${task.id}/api/manifest`)).json();
    exportItems = (manifest.keyframes || [])
      .filter((k) => k.review?.status === 'kept')
      .map((k) => ({
        filename: k.filename,
        labels: (k.review?.labels || []).join('、'),
        selected: true,
      }));
    if (!exportItems.length) {
      exportList.innerHTML = `<div class="exportlist__empty">${
        t('没有复核保留的图片可导出。', 'No kept screenshots to export.')}</div>`;
    } else {
      renderExportList();
    }
  } catch {
    exportError.textContent = t('读取复核结果失败，请稍后重试。', 'Failed to load review results, try again.');
    exportError.hidden = false;
  } finally {
    btnDoExport.textContent = t('导出', 'Export');
    btnDoExport.disabled = !exportItems.length;
  }
}

exportList.addEventListener('change', (e) => {
  const input = e.target.closest('input[type="checkbox"]');
  if (!input) return;
  const i = Number(input.dataset.i);
  if (exportItems[i]) exportItems[i].selected = input.checked;
  renderExportList();
});

exportSelectAll.addEventListener('change', () => {
  exportItems.forEach((item) => { item.selected = exportSelectAll.checked; });
  renderExportList();
});

$('#btnCancelExport').addEventListener('click', () => exportModal.close());

$('#exportForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!exportTask) return;
  const filenames = exportItems.filter((item) => item.selected).map((item) => item.filename);
  if (!filenames.length) return;

  exportError.hidden = true;
  exportResult.hidden = true;
  btnDoExport.disabled = true;
  btnDoExport.textContent = t('导出中…', 'Exporting…');
  try {
    const res = await fetch(`/tasks/${exportTask.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filenames }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || t('导出失败', 'Export failed'));
    lastExportDir = data.export_dir;
    exportPath.textContent = data.export_dir;
    exportResult.hidden = false;
    btnOpenExport.disabled = false;
    showToast(t(`已导出 ${data.count} 张图片`, `Exported ${data.count} image(s)`));
  } catch (err) {
    exportError.textContent = String(err.message || err);
    exportError.hidden = false;
  } finally {
    btnDoExport.textContent = t('导出', 'Export');
    btnDoExport.disabled = !exportItems.some((item) => item.selected);
  }
});

btnOpenExport.addEventListener('click', async () => {
  if (!lastExportDir) return;
  await fetch('/exports/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: lastExportDir }),
  }).catch(() => showToast(t('打开文件夹失败', 'Failed to open folder')));
});

/* ---------- 轮询 ---------- */

async function refresh(force = false) {
  let tasks;
  try {
    tasks = await (await fetch('/tasks')).json();
  } catch {
    return; // 服务暂不可达时跳过本次，下个周期再试
  }
  currentTasks = tasks;
  const sig = JSON.stringify(tasks) + lang
    + $('#filterStage').value + $('#filterName').value;
  if (!force && sig === lastRendered) return;
  lastRendered = sig;
  render(tasks);
}

function showToast(msg) {
  const toast = $('#toast');
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { toast.hidden = true; }, 2400);
}

applyTheme();
applyI18n();
refresh(true);
setInterval(refresh, 3000);
