# CampBridge — Frontend Reference

What this covers: Next.js routes/pages, build-time config, auth/client data conventions, page flows, offline Dexie queue/replay, service worker/PWA/tile cache/notifications, map, voice capture, i18n, accessibility/UX conventions, and frontend tests. Read when changing UI, offline behavior, or client data flows.

Sources: `apps/frontend/app/*`, `lib/*`, `components/*`, `public/*`, `proxy.ts`, `next.config.ts`, `tests/*`.

## Stack and build-time configuration

- Next.js 16.4.6 App Router, React 19.3.1, TypeScript strict, Tailwind CSS 4, shadcn/Base UI (`components.json`, `components/ui/*`), TanStack Query, React Hook Form + `zodResolver` with shared schemas, Dexie 4, Leaflet + react-leaflet, Phosphor icons, next-themes.
- `next.config.ts`: `output: "standalone"`, `transpilePackages: ["@campbridge/shared"]`, `experimental.proxyTimeout: 300_000` (local AI/Whisper exceeds the default 30s rewrite timeout), rewrite `/api/:path*` → `${process.env.BACKEND_URL ?? "http://localhost:4000"}/api/:path*`.
- Build-time vs runtime env:

| Variable | Where / when read | Default | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | Inlined into client bundle at build (`lib/api.ts`, `lib/offline.ts`) | `/api` | Changing it requires rebuilding the frontend image/bundle |
| `NEXT_PUBLIC_DEMO_LOGIN` | Inlined at build (login page checks strict `=== "true"`) | unset/false | Shows demo credential fill buttons only when `"true"`; Containerfile/compose default `false`, `dev.sh` defaults `true` |
| `BACKEND_URL` | Read at build in `next.config.ts` rewrites; baked into `.next` routes | `http://localhost:4000` (Containerfile/compose build arg default `http://api:4000`) | Changing API host requires rebuild, not just restart |
| `AUTH_COOKIE_NAME` | Runtime in `proxy.ts` (cookie name check) and container runner env | `campbridge_session` | Must match backend cookie name |

- `proxy.ts` (Next 16 "proxy" convention, not `middleware.ts`) is the routing guard: matcher covers `/dashboard/:path*`, `/cases/:path*`, `/safety/:path*`, `/map/:path*`, `/settings/:path*`, `/login`, `/register`. It only checks **cookie presence**:
  - auth route (`/login`, `/register`) + cookie → redirect `/dashboard`;
  - non-auth route + no cookie → redirect `/login`;
  - otherwise pass.
  This is deliberate (edge cannot verify the backend HMAC session; API is the real security boundary). Stale-cookie `/login ↔ /dashboard` loops are broken client-side by `AuthProvider`/`SessionExpiredRedirect` calling idempotent `POST /api/auth/logout` before navigating to `/login`.
- Root layout (`app/layout.tsx`): loads Google fonts Source Sans 3 (`--font-heading`), IBM Plex Sans (`--font-sans`), Noto Sans Bengali (`--font-bengali`), Geist Mono (`--font-mono`); manifest `/manifest.webmanifest`; theme color `#8e3510`; reads `campbridge.locale` cookie server-side for initial `<html lang>` and injects a pre-paint inline script syncing localStorage locale into `lang`; wraps `ThemeProvider` → `I18nProvider` (initialLocale) → `Providers`.
- Container build args/env are documented in [05-operations.md](05-operations.md).

## Route inventory

| Path | Access | Purpose |
|---|---|---|
| `/` | public | Server redirect to `/dashboard` |
| `/login` | guest (cookie redirects to dashboard) | Password login, OAuth links (Google/Facebook/GitHub), OAuth error alert from `?error=`, demo fill buttons with `NEXT_PUBLIC_DEMO_LOGIN=true` |
| `/register` | guest | Registration (`role:"volunteer"`), confirm-password refine, OAuth links, success alert then redirect `/login` |
| `/dashboard` | app shell | Role-specific stat cards, handover counts, quick actions (`/cases/new`, `/safety/new`, `/map`), case queue (`limit=5`) |
| `/cases` | app shell | Filterable/paginated case list (PAGE_SIZE 10), URL query sync, export menu (redacted all; full lead-only), pending badge |
| `/cases/new` | app shell | Case create form with AI text/sample/voice intake, draft persistence, duplicate warning, GPS, contact fields, attachments, offline queue |
| `/cases/[id]` | app shell | Case detail: status (lead), assignment (lead), next-contact date, mark contacted, notes + AI follow-up, attachments, timeline; offline queue for mutations |
| `/safety` | app shell | Safety report cards; lead inline status select + quick actions mark safe / needs follow-up |
| `/safety/new` | app shell | Safety report create: original note + regex/optional AI anonymize preview, `storeOriginal` consent, occurredAt |
| `/safety/[id]` | app shell | Safety detail; lead-only status/assignee/needs-follow-up controls; editable response checklist; timeline |
| `/map` | app shell | Service point list + Leaflet map, category/search URL state, offline cache fallback, geolocation sort, directions, lead link to manage |
| `/map/manage` | app shell, lead UI guard | Lead CRUD for service points (add/edit/toggle active with deactivate confirm) |
| `/settings` | app shell | Account/password change, language, appearance, local notification test, lead-only user admin + audit log (limit 50) |
| `/offline` | public | Precached offline fallback page with reload / go to dashboard buttons |

Layouts: `app/(auth)/layout.tsx` centered card with `<main id="main-content" tabIndex={-1}>`; `app/(app)/layout.tsx` wraps `AppShell`. Loading skeletons (`aria-busy="true" aria-live="polite"`) exist for dashboard, safety, safety/[id], settings.

### AppShell and navigation

- `components/app-shell.tsx`: waits for auth (`LoadingState`), redirects to `/login` when unauthenticated; skip link to `#main-content`; desktop fixed sidebar (`w-60`, hidden below `md`) + mobile bottom nav (`pb-[env(safe-area-inset-bottom)]`); header offline badge, pending-count pill (`role="status"`, aria-label/atomic), role badge, language toggle, theme toggle, sign-out; renders `syncFailures` alert list with Retry/Dismiss; logout mutation on settle purges pending queues for `user.id`, clears query cache, redirects `/login`.
- `components/app-nav.tsx`: nav items `/dashboard`, `/cases`, `/safety`, `/map`, `/settings` with Phosphor icons; `<nav aria-label=...>`, `aria-current="page"`, focus-visible ring, 44px+ touch targets (`min-h-11`).

## Auth and client data conventions

- `lib/api.ts`:
  - `API_BASE = NEXT_PUBLIC_API_BASE_URL ?? "/api"`.
  - `api<T>(path, {method, body, timeoutMs, signal})`: fetch with `credentials: "include"`, JSON body unless `FormData`; optional timeout via `AbortController`; abort → `ApiError("Request timed out","TIMEOUT",408)`; network throw → `ApiError("Network unavailable","NETWORK_ERROR",0)`; 204 → `undefined`; parses JSON; non-OK throws `ApiError(message, code, status, field, issueCode)` from `{error:{...}}`; on 401 for non-`/auth/` paths dispatches `SESSION_EXPIRED_EVENT` (`campbridge:session-expired`).
  - `apiErrorText(error, t, fallback)` localizes in order: `validation.<issueCode>` (if key exists), `errors.<code>`, then raw message.
  - Domain helpers: `authApi`, `casesApi` (list/get/create/update/notes/addNote/markContacted/timeline/possibleDuplicates/attachments/uploadAttachments/attachmentUrl/downloadAttachment/deleteAttachment/exportUrl), `aiApi` (caseIntake with optional timeout/signal; anonymize/follow-up default 60s timeout), `dashboardApi`, `healthApi`, `safetyApi`, `servicePointsApi`, `usersApi`, `auditLogsApi`; `oauthStartUrl(provider, returnTo)` and `oauthErrorKey(code)`.
- `lib/auth.tsx`: `AuthProvider` query `["auth","me"]` with `staleTime: 60_000`, `retry: false`; if `me.user` is null it calls idempotent `authApi.logout()` before returning so the proxy's cookie-presence guard cannot loop. Exposes `{user,isLoading,isError,refetch,refresh}`.
- `lib/providers.tsx`: creates `QueryClient` with defaults `staleTime: 30_000`, `retry: 1`, `refetchOnWindowFocus: false`; registers service worker `/sw.js` only when `process.env.NODE_ENV === "production"`; wraps `AuthProvider` → `ReplayOnConnect` (replay on user available and on `online`) → `SessionExpiredRedirect` (on session-expired event: idempotent logout, clear query cache, `router.replace("/login")`).
- Form conventions: RHF + `zodResolver` with shared schemas; `noValidate`; labels `htmlFor`; required markers `aria-hidden`; inputs `aria-required`/`aria-invalid`/`aria-describedby` error ids; `ErrorSummary` (`role="alert"`, `tabIndex={-1}`) focuses on each new submit attempt and anchors errors to fields; server errors via `apiErrorText`.
- URL/state/storage keys:

| Key | Storage | Purpose |
|---|---|---|
| `campbridge.locale` | localStorage + cookie (`Path=/; Max-Age=31536000; SameSite=Lax`, + `Secure` on https) | UI locale `en`/`bn`; cookie drives SSR `<html lang>` |
| `campbridge.draft.case-new.v1` | localStorage | Case-new draft: only `banglaText, summary, description, locationName, nextContact, contactValue`; 500ms debounce; removed on successful create; `beforeunload` guard when dirty |
| `campbridge.cases.returnTo` | sessionStorage | Last cases-list URL (filters/page); detail back link returns there |
| `campbridge.service-points.cache.v1` | localStorage | Map service points cache keyed by category: `{[category]: {savedAt, points}}` |
| `campbridge` | IndexedDB (Dexie) | Offline queues + failedSync (see below) |

## Page flows

### Auth pages

- **Login**: RHF loginSchema; mutation `authApi.login`, sets `["auth","me"]` query data + invalidates + redirect `/dashboard`; `INVALID_CREDENTIALS` mapped to localized message; OAuth buttons are plain links to `oauthStartUrl(provider, "/dashboard")`; OAuth error query mapped via `oauthErrorKey` (unknown → `auth.oauth_failed`); demo fill buttons only when build flag is `"true"` (fill `volunteer@campbridge.local/demo1234` or `lead@campbridge.local/lead1234`).
- **Register**: `registerSchema` + confirmPassword refine with localized mismatch; sends `role:"volunteer"`; on success shows account-created alert and redirects `/login` (no auto-login); OAuth buttons and error alert same as login.

### Dashboard

Queries `["dashboard","summary"]` and `["cases","queue",role]` (`casesApi.list({limit:5})`). Volunteer cards: high urgency, stale cases, assigned to me, recent cases (each links `/cases`). Lead cards: high urgency, stale, unassigned, recent safety (links `/safety`). Handover line shows `assignedToMeUnresolvedCount`, `overdueContactCount`, `staleCaseCount` localized via `localizeCount`. Quick actions link `/cases/new`, `/safety/new`, `/map`. Loading/error/empty states with retry.

### Cases list (`/cases`)

- State initialized from URL (`q/status/urgency/category/assignedTo/overdue/stale/page`); 300ms debounced `router.replace` to keep URL in sync (skips self-originated URL changes; adopts external back/forward changes). Also writes `campbridge.cases.returnTo` to sessionStorage immediately and after URL updates.
- `scope = team_lead ? "team" : "mine"`; query key includes deferred search `q` (`useDeferredValue`), filters, page, scope; `PAGE_SIZE=10`; `keepPreviousData` via `placeholderData`. Query calls `casesApi.list({scope,q,status,urgency,category,assignedTo,overdue,stale,page,limit})`.
- Filter UI: search (sr-only label), status/urgency/category Selects, toggle buttons `assignedTo=me`, `overdue`, `stale` with `aria-pressed` + `min-h-11`; reset page on filter change.
- Export disclosure (`aria-expanded`/`aria-controls`): opens `casesApi.exportUrl(params, "redacted")` in new tab; lead only sees full export button (`mode=full`). `window.open(..., "_blank", "noopener,noreferrer")`.
- Pending badge from `usePendingCount(user.id)` with `role=status`; row shows overdue marker when `nextContactAt < now && status !== resolved`; pagination Previous/Next + localized total/page/pages with plural rules.

### New case (`/cases/new`)

- Form uses `createCaseSchema`; stable `clientId = newId()` per mount; draft restore/save (`campbridge.draft.case-new.v1`, 6 fields, 500ms debounce) and `beforeunload` when banglaText/summary/description non-empty; successful create removes draft.
- AI intake panel: collapsed by default on small screens, auto-opens at `min-width: 768px`. On mount it calls `healthApi.get()` (`/api/health`, which returns only `{status:"ok"}`) and sets `aiConfigured` from `h.ai === "configured"`; since `/api/health` has no `ai` field, this evaluates false on a successful call, so the localized "AI not configured" note shows even when AI is configured. (`/api/ready` carries real `ai`/`aiMode`/`aiMissing` fields.) Supports sample fixture buttons, Bangla text (`banglaText`), and voice mode (record/stop/cancel, upload audio file, playback/remove with object URL; accepted extensions `.wav,.mp3,.webm,.ogg,.m4a,.mp4`; see [Voice capture](#voice-capture)). Analyze mutation calls `aiApi.caseIntake(input, {timeoutMs:120000, signal})`; aborts the previous attempt; clears prior preview on new attempt; audio result with `provider:"fallback"` is rejected as unavailable (no misleading non-translated audio draft). Apply copies `englishSummary→summary`, `originalText→description`, category/urgency (validated; fallback other/medium), `nextContact`, sets `aiAssisted:true`, `aiSource:provider`, and `source:"voice"` only when intake came from audio, else `manual`.
- Duplicate warning: on submit (unless already confirmed), calls `casesApi.possibleDuplicates({summary,contactValue,latitude,longitude})`; if items returned, shows warning with case links and requires explicit save-anyway (`duplicateConfirmed`); check failure is ignored (advisory).
- Fields include category, urgency, status, description, locationName + optional GPS coordinates (`navigator.geolocation`, "Use GPS"), nextContact, nextContactAt (converted to ISO), contactChannel (`none|phone|whatsapp|other`), contactValue, contactConsent, pending file attachments (`<input type=file multiple>`), plus validation error summary.
- Create mutation: payload includes `clientId` and `aiAssisted/aiSource` when AI was applied. If browser offline (`!navigator.onLine`) or create fails with network error (`status 0`/`NETWORK_ERROR`/`TIMEOUT`), calls `enqueueCase(payload, user.id)` and on success shows queued message, then redirects `/cases` after 2200ms; **pending attachments are not queued** (queued message notes offline attachments).
- Online create with attachments: uploads files **one at a time** via `casesApi.uploadAttachments(caseId,[file])`, dropping each success from the pending list so a retry re-uploads only remaining files (no duplicates); on failure stays on page with remaining files and error; on success redirects `/cases/[id]`.

### Case detail (`/cases/[id]`)

- Queries: case, notes, timeline, attachments, and (lead) volunteers list; back link uses `campbridge.cases.returnTo` if it matches `/cases...`. Live clock interval 60s for overdue styling.
- Lead-only controls: status Select (`new|in_progress|referred|resolved`) and assignee Select (active volunteers + "unassigned" → sends `assignedTo: null`). Both mutations queue offline via `enqueueCaseUpdate(id, patch, ownerId)` when offline or on network error; queued result updates query cache optimistically and shows queued status text (`role=status`); online success invalidates case/timeline/list/dashboard.
- Next contact due: datetime-local input converted to ISO or `null` (clear), saved via `PATCH` with offline queue; "Mark contacted" → `POST /mark-contacted`, queued via `enqueueMarkContacted` when offline/network failure, optimistic `lastContactedAt=now`, `nextContactAt=null`.
- Notes: add note mutation; AI follow-up panel calls `aiApi.followUp({summary,category})`, shows suggestion + provider, "Insert into note" appends to note textarea.
- Attachments: upload (multiple, one mutation request), download button links to attachment URL (cookie-authenticated GET), delete requires confirmation Dialog; errors shown inline.
- Contact value: displayed only when `contactConsent` is true; otherwise shows hidden-no-consent text. Forbidden/not-found (403/404) renders a dedicated error state with back link.
- Timeline: labels events (`case_created`, `status_changed`, `case_assigned`, `case_unassigned`, `contact_updated`, `case_updated`, `note_added`, `contact_marked`), actor name, date, parsed details.

### Safety list (`/safety`)

Queries `safetyApi.list({})` and uses `items`. Volunteers see own/assigned projected reports; leads see all. Lead inline status Select (all 6 statuses) and quick actions: "Mark safe" (`{status:"safe", needsFollowUp:false}`) and "Needs follow-up" (`{status:"needs_follow_up", needsFollowUp:true}`). Per-row pending tracking (`pendingSafetyIds`), card `aria-busy`, buttons/select disabled while pending, invalidates `["safety"]` and dashboard after mutations; status error alert. Cards link to detail and "New report" links `/safety/new`.

### New safety report (`/safety/new`)

- RHF `createSafetySchema`; incident type (`threat|harassment|other`), urgency, original note textarea (`sourceText`, local state, not a form field), optional `storeOriginal` checkbox, anonymize preview flow:
  - "Anonymize preview" calls `aiApi.anonymize({text: sourceText.trim(), useAi: aiCleanup})`; fills `anonymizedDescription`, shows localized `redactionCount` with plural category and provider; opt-in `aiCleanup` checkbox (default off = regex only).
  - `storeOriginal` requires non-empty source text (client consent/required error; backend refine enforces too). On submit, if `storeOriginal`, sends `originalDescription: sourceText`; otherwise `storeOriginal:false, originalDescription:undefined`.
  - `occurredAt` datetime-local converted to ISO; `beforeunload` guard when dirty; error summary; successful create invalidates `["safety"]`/dashboard and redirects `/safety`.

### Safety detail (`/safety/[id]`)

Queries report, events, and (lead) volunteers. Displays type/urgency/status/needsFollowUp/approximateLocation/occurredAt/createdAt/updatedAt/anonymizedDescription. Lead controls: status Select, assignee Select (active volunteers; "unassigned" → `assignedTo:null`), `needsFollowUp` checkbox; mutations invalidate report/events/list/dashboard. Response checklist: parsed from `responseChecklist` (accepts JSON string or array), local draft state (`checklistDraft`) for add/toggle/remove, Save calls `{responseChecklist: checklist}`, Cancel resets draft, dirty comparison; non-leads see a lead-only note. Timeline renders events (labels for `safety_created`, `status_changed`, `assigned`, `unassigned`, `follow_up_changed`, `checklist_updated`) with actor/time/details; 403/404 shows restricted error state. Note API `toView` projection means volunteers never see `originalDescription` unless their own report stored it; the UI does not display originalDescription in the detail view (it is shown only via the API projection/other views as implemented).

### Map (`/map`)

- `ServiceMap` is loaded dynamically with `ssr: false`; Leaflet map with OSM tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png`, default center `[21.1952, 92.1523]` zoom 14; bounds auto-fit points (+ user location), selection flies/fits (honors `prefers-reduced-motion` by disabling animation); markers use 44px transparent hit area with smaller colored dot via `L.divIcon`, `keyboard` prop, popups with name/category/coords/distance and directions links; map container `role="region" aria-label`.
- Category filter buttons from `SERVICE_CATEGORY_META` (`all` + 7 categories) with `aria-pressed` and color dots; search input filters name/area/localized category/openingHours/contactNote; category/search kept in URL via 300ms debounced `router.replace` and adopted on back/forward (invalid category → `all`). Query `["service-points", category]` calls `servicePointsApi.list({category})` or no filter for `all`.
- Cache/offline: every successful query writes `campbridge.service-points.cache.v1` keyed by category (`{savedAt, points}`); on query error falls back to cached points for that category, showing offline/cached banner with saved time and tile note; online/offline listeners via `navigator.onLine`; retry on error. Cache is only populated from successful fetches (not prefilled).
- "Near me": `navigator.geolocation.getCurrentPosition` (high accuracy not set here; errors mapped), enables `sortNearMe` and computes haversine `distanceKm`; list sorted by distance; distance shown in km/m; permission errors shown.
- List↔map selection sync (`selectedPointId`, `aria-pressed` list cards); selected point card shows details, coordinate copy (clipboard with execCommand fallback + live-region status), and external directions (Google/Apple/OSM) links. Lead sees link to `/map/manage`. Loading/error/empty states; clear filters action.

### Map manage (`/map/manage`)

Lead-only (UI guard renders access-restricted view for non-leads; API also enforces). Query `["service-points","manage"]` with `includeInactive:true`. Add/edit form (`EMPTY_FORM` defaults category `health_post`, coords `21.1952, 92.1523`, status active): name/category/area/openingHours/lat/lon/contactNote/description/active plus "Use current location" GPS. Client validation (name, lat/lon range) with inline `role=alert` and form success `role=status`. Create POST / edit PATCH; per-row toggle active/inactive mutation with `togglingId` and per-row error map; deactivating opens confirmation Dialog (name-interpolated description), reactivating toggles directly; success messages localized; invalidates `["service-points"]`.

### Settings (`/settings`)

- Account summary (name/email/role); password change form: when `mustResetPassword`, current-password field is hidden and currentPassword omitted; otherwise required. Calls `authApi.resetPassword(password, currentPassword?)`; success message + `refresh()` (refreshes `/auth/me`); errors localized via `apiErrorText`.
- Language buttons English/বাংলা (`setLocale`) plus the compact header `LanguageToggle`; appearance uses `ThemeToggle`. Semantic OKLCH tokens in `app/globals.css` use a civic-blue palette (blue primary, green accent/success, slate neutrals) with a navy dark mode and distinct warning/destructive colors.
- Notifications card: support/permission state; Enable calls `requestNotificationPermission()`; Test calls `showLocalNotification("CampBridge", ...)` (service worker `showNotification` fallback `new Notification`), status `role=status`. No server push subscription exists.
- Lead-only admin: users list query, audit logs query (`auditLogsApi.list(50)`), role select + Save (`PATCH /users/:id/role`), disable/enable with confirm dialog (`PATCH /users/:id/disabled`), temp password dialog (`POST /users/:id/reset-password`, min 8 chars client check), revoke user sessions (`POST .../revoke-sessions`), revoke-all (`POST /users/revoke-all-sessions`) with confirm dialog. If a mutation invalidates the caller's own session (`resetPassword` self, `revokeSessions` self, revoke-all `selfIncluded`), the page calls `authApi.logout()`, clears query cache, redirects `/login`. Role change invalidates users/auth-me/audit; errors localized.

## Offline sync, Dexie queue, and replay

`lib/offline.ts` (Dexie DB name `campbridge`):

| Dexie version | Stores / upgrade |
|---|---|
| v1 | `pendingCases: "clientId, createdAt"` |
| v2 | adds `pendingUpdates: "id, caseId, createdAt"` |
| v3 | `pendingCases: "clientId, ownerId, [ownerId+createdAt]"`, `pendingUpdates: "id, ownerId, [ownerId+createdAt]"`; upgrade clears both tables (pre-v3 rows cannot be safely attributed to a user) |
| v4 | adds `failedSync: "id, ownerId, createdAt"` |
| v5 | adds `pendingCaseActions: "id, ownerId, caseId, [ownerId+createdAt]"` |

Record shapes:
- `PendingCase {clientId, ownerId, body: CreateCaseInput & {clientId}, createdAt}`
- `PendingCaseUpdate {id, ownerId, caseId, patch: CaseUpdatePatch, createdAt}` (`CaseUpdatePatch` = partial case fields + `assignedTo?: string|null`, `nextContactAt?: string|null`)
- `PendingCaseAction {id, ownerId, caseId, action:"mark_contacted", createdAt}`
- `FailedSync {id, ownerId, label, error, payload, createdAt}` where payload is `{kind:"create", body, clientId}` | `{kind:"update", caseId, patch}` | `{kind:"mark_contacted", caseId}`

Semantics:
- Every queue write requires a non-empty `ownerId` (throws `OFFLINE_OWNER_REQUIRED`); all rows are scoped to `ownerId` (prevents cross-account replay). `enqueueCase`, `enqueueCaseUpdate`, `enqueueMarkContacted` write Dexie and notify listeners.
- Change notifications: window events `campbridge:pending-cases-changed` (`PENDING_CASES_EVENT`) and `campbridge:sync-failed` (`SYNC_FAILED_EVENT`), plus `BroadcastChannel("campbridge-pending")` messages `"pending"`/`"failed"` for other tabs.
- Hooks/UI: `usePendingCount(ownerId)` sums pending cases + updates + actions, refreshes on pending event and `online`; `useSyncFailures(ownerId)` lists failed items; `retryFailedSync(id)` re-enqueues payload into the right queue and deletes the failure; `dismissFailedSync(id)` deletes it. `purgePending(ownerId)` deletes pending cases/updates/actions for that user (called by logout); note `failedSync` rows are not purged by `purgePending` (they are surfaced only for that owner).
- Replay triggers: `ReplayOnConnect` on login/user-id availability and browser `online` event. `replayPendingCases(ownerId)` is single-flight in-tab (in-flight promise) and cross-tab locked via `navigator.locks.request("campbridge-replay-"+ownerId, run)` when available (falls back to direct run). Returns `{synced, remaining}`.
- **Create replay** (order by createdAt): POST `${API_BASE}/cases` with cookie credentials (`fetch` directly); network throw breaks loop (stays queued); `2xx` removes item + increments synced (backend `created:false` dedupe still drops safely); `401` dispatches `SESSION_EXPIRED_EVENT` and breaks; `429` or `>=500` breaks (pause; keep item); other non-2xx (permanent 4xx) records `failedSync` payload + removes from pending.
- **Update replay**: `casesApi.update(caseId, patch)`; network failure (`status 0`/`NETWORK_ERROR`/`TIMEOUT`) breaks; 401 dispatches session-expired + breaks; 429/≥500 breaks; other ApiError (permanent) → failedSync + remove; non-ApiError → failedSync "Unknown sync error" + remove. Updates replay after all creates.
- **Mark-contacted replay**: `casesApi.markContacted(caseId)` with the same pause/401/permanent rules; replays after updates.
- **Limits and conflict model**: only case create, case update, and mark-contacted are queued. Safety report creation, notes, attachments, and service-point changes are online-only. Case-new pending attachments are not queued. Updates are last-write-wins (no version/ETag/conflict resolution); queued payloads can become stale relative to server state.

## Service worker, PWA, tile cache, notifications

`public/sw.js` (registered only in production, `lib/providers.tsx`):
- Caches: `CACHE_NAME = "campbridge-v6"` (bump suffix to invalidate), `TILE_CACHE_NAME = "campbridge-map-tiles-v2"`, `MAX_TILE_ENTRIES = 120`, `OFFLINE_URL = "/offline"`.
- `install`: opens static cache, `cache.addAll(["/offline"])`, `skipWaiting()`. `activate`: deletes all caches except the two named ones, `clients.claim()`.
- Fetch handling:
  1. **Navigations** (`request.mode === "navigate"`): network-first; on failure returns cached `/offline` or 503 text `"Offline"`.
  2. **OSM tiles**: GET, https, host `tile.openstreetmap.org` or `*.tile.openstreetmap.org`, path matching `/z/x/y(@2x).(png|jpg|jpeg|webp)`; network-first; caches if `(ok && type==="basic")` or `(type==="opaque" && status===0)` and cache-control lacks `no-store|private`; writes ignored on error; trims oldest key entries to 120; on fetch failure returns cached tile or 504 empty `"Offline tile unavailable"`. Only previously viewed tiles may be available offline; no tile pre-download/coverage guarantee.
  3. Only same-origin requests handled after tiles (other cross-origin passes through).
  4. **`/api`**: network-only `fetch(request)`, never stored (session-gated/dynamic data must not leak between accounts or serve stale mutations).
  5. **Cache-first** for `/_next/static/`, `/_next/image`, and static extensions `.svg .png .jpg .jpeg .gif .webp .avif .ico .woff .woff2 .ttf .otf` (scripts/styles/JSON only cached under `/_next/static`); caches only `response.ok && type==="basic"` without `no-store|private`; failed cache writes never break responses.
- Notification handlers: `notificationclick` closes notification, targets `data.url` (default `/`), focuses existing window client and navigates if possible, else `openWindow`; `push` parses JSON payload (fallback text body), shows notification `{title: payload.title||"CampBridge", body: payload.body||"You have a new CampBridge update.", icon:"/favicon.ico", data:{url:payload.url||"/"}}`.
- `lib/notifications.ts`: `notificationsSupported()`, `notificationPermission()`, `requestNotificationPermission()`, `showLocalNotification(title, body)` -> false if unsupported/not granted; tries service worker registration `showNotification`, falls back to `new Notification`. No server-side push subscription/storage/delivery exists; the push handler is groundwork for future payloads.
- Manifest (`public/manifest.webmanifest`): `CampBridge`/`CampBridge`, `lang:"en"`, `start_url:"/"`, `scope:"/"`, `display:"standalone"`, `background_color:"#fffcf4"`, `theme_color:"#8e3510"`, icon `/icon.svg` (`image/svg+xml`, sizes `any`). `public/icon.svg`, `app/favicon.ico`.

## Map features summary

- Categories/labels/colors in `components/map/categories.ts`: `cfm_desk` "CFM desk"/"CFM ডেস্ক" `#2563eb`, `health_post` "Health post"/"স্বাস্থ্যকেন্দ্র" `#dc2626`, `shelter_focal_point` "Shelter focal point"/"আশ্রয় কেন্দ্র" `#16a34a`, `wash_point` "WASH point"/"WASH পয়েন্ট" `#0891b2`, `food_distribution` "Food distribution"/"খাদ্য বিতরণ" `#d97706`, `protection_desk` "Protection desk"/"সুরক্ষা ডেস্ক" `#7c3aed`, `women_safe_space` "Women & girls safe space"/"নারী ও কিশোরী নিরাপদ স্থান" `#db2777`; unknown fallback `#64748b`. Helpers: `categoryLabel(category, locale)`, `categoryColor`, Google/Apple/OSM directions URLs, `geo:` URL, `coordinateText`, haversine `distanceKm`, `formatDistanceKm` (m under 1 km, 1 decimal under 10 km, else rounded km).
- Map tile URL is the public OSM tile server; offline tile availability depends on the SW bounded cache `campbridge-map-tiles-v2`.

## Voice capture

`lib/voice.ts` (dynamically imported to keep initial bundle lean):
- Constants: `MAX_AUDIO_BASE64_CHARS = 700_000` (matches shared `caseIntakeSchema`), `DEFAULT_MAX_RECORDING_MS = 5 * 60 * 1000` (auto-stop at max duration).
- Accepted backend MIME list (`BACKEND_ACCEPTED_AUDIO_MIME_TYPES`): `audio/wav, audio/wave, audio/x-wav, audio/mpeg, audio/mp3, audio/webm, audio/ogg, audio/mp4, audio/m4a, audio/x-m4a, video/mp4`; matching normalizes parameters and lowercases. `isBackendAcceptedAudioMimeType`.
- Recording MIME preferences (`PREFERRED_RECORDING_MIME_TYPES`): `audio/wav, audio/mpeg, audio/mp3, audio/webm;codecs=opus, audio/webm, audio/ogg;codecs=opus, audio/ogg, audio/mp4`. `pickSupportedRecordingMimeType` uses `MediaRecorder.isTypeSupported`; `pickBackendCompatibleRecordingMimeType` filters to backend-accepted types and may return null (caller blocks record/upload with an explicit unsupported-format message).
- Helpers: `canRecordAudio()` (window + `navigator.mediaDevices.getUserMedia` + `MediaRecorder`), base64 size guards (`estimateBase64CharLength`, `exceedsBase64Limit`, `audioBase64Chars`, `isAudioBase64WithinLimit`), `blobToBase64(blob)` (FileReader data URL part after comma), `VoiceCaptureError` codes `UNSUPPORTED | PERMISSION_DENIED | ALREADY_RECORDING | NOT_RECORDING | NO_AUDIO | TOO_LARGE | TOO_LONG | RECORDING_FAILED`.
- `createVoiceRecorder(options)`: state machine `idle → recording → stopping → idle`; `start()` checks support/MIME, requests `getUserMedia({audio:true})` (permission errors mapped), creates MediaRecorder with preferred supported MIME (prefers actual `mediaRecorder.mimeType`), starts chunks, sets auto-stop timer at `maxDurationMs`, `onFinished` callback for manual/auto stop or errors (not cancel); `stop()` returns result `{blob, base64, mimeType, durationMs, sizeBytes}` validating non-empty blob (NO_AUDIO), duration (TOO_LONG), base64 size (TOO_LARGE); `cancel()` suppresses `onFinished` and stops tracks.
- What is sent: only `{audioBase64, audioMimeType}` to `POST /api/ai/case-intake`; audio is not stored in localStorage/draft/offline queue, and backend does not persist it (temp Whisper files deleted). Object URLs are revoked on replace/unmount.

## i18n

- No external i18n library: custom React context in `lib/i18n.tsx`. `Locale = "en" | "bn"`. `messages` dictionary has **670 keys in `en` and 670 keys in `bn`, with zero missing keys in either direction** (verified by extracting keys from the file). Key prefixes: `action, auth, cases, cases_detail, cases_new, category, common, dashboard, errors, form, language, map, map_manage, nav, offline, role, safety, safety_detail, settings, settings_admin, shell, states, status, theme, urgency, validation`. (Backend error messages themselves are English; UI localizes known `errors.<code>`/`validation.<issueCode>` keys via `apiErrorText`.)
- `I18nProvider({initialLocale})`: initializes from `initialLocale` (SSR cookie) else localStorage else `"en"`; `setLocale` updates state, writes localStorage `campbridge.locale`, sets cookie `campbridge.locale=<locale>; Path=/; Max-Age=31536000; SameSite=Lax` (+ `; Secure` when https), and sets `document.documentElement.lang`; an effect backfills cookie + lang on mount to keep SSR/client in sync. Root layout reads cookie for initial `<html lang>` and injects pre-paint script; avoids hydration mismatch.
- `t(key)`: localized value → English value → key (so missing keys fall back visibly). `MessageKey = keyof typeof messages.en`.
- Intl helpers: `intlLocale("bn") = "bn-BD"`, otherwise `"en-US"`; `localizeCount(locale,n)` via `Intl.NumberFormat` (Bengali digits/lakh grouping in `bn`); `pluralCategory(locale,n)` via `Intl.PluralRules` mapped to `"one" | "other"` (Bengali 0 and 1 are `one`). Dates/times use `Intl.DateTimeFormat(intlLocale(locale), ...)` in states/cases/settings/map/safety/detail; bytes use `Intl.NumberFormat`/`formatBytes` in case pages.
- Fonts/typography: Noto Sans Bengali fallback in CSS font stacks; `html[lang="bn"] body` line-height 1.65; CSS tokens in `app/globals.css` light/dark oklch variables, `scroll-padding-top: 4.5rem` / bottom `calc(4.5rem + env(safe-area-inset-bottom))`, `prefers-reduced-motion: reduce` disables animations.

## Accessibility and UX conventions

- Skip link `#main-content`; single `<main id="main-content" tabIndex={-1}>` in app shell and auth layout.
- Landmarks and nav: `<nav aria-label>`, `aria-current="page"`, desktop sidebar + mobile bottom nav; mobile controls have ≥44px targets (`min-h-11`, `size-11`, icon button sizes `size-11 md:size-8` etc.).
- Forms: RHF+Zod, `noValidate`, labeled controls, required markers `aria-hidden`, `aria-required`/`aria-invalid`/`aria-describedby`, ErrorSummary `role=alert` focused on each submit attempt, anchor links focus/scroll to fields, inline field errors `role=alert`; checkbox labels wrap inputs.
- Status/error/live regions: `LoadingState` `role=status aria-live=polite`; `ErrorState` `role=alert`; skeleton `loading.tsx` files `aria-busy="true" aria-live="polite"`; async action errors `role=alert`; queued/status/copy/notification messages `role=status`/`aria-live=polite`; pending badges `role=status aria-atomic=true`; rows/cards set `aria-busy` while mutations pending.
- Dialogs for destructive confirmations (delete attachment, deactivate service point, user disable/revoke/revoke-all) with title + description.
- Map: container `role=region aria-label`, marker `keyboard` prop + 44px hit areas, list fallback with buttons `aria-pressed`, `prefers-reduced-motion` respected for flyTo and CSS, popups include text + external links.
- Theme: `next-themes` class attribute, `defaultTheme="system"`, `disableTransitionOnChange`; keyboard `d` toggles theme unless typing in input/textarea/select/contentEditable, modifier pressed, or event repeated; `ThemeToggle` has localized aria-label and 44px target, renders non-focusable placeholder until mounted.
- Shared state components: `StatusBadge`, `UrgencyBadge`, `CategoryLabel` localize via `t("status.*"/"urgency.*"/"category.*")` with fallback to raw string; `OfflineBadge`; `formatDateTime`.
- Accepted UX tradeoff: 44px map marker hit areas overlap more in dense clusters; mitigated by list + keyboard access; clustering not implemented.

## Frontend tests

5 files, 30 declared `test(` cases (`cd apps/frontend && bun test`; typecheck `bun run typecheck`; lint `bun run lint`):

| File | Tests | Coverage |
|---|---|---|
| `tests/i18n-helpers.test.ts` | 5 | `intlLocale` mapping; English/Bengali plural rules (bn 0/1 = one); Bengali digits/lakh grouping; English grouping |
| `tests/offline-id.test.ts` | 1 | `newId()` non-empty/unique |
| `tests/proxy.test.ts` | 5 | unauth redirect to login; login+cookie → dashboard; login without cookie allowed; protected route with cookie passes; stale-cookie loop broken by cookie clearing (not proxy heuristics) |
| `tests/schemas.test.ts` | 3 | case intake limits/samples; case create summary/coordinates; anonymization opt-in + safety `storeOriginal` refinement |
| `tests/voice.test.ts` | 16 | constants match shared/backend limits, MIME acceptance case-insensitivity, base64 length guards, MediaRecorder selection/custom preferences, `canRecordAudio()` guards |

There is no browser E2E test suite in the repo; `scripts/e2e-release.mjs` is an API-only flow (see [05-operations.md](05-operations.md)).
