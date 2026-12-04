import { mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { dbClient } from "../db/client";
import { caseAttachments } from "../db/schema";
import { AppError } from "../utils/errors";
import { getCase } from "./case.service";

type User = { id: string; role: string };

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_CASE = 20;

// Server-side authoritative extension -> MIME map. The MIME type stored for
// an attachment is always derived from this map, never trusted from the
// client upload, so a file cannot be smuggled in under a mismatched
// (e.g. text/html) content type and later served inline.
const EXTENSION_MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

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

/**
 * Returns the server-derived MIME type for an upload, or null when the
 * upload must be rejected. The extension must be allowlisted and, when the
 * client declares a concrete MIME type, it must match the extension's MIME
 * type. `application/octet-stream` (some browsers/clients send this for
 * every file) is accepted and replaced with the derived type.
 */
export function deriveAttachmentMimeType(fileName: string, mimeType: string): string | null {
  const expected = EXTENSION_MIME_TYPES[extFromName(fileName)];
  if (!expected) return null;
  const mime = normalizeMimeType(mimeType);
  if (mime === "application/octet-stream" || mime === expected) return expected;
  return null;
}

export function isAllowedAttachment(fileName: string, mimeType: string): boolean {
  return deriveAttachmentMimeType(fileName, mimeType) !== null;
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

  // Validate every file up front so a bad file later in the batch cannot
  // leave earlier files from the same request persisted.
  const planned = files.map((file) => {
    const originalName = safeName(file.name || "attachment");
    const mimeType = deriveAttachmentMimeType(originalName, file.type || "application/octet-stream");
    if (!mimeType) {
      throw new AppError("ATTACHMENT_INVALID_TYPE");
    }
    if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_ATTACHMENT_BYTES) {
      throw new AppError("ATTACHMENT_TOO_LARGE");
    }
    return { file, originalName, mimeType };
  });

  const caseDir = path.join(UPLOAD_ROOT, caseId);
  await mkdir(caseDir, { recursive: true });

  const created: ReturnType<typeof toPublicAttachment>[] = [];
  const writtenPaths: string[] = [];
  try {
    await dbClient.transaction(async (tx) => {
      // Serialize concurrent batches for the same case: the cap check and
      // the inserts must observe one consistent view, otherwise two
      // parallel requests can both pass the check and exceed the cap.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${caseId}))`);
      const existing = await tx
        .select({ id: caseAttachments.id })
        .from(caseAttachments)
        .where(eq(caseAttachments.caseId, caseId));
      if (existing.length + planned.length > MAX_ATTACHMENTS_PER_CASE) {
        throw new AppError("ATTACHMENT_TOO_MANY");
      }

      for (const { file, originalName, mimeType } of planned) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new AppError("ATTACHMENT_TOO_LARGE");
        }

        const storedName = `${randomUUID()}-${originalName}`;
        const absolutePath = path.join(caseDir, storedName);
        const relativePath = path.join(caseId, storedName);
        await Bun.write(absolutePath, bytes);
        writtenPaths.push(absolutePath);

        const [row] = await tx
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
    });
  } catch (error) {
    // The transaction rolls back the inserts; files are not transactional,
    // so remove every file this request wrote before surfacing the error.
    for (const writtenPath of writtenPaths) {
      await unlink(writtenPath).catch(() => undefined);
    }
    throw error;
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
