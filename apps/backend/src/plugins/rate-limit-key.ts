import { env } from "../env";

export function clientKey(request: Request, server?: { requestIP?: (request: Request) => { address: string } | null }): string {
  const forwarded = env.trustProxy
    ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    : undefined;
  if (forwarded) return forwarded;

  const ip = server?.requestIP?.(request)?.address?.trim();
  if (ip) return ip;

  // Last-resort fallback keeps behavior bounded without collapsing all clients
  // into one shared "unknown" bucket when an IP is unavailable.
  const ua = request.headers.get("user-agent")?.trim() || "no-ua";
  return `unknown:${ua}`;
}
