import { FamilyTreeStore } from './model.js';
import { exportPeopleToCsv, downloadCsvFile, parseCsvToPeople } from './csv.js';
import { FamilyTreeRenderer } from './renderer.js';
import { buildClanSubgraph, buildMainViewPeople, computeFamilyLayout, getClanLabel, hasNatalFamily } from './layout.js';
import { computeKinshipMap, buildUnknownPersonClue } from './kinship.js?v=14';
import { backend, detectAndInitBackend } from './backend.js?v=15';
import { isSupabaseConfigured } from './config.js';

const HOME_ANCHOR_KEY = 'hanfamilytree_home_anchor_v1';
const PENDING_INVITE_KEY = 'hanfamilytree_pending_invite_v1';

const store = new FamilyTreeStore();
let currentUser = null;
let currentTreeId = null;
let currentTreeMeta = null;
let currentMembership = null;
let currentOwnerName = '';
let suppressAutoSave = false;
let saveDebounceTimer = null;
let pendingLockRequest = null; // { focalPersonId, clanLabel }

let appMode = 'edit'; // 'edit' | 'view'
let kinshipRootId = null; // Reference person ("나") in View mode
let selectedIds = new Set();
let selectedId = null;
let selectModeActive = false;
let homePersonId = null; // Main family anchor so returning from a spouse's clan never flips the main tree
let clanFocalId = null; // null = main family view, string = focal person's clan view
let clanHistory = [];
let toastTimer = null;

// Screen & Platform DOM references
const screenLanding = document.getElementById('screen-landing');
const screenDashboard = document.getElementById('screen-dashboard');
const landingModePill = document.getElementById('landing-mode-pill');
const landingInviteNotice = document.getElementById('landing-invite-notice');
const landingInviteCodeEl = document.getElementById('landing-invite-code');
const btnLandingLoginTop = document.getElementById('btn-landing-login-top');
const btnKakaoLogin = document.getElementById('btn-kakao-login');
const btnLandingRegister = document.getElementById('btn-landing-register');
const landingSavedAccountsBox = document.getElementById('landing-saved-accounts');
const landingSavedList = document.getElementById('landing-saved-list');

const dashEnvPill = document.getElementById('dash-env-pill');
const dashUserInitial = document.getElementById('dash-user-initial');
const dashUserName = document.getElementById('dash-user-name');
const btnSwitchDemoUser = document.getElementById('btn-switch-demo-user');
const btnLogout = document.getElementById('btn-logout');
const joinInviteForm = document.getElementById('join-invite-form');
const inputJoinCode = document.getElementById('input-join-code');
const btnOpenCreateTree = document.getElementById('btn-open-create-tree');
const dashTreeGrid = document.getElementById('dash-tree-grid');
const dashIncomingSection = document.getElementById('dash-incoming-section');
const dashIncomingCount = document.getElementById('dash-incoming-count');
const dashIncomingList = document.getElementById('dash-incoming-list');
const dashOutgoingSection = document.getElementById('dash-outgoing-section');
const dashOutgoingList = document.getElementById('dash-outgoing-list');

const btnBackDashboard = document.getElementById('btn-back-dashboard');
const studioTreeTitle = document.getElementById('studio-tree-title');
const studioRoleBadge = document.getElementById('studio-role-badge');
const studioTreeSub = document.getElementById('studio-tree-sub');
const btnOpenInvite = document.getElementById('btn-open-invite');

// Platform Modals
const demoLoginModal = document.getElementById('demo-login-modal');
const demoAccountList = document.getElementById('demo-account-list');
const btnCloseDemoLogin = document.getElementById('btn-close-demo-login');
const btnCancelDemoLogin = document.getElementById('btn-cancel-demo-login');
const authSavedSection = document.getElementById('auth-saved-section');
const authSavedList = document.getElementById('auth-saved-list');
const authDemoSection = document.getElementById('auth-demo-section');
const tabBtnAuthLogin = document.getElementById('tab-btn-auth-login');
const tabBtnAuthRegister = document.getElementById('tab-btn-auth-register');
const authErrorMsg = document.getElementById('auth-error-msg');
const authLoginForm = document.getElementById('auth-login-form');
const authLoginUsername = document.getElementById('auth-login-username');
const authLoginPassword = document.getElementById('auth-login-password');
const authRegisterForm = document.getElementById('auth-register-form');
const authRegUsername = document.getElementById('auth-reg-username');
const authRegPassword = document.getElementById('auth-reg-password');
const authRegNickname = document.getElementById('auth-reg-nickname');

const createTreeModal = document.getElementById('create-tree-modal');
const createTreeForm = document.getElementById('create-tree-form');
const inputNewTreeTitle = document.getElementById('input-new-tree-title');
const inputNewTreeDesc = document.getElementById('input-new-tree-desc');
const chkNewTreeSample = document.getElementById('chk-new-tree-sample');
const btnCloseCreateTree = document.getElementById('btn-close-create-tree');
const btnCancelCreateTree = document.getElementById('btn-cancel-create-tree');

const inviteModal = document.getElementById('invite-modal');
const btnCloseInvite = document.getElementById('btn-close-invite');
const btnDoneInvite = document.getElementById('btn-done-invite');
const btnGenerateInvite = document.getElementById('btn-generate-invite');
const inviteResultBox = document.getElementById('invite-result-box');
const inviteResultCode = document.getElementById('invite-result-code');
const inviteResultUrl = document.getElementById('invite-result-url');
const btnCopyInviteCode = document.getElementById('btn-copy-invite-code');
const btnCopyInviteUrl = document.getElementById('btn-copy-invite-url');

const clanLockModal = document.getElementById('clan-lock-modal');
const clanLockTitle = document.getElementById('clan-lock-title');
const clanLockDesc = document.getElementById('clan-lock-desc');
const btnCloseClanLock = document.getElementById('btn-close-clan-lock');
const btnCancelClanLock = document.getElementById('btn-cancel-clan-lock');
const btnSendClanRequest = document.getElementById('btn-send-clan-request');

const newClanConfirmModal = document.getElementById('new-clan-confirm-modal');
const newClanConfirmTitle = document.getElementById('new-clan-confirm-title');
const newClanConfirmDesc = document.getElementById('new-clan-confirm-desc');
const btnCloseNewClanConfirm = document.getElementById('btn-close-new-clan-confirm');
const btnCancelNewClanConfirm = document.getElementById('btn-cancel-new-clan-confirm');
const btnProceedNewClanConfirm = document.getElementById('btn-proceed-new-clan-confirm');
let pendingNewClanAction = null;

// Studio DOM references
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

function isMainClanMember(personId) {
  if (!personId || !homePersonId) return false;
  if (personId === homePersonId) return true;
  // Walk up from personId to see if they share ancestors with homePersonId (bloodline of main tree)
  const mainSub = buildClanSubgraph(store.getAll(), homePersonId);
  const entry = mainSub.find((p) => p.id === personId);
  return Boolean(entry && entry.parentIds.length > 0);
}

function canUserAccessClan(personId) {
  if (!currentMembership) return true;
  if (currentMembership.role === 'owner') return true;
  if (isMainClanMember(personId)) return true;
  const allowed = currentMembership.allowedClanIds || [];
  return allowed.includes(personId);
}

function openClanView(personId, { pushHistory = true, selectFocal = true } = {}) {
  const person = store.get(personId);
  if (!person) return;

  // Enforce lock for invited members on unapproved spouse clans
  if (!canUserAccessClan(personId)) {
    const clanLabel = getClanLabel(person.name);
    pendingLockRequest = { focalPersonId: personId, clanLabel };
    clanLockTitle.textContent = `🔒 ${clanLabel} 잠금`;
    clanLockDesc.textContent = `"${clanLabel} (${displayName(person)})" 가계도는 기본적으로 잠겨 있습니다. 관리자(${currentOwnerName || '관리자'})에게 열람 허용을 요청하시겠습니까? 허용되면 내 대시보드 목록에도 추가됩니다.`;
    clanLockModal.classList.remove('hidden');
    return;
  }

  if (pushHistory && clanFocalId !== personId) {
    clanHistory.push(clanFocalId);
  }
  clanFocalId = personId;
  if (appMode === 'edit' && selectFocal) {
    setSelection([personId]);
  } else {
    renderAll();
  }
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
  const layoutOptions = {
    canAccessClan: (pid) => canUserAccessClan(pid),
    hasSeparateClan: (pid) => hasNatalFamily(allPeople, pid) || isMainClanMember(pid),
  };

  if (clanFocalId) {
    const focal = store.get(clanFocalId);
    visiblePeople = buildClanSubgraph(allPeople, clanFocalId);
    layoutOptions.focalPersonId = clanFocalId;

    const clanLabel = getClanLabel(focal.name);
    studioTreeTitle.textContent = `${clanLabel} 가계도`;
    clanBannerEl.classList.remove('hidden');
    clanBannerTitle.textContent = `🏠 ${clanLabel}`;
    clanBannerSub.textContent = `${displayName(focal)} 본가 및 이하 가족`;
    btnClanBack.classList.toggle('hidden', clanHistory.length === 0);
  } else {
    const anchorId = resolveHomePersonId(allPeople);
    if (anchorId) {
      visiblePeople = buildMainViewPeople(allPeople, anchorId);
      layoutOptions.focalPersonId = anchorId;
    }
    if (currentTreeMeta) {
      studioTreeTitle.textContent = currentTreeMeta.title;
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

function needsNewClanTreeForSpouse(personId) {
  const person = store.get(personId);
  if (!person) return false;
  // Already has natal parents/siblings -> separate clan tree already exists
  if (hasNatalFamily(store.getAll(), personId)) return false;
  // Only applies when adding parents/siblings to a married-in spouse outside the main clan bloodline
  if (isMainClanMember(personId)) return false;
  return person.spouseIds.length > 0;
}

function promptNewClanCreation(personId, actionLabel, onConfirm) {
  const person = store.get(personId);
  if (!person) return;
  const clanLabel = `${getClanLabel(person.name)} 가계도`;
  newClanConfirmTitle.textContent = `🏠 "${clanLabel}" 새로 만들기`;
  newClanConfirmDesc.textContent = `"${displayName(person)}"님은 배우자입니다. 배우자의 ${actionLabel}를 추가하려면 "${clanLabel}"를 새로 만들어 현재 가계도와 연결해야 합니다. 그렇게 진행할까요?`;
  pendingNewClanAction = async () => {
    await onConfirm();
    if (currentTreeId && currentMembership && currentMembership.role !== 'owner') {
      await backend.grantSelfClanAccess(currentTreeId, personId);
      if (!currentMembership.allowedClanIds.includes(personId)) {
        currentMembership.allowedClanIds.push(personId);
      }
    }
    openClanView(personId, { selectFocal: false });
    showToast(`"${clanLabel}"를 새로 만들어 연결했습니다.`);
  };
  newClanConfirmModal.classList.remove('hidden');
}

btnAddParent.addEventListener('click', () => {
  if (!selectedId) return;
  const targetId = selectedId;
  const executeAddParent = () => {
    const parent = store.addParent(targetId);
    if (parent) {
      selectPerson(parent.id, { focusName: true });
      requestAnimationFrame(() => renderer.fitToView());
      showToast('부모가 추가되었습니다.');
    }
  };

  if (needsNewClanTreeForSpouse(targetId)) {
    promptNewClanCreation(targetId, '부모', executeAddParent);
    return;
  }
  executeAddParent();
});

btnAddSibling.addEventListener('click', () => {
  if (!selectedId) return;
  const targetId = selectedId;
  const executeAddSibling = () => {
    const result = store.addSibling(targetId);
    if (result?.sibling) {
      selectPerson(result.sibling.id, { focusName: true });
      showToast(
        result.createdPlaceholderParent
          ? '임시 부모를 생성하고 형제/자매를 추가했습니다.'
          : '형제/자매가 추가되었습니다.'
      );
    }
  };

  if (needsNewClanTreeForSpouse(targetId)) {
    promptNewClanCreation(targetId, '형제/자매', executeAddSibling);
    return;
  }
  executeAddSibling();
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
        const baseId = selectedId;
        const mode = activeLinkMode;
        const executeLink = () => {
          try {
            if (mode === 'child') {
              store.linkExistingChild(baseId, p.id);
              showToast(`"${displayName(p)}" 인물을 자녀로 연결했습니다.`);
            } else if (mode === 'parent') {
              store.linkExistingParent(baseId, p.id);
              showToast(`"${displayName(p)}" 인물을 부모로 연결했습니다.`);
            } else if (mode === 'sibling') {
              const res = store.linkExistingSibling(baseId, p.id);
              showToast(
                res.createdPlaceholderParent
                  ? `임시 부모를 생성하고 "${displayName(p)}" 인물과 형제/자매로 연결했습니다.`
                  : `"${displayName(p)}" 인물과 형제/자매로 연결했습니다.`
              );
            }
            renderer.fitToView();
          } catch (err) {
            showToast(err.message || '관계 설정 중 오류가 발생했습니다.');
          }
        };

        closeLinkModal();
        if ((mode === 'parent' || mode === 'sibling') && needsNewClanTreeForSpouse(baseId)) {
          promptNewClanCreation(baseId, mode === 'parent' ? '부모' : '형제/자매', executeLink);
          return;
        }
        executeLink();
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

// Subscribe to store updates & auto-save to active tree in backend
store.subscribe(() => {
  renderAll();
  if (!suppressAutoSave && currentTreeId && currentMembership && currentMembership.role !== 'viewer') {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(() => {
      backend.saveTreePeople(currentTreeId, store.getAll(), homePersonId).catch((err) => {
        console.warn('가계도 자동 저장 실패:', err);
      });
    }, 250);
  }
});

// ============================================================
// Platform Navigation: Landing -> Dashboard -> Studio
// ============================================================
function showScreen(screenName) {
  screenLanding.classList.toggle('hidden', screenName !== 'landing');
  screenDashboard.classList.toggle('hidden', screenName !== 'dashboard');
  appShellEl.classList.toggle('hidden', screenName !== 'studio');
  if (screenName === 'landing') {
    refreshLandingSavedAccounts();
  }
}

function getRoleLabel(role) {
  if (role === 'owner') return '관리자';
  if (role === 'editor') return '편집 가능';
  return '보기 전용';
}

function setAuthError(msg = '') {
  if (!authErrorMsg) return;
  authErrorMsg.textContent = msg;
  authErrorMsg.classList.toggle('hidden', !msg);
}

function switchAuthTab(tabName) {
  const isRegister = tabName === 'register';
  tabBtnAuthLogin.classList.toggle('active', !isRegister);
  tabBtnAuthLogin.setAttribute('aria-selected', String(!isRegister));
  tabBtnAuthRegister.classList.toggle('active', isRegister);
  tabBtnAuthRegister.setAttribute('aria-selected', String(isRegister));
  authLoginForm.classList.toggle('hidden', isRegister);
  authRegisterForm.classList.toggle('hidden', !isRegister);
  setAuthError('');
}

function renderSavedAccountsInto(listEl, wrapperEl) {
  if (!listEl || !wrapperEl) return;
  const saved = typeof backend.getSavedAccounts === 'function' ? backend.getSavedAccounts() : [];
  listEl.innerHTML = '';
  wrapperEl.classList.toggle('hidden', saved.length === 0);
  if (saved.length === 0) return;

  for (const acc of saved) {
    const row = document.createElement('div');
    row.className = 'saved-account-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'saved-account-btn';
    const initial = (acc.nickname || acc.username || '가').charAt(0);
    btn.innerHTML = `
      <div class="saved-account-info">
        <span class="saved-account-avatar">${escapeHtml(initial)}</span>
        <div class="saved-account-text">
          <span class="saved-account-name">${escapeHtml(acc.nickname || acc.username)}</span>
          <span class="saved-account-user">@${escapeHtml(acc.username || acc.userId)}</span>
        </div>
      </div>
      <span class="saved-account-cta">바로 로그인</span>
    `;
    btn.addEventListener('click', async () => {
      try {
        btn.disabled = true;
        setAuthError('');
        currentUser = await backend.quickLogin(acc.quickToken);
        demoLoginModal.classList.add('hidden');
        showToast(`${currentUser.nickname}님으로 바로 로그인했습니다!`);
        await onAuthReady();
      } catch (err) {
        btn.disabled = false;
        const msg = err.message || '바로 로그인에 실패했습니다. 비밀번호로 로그인해 주세요.';
        setAuthError(msg);
        showToast(msg);
        refreshLandingSavedAccounts();
        renderSavedAccountsInto(authSavedList, authSavedSection);
      }
    });

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'saved-account-remove';
    removeBtn.title = '이 기기에서 저장된 계정 삭제';
    removeBtn.setAttribute('aria-label', '저장된 계정 삭제');
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!confirm(`"${acc.nickname || acc.username}" 계정을 이 기기의 바로 로그인 목록에서 삭제할까요?`)) return;
      await backend.removeSavedAccount(acc.userId, acc.quickToken);
      refreshLandingSavedAccounts();
      renderSavedAccountsInto(authSavedList, authSavedSection);
      showToast('이 기기에서 저장된 계정을 삭제했습니다.');
    });

    row.appendChild(btn);
    row.appendChild(removeBtn);
    listEl.appendChild(row);
  }
}

function refreshLandingSavedAccounts() {
  renderSavedAccountsInto(landingSavedList, landingSavedAccountsBox);
}

function openAuthModal(initialTab = 'login') {
  renderSavedAccountsInto(authSavedList, authSavedSection);
  switchAuthTab(initialTab);
  authLoginPassword.value = '';
  authRegPassword.value = '';

  // Local demo quick-switcher (only in local demo mode)
  const demoAccounts = backend.mode === 'demo' ? backend.getDemoAccounts() : [];
  authDemoSection.classList.toggle('hidden', demoAccounts.length === 0);
  demoAccountList.innerHTML = '';
  for (const acc of demoAccounts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'modal-person-item';
    btn.innerHTML = `
      <div class="modal-person-main">
        <span class="user-avatar-dot">${escapeHtml(acc.nickname.charAt(0))}</span>
        <div class="modal-person-meta">
          <span class="modal-person-name">${escapeHtml(acc.nickname)}</span>
          <span class="modal-person-sub">${escapeHtml(acc.badge || '데모 계정')} (@${escapeHtml(acc.username || acc.id)} / 비번: 1234)</span>
        </div>
      </div>
      <span class="modal-select-tag">로그인</span>
    `;
    btn.addEventListener('click', async () => {
      demoLoginModal.classList.add('hidden');
      currentUser = await backend.signInWithKakao(acc.id);
      await onAuthReady();
    });
    demoAccountList.appendChild(btn);
  }

  demoLoginModal.classList.remove('hidden');
  setTimeout(() => {
    if (initialTab === 'register') authRegUsername.focus();
    else authLoginUsername.focus();
  }, 50);
}

async function handleAuthOpenClick(initialTab = 'login') {
  if (isSupabaseConfigured()) {
    try {
      await backend.signInWithKakao();
    } catch (err) {
      showToast(err.message || '로그인 중 오류가 발생했습니다.');
    }
    return;
  }
  openAuthModal(initialTab);
}

async function renderDashboard() {
  if (!currentUser) {
    showScreen('landing');
    return;
  }

  showScreen('dashboard');
  currentTreeId = null;
  currentTreeMeta = null;
  currentMembership = null;

  dashUserName.textContent = currentUser.nickname;
  dashUserInitial.textContent = currentUser.nickname.charAt(0) || '가';
  btnSwitchDemoUser.classList.toggle('hidden', backend.mode !== 'demo');

  const [myTrees, incoming, outgoing] = await Promise.all([
    backend.listMyTrees(),
    backend.listIncomingRequests(),
    backend.listOutgoingRequests(),
  ]);

  // 1. Build individual cards: each main tree + each accessible spouse clan as its own separate family tree card
  dashTreeGrid.innerHTML = '';
  const cardEntries = [];

  for (const item of myTrees) {
    const { tree, membership, ownerName, memberCount, pendingRequestsCount } = item;
    const people = tree.people || [];
    const anchorId = tree.homePersonId || people[0]?.id || null;
    const mainPeople = anchorId ? buildMainViewPeople(people, anchorId) : people;

    // Primary tree card
    cardEntries.push({
      kind: 'main',
      tree,
      membership,
      ownerName,
      memberCount,
      pendingRequestsCount,
      title: tree.title,
      subtitle: tree.description || `관리자: ${ownerName}`,
      peopleCount: mainPeople.length,
      focalPersonId: null,
    });

    // Separate spouse clan cards ONLY for married-in spouses who actually have natal family (parents/siblings)
    // outside the main tree — spouses without parents/siblings are already fully visible in the main tree!
    const mainLayout = computeFamilyLayout(mainPeople, { focalPersonId: anchorId });
    const spouseNodesWithNatalFamily = mainLayout.nodes.filter(
      (n) =>
        n.isSpouseNode &&
        (n.person.name || '').trim() &&
        hasNatalFamily(people, n.person.id)
    );

    const visibleClanSpouses =
      membership.role === 'owner'
        ? spouseNodesWithNatalFamily.map((n) => n.person)
        : (membership.allowedClanIds || [])
            .map((fid) => people.find((p) => p.id === fid))
            .filter((p) => p && hasNatalFamily(people, p.id));

    const seenFocalIds = new Set();
    for (const sp of visibleClanSpouses) {
      if (seenFocalIds.has(sp.id)) continue;
      seenFocalIds.add(sp.id);

      const clanPeople = buildClanSubgraph(people, sp.id);
      const clanLabel = getClanLabel(sp.name);
      cardEntries.push({
        kind: 'clan',
        tree,
        membership,
        ownerName,
        memberCount,
        pendingRequestsCount: 0,
        title: `${clanLabel} 가계도`,
        subtitle: `${displayName(sp)} 본가 · ${tree.title}에서 연결됨`,
        peopleCount: clanPeople.length,
        focalPersonId: sp.id,
      });
    }
  }

  if (cardEntries.length === 0) {
    dashTreeGrid.innerHTML = `
      <div class="empty-card" style="grid-column: 1 / -1; margin: 16px auto;">
        <h2>아직 참여 중인 가계도가 없습니다</h2>
        <p>새 가계도를 만들거나, 가족에게 받은 6자리 초대 코드를 입력해 참여해 보세요.</p>
      </div>
    `;
  } else {
    for (const entry of cardEntries) {
      const { tree, membership, memberCount, pendingRequestsCount, kind, title, subtitle, peopleCount, focalPersonId } = entry;
      const card = document.createElement('div');
      card.className = `tree-card${kind === 'clan' ? ' clan-tree-card' : ''}`;

      const pendingBadge =
        pendingRequestsCount > 0
          ? `<span class="tab-count-badge" title="승인 대기 중인 열람 요청">${pendingRequestsCount}</span>`
          : '';

      const clanTypeBadge =
        kind === 'clan'
          ? '<span class="role-badge clan">🏠 개별 가문</span>'
          : `<span class="role-badge ${membership.role}">${getRoleLabel(membership.role)}</span>`;

      card.innerHTML = `
        <div class="tree-card-top">
          <div>
            <div class="tree-card-title">${escapeHtml(title)} ${pendingBadge}</div>
            <div class="tree-card-desc">${escapeHtml(subtitle)}</div>
          </div>
          ${clanTypeBadge}
        </div>
        <div class="tree-card-meta">
          <span>👥 인물 ${peopleCount}명</span>
          ${kind === 'main' ? `<span>🔐 멤버 ${memberCount}명</span><span>🆔 ${escapeHtml(tree.id.slice(0, 8))}</span>` : `<span>권한: ${getRoleLabel(membership.role)}</span>`}
        </div>
        <div class="tree-card-actions">
          <button type="button" class="btn btn-primary btn-sm" data-open-entry style="flex: 1;">
            가계도 열기
          </button>
          ${
            kind === 'main' && membership.role === 'owner'
              ? `<button type="button" class="btn btn-ghost btn-sm danger-text" data-delete-tree="${tree.id}">삭제</button>`
              : ''
          }
        </div>
      `;

      card.querySelector('[data-open-entry]').addEventListener('click', () => {
        openTreeStudio(tree.id, focalPersonId);
      });

      const delBtn = card.querySelector('[data-delete-tree]');
      if (delBtn) {
        delBtn.addEventListener('click', async () => {
          if (!confirm(`"${tree.title}" 가계도를 삭제하시겠습니까?`)) return;
          await backend.deleteTree(tree.id);
          showToast('가계도를 삭제했습니다.');
          renderDashboard();
        });
      }

      dashTreeGrid.appendChild(card);
    }
  }

  // 2. Render incoming requests (for tree owners)
  const pendingIncoming = incoming.filter((r) => r.status === 'pending');
  dashIncomingSection.classList.toggle('hidden', pendingIncoming.length === 0);
  dashIncomingCount.textContent = String(pendingIncoming.length);
  dashIncomingList.innerHTML = '';

  for (const req of pendingIncoming) {
    const row = document.createElement('div');
    row.className = 'request-item';
    row.innerHTML = `
      <div>
        <div class="request-item-text">
          <strong>${escapeHtml(req.requesterName)}</strong>님이
          <strong>[${escapeHtml(req.treeTitle)}]</strong>의
          <strong>${escapeHtml(req.clanLabel)}</strong> 열람을 요청했습니다.
        </div>
        <div class="request-item-sub">허용 시 요청자의 대시보드에 해당 가문 가계도가 추가됩니다.</div>
      </div>
      <div class="request-item-actions">
        <button type="button" class="btn btn-primary btn-sm" data-approve="${req.id}">✓ 허용</button>
        <button type="button" class="btn btn-secondary btn-sm" data-reject="${req.id}">✕ 거절</button>
      </div>
    `;
    row.querySelector('[data-approve]').addEventListener('click', async () => {
      await backend.resolveClanRequest(req.id, true);
      showToast(`${req.requesterName}님의 ${req.clanLabel} 열람을 허용했습니다.`);
      renderDashboard();
    });
    row.querySelector('[data-reject]').addEventListener('click', async () => {
      await backend.resolveClanRequest(req.id, false);
      showToast('요청을 거절했습니다.');
      renderDashboard();
    });
    dashIncomingList.appendChild(row);
  }

  // 3. Render outgoing requests
  dashOutgoingSection.classList.toggle('hidden', outgoing.length === 0);
  dashOutgoingList.innerHTML = '';
  for (const req of outgoing) {
    const statusLabel =
      req.status === 'approved' ? '✓ 허용됨' : req.status === 'rejected' ? '✕ 거절됨' : '⏳ 승인 대기 중';
    const statusClass =
      req.status === 'approved' ? 'pill-alive' : req.status === 'rejected' ? 'pill-deceased' : 'pill-male';
    const row = document.createElement('div');
    row.className = 'request-item';
    row.innerHTML = `
      <div>
        <div class="request-item-text">
          <strong>[${escapeHtml(req.treeTitle)}]</strong> · ${escapeHtml(req.clanLabel)} 열람 요청
        </div>
      </div>
      <span class="pill ${statusClass}">${statusLabel}</span>
    `;
    dashOutgoingList.appendChild(row);
  }
}

async function openTreeStudio(treeId, initialClanFocalId = null, { initialMode = 'view' } = {}) {
  try {
    const { tree, membership, ownerName } = await backend.getTree(treeId);
    currentTreeId = tree.id;
    currentTreeMeta = tree;
    currentMembership = membership;
    currentOwnerName = ownerName;

    suppressAutoSave = true;
    store.replaceAll(tree.people || []);
    suppressAutoSave = false;

    setHomePersonId(tree.homePersonId || store.getAll()[0]?.id || null);
    clanFocalId = initialClanFocalId && canUserAccessClan(initialClanFocalId) ? initialClanFocalId : null;
    clanHistory = [];
    kinshipRootId = null;

    studioTreeTitle.textContent = tree.title;
    studioRoleBadge.textContent = getRoleLabel(membership.role);
    studioRoleBadge.className = `role-badge ${membership.role}`;
    studioTreeSub.textContent =
      membership.role === 'viewer'
        ? '보기 전용 권한 · 기준인을 클릭해 호칭을 확인하세요'
        : '사람 기준으로 배우자·자녀를 추가하고 공유하세요';

    const canEdit = membership.role === 'owner' || membership.role === 'editor';
    btnModeEdit.classList.toggle('hidden', !canEdit);
    btnOpenInvite.classList.toggle('hidden', !canEdit);

    showScreen('studio');

    const firstId = clanFocalId || store.getAll()[0]?.id || null;
    if (canEdit && initialMode === 'edit') {
      setAppMode('edit');
      setSelection(firstId ? [firstId] : []);
    } else {
      setAppMode('view');
      setKinshipRoot(null);
    }

    requestAnimationFrame(() => renderer.fitToView());
  } catch (err) {
    showToast(err.message || '가계도를 열 수 없습니다.');
    renderDashboard();
  }
}

async function processPendingInviteIfAny() {
  let code = null;
  try {
    code = sessionStorage.getItem(PENDING_INVITE_KEY);
    if (code) sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // ignore
  }
  if (!code) return false;

  try {
    const { tree } = await backend.acceptInvite(code);
    showToast(`초대 코드(${code})로 "${tree.title}" 가계도에 참여했습니다!`);
    await openTreeStudio(tree.id, null);
    return true;
  } catch (err) {
    showToast(err.message || '초대 코드 처리에 실패했습니다.');
    return false;
  }
}

async function onAuthReady() {
  if (!currentUser) {
    showScreen('landing');
    return;
  }
  const openedInvited = await processPendingInviteIfAny();
  if (!openedInvited) {
    await renderDashboard();
  }
}

// --- Platform UI Event Listeners ---
btnKakaoLogin.addEventListener('click', () => handleAuthOpenClick('login'));
btnLandingLoginTop.addEventListener('click', () => handleAuthOpenClick('login'));
if (btnLandingRegister) {
  btnLandingRegister.addEventListener('click', () => handleAuthOpenClick('register'));
}
btnCloseDemoLogin.addEventListener('click', () => demoLoginModal.classList.add('hidden'));
btnCancelDemoLogin.addEventListener('click', () => demoLoginModal.classList.add('hidden'));
btnSwitchDemoUser.addEventListener('click', () => openAuthModal('login'));

tabBtnAuthLogin.addEventListener('click', () => {
  switchAuthTab('login');
  authLoginUsername.focus();
});
tabBtnAuthRegister.addEventListener('click', () => {
  switchAuthTab('register');
  authRegUsername.focus();
});

authLoginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = authLoginUsername.value.trim();
  const password = authLoginPassword.value;
  if (!username || !password) return;
  try {
    setAuthError('');
    currentUser = await backend.loginWithPassword({ username, password });
    demoLoginModal.classList.add('hidden');
    authLoginPassword.value = '';
    showToast(`${currentUser.nickname}님, 환영합니다!`);
    await onAuthReady();
  } catch (err) {
    setAuthError(err.message || '로그인에 실패했습니다.');
  }
});

authRegisterForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = authRegUsername.value.trim();
  const password = authRegPassword.value;
  const nickname = authRegNickname.value.trim();
  if (!username || !password) return;
  try {
    setAuthError('');
    currentUser = await backend.registerWithPassword({ username, password, nickname });
    demoLoginModal.classList.add('hidden');
    authRegPassword.value = '';
    showToast(`${currentUser.nickname}님, 회원가입이 완료되었습니다!`);
    await onAuthReady();
  } catch (err) {
    setAuthError(err.message || '회원가입에 실패했습니다.');
  }
});

btnLogout.addEventListener('click', async () => {
  await backend.signOut();
  currentUser = null;
  currentTreeId = null;
  showScreen('landing');
  showToast('로그아웃되었습니다. 이 기기에 저장된 계정으로 비밀번호 없이 다시 로그인할 수 있습니다.');
});

btnBackDashboard.addEventListener('click', async () => {
  if (currentTreeId && currentMembership && currentMembership.role !== 'viewer') {
    await backend.saveTreePeople(currentTreeId, store.getAll(), homePersonId);
  }
  await renderDashboard();
});

// Create Tree Modal
btnOpenCreateTree.addEventListener('click', () => {
  inputNewTreeTitle.value = '';
  inputNewTreeDesc.value = '';
  chkNewTreeSample.checked = true;
  createTreeModal.classList.remove('hidden');
  inputNewTreeTitle.focus();
});
btnCloseCreateTree.addEventListener('click', () => createTreeModal.classList.add('hidden'));
btnCancelCreateTree.addEventListener('click', () => createTreeModal.classList.add('hidden'));

createTreeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { tree } = await backend.createTree({
      title: inputNewTreeTitle.value,
      description: inputNewTreeDesc.value,
      useSample: chkNewTreeSample.checked,
    });
    createTreeModal.classList.add('hidden');
    showToast(`"${tree.title}" 가계도를 생성했습니다.`);
    await openTreeStudio(tree.id, null, { initialMode: chkNewTreeSample.checked ? 'view' : 'edit' });
  } catch (err) {
    showToast(err.message || '가계도 생성에 실패했습니다.');
  }
});

// Join by Invite Code
joinInviteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = inputJoinCode.value.trim();
  if (!code) return;
  try {
    const { tree } = await backend.acceptInvite(code);
    inputJoinCode.value = '';
    showToast(`"${tree.title}" 가계도에 참여했습니다!`);
    await renderDashboard();
  } catch (err) {
    showToast(err.message || '초대 코드 참여에 실패했습니다.');
  }
});

// Invite Modal
btnOpenInvite.addEventListener('click', () => {
  inviteResultBox.classList.add('hidden');
  inviteModal.classList.remove('hidden');
});
btnCloseInvite.addEventListener('click', () => inviteModal.classList.add('hidden'));
btnDoneInvite.addEventListener('click', () => inviteModal.classList.add('hidden'));

btnGenerateInvite.addEventListener('click', async () => {
  if (!currentTreeId) return;
  const roleInput = document.querySelector('input[name="invite-role"]:checked');
  const role = roleInput ? roleInput.value : 'viewer';
  try {
    const invite = await backend.createInvite(currentTreeId, role);
    inviteResultCode.textContent = invite.code;
    inviteResultUrl.value = invite.url;
    inviteResultBox.classList.remove('hidden');
    showToast(`초대 코드(${invite.code})가 생성되었습니다.`);
  } catch (err) {
    showToast(err.message || '초대 생성에 실패했습니다.');
  }
});

btnCopyInviteCode.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteResultCode.textContent);
    showToast('초대 코드를 복사했습니다.');
  } catch {
    showToast(`초대 코드: ${inviteResultCode.textContent}`);
  }
});

btnCopyInviteUrl.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteResultUrl.value);
    showToast('초대 링크를 복사했습니다.');
  } catch {
    inviteResultUrl.select();
    showToast('초대 링크를 선택했습니다.');
  }
});

// New Linked Clan Confirm Modal
function closeNewClanConfirm() {
  pendingNewClanAction = null;
  newClanConfirmModal.classList.add('hidden');
}
btnCloseNewClanConfirm.addEventListener('click', closeNewClanConfirm);
btnCancelNewClanConfirm.addEventListener('click', closeNewClanConfirm);
btnProceedNewClanConfirm.addEventListener('click', async () => {
  const fn = pendingNewClanAction;
  closeNewClanConfirm();
  if (fn) await fn();
});

// Locked Spouse Clan Modal
btnCloseClanLock.addEventListener('click', () => clanLockModal.classList.add('hidden'));
btnCancelClanLock.addEventListener('click', () => clanLockModal.classList.add('hidden'));

btnSendClanRequest.addEventListener('click', async () => {
  if (!pendingLockRequest || !currentTreeId) return;
  try {
    await backend.requestClanAccess(
      currentTreeId,
      pendingLockRequest.focalPersonId,
      pendingLockRequest.clanLabel
    );
    clanLockModal.classList.add('hidden');
    pendingLockRequest = null;
    showToast('관리자에게 열람 허용 요청을 보냈습니다!');
  } catch (err) {
    clanLockModal.classList.add('hidden');
    showToast(err.message || '열람 요청 중 오류가 발생했습니다.');
  }
});

// ============================================================
// Bootstrap App
// ============================================================
async function bootstrap() {
  // Capture ?invite=CODE from URL if present
  const params = new URLSearchParams(window.location.search);
  const urlInvite = params.get('invite');
  if (urlInvite) {
    const cleanCode = urlInvite.trim().toUpperCase();
    try {
      sessionStorage.setItem(PENDING_INVITE_KEY, cleanCode);
    } catch {
      // ignore
    }
    landingInviteCodeEl.textContent = cleanCode;
    landingInviteNotice.classList.remove('hidden');
    params.delete('invite');
    const cleanUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : '');
    window.history.replaceState({}, '', cleanUrl);
  }

  const { user } = await detectAndInitBackend();
  currentUser = user;

  // Disable browser localStorage caching of tree data when backed by Cloudflare D1 or Supabase
  const isCloudBacked = backend.mode === 'cloudflare' || backend.mode === 'supabase';
  store.setLocalPersistence(!isCloudBacked);

  const pillLabel =
    backend.mode === 'cloudflare'
      ? 'Cloudflare D1'
      : backend.mode === 'supabase'
        ? 'Supabase 연동'
        : '로컬 데모 모드';
  landingModePill.textContent = pillLabel;
  landingModePill.classList.toggle('live', isCloudBacked);
  dashEnvPill.textContent = pillLabel;
  dashEnvPill.classList.toggle('live', isCloudBacked);

  await onAuthReady();
}

// ============================================================
// PWA Service Worker & Install Prompt
// ============================================================
let deferredInstallPrompt = null;
const btnInstallPwa = document.getElementById('btn-install-pwa');

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (btnInstallPwa) btnInstallPwa.classList.remove('hidden');
});

if (btnInstallPwa) {
  btnInstallPwa.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    btnInstallPwa.classList.add('hidden');
    if (outcome === 'accepted') {
      showToast('앱이 홈 화면에 설치되었습니다!');
    }
  });
}

bootstrap();
