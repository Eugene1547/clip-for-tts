/* 走查任务台前端：上传 -> 弹层建任务 -> 列表轮询 */
'use strict';

const $ = (sel) => document.querySelector(sel);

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

let pendingFiles = [];    // 弹层中待上传的文件 [{file, name, edited}]
let lastRendered = '';    // 上次渲染的数据签名，避免轮询时无谓重绘
let currentTasks = [];
let exportTask = null;
let exportItems = [];
let lastExportDir = '';

const VIDEO_RE = /\.(mp4|mov)$/i;

const STATUS = {
  processing:     { label: '拆解中',   cls: 'processing' },
  pending_review: { label: '待复核',   cls: 'pending_review' },
  reviewed:       { label: '复核完成', cls: 'reviewed' },
  report_generated: { label: '报告已生成', cls: 'report_generated' },
  failed:         { label: '失败',     cls: 'failed' },
};
const STEPS = ['拆解', '复核', '走查', '报告'];
// 各状态对应阶段流进度：done = 已完成步数, current = 当前步下标（-1 无）
const STEP_STATE = {
  processing:     { done: 0, current: 0 },
  pending_review: { done: 1, current: 1 },
  reviewed:       { done: 2, current: 2 },
  report_generated: { done: 4, current: -1 },
  failed:         { done: 0, current: 0, failed: true },
};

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
  if (skipped > 0) showToast(`已忽略 ${skipped} 个不支持的文件（只支持 mp4 / mov）`);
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

/* ---------- 上传弹层 ---------- */

function defaultName(file) {
  const market = $('#fMarket').value || 'GLOBAL';
  const stem = file.name.replace(/\.[^.]+$/, '');
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `${market}-${stem}-${date}`;
}

function renderNameList() {
  $('#nameList').innerHTML = pendingFiles.map((p, i) => `
    <label class="namerow">项目名${pendingFiles.length > 1 ? ` ${i + 1}` : ''}
      <span class="namerow__file">${esc(p.file.name)}（${(p.file.size / 1024 / 1024).toFixed(1)} MB）</span>
      <input type="text" data-i="${i}" maxlength="60" required value="${esc(p.name)}" />
    </label>`).join('');
}

function updateModalFileLine() {
  const total = pendingFiles.reduce((s, p) => s + p.file.size, 0);
  $('#modalFile').textContent = pendingFiles.length === 1
    ? `${pendingFiles[0].file.name}（${(total / 1024 / 1024).toFixed(1)} MB）`
    : `共 ${pendingFiles.length} 个文件（合计 ${(total / 1024 / 1024).toFixed(1)} MB），市场等信息将应用到全部任务`;
}

function openModal(files) {
  $('#uploadForm').reset();
  pendingFiles = files.map((f) => ({ file: f, name: defaultName(f), edited: false }));
  updateModalFileLine();
  renderNameList();
  modalError.hidden = true;
  $('#btnSubmit').disabled = false;
  $('#btnSubmit').textContent = '开始拆解';
  modal.showModal();
}

$('#nameList').addEventListener('input', (e) => {
  const i = Number(e.target.dataset.i);
  if (Number.isNaN(i) || !pendingFiles[i]) return;
  pendingFiles[i].name = e.target.value;
  pendingFiles[i].edited = true;
});

$('#fMarket').addEventListener('change', () => {
  // 手改过的项目名不再自动覆盖
  pendingFiles.forEach((p, i) => {
    if (p.edited) return;
    p.name = defaultName(p.file);
    const input = $(`#nameList input[data-i="${i}"]`);
    if (input) input.value = p.name;
  });
});
$('#btnCancel').addEventListener('click', () => modal.close());

$('#uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pendingFiles.length) return;
  const btn = $('#btnSubmit');
  btn.disabled = true;
  modalError.hidden = true;

  // 逐个上传；失败时保留剩余文件在弹层里，已成功的任务已进列表
  while (pendingFiles.length) {
    const p = pendingFiles[0];
    const totalNow = pendingFiles.length;
    btn.textContent = totalNow > 1 ? `上传中（还剩 ${totalNow} 个）…` : '上传中…';

    const fd = new FormData();
    fd.append('file', p.file);
    fd.append('name', p.name.trim());
    fd.append('market', $('#fMarket').value || 'GLOBAL');
    fd.append('flow', $('#fFlow').value);
    fd.append('version', $('#fVersion').value.trim());
    fd.append('figma_url', $('#fFigma').value.trim());

    try {
      const res = await fetch('/tasks', { method: 'POST', body: fd });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))).detail;
        throw new Error(detail || `上传失败（HTTP ${res.status}）`);
      }
    } catch (err) {
      modalError.textContent = `「${p.file.name}」${String(err.message || err)}；其余文件未上传，可修改后重试`;
      modalError.hidden = false;
      updateModalFileLine();
      renderNameList();
      btn.disabled = false;
      btn.textContent = '继续上传';
      return;
    }
    pendingFiles.shift();
    refresh(true);
  }
  modal.close();
});

/* ---------- 筛选 ---------- */

['#filterMarket', '#filterStage', '#filterName'].forEach((sel) =>
  $(sel).addEventListener('input', () => refresh(true)));

function applyFilters(tasks) {
  const market = $('#filterMarket').value;
  const stage = $('#filterStage').value;
  const q = $('#filterName').value.trim().toLowerCase();
  return tasks.filter((t) =>
    (!market || t.market === market) &&
    (!stage || t.status === stage) &&
    (!q || t.name.toLowerCase().includes(q)));
}

/* ---------- 列表渲染 ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stepsHtml(status) {
  const st = STEP_STATE[status] || STEP_STATE.processing;
  return `<div class="steps">${STEPS.map((label, i) => {
    const cls = i < st.done ? 'step--done'
      : i === st.current ? (st.failed ? 'step--failed step--current' : 'step--current') : '';
    const mark = i < st.done ? '✓' : st.failed && i === st.current ? '✕' : i + 1;
    return `${i ? '<span class="step__bar" aria-hidden="true"></span>' : ''}
      <span class="step ${cls}"><span class="step__dot" aria-hidden="true">${mark}</span>${label}</span>`;
  }).join('')}</div>`;
}

function badgeHtml(t) {
  const s = STATUS[t.status] || STATUS.processing;
  const spin = t.status === 'processing'
    ? `<span class="badge__spin" aria-hidden="true"></span>${t.progress ?? 0}% · ` : '';
  return `<span class="badge badge--${s.cls}">${spin}${s.label}</span>`;
}

function actionsHtml(t) {
  switch (t.status) {
    case 'pending_review':
      return `<a class="btn btn--primary" href="/review/${t.id}/">进入复核</a>`;
    case 'reviewed':
      return `<a class="btn btn--primary" href="/inspect/${t.id}">开始走查</a>
              <a class="btn btn--ghost" href="/review/${t.id}/">查看复核</a>`;
    case 'report_generated':
      return `<a class="btn" href="/inspect/${t.id}">查看走查</a>
              <a class="btn btn--ghost" href="/review/${t.id}/">查看复核</a>`;
    case 'failed':
      return `<button class="btn" data-act="retry" data-id="${t.id}">重试</button>`;
    default:
      return '';
  }
}

function menuHtml(t) {
  return `
    <button class="optionbtn" data-act="menu" aria-label="更多操作" aria-expanded="false">⋯</button>
    <div class="taskmenu" hidden>
      ${['reviewed', 'report_generated'].includes(t.status) ? '<button type="button" data-act="export">导出图片</button>' : ''}
      <button type="button" data-act="delete" class="taskmenu__danger">删除任务</button>
    </div>`;
}

function metaHtml(t) {
  const time = (t.created_at || '').replace('T', ' ').slice(0, 16);
  const parts = [t.market, t.flow, t.version, time].filter(Boolean).map(esc);
  let html = parts.join('<span class="sep">·</span>');
  if (t.frame_total != null) {
    html += `<span class="sep">·</span><span class="task__stats">抽帧 ${t.frame_total} → 保留 ${t.frame_kept}</span>`;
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
  taskList.innerHTML = visible.map((t) => `
    <article class="task" data-id="${t.id}">
      <div class="task__main">
        <div class="task__top">
          <h3 class="task__name">${esc(t.name)}</h3>
          ${badgeHtml(t)}
        </div>
        <div class="task__meta">${metaHtml(t)}</div>
        ${stepsHtml(t.status)}
      </div>
      <div class="task__side">
        ${menuHtml(t)}
        <div class="task__quick">${actionsHtml(t)}</div>
        ${t.status === 'failed' && t.error ? `<div class="task__error" title="${esc(t.error)}">${esc(t.error)}</div>` : ''}
      </div>
    </article>`).join('')
    || (tasks.length ? '<div class="empty"><p>没有符合筛选条件的任务</p></div>' : '');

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
  return currentTasks.find((t) => t.id === taskId);
}

taskList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const card = btn.closest('.task');
  const taskId = card?.dataset.id;

  if (btn.dataset.act === 'inspect') {
    showToast('走查能力建设中，敬请期待');
  } else if (btn.dataset.act === 'retry') {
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
    if (!confirm(`删除任务「${task?.name || taskId}」？\n\n将删除该任务的视频、截图、manifest 和任务记录。此操作不可撤销。`)) return;
    btn.disabled = true;
    const res = await fetch(`/tasks/${taskId}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      const detail = await res?.json().catch(() => ({}));
      const message = res?.status === 405
        ? '删除失败：请重启 python3 app.py 后再试'
        : `删除失败：${detail?.detail || `HTTP ${res?.status || '网络错误'}`}`;
      showToast(message);
      btn.disabled = false;
      return;
    }
    showToast('任务已删除');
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
  exportCount.textContent = `${selected} / ${exportItems.length} 张已选择`;
  exportSelectAll.checked = exportItems.length > 0 && selected === exportItems.length;
  exportSelectAll.indeterminate = selected > 0 && selected < exportItems.length;
  btnDoExport.disabled = selected === 0;
  exportList.innerHTML = exportItems.map((item, i) => `
    <label class="exportitem">
      <input type="checkbox" data-i="${i}" ${item.selected ? 'checked' : ''} />
      <img src="/review/${exportTask.id}/keyframes/${encodeURIComponent(item.filename)}" alt="" loading="lazy" />
      <span>
        <strong>${String(i + 1).padStart(3, '0')}</strong>
        <small>${esc(item.labels || '未打标签')}</small>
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
  btnDoExport.textContent = '加载中…';
  exportList.innerHTML = '<div class="exportlist__empty">正在读取复核结果…</div>';
  $('#exportIntro').textContent = `将导出「${task.name}」中复核保留的图片，并按当前顺序命名。`;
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
      exportList.innerHTML = '<div class="exportlist__empty">没有复核保留的图片可导出。</div>';
    } else {
      renderExportList();
    }
  } catch {
    exportError.textContent = '读取复核结果失败，请稍后重试。';
    exportError.hidden = false;
  } finally {
    btnDoExport.textContent = '导出';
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
  btnDoExport.textContent = '导出中…';
  try {
    const res = await fetch(`/tasks/${exportTask.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filenames }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || '导出失败');
    lastExportDir = data.export_dir;
    exportPath.textContent = data.export_dir;
    exportResult.hidden = false;
    btnOpenExport.disabled = false;
    showToast(`已导出 ${data.count} 张图片`);
  } catch (err) {
    exportError.textContent = String(err.message || err);
    exportError.hidden = false;
  } finally {
    btnDoExport.textContent = '导出';
    btnDoExport.disabled = !exportItems.some((item) => item.selected);
  }
});

btnOpenExport.addEventListener('click', async () => {
  if (!lastExportDir) return;
  await fetch('/exports/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: lastExportDir }),
  }).catch(() => showToast('打开文件夹失败'));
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
  const sig = JSON.stringify(tasks)
    + $('#filterMarket').value + $('#filterStage').value + $('#filterName').value;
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

refresh(true);
setInterval(refresh, 3000);
