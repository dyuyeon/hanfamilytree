/**
 * Cloudflare Worker: 가족 관계도 스튜디오 API + Static Assets
 *
 * - Stores every family tree privately in Cloudflare D1 (SQLite) by unique UUID.
 * - Handles session auth (real Kakao OAuth when KAKAO_REST_API_KEY secret is set,
 *   plus instant nickname session login so multi-device sharing works immediately).
 * - Enforces owner / editor / viewer roles and spouse-clan lock/approval on the server.
 */

const SESSION_COOKIE = 'hft_session';
const SESSION_DAYS = 365;

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(saltHex), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return toHex(new Uint8Array(bits));
}

async function createDeviceTokenForUser(env, userId) {
  const token = secureRandomToken(24);
  const now = new Date().toISOString();
  await env.DB.prepare(
    'INSERT INTO device_tokens (token, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)'
  )
    .bind(token, userId, now, now)
    .run();
  return token;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function errorJson(message, status = 400) {
  return json({ error: message }, status);
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = new Map();
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, decodeURIComponent(val));
  }
  return map;
}

function makeSessionCookie(token, request, clear = false) {
  const isHttps = new URL(request.url).protocol === 'https:';
  const maxAge = clear ? 0 : SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function secureRandomToken(bytes = 24) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function secureInviteCode(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

async function getSessionUser(request, env) {
  const cookies = parseCookies(request);
  const token = cookies.get(SESSION_COOKIE);
  if (!token) return null;

  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.nickname, u.avatar_url, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`
  )
    .bind(token)
    .first();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }

  return {
    id: row.id,
    username: row.username || '',
    nickname: row.nickname,
    avatarUrl: row.avatar_url || '',
    sessionToken: token,
  };
}

async function createSessionForUser(env, userId, request) {
  const token = secureRandomToken(24);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await env.DB.prepare(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  )
    .bind(token, userId, now.toISOString(), expires.toISOString())
    .run();

  return makeSessionCookie(token, request, false);
}

function formatTreeRow(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    ownerId: row.owner_id,
    homePersonId: row.home_person_id || null,
    people: safeJsonParse(row.people_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatMemberRow(row) {
  return {
    id: row.id,
    treeId: row.tree_id,
    userId: row.user_id,
    role: row.role,
    allowedClanIds: safeJsonParse(row.allowed_clan_ids, []),
    joinedAt: row.joined_at,
  };
}

async function handleApi(request, env, url) {
  const method = request.method.toUpperCase();
  const path = url.pathname;
  const kakaoEnabled = Boolean(env.KAKAO_REST_API_KEY);

  // Health check
  if (method === 'GET' && path === '/api/health') {
    return json({ ok: true, backend: 'cloudflare-d1', kakaoEnabled });
  }

  // Auth: current user (auto-renews 365-day sliding session so this device stays logged in)
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getSessionUser(request, env);
    if (user) {
      const nextExpires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?')
        .bind(nextExpires, user.sessionToken)
        .run();
      return json(
        {
          user: { id: user.id, username: user.username, nickname: user.nickname, avatarUrl: user.avatarUrl },
          kakaoEnabled,
        },
        200,
        { 'Set-Cookie': makeSessionCookie(user.sessionToken, request, false) }
      );
    }
    return json({ user: null, kakaoEnabled });
  }

  // Auth: ID + Password Sign Up
  if (method === 'POST' && path === '/api/auth/register') {
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const nickname = String(body.nickname || '').trim() || username;

    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      return errorJson('아이디는 영문 소문자·숫자·._- 조합 3~24자로 입력해 주세요.', 400);
    }
    if (password.length < 4) {
      return errorJson('비밀번호는 4자 이상 입력해 주세요.', 400);
    }

    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?')
      .bind(username)
      .first();
    if (exists) return errorJson('이미 사용 중인 아이디입니다.', 409);

    const id = crypto.randomUUID();
    const salt = secureRandomToken(16);
    const passHash = await hashPassword(password, salt);
    const now = new Date().toISOString();

    await env.DB.prepare(
      'INSERT INTO users (id, username, password_hash, password_salt, nickname, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(id, username, passHash, salt, nickname, '', now)
      .run();

    const cookie = await createSessionForUser(env, id, request);
    const quickToken = await createDeviceTokenForUser(env, id);
    console.log(JSON.stringify({ event: 'auth_register', userId: id }));
    return json(
      { user: { id, username, nickname, avatarUrl: '' }, quickToken },
      201,
      { 'Set-Cookie': cookie }
    );
  }

  // Auth: ID + Password Login
  if (method === 'POST' && path === '/api/auth/login') {
    const body = await request.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!username || !password) {
      return errorJson('아이디와 비밀번호를 모두 입력해 주세요.', 400);
    }

    const user = await env.DB.prepare(
      'SELECT id, username, nickname, avatar_url, password_hash, password_salt FROM users WHERE username = ?'
    )
      .bind(username)
      .first();

    if (!user || !user.password_hash || !user.password_salt) {
      return errorJson('아이디 또는 비밀번호가 올바르지 않습니다.', 401);
    }

    const computed = await hashPassword(password, user.password_salt);
    if (!constantTimeEqual(computed, user.password_hash)) {
      return errorJson('아이디 또는 비밀번호가 올바르지 않습니다.', 401);
    }

    const cookie = await createSessionForUser(env, user.id, request);
    const quickToken = await createDeviceTokenForUser(env, user.id);
    console.log(JSON.stringify({ event: 'auth_login', userId: user.id, mode: 'password' }));
    return json(
      {
        user: { id: user.id, username: user.username, nickname: user.nickname, avatarUrl: user.avatar_url || '' },
        quickToken,
      },
      200,
      { 'Set-Cookie': cookie }
    );
  }

  // Auth: 1-Click Passwordless Re-Login for previously logged-in account on this device
  if (method === 'POST' && path === '/api/auth/quick-login') {
    const body = await request.json().catch(() => ({}));
    const quickToken = String(body.quickToken || '').trim();
    if (!quickToken) return errorJson('저장된 로그인 정보가 없습니다.', 400);

    const row = await env.DB.prepare(
      `SELECT u.id, u.username, u.nickname, u.avatar_url
       FROM device_tokens dt
       JOIN users u ON u.id = dt.user_id
       WHERE dt.token = ?`
    )
      .bind(quickToken)
      .first();

    if (!row) return errorJson('만료되었거나 삭제된 기기 계정입니다. 비밀번호로 다시 로그인해 주세요.', 401);

    await env.DB.prepare('UPDATE device_tokens SET last_used_at = ? WHERE token = ?')
      .bind(new Date().toISOString(), quickToken)
      .run();

    const cookie = await createSessionForUser(env, row.id, request);
    console.log(JSON.stringify({ event: 'auth_login', userId: row.id, mode: 'quick_device' }));
    return json(
      {
        user: { id: row.id, username: row.username || '', nickname: row.nickname, avatarUrl: row.avatar_url || '' },
      },
      200,
      { 'Set-Cookie': cookie }
    );
  }

  // Auth: revoke saved device token
  if (method === 'POST' && path === '/api/auth/revoke-device') {
    const body = await request.json().catch(() => ({}));
    const quickToken = String(body.quickToken || '').trim();
    if (quickToken) {
      await env.DB.prepare('DELETE FROM device_tokens WHERE token = ?').bind(quickToken).run();
    }
    return json({ ok: true });
  }

  // Auth: Real Kakao OAuth2 redirect
  if (method === 'GET' && path === '/api/auth/kakao') {
    if (!kakaoEnabled) {
      return errorJson('KAKAO_REST_API_KEY 시크릿이 아직 설정되지 않았습니다.', 501);
    }
    const redirectUri = `${url.origin}/api/auth/kakao/callback`;
    const authUrl = new URL('https://kauth.kakao.com/oauth/authorize');
    authUrl.searchParams.set('client_id', env.KAKAO_REST_API_KEY);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    return Response.redirect(authUrl.toString(), 302);
  }

  // Auth: Real Kakao OAuth2 callback
  if (method === 'GET' && path === '/api/auth/kakao/callback') {
    if (!kakaoEnabled) return Response.redirect(`${url.origin}/`, 302);
    const code = url.searchParams.get('code');
    if (!code) return Response.redirect(`${url.origin}/`, 302);

    const redirectUri = `${url.origin}/api/auth/kakao/callback`;
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: env.KAKAO_REST_API_KEY,
      redirect_uri: redirectUri,
      code,
    });
    if (env.KAKAO_CLIENT_SECRET) {
      tokenParams.set('client_secret', env.KAKAO_CLIENT_SECRET);
    }

    const tokenRes = await fetch('https://kauth.kakao.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: tokenParams,
    });
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      console.error(JSON.stringify({ event: 'kakao_token_error', error: tokenData }));
      return Response.redirect(`${url.origin}/`, 302);
    }

    const profileRes = await fetch('https://kapi.kakao.com/v2/user/me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profileData = await profileRes.json();
    const kakaoId = String(profileData.id || '');
    const nickname =
      profileData.kakao_account?.profile?.nickname ||
      profileData.properties?.nickname ||
      '카카오 사용자';
    const avatarUrl =
      profileData.kakao_account?.profile?.profile_image_url ||
      profileData.properties?.profile_image ||
      '';

    let user = await env.DB.prepare('SELECT id FROM users WHERE kakao_id = ?')
      .bind(kakaoId)
      .first();
    const now = new Date().toISOString();
    if (!user) {
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO users (id, kakao_id, nickname, avatar_url, created_at) VALUES (?, ?, ?, ?, ?)'
      )
        .bind(id, kakaoId, nickname, avatarUrl, now)
        .run();
      user = { id };
    } else {
      await env.DB.prepare('UPDATE users SET nickname = ?, avatar_url = ? WHERE id = ?')
        .bind(nickname, avatarUrl, user.id)
        .run();
    }

    const cookie = await createSessionForUser(env, user.id, request);
    console.log(JSON.stringify({ event: 'auth_login', userId: user.id, mode: 'kakao' }));
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${url.origin}/`,
        'Set-Cookie': cookie,
      },
    });
  }

  // Auth: logout
  if (method === 'POST' && path === '/api/auth/logout') {
    const user = await getSessionUser(request, env);
    if (user) {
      await env.DB.prepare('DELETE FROM sessions WHERE token = ?')
        .bind(user.sessionToken)
        .run();
    }
    return json({ ok: true }, 200, {
      'Set-Cookie': makeSessionCookie('', request, true),
    });
  }

  // All routes below require an authenticated session
  const user = await getSessionUser(request, env);
  if (!user) return errorJson('로그인이 필요합니다.', 401);

  // GET /api/trees — list all trees accessible by current user
  if (method === 'GET' && path === '/api/trees') {
    const rows = await env.DB.prepare(
      `SELECT
         ft.*,
         tm.id AS m_id, tm.role AS m_role, tm.allowed_clan_ids AS m_allowed, tm.joined_at AS m_joined,
         ou.nickname AS owner_name,
         (SELECT COUNT(*) FROM tree_members tm2 WHERE tm2.tree_id = ft.id) AS member_count,
         (SELECT COUNT(*) FROM clan_access_requests r WHERE r.tree_id = ft.id AND r.status = 'pending') AS pending_count
       FROM tree_members tm
       JOIN family_trees ft ON ft.id = tm.tree_id
       JOIN users ou ON ou.id = ft.owner_id
       WHERE tm.user_id = ?
       ORDER BY ft.updated_at DESC`
    )
      .bind(user.id)
      .all();

    const items = (rows.results || []).map((r) => ({
      tree: formatTreeRow(r),
      membership: {
        id: r.m_id,
        treeId: r.id,
        userId: user.id,
        role: r.m_role,
        allowedClanIds: safeJsonParse(r.m_allowed, []),
        joinedAt: r.m_joined,
      },
      ownerName: r.owner_name || '관리자',
      memberCount: Number(r.member_count || 1),
      pendingRequestsCount: r.m_role === 'owner' ? Number(r.pending_count || 0) : 0,
    }));

    return json({ items });
  }

  // POST /api/trees — create a new family tree with a unique UUID in D1
  if (method === 'POST' && path === '/api/trees') {
    const body = await request.json().catch(() => ({}));
    const title = String(body.title || '새 가족 관계도').trim() || '새 가족 관계도';
    const description = String(body.description || '').trim();
    const people = Array.isArray(body.people) ? body.people : [];
    const homePersonId = body.homePersonId || people[0]?.id || null;

    const treeId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const now = new Date().toISOString();

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO family_trees (id, title, description, owner_id, home_person_id, people_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(treeId, title, description, user.id, homePersonId, JSON.stringify(people), now, now),
      env.DB.prepare(
        `INSERT INTO tree_members (id, tree_id, user_id, role, allowed_clan_ids, joined_at)
         VALUES (?, ?, ?, 'owner', '[]', ?)`
      ).bind(memberId, treeId, user.id, now),
    ]);

    console.log(JSON.stringify({ event: 'tree_created', treeId, ownerId: user.id }));
    return json(
      {
        tree: {
          id: treeId,
          title,
          description,
          ownerId: user.id,
          homePersonId,
          people,
          createdAt: now,
          updatedAt: now,
        },
        membership: {
          id: memberId,
          treeId,
          userId: user.id,
          role: 'owner',
          allowedClanIds: [],
          joinedAt: now,
        },
        ownerName: user.nickname,
      },
      201
    );
  }

  // /api/trees/:treeId...
  const treeMatch = /^\/api\/trees\/([^/]+)(?:\/(.+))?$/.exec(path);
  if (treeMatch) {
    const treeId = decodeURIComponent(treeMatch[1]);
    const subAction = treeMatch[2] || '';

    const memberRow = await env.DB.prepare(
      'SELECT * FROM tree_members WHERE tree_id = ? AND user_id = ?'
    )
      .bind(treeId, user.id)
      .first();

    if (!memberRow) return errorJson('이 가계도에 접근할 권한이 없습니다.', 403);

    // GET /api/trees/:id
    if (method === 'GET' && !subAction) {
      const treeRow = await env.DB.prepare(
        `SELECT ft.*, ou.nickname AS owner_name
         FROM family_trees ft
         JOIN users ou ON ou.id = ft.owner_id
         WHERE ft.id = ?`
      )
        .bind(treeId)
        .first();
      if (!treeRow) return errorJson('가계도를 찾을 수 없습니다.', 404);

      return json({
        tree: formatTreeRow(treeRow),
        membership: formatMemberRow(memberRow),
        ownerName: treeRow.owner_name || '관리자',
      });
    }

    // PUT /api/trees/:id/people
    if (method === 'PUT' && subAction === 'people') {
      if (memberRow.role === 'viewer') {
        return errorJson('보기 전용 권한에서는 수정할 수 없습니다.', 403);
      }
      const body = await request.json().catch(() => ({}));
      const people = Array.isArray(body.people) ? body.people : [];
      const homePersonId = body.homePersonId || people[0]?.id || null;
      const now = new Date().toISOString();

      await env.DB.prepare(
        'UPDATE family_trees SET people_json = ?, home_person_id = ?, updated_at = ? WHERE id = ?'
      )
        .bind(JSON.stringify(people), homePersonId, now, treeId)
        .run();

      return json({ ok: true, updatedAt: now });
    }

    // DELETE /api/trees/:id
    if (method === 'DELETE' && !subAction) {
      if (memberRow.role !== 'owner') {
        return errorJson('가계도 관리자만 삭제할 수 있습니다.', 403);
      }
      await env.DB.prepare('DELETE FROM family_trees WHERE id = ?').bind(treeId).run();
      return json({ ok: true });
    }

    // POST /api/trees/:id/invites
    if (method === 'POST' && subAction === 'invites') {
      if (memberRow.role === 'viewer') {
        return errorJson('초대 코드를 생성할 권한이 없습니다.', 403);
      }
      const body = await request.json().catch(() => ({}));
      const role = body.role === 'editor' ? 'editor' : 'viewer';
      const code = secureInviteCode(6);
      const now = new Date().toISOString();

      await env.DB.prepare(
        'INSERT INTO tree_invites (code, tree_id, role, created_by, created_at) VALUES (?, ?, ?, ?, ?)'
      )
        .bind(code, treeId, role, user.id, now)
        .run();

      return json({
        code,
        treeId,
        role,
        url: `${url.origin}/?invite=${code}`,
      });
    }

    // POST /api/trees/:id/self-clan-access (when an editor creates a new linked spouse clan)
    if (method === 'POST' && subAction === 'self-clan-access') {
      if (memberRow.role === 'viewer') return errorJson('권한이 없습니다.', 403);
      const body = await request.json().catch(() => ({}));
      const focalPersonId = String(body.focalPersonId || '').trim();
      if (!focalPersonId) return errorJson('focalPersonId가 필요합니다.', 400);

      const allowed = safeJsonParse(memberRow.allowed_clan_ids, []);
      if (!allowed.includes(focalPersonId)) {
        allowed.push(focalPersonId);
        await env.DB.prepare('UPDATE tree_members SET allowed_clan_ids = ? WHERE id = ?')
          .bind(JSON.stringify(allowed), memberRow.id)
          .run();
      }
      return json({ ok: true, allowedClanIds: allowed });
    }
  }

  // POST /api/invites/accept
  if (method === 'POST' && path === '/api/invites/accept') {
    const body = await request.json().catch(() => ({}));
    const code = String(body.code || '').trim().toUpperCase();
    if (!code) return errorJson('초대 코드를 입력해 주세요.', 400);

    const invite = await env.DB.prepare('SELECT * FROM tree_invites WHERE code = ?')
      .bind(code)
      .first();
    if (!invite) return errorJson('유효하지 않거나 만료된 초대 코드입니다.', 404);

    const treeRow = await env.DB.prepare('SELECT * FROM family_trees WHERE id = ?')
      .bind(invite.tree_id)
      .first();
    if (!treeRow) return errorJson('해당 가계도가 더 이상 존재하지 않습니다.', 404);

    let memberRow = await env.DB.prepare(
      'SELECT * FROM tree_members WHERE tree_id = ? AND user_id = ?'
    )
      .bind(invite.tree_id, user.id)
      .first();

    if (!memberRow) {
      const memberId = crypto.randomUUID();
      const now = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO tree_members (id, tree_id, user_id, role, allowed_clan_ids, joined_at)
         VALUES (?, ?, ?, ?, '[]', ?)`
      )
        .bind(memberId, invite.tree_id, user.id, invite.role, now)
        .run();
      memberRow = {
        id: memberId,
        tree_id: invite.tree_id,
        user_id: user.id,
        role: invite.role,
        allowed_clan_ids: '[]',
        joined_at: now,
      };
    } else if (memberRow.role === 'viewer' && invite.role === 'editor') {
      await env.DB.prepare('UPDATE tree_members SET role = ? WHERE id = ?')
        .bind('editor', memberRow.id)
        .run();
      memberRow.role = 'editor';
    }

    return json({
      tree: formatTreeRow(treeRow),
      membership: formatMemberRow(memberRow),
    });
  }

  // POST /api/requests — request access to a locked spouse clan
  if (method === 'POST' && path === '/api/requests') {
    const body = await request.json().catch(() => ({}));
    const treeId = String(body.treeId || '').trim();
    const focalPersonId = String(body.focalPersonId || '').trim();
    const clanLabel = String(body.clanLabel || '배우자 가문').trim();
    if (!treeId || !focalPersonId) return errorJson('잘못된 요청입니다.', 400);

    const memberRow = await env.DB.prepare(
      'SELECT id FROM tree_members WHERE tree_id = ? AND user_id = ?'
    )
      .bind(treeId, user.id)
      .first();
    if (!memberRow) return errorJson('이 가계도의 멤버만 요청할 수 있습니다.', 403);

    const existing = await env.DB.prepare(
      `SELECT id FROM clan_access_requests
       WHERE tree_id = ? AND requester_id = ? AND focal_person_id = ? AND status = 'pending'`
    )
      .bind(treeId, user.id, focalPersonId)
      .first();
    if (existing) {
      return errorJson('이미 관리자에게 열람 허용을 요청해 승인 대기 중입니다.', 409);
    }

    const reqId = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO clan_access_requests (id, tree_id, requester_id, requester_name, focal_person_id, clan_label, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
      .bind(reqId, treeId, user.id, user.nickname, focalPersonId, clanLabel, now)
      .run();

    return json({ id: reqId, status: 'pending' }, 201);
  }

  // GET /api/requests/incoming — owner's approval inbox
  if (method === 'GET' && path === '/api/requests/incoming') {
    const rows = await env.DB.prepare(
      `SELECT r.*, ft.title AS tree_title
       FROM clan_access_requests r
       JOIN family_trees ft ON ft.id = r.tree_id
       WHERE ft.owner_id = ?
       ORDER BY r.created_at DESC`
    )
      .bind(user.id)
      .all();

    return json({
      items: (rows.results || []).map((r) => ({
        id: r.id,
        treeId: r.tree_id,
        treeTitle: r.tree_title || '가계도',
        requesterId: r.requester_id,
        requesterName: r.requester_name,
        focalPersonId: r.focal_person_id,
        clanLabel: r.clan_label,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  }

  // GET /api/requests/outgoing — requester's sent requests
  if (method === 'GET' && path === '/api/requests/outgoing') {
    const rows = await env.DB.prepare(
      `SELECT r.*, ft.title AS tree_title
       FROM clan_access_requests r
       JOIN family_trees ft ON ft.id = r.tree_id
       WHERE r.requester_id = ?
       ORDER BY r.created_at DESC`
    )
      .bind(user.id)
      .all();

    return json({
      items: (rows.results || []).map((r) => ({
        id: r.id,
        treeId: r.tree_id,
        treeTitle: r.tree_title || '가계도',
        requesterId: r.requester_id,
        requesterName: r.requester_name,
        focalPersonId: r.focal_person_id,
        clanLabel: r.clan_label,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  }

  // POST /api/requests/:id/resolve — owner approves or rejects a clan request
  const resolveMatch = /^\/api\/requests\/([^/]+)\/resolve$/.exec(path);
  if (method === 'POST' && resolveMatch) {
    const reqId = decodeURIComponent(resolveMatch[1]);
    const body = await request.json().catch(() => ({}));
    const approve = Boolean(body.approve);

    const reqRow = await env.DB.prepare(
      `SELECT r.*, ft.owner_id
       FROM clan_access_requests r
       JOIN family_trees ft ON ft.id = r.tree_id
       WHERE r.id = ?`
    )
      .bind(reqId)
      .first();

    if (!reqRow) return errorJson('요청을 찾을 수 없습니다.', 404);
    if (reqRow.owner_id !== user.id) {
      return errorJson('가계도 관리자만 승인/거절할 수 있습니다.', 403);
    }

    const nextStatus = approve ? 'approved' : 'rejected';
    const now = new Date().toISOString();
    await env.DB.prepare(
      'UPDATE clan_access_requests SET status = ?, resolved_at = ? WHERE id = ?'
    )
      .bind(nextStatus, now, reqId)
      .run();

    if (approve) {
      const memberRow = await env.DB.prepare(
        'SELECT id, allowed_clan_ids FROM tree_members WHERE tree_id = ? AND user_id = ?'
      )
        .bind(reqRow.tree_id, reqRow.requester_id)
        .first();
      if (memberRow) {
        const allowed = safeJsonParse(memberRow.allowed_clan_ids, []);
        if (!allowed.includes(reqRow.focal_person_id)) {
          allowed.push(reqRow.focal_person_id);
          await env.DB.prepare('UPDATE tree_members SET allowed_clan_ids = ? WHERE id = ?')
            .bind(JSON.stringify(allowed), memberRow.id)
            .run();
        }
      }
    }

    return json({ ok: true, status: nextStatus });
  }

  return errorJson('Not Found', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        return await handleApi(request, env, url);
      }
      return await env.ASSETS.fetch(request);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'unhandled_error',
          path: url.pathname,
          method: request.method,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      return errorJson('서버 내부 오류가 발생했습니다.', 500);
    }
  },
};
