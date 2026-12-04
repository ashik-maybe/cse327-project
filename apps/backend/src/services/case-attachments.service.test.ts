import { describe, expect, test } from "bun:test";
import { deriveAttachmentMimeType, isAllowedAttachment } from "./case-attachments.service";

describe("deriveAttachmentMimeType", () => {
  test("accepts matching extension and MIME type", () => {
    expect(deriveAttachmentMimeType("photo.jpg", "image/jpeg")).toBe("image/jpeg");
    expect(deriveAttachmentMimeType("photo.jpeg", "image/jpeg")).toBe("image/jpeg");
    expect(deriveAttachmentMimeType("report.pdf", "application/pdf")).toBe("application/pdf");
    expect(deriveAttachmentMimeType("sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });

  test("accepts octet-stream clients and derives the server MIME type", () => {
    expect(deriveAttachmentMimeType("photo.png", "application/octet-stream")).toBe("image/png");
    expect(deriveAttachmentMimeType("notes.txt", "")).toBe("text/plain");
  });

  test("rejects extension/MIME mismatches (stored-XSS vector)", () => {
    expect(deriveAttachmentMimeType("report.pdf", "text/html")).toBeNull();
    expect(deriveAttachmentMimeType("photo.jpg", "image/png")).toBeNull();
    expect(deriveAttachmentMimeType("photo.jpg", "text/html; charset=utf-8")).toBeNull();
  });

  test("rejects non-allowlisted extensions even with an allowed MIME type", () => {
    expect(deriveAttachmentMimeType("evil.html", "image/png")).toBeNull();
    expect(deriveAttachmentMimeType("evil.svg", "image/svg+xml")).toBeNull();
    expect(deriveAttachmentMimeType("noextension", "image/png")).toBeNull();
  });

  test("normalizes MIME case and parameters", () => {
    expect(deriveAttachmentMimeType("data.csv", "Text/CSV; charset=utf-8")).toBe("text/csv");
  });

  test("isAllowedAttachment mirrors deriveAttachmentMimeType", () => {
    expect(isAllowedAttachment("a.pdf", "application/pdf")).toBe(true);
    expect(isAllowedAttachment("a.pdf", "text/html")).toBe(false);
    expect(isAllowedAttachment("a.html", "text/html")).toBe(false);
  });
});
