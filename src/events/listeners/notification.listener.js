const EVENT_TYPES = require("../eventTypes");
const { createNotification } = require("../../modules/notifications/services/notification.service");
const { shouldSend } = require("../../modules/notifications/services/notificationSetting.service");
const { sendToUser } = require("../../config/websocket");
const prisma = require("../../config/prismaClient");
const { sendEmail } = require("../../utils/sendEmail");
const { getNotificationEmailTemplate } = require("../../utils/emailTemplates");
const { describeDueIn, formatDeadlineDate } = require("../../helpers/projectDeadline");

const getUserForNotification = (userId) => prisma.userProfile.findUnique({
  where: { id: userId },
  select: { email: true, displayName: true, legalName: true, firstName: true, lastName: true },
});

const getUserName = (user) => user?.displayName || user?.legalName ||
  [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "A collaborator";

const sendInvitationEmail = async ({ recipientId, subject, heading, message, link, actionLabel }) => {
  if (!(await shouldSend(recipientId, "email"))) return;

  const recipient = await getUserForNotification(recipientId);
  if (!recipient?.email) return;

  const getAppFrontendUrl = () => {
    if (process.env.NODE_ENV === "production") {
      const prodUrl =
        process.env.PROD_FRONTEND_URL ||
        (process.env.FRONTEND_URL && !process.env.FRONTEND_URL.includes("localhost") ? process.env.FRONTEND_URL : null) ||
        process.env.NEXT_APP_URL ||
        "https://collabden.com";
      return prodUrl.replace(/\/$/, "");
    }
    return (process.env.FRONTEND_URL || process.env.NEXT_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  };
  const appUrl = getAppFrontendUrl();
  const invitationUrl = `${appUrl}${link.startsWith("/") ? link : `/${link}`}`;
  const emailTemplate = getNotificationEmailTemplate({
    heading,
    message,
    actionLabel,
    actionUrl: invitationUrl,
  });

  try {
    await sendEmail({
      to: recipient.email,
      subject,
      text: emailTemplate.text,
      html: emailTemplate.html,
    });
  } catch (error) {
    // Email failures must not prevent the persisted in-app notification.
    console.error(`[Invitation Email Error] Failed to email user ${recipientId}:`, error.message);
  }
};

/**
 * Register all notification-related event listeners on the Redis subscriber.
 * @param {import("ioredis").Redis} subscriberClient
 */
const registerNotificationListeners = (subscriberClient) => {
  // Subscribe to notification-related channels
  subscriberClient.subscribe(
    EVENT_TYPES.PROJECT_CREATED,
    EVENT_TYPES.PROJECT_DELETED,
    EVENT_TYPES.COLLABORATOR_INVITED,
    EVENT_TYPES.COLLABORATOR_INVITE_ACCEPTED,
    EVENT_TYPES.COLLABORATOR_INVITE_DECLINED,
    EVENT_TYPES.MESSAGE_REQUEST_SENT,
    EVENT_TYPES.MESSAGE_REQUEST_ACCEPTED,
    EVENT_TYPES.MESSAGE_SENT,
    EVENT_TYPES.PROJECT_MESSAGE_SENT,
    EVENT_TYPES.TASK_ASSIGNED,
    EVENT_TYPES.TASK_STATUS_CHANGED,
    EVENT_TYPES.TASK_COMMENT_ADDED,
    EVENT_TYPES.CONNECTION_REQUEST_SENT,
    EVENT_TYPES.CONNECTION_REQUEST_ACCEPTED,
    EVENT_TYPES.AVAILABILITY_STATUS_UPDATED,
    EVENT_TYPES.PROJECT_APPLICATION_SUBMITTED,
    EVENT_TYPES.PROJECT_APPLICATION_STATUS_CHANGED,
    EVENT_TYPES.USER_MODERATED,
    EVENT_TYPES.AGREEMENT_UPLOADED,
    EVENT_TYPES.AGREEMENT_PENDING_SIGNATURE,
    EVENT_TYPES.AGREEMENT_SIGNED,
    EVENT_TYPES.AGREEMENT_CANCELLATION_REQUESTED,
    EVENT_TYPES.AGREEMENT_CANCELLATION_DECLINED,
    EVENT_TYPES.AGREEMENT_CANCELLED,
    EVENT_TYPES.ROYALTY_TERMS_UPDATED,
    EVENT_TYPES.ROYALTY_TERMS_RESPONDED,
    EVENT_TYPES.ENDORSEMENT_RECEIVED,
    EVENT_TYPES.PROJECT_COMPLETED,
    EVENT_TYPES.PROJECT_DEADLINE_APPROACHING,
    EVENT_TYPES.PROJECT_DEADLINE_PASSED,
    EVENT_TYPES.PROJECT_DEADLINE_CHANGED,
    (err) => {
      if (err) {
        console.error("[Subscriber] Failed to subscribe:", err.message);
      }
    }
  );

  subscriberClient.on("message", async (channel, message) => {
    try {
      const payload = JSON.parse(message);

      switch (channel) {
        case EVENT_TYPES.PROJECT_CREATED:
          await handleProjectCreated(payload);
          break;

        case EVENT_TYPES.PROJECT_DELETED:
          await handleProjectDeleted(payload);
          break;

        case EVENT_TYPES.COLLABORATOR_INVITED:
          await handleCollaboratorInvited(payload);
          break;

        case EVENT_TYPES.COLLABORATOR_INVITE_ACCEPTED:
          await handleCollaboratorInviteAccepted(payload);
          break;

        case EVENT_TYPES.COLLABORATOR_INVITE_DECLINED:
          await handleCollaboratorInviteDeclined(payload);
          break;

        case EVENT_TYPES.MESSAGE_REQUEST_SENT:
          await handleMessageRequestSent(payload);
          break;

        case EVENT_TYPES.MESSAGE_REQUEST_ACCEPTED:
          await handleMessageRequestAccepted(payload);
          break;

        case EVENT_TYPES.MESSAGE_SENT:
          await handleMessageSent(payload);
          break;

        case EVENT_TYPES.PROJECT_MESSAGE_SENT:
          await handleProjectMessageSent(payload);
          break;

        case EVENT_TYPES.TASK_ASSIGNED:
          await handleTaskAssigned(payload);
          break;

        case EVENT_TYPES.TASK_STATUS_CHANGED:
          await handleTaskStatusChanged(payload);
          break;

        case EVENT_TYPES.TASK_COMMENT_ADDED:
          await handleTaskCommentAdded(payload);
          break;

        case EVENT_TYPES.CONNECTION_REQUEST_SENT:
          await handleConnectionRequestSent(payload);
          break;

        case EVENT_TYPES.CONNECTION_REQUEST_ACCEPTED:
          await handleConnectionRequestAccepted(payload);
          break;

        case EVENT_TYPES.AVAILABILITY_STATUS_UPDATED:
          await handleAvailabilityStatusUpdated(payload);
          break;

        case EVENT_TYPES.PROJECT_APPLICATION_SUBMITTED:
          await handleProjectApplicationSubmitted(payload);
          break;

        case EVENT_TYPES.PROJECT_APPLICATION_STATUS_CHANGED:
          await handleProjectApplicationStatusChanged(payload);
          break;

        case EVENT_TYPES.USER_MODERATED:
          await handleUserModerated(payload);
          break;

        case EVENT_TYPES.AGREEMENT_UPLOADED:
          await handleAgreementUploaded(payload);
          break;

        case EVENT_TYPES.AGREEMENT_PENDING_SIGNATURE:
          await handleAgreementPendingSignature(payload);
          break;

        case EVENT_TYPES.AGREEMENT_SIGNED:
          await handleAgreementSigned(payload);
          break;

        case EVENT_TYPES.AGREEMENT_CANCELLATION_REQUESTED:
          await handleAgreementCancellationRequested(payload);
          break;

        case EVENT_TYPES.AGREEMENT_CANCELLATION_DECLINED:
          await handleAgreementCancellationDeclined(payload);
          break;

        case EVENT_TYPES.AGREEMENT_CANCELLED:
          await handleAgreementCancelled(payload);
          break;

        case EVENT_TYPES.ROYALTY_TERMS_UPDATED:
          await handleRoyaltyTermsUpdated(payload);
          break;

        case EVENT_TYPES.ROYALTY_TERMS_RESPONDED:
          await handleRoyaltyTermsResponded(payload);
          break;

        case EVENT_TYPES.ENDORSEMENT_RECEIVED:
          await handleEndorsementReceived(payload);
          break;

        case EVENT_TYPES.PROJECT_COMPLETED:
          await handleProjectCompleted(payload);
          break;

        case EVENT_TYPES.PROJECT_DEADLINE_APPROACHING:
          await handleProjectDeadlineApproaching(payload);
          break;

        case EVENT_TYPES.PROJECT_DEADLINE_PASSED:
          await handleProjectDeadlinePassed(payload);
          break;

        case EVENT_TYPES.PROJECT_DEADLINE_CHANGED:
          await handleProjectDeadlineChanged(payload);
          break;

        default:
          console.log(`[Listener] Unhandled channel: ${channel}`);
      }
    } catch (error) {
      console.error(`[Listener Error] ${channel}:`, error.message);
    }
  });
};

/**
 * Handle PROJECT_CREATED event:
 * - Create a notification in the database
 * - Push real-time notification via WebSocket
 */
const handleProjectCreated = async ({ project, userId }) => {
  console.log(`[Listener] Processing PROJECT_CREATED for user ${userId}`);

  const canSendInApp = await shouldSend(userId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${userId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId,
    title: "Project Created",
    message: `Your project "${project.name}" has been created successfully.`,
    type: "PROJECT_CREATED",
    link: `/projects/${project.id}`,
  });

  // Push real-time notification to the user
  sendToUser(userId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle COLLABORATOR_INVITED event:
 * - Create a notification for the invited user
 * - Push real-time notification via WebSocket
 */
const handleCollaboratorInvited = async ({ projectId, projectName, collaboratorId }) => {
  console.log(`[Listener] Processing COLLABORATOR_INVITED for user ${collaboratorId}`);

  const canSendInApp = await shouldSend(collaboratorId, "inApp");
  if (canSendInApp) {
    const notification = await createNotification({
      userId: collaboratorId,
      title: "New Project Invitation",
      message: `You have been invited to collaborate on "${projectName}".`,
      type: "INVITE",
      link: `/projects/${projectId}`,
    });

    sendToUser(collaboratorId, {
      type: "NOTIFICATION",
      data: notification,
    });
  } else {
    console.log(`[Listener] Skipping in-app notification for user ${collaboratorId} (settings disabled)`);
  }

  await sendInvitationEmail({
    recipientId: collaboratorId,
    subject: "You've been invited to collaborate on CollabDen",
    heading: "New project invitation",
    message: `You've been invited to collaborate on "${projectName}".`,
    link: `/projects/${projectId}`,
  });
};

/**
 * Handle COLLABORATOR_INVITE_ACCEPTED event:
 * - Notify project owner that someone accepted their invite
 */
const handleCollaboratorInviteAccepted = async ({ projectId, projectName, ownerId, collaboratorId }) => {
  console.log(`[Listener] Processing COLLABORATOR_INVITE_ACCEPTED for project owner ${ownerId}`);

  const canSendInApp = await shouldSend(ownerId, "inApp");
  if (!canSendInApp) return;

  const collaborator = await prisma.user.findUnique({
    where: { id: collaboratorId },
    select: { displayName: true, legalName: true },
  });

  const collaboratorName = collaborator?.displayName || collaborator?.legalName || "A user";

  const notification = await createNotification({
    userId: ownerId,
    title: "Invitation Accepted",
    message: `${collaboratorName} has accepted your invitation to join "${projectName}".`,
    type: "INVITE",
    link: `/projects/${projectId}`,
  });

  sendToUser(ownerId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle COLLABORATOR_INVITE_DECLINED event:
 * - Notify project owner that someone declined their invite
 */
const handleCollaboratorInviteDeclined = async ({ projectId, projectName, ownerId, collaboratorId }) => {
  console.log(`[Listener] Processing COLLABORATOR_INVITE_DECLINED for project owner ${ownerId}`);

  const canSendInApp = await shouldSend(ownerId, "inApp");
  if (!canSendInApp) return;

  const collaborator = await prisma.user.findUnique({
    where: { id: collaboratorId },
    select: { displayName: true, legalName: true },
  });

  const collaboratorName = collaborator?.displayName || collaborator?.legalName || "A user";

  const notification = await createNotification({
    userId: ownerId,
    title: "Invitation Declined",
    message: `${collaboratorName} declined your invitation to join "${projectName}".`,
    type: "INVITE",
    link: `/projects/${projectId}`,
  });

  sendToUser(ownerId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle MESSAGE_REQUEST_SENT event:
 * - Create a notification for the receiver
 * - Push real-time updates via WebSocket
 */
const handleMessageRequestSent = async ({ request, senderName }) => {
  console.log(`[Listener] Processing MESSAGE_REQUEST_SENT for user ${request.receiverId}`);

  // Send the actual request object for real-time inbox updates (always send this)
  sendToUser(request.receiverId, {
    type: "MESSAGE_REQUEST_RECEIVED",
    data: request,
  });

  const canSendInApp = await shouldSend(request.receiverId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${request.receiverId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId: request.receiverId,
    title: "New Message Request",
    message: `You have a new message request from ${senderName || "another user"}.`,
    type: "MESSAGE",
    link: `/messages/requests`,
  });

  // Send notification to the user
  sendToUser(request.receiverId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle MESSAGE_REQUEST_ACCEPTED event:
 * - Create a notification for the sender
 * - Push real-time updates via WebSocket
 */
const handleMessageRequestAccepted = async ({ request, receiverName }) => {
  console.log(`[Listener] Processing MESSAGE_REQUEST_ACCEPTED for user ${request.senderId}`);

  // Send event for real-time chat activation (always send this)
  sendToUser(request.senderId, {
    type: "MESSAGE_REQUEST_ACCEPTED",
    data: request,
  });

  const canSendInApp = await shouldSend(request.senderId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${request.senderId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId: request.senderId,
    title: "Message Request Accepted",
    message: `${receiverName || "A user"} accepted your message request.`,
    type: "MESSAGE",
    link: `/messages/chat/${request.chatId}`,
  });

  // Send notification to the sender
  sendToUser(request.senderId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle MESSAGE_SENT event:
 * - Push real-time direct message via WebSocket to the receiver
 * - Create a database notification for the receiver
 */
const handleMessageSent = async ({ message, recipientId, senderName }) => {
  console.log(`[Listener] Processing MESSAGE_SENT for user ${recipientId}`);

  // Send the message payload directly for active chat updates (always send this)
  sendToUser(recipientId, {
    type: "DIRECT_MESSAGE",
    data: message,
  });

  const canSendInApp = await shouldSend(recipientId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${recipientId} (settings disabled)`);
    return;
  }

  // Create a database notification
  const notification = await createNotification({
    userId: recipientId,
    title: "New Direct Message",
    message: `You received a message from ${senderName || "a collaborator"}.`,
    type: "MESSAGE",
    link: `/messages/chat/${message.chatId}`,
  });

  // Send real-time notification alert
  sendToUser(recipientId, {
    type: "NOTIFICATION",
    data: notification,
  });
};


const handleProjectMessageSent = async ({
  message,
  projectId,
  projectName,
  senderName,
  recipientIds,
}) => {
  console.log(
    `[Listener] Processing PROJECT_MESSAGE_SENT for project ${projectId}`
  );

  const recipients = Array.isArray(recipientIds) ? recipientIds : [];
  const preview =
    message?.messageType === "VOICE"
      ? "sent a voice note"
      : message?.content
        ? `: ${message.content.slice(0, 80)}`
        : "shared an attachment";

  for (const recipientId of recipients) {
    sendToUser(recipientId, {
      type: "PROJECT_MESSAGE",
      data: { projectId, message },
    });

    const canSendInApp = await shouldSend(recipientId, "inApp");
    if (!canSendInApp) continue;

    const notification = await createNotification({
      userId: recipientId,
      title: `New message in ${projectName || "a project"}`,
      message:
        `${senderName || "A collaborator"} ${preview.startsWith(":") ? preview : preview}`.trim(),
      type: "PROJECT_MESSAGE",
      link: `/projects/${projectId}`,
    });

    sendToUser(recipientId, {
      type: "NOTIFICATION",
      data: notification,
    });
  }
};

const fanOutTaskNotification = async ({
  recipientIds,
  title,
  message,
  link,
  type,
  wsType,
  wsData,
}) => {
  const recipients = Array.isArray(recipientIds) ? recipientIds : [];
  for (const recipientId of recipients) {
    if (wsType) {
      sendToUser(recipientId, { type: wsType, data: wsData });
    }
    const canSendInApp = await shouldSend(recipientId, "inApp");
    if (!canSendInApp) continue;

    const notification = await createNotification({
      userId: recipientId,
      title,
      message,
      type,
      link,
    });
    sendToUser(recipientId, { type: "NOTIFICATION", data: notification });
  }
};

const handleTaskAssigned = async ({
  projectId,
  projectName,
  taskId,
  taskTitle,
  actorName,
  assigneeIds,
}) => {
  await fanOutTaskNotification({
    recipientIds: assigneeIds,
    title: "You were assigned a task",
    message: `${actorName || "A collaborator"} assigned "${taskTitle}" to you in "${projectName || "a project"}".`,
    type: "TASK_ASSIGNED",
    link: `/projects/${projectId}/tasks/${taskId}`,
    wsType: "TASK_ASSIGNED",
    wsData: { projectId, taskId },
  });
};

const handleTaskStatusChanged = async ({
  projectId,
  projectName,
  taskId,
  taskTitle,
  from,
  to,
  recipientIds,
}) => {
  const niceStatus = (s) => (s || "").replace("_", " ").toLowerCase();
  await fanOutTaskNotification({
    recipientIds,
    title: "Task status updated",
    message: `"${taskTitle}" moved from ${niceStatus(from)} to ${niceStatus(to)} in "${projectName || "a project"}".`,
    type: "TASK_STATUS_CHANGED",
    link: `/projects/${projectId}/tasks/${taskId}`,
    wsType: "TASK_STATUS_CHANGED",
    wsData: { projectId, taskId, from, to },
  });
};

const handleTaskCommentAdded = async ({
  projectId,
  projectName,
  taskId,
  taskTitle,
  authorName,
  recipientIds,
}) => {
  await fanOutTaskNotification({
    recipientIds,
    title: "New task comment",
    message: `${authorName || "A collaborator"} commented on "${taskTitle}" in "${projectName || "a project"}".`,
    type: "TASK_COMMENT_ADDED",
    link: `/projects/${projectId}/tasks/${taskId}`,
    wsType: "TASK_COMMENT_ADDED",
    wsData: { projectId, taskId },
  });
};

/**
 * Handle CONNECTION_REQUEST_SENT event:
 * - Create a notification for the receiver
 * - Push real-time notification via WebSocket
 */
const handleConnectionRequestSent = async ({ senderId, receiverId, connectionId }) => {
  console.log(`[Listener] Processing CONNECTION_REQUEST_SENT for user ${receiverId}`);

  // Fetch sender profile details to display their name
  const sender = await getUserForNotification(senderId);
  const senderName = getUserName(sender);

  const canSendInApp = await shouldSend(receiverId, "inApp");
  if (canSendInApp) {
    const notification = await createNotification({
      userId: receiverId,
      title: "New Connection Request",
      message: `${senderName} sent you a connection request.`,
      type: "CONNECTION_REQUEST",
      link: "/workspace",
    });

    sendToUser(receiverId, {
      type: "NOTIFICATION",
      data: notification,
    });
  } else {
    console.log(`[Listener] Skipping in-app notification for user ${receiverId} (settings disabled)`);
  }

  await sendInvitationEmail({
    recipientId: receiverId,
    subject: "You have a new connection request on CollabDen",
    heading: "New connection request",
    message: `${senderName} sent you a connection request.`,
    link: "/workspace",
    actionLabel: "View connection request",
  });
};

/**
 * Handle CONNECTION_REQUEST_ACCEPTED event:
 * - Create a notification for the sender
 * - Push real-time notification via WebSocket
 */
const handleConnectionRequestAccepted = async ({ senderId, receiverId, connectionId }) => {
  console.log(`[Listener] Processing CONNECTION_REQUEST_ACCEPTED for user ${senderId}`);

  // Fetch receiver profile details (who accepted) to display their name
  const receiver = await prisma.userProfile.findUnique({
    where: { id: receiverId },
    select: { displayName: true, firstName: true, lastName: true },
  });
  const receiverName = receiver ? (receiver.displayName || `${receiver.firstName} ${receiver.lastName}`) : "A collaborator";

  const canSendInApp = await shouldSend(senderId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${senderId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId: senderId,
    title: "Connection Request Accepted",
    message: `${receiverName} accepted your connection request.`,
    type: "CONNECTION_REQUEST",
    link: `/profile/${receiverId}`,
  });

  // Push real-time notification to the sender
  sendToUser(senderId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle AVAILABILITY_STATUS_UPDATED event:
 * - Create a notification for the user themselves
 * - Push real-time notification via WebSocket
 */
const handleAvailabilityStatusUpdated = async ({ userId, openToCollaborate }) => {
  console.log(`[Listener] Processing AVAILABILITY_STATUS_UPDATED for user ${userId}`);

  const canSendInApp = await shouldSend(userId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${userId} (settings disabled)`);
    return;
  }

  const statusText = openToCollaborate ? "Open to Collaborate" : "Not Open to Collaborate";
  const notification = await createNotification({
    userId,
    title: "Availability Status Updated",
    message: `Your availability status is now set to "${statusText}".`,
    type: "STATUS_UPDATE",
    link: `/profile/settings`,
  });

  // Push real-time notification to the user
  sendToUser(userId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle PROJECT_APPLICATION_SUBMITTED event:
 * - Send notification to Project Owner
 * - Push real-time notification via WebSocket
 */
const handleProjectApplicationSubmitted = async ({ applicationId, projectId, projectName, ownerId, applicantName }) => {
  console.log(`[Listener] Processing PROJECT_APPLICATION_SUBMITTED for project ${projectId} owner ${ownerId}`);

  const canSendInApp = await shouldSend(ownerId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for owner ${ownerId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId: ownerId,
    title: "New Project Application",
    message: `${applicantName} has applied to join your project "${projectName}".`,
    type: "APPLICATION_SUBMITTED",
    link: `/projects/${projectId}/applications`,
  });

  // Push real-time notification to the project owner
  sendToUser(ownerId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle PROJECT_APPLICATION_STATUS_CHANGED event:
 * - Send notification to Applicant
 * - Push real-time notification via WebSocket
 */
const handleProjectApplicationStatusChanged = async ({ applicationId, projectId, projectName, applicantId, status }) => {
  console.log(`[Listener] Processing PROJECT_APPLICATION_STATUS_CHANGED for applicant ${applicantId} status ${status}`);

  const canSendInApp = await shouldSend(applicantId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for applicant ${applicantId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId: applicantId,
    title: "Project Application Update",
    message: `Your application to join "${projectName}" has been ${status.toLowerCase()}.`,
    type: "APPLICATION_STATUS_CHANGED",
    link: status === "ACCEPTED" ? `/projects/${projectId}` : `/projects/applications`,
  });

  // Push real-time notification to the applicant
  sendToUser(applicantId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle USER_MODERATED event:
 * - Send notification to user about moderation status change
 * - Push real-time notification via WebSocket
 */
const handleUserModerated = async ({ userId, action, reason }) => {
  console.log(`[Listener] Processing USER_MODERATED for user ${userId}`);

  const canSendInApp = await shouldSend(userId, "inApp");
  if (!canSendInApp) {
    console.log(`[Listener] Skipping in-app notification for user ${userId} (settings disabled)`);
    return;
  }

  const notification = await createNotification({
    userId,
    title: `Account Moderation Update`,
    message: `Your account status has been updated to "${action}". Reason: ${reason}`,
    type: "ACCOUNT_MODERATED",
    link: `/settings/profile`,
  });

  // Push real-time notification to the user
  sendToUser(userId, {
    type: "NOTIFICATION",
    data: notification,
  });
};

/**
 * Handle PROJECT_DELETED event:
 * - Send confirmation notification to the project owner
 * - Send notification to all active collaborators that the project has been deleted
 * - Push real-time notification via WebSocket
 */
const handleProjectDeleted = async ({ projectId, projectName, userId }) => {
  console.log(`[Listener] Processing PROJECT_DELETED for project ${projectId}`);

  // 1. Notify the owner
  const canSendOwnerInApp = await shouldSend(userId, "inApp");
  if (canSendOwnerInApp) {
    const ownerNotification = await createNotification({
      userId,
      title: "Project Deleted",
      message: `Your project "${projectName}" has been successfully deleted.`,
      type: "SYSTEM",
      link: "/projects",
    });

    sendToUser(userId, {
      type: "NOTIFICATION",
      data: ownerNotification,
    });
  }

  // 2. Fetch and notify all active collaborators
  try {
    const collaborators = await prisma.projectCollaborator.findMany({
      where: {
        projectId,
        isActive: true,
        userId: { not: userId },
      },
      select: { userId: true },
    });

    for (const collab of collaborators) {
      const canSendInApp = await shouldSend(collab.userId, "inApp");
      if (!canSendInApp) continue;

      const notification = await createNotification({
        userId: collab.userId,
        title: "Project Deleted",
        message: `The project "${projectName}" you were collaborating on has been deleted by its owner.`,
        type: "SYSTEM",
        link: "/projects",
      });

      sendToUser(collab.userId, {
        type: "NOTIFICATION",
        data: notification,
      });
    }
  } catch (err) {
    console.error(`[Listener Error] Failed to notify collaborators on PROJECT_DELETED for ${projectId}:`, err.message);
  }
};

// Shared helper: fan out an in-app notification + WebSocket push to all active collaborators
// and the project owner on a project.
const fanOutProjectNotification = async ({ projectId, excludeUserId, title, message, type, link }) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ownerId: true,
      collaborators: {
        where: { isActive: true },
        select: { userId: true },
      },
    },
  });

  if (!project) return;

  const recipientIds = new Set(project.collaborators.map(c => c.userId));
  recipientIds.add(project.ownerId);
  if (excludeUserId) recipientIds.delete(excludeUserId);

  for (const recipientId of recipientIds) {
    const canSendInApp = await shouldSend(recipientId, "inApp");
    if (!canSendInApp) continue;

    const notification = await createNotification({ userId: recipientId, title, message, type, link });
    sendToUser(recipientId, { type: "NOTIFICATION", data: notification });
  }
};

/**
 * FR108: Handle AGREEMENT_UPLOADED event —
 * notify all project collaborators that a new agreement has been added.
 */
const handleAgreementUploaded = async ({ projectId, projectName, agreementId, agreementTitle, uploaderId }) => {
  console.log(`[Listener] Processing AGREEMENT_UPLOADED for project ${projectId}`);

  await fanOutProjectNotification({
    projectId,
    excludeUserId: uploaderId,
    title: "New Agreement Added",
    message: `A new legal agreement "${agreementTitle || 'Untitled'}" has been added to "${projectName || 'your project'}".`,
    type: "AGREEMENT_UPLOADED",
    link: `/projects/${projectId}/agreements`,
  });
};

/**
 * FR108: Handle AGREEMENT_PENDING_SIGNATURE event —
 * notify all collaborators that an agreement is ready for their signature.
 */
const handleAgreementPendingSignature = async ({ projectId, projectName, agreementId, agreementTitle }) => {
  console.log(`[Listener] Processing AGREEMENT_PENDING_SIGNATURE for project ${projectId}`);

  await fanOutProjectNotification({
    projectId,
    title: "Agreement Awaiting Signature",
    message: `The agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}" is now pending your signature.`,
    type: "AGREEMENT_PENDING_SIGNATURE",
    link: `/projects/${projectId}/agreements/${agreementId}`,
  });
};

/**
 * FR108: Handle AGREEMENT_SIGNED event —
 * notify all collaborators that the agreement has been fully signed.
 */
const handleAgreementSigned = async ({ projectId, projectName, agreementId, agreementTitle, signerName }) => {
  console.log(`[Listener] Processing AGREEMENT_SIGNED for project ${projectId}`);

  await fanOutProjectNotification({
    projectId,
    title: "Agreement Signed",
    message: `${signerName || 'A collaborator'} has signed the agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}".`,
    type: "AGREEMENT_SIGNED",
    link: `/projects/${projectId}/agreements/${agreementId}`,
  });
};

// Shared helper: in-app notification + WebSocket push to a specific set of users.
const notifyUsers = async ({ recipientIds = [], title, message, type, link }) => {
  for (const recipientId of new Set(recipientIds)) {
    const canSendInApp = await shouldSend(recipientId, "inApp");
    if (!canSendInApp) continue;

    const notification = await createNotification({ userId: recipientId, title, message, type, link });
    sendToUser(recipientId, { type: "NOTIFICATION", data: notification });
  }
};

/**
 * Handle AGREEMENT_CANCELLATION_REQUESTED event —
 * ask every party who has not yet consented to approve or decline the cancellation.
 */
const handleAgreementCancellationRequested = async ({ projectId, projectName, agreementId, agreementTitle, requesterId, reason, recipientIds }) => {
  console.log(`[Listener] Processing AGREEMENT_CANCELLATION_REQUESTED for agreement ${agreementId}`);

  const requesterName = getUserName(await getUserForNotification(requesterId));
  const message = `${requesterName} has requested to cancel the agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}".${reason ? ` Reason: ${reason}` : ''} Your consent is required.`;
  const link = `/projects/${projectId}/agreements/${agreementId}`;

  await notifyUsers({
    recipientIds,
    title: "Agreement Cancellation Requested",
    message,
    type: "AGREEMENT_CANCELLATION_REQUESTED",
    link,
  });

  for (const recipientId of new Set(recipientIds)) {
    await sendInvitationEmail({
      recipientId,
      subject: "Agreement cancellation requested on CollabDen",
      heading: "Your consent is needed",
      message,
      link,
      actionLabel: "Review request",
    });
  }
};

/**
 * Handle AGREEMENT_CANCELLATION_DECLINED event —
 * tell the other parties the request was declined or withdrawn.
 */
const handleAgreementCancellationDeclined = async ({ projectId, projectName, agreementId, agreementTitle, withdrawn, recipientIds }) => {
  console.log(`[Listener] Processing AGREEMENT_CANCELLATION_DECLINED for agreement ${agreementId}`);

  await notifyUsers({
    recipientIds,
    title: withdrawn ? "Agreement Cancellation Withdrawn" : "Agreement Cancellation Declined",
    message: withdrawn
      ? `The request to cancel the agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}" was withdrawn.`
      : `A party declined to cancel the agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}". The agreement remains in force.`,
    type: "AGREEMENT_CANCELLATION_DECLINED",
    link: `/projects/${projectId}/agreements/${agreementId}`,
  });
};

/**
 * Handle AGREEMENT_CANCELLED event —
 * tell every party the agreement is now cancelled.
 */
const handleAgreementCancelled = async ({ projectId, projectName, agreementId, agreementTitle, recipientIds }) => {
  console.log(`[Listener] Processing AGREEMENT_CANCELLED for agreement ${agreementId}`);

  await notifyUsers({
    recipientIds,
    title: "Agreement Cancelled",
    message: `All parties agreed to cancel the agreement "${agreementTitle || 'Untitled'}" in "${projectName || 'your project'}".`,
    type: "AGREEMENT_CANCELLED",
    link: `/projects/${projectId}/agreements`,
  });
};

/**
 * Handle ROYALTY_TERMS_UPDATED event —
 * ask collaborators whose split was set or changed to review and accept it.
 */
const handleRoyaltyTermsUpdated = async ({ projectId, projectName, recipientIds }) => {
  console.log(`[Listener] Processing ROYALTY_TERMS_UPDATED for project ${projectId}`);

  await notifyUsers({
    recipientIds,
    title: "Royalty Terms Updated",
    message: `Your royalty share in "${projectName || 'your project'}" has been set or changed. Review and accept it before signing the project agreement.`,
    type: "ROYALTY_TERMS_UPDATED",
    link: `/projects/${projectId}/royalties`,
  });
};

/**
 * Handle ROYALTY_TERMS_RESPONDED event —
 * tell the project owner a collaborator accepted or rejected their split.
 */
const handleRoyaltyTermsResponded = async ({ projectId, projectName, ownerId, responderId, decision, royaltyShare, comment }) => {
  console.log(`[Listener] Processing ROYALTY_TERMS_RESPONDED for project ${projectId}`);

  const responderName = getUserName(await getUserForNotification(responderId));
  const verb = decision === "ACCEPTED" ? "accepted" : "rejected";

  await notifyUsers({
    recipientIds: [ownerId],
    title: decision === "ACCEPTED" ? "Royalty Terms Accepted" : "Royalty Terms Rejected",
    message: `${responderName} ${verb} their ${royaltyShare}% royalty share in "${projectName || 'your project'}".${comment ? ` Comment: ${comment}` : ''}`,
    type: "ROYALTY_TERMS_RESPONDED",
    link: `/projects/${projectId}/royalties`,
  });
};

/**
 * Handle ENDORSEMENT_RECEIVED event —
 * tell the recipient someone endorsed a skill or left a testimonial.
 */
const handleEndorsementReceived = async ({ type, skill, endorserId, recipientId, projectName }) => {
  console.log(`[Listener] Processing ENDORSEMENT_RECEIVED for user ${recipientId}`);

  const endorserName = getUserName(await getUserForNotification(endorserId));
  const isSkill = type === "SKILL";

  await notifyUsers({
    recipientIds: [recipientId],
    title: isSkill ? "New Skill Endorsement" : "New Testimonial",
    message: isSkill
      ? `${endorserName} endorsed you for ${skill} on "${projectName || 'a project'}".`
      : `${endorserName} left you a testimonial for "${projectName || 'a project'}".`,
    type: "ENDORSEMENT_RECEIVED",
    link: `/profile/${recipientId}`,
  });
};

/**
 * Handle PROJECT_COMPLETED event —
 * tell every active collaborator the owner has marked the project as completed.
 */
const handleProjectCompleted = async ({ projectId, projectName, ownerId, recipientIds }) => {
  console.log(`[Listener] Processing PROJECT_COMPLETED for project ${projectId}`);

  const ownerName = getUserName(await getUserForNotification(ownerId));

  await notifyUsers({
    recipientIds,
    title: "Project Completed",
    message: `${ownerName} marked "${projectName || 'your project'}" as completed.`,
    type: "PROJECT_COMPLETED",
    link: `/projects/${projectId}`,
  });
};

/**
 * Handle PROJECT_DEADLINE_APPROACHING event —
 * remind the owner and active collaborators that the deadline is close.
 */
const handleProjectDeadlineApproaching = async ({ projectId, projectName, ownerId, collaboratorIds = [], endDate, daysLeft }) => {
  console.log(`[Listener] Processing PROJECT_DEADLINE_APPROACHING for project ${projectId}`);

  await notifyUsers({
    recipientIds: [ownerId, ...collaboratorIds],
    title: "Deadline Approaching",
    message: `"${projectName || 'Your project'}" is due ${describeDueIn(daysLeft)} (${formatDeadlineDate(endDate)}).`,
    type: "PROJECT_DEADLINE_APPROACHING",
    link: `/projects/${projectId}`,
  });
};

/**
 * Handle PROJECT_DEADLINE_PASSED event —
 * prompt the owner to extend the deadline or complete the project, and let
 * active collaborators know the deadline has passed.
 */
const handleProjectDeadlinePassed = async ({ projectId, projectName, ownerId, collaboratorIds = [], endDate }) => {
  console.log(`[Listener] Processing PROJECT_DEADLINE_PASSED for project ${projectId}`);

  const name = projectName || "Your project";
  const date = formatDeadlineDate(endDate);
  const link = `/projects/${projectId}`;

  await notifyUsers({
    recipientIds: [ownerId],
    title: "Deadline Passed",
    message: `"${name}" passed its deadline on ${date}. Extend the deadline or mark the project as completed.`,
    type: "PROJECT_DEADLINE_PASSED",
    link,
  });

  await notifyUsers({
    recipientIds: collaboratorIds.filter((id) => id !== ownerId),
    title: "Deadline Passed",
    message: `"${name}" passed its deadline on ${date}.`,
    type: "PROJECT_DEADLINE_PASSED",
    link,
  });
};

/**
 * Handle PROJECT_DEADLINE_CHANGED event —
 * tell active collaborators the owner moved or removed the project deadline.
 */
const handleProjectDeadlineChanged = async ({ projectId, projectName, collaboratorIds = [], endDate }) => {
  console.log(`[Listener] Processing PROJECT_DEADLINE_CHANGED for project ${projectId}`);

  const name = projectName || "A project you're on";
  await notifyUsers({
    recipientIds: collaboratorIds,
    title: "Deadline Changed",
    message: endDate
      ? `The deadline for "${name}" is now ${formatDeadlineDate(endDate)}.`
      : `"${name}" no longer has a deadline.`,
    type: "PROJECT_DEADLINE_CHANGED",
    link: `/projects/${projectId}`,
  });
};

module.exports = { registerNotificationListeners };
