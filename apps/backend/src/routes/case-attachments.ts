import { Elysia, t } from "elysia";
import { z } from "zod";
import { authContext } from "../middleware/auth";
import { requireUser } from "../middleware/role";
import { AppError } from "../utils/errors";
import {
  createCaseAttachments,
  deleteCaseAttachment,
  getCaseAttachmentFile,
  listCaseAttachments,
} from "../services/case-attachments.service";

const caseParamsSchema = z.object({ id: z.string().uuid() });
const attachmentParamsSchema = z.object({ id: z.string().uuid(), attachmentId: z.string().uuid() });

function toFileArray(value: unknown): File[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((v): v is File => v instanceof File);
  return value instanceof File ? [value] : [];
}

export const caseAttachmentsRoute = new Elysia({ prefix: "/api/cases/:id/attachments" })
  .use(authContext)
  .get("/", async ({ params, user }) => {
    const current = requireUser(user);
    const { id } = caseParamsSchema.parse(params);
    return listCaseAttachments(id, current);
  })
  .post(
    "/",
    async ({ params, body, user }) => {
      const current = requireUser(user);
      const { id } = caseParamsSchema.parse(params);
      const files = [
        ...toFileArray((body as { files?: unknown }).files),
        ...toFileArray((body as { file?: unknown }).file),
      ];
      if (files.length === 0) throw new AppError("ATTACHMENT_REQUIRED");
      const items = await createCaseAttachments(id, current, files);
      return { items };
    },
    {
      body: t.Object({
        files: t.Optional(t.Any()),
        file: t.Optional(t.Any()),
      }),
    },
  )
  .get("/:attachmentId", async ({ params, user, set }) => {
    const current = requireUser(user);
    const { id, attachmentId } = attachmentParamsSchema.parse(params);
    const { row, file } = await getCaseAttachmentFile(id, attachmentId, current);
    set.headers["content-type"] = row.mimeType || "application/octet-stream";
    set.headers["content-disposition"] = `inline; filename="${row.originalName.replace(/["\\]/g, "")}"`;
    return file;
  })
  .delete("/:attachmentId", async ({ params, user }) => {
    const current = requireUser(user);
    const { id, attachmentId } = attachmentParamsSchema.parse(params);
    return deleteCaseAttachment(id, attachmentId, current);
  });
