import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;
const BCRYPT_MAX_BYTES = 72;

export async function hash(password: string) {
  // bcrypt silently truncates input past 72 UTF-8 bytes, which makes
  // distinct long passwords hash identically. Fail loudly on set paths.
  const byteLength = new TextEncoder().encode(password).byteLength;
  if (byteLength > BCRYPT_MAX_BYTES) {
    throw new Error(`Password must be at most ${BCRYPT_MAX_BYTES} UTF-8 bytes (got ${byteLength}).`);
  }
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function compare(password: string, passwordHash: string) {
  // No byte guard here: legacy accounts may hold >72-byte passwords, and
  // bcrypt's truncation is what makes those credentials still verifiable.
  return bcrypt.compare(password, passwordHash);
}
