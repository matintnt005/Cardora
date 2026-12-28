# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Cardora, **please do not open a public GitHub issue** or share exploit details, tokens, or personal data publicly.

Instead:

1. Use GitHub **Private Vulnerability Reporting** (Security tab -> Report a vulnerability), if enabled on the repository.
2. Otherwise, contact the repository owner privately with:
   - Affected file path(s), endpoint(s), or commit SHA
   - Steps to reproduce or a minimal proof of concept
   - Expected impact (without exfiltrating real user data or secrets)

We aim to acknowledge reports promptly, reproduce safely, and ship a minimal, non-destructive fix.

---

## Security Baseline & Hardening

Hardening applied on branch `chore/cardora-security-and-repo-polish` (commit `adbb4ef`):

- **Password & recovery hashing:** Asynchronous `crypto.scrypt` with `timingSafeEqual` and equalized login timing for unknown accounts.
- **Session cookies & transport:** `HttpOnly`, `SameSite=Lax`, `Secure` (via `trust proxy`), and HSTS in production.
- **HTTP security headers:** Content Security Policy (compatible with Workbox PWA, Google Fonts, blob downloads, Web Speech, and the same-origin PDF export iframe), `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `x-powered-by` disabled.
- **TTS proxy (`/api/tts`):** HTTPS host allowlist for dictionary audio, `redirect: manual`, content-type and payload size caps, byte-capped cache, per-IP rate limiting on upstream fetches, and control-character validation.
- **Request limits & error hygiene:** JSON body caps (`256kb` default, `4mb` for `/api/cards/bulk` and `/api/stats/merge`), JSON `413`/`400` responses, and production error middleware that never exposes stack traces.
- **Database TLS:** Explicit `sslmode` parsing in `server.ts` so `pg` v8 and v9 enforce consistent TLS verification.
- **Dependency overrides:** `package.json` pins `glob` (`^14.0.9`) and `minimatch` (`^11.0.28`) to keep `bun audit` clean.

---

## Security Alerts

No secret values are ever printed or stored in this file. Full internal scan notes are maintained in the team's private workspace record (`security_alerts.md`, kept outside this repository).

| ID | Severity | Type | File | Line | Status |
| --- | --- | --- | --- | --- | --- |
| `SEC-001` | CRITICAL | Google API / Firebase Web `apiKey` in legacy AI Studio HTML prototype | `public/assets/aistudio/flashcards_183e476d.html` (removed) | 970 | **Closed** (Firebase project deleted and legacy prototype directory removed in `2b035bb`) |

### SEC-001 Summary & Resolution

- **Original exposure:** The key was in a legacy AI Studio prototype under `public/assets/aistudio/`, which was copied into `dist/` and publicly served. The active React application did not reference it.
- **Git history:** Introduced in an earlier upload commit (`d20a9b76e7`). History was **not** rewritten in this polish pass.
- **Closure (owner action, `2b035bb` on `main`):**
  1. The legacy Firebase project was deleted.
  2. The whole `public/assets/aistudio/` directory (prototype HTML and images) was removed from the repository, so it is no longer served by the live site.
  3. Alert `SEC-001` is marked **Closed** in this document and in the internal workspace record.

---

## Security & Reliability Guardrails

Changes to Cardora must respect the following rules:

- **Secrets hygiene:** Never commit `.env` files, database credentials, session secrets, or API keys. Keep `.env*` (except `.env.example`) and `.aistudio/` ignored in `.gitignore`.
- **Non-destructive database changes:** Never drop tables/columns or break existing `users`, `cards`, `study_daily_stats`, or `sessions` records. Additive, backward-compatible migrations only (`IF NOT EXISTS`), with backups before risky schema changes.
- **Offline-first PWA integrity:** Changes touching `vite.config.ts`, `src/lib/offlineDb.ts`, `src/lib/api.ts`, or `server.ts` headers must preserve Workbox precaching, IndexedDB (`cardio_vocab_offline`) persistence, `syncQueue` replay, and PDF/CSV/JSON export (including iOS standalone fallback).
- **Safe server changes:** Preserve CSRF header checks, auth middleware, rate limiting, and explicit CSP/security headers on API routes.
