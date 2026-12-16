# CampBridge — Agent Guide

Read these first:

- [`docs/01-architecture.md`](docs/01-architecture.md) — product summary, layout, key concepts, doc map.
- [`docs/02-backend.md`](docs/02-backend.md) — backend env, auth/OAuth, DB schema, API reference.
- [`docs/03-ai.md`](docs/03-ai.md) — AI provider chain, fallback rules, local llama.cpp/Whisper.
- [`docs/04-frontend.md`](docs/04-frontend.md) — routes, data/offline behavior, i18n, accessibility.
- [`docs/05-operations.md`](docs/05-operations.md) — containers, scripts, CI, demo, release checklist.
- [`apps/frontend/AGENTS.md`](apps/frontend/AGENTS.md) — Next.js version-specific rules before editing the frontend.

Common commands:

```bash
./dev.sh                  # PostgreSQL + migrate + seed + backend + frontend
./dev.sh --local-ai       # also llama.cpp + Whisper; stops everything on exit
./dev.sh --help
bun run verify            # typechecks + unit tests + frontend lint
cd apps/frontend && bun run build
cd apps/backend && bun run test:integration   # needs Postgres test DB
```

Rules:

- `docs/*.md` is the source of truth for behavior. Keep docs in sync with code changes.
- Do not commit `.env` or secrets. Use `.env.example` for new configuration.
- Keep dependencies minimal. Run `bun run verify` before reporting done.
- Preserve user changes and avoid rewriting unrelated files.
