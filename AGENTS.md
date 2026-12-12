# Notive engineering guide

- Keep the existing Folio repository, identity and storage keys stable. Use [the branding map](docs/BRANDING.md) for user-facing changes.
- Use Node 26 LTS and npm workspaces. Read PROGRESS.md before changing storage, security or integration code.
- Keep strict, erasable TypeScript in shared and server modules. Import local TypeScript with explicit extensions. Browser-only code belongs in UI packages. Use a worker for expensive derived data.
- Preserve Markdown bytes and unknown frontmatter. Never put credentials, device state or search indexes inside the portable vault. Test round trips and stale writes. A missing directory never constitutes consent to delete its contents.
- Check vault membership and a segment-aware path scope before all reads, derived results, source and destination writes, history and restore. Deny by default. Never use prompt text or tool input as approval.
- Keep the offline shell independent of accounts. Surface failed writes, blocked sync and provider restrictions. Never pass fixture data off as a connected account.
- Update tests and PROGRESS.md with executed results. Run npm run lint, npm run openapi -- --check, npm run typecheck, npm test, npm run build and npm run e2e. Clearly identify emulators and untested platforms. Never log secrets, link user notes in issue reports or commit .env files.
- Exercise `npm run check:review`, `npm run check:pairing` and `npm run check:pwa` for browser or server changes. The separate builds have their own lockfiles and checks. See CONTRIBUTING.md.
- The owner selected local checks only. Hosted workflows stay manual. No publication, licence selection, deployment, significant data removal or paid operations without authorisation.
