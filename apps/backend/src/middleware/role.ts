import { AppError } from "../utils/errors";

export function requireUser(user: { id: string; role: string } | null | undefined) {
  if (!user) throw new AppError("UNAUTHORIZED");
  return user;
}

export function requireRole(user: { role: string } | null | undefined, allowed: string[]) {
  if (!user) throw new AppError("UNAUTHORIZED");
  if (!allowed.includes(user.role)) throw new AppError("FORBIDDEN");
  return user;
}
