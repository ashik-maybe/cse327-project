import { z } from "zod";

// bcrypt silently truncates at 72 bytes, so two different long passwords
// could collide on the same hash. Reject over-long passwords on every
// SET-password path. Login is intentionally left unrestricted: legacy
// accounts created before this guard must still be able to sign in (bcrypt
// compares the truncated form).
// Count UTF-8 bytes without TextEncoder, which is not in this package's
// TS libs. Semantics match TextEncoder (lone surrogates count as 3 bytes).
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}
const withinBcryptByteLimit = (password: string) => utf8ByteLength(password) <= 72;
const byteLimitMessage = "Password must be at most 72 UTF-8 bytes.";

export const registerSchema = z.object({
  name: z.string(),
  email: z.string().email(),
  password: z.string().min(6).max(200).refine(withinBcryptByteLimit, { message: byteLimitMessage }),
  role: z.enum(["volunteer", "team_lead"]).optional(),
});
export const loginSchema = z.object({ email: z.string().email(), password: z.string() });
