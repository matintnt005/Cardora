## Summary

Describe what this pull request changes and why.

## Verification Checklist

### Build & Type Safety
- [ ] `bun install --frozen-lockfile` succeeds (no unintended lockfile churn)
- [ ] `bun run lint` (`tsc --noEmit`) passes with zero errors
- [ ] `bun run build` succeeds and generates the production bundle + PWA assets cleanly
- [ ] Changes stay compatible with Node.js `>=22.18.0` and `$0` free-tier hosting

### Database Safety (Non-Destructive)
- [ ] No destructive schema changes (no dropped tables/columns, no data loss)
- [ ] Existing `users`, `cards`, `study_daily_stats`, and `sessions` data remain compatible
- [ ] Local JSON fallback (`.data/vocab-store.json` when `DATABASE_URL` is unset) still works, if server storage was touched

### Offline-First PWA & Exports Health
- [ ] Workbox precache and runtime caching (`vite.config.ts`) remain intact
- [ ] IndexedDB (`cardio_vocab_offline`) persistence and `syncQueue` replay are unaffected or verified
- [ ] PDF/CSV/JSON exports (including iOS standalone PWA fallback) still work if export/UI/CSP headers were touched
- [ ] US/UK pronunciation (`/api/tts` + Web Speech fallback) remains unaffected if audio/CSP headers were touched

### Security & Repo Hygiene
- [ ] No real secrets, tokens, passwords, or `.env` files are committed
- [ ] `.aistudio/` remains ignored in `.gitignore`
- [ ] No unintended changes to UI themes, portrait/hero assets, or `LICENSE`

## Additional Notes

Add screenshots (Obsidian Dark & Warm Ivory Light if UI changed) or testing notes here.
