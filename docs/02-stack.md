# Stack (Caveman)

Frontend: Next.js 16 App Router (React 19, TypeScript strict, Tailwind v4, shadcn/ui, TanStack Query, RHF, Dexie, Leaflet, @phosphor-icons/react).
Backend: Elysia (v1.4.30), Bun, TypeScript strict, Zod, Drizzle ORM, postgres.js, bcryptjs, cookie session.
Shared: @campbridge/shared (Bun workspace). Enums, Zod schemas, inferred types. No duplication.
DB: PostgreSQL 16. Drizzle-kit for migrations/seed.
Deployment: Podman (db, api, web). Backend `oven/bun`; frontend `node:20-slim`.
AI: optional OpenAI-compatible endpoint (Gemini, OpenAI, Ollama, ...); deterministic fallback when unconfigured.
