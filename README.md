<div align="center">

# Cardora

**Keep WORDS in here and in your mind**

Interactive vocabulary flashcard studio with spaced repetition, offline-first sync, bilingual FA/EN support, and 5-stage mastery tracking.

[![React 19](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Node.js >=22.18](https://img.shields.io/badge/Node.js-%3E%3D22.18-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![Neon PostgreSQL](https://img.shields.io/badge/Neon-PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://neon.tech/)
[![Offline-First PWA](https://img.shields.io/badge/PWA-Offline--First-5A0FC8?style=flat-square&logo=pwa&logoColor=white)](https://web.dev/progressive-web-apps/)

[**Live Demo**](https://cardora-tu91.onrender.com) · [Features](#features) · [Architecture](#architecture) · [Local Development](#local-development) · [Security](SECURITY.md)

</div>

---

## Live Demo

Visit Cardora at **[https://cardora-tu91.onrender.com](https://cardora-tu91.onrender.com)**.

> **Cold Start Note:** The live deployment runs on a free-tier Render instance that spins down after **15 minutes of inactivity**. The first request after an idle period may take a short moment to wake the server up.

---

## Features

Every capability below is verified directly against the current repository (`src/` and `server.ts`).

- **3 SRS Study Queues:** Focus sessions with **Due Today**, **Hardest Words**, and **Browse All** queues driven by a 5-stage spaced repetition schedule (`[1, 3, 7, 14, 30]` day intervals, mastery threshold of `5` reviews).
- **3 Study Modes:** Switch seamlessly between **Flashcard (EN -> FA)**, **Reverse (FA -> EN)**, and **Typing / Quiz** (with **Type Word** and **Quick Quiz** 4-choice sub-modes).
- **Multi-Meaning Cards:** Store, parse, deduplicate, and match multiple meanings per card using `src/lib/meanings.ts` (supports `,`, `،`, `;`, `؛`, `/`, and newlines while preserving delimiters inside parentheses).
- **Smart Bulk Add & Enrichment:** Paste batches with flexible separators (` - `, `:`, `=`, `–`, `—`, comma), pipe/tab positional columns, or explicit tags (`syn:`, `ant:`, `cat:`, `mean:`). Supports dictionary enrichment via `api.dictionaryapi.dev` and `api.datamuse.com` with pause/retry handling.
- **Mind Stream Stage:** Orbital flashcard presentation (`OrbitalStage.tsx`) with 3D card flip, mastered sky visuals, and animated portrait states.
- **Daily Memory Trail:** Interactive daily history drawer inside `ProgressChart.tsx` showing words studied per day with filters (`all`, `new`, `reviewed`, `mastered`, `hard`) and day-by-day navigation.
- **Filtered Exports (PDF, CSV, JSON) + iOS PWA Support:** Export filtered card sets by category and mastery level. On iOS standalone PWAs, PDF export automatically falls back to an in-page `@media print` sheet (`PrintArea.tsx`) when hidden-iframe printing is restricted by WebKit.
- **US / UK Pronunciation:** Server-backed `/api/tts` audio proxy with accent selection (`US` / `UK`), playback rate control, Workbox caching, and Web Speech API fallback when offline or unavailable.
- **Account Authentication & Recovery Key:** Username/password accounts backed by `crypto.scrypt` hashing, `HttpOnly` / `SameSite=Lax` sessions, optional email association, username recovery, and single-display Recovery Key password resets.
- **Obsidian Dark & Warm Ivory Light Themes:** Instant pre-paint theme switching (`#000000` dark and `#F7F4EE` light) with the animated `ThemeLunarToggle` control.
- **Custom Tactile UI Controls:** Includes `CardoraWheelSelect` (wheel-style picker) and `MorphingSearchBar` (expandable card search), plus bilingual **Persian (RTL) / English (LTR)** UI support.
- **Offline-First PWA Sync:** Workbox precaching and runtime caching paired with IndexedDB (`cardio_vocab_offline`) persistence and an ordered `syncQueue` that replays mutations when connectivity returns.

---

## Architecture

Cardora pairs a React 19 offline-first PWA frontend with an Express + PostgreSQL backend. When `DATABASE_URL` is unset in local development, the server automatically falls back to a local JSON store at `.data/vocab-store.json`.

```mermaid
flowchart LR
  subgraph Client["Browser / Installable PWA"]
    UI["React 19 + Tailwind v4 UI"]
    SW["Service Worker (Workbox)<br/>Precache + Runtime Caches"]
    IDB["IndexedDB (cardio_vocab_offline)<br/>workspaces · meta · syncQueue"]
    TTS_FB["Web Speech API Fallback"]
    UI <--> IDB
    UI <--> SW
    UI -. offline audio .-> TTS_FB
  end

  subgraph Server["Express Server (server.ts)"]
    API["REST API (/api/*)<br/>Auth · Cards · Stats · Categories"]
    TTS["TTS Proxy (/api/tts)<br/>Allowlist · Rate Limit · Byte Cap"]
    SEC["Security Layer<br/>CSP · CSRF Header · scrypt · Cookies"]
    API --- SEC
  end

  subgraph Storage["Persistence"]
    PG[("Neon PostgreSQL<br/>users · cards · study_daily_stats · sessions")]
    JSON[("Local JSON Fallback<br/>.data/vocab-store.json")]
  end

  subgraph External["External Read-Only Services"]
    DICT["dictionaryapi.dev & datamuse.com"]
    FONTS["Google Fonts"]
  end

  UI -- "HTTPS / syncQueue replay" --> API
  UI -- "Audio fetch (CacheFirst)" --> TTS
  SW -. "StaleWhileRevalidate" .-> DICT
  SW -. "CacheFirst" .-> FONTS
  API -- "DATABASE_URL set" --> PG
  API -. "local dev (no DATABASE_URL)" .-> JSON
```

### Runtime Caching Strategy (`vite.config.ts`)

| Pattern | Strategy | Cache Name | Limits |
| --- | --- | --- | --- |
| `/api/tts` | `CacheFirst` | `cardio-vocab-tts` | 250 entries, 30 days |
| `api.dictionaryapi.dev` | `StaleWhileRevalidate` | `cardio-vocab-dictionary` | 150 entries, 14 days |
| `api.datamuse.com` | `StaleWhileRevalidate` | `cardio-vocab-datamuse` | 150 entries, 14 days |
| `fonts.googleapis.com` | `CacheFirst` | `google-fonts-cache` | 10 entries, 365 days |
| `fonts.gstatic.com` | `CacheFirst` | `gstatic-fonts-cache` | 20 entries, 365 days |

---

## Screenshots

Screenshots will be added here after capturing the finalized live views.

| Mind Stream (Obsidian Dark) | Mind Stream (Warm Ivory Light) |
| --- | --- |
| _Coming soon_ | _Coming soon_ |

| Study Dock & SRS Queues | Daily Memory Trail |
| --- | --- |
| _Coming soon_ | _Coming soon_ |

---

## Local Development

### Prerequisites

- **Node.js `>=22.18.0`** (matches `engines.node` in `package.json`)
- **Bun** (lockfile is maintained in `bun.lock`)
- Optional: a **PostgreSQL / Neon** database URL (without `DATABASE_URL`, Cardora stores data locally in `.data/vocab-store.json`)

### Setup

```bash
# 1. Install dependencies
bun install

# 2. Create your local environment file from the example
cp .env.example .env

# 3. Run the development server (Express + Vite middleware via tsx)
bun run dev
```

On Windows PowerShell, step 2 is `Copy-Item .env.example .env`.

The app starts at `http://localhost:3000` (or the `PORT` you configure).

### Available Scripts (`package.json`)

| Script | Command | Description |
| --- | --- | --- |
| `bun run dev` | `tsx server.ts` | Start the full-stack dev server with Vite middleware |
| `bun run start` | `node server.ts` | Run the server directly with Node.js `>=22.18` |
| `bun run build` | `vite build` | Build the production frontend bundle and PWA service worker |
| `bun run preview` | `vite preview` | Preview the built static output locally |
| `bun run lint` | `tsc --noEmit` | Run TypeScript type-checking |
| `bun run clean` | `rm -rf dist server.js` | Remove build artifacts |

---

## Environment Variables

All environment variables read from `process.env` by `server.ts` and `vite.config.ts` match [`.env.example`](.env.example):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | No (recommended for prod) | Unset (uses `.data/vocab-store.json`) | PostgreSQL connection string (e.g., Neon). SSL handling is resolved explicitly in `server.ts`. |
| `SESSION_SECRET` | Yes in production | Ephemeral random 32-byte hex | Secret for signing sessions (minimum 16 characters recommended). Without it, active sessions reset on server restart. |
| `PORT` | No | `3000` | HTTP port the Express server binds to. |
| `NODE_ENV` | No | `development` | Set to `production` to enable production cookie/HSTS/error-handling behavior and serve `dist/`. |
| `DISABLE_HMR` | No | `false` | Set to `true` to disable Vite HMR and file watching during automated edits. |

> Never commit `.env` or real secrets. All `.env*` files except `.env.example` are ignored by `.gitignore`.

---

## Project Structure

```text
Cardora/
├── .github/
│   ├── PULL_REQUEST_TEMPLATE.md   # PR review checklist (build, DB safety, PWA)
│   ├── dependabot.yml             # Weekly npm & github-actions updates
│   └── workflows/
│       └── ci.yml                 # Node 22+ & Bun install, type-check, build
├── public/                        # Static PWA icons, manifest assets, and legacy AI Studio assets
│   └── assets/aistudio/
├── src/
│   ├── assets/images/             # Hero imagery and male/female portrait expression frames
│   ├── components/                # UI modules (OrbitalStage, StudyDock, ProgressChart,
│   │                              # CardoraWheelSelect, MorphingSearchBar, Auth/Recovery modals,
│   │                              # ManageTools, PrintArea, PWAControls, ThemeLunarToggle, etc.)
│   ├── lib/
│   │   ├── api.ts                 # API client & syncQueue replay engine
│   │   ├── exportUtils.ts         # Filtered PDF, CSV, JSON export + iOS standalone fallback
│   │   ├── i18n.ts                # Bilingual Persian (RTL) & English (LTR) strings
│   │   ├── meanings.ts            # Multi-meaning parser, deduplicator, and answer matcher
│   │   ├── offlineDb.ts           # IndexedDB wrapper (cardio_vocab_offline)
│   │   └── speechAndUtils.ts      # SRS intervals, bulk parser, US/UK TTS, study stats
│   ├── types/
│   │   └── vocab.ts               # Core TypeScript types and portrait asset mappings
│   ├── App.tsx                    # Main application shell
│   ├── index.css                  # Tailwind v4 styles and Obsidian/Warm Ivory themes
│   └── main.tsx                   # Frontend entry point & service worker registration
├── .env.example                   # Documented safe placeholder env vars
├── .gitignore                     # Ignores build output, env secrets, .data/, and .aistudio/
├── index.html                     # HTML entry, pre-paint theme bootstrap, fonts, meta tags
├── package.json                   # Scripts, dependencies, engines, and security overrides
├── SECURITY.md                    # Vulnerability reporting, hardening notes, and SEC-001 status
├── server.ts                      # Express API, PG/JSON storage, auth, and /api/tts proxy
├── tsconfig.json                  # TypeScript compiler configuration (noEmit)
└── vite.config.ts                 # Vite 8 + Tailwind v4 + Workbox PWA configuration
```

---

## Security

Please review [SECURITY.md](SECURITY.md) for:

- Private vulnerability reporting guidance
- Security hardening applied to the server and dependency tree
- Status and owner action required for open alert `SEC-001`
- Non-destructive database and PWA guardrails

---

## Contributing

1. Branch from `main` using a descriptive branch name (never force-push or push directly to `main`).
2. Keep changes focused and preserve existing UI themes, images, and non-destructive DB/PWA behavior.
3. Verify locally before opening a pull request:
   ```bash
   bun install --frozen-lockfile
   bun run lint
   bun run build
   ```
4. Complete the checklist in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md).
