import { FamilyTreeStore } from './model.js';
import { exportPeopleToCsv, downloadCsvFile, parseCsvToPeople } from './csv.js';
import { FamilyTreeRenderer } from './renderer.js';
import { buildClanSubgraph, buildMainViewPeople, getClanLabel } from './layout.js';
import { computeKinshipMap, buildUnknownPersonClue } from './kinship.js';

const HOME_ANCHOR_KEY = 'hanfamilytree_home_anchor_v1';

const store = new FamilyTreeStore();
let appMode = 'edit'; // 'edit' | 'view'
let kinshipRootId = null; // Reference person ("나") in View mode
let selectedIds = new Set();
let selectedId = null;
let selectModeActive = false;
let homePersonId = null; // Main family anchor so returning from a spouse's clan never flips the main tree
let clanFocalId = null; // null = main family view, string = focal person's clan view
let clanHistory = [];
let toastTimer = null;

// DOM references
const appShellEl = document.getElementById('app-shell');
const btnModeEdit = document.getElementById('btn-mode-edit');
const btnModeView = document.getElementById('btn-mode-view');
const viewKinshipBar = document.getElementById('view-kinship-bar');
const viewKinshipText = document.getElementById('view-kinship-text');
const btnClearKinship = document.getElementById('btn-clear-kinship');
const unknownCountBadge = document.getElementById('unknown-count-badge');
const unknownTotalCount = document.getElementById('unknown-total-count');
const unknownListEl = document.getElementById('unknown-list');

const svgEl = document.getElementById('tree-svg');
const emptyStateEl = document.getElementById('empty-state');
const clanBannerEl = document.getElementById('clan-banner');
const clanBannerTitle = document.getElementById('clan-banner-title');
const clanBannerSub = document.getElementById('clan-banner-sub');
const btnClanBack = document.getElementById('btn-clan-back');
const btnClanAll = document.getElementById('btn-clan-all');
const noSelectionEl = document.getElementById('no-selection');
const multiSelectionPanelEl = document.getElementById('multi-selection-panel');
const multiPanelTitle = document.getElementById('multi-panel-title');
const multiPanelList = document.getElementById('multi-panel-list');
const btnPanelBatchDelete = document.getElementById('btn-panel-batch-delete');
const btnPanelClearSelection = document.getElementById('btn-panel-clear-selection');
const multiSelectBarEl = document.getElementById('multi-select-bar');
const multiSelectCountEl = document.getElementById('multi-select-count');
const btnBatchDelete = document.getElementById('btn-batch-delete');
const btnClearSelection = document.getElementById('btn-clear-selection');
const btnToggleSelectMode = document.getElementById('btn-toggle-select-mode');
const personEditorEl = document.getElementById('person-editor');

const editorIdBadge = document.getElementById('editor-id-badge');
const photoPreviewFrame = document.getElementById('photo-preview-frame');
const photoPreviewImg = document.getElementById('photo-preview-img');
const photoPlaceholder = document.getElementById('photo-placeholder');
const btnUploadPhoto = document.getElementById('btn-upload-photo');
const btnRemovePhoto = document.getElementById('btn-remove-photo');
const inputPhotoFile = document.getElementById('input-photo-file');

const personForm = document.getElementById('person-form');
const fieldName = document.getElementById('field-name');
const fieldGenderRadios = document.querySelectorAll('input[name="gender"]');
const fieldDeceased = document.getElementById('field-deceased');
const fieldBirth = document.getElementById('field-birth');
const fieldDeath = document.getElementById('field-death');
const fieldNote = document.getElementById('field-note');
const relationSummaryEl = document.getElementById('relation-summary');

const btnAddSpouse = document.getElementById('btn-add-spouse');
const btnAddChild = document.getElementById('btn-add-child');
const btnAddParent = document.getElementById('btn-add-parent');
const btnAddSibling = document.getElementById('btn-add-sibling');
const btnLinkChild = document.getElementById('btn-link-child');
const btnLinkParent = document.getElementById('btn-link-parent');
const btnLinkSibling = document.getElementById('btn-link-sibling');
const btnDeletePerson = document.getElementById('btn-delete-person');
const siblingOrderBar = document.getElementById('sibling-order-bar');
const siblingOrderStatus = document.getElementById('sibling-order-status');
const btnSiblingLeft = document.getElementById('btn-sibling-left');
const btnSiblingRight = document.getElementById('btn-sibling-right');

// Link Modal references
const linkModalEl = document.getElementById('link-modal');
const linkModalTitle = document.getElementById('link-modal-title');
const linkModalDesc = document.getElementById('link-modal-desc');
const inputModalSearch = document.getElementById('input-modal-search');
const linkModalList = document.getElementById('link-modal-list');
const btnCloseModal = document.getElementById('btn-close-modal');
const btnCancelModal = document.getElementById('btn-cancel-modal');
let activeLinkMode = null; // 'child' | 'parent' | 'sibling' | null

const btnAddRoot = document.getElementById('btn-add-root');
const btnEmptyAdd = document.getElementById('btn-empty-add');
const btnEmptySample = document.getElementById('btn-empty-sample');
const btnLoadSample = document.getElementById('btn-load-sample');
const btnClearAll = document.getElementById('btn-clear-all');
const chkCsvPhotos = document.getElementById('chk-csv-photos');
const btnExportCsv = document.getElementById('btn-export-csv');
const btnImportCsv = document.getElementById('btn-import-csv');
const inputImportCsv = document.getElementById('input-import-csv');
const btnExportPng = document.getElementById('btn-export-png');

const btnZoomIn = document.getElementById('btn-zoom-in');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnZoomFit = document.getElementById('btn-zoom-fit');

const totalCountEl = document.getElementById('total-count');
const dataTableBody = document.getElementById('data-table-body');
const tabButtons = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const toastEl = document.getElementById('toast');

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2600);
}

const renderer = new FamilyTreeRenderer(svgEl, {
  onSelectPerson(id) {
    if (appMode === 'view') {
      setKinshipRoot(id);
      return;
    }
    selectPerson(id);
  },
  onSelectionChange(ids) {
    if (appMode === 'view') {
      if (!ids || ids.length === 0) setKinshipRoot(null);
      else setKinshipRoot(ids[0]);
      return;
    }
    setSelection(ids);
  },
  onOpenClan(personId) {
    openClanView(personId);
  },
});

function setAppMode(mode) {
  appMode = mode === 'view' ? 'view' : 'edit';
  const isView = appMode === 'view';

  appShellEl.classList.toggle('view-mode', isView);
  btnModeEdit.classList.toggle('active', !isView);
  btnModeView.classList.toggle('active', isView);
  viewKinshipBar.classList.toggle('hidden', !isView);

  if (isView) {
    if (selectModeActive) toggleSelectMode(false);
    // If a person was selected in Edit mode, adopt them as initial reference person
    if (!kinshipRootId && selectedId && store.get(selectedId)) {
      kinshipRootId = selectedId;
    }
    multiSelectBarEl.classList.add('hidden');
  }

  renderAll();
  requestAnimationFrame(() => renderer.fitToView());
}

function setKinshipRoot(personId) {
  if (personId && store.get(personId)) {
    kinshipRootId = personId;
    selectedIds = new Set([personId]);
    selectedId = personId;
  } else {
    kinshipRootId = null;
    selectedIds = new Set();
    selectedId = null;
  }
  renderAll();
}

function openClanView(personId, { pushHistory = true } = {}) {
  const person = store.get(personId);
  if (!person) return;

  if (pushHistory && clanFocalId !== personId) {
    clanHistory.push(clanFocalId);
  }
  clanFocalId = personId;
  setSelection([personId]);
  requestAnimationFrame(() => renderer.fitToView());
  showToast(`${getClanLabel(person.name)} 가계도로 이동했습니다.`);
}

function goClanBack() {
  if (clanHistory.length === 0) {
    exitClanView();
    return;
  }
  const prev = clanHistory.pop();
  clanFocalId = prev && store.get(prev) ? prev : null;
  if (clanFocalId) {
    setSelection([clanFocalId]);
  } else {
    renderAll();
  }
  requestAnimationFrame(() => renderer.fitToView());
}

function exitClanView() {
  clanFocalId = null;
  clanHistory = [];
  renderAll();
  requestAnimationFrame(() => renderer.fitToView());
}

function setSelection(ids, { focusName = false } = {}) {
  const validIds = (ids || []).filter((id) => store.get(id));
  selectedIds = new Set(validIds);
  selectedId = validIds.length === 1 ? validIds[0] : null;
  renderAll();

  if (validIds.length > 0) {
    switchTab('inspector');
    if (focusName && selectedId) {
      fieldName.focus();
      fieldName.select();
    }
  }
}

function selectPerson(id, { focusName = false } = {}) {
  setSelection(id ? [id] : [], { focusName });
}

function toggleSelectMode(forceState) {
  selectModeActive = typeof forceState === 'boolean' ? forceState : !selectModeActive;
  renderer.setInteractionMode(selectModeActive ? 'select' : 'pan');
  btnToggleSelectMode.classList.toggle('btn-mode-active', selectModeActive);
  btnToggleSelectMode.textContent = selectModeActive ? '⬚ 블럭 선택 중' : '⬚ 블럭 선택';
  if (selectModeActive) {
    showToast('블럭 선택 모드: 캔버스를 드래그해 여러 인물을 선택하세요.');
  }
}

function deleteSelectedPeople() {
  const ids = Array.from(selectedIds).filter((id) => store.get(id));
  if (ids.length === 0) return;

  const names = ids.map((id) => store.get(id)?.name || id);
  const preview = names.length <= 4 ? names.join(', ') : `${names.slice(0, 4).join(', ')} 외 ${names.length - 4}명`;
  const msg =
    ids.length === 1
      ? `"${names[0]}" 인물을 삭제하시겠습니까?`
      : `선택한 ${ids.length}명(${preview})을 모두 삭제하시겠습니까?`;

  if (!confirm(msg)) return;
  const count = store.deletePeople(ids);
  selectedIds.clear();
  selectedId = null;
  renderAll();
  showToast(`${count}명의 인물을 삭제했습니다.`);
}

function switchTab(tabName) {
  tabButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  tabContents.forEach((el) => {
    el.classList.toggle('active', el.id === `tab-${tabName}`);
  });
}

function renderInspector() {
  const validSelected = Array.from(selectedIds).filter((id) => store.get(id));

  // Floating bar on canvas whenever 2+ people are selected (or 1+ while in block select mode)
  const showFloatingBar = validSelected.length >= 2 || (selectModeActive && validSelected.length >= 1);
  multiSelectBarEl.classList.toggle('hidden', !showFloatingBar);
  if (showFloatingBar) {
    multiSelectCountEl.textContent = `${validSelected.length}명 선택됨`;
    btnBatchDelete.textContent = `선택 삭제 (${validSelected.length}명)`;
  }

  if (validSelected.length >= 2) {
    noSelectionEl.classList.add('hidden');
    personEditorEl.classList.add('hidden');
    multiSelectionPanelEl.classList.remove('hidden');

    multiPanelTitle.textContent = `${validSelected.length}명의 인물이 선택됨`;
    btnPanelBatchDelete.textContent = `선택한 ${validSelected.length}명 모두 삭제`;
    multiPanelList.innerHTML = '';

    for (const id of validSelected) {
      const p = store.get(id);
      if (!p) continue;
      const li = document.createElement('li');
      const shapeClass = p.isDeceased ? 'deceased' : p.gender === 'F' ? 'female' : 'male';
      li.innerHTML = `
        <span style="display:inline-flex;align-items:center;gap:8px;">
          <span class="legend-shape ${shapeClass}"></span>
          <strong>${escapeHtml(p.name)}</strong>${p.isDeceased ? ' (故)' : ''}
        </span>
        <code>${p.id}</code>
      `;
      multiPanelList.appendChild(li);
    }
    return;
  }

  multiSelectionPanelEl.classList.add('hidden');

  const person = selectedId ? store.get(selectedId) : null;
  if (!person) {
    noSelectionEl.classList.remove('hidden');
    personEditorEl.classList.add('hidden');
    return;
  }

  noSelectionEl.classList.add('hidden');
  personEditorEl.classList.remove('hidden');

  editorIdBadge.textContent = `ID: ${person.id}`;

  // Avoid clobbering cursor position if user is actively typing in a field
  if (document.activeElement !== fieldName) fieldName.value = person.name;
  if (document.activeElement !== fieldBirth) fieldBirth.value = person.birthYear;
  if (document.activeElement !== fieldDeath) fieldDeath.value = person.deathYear;
  if (document.activeElement !== fieldNote) fieldNote.value = person.note;

  fieldGenderRadios.forEach((radio) => {
    radio.checked = radio.value === person.gender;
  });
  fieldDeceased.checked = person.isDeceased;

  // Photo preview frame style matches gender & deceased status
  photoPreviewFrame.className = `photo-preview ${person.gender === 'F' ? 'female' : 'male'}${
    person.isDeceased ? ' deceased' : ''
  }`;

  if (person.photoDataUrl) {
    photoPreviewImg.src = person.photoDataUrl;
    photoPreviewImg.classList.remove('hidden');
    photoPlaceholder.classList.add('hidden');
    btnRemovePhoto.classList.remove('hidden');
  } else {
    photoPreviewImg.removeAttribute('src');
    photoPreviewImg.classList.add('hidden');
    photoPlaceholder.classList.remove('hidden');
    btnRemovePhoto.classList.add('hidden');
  }

  // Disable "+ 부모 추가" & "부모 설정" if already has 2 parents
  btnAddParent.disabled = person.parentIds.length >= 2;
  btnLinkParent.disabled = person.parentIds.length >= 2;

  // Sibling order controls
  const siblings = store.getSiblings(person.id);
  if (siblings.length >= 2) {
    const rank = siblings.findIndex((s) => s.id === person.id);
    siblingOrderBar.classList.remove('hidden');
    siblingOrderStatus.textContent = `${rank + 1}번째 / 총 ${siblings.length}명`;
    btnSiblingLeft.disabled = rank <= 0;
    btnSiblingRight.disabled = rank >= siblings.length - 1;
  } else {
    siblingOrderBar.classList.add('hidden');
  }

  // Relation summary
  const spouses = store.getSpouses(person.id).map((s) => `${displayName(s)}(${s.id})`);
  const parents = store.getParents(person.id).map((p) => `${displayName(p)}(${p.id})`);
  const otherSiblings = siblings.filter((s) => s.id !== person.id).map((s) => `${displayName(s)}(${s.id})`);
  const children = store.getChildren(person.id).map((c) => `${displayName(c)}(${c.id})`);

  relationSummaryEl.innerHTML = `
    <div><strong>배우자:</strong> ${spouses.length ? spouses.join(', ') : '없음'}</div>
    <div><strong>부모:</strong> ${parents.length ? parents.join(', ') : '없음'}</div>
    <div><strong>형제/자매:</strong> ${otherSiblings.length ? otherSiblings.join(', ') : '없음'}</div>
    <div><strong>자녀:</strong> ${children.length ? children.join(', ') : '없음'}</div>
  `;
}

function displayName(person) {
  if (!person) return '';
  const trimmed = (person.name || '').trim();
  return trimmed || '(이름 미상)';
}

function renderUnknownList() {
  const allPeople = store.getAll();
  const unknowns = allPeople.filter((p) => !(p.name || '').trim());

  unknownTotalCount.textContent = String(unknowns.length);
  unknownCountBadge.textContent = String(unknowns.length);
  unknownCountBadge.classList.toggle('hidden', unknowns.length === 0);

  unknownListEl.innerHTML = '';
  if (unknowns.length === 0) {
    unknownListEl.innerHTML =
      '<div class="unknown-empty">이름이 비어 있는 인물이 없습니다.<br/>인물 편집에서 이름을 비워두면 이곳에 표시됩니다.</div>';
    return;
  }

  for (const p of unknowns) {
    const clue = buildUnknownPersonClue(allPeople, p.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'unknown-card';

    const shapeClass = p.isDeceased ? 'deceased' : p.gender === 'F' ? 'female' : 'male';
    const subParts = [p.id, p.gender === 'M' ? '남성' : '여성', p.isDeceased ? '故 사망' : '', p.note].filter(Boolean);

    btn.innerHTML = `
      <div class="unknown-card-main">
        <span class="legend-shape ${shapeClass}"></span>
        <div class="unknown-card-info">
          <span class="unknown-card-clue">${escapeHtml(clue)}</span>
          <span class="unknown-card-sub">${escapeHtml(subParts.join(' · '))}</span>
        </div>
      </div>
      <span class="legend-unknown-badge">?</span>
    `;

    btn.addEventListener('click', () => {
      // If currently in a clan view that doesn't include this person, exit clan view so user sees them
      if (clanFocalId) {
        const sub = buildClanSubgraph(store.getAll(), clanFocalId);
        if (!sub.some((x) => x.id === p.id)) {
          clanFocalId = null;
          clanHistory = [];
        }
      }
      selectPerson(p.id, { focusName: true });
    });

    unknownListEl.appendChild(btn);
  }
}

function renderDataTable() {
  const people = store.getAll();
  totalCountEl.textContent = String(people.length);
  dataTableBody.innerHTML = '';

  for (const p of people) {
    const tr = document.createElement('tr');
    if (selectedIds.has(p.id)) tr.classList.add('selected-row');

    const spouseNames = p.spouseIds
      .map((sid) => displayName(store.get(sid)) || sid)
      .join(', ');
    const parentNames = p.parentIds
      .map((pid) => displayName(store.get(pid)) || pid)
      .join(', ');

    const isBlank = !(p.name || '').trim();
    const nameHtml = isBlank
      ? '<span style="color:#d97706;font-weight:700;">? 미상</span>'
      : `<strong>${escapeHtml(p.name)}</strong>`;

    tr.innerHTML = `
      <td><code>${p.id}</code></td>
      <td>${nameHtml}</td>
      <td>
        <span class="pill ${p.gender === 'F' ? 'pill-female' : 'pill-male'}">
          ${p.gender === 'F' ? '● 여' : '■ 남'}
        </span>
      </td>
      <td>
        <span class="pill ${p.isDeceased ? 'pill-deceased' : 'pill-alive'}">
          ${p.isDeceased ? '故 사망' : '생존'}
        </span>
      </td>
      <td>${escapeHtml(spouseNames || '-')}</td>
      <td>${escapeHtml(parentNames || '-')}</td>
      <td>${p.siblingOrder != null ? p.siblingOrder : '-'}</td>
      <td>${p.photoDataUrl ? '있음' : '-'}</td>
    `;

    tr.addEventListener('click', () => {
      selectPerson(p.id);
    });
    dataTableBody.appendChild(tr);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setHomePersonId(id) {
  homePersonId = id || null;
  try {
    if (homePersonId) localStorage.setItem(HOME_ANCHOR_KEY, homePersonId);
    else localStorage.removeItem(HOME_ANCHOR_KEY);
  } catch {
    // ignore storage errors
  }
}

function resolveHomePersonId(allPeople) {
  if (allPeople.length === 0) return null;
  if (homePersonId && store.get(homePersonId)) return homePersonId;
  try {
    const saved = localStorage.getItem(HOME_ANCHOR_KEY);
    if (saved && store.get(saved)) {
      homePersonId = saved;
      return homePersonId;
    }
  } catch {
    // ignore
  }
  homePersonId = allPeople[0].id;
  setHomePersonId(homePersonId);
  return homePersonId;
}

function renderAll() {
  const allPeople = store.getAll();
  emptyStateEl.classList.toggle('hidden', allPeople.length > 0);

  // If focal person was deleted, fall back to main view
  if (clanFocalId && !store.get(clanFocalId)) {
    clanFocalId = null;
    clanHistory = [];
  }
  if (kinshipRootId && !store.get(kinshipRootId)) {
    kinshipRootId = null;
  }

  let visiblePeople = allPeople;
  const layoutOptions = {};

  if (clanFocalId) {
    const focal = store.get(clanFocalId);
    visiblePeople = buildClanSubgraph(allPeople, clanFocalId);
    layoutOptions.focalPersonId = clanFocalId;

    clanBannerEl.classList.remove('hidden');
    clanBannerTitle.textContent = `🏠 ${getClanLabel(focal.name)}`;
    clanBannerSub.textContent = `${displayName(focal)} 본가 및 이하 가족`;
    btnClanBack.classList.toggle('hidden', clanHistory.length === 0);
  } else {
    const anchorId = resolveHomePersonId(allPeople);
    if (anchorId) {
      visiblePeople = buildMainViewPeople(allPeople, anchorId);
      layoutOptions.focalPersonId = anchorId;
    }
    clanBannerEl.classList.add('hidden');
  }

  // In View mode, compute Korean kinship labels from the full CSV/store graph
  if (appMode === 'view') {
    if (kinshipRootId && store.get(kinshipRootId)) {
      const rootPerson = store.get(kinshipRootId);
      layoutOptions.kinshipMap = computeKinshipMap(allPeople, kinshipRootId);
      layoutOptions.kinshipRootId = kinshipRootId;
      viewKinshipText.textContent = `기준인: ${displayName(rootPerson)} (나) · 다른 인물을 클릭하면 기준인이 바뀝니다`;
      btnClearKinship.classList.remove('hidden');
    } else {
      viewKinshipText.textContent = '그래프에서 기준인을 클릭하면 가족 호칭이 표시됩니다';
      btnClearKinship.classList.add('hidden');
    }
  }

  const activeHighlightIds = appMode === 'view' ? (kinshipRootId ? new Set([kinshipRootId]) : new Set()) : selectedIds;
  renderer.render(visiblePeople, activeHighlightIds, layoutOptions);
  if (appMode === 'edit') {
    renderInspector();
    renderUnknownList();
    renderDataTable();
  }
}

/**
 * Center-crop & resize uploaded face photo into a compact square JPEG data URL
 */
function processPhotoFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('이미지 파일을 읽을 수 없습니다.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('유효한 이미지 파일이 아닙니다.'));
      img.onload = () => {
        const targetSize = 200;
        const canvas = document.createElement('canvas');
        canvas.width = targetSize;
        canvas.height = targetSize;
        const ctx = canvas.getContext('2d');

        // Center-crop square
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// --- Event Bindings ---

// Tabs
tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// Prevent accidental page reload when pressing Enter inside the person form
personForm.addEventListener('submit', (e) => {
  e.preventDefault();
});

// Live form edits
fieldName.addEventListener('input', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { name: fieldName.value });
});

fieldGenderRadios.forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!selectedId || !radio.checked) return;
    store.updatePerson(selectedId, { gender: radio.value });
  });
});

fieldDeceased.addEventListener('change', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { isDeceased: fieldDeceased.checked });
});

fieldBirth.addEventListener('input', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { birthYear: fieldBirth.value });
});

fieldDeath.addEventListener('input', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { deathYear: fieldDeath.value });
});

fieldNote.addEventListener('input', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { note: fieldNote.value });
});

// Photo upload & remove
btnUploadPhoto.addEventListener('click', () => {
  inputPhotoFile.value = '';
  inputPhotoFile.click();
});

inputPhotoFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file || !selectedId) return;
  try {
    const dataUrl = await processPhotoFile(file);
    store.updatePerson(selectedId, { photoDataUrl: dataUrl });
    showToast('얼굴 사진이 등록되었습니다.');
  } catch (err) {
    showToast(err.message || '사진 처리 중 오류가 발생했습니다.');
  }
});

btnRemovePhoto.addEventListener('click', () => {
  if (!selectedId) return;
  store.updatePerson(selectedId, { photoDataUrl: '' });
  showToast('사진을 삭제했습니다.');
});

// Quick relationship actions
btnAddSpouse.addEventListener('click', () => {
  if (!selectedId) return;
  const spouse = store.addSpouse(selectedId);
  if (spouse) {
    selectPerson(spouse.id, { focusName: true });
    showToast('배우자가 추가되었습니다. 이름을 입력해 주세요.');
  }
});

btnAddChild.addEventListener('click', () => {
  if (!selectedId) return;
  const child = store.addChild(selectedId);
  if (child) {
    selectPerson(child.id, { focusName: true });
    requestAnimationFrame(() => renderer.fitToView());
    showToast('자녀가 추가되었습니다. 이름과 성별을 확인해 주세요.');
  }
});

btnAddParent.addEventListener('click', () => {
  if (!selectedId) return;
  const parent = store.addParent(selectedId);
  if (parent) {
    selectPerson(parent.id, { focusName: true });
    requestAnimationFrame(() => renderer.fitToView());
    showToast('부모가 추가되었습니다.');
  }
});

btnAddSibling.addEventListener('click', () => {
  if (!selectedId) return;
  const result = store.addSibling(selectedId);
  if (result?.sibling) {
    selectPerson(result.sibling.id, { focusName: true });
    showToast(
      result.createdPlaceholderParent
        ? '임시 부모를 생성하고 형제/자매를 추가했습니다.'
        : '형제/자매가 추가되었습니다.'
    );
  }
});

// --- Existing Person Relation Linker Modal ---
function openLinkModal(mode) {
  if (!selectedId) return;
  const base = store.get(selectedId);
  if (!base) return;

  activeLinkMode = mode;
  inputModalSearch.value = '';

  if (mode === 'child') {
    linkModalTitle.textContent = `"${base.name}"의 자녀 설정`;
    linkModalDesc.textContent = `기존 인물 중 한 명을 선택하면 "${base.name}"의 자녀로 연결됩니다.`;
  } else if (mode === 'parent') {
    linkModalTitle.textContent = `"${base.name}"의 부모 설정`;
    linkModalDesc.textContent = `기존 인물 중 한 명을 선택하면 "${base.name}"의 부모로 연결됩니다.`;
  } else if (mode === 'sibling') {
    linkModalTitle.textContent = `"${base.name}"의 형제/자매 설정`;
    linkModalDesc.textContent = `기존 인물 중 한 명을 선택하면 "${base.name}"와 같은 부모 아래 형제/자매로 연결됩니다.`;
  }

  renderLinkModalList();
  linkModalEl.classList.remove('hidden');
  inputModalSearch.focus();
}

function closeLinkModal() {
  activeLinkMode = null;
  linkModalEl.classList.add('hidden');
}

function renderLinkModalList() {
  if (!activeLinkMode || !selectedId) return;
  const query = inputModalSearch.value.trim().toLowerCase();
  const candidates = store.getAll().filter((p) => p.id !== selectedId);

  const filtered = candidates.filter((p) => {
    if (!query) return true;
    return (
      p.name.toLowerCase().includes(query) ||
      p.id.toLowerCase().includes(query) ||
      (p.note && p.note.toLowerCase().includes(query))
    );
  });

  // Evaluate validity for each candidate; put valid candidates first
  const evaluated = filtered.map((p) => ({
    person: p,
    check: store.validateLink(selectedId, p.id, activeLinkMode),
  }));
  evaluated.sort((a, b) => Number(b.check.ok) - Number(a.check.ok));

  linkModalList.innerHTML = '';

  if (evaluated.length === 0) {
    linkModalList.innerHTML = '<div class="modal-empty">선택할 수 있는 다른 인물이 없습니다.</div>';
    return;
  }

  for (const { person: p, check } of evaluated) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'modal-person-item';
    btn.disabled = !check.ok;

    const shapeClass = p.isDeceased ? 'deceased' : p.gender === 'F' ? 'female' : 'male';
    const subParts = [p.id, p.note, p.birthYear ? `${p.birthYear}년생` : ''].filter(Boolean);

    btn.innerHTML = `
      <div class="modal-person-main">
        <span class="legend-shape ${shapeClass}"></span>
        <div class="modal-person-meta">
          <span class="modal-person-name">${escapeHtml(p.name)}${p.isDeceased ? ' (故)' : ''}</span>
          <span class="modal-person-sub">${escapeHtml(subParts.join(' · '))}</span>
        </div>
      </div>
      ${
        check.ok
          ? '<span class="modal-select-tag">선택</span>'
          : `<span class="modal-reason-tag" title="${escapeHtml(check.reason)}">${escapeHtml(check.reason)}</span>`
      }
    `;

    if (check.ok) {
      btn.addEventListener('click', () => {
        try {
          if (activeLinkMode === 'child') {
            store.linkExistingChild(selectedId, p.id);
            showToast(`"${p.name}" 인물을 자녀로 연결했습니다.`);
          } else if (activeLinkMode === 'parent') {
            store.linkExistingParent(selectedId, p.id);
            showToast(`"${p.name}" 인물을 부모로 연결했습니다.`);
          } else if (activeLinkMode === 'sibling') {
            const res = store.linkExistingSibling(selectedId, p.id);
            showToast(
              res.createdPlaceholderParent
                ? `임시 부모를 생성하고 "${p.name}" 인물과 형제/자매로 연결했습니다.`
                : `"${p.name}" 인물과 형제/자매로 연결했습니다.`
            );
          }
          closeLinkModal();
          renderer.fitToView();
        } catch (err) {
          showToast(err.message || '관계 설정 중 오류가 발생했습니다.');
        }
      });
    }

    linkModalList.appendChild(btn);
  }
}

btnLinkChild.addEventListener('click', () => openLinkModal('child'));
btnLinkParent.addEventListener('click', () => openLinkModal('parent'));
btnLinkSibling.addEventListener('click', () => openLinkModal('sibling'));

inputModalSearch.addEventListener('input', renderLinkModalList);
btnCloseModal.addEventListener('click', closeLinkModal);
btnCancelModal.addEventListener('click', closeLinkModal);
linkModalEl.addEventListener('click', (e) => {
  if (e.target === linkModalEl) closeLinkModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (activeLinkMode) {
      closeLinkModal();
    } else if (selectedIds.size > 0) {
      setSelection([]);
    } else if (selectModeActive) {
      toggleSelectMode(false);
    }
    return;
  }

  // Delete / Backspace shortcut to delete selected person(s) when not typing in an input (Edit mode only)
  if (appMode === 'edit' && (e.key === 'Delete' || e.key === 'Backspace') && !activeLinkMode && selectedIds.size > 0) {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
    e.preventDefault();
    deleteSelectedPeople();
  }
});

btnModeEdit.addEventListener('click', () => setAppMode('edit'));
btnModeView.addEventListener('click', () => setAppMode('view'));
btnClearKinship.addEventListener('click', () => setKinshipRoot(null));
btnToggleSelectMode.addEventListener('click', () => toggleSelectMode());
btnBatchDelete.addEventListener('click', deleteSelectedPeople);
btnPanelBatchDelete.addEventListener('click', deleteSelectedPeople);
btnClearSelection.addEventListener('click', () => setSelection([]));
btnPanelClearSelection.addEventListener('click', () => setSelection([]));
btnClanBack.addEventListener('click', goClanBack);
btnClanAll.addEventListener('click', exitClanView);

btnSiblingLeft.addEventListener('click', () => {
  if (!selectedId) return;
  if (store.moveSibling(selectedId, -1)) {
    showToast('형제 순서를 왼쪽으로 이동했습니다.');
  }
});

btnSiblingRight.addEventListener('click', () => {
  if (!selectedId) return;
  if (store.moveSibling(selectedId, 1)) {
    showToast('형제 순서를 오른쪽으로 이동했습니다.');
  }
});

btnDeletePerson.addEventListener('click', () => {
  if (!selectedId) return;
  deleteSelectedPeople();
});

// Add standalone root person
function handleAddRoot() {
  const wasEmpty = store.getAll().length === 0;
  const person = store.addPerson({ name: '새 인물', gender: 'M' });
  if (wasEmpty) setHomePersonId(person.id);
  selectPerson(person.id, { focusName: true });
  renderer.fitToView();
  showToast('새 인물이 추가되었습니다.');
}

btnAddRoot.addEventListener('click', handleAddRoot);
btnEmptyAdd.addEventListener('click', handleAddRoot);

// Sample & Clear
function handleLoadSample() {
  clanFocalId = null;
  clanHistory = [];
  store.loadSampleData();
  setHomePersonId('P001');
  setSelection(['P007']);
  renderer.fitToView();
  showToast('샘플 가족 관계도를 불러왔습니다.');
}

btnLoadSample.addEventListener('click', handleLoadSample);
btnEmptySample.addEventListener('click', handleLoadSample);

btnClearAll.addEventListener('click', () => {
  if (store.getAll().length === 0) return;
  if (!confirm('모든 가족 관계도 데이터를 초기화하시겠습니까?')) return;
  clanFocalId = null;
  clanHistory = [];
  setHomePersonId(null);
  store.clearAll();
  setSelection([]);
  showToast('초기화되었습니다.');
});

// CSV Export & Import
btnExportCsv.addEventListener('click', () => {
  const people = store.getAll();
  if (people.length === 0) {
    showToast('내보낼 데이터가 없습니다.');
    return;
  }
  const includePhotos = chkCsvPhotos.checked;
  const csv = exportPeopleToCsv(people, { includePhotos });
  const dateStr = new Date().toISOString().slice(0, 10);
  downloadCsvFile(csv, `family_tree_${dateStr}.csv`);
  showToast(`CSV 파일로 내보냈습니다 (${people.length}명).`);
});

btnImportCsv.addEventListener('click', () => {
  inputImportCsv.value = '';
  inputImportCsv.click();
});

inputImportCsv.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const people = parseCsvToPeople(String(reader.result || ''));
      store.replaceAll(people);
      clanFocalId = null;
      clanHistory = [];
      setHomePersonId(people[0]?.id || null);
      setSelection(people[0]?.id ? [people[0].id] : []);
      renderer.fitToView();
      showToast(`CSV에서 ${people.length}명의 데이터를 불러왔습니다.`);
    } catch (err) {
      showToast(err.message || 'CSV 파싱에 실패했습니다.');
    }
  };
  reader.readAsText(file, 'UTF-8');
});

// PNG Export
btnExportPng.addEventListener('click', () => {
  if (store.getAll().length === 0) {
    showToast('저장할 그래프가 없습니다.');
    return;
  }
  const dateStr = new Date().toISOString().slice(0, 10);
  renderer.exportPng(`family_tree_${dateStr}.png`);
  showToast('PNG 이미지로 저장합니다.');
});

// Zoom Controls
btnZoomIn.addEventListener('click', () => renderer.zoomBy(1.2));
btnZoomOut.addEventListener('click', () => renderer.zoomBy(0.82));
btnZoomFit.addEventListener('click', () => renderer.fitToView());

// Subscribe to store updates
store.subscribe(() => {
  renderAll();
});

// Initialize app
const loaded = store.loadFromStorage();
if (!loaded) {
  store.loadSampleData();
}
const firstId = store.getAll()[0]?.id || null;
setSelection(firstId ? [firstId] : []);
requestAnimationFrame(() => renderer.fitToView());
