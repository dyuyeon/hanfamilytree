---
trigger: model_decision
description: Cloudflare Workers, D1 database, and deployment reference for Han Family Tree. Load only when deploying or modifying Cloudflare resources.
---

# Cloudflare Deployment Reference

- **Account ID**: `a99c6750232909a3809dc32f16f84fce`
- **Worker Name**: `app`
- **Live URL**: `https://app.hanfamilytree.workers.dev`
- **D1 Database**: `hanfamilytree-db` (`database_id`: `ec25e111-d0cc-4f6a-9904-a23b6c9934aa`, region: `apac`, binding: `DB`)
- **Static Assets Binding**: `ASSETS` (root `.`, filtered by `.assetsignore`)
- **Observability**: Keep `observability.enabled: true`, `logs.enabled: true`, `traces.enabled: true`.
- **Kakao OAuth**: Set `KAKAO_REST_API_KEY` (and optional `KAKAO_CLIENT_SECRET`) as Worker secrets; callback URL is `https://app.hanfamilytree.workers.dev/api/auth/kakao/callback`.
- **Deploy**: Use `wrangler deploy` (if authenticated) or Cloudflare MCP `execute` + `assets-upload-session` API. Never commit secrets to `wrangler.jsonc`.
