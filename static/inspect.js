/* 走查工作台：配对设置 -> 三视图对比 -> 差异确认 -> 问题清单 -> 生成报告 */
'use strict';

const $ = (sel) => document.querySelector(sel);
const taskId = location.pathname.split('/').filter(Boolean)[1];

let D = null;            // inspect-data：task / screenshots / designs / pairs / label_options
let pairMap = new Map(); // screenshot_file -> design_file（'' = 不配对）
let savedPairs = [];     // 已落库的配对（带 id）
let issues = [];
let cur = 0;             // 当前配对下标
let mode = 'side';       // side | overlay | diff
let view = { scale: 1, tx: 0, ty: 0 };
let diffs = [];          // 当前配对的机器差异
let meta = null;         // 当前配对图片尺寸 {shotW, shotH, designW, designH, longPage}
let activeDiff = null;

const TYPE_CN = { spacing: '间距', margin: '边距', alignment: '对齐' };

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function showToast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { t.hidden = true; }, 2400);
}
function setSave(state) {
  const el = $('#saveState');
  el.className = 'savestate' + (state === 'error' ? ' savestate--error' : '');
  el.textContent = { saved: '已保存', saving: '保存中…', error: '保存失败' }[state] || '';
}
async function api(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return res.json();
}

/* ================= 步骤切换 ================= */

function gotoStep(step) {
  if (step === 'compare' && !savedPairs.length) {
    showToast('先完成至少一组配对并保存');
    return;
  }
  $('#stepPair').hidden = step !== 'pair';
  $('#stepCompare').hidden = step !== 'compare';
  document.querySelectorAll('.stepper__btn').forEach((b) => {
    if (b.dataset.step === step) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  });
  if (step === 'compare') loadPair(cur);
}
document.querySelectorAll('.stepper__btn').forEach((b) =>
  b.addEventListener('click', () => gotoStep(b.dataset.step)));

/* ================= 步骤一：配对设置 ================= */

function designOf(file) { return D.designs.find((d) => d.file === file); }

function assignPair(shot, design) {
  pairMap.set(shot, design || '');
  renderPairStep();
}

function renderPairStep() {
  const pairedCount = [...pairMap.values()].filter(Boolean).length;
  $('#shotCount').textContent = `${D.screenshots.length} 张`;
  $('#pairCount').textContent = `已配对 ${pairedCount}`;
  $('#designCount').textContent = `${D.designs.length} 张`;

  $('#shotList').innerHTML = D.screenshots.map((s, i) => `
      <div class="pairrow shotrow" data-shot="${esc(s.file)}">
        <span class="pairrow__index">${i + 1}</span>
        <img class="pairrow__thumb" src="/data/${taskId}/keyframes/${encodeURIComponent(s.file)}" alt="" loading="lazy" data-zoom />
        <div class="pairrow__info">
          <div class="pairrow__name">${esc(s.file)}</div>
          <div class="pairrow__hint">${esc(s.label || '未使用标签配对')}</div>
        </div>
      </div>`).join('') || '<div class="drawer__empty">该任务没有复核保留的截图</div>';

  $('#pairSlotList').innerHTML = D.screenshots.map((s, i) => {
    const paired = pairMap.get(s.file) || '';
    const design = paired ? designOf(paired) : null;
    return `
      <div class="slotrow" data-shot="${esc(s.file)}">
        <div class="slotbox ${paired ? 'slotbox--filled' : ''}" data-slot role="button" tabindex="0"
             aria-label="为第 ${i + 1} 张截图选择设计稿">
          ${design ? `
            <img class="slotbox__thumb" src="/data/${taskId}/designs/${encodeURIComponent(design.file)}" alt="" loading="lazy" data-zoom />
            <span class="slotbox__meta">
              <strong>已配对</strong>
              <small>${esc(design.file)}</small>
            </span>
            <button class="slotbox__option" data-slotmenu type="button" aria-label="配对操作" aria-expanded="false">⋯</button>
            <div class="slotmenu" hidden>
              <button type="button" data-unpair>移除配对</button>
            </div>
          ` : `
            <span class="slotbox__empty">
              <strong aria-hidden="true">+</strong>
              <small>上传或拖入</small>
            </span>
          `}
        </div>
      </div>`;
  }).join('') || '<div class="drawer__empty">暂无可配对截图</div>';

  $('#designList').innerHTML = D.designs.map((d) => {
    const usedCount = D.screenshots.filter((s) => pairMap.get(s.file) === d.file).length;
    return `
      <article class="designcard ${usedCount ? 'designcard--used' : ''}" data-design="${esc(d.file)}" draggable="true">
        <img class="designcard__thumb" src="/data/${taskId}/designs/${encodeURIComponent(d.file)}" alt="" loading="lazy" data-zoom />
        <div class="designcard__info">
          <strong>${esc(d.file)}</strong>
          <span>${usedCount ? `已配 ${usedCount} 张` : '可拖拽配对'}</span>
        </div>
      </article>`;
  }).join('') || '<div class="drawer__empty">还没有设计稿，先上传到设计库</div>';

  const unpaired = D.screenshots.filter((s) => !pairMap.get(s.file)).length;
  $('#pairHint').textContent = unpaired ? `${unpaired} 张截图未配对，将不会进入机器对比` : '';
}

$('#pairSlotList').addEventListener('click', (e) => {
  if (e.target.closest('[data-zoom]')) return;
  const menuBtn = e.target.closest('[data-slotmenu]');
  if (menuBtn) {
    const menu = menuBtn.nextElementSibling;
    const willOpen = menu.hidden;
    closeSlotMenus(menu);
    menu.hidden = !willOpen;
    menuBtn.setAttribute('aria-expanded', String(willOpen));
    return;
  }
  const clear = e.target.closest('[data-unpair]');
  if (clear) {
    assignPair(clear.closest('.slotrow').dataset.shot, '');
    return;
  }
  const slot = e.target.closest('[data-slot]');
  if (!slot) return;
  pendingUploadShot = slot.closest('.slotrow').dataset.shot;
  designInput.click();
});

function closeSlotMenus(exceptMenu) {
  $('#pairSlotList').querySelectorAll('.slotmenu').forEach((menu) => {
    if (menu === exceptMenu) return;
    menu.hidden = true;
    menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
  });
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.slotbox')) closeSlotMenus();
});

$('#pairSlotList').addEventListener('dragover', (e) => {
  const row = e.target.closest('.slotrow');
  if (!row) return;
  e.preventDefault();
  row.querySelector('.slotbox')?.classList.add('slotbox--over');
});
$('#pairSlotList').addEventListener('dragleave', (e) => {
  e.target.closest('.slotrow')?.querySelector('.slotbox')?.classList.remove('slotbox--over');
});
$('#pairSlotList').addEventListener('drop', (e) => {
  const row = e.target.closest('.slotrow');
  if (!row) return;
  e.preventDefault();
  row.querySelector('.slotbox')?.classList.remove('slotbox--over');
  const design = e.dataTransfer.getData('text/plain');
  if (design) {
    if (!designOf(design)) { showToast('请从右侧设计库拖入设计稿'); return; }
    assignPair(row.dataset.shot, design);
  } else if (e.dataTransfer.files?.length) {
    uploadDesigns(e.dataTransfer.files, row.dataset.shot);
  }
});

$('#designList').addEventListener('dragstart', (e) => {
  const card = e.target.closest('[data-design]');
  if (!card) return;
  e.dataTransfer.setData('text/plain', card.dataset.design);
  e.dataTransfer.effectAllowed = 'copyMove';
});

// 缩略图点击放大
document.addEventListener('click', (e) => {
  const img = e.target.closest('[data-zoom]');
  if (!img) return;
  const wrap = document.createElement('div');
  wrap.className = 'zoomview';
  wrap.innerHTML = `<img src="${img.src}" alt="" />`;
  wrap.addEventListener('click', () => wrap.remove());
  document.body.appendChild(wrap);
});

/* 设计稿上传 */
const designDrop = $('#designDrop');
const designInput = $('#designInput');
let pendingUploadShot = '';
designDrop.addEventListener('click', () => { pendingUploadShot = ''; designInput.click(); });
designDrop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pendingUploadShot = ''; designInput.click(); }
});
['dragenter', 'dragover'].forEach((ev) => designDrop.addEventListener(ev, (e) => {
  e.preventDefault(); designDrop.classList.add('dz--over');
}));
['dragleave', 'drop'].forEach((ev) => designDrop.addEventListener(ev, (e) => {
  e.preventDefault(); designDrop.classList.remove('dz--over');
}));
designDrop.addEventListener('drop', (e) => uploadDesigns(e.dataTransfer.files));
designInput.addEventListener('change', () => {
  uploadDesigns(designInput.files, pendingUploadShot);
  pendingUploadShot = '';
  designInput.value = '';
});

async function uploadDesigns(fileList, targetShot = '') {
  const files = [...fileList].filter((f) => /\.(png|jpe?g)$/i.test(f.name));
  if (!files.length) { showToast('只支持 PNG / JPG'); return; }
  const fd = new FormData();
  files.forEach((f) => fd.append('files', f));
  setSave('saving');
  try {
    const res = await api(`/api/tasks/${taskId}/designs`, { method: 'POST', body: fd });
    D.designs = res.designs;
    if (targetShot && res.saved?.[0]) {
      assignPair(targetShot, res.saved[0]);
    } else {
      renderPairStep();
    }
    setSave('saved');
  } catch (err) {
    setSave('error');
    showToast(`上传失败：${err.message}`);
  }
}

/* 保存配对 */
$('#btnSavePairs').addEventListener('click', async () => {
  const pairs = D.screenshots
    .filter((s) => pairMap.get(s.file))
    .map((s) => ({
      screenshot_file: s.file,
      design_file: pairMap.get(s.file),
      page_label: s.label || designOf(pairMap.get(s.file))?.label || '',
    }));
  if (!pairs.length) { showToast('还没有任何配对：至少给一张截图选择设计稿'); return; }
  setSave('saving');
  try {
    const res = await api(`/api/tasks/${taskId}/pairs`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        figma_url: $('#figmaUrl').value.trim(),
        designs: D.designs,
        pairs,
      }),
    });
    savedPairs = res.pairs;
    cur = Math.min(cur, savedPairs.length - 1);
    setSave('saved');
    gotoStep('compare');
  } catch (err) {
    setSave('error');
    showToast(`保存失败：${err.message}`);
  }
});

/* ================= 步骤二：对比走查 ================= */

const stageLeft = $('#stageLeft');
const stageRight = $('#stageRight');

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片加载失败 ${src}`));
    img.src = src;
  });
}

async function loadPair(idx) {
  if (!savedPairs.length) return;
  cur = Math.max(0, Math.min(savedPairs.length - 1, idx));
  const p = savedPairs[cur];
  $('#pairLabel').textContent = `${cur + 1} / ${savedPairs.length} · ${p.page_label || '未指定'}`;
  hideDiffCard();
  stageLeft.innerHTML = stageRight.innerHTML = '<div class="stage__tx"></div>';

  let shotImg, designImg;
  try {
    [shotImg, designImg] = await Promise.all([
      loadImage(`/data/${taskId}/keyframes/${encodeURIComponent(p.screenshot_file)}`),
      loadImage(`/data/${taskId}/designs/${encodeURIComponent(p.design_file)}`),
    ]);
  } catch (err) { showToast(err.message); return; }

  // 设计稿等宽归一到截图宽度，双侧共用同一变换即可保持视觉同步
  const shotW = shotImg.naturalWidth, shotH = shotImg.naturalHeight;
  const designH = shotW * (designImg.naturalHeight / designImg.naturalWidth);
  meta = { shotW, shotH, designH, longPage: shotH / shotW > 2.5 };

  shotImg.width = shotW;
  designImg.width = shotW;
  stageLeft.firstChild.appendChild(shotImg);
  stageRight.firstChild.appendChild(designImg);

  try {
    diffs = (await api(`/api/pairs/${p.id}/diffs`)).diffs;
  } catch { diffs = []; }

  fitView();
  applyMode();
}

$('#prevPair').addEventListener('click', () => loadPair(cur - 1));
$('#nextPair').addEventListener('click', () => loadPair(cur + 1));

/* 视图模式 */
function applyMode() {
  document.querySelectorAll('.modebtn').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('#opacityWrap').hidden = mode !== 'overlay';
  $('#panelRight').classList.toggle('panel--hidden', mode === 'overlay');
  $('#longNotice').hidden = !(mode === 'diff' && meta?.longPage);

  // 叠加：把设计稿以半透明覆盖进左侧变换层
  const old = stageLeft.querySelector('.stage__overlayimg');
  if (old) old.remove();
  if (mode === 'overlay') {
    const designImg = stageRight.querySelector('img');
    if (designImg) {
      const clone = designImg.cloneNode();
      clone.className = 'stage__overlayimg';
      clone.style.opacity = $('#opacity').value / 100;
      stageLeft.firstChild.appendChild(clone);
    }
  }
  renderMarkers();
  applyView();
}
document.querySelectorAll('.modebtn').forEach((b) =>
  b.addEventListener('click', () => { mode = b.dataset.mode; applyMode(); }));

$('#opacity').addEventListener('input', () => {
  $('#opacityVal').textContent = `${$('#opacity').value}%`;
  const overlay = stageLeft.querySelector('.stage__overlayimg');
  if (overlay) overlay.style.opacity = $('#opacity').value / 100;
});

/* 同步缩放平移 */
function fitView() {
  const r = stageLeft.getBoundingClientRect();
  const contentH = Math.max(meta.shotH, mode === 'overlay' ? meta.designH : 0);
  const scale = Math.min(r.width / meta.shotW, r.height / contentH) * 0.92 || 1;
  view = {
    scale,
    tx: (r.width - meta.shotW * scale) / 2,
    ty: Math.max((r.height - meta.shotH * scale) / 2, 12),
  };
  applyView();
}
$('#btnZoomReset').addEventListener('click', fitView);

function applyView() {
  document.querySelectorAll('.stage__tx').forEach((el) => {
    el.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`;
  });
  // 标记点尺寸不随画布缩放
  document.querySelectorAll('.marker').forEach((m) => {
    m.style.transform = `translate(-50%, -50%) scale(${1 / view.scale})`;
  });
}

[stageLeft, stageRight].forEach((stage) => {
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const f = Math.exp(-e.deltaY * 0.0015);
    const next = Math.min(8, Math.max(0.05, view.scale * f));
    const real = next / view.scale;
    const r = stage.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    view.tx = px - (px - view.tx) * real;
    view.ty = py - (py - view.ty) * real;
    view.scale = next;
    applyView();
  }, { passive: false });

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.marker')) return;
    stage.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
    const move = (ev) => {
      view.tx = start.tx + ev.clientX - start.x;
      view.ty = start.ty + ev.clientY - start.y;
      applyView();
    };
    const up = () => {
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('pointerup', up);
    };
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
  });
});

/* 差异标记点 */
function renderMarkers() {
  document.querySelectorAll('.marker').forEach((m) => m.remove());
  if (mode !== 'diff' || meta?.longPage) return;
  diffs.forEach((d, i) => {
    [[stageLeft, d.bbox_screenshot, meta.shotH], [stageRight, d.bbox_design, meta.designH]]
      .forEach(([stage, bbox, imgH]) => {
        const m = document.createElement('button');
        m.className = `marker marker--${d.status}`;
        m.textContent = i + 1;
        m.dataset.diff = d.id;
        m.setAttribute('aria-label', `差异 ${i + 1}：${TYPE_CN[d.type] || d.type}`);
        m.style.left = `${(bbox[0] + bbox[2] / 2) * meta.shotW}px`;
        m.style.top = `${(bbox[1] + bbox[3] / 2) * imgH}px`;
        stage.firstChild.appendChild(m);
      });
  });
  applyView();
}

document.addEventListener('click', (e) => {
  const m = e.target.closest('.marker');
  if (m) { showDiffCard(diffs.find((d) => d.id === m.dataset.diff), e.clientX, e.clientY); return; }
  if (!e.target.closest('.diffcard')) hideDiffCard();
});

/* 差异详情卡 */
function showDiffCard(diff, x, y) {
  if (!diff) return;
  activeDiff = diff;
  const card = $('#diffCard');
  $('#dcTitle').textContent = `${TYPE_CN[diff.type] || diff.type}差异`;
  $('#dcExpected').textContent = `${diff.expected} ${diff.unit}`;
  $('#dcMeasured').textContent = `${diff.measured} ${diff.unit}`;
  $('#dcConfidence').textContent = `${Math.round(diff.confidence * 100)}%`;
  $('#dcNote').value = diff.note || '';
  const sev = document.querySelector(`input[name="dcSev"][value="${diff.severity || 'P2'}"]`);
  if (sev) sev.checked = true;
  card.hidden = false;
  const w = 290, h = card.offsetHeight + 12 || 220;
  card.style.left = `${Math.min(x + 8, innerWidth - w)}px`;
  card.style.top = `${Math.min(y + 8, innerHeight - h)}px`;
}
function hideDiffCard() { $('#diffCard').hidden = true; activeDiff = null; }
$('#dcClose').addEventListener('click', hideDiffCard);

async function patchDiff(body) {
  if (!activeDiff) return;
  setSave('saving');
  try {
    const updated = await api(`/api/diffs/${activeDiff.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const i = diffs.findIndex((d) => d.id === updated.id);
    if (i >= 0) diffs[i] = updated;
    setSave('saved');
    hideDiffCard();
    renderMarkers();
    await loadIssues();
  } catch (err) {
    setSave('error');
    showToast(err.message);
  }
}
$('#dcConfirm').addEventListener('click', () => patchDiff({
  status: 'confirmed',
  severity: document.querySelector('input[name="dcSev"]:checked')?.value || 'P2',
  note: $('#dcNote').value,
}));
$('#dcIgnore').addEventListener('click', () => patchDiff({
  status: 'ignored',
  ignore_reason: $('#dcIgnoreReason').value,
}));

/* ================= 问题清单抽屉 ================= */

$('#btnDrawer').addEventListener('click', () => {
  const drawer = $('#drawer');
  drawer.hidden = !drawer.hidden;
  $('#btnDrawer').setAttribute('aria-expanded', String(!drawer.hidden));
});

async function loadIssues() {
  issues = await api(`/api/tasks/${taskId}/issues`).catch(() => []);
  const p1 = issues.filter((i) => i.severity === 'P1').length;
  const p2 = issues.filter((i) => i.severity === 'P2').length;
  $('#issueStats').innerHTML =
    `已确认问题 ${issues.length}<span class="sev sev--p1">P1 ×${p1}</span><span class="sev sev--p2">P2 ×${p2}</span>`;
  $('#issueList').innerHTML = issues.map((i) => `
    <div class="issue">
      <div class="issue__top">
        <span class="sev sev--${i.severity.toLowerCase()}">${i.severity}</span>
        ${i.page_label ? `<span class="issue__page">${esc(i.page_label)}</span>` : ''}
        <button class="issue__del" data-issue="${i.id}" aria-label="删除该问题">✕</button>
      </div>
      <div>${esc(i.description)}</div>
      ${i.note ? `<div class="issue__note">备注：${esc(i.note)}</div>` : ''}
      <div class="issue__src">${i.source === 'manual' ? '人工记录' : '机器标注'}</div>
    </div>`).join('') || '<div class="drawer__empty">还没有确认的问题</div>';
}

$('#issueList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-issue]');
  if (!btn) return;
  try {
    await api(`/api/issues/${btn.dataset.issue}`, { method: 'DELETE' });
    // 机器标注的问题删除后，对应标记回到待处理
    const p = savedPairs[cur];
    if (p) diffs = (await api(`/api/pairs/${p.id}/diffs`).catch(() => ({ diffs }))).diffs;
    renderMarkers();
    await loadIssues();
  } catch (err) { showToast(err.message); }
});

/* 手动添加问题 */
$('#btnManualIssue').addEventListener('click', () => {
  const labels = [...new Set(savedPairs.map((p) => p.page_label).concat(D.label_options).filter(Boolean))];
  $('#miPage').innerHTML = ['<option value="">未指定</option>']
    .concat(labels.map((l) => `<option>${esc(l)}</option>`)).join('');
  const p = savedPairs[cur];
  if (p?.page_label) $('#miPage').value = p.page_label;
  $('#miDesc').value = '';
  $('#miError').hidden = true;
  $('#manualModal').showModal();
});
$('#miCancel').addEventListener('click', () => $('#manualModal').close());
$('#manualForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api(`/api/tasks/${taskId}/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        page_label: $('#miPage').value,
        description: $('#miDesc').value.trim(),
        severity: $('#miSev').value,
      }),
    });
    $('#manualModal').close();
    await loadIssues();
  } catch (err) {
    $('#miError').textContent = err.message;
    $('#miError').hidden = false;
  }
});

/* 生成报告 */
$('#btnReport').addEventListener('click', async () => {
  if (!issues.length && !confirm('问题清单为空，确定生成走查报告？')) return;
  try {
    await api(`/api/tasks/${taskId}/report`, { method: 'POST' });
    $('#btnReport').textContent = '已生成（报告页建设中）';
    showToast('任务状态已置为「报告已生成」');
  } catch (err) { showToast(err.message); }
});

/* ================= 启动 ================= */

(async function boot() {
  try {
    D = await api(`/api/tasks/${taskId}/inspect-data`);
  } catch (err) {
    document.body.innerHTML = `<div class="empty" style="margin:80px auto;max-width:420px">
      加载失败：${esc(err.message)}<br/><a href="/">← 返回任务台</a></div>`;
    return;
  }
  $('#taskName').textContent = D.task.name;
  document.title = `走查 · ${D.task.name}`;
  $('#figmaUrl').value = D.task.figma_url || '';

  savedPairs = D.pairs;
  pairMap = new Map(D.screenshots.map((s) => [s.file, '']));
  savedPairs.forEach((p) => pairMap.set(p.screenshot_file, p.design_file));
  renderPairStep();
  await loadIssues();
  if (D.task.status === 'report_generated') $('#btnReport').textContent = '已生成（报告页建设中）';
  gotoStep('pair');
})();
