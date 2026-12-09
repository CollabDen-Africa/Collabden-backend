const prisma = require("../../../config/prismaClient");
const { publicUserSelect } = require("../../../utils/publicProfile");
const { containsInsensitive } = require("../../../helpers/likePattern");

// Requests that are finished (DONE) or turned down (DECLINED) can't take new votes.
const VOTABLE_STATUSES = ["OPEN", "UNDER_REVIEW", "PLANNED", "IN_PROGRESS"];

const httpError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const notFound = () => httpError(404, "Feature request not found.");

const featureRequestInclude = (viewerId) => ({
  user: { select: publicUserSelect },
  // Only the viewer's own vote, to report hasVoted.
  ...(viewerId ? { votes: { where: { userId: viewerId }, select: { id: true } } } : {}),
});

/** API shape: the author under `author`, plus whether the viewer has voted. */
const toFeatureRequestResponse = (row, viewerId) => {
  const { user, votes, ...rest } = row;
  const response = { ...rest, author: user };
  if (viewerId) response.hasVoted = Boolean(votes?.length);
  return response;
};

/**
 * Feature requests everyone can see. `sort` is "top" (most votes) or "new".
 * Pass viewerId to get hasVoted; admins list without one.
 */
const listFeatureRequests = async (viewerId, { sort = "top", status, q, mine, page, limit }) => {
  const where = {};
  if (status?.length) where.status = { in: status };
  if (mine && viewerId) where.userId = viewerId;
  if (q) where.OR = [{ title: containsInsensitive(q) }, { description: containsInsensitive(q) }];

  const orderBy = sort === "new" ? [{ createdAt: "desc" }] : [{ voteCount: "desc" }, { createdAt: "desc" }];

  const [rows, total] = await Promise.all([
    prisma.featureRequest.findMany({
      where,
      include: featureRequestInclude(viewerId),
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.featureRequest.count({ where }),
  ]);

  return {
    featureRequests: rows.map((row) => toFeatureRequestResponse(row, viewerId)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

const getFeatureRequest = async (id, viewerId) => {
  const row = await prisma.featureRequest.findUnique({ where: { id }, include: featureRequestInclude(viewerId) });
  if (!row) throw notFound();
  return toFeatureRequestResponse(row, viewerId);
};

/**
 * Post a feature request. The author's own vote is counted straight away.
 */
const createFeatureRequest = async (userId, { title, description }) => {
  const row = await prisma.featureRequest.create({
    data: {
      userId,
      title,
      description,
      voteCount: 1,
      votes: { create: { userId } },
    },
    include: featureRequestInclude(userId),
  });
  return toFeatureRequestResponse(row, userId);
};

/**
 * Vote for a feature request. Voting twice is a no-op.
 * voteCount only changes when a vote row is actually added.
 */
const voteFeatureRequest = async (id, userId) =>
  prisma.$transaction(async (tx) => {
    const request = await tx.featureRequest.findUnique({ where: { id }, select: { status: true, voteCount: true } });
    if (!request) throw notFound();
    if (!VOTABLE_STATUSES.includes(request.status)) {
      throw httpError(409, `This feature request is ${request.status === "DONE" ? "done" : "declined"} and closed for voting.`);
    }

    const { count } = await tx.featureRequestVote.createMany({
      data: [{ featureRequestId: id, userId }],
      skipDuplicates: true,
    });
    if (count === 0) return { voteCount: request.voteCount, hasVoted: true };

    const updated = await tx.featureRequest.update({
      where: { id },
      data: { voteCount: { increment: 1 } },
      select: { voteCount: true },
    });
    return { voteCount: updated.voteCount, hasVoted: true };
  });

/**
 * Take back a vote. Removing a vote that isn't there is a no-op.
 */
const unvoteFeatureRequest = async (id, userId) =>
  prisma.$transaction(async (tx) => {
    const request = await tx.featureRequest.findUnique({ where: { id }, select: { voteCount: true } });
    if (!request) throw notFound();

    const { count } = await tx.featureRequestVote.deleteMany({ where: { featureRequestId: id, userId } });
    if (count === 0) return { voteCount: request.voteCount, hasVoted: false };

    const updated = await tx.featureRequest.update({
      where: { id },
      data: { voteCount: { decrement: 1 } },
      select: { voteCount: true },
    });
    return { voteCount: updated.voteCount, hasVoted: false };
  });

module.exports = {
  VOTABLE_STATUSES,
  listFeatureRequests,
  getFeatureRequest,
  createFeatureRequest,
  voteFeatureRequest,
  unvoteFeatureRequest,
};
