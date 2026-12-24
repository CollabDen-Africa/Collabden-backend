const supabase = require("../../../config/supabase");
const { AppError, badRequest } = require("../../../helpers/appError");

const DISPUTE_EVIDENCE_BUCKET = "dispute-evidence";
const MAX_EVIDENCE_BYTES = 20 * 1024 * 1024; // 20 MB per file
const SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour

const ALLOWED_EVIDENCE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "application/zip",
]);

const safeStorageKey = (disputeId, ownerId, originalName) => {
  const safeName = (originalName || "evidence").replace(/[^a-zA-Z0-9._-]/g, "_");
  const nonce = Math.random().toString(36).slice(2, 8);
  return `${disputeId}/${ownerId}/${Date.now()}-${nonce}-${safeName}`;
};

/**
 * Upload one evidence file to private storage. Returns
 * { storagePath, fileName, mimeType, size }.
 */
const uploadEvidenceFile = async (disputeId, ownerId, file) => {
  if (!supabase) throw new AppError(503, "STORAGE_UNAVAILABLE", "File storage is not configured.");
  if (!file || !file.buffer) throw badRequest("No file was uploaded.", "FILE_REQUIRED");
  if (!ALLOWED_EVIDENCE_MIME_TYPES.has(file.mimetype)) {
    throw badRequest(
      "Unsupported file type. Allowed: images, PDFs, Office documents, text, audio, video and zip files.",
      "UNSUPPORTED_TYPE"
    );
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    throw new AppError(413, "FILE_TOO_LARGE", `Evidence files can be at most ${MAX_EVIDENCE_BYTES / 1024 / 1024} MB.`);
  }

  const storagePath = safeStorageKey(disputeId, ownerId, file.originalname);
  const upload = () =>
    supabase.storage
      .from(DISPUTE_EVIDENCE_BUCKET)
      .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

  let { error } = await upload();
  if (error && (error.statusCode === "404" || error.message?.toLowerCase().includes("not found"))) {
    await supabase.storage.createBucket(DISPUTE_EVIDENCE_BUCKET, { public: false });
    ({ error } = await upload());
  }
  if (error) {
    console.error("[Dispute evidence upload] Supabase upload error:", error);
    throw new AppError(502, "UPLOAD_FAILED", "Evidence upload failed. Please try again.");
  }

  return { storagePath, fileName: file.originalname, mimeType: file.mimetype, size: file.size };
};

const isExternalUrl = (value) => typeof value === "string" && /^https?:\/\//i.test(value);

/** A signed URL for a stored evidence file, or null when it can't be signed. */
const signEvidencePath = async (storagePath) => {
  if (!storagePath || !supabase) return null;
  const { data, error } = await supabase.storage
    .from(DISPUTE_EVIDENCE_BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
};

/**
 * One evidence list for a dispute, in the shape the admin and user pages read:
 * { id, type: FILE | LINK, title, description, fileName, mimeType, size,
 *   url (signed file URL or external link), urlExpiresInSeconds,
 *   submittedBy: { kind: USER | ADMIN, id, name, partyRole } | null,
 *   requestId, source: INITIAL | SUBMITTED, createdAt }
 *
 * Combines the evidence attached when the dispute was opened (Dispute.evidence
 * JSON) with DisputeEvidence rows submitted later.
 */
const buildEvidenceList = async (dispute, submitted = []) => {
  const roleOf = (userId) =>
    userId === dispute.reporterId ? "COMPLAINANT" : userId === dispute.reportedUserId ? "RESPONDENT" : null;
  const nameOf = (user) =>
    user ? user.displayName || [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;

  const initial = Array.isArray(dispute.evidence) ? dispute.evidence : [];
  const initialItems = await Promise.all(
    initial.map(async (item, index) => {
      const raw = typeof item === "string" ? { url: item } : item || {};
      const location = raw.url || raw.path || raw.fileUrl || null;
      const external = isExternalUrl(location);
      return {
        id: `initial-${index}`,
        type: external && !raw.mimeType ? "LINK" : "FILE",
        title: raw.title || raw.name || raw.fileName || null,
        description: raw.description || null,
        fileName: raw.name || raw.fileName || null,
        mimeType: raw.mimeType || raw.type || null,
        size: raw.size || null,
        url: external ? location : await signEvidencePath(location),
        urlExpiresInSeconds: external ? null : SIGNED_URL_TTL_SECONDS,
        submittedBy: dispute.reporter
          ? { kind: "USER", id: dispute.reporterId, name: nameOf(dispute.reporter), partyRole: "COMPLAINANT" }
          : null,
        requestId: null,
        source: "INITIAL",
        createdAt: dispute.createdAt,
      };
    })
  );

  const submittedItems = await Promise.all(
    submitted.map(async (e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      description: e.description,
      fileName: e.fileName,
      mimeType: e.mimeType,
      size: e.size,
      url: e.type === "LINK" ? e.url : await signEvidencePath(e.storagePath),
      urlExpiresInSeconds: e.type === "LINK" ? null : SIGNED_URL_TTL_SECONDS,
      submittedBy: e.submittedByUserId
        ? { kind: "USER", id: e.submittedByUserId, name: nameOf(e.submittedByUser), partyRole: roleOf(e.submittedByUserId) }
        : e.submittedByAdminId
          ? { kind: "ADMIN", id: e.submittedByAdminId, name: e.submittedByAdmin?.email || null, partyRole: null }
          : null,
      requestId: e.requestId,
      source: "SUBMITTED",
      createdAt: e.createdAt,
    }))
  );

  return [...initialItems, ...submittedItems];
};

module.exports = {
  DISPUTE_EVIDENCE_BUCKET,
  MAX_EVIDENCE_BYTES,
  uploadEvidenceFile,
  signEvidencePath,
  buildEvidenceList,
};
