import { mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { dbClient } from "../db/client";
import { caseAttachments } from "../db/schema";
import { AppError } from "../utils/errors";
import { getCase } from "./case.service";

type User = { id: string; role: string };

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_CASE = 20;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

const ALLOWED_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".pdf",
  ".txt",
  ".csv",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
]);

const UPLOAD_ROOT = path.resolve(import.meta.dir, "../../data/uploads/case-attachments");

function safeName(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return base.slice(0, 120) || "attachment";
}

function extFromName(name: string): string {
  return path.extname(name).toLowerCase();
}

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim().toLowerCase() || "application/octet-stream";
}

export function isAllowedAttachment(fileName: string, mimeType: string): boolean {
  const ext = extFromName(fileName);
  const mime = normalizeMimeType(mimeType);
  if (ALLOWED_EXTENSIONS.has(ext)) return true;
  return ALLOWED_MIME_TYPES.has(mime);
}

function toPublicAttachment(row: typeof caseAttachments.$inferSelect) {
  return {
    id: row.id,
    caseId: row.caseId,
    uploadedBy: row.uploadedBy,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt,
  };
}

export async function listCaseAttachments(caseId: string, user: User) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const rows = await dbClient
    .select()
    .from(caseAttachments)
    .where(eq(caseAttachments.caseId, caseId))
    .orderBy(desc(caseAttachments.createdAt));
  return rows.map(toPublicAttachment);
}

type UploadInput = {
  name: string;
  type: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

export async function createCaseAttachments(caseId: string, user: User, files: UploadInput[]) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  if (!files.length) throw new AppError("ATTACHMENT_REQUIRED");

  const existing = await dbClient
    .select({ id: caseAttachments.id })
    .from(caseAttachments)
    .where(eq(caseAttachments.caseId, caseId));
  if (existing.length + files.length > MAX_ATTACHMENTS_PER_CASE) {
    throw new AppError("ATTACHMENT_TOO_MANY");
  }

  const caseDir = path.join(UPLOAD_ROOT, caseId);
  await mkdir(caseDir, { recursive: true });

  const created: ReturnType<typeof toPublicAttachment>[] = [];
  for (const file of files) {
    const mimeType = normalizeMimeType(file.type || "application/octet-stream");
    const originalName = safeName(file.name || "attachment");
    if (!isAllowedAttachment(originalName, mimeType)) {
      throw new AppError("ATTACHMENT_INVALID_TYPE");
    }
    if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_ATTACHMENT_BYTES) {
      throw new AppError("ATTACHMENT_TOO_LARGE");
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new AppError("ATTACHMENT_TOO_LARGE");
    }

    const storedName = `${randomUUID()}-${originalName}`;
    const absolutePath = path.join(caseDir, storedName);
    const relativePath = path.join(caseId, storedName);
    await Bun.write(absolutePath, bytes);

    const [row] = await dbClient
      .insert(caseAttachments)
      .values({
        caseId,
        uploadedBy: user.id,
        originalName,
        mimeType,
        sizeBytes: bytes.byteLength,
        storagePath: relativePath,
      })
      .returning();
    if (row) created.push(toPublicAttachment(row));
  }

  return created;
}

export async function getCaseAttachmentFile(caseId: string, attachmentId: string, user: User) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const [row] = await dbClient
    .select()
    .from(caseAttachments)
    .where(and(eq(caseAttachments.id, attachmentId), eq(caseAttachments.caseId, caseId)))
    .limit(1);
  if (!row) throw new AppError("ATTACHMENT_NOT_FOUND");

  const absoluteRoot = UPLOAD_ROOT;
  const absolutePath = path.resolve(absoluteRoot, row.storagePath);
  if (!absolutePath.startsWith(absoluteRoot + path.sep)) {
    throw new AppError("ATTACHMENT_NOT_FOUND");
  }

  const file = Bun.file(absolutePath);
  if (!(await file.exists())) throw new AppError("ATTACHMENT_NOT_FOUND");
  return { row: toPublicAttachment(row), file, absolutePath };
}

export async function deleteCaseAttachment(caseId: string, attachmentId: string, user: User) {
  const record = await getCase(caseId, user);
  if (!record) throw new AppError("NOT_FOUND");
  const [row] = await dbClient
    .select()
    .from(caseAttachments)
    .where(and(eq(caseAttachments.id, attachmentId), eq(caseAttachments.caseId, caseId)))
    .limit(1);
  if (!row) throw new AppError("ATTACHMENT_NOT_FOUND");

  const absolutePath = path.resolve(UPLOAD_ROOT, row.storagePath);
  if (!absolutePath.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new AppError("ATTACHMENT_NOT_FOUND");
  }

  await dbClient.delete(caseAttachments).where(and(eq(caseAttachments.id, attachmentId), eq(caseAttachments.caseId, caseId)));
  try {
    await unlink(absolutePath);
  } catch {
    // metadata deleted or file already missing; orphan cleanup can be manual
  }
  return { ok: true as const, id: row.id };
}
