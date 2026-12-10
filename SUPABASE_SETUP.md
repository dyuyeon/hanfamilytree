# Supabase + 카카오 로그인 연동 가이드

이 프로젝트는 **Supabase Auth (Kakao OAuth)** + **Supabase PostgreSQL**과 바로 연동되도록 설계되어 있습니다.
설정 전에는 자동으로 **로컬 데모 모드**로 동작하여 관리자/초대받은 가족 계정을 전환하며 모든 기능을 테스트할 수 있습니다.

## 1. Supabase 프로젝트 생성 및 테이블 설치
1. [Supabase](https://supabase.com/)에서 새 프로젝트를 생성합니다.
2. 좌측 메뉴 **SQL Editor**에서 [`supabase/schema.sql`](./supabase/schema.sql) 파일 내용을 전체 복사해 **Run** 합니다.

## 2. 카카오 개발자 콘솔 설정 (Kakao Developers)
1. [Kakao Developers](https://developers.kakao.com/) → **내 애플리케이션** → 애플리케이션 추가.
2. **앱 키**에서 **REST API 키**를 복사합니다.
3. **카카오 로그인** 활성화 ON → **Redirect URI**에 아래 주소를 추가합니다:
   ```
   https://<YOUR-SUPABASE-PROJECT-REF>.supabase.co/auth/v1/callback
   ```
4. **보안** 메뉴에서 **Client Secret**을 생성하고 활성화 상태를 **사용함**으로 설정합니다.
5. **동의항목**에서 `닉네임`, `프로필 사진`을 필수로 설정합니다.

## 3. Supabase에서 Kakao Provider 활성화
1. Supabase 대시보드 → **Authentication → Providers → Kakao** 활성화.
2. 위에서 복사한 **REST API 키**를 `Client ID`에, **Client Secret**을 `Client Secret`에 입력 후 저장합니다.
3. **Authentication → URL Configuration**:
   - **Site URL**: `https://dyuyeon.github.io/hanfamilytree/`
   - **Redirect URLs**: `https://dyuyeon.github.io/hanfamilytree/` 및 `http://127.0.0.1:8765/` 추가.

## 4. `src/config.js`에 키 입력
[`src/config.js`](./src/config.js)를 열어 Supabase 프로젝트의 URL과 Anon Key를 입력하고 GitHub에 푸시하면 실제 카카오 로그인과 실시간 공유가 활성화됩니다!
```js
export const SUPABASE_CONFIG = {
  url: 'https://xxxxxxxxxxxx.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
};
```
