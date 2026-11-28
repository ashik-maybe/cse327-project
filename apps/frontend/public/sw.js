// CampBridge service worker.
//
// - CACHE_NAME is versioned: bump the suffix to invalidate the old cache.
// - Cache-first: build-static assets and common static files (content-hashed
//   or immutable), so repeat loads work without the network.
// - Network-first for /api/*: always hit the network and never write API
//   responses to the cache — they are session-cookie gated and dynamic.
// - Navigations fall back to a precached offline document when the network fails.
// - OSM map tiles are cached in a bounded dedicated cache (best-effort). Only
//   previously viewed tiles may be available offline; tile availability is not
//   guaranteed.
const CACHE_NAME = "campbridge-v6"
const TILE_CACHE_NAME = "campbridge-map-tiles-v2"
const MAX_TILE_ENTRIES = 120
const OFFLINE_URL = "/offline"

// Version-stable, same-origin prefixes that are safe to serve from cache.
const CACHE_FIRST_PREFIXES = ["/_next/static/", "/_next/image"]

// Common static asset extensions served cache-first. Scripts, styles and JSON
// are only cached when they live under /_next/static (content-hashed); a bare
// .js/.css/.json URL can be revalidated or private and must not be pinned.
const STATIC_EXTENSIONS = [
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
]

function isCacheFirstRequest(url, request) {
  if (request.method !== "GET") return false
  if (CACHE_FIRST_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return true
  const pathname = url.pathname.toLowerCase()
  return STATIC_EXTENSIONS.some((extension) => pathname.endsWith(extension))
}

function isApiRequest(url) {
  return url.pathname === "/api" || url.pathname.startsWith("/api/")
}

function isOsmTileRequest(url, request) {
  if (request.method !== "GET") return false
  if (url.protocol !== "https:") return false
  const host = url.hostname.toLowerCase()
  const isOsmHost = host === "tile.openstreetmap.org" || host.endsWith(".tile.openstreetmap.org")
  if (!isOsmHost) return false
  return /^\/\d+\/\d+\/\d+(@2x)?\.(png|jpg|jpeg|webp)$/i.test(url.pathname)
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName)
  const keys = await cache.keys()
  const overflow = keys.length - maxEntries
  if (overflow <= 0) return
  await Promise.all(keys.slice(0, overflow).map((key) => cache.delete(key)))
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME)
      await cache.addAll([OFFLINE_URL])
      await self.skipWaiting()
    })()
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((name) => name !== CACHE_NAME && name !== TILE_CACHE_NAME)
          .map((name) => caches.delete(name))
      )
      await self.clients.claim()
    })()
  )
})

// Notification groundwork (local/test + future push payloads). No server push subscription yet.
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const target = (event.notification && event.notification.data && event.notification.data.url) || "/"
  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
      for (const client of allClients) {
        if ("focus" in client) {
          try {
            await client.focus()
            if ("navigate" in client && target) await client.navigate(target)
            return
          } catch {
            // try next client / fallback below
          }
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(target)
    })(),
  )
})

self.addEventListener("push", (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { body: event.data ? event.data.text() : "" }
  }
  const title = payload.title || "CampBridge"
  const options = {
    body: payload.body || "You have a new CampBridge update.",
    icon: "/favicon.ico",
    data: { url: payload.url || "/" },
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener("fetch", (event) => {
  const { request } = event

  // Navigations go to the network first; when it is unreachable, present the
  // precached offline document instead of the browser error page.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch {
          const cached = await caches.match(OFFLINE_URL)
          if (cached) return cached
          return new Response("Offline", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          })
        }
      })()
    )
    return
  }

  const url = new URL(request.url)

  // OSM map tiles: bounded, best-effort cache for offline field use.
  // Network-first so fresh tiles win online; falls back to cached tile when
  // offline/unreachable. No other cross-origin traffic is cached.
  if (isOsmTileRequest(url, request)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILE_CACHE_NAME)
        try {
          const response = await fetch(request)
          const cacheControl = response.headers.get("cache-control") ?? ""
          const cacheableTile =
            (response.ok && response.type === "basic") ||
            (response.type === "opaque" && response.status === 0)
          if (cacheableTile && !/no-store|private/i.test(cacheControl)) {
            try {
              await cache.put(request, response.clone())
              await trimCache(TILE_CACHE_NAME, MAX_TILE_ENTRIES)
            } catch {
              // A failed cache write must never break the response.
            }
          }
          return response
        } catch {
          const cached = await cache.match(request)
          if (cached) return cached
          return new Response("", { status: 504, statusText: "Offline tile unavailable" })
        }
      })()
    )
    return
  }

  // Only handle same-origin requests; other third-party traffic passes through.
  if (url.origin !== self.location.origin) return

  // API traffic is network-first and never persisted: responses are
  // session-cookie gated and dynamic, so caching them would leak data
  // between accounts and serve stale mutation results.
  if (isApiRequest(url)) {
    event.respondWith(fetch(request))
    return
  }

  if (isCacheFirstRequest(url, request)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request)
        if (cached) return cached
        const response = await fetch(request)
        const cacheControl = response.headers.get("cache-control") ?? ""
        if (
          response.ok &&
          response.type === "basic" &&
          !/no-store|private/i.test(cacheControl)
        ) {
          try {
            const cache = await caches.open(CACHE_NAME)
            await cache.put(request, response.clone())
          } catch {
            // A failed cache write must never break the response.
          }
        }
        return response
      })()
    )
  }
})
