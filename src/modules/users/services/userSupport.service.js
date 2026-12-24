const prisma = require("../../../config/prismaClient");
const { badRequest, notFound } = require("../../../helpers/appError");

/**
 * The ticket owner's side of support: list their tickets, read one with the
 * public conversation (internal admin notes are never returned) and reply.
 * Replies are stored on SupportTicketMessage with userId set (adminId null).
 */

const mapMessage = (m) => ({
  id: m.id,
  message: m.message,
  attachments: m.attachments,
  createdAt: m.createdAt,
  senderType: m.adminId ? "ADMIN" : "USER",
  senderName: m.adminId ? "CollabDen Support" : "You",
});

const listMyTickets = async (userId, query = {}) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
  const where = { userId };
  if (query.status) where.status = String(query.status).toUpperCase();

  const [total, tickets] = await Promise.all([
    prisma.supportTicket.count({ where }),
    prisma.supportTicket.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { updatedAt: "desc" },
      select: { id: true, subject: true, category: true, status: true, createdAt: true, updatedAt: true, resolvedAt: true },
    }),
  ]);
  return { tickets, total, page, limit, totalPages: Math.ceil(total / limit) };
};

const getMyTicket = async (userId, ticketId) => {
  const ticket = await prisma.supportTicket.findFirst({
    where: { id: ticketId, userId },
    include: { messages: { where: { isInternal: false }, orderBy: { createdAt: "asc" } } },
  });
  if (!ticket) throw notFound("Support ticket not found", "TICKET_NOT_FOUND");

  const { messages, assignedAdminId, resolvedByAdminId, ...rest } = ticket;
  return { ...rest, messages: messages.map(mapMessage) };
};

/**
 * Reply on a ticket. Closed tickets can't take replies; replying to a
 * RESOLVED ticket reopens it (status OPEN) so it is seen again.
 */
const replyToMyTicket = async (userId, ticketId, { message }) => {
  const ticket = await prisma.supportTicket.findFirst({ where: { id: ticketId, userId } });
  if (!ticket) throw notFound("Support ticket not found", "TICKET_NOT_FOUND");
  if (ticket.status === "CLOSED") throw badRequest("This ticket is closed. Open a new request instead.", "TICKET_CLOSED");

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.supportTicketMessage.create({
      data: { ticketId, userId, message: message.trim(), isInternal: false },
    });
    await tx.supportTicket.update({
      where: { id: ticketId },
      data: ticket.status === "RESOLVED" ? { status: "OPEN", resolvedAt: null } : { updatedAt: new Date() },
    });
    return row;
  });

  return { message: mapMessage(created), ticketStatus: ticket.status === "RESOLVED" ? "OPEN" : ticket.status };
};

module.exports = { listMyTickets, getMyTicket, replyToMyTicket };
