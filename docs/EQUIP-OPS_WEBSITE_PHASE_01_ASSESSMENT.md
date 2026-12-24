# EQUIP:OPS marketing website Phase 01 — app repository assessment

This document lives in `blitzind/v0-app-equipify-ai` because the cloud agent workspace is the authenticated product. **Marketing implementation for Phase 01 is in `blitzind/v0-equipify-ai`** (deployed at `https://equipops.app`).

## Boundary

| Layer | Location | Notes |
| --- | --- | --- |
| Marketing | `v0-equipify-ai` | Public routes, analytics tags, Ainsley site assistant, Lemlist leads |
| Application | `v0-app-equipify-ai` | `/` dashboard when authenticated, portal, growth workspace, APIs, Supabase |

`middleware.ts` in the app repo treats `/` as protected; marketing traffic uses a separate Vercel project and domain (`equipops.app`).

Integration tests in this repo resolve marketing sources at `../equipify-site` (clone `v0-equipify-ai` with that folder name for local runs).

## Overlapping branches

- App: `origin/rebrand/equipops` (in-app copy and EQUIP:OPS naming)
- Marketing: `origin/rebrand/equipops` on `v0-equipify-ai` (no diff vs main at time of Phase 01 research)

## Phase 01 PR

See the pull request on `blitzind/v0-equipify-ai`, branch `cursor/equip-ops-website-redesign`, and `docs/EQUIP-OPS_WEBSITE_PHASE_01.md` in that repository.