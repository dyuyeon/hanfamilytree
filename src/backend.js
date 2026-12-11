/**
 * Unified Backend Adapter:
 * - Uses real Supabase Auth (Kakao OAuth) + Supabase PostgreSQL when src/config.js is configured.
 * - Automatically falls back to a full multi-user Local Demo Backend (LocalStorage)
 *   so every flow (Kakao Login, Dashboard, Invites, Locked Spouse Clans, Admin Approval)
 *   works out-of-the-box before Supabase keys are entered.
 */

import { SUPABASE_CONFIG, isSupabaseConfigured } from './config.js';
import { FamilyTreeStore } from './model.js';

const DEMO_DB_KEY = 'hanfamilytree_platform_db_v1';
const DEMO_SESSION_KEY = 'hanfamilytree_demo_user_v1';
const SAVED_ACCOUNTS_KEY = 'hanfamilytree_saved_accounts_v1';
const EXPLICIT_LOGOUT_KEY = 'hanfamilytree_explicit_logout_v1';

const DEMO_USERS = [
  { id: 'demo-admin', username: 'admin', password: '1234', nickname: '한지영 (관리자)', avatarUrl: '', badge: '내 계정 · 관리자' },
  { id: 'demo-kim', username: 'kim', password: '1234', nickname: '김철수 (가족)', avatarUrl: '', badge: '초대 테스트용' },
  { id: 'demo-lee', username: 'lee', password: '1234', nickname: '이영희 (가족)', avatarUrl: '', badge: '초대 테스트용' },
];

function readAllSavedAccounts() {
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAllSavedAccounts(list) {
  try {
    localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

function getSavedAccountsForMode(mode) {
  return readAllSavedAccounts()
    .filter((a) => a && a.mode === mode && a.userId && a.quickToken)
    .sort((a, b) => String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || '')));
}

function upsertSavedAccount({ mode, userId, username, nickname, quickToken }) {
  if (!userId || !quickToken) return;
  const all = readAllSavedAccounts().filter((a) => !(a.mode === mode && a.userId === userId));
  all.unshift({
    mode,
    userId,
    username: username || '',
    nickname: nickname || username || '사용자',
    quickToken,
    lastUsedAt: new Date().toISOString(),
  });
  writeAllSavedAccounts(all.slice(0, 12));
}

function removeSavedAccountLocal(mode, userId) {
  const all = readAllSavedAccounts().filter((a) => !(a.mode === mode && a.userId === userId));
  writeAllSavedAccounts(all);
}

function setExplicitLogoutFlag(val) {
  try {
    if (val) localStorage.setItem(EXPLICIT_LOGOUT_KEY, '1');
    else localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
  } catch {
    // ignore
  }
}

function isExplicitlyLoggedOut() {
  try {
    return localStorage.getItem(EXPLICIT_LOGOUT_KEY) === '1';
  } catch {
    return false;
  }
}

function randomCode(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function randomUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2, 11) + '-' + Date.now().toString(36);
}

function buildInviteUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('invite', code);
  return url.toString();
}

// ============================================================
// Local Demo Backend (used when Supabase config is empty)
// ============================================================
class LocalDemoBackend {
  constructor() {
    this.mode = 'demo';
    this.currentUser = null;
  }

  loadDb() {
    try {
      const raw = localStorage.getItem(DEMO_DB_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }

    // Seed initial DB: migrate any existing legacy single-tree localStorage data into admin's first tree
    const tempStore = new FamilyTreeStore();
    const hadLegacy = tempStore.loadFromStorage();
    if (!hadLegacy) {
      tempStore.loadSampleData();
    }
    const initialPeople = tempStore.getAll();
    const firstTreeId = 'tree-han-main';

    const db = {
      profiles: [...DEMO_USERS],
      trees: [
        {
          id: firstTreeId,
          title: '한씨 가문 가계도',
          description: '우리 가족 대표 가계도',
          ownerId: 'demo-admin',
          homePersonId: initialPeople[0]?.id || 'P001',
          people: initialPeople,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      members: [
        {
          id: 'mem-1',
          treeId: firstTreeId,
          userId: 'demo-admin',
          role: 'owner',
          allowedClanIds: [],
          joinedAt: new Date().toISOString(),
        },
      ],
      invites: [
        {
          code: 'HAN123',
          treeId: firstTreeId,
          role: 'viewer',
          createdBy: 'demo-admin',
          createdAt: new Date().toISOString(),
        },
      ],
      requests: [],
    };
    this.saveDb(db);
    return db;
  }

  saveDb(db) {
    try {
      localStorage.setItem(DEMO_DB_KEY, JSON.stringify(db));
    } catch (err) {
      console.warn('Demo DB 저장 실패:', err);
    }
  }

  async init() {
    const db = this.loadDb();
    // Ensure seeded demo accounts have username/password fields even on older localStorage DBs
    for (const seed of DEMO_USERS) {
      const existing = db.profiles.find((p) => p.id === seed.id);
      if (existing) {
        if (!existing.username) existing.username = seed.username;
        if (!existing.password) existing.password = seed.password;
      }
    }
    this.saveDb(db);

    try {
      const savedId = localStorage.getItem(DEMO_SESSION_KEY);
      if (savedId) {
        this.currentUser = db.profiles.find((u) => u.id === savedId) || null;
      }
    } catch {
      this.currentUser = null;
    }
    return this.currentUser;
  }

  getDemoAccounts() {
    return this.loadDb().profiles.filter((p) => p.badge);
  }

  getSavedAccounts() {
    return getSavedAccountsForMode('demo');
  }

  async registerWithPassword({ username, password, nickname }) {
    const cleanUser = String(username || '').trim().toLowerCase();
    const pass = String(password || '');
    const nick = String(nickname || '').trim() || cleanUser;
    if (!/^[a-z0-9._-]{3,24}$/.test(cleanUser)) {
      throw new Error('아이디는 영문 소문자·숫자·._- 조합 3~24자로 입력해 주세요.');
    }
    if (pass.length < 4) {
      throw new Error('비밀번호는 4자 이상 입력해 주세요.');
    }
    const db = this.loadDb();
    if (db.profiles.some((p) => (p.username || '').toLowerCase() === cleanUser)) {
      throw new Error('이미 사용 중인 아이디입니다.');
    }
    const user = {
      id: randomUuid(),
      username: cleanUser,
      password: pass,
      nickname: nick,
      avatarUrl: '',
    };
    db.profiles.push(user);
    this.saveDb(db);

    this.currentUser = user;
    setExplicitLogoutFlag(false);
    try {
      localStorage.setItem(DEMO_SESSION_KEY, user.id);
    } catch {
      // ignore
    }
    upsertSavedAccount({
      mode: 'demo',
      userId: user.id,
      username: user.username,
      nickname: user.nickname,
      quickToken: `demo-token-${user.id}`,
    });
    return user;
  }

  async loginWithPassword({ username, password }) {
    const cleanUser = String(username || '').trim().toLowerCase();
    const pass = String(password || '');
    const db = this.loadDb();
    const user = db.profiles.find(
      (p) => (p.username || '').toLowerCase() === cleanUser && p.password === pass
    );
    if (!user) {
      throw new Error('아이디 또는 비밀번호가 올바르지 않습니다.');
    }
    this.currentUser = user;
    setExplicitLogoutFlag(false);
    try {
      localStorage.setItem(DEMO_SESSION_KEY, user.id);
    } catch {
      // ignore
    }
    upsertSavedAccount({
      mode: 'demo',
      userId: user.id,
      username: user.username,
      nickname: user.nickname,
      quickToken: `demo-token-${user.id}`,
    });
    return user;
  }

  async quickLogin(quickToken) {
    const saved = getSavedAccountsForMode('demo').find((a) => a.quickToken === quickToken);
    if (!saved) throw new Error('저장된 계정 정보를 찾을 수 없습니다.');
    const db = this.loadDb();
    const user = db.profiles.find((p) => p.id === saved.userId);
    if (!user) {
      removeSavedAccountLocal('demo', saved.userId);
      throw new Error('만료된 계정입니다. 다시 로그인해 주세요.');
    }
    this.currentUser = user;
    setExplicitLogoutFlag(false);
    try {
      localStorage.setItem(DEMO_SESSION_KEY, user.id);
    } catch {
      // ignore
    }
    upsertSavedAccount({
      mode: 'demo',
      userId: user.id,
      username: user.username,
      nickname: user.nickname,
      quickToken: saved.quickToken,
    });
    return user;
  }

  async removeSavedAccount(userId) {
    removeSavedAccountLocal('demo', userId);
  }

  async signInWithKakao(demoUserId = 'demo-admin') {
    const db = this.loadDb();
    const user = db.profiles.find((u) => u.id === demoUserId) || db.profiles[0];
    this.currentUser = user;
    setExplicitLogoutFlag(false);
    try {
      localStorage.setItem(DEMO_SESSION_KEY, user.id);
    } catch {
      // ignore
    }
    upsertSavedAccount({
      mode: 'demo',
      userId: user.id,
      username: user.username || user.id,
      nickname: user.nickname,
      quickToken: `demo-token-${user.id}`,
    });
    return user;
  }

  async signOut() {
    this.currentUser = null;
    setExplicitLogoutFlag(true);
    try {
      localStorage.removeItem(DEMO_SESSION_KEY);
    } catch {
      // ignore
    }
  }

  async listMyTrees() {
    if (!this.currentUser) return [];
    const db = this.loadDb();
    const myMemberships = db.members.filter((m) => m.userId === this.currentUser.id);

    return myMemberships
      .map((membership) => {
        const tree = db.trees.find((t) => t.id === membership.treeId);
        if (!tree) return null;
        const owner = db.profiles.find((p) => p.id === tree.ownerId);
        const memberCount = db.members.filter((m) => m.treeId === tree.id).length;
        const pendingRequestsCount =
          membership.role === 'owner'
            ? db.requests.filter((r) => r.treeId === tree.id && r.status === 'pending').length
            : 0;
        return {
          tree,
          membership,
          ownerName: owner?.nickname || '관리자',
          memberCount,
          pendingRequestsCount,
        };
      })
      .filter(Boolean);
  }

  async createTree({ title, description = '', useSample = false }) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();
    const tempStore = new FamilyTreeStore();
    if (useSample) {
      tempStore.loadSampleData();
    }
    const people = tempStore.getAll();
    const treeId = randomUuid();
    const now = new Date().toISOString();

    const tree = {
      id: treeId,
      title: (title || '새 가족 관계도').trim(),
      description: description.trim(),
      ownerId: this.currentUser.id,
      homePersonId: people[0]?.id || null,
      people,
      createdAt: now,
      updatedAt: now,
    };
    const membership = {
      id: randomUuid(),
      treeId,
      userId: this.currentUser.id,
      role: 'owner',
      allowedClanIds: [],
      joinedAt: now,
    };

    db.trees.unshift(tree);
    db.members.push(membership);
    this.saveDb(db);
    return { tree, membership, ownerName: this.currentUser.nickname };
  }

  async getTree(treeId) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();
    const tree = db.trees.find((t) => t.id === treeId);
    if (!tree) throw new Error('가계도를 찾을 수 없습니다.');
    const membership = db.members.find(
      (m) => m.treeId === treeId && m.userId === this.currentUser.id
    );
    if (!membership) throw new Error('이 가계도에 접근할 권한이 없습니다.');
    const owner = db.profiles.find((p) => p.id === tree.ownerId);
    return { tree, membership, ownerName: owner?.nickname || '관리자' };
  }

  async saveTreePeople(treeId, people, homePersonId) {
    if (!this.currentUser) return;
    const db = this.loadDb();
    const tree = db.trees.find((t) => t.id === treeId);
    if (!tree) return;
    const membership = db.members.find(
      (m) => m.treeId === treeId && m.userId === this.currentUser.id
    );
    if (!membership || membership.role === 'viewer') return;

    tree.people = people;
    tree.homePersonId = homePersonId || people[0]?.id || null;
    tree.updatedAt = new Date().toISOString();
    this.saveDb(db);
  }

  async deleteTree(treeId) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();
    const tree = db.trees.find((t) => t.id === treeId);
    if (!tree || tree.ownerId !== this.currentUser.id) {
      throw new Error('가계도 관리자만 삭제할 수 있습니다.');
    }
    db.trees = db.trees.filter((t) => t.id !== treeId);
    db.members = db.members.filter((m) => m.treeId !== treeId);
    db.invites = db.invites.filter((i) => i.treeId !== treeId);
    db.requests = db.requests.filter((r) => r.treeId !== treeId);
    this.saveDb(db);
  }

  async createInvite(treeId, role = 'viewer') {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();
    const code = randomCode(6);
    const invite = {
      code,
      treeId,
      role: role === 'editor' ? 'editor' : 'viewer',
      createdBy: this.currentUser.id,
      createdAt: new Date().toISOString(),
    };
    db.invites.unshift(invite);
    this.saveDb(db);
    return { ...invite, url: buildInviteUrl(code) };
  }

  async acceptInvite(rawCode) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const code = (rawCode || '').trim().toUpperCase();
    if (!code) throw new Error('초대 코드를 입력해 주세요.');

    const db = this.loadDb();
    const invite = db.invites.find((i) => i.code === code);
    if (!invite) throw new Error('유효하지 않거나 만료된 초대 코드입니다.');

    const tree = db.trees.find((t) => t.id === invite.treeId);
    if (!tree) throw new Error('해당 가계도가 더 이상 존재하지 않습니다.');

    let membership = db.members.find(
      (m) => m.treeId === tree.id && m.userId === this.currentUser.id
    );
    if (!membership) {
      membership = {
        id: randomUuid(),
        treeId: tree.id,
        userId: this.currentUser.id,
        role: invite.role,
        allowedClanIds: [], // Invited users start with spouse clans locked
        joinedAt: new Date().toISOString(),
      };
      db.members.push(membership);
      this.saveDb(db);
    } else if (membership.role === 'viewer' && invite.role === 'editor') {
      membership.role = 'editor';
      this.saveDb(db);
    }

    return { tree, membership };
  }

  async requestClanAccess(treeId, focalPersonId, clanLabel) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();

    const existing = db.requests.find(
      (r) =>
        r.treeId === treeId &&
        r.requesterId === this.currentUser.id &&
        r.focalPersonId === focalPersonId &&
        r.status === 'pending'
    );
    if (existing) {
      throw new Error('이미 관리자에게 열람 허용을 요청해 승인 대기 중입니다.');
    }

    const req = {
      id: randomUuid(),
      treeId,
      requesterId: this.currentUser.id,
      requesterName: this.currentUser.nickname,
      focalPersonId,
      clanLabel,
      status: 'pending',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    db.requests.unshift(req);
    this.saveDb(db);
    return req;
  }

  async listIncomingRequests() {
    if (!this.currentUser) return [];
    const db = this.loadDb();
    const ownedTreeIds = new Set(
      db.trees.filter((t) => t.ownerId === this.currentUser.id).map((t) => t.id)
    );
    return db.requests
      .filter((r) => ownedTreeIds.has(r.treeId))
      .map((r) => {
        const tree = db.trees.find((t) => t.id === r.treeId);
        return { ...r, treeTitle: tree?.title || '가계도' };
      });
  }

  async listOutgoingRequests() {
    if (!this.currentUser) return [];
    const db = this.loadDb();
    return db.requests
      .filter((r) => r.requesterId === this.currentUser.id)
      .map((r) => {
        const tree = db.trees.find((t) => t.id === r.treeId);
        return { ...r, treeTitle: tree?.title || '가계도' };
      });
  }

  async grantSelfClanAccess(treeId, focalPersonId) {
    if (!this.currentUser) return;
    const db = this.loadDb();
    const member = db.members.find(
      (m) => m.treeId === treeId && m.userId === this.currentUser.id
    );
    if (member && member.role !== 'owner') {
      if (!Array.isArray(member.allowedClanIds)) member.allowedClanIds = [];
      if (!member.allowedClanIds.includes(focalPersonId)) {
        member.allowedClanIds.push(focalPersonId);
        this.saveDb(db);
      }
    }
  }

  async resolveClanRequest(requestId, approve) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const db = this.loadDb();
    const req = db.requests.find((r) => r.id === requestId);
    if (!req) throw new Error('요청을 찾을 수 없습니다.');

    const tree = db.trees.find((t) => t.id === req.treeId);
    if (!tree || tree.ownerId !== this.currentUser.id) {
      throw new Error('가계도 관리자만 승인/거절할 수 있습니다.');
    }

    req.status = approve ? 'approved' : 'rejected';
    req.resolvedAt = new Date().toISOString();

    if (approve) {
      const member = db.members.find(
        (m) => m.treeId === req.treeId && m.userId === req.requesterId
      );
      if (member) {
        if (!Array.isArray(member.allowedClanIds)) member.allowedClanIds = [];
        if (!member.allowedClanIds.includes(req.focalPersonId)) {
          member.allowedClanIds.push(req.focalPersonId);
        }
      }
    }

    this.saveDb(db);
    return req;
  }
}

// ============================================================
// Real Supabase Backend (Kakao OAuth + Postgres)
// ============================================================
class SupabaseBackend {
  constructor() {
    this.mode = 'supabase';
    this.client = null;
    this.currentUser = null;
  }

  async ensureClient() {
    if (this.client) return this.client;
    const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    this.client = mod.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
    return this.client;
  }

  async init() {
    const sb = await this.ensureClient();
    const { data } = await sb.auth.getSession();
    const authUser = data?.session?.user || null;
    if (!authUser) {
      this.currentUser = null;
      return null;
    }

    const { data: profile } = await sb
      .from('profiles')
      .select('id, nickname, avatar_url')
      .eq('id', authUser.id)
      .maybeSingle();

    this.currentUser = {
      id: authUser.id,
      nickname:
        profile?.nickname ||
        authUser.user_metadata?.name ||
        authUser.user_metadata?.full_name ||
        '카카오 사용자',
      avatarUrl: profile?.avatar_url || authUser.user_metadata?.avatar_url || '',
    };
    return this.currentUser;
  }

  getDemoAccounts() {
    return [];
  }

  getSavedAccounts() {
    return [];
  }

  async signInWithKakao() {
    const sb = await this.ensureClient();
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'kakao',
      options: { redirectTo },
    });
    if (error) throw error;
    return null;
  }

  async signOut() {
    const sb = await this.ensureClient();
    await sb.auth.signOut();
    this.currentUser = null;
  }

  async listMyTrees() {
    if (!this.currentUser) return [];
    const sb = await this.ensureClient();

    const { data: memberships, error } = await sb
      .from('tree_members')
      .select('id, tree_id, user_id, role, allowed_clan_ids, joined_at')
      .eq('user_id', this.currentUser.id);
    if (error) throw error;
    if (!memberships || memberships.length === 0) return [];

    const treeIds = memberships.map((m) => m.tree_id);
    const { data: trees, error: treeErr } = await sb
      .from('family_trees')
      .select('id, title, description, owner_id, home_person_id, people_json, created_at, updated_at')
      .in('id', treeIds)
      .order('updated_at', { ascending: false });
    if (treeErr) throw treeErr;

    const ownerIds = [...new Set((trees || []).map((t) => t.owner_id))];
    const { data: owners } = await sb
      .from('profiles')
      .select('id, nickname')
      .in('id', ownerIds);
    const ownerMap = new Map((owners || []).map((o) => [o.id, o.nickname]));

    const { data: pendingReqs } = await sb
      .from('clan_access_requests')
      .select('id, tree_id')
      .in('tree_id', treeIds)
      .eq('status', 'pending');

    return (trees || []).map((t) => {
      const m = memberships.find((x) => x.tree_id === t.id);
      const pendingRequestsCount =
        m?.role === 'owner'
          ? (pendingReqs || []).filter((r) => r.tree_id === t.id).length
          : 0;
      return {
        tree: {
          id: t.id,
          title: t.title,
          description: t.description || '',
          ownerId: t.owner_id,
          homePersonId: t.home_person_id,
          people: Array.isArray(t.people_json) ? t.people_json : [],
          createdAt: t.created_at,
          updatedAt: t.updated_at,
        },
        membership: {
          id: m.id,
          treeId: m.tree_id,
          userId: m.user_id,
          role: m.role,
          allowedClanIds: Array.isArray(m.allowed_clan_ids) ? m.allowed_clan_ids : [],
          joinedAt: m.joined_at,
        },
        ownerName: ownerMap.get(t.owner_id) || '관리자',
        memberCount: 1,
        pendingRequestsCount,
      };
    });
  }

  async createTree({ title, description = '', useSample = false }) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const sb = await this.ensureClient();
    const tempStore = new FamilyTreeStore();
    if (useSample) tempStore.loadSampleData();
    const people = tempStore.getAll();

    const { data: treeRow, error } = await sb
      .from('family_trees')
      .insert({
        title: (title || '새 가족 관계도').trim(),
        description: description.trim(),
        owner_id: this.currentUser.id,
        home_person_id: people[0]?.id || null,
        people_json: people,
      })
      .select()
      .single();
    if (error) throw error;

    const { data: memRow, error: memErr } = await sb
      .from('tree_members')
      .insert({
        tree_id: treeRow.id,
        user_id: this.currentUser.id,
        role: 'owner',
        allowed_clan_ids: [],
      })
      .select()
      .single();
    if (memErr) throw memErr;

    return {
      tree: {
        id: treeRow.id,
        title: treeRow.title,
        description: treeRow.description || '',
        ownerId: treeRow.owner_id,
        homePersonId: treeRow.home_person_id,
        people,
        createdAt: treeRow.created_at,
        updatedAt: treeRow.updated_at,
      },
      membership: {
        id: memRow.id,
        treeId: memRow.tree_id,
        userId: memRow.user_id,
        role: memRow.role,
        allowedClanIds: [],
        joinedAt: memRow.joined_at,
      },
      ownerName: this.currentUser.nickname,
    };
  }

  async getTree(treeId) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const sb = await this.ensureClient();

    const { data: t, error } = await sb
      .from('family_trees')
      .select('*')
      .eq('id', treeId)
      .single();
    if (error || !t) throw new Error('가계도를 찾을 수 없습니다.');

    const { data: m } = await sb
      .from('tree_members')
      .select('*')
      .eq('tree_id', treeId)
      .eq('user_id', this.currentUser.id)
      .maybeSingle();
    if (!m) throw new Error('이 가계도에 접근할 권한이 없습니다.');

    const { data: owner } = await sb
      .from('profiles')
      .select('nickname')
      .eq('id', t.owner_id)
      .maybeSingle();

    return {
      tree: {
        id: t.id,
        title: t.title,
        description: t.description || '',
        ownerId: t.owner_id,
        homePersonId: t.home_person_id,
        people: Array.isArray(t.people_json) ? t.people_json : [],
        createdAt: t.created_at,
        updatedAt: t.updated_at,
      },
      membership: {
        id: m.id,
        treeId: m.tree_id,
        userId: m.user_id,
        role: m.role,
        allowedClanIds: Array.isArray(m.allowed_clan_ids) ? m.allowed_clan_ids : [],
        joinedAt: m.joined_at,
      },
      ownerName: owner?.nickname || '관리자',
    };
  }

  async saveTreePeople(treeId, people, homePersonId) {
    if (!this.currentUser) return;
    const sb = await this.ensureClient();
    await sb
      .from('family_trees')
      .update({
        people_json: people,
        home_person_id: homePersonId || people[0]?.id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', treeId);
  }

  async deleteTree(treeId) {
    const sb = await this.ensureClient();
    const { error } = await sb.from('family_trees').delete().eq('id', treeId);
    if (error) throw error;
  }

  async createInvite(treeId, role = 'viewer') {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const sb = await this.ensureClient();
    const code = randomCode(6);
    const { error } = await sb.from('tree_invites').insert({
      code,
      tree_id: treeId,
      role: role === 'editor' ? 'editor' : 'viewer',
      created_by: this.currentUser.id,
    });
    if (error) throw error;
    return { code, treeId, role, url: buildInviteUrl(code) };
  }

  async acceptInvite(rawCode) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const code = (rawCode || '').trim().toUpperCase();
    const sb = await this.ensureClient();

    const { data: invite, error } = await sb
      .from('tree_invites')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (error || !invite) throw new Error('유효하지 않거나 만료된 초대 코드입니다.');

    const { data: existing } = await sb
      .from('tree_members')
      .select('*')
      .eq('tree_id', invite.tree_id)
      .eq('user_id', this.currentUser.id)
      .maybeSingle();

    if (!existing) {
      const { error: insErr } = await sb.from('tree_members').insert({
        tree_id: invite.tree_id,
        user_id: this.currentUser.id,
        role: invite.role,
        allowed_clan_ids: [],
      });
      if (insErr) throw insErr;
    }

    return this.getTree(invite.tree_id);
  }

  async requestClanAccess(treeId, focalPersonId, clanLabel) {
    if (!this.currentUser) throw new Error('로그인이 필요합니다.');
    const sb = await this.ensureClient();

    const { data: existing } = await sb
      .from('clan_access_requests')
      .select('id')
      .eq('tree_id', treeId)
      .eq('requester_id', this.currentUser.id)
      .eq('focal_person_id', focalPersonId)
      .eq('status', 'pending')
      .maybeSingle();
    if (existing) throw new Error('이미 관리자에게 열람 허용을 요청해 승인 대기 중입니다.');

    const { data, error } = await sb
      .from('clan_access_requests')
      .insert({
        tree_id: treeId,
        requester_id: this.currentUser.id,
        requester_name: this.currentUser.nickname,
        focal_person_id: focalPersonId,
        clan_label: clanLabel,
        status: 'pending',
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async listIncomingRequests() {
    if (!this.currentUser) return [];
    const sb = await this.ensureClient();
    const { data: owned } = await sb
      .from('family_trees')
      .select('id, title')
      .eq('owner_id', this.currentUser.id);
    if (!owned || owned.length === 0) return [];
    const titleMap = new Map(owned.map((t) => [t.id, t.title]));

    const { data: reqs } = await sb
      .from('clan_access_requests')
      .select('*')
      .in('tree_id', owned.map((t) => t.id))
      .order('created_at', { ascending: false });

    return (reqs || []).map((r) => ({
      id: r.id,
      treeId: r.tree_id,
      treeTitle: titleMap.get(r.tree_id) || '가계도',
      requesterId: r.requester_id,
      requesterName: r.requester_name,
      focalPersonId: r.focal_person_id,
      clanLabel: r.clan_label,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  async listOutgoingRequests() {
    if (!this.currentUser) return [];
    const sb = await this.ensureClient();
    const { data: reqs } = await sb
      .from('clan_access_requests')
      .select('*')
      .eq('requester_id', this.currentUser.id)
      .order('created_at', { ascending: false });
    if (!reqs || reqs.length === 0) return [];

    const treeIds = [...new Set(reqs.map((r) => r.tree_id))];
    const { data: trees } = await sb
      .from('family_trees')
      .select('id, title')
      .in('id', treeIds);
    const titleMap = new Map((trees || []).map((t) => [t.id, t.title]));

    return reqs.map((r) => ({
      id: r.id,
      treeId: r.tree_id,
      treeTitle: titleMap.get(r.tree_id) || '가계도',
      requesterId: r.requester_id,
      requesterName: r.requester_name,
      focalPersonId: r.focal_person_id,
      clanLabel: r.clan_label,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  async grantSelfClanAccess(treeId, focalPersonId) {
    if (!this.currentUser) return;
    const sb = await this.ensureClient();
    const { data: member } = await sb
      .from('tree_members')
      .select('id, role, allowed_clan_ids')
      .eq('tree_id', treeId)
      .eq('user_id', this.currentUser.id)
      .maybeSingle();
    if (member && member.role !== 'owner') {
      const next = Array.from(new Set([...(member.allowed_clan_ids || []), focalPersonId]));
      await sb.from('tree_members').update({ allowed_clan_ids: next }).eq('id', member.id);
    }
  }

  async resolveClanRequest(requestId, approve) {
    const sb = await this.ensureClient();
    const { data: req, error } = await sb
      .from('clan_access_requests')
      .update({
        status: approve ? 'approved' : 'rejected',
        resolved_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .select()
      .single();
    if (error) throw error;

    if (approve && req) {
      const { data: member } = await sb
        .from('tree_members')
        .select('id, allowed_clan_ids')
        .eq('tree_id', req.tree_id)
        .eq('user_id', req.requester_id)
        .single();
      if (member) {
        const nextAllowed = Array.from(
          new Set([...(member.allowed_clan_ids || []), req.focal_person_id])
        );
        await sb
          .from('tree_members')
          .update({ allowed_clan_ids: nextAllowed })
          .eq('id', member.id);
      }
    }
    return req;
  }
}

// ============================================================
// Cloudflare Workers + D1 Backend (Private DB by Unique Tree ID)
// ============================================================
class CloudflareApiBackend {
  constructor() {
    this.mode = 'cloudflare';
    this.currentUser = null;
    this.kakaoEnabled = false;
  }

  async apiFetch(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `요청 실패 (${res.status})`);
    }
    return data;
  }

  async init() {
    const data = await this.apiFetch('/api/auth/me', { method: 'GET' });
    this.currentUser = data.user || null;
    this.kakaoEnabled = Boolean(data.kakaoEnabled);

    // If cookie was purged by browser (e.g. mobile Safari) and user never explicitly logged out,
    // silently restore login using the most recent saved device token so this device stays logged in!
    if (!this.currentUser && !isExplicitlyLoggedOut()) {
      const saved = this.getSavedAccounts();
      if (saved.length > 0) {
        try {
          await this.quickLogin(saved[0].quickToken);
        } catch {
          // ignore if token was revoked
        }
      }
    }
    return this.currentUser;
  }

  getDemoAccounts() {
    return [];
  }

  getSavedAccounts() {
    return getSavedAccountsForMode('cloudflare');
  }

  async registerWithPassword({ username, password, nickname }) {
    const data = await this.apiFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password, nickname }),
    });
    this.currentUser = data.user;
    setExplicitLogoutFlag(false);
    if (data.user && data.quickToken) {
      upsertSavedAccount({
        mode: 'cloudflare',
        userId: data.user.id,
        username: data.user.username,
        nickname: data.user.nickname,
        quickToken: data.quickToken,
      });
    }
    return this.currentUser;
  }

  async loginWithPassword({ username, password }) {
    const data = await this.apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    this.currentUser = data.user;
    setExplicitLogoutFlag(false);
    if (data.user && data.quickToken) {
      upsertSavedAccount({
        mode: 'cloudflare',
        userId: data.user.id,
        username: data.user.username,
        nickname: data.user.nickname,
        quickToken: data.quickToken,
      });
    }
    return this.currentUser;
  }

  async quickLogin(quickToken) {
    try {
      const data = await this.apiFetch('/api/auth/quick-login', {
        method: 'POST',
        body: JSON.stringify({ quickToken }),
      });
      this.currentUser = data.user;
      setExplicitLogoutFlag(false);
      if (data.user) {
        upsertSavedAccount({
          mode: 'cloudflare',
          userId: data.user.id,
          username: data.user.username,
          nickname: data.user.nickname,
          quickToken,
        });
      }
      return this.currentUser;
    } catch (err) {
      // Remove stale token if server rejected it
      const match = this.getSavedAccounts().find((a) => a.quickToken === quickToken);
      if (match && /만료|삭제/.test(err.message || '')) {
        removeSavedAccountLocal('cloudflare', match.userId);
      }
      throw err;
    }
  }

  async removeSavedAccount(userId, quickToken) {
    removeSavedAccountLocal('cloudflare', userId);
    if (quickToken) {
      await this.apiFetch('/api/auth/revoke-device', {
        method: 'POST',
        body: JSON.stringify({ quickToken }),
      }).catch(() => {});
    }
  }

  async signInWithKakao() {
    if (this.kakaoEnabled) {
      setExplicitLogoutFlag(false);
      window.location.href = '/api/auth/kakao';
      return null;
    }
    throw new Error('카카오 로그인이 설정되지 않았습니다. 아이디·비밀번호로 로그인해 주세요.');
  }

  async signOut() {
    await this.apiFetch('/api/auth/logout', { method: 'POST' });
    this.currentUser = null;
    setExplicitLogoutFlag(true);
  }

  async listMyTrees() {
    const data = await this.apiFetch('/api/trees', { method: 'GET' });
    return data.items || [];
  }

  async createTree({ title, description = '', useSample = false }) {
    const tempStore = new FamilyTreeStore();
    tempStore.setLocalPersistence(false);
    if (useSample) tempStore.loadSampleData();
    const people = tempStore.getAll();
    return this.apiFetch('/api/trees', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description,
        people,
        homePersonId: people[0]?.id || null,
      }),
    });
  }

  async getTree(treeId) {
    return this.apiFetch(`/api/trees/${encodeURIComponent(treeId)}`, { method: 'GET' });
  }

  async saveTreePeople(treeId, people, homePersonId) {
    await this.apiFetch(`/api/trees/${encodeURIComponent(treeId)}/people`, {
      method: 'PUT',
      body: JSON.stringify({ people, homePersonId }),
    });
  }

  async deleteTree(treeId) {
    await this.apiFetch(`/api/trees/${encodeURIComponent(treeId)}`, { method: 'DELETE' });
  }

  async createInvite(treeId, role = 'viewer') {
    return this.apiFetch(`/api/trees/${encodeURIComponent(treeId)}/invites`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  }

  async acceptInvite(rawCode) {
    return this.apiFetch('/api/invites/accept', {
      method: 'POST',
      body: JSON.stringify({ code: rawCode }),
    });
  }

  async requestClanAccess(treeId, focalPersonId, clanLabel) {
    return this.apiFetch('/api/requests', {
      method: 'POST',
      body: JSON.stringify({ treeId, focalPersonId, clanLabel }),
    });
  }

  async listIncomingRequests() {
    const data = await this.apiFetch('/api/requests/incoming', { method: 'GET' });
    return data.items || [];
  }

  async listOutgoingRequests() {
    const data = await this.apiFetch('/api/requests/outgoing', { method: 'GET' });
    return data.items || [];
  }

  async grantSelfClanAccess(treeId, focalPersonId) {
    await this.apiFetch(`/api/trees/${encodeURIComponent(treeId)}/self-clan-access`, {
      method: 'POST',
      body: JSON.stringify({ focalPersonId }),
    });
  }

  async resolveClanRequest(requestId, approve) {
    return this.apiFetch(`/api/requests/${encodeURIComponent(requestId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ approve }),
    });
  }
}

export let backend = isSupabaseConfigured() ? new SupabaseBackend() : new LocalDemoBackend();

/**
 * Auto-detect Cloudflare Workers + D1 API on the same origin.
 * Falls back cleanly to Supabase or Local Demo mode when running on static hosting.
 */
export async function detectAndInitBackend() {
  if (!isSupabaseConfigured()) {
    try {
      const res = await fetch('/api/health', { credentials: 'include' });
      if (res.ok) {
        const info = await res.json().catch(() => null);
        if (info && info.backend === 'cloudflare-d1') {
          backend = new CloudflareApiBackend();
        }
      }
    } catch {
      // Static hosting without /api/health -> keep LocalDemoBackend
    }
  }
  const user = await backend.init();
  return { backend, user };
}
