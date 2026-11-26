import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;

export async function hash(password: string) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function compare(password: string, passwordHash: string) {
  return bcrypt.compare(password, passwordHash);
}
