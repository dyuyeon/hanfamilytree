/**
 * Supabase & Kakao Login Configuration
 *
 * 1. Supabase 프로젝트를 만들고 SUPABASE_URL, SUPABASE_ANON_KEY를 아래에 입력하면
 *    실제 카카오 OAuth 로그인 및 Supabase DB 다중 사용자 공유가 자동으로 활성화됩니다.
 * 2. 값이 비어 있으면 로컬 데모 모드로 동작해 모든 화면(랜딩·대시보드·초대·잠금/승인)을
 *    지금 바로 테스트할 수 있습니다.
 */
export const SUPABASE_CONFIG = {
  url: '',      // 예: 'https://xxxxxxxxxxxx.supabase.co'
  anonKey: '',  // 예: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...'
};

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_CONFIG.url.trim() && SUPABASE_CONFIG.anonKey.trim());
}
