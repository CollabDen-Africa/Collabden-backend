const prisma = require("../../../config/prismaClient");
const { createNotification } = require("../../notifications/services/notification.service");
const { containsInsensitive } = require("../../../helpers/likePattern");
const { listFeatureRequests } = require("../../feedback/services/featureRequest.service");

const httpError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const submitterSelect = {
  id: true,
  email: true,
  displayName: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
};

const STATUS_LABELS = {
  OPEN: "open",
  UNDER_REVIEW: "under review",
  PLANNED: "planned",
  IN_PROGRESS: "in progress",
  DONE: "done",
  DECLINED: "declined",
};

/**
 * All feedback, newest first, with who sent it.
 */
const listFeedback = async ({ status, category, q, page, limit }) => {
  const where = {};
  if (status?.length) where.status = { in: status };
  if (category?.length) where.category = { in: category };
  if (q) where.OR = [{ subject: containsInsensitive(q) }, { message: containsInsensitive(q) }];

  const [feedback, total, newCount] = await Promise.all([
    prisma.feedback.findMany({
      where,
      include: { user: { select: submitterSelect } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.feedback.count({ where }),
    prisma.feedback.count({ where: { status: "NEW" } }),
  ]);

  return {
    feedback,
    newCount,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

/**
 * Change a feedback item's status and/or internal note.
 * reviewedAt is set the first time it leaves NEW.
 */
const updateFeedback = async (id, { status, adminNote }) => {
  const existing = await prisma.feedback.findUnique({ where: { id }, select: { status: true, reviewedAt: true } });
  if (!existing) throw httpError(404, "Feedback not found.");

  const data = {};
  if (status !== undefined) data.status = status;
  if (adminNote !== undefined) data.adminNote = adminNote;
  if (status && status !== "NEW" && !existing.reviewedAt) data.reviewedAt = new Date();

  return prisma.feedback.update({
    where: { id },
    data,
    include: { user: { select: submitterSelect } },
  });
};

/**
 * Feature requests for the admin board (same filters as users get).
 */
const listFeatureRequestsForAdmin = (filters) => listFeatureRequests(null, filters);

/**
 * Change a feature request's status and/or its public note. The author is
 * notified when the status changes.
 */
const updateFeatureRequest = async (id, { status, adminNote }) => {
  const existing = await prisma.featureRequest.findUnique({
    where: { id },
    select: { status: true, title: true, userId: true },
  });
  if (!existing) throw httpError(404, "Feature request not found.");

  const data = {};
  if (status !== undefined) data.status = status;
  if (adminNote !== undefined) data.adminNote = adminNote;

  const updated = await prisma.featureRequest.update({ where: { id }, data });

  if (status && status !== existing.status) {
    const note = updated.adminNote ? ` Note from the team: ${updated.adminNote}` : "";
    await createNotification({
      userId: existing.userId,
      title: "Feature Request Update",
      message: `Your feature request "${existing.title}" is now ${STATUS_LABELS[status]}.${note}`,
      type: "FEATURE_REQUEST_STATUS_CHANGED",
      link: "/profile-settings",
    });
  }

  return updated;
};

/**
 * Remove a feature request (spam, duplicates). Its votes go with it.
 */
const deleteFeatureRequest = async (id) => {
  const { count } = await prisma.featureRequest.deleteMany({ where: { id } });
  if (count === 0) throw httpError(404, "Feature request not found.");
};

module.exports = {
  listFeedback,
  updateFeedback,
  listFeatureRequestsForAdmin,
  updateFeatureRequest,
  deleteFeatureRequest,
};
