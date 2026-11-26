# Offline Sync

Frontend: detect navigator.onLine. Queue case create/update mutations in Dexie (IndexedDB), scoped to the signed-in user (`ownerId`). Show a pending badge and a failed-sync banner.

Backend: POST /api/cases accepts clientId. If (created_by, client_id) exists → return existing, created:false. POST /api/safety dedupes the same way.

Replay: only with a live session and single-flight across tabs (`navigator.locks`). Remove synced items. Network/5xx/429 pause the queue; 401 pauses until login; permanent 4xx moves the item to a failed list surfaced in the app shell, where it can be retried or dismissed.

Offline start: the service worker precaches `/offline` and serves it for failed navigations.

Conflict: MVP = single-user edits, last-write-wins.
