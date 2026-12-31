# Cardora — Project Rules & Hard Constraints for AI Agents

## 1. Project Overview & Stack
- **App:** Cardora — Offline-first bilingual (English/Persian) SRS vocabulary flashcard PWA.
- **Live URL:** https://cardora-tu91.onrender.com (Render Free Tier, $0/month).
- **Stack:** React 19, Vite, Tailwind CSS v4, Motion, TypeScript, Express (`server.ts`), Neon PostgreSQL (`pg`), Workbox (`vite-plugin-pwa`).
- **Package/Runtime:** `bun install && bun run build` on Render, `npm start` (`node server.ts`), Node `>=22.18.0`.

## 2. Non-Negotiable Hard Constraints
1. **$0 Infrastructure Cost:** Never introduce paid services (no Redis, paid queues, or paid APIs). Keep Rate Limiting in-memory (single Render instance, `WEB_CONCURRENCY=1`).
2. **Database Safety (Neon PostgreSQL):**
   - Never run destructive SQL (`DROP`, `TRUNCATE`, breaking column renames/removals).
   - Preserve existing schema compatibility (`meaning TEXT NOT NULL`, `word_ids JSONB`) and all existing user password/recovery `scrypt` hashes.
3. **Render Build & `package.json` Lock:**
   - Keep `"engines": { "node": ">=22.18.0" }`.
   - Keep `tailwindcss`, `@tailwindcss/vite`, and `vite-plugin-pwa` inside `dependencies` (not `devDependencies`).
   - Keep `npm start` and `bun run build` working without requiring `--frozen-lockfile`.
   - Never run `npm audit fix --force`.
4. **PWA & iOS Offline Preservation:**
   - Preserve `auria_session` cookie compatibility (`HttpOnly`, `SameSite=Lax`, `Secure` with `trust proxy = 1`).
   - Preserve IndexedDB (`cardio_vocab_offline`), `syncQueue`, Workbox 5MB limit, and `navigateFallback`.
   - Never compress `sw.js` or `workbox-*.js`; always serve them with `Cache-Control: no-cache, no-store, must-revalidate` and `Service-Worker-Allowed: /` on `sw.js`.
   - Keep CSP compatible with Google Fonts (`Instrument Serif`, `Noto Sans`), inline theme bootstrap script hash, `motion` inline styles, `/api/tts` audio sources, and same-origin PDF export `iframe` (`X-Frame-Options: SAMEORIGIN`).
   - Keep the centralized Express error middleware at the very end of `server.ts`.
5. **UI, Visual Identity & Localization:**
   - Do not alter existing Obsidian Dark / Ivory Light themes, typography, illustrations, or UI layout unless explicitly requested.
   - Use English numerals (`0-9`) in UI data/stats unless explicitly instructed otherwise.
6. **Repository Hygiene & Git Workflow:**
   - Never commit `.env` or any real secrets/keys.
   - Keep `.aistudio/` in `.gitignore`.
   - Never add a `LICENSE` file.
   - **PR-First Only:** Never commit directly or force-push to `main`. Always create a feature/chore branch, run full verification, push the branch, and open a Pull Request.

## 3. Mandatory Verification Gate (Before Every PR)
Before pushing or opening a PR, always run and verify:
1. `bun run lint` (exit code `0`)
2. `bun run build` (must succeed and generate valid PWA `dist/sw.js` and `dist/workbox-*.js`)
3. Verify `git diff` respects every hard constraint above.