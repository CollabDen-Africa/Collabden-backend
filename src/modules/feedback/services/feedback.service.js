const prisma = require("../../../config/prismaClient");

// What users see of their own feedback. adminNote is internal to the admins.
const myFeedbackSelect = {
  id: true,
  subject: true,
  message: true,
  rating: true,
  category: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

/**
 * Submit feedback. Private between the user and the admins.
 */
const createFeedback = async (userId, { subject, message, rating, category }) =>
  prisma.feedback.create({
    data: { userId, subject, message, rating, category },
    select: myFeedbackSelect,
  });

/**
 * The user's own feedback, newest first.
 */
const listMyFeedback = async (userId, { page, limit }) => {
  const where = { userId };
  const [feedback, total] = await Promise.all([
    prisma.feedback.findMany({
      where,
      select: myFeedbackSelect,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.feedback.count({ where }),
  ]);

  return {
    feedback,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
};

module.exports = {
  createFeedback,
  listMyFeedback,
};
