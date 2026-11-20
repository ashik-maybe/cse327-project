# API Endpoints

Base: `/api`. Auth: cookie session. Error format: `{ error: { message, code } }`.

List shapes differ by endpoint: cases and safety return `{ items, total, page, limit }`; notes, service points and volunteers return a bare array.

Auth: POST /register, /login, /logout, GET /me.

Dashboard: GET /dashboard/summary (role-based counts).

Cases: GET /cases (scope=mine|team, status/urgency/category/assignedTo/createdBy/q filters, page, limit) returns `{ items, total, page, limit }`; POST /cases accepts `clientId` and returns `{ case, created }` (deduped on `(createdBy, clientId)`); GET /cases/:id; PATCH /cases/:id (team lead assigns; only volunteers are valid assignees; 404 `NOT_FOUND` when the case does not exist); GET /cases/:id/notes returns an array; POST /cases/:id/notes.

Users: GET /users/volunteers (lead only) returns an array of `{ id, name }`.

Safety: GET /safety (status/urgency filters, page, limit) returns `{ items, total, page, limit }`; POST /safety stores the report and returns the requester's projection (no `clientId` dedupe); GET /safety/:id; PATCH /safety/:id (status update by lead). Lead responses omit `originalDescription`/`storeOriginal`; volunteers keep their own stored original.

Service points: GET /service-points (category filter, `includeInactive=true` for leads) returns an array; POST /service-points (lead only), PATCH /service-points/:id and DELETE /service-points/:id return the updated array.

AI: POST /ai/case-intake (banglaText, sampleId or audioBase64/audioMimeType; audio accepts wav/mp3 only), POST /ai/triage, POST /ai/anonymize, POST /ai/follow-up.

Health: GET /health.
