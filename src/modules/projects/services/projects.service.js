const prisma = require("../../../config/prismaClient");
const supabase = require("../../../config/supabase");
const sharp = require("sharp");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const {
  PROJECT_VISIBILITY,
  PROJECT_STATUS,
  COLLABORATOR_ROLE,
} = require("../../../utils/constants");
const { TIER_LIMITS } = require("../../../config/constants");
const {
  getPlatformGeneralSettings,
  getPlatformMarketplaceSettings,
  getPlatformUserSettings,
} = require("../../../services/platformSettings.service");
const { resolveMessageVoiceUrls } = require("../../messaging/services/voiceUpload.service");
const { resolveMessageAttachmentUrls } = require("./projectMessageAttachments.service");
const { visibleActivityWhere } = require("./projectActivity.service");
const {
  withDeadline,
  assertValidProjectDates,
  formatDeadlineDate,
} = require("../../../helpers/projectDeadline");
const { withCardDisplayName } = require("../../../helpers/collaboratorCard");
const { buildMarketplaceConditions, buildMarketplaceOrderBy } = require("../../../helpers/marketplaceFilters");
const { escapeLikePattern, containsInsensitive } = require("../../../helpers/likePattern");
const { Prisma } = require("@prisma/client");
const {
  COMPLETED_PROJECT_STATUS,
  getEscrowCompletionBlocker,
  assertProjectNotCompleted,
} = require("../../../helpers/projectCompletion");

const checkConnection = async (userId, targetId) => {
  const connection = await prisma.userConnection.findFirst({
    where: {
      OR: [
        { senderId: userId, receiverId: targetId, status: "ACCEPTED" },
        { senderId: targetId, receiverId: userId, status: "ACCEPTED" },
      ],
    },
  });
  return !!connection;
};

const PROJECT_FILES_BUCKET = "project-files";
const PROJECT_COVERS_BUCKET = "project-covers";
const ALLOWED_PROJECT_FILE_TYPES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/flac",
  "audio/x-flac",
  "audio/midi",
  "audio/x-midi",
  "application/pdf",
]);

const uploadProjectCoverFile = async (file, identifier = "temp") => {
  if (!supabase) {
    throw new Error("File storage is not configured.");
  }

  if (!file.mimetype.startsWith("image/")) {
    const error = new Error("Invalid file type. Only image files are allowed for project cover.");
    error.status = 400;
    throw error;
  }

  const optimizedBuffer = await sharp(file.buffer)
    .resize(1200, 630, { fit: "cover", position: "center" })
    .webp({ quality: 80 })
    .toBuffer();

  const storagePath = `covers/${identifier}_${Date.now()}.webp`;

  let { error: uploadError } = await supabase.storage
    .from(PROJECT_COVERS_BUCKET)
    .upload(storagePath, optimizedBuffer, {
      contentType: "image/webp",
      upsert: true,
    });

  if (
    uploadError &&
    (uploadError.statusCode === "404" ||
      uploadError.error === "Bucket not found" ||
      uploadError.message?.toLowerCase().includes("not found"))
  ) {
    await supabase.storage.createBucket(PROJECT_COVERS_BUCKET, { public: true });
    const retryResult = await supabase.storage
      .from(PROJECT_COVERS_BUCKET)
      .upload(storagePath, optimizedBuffer, {
        contentType: "image/webp",
        upsert: true,
      });
    uploadError = retryResult.error;
  }

  if (uploadError) {
    console.error("Supabase cover upload error:", uploadError);
    const error = new Error(`Cover image upload failed: ${uploadError.message}`);
    error.status = 502;
    throw error;
  }

  const { data: publicUrlData } = supabase.storage
    .from(PROJECT_COVERS_BUCKET)
    .getPublicUrl(storagePath);

  return publicUrlData.publicUrl;
};

const uploadProjectCoverService = async (projectId, userId, file) => {
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      isDeleted: false,
      ownerId: userId,
    },
    select: { id: true },
  });

  if (!project) {
    const error = new Error("Project not found or you do not have permission to update this project.");
    error.status = 404;
    throw error;
  }

  const coverImageUrl = await uploadProjectCoverFile(file, projectId);

  const updatedProject = await prisma.project.update({
    where: { id: projectId },
    data: { coverImageUrl },
  });

  return { coverImageUrl, project: updatedProject };
};

const createProjectService = async ({
  userId,
  name,
  description,
  genre,
  startDate,
  endDate,
  visibility,
  collaboratorIds = [],
  openToCollaborators = false,
  requiredRoles = [],
  requiredSkills = [],
  budget,
  pricingType,
  coverImageUrl,
  coverImageFile,
}) => {
  // Fetch user profile for tier check
  const user = await prisma.userProfile.findUnique({
    where: { id: userId },
    include: {
      ownedProjects: {
        where: { status: "ACTIVE", isDeleted: false },
      },
    },
  });

  if (!user) throw new Error("User not found");

  const limits = TIER_LIMITS[user.tier];

  if (openToCollaborators) {
    const [generalSettings, marketplaceSettings] = await Promise.all([
      getPlatformGeneralSettings(),
      getPlatformMarketplaceSettings(),
    ]);

    if (!generalSettings.enableMarketplace) {
      throw new Error(
        "Marketplace is currently disabled. Projects cannot be opened for collaboration."
      );
    }

    // Max active listings limit
    const activeListingsCount = await prisma.project.count({
      where: {
        ownerId: userId,
        openToCollaborators: true,
        isDeleted: false,
        status: "ACTIVE",
      },
    });
    if (activeListingsCount >= marketplaceSettings.maxActiveListingsPerUser) {
      throw new Error(
        `Maximum active marketplace listings limit reached (${marketplaceSettings.maxActiveListingsPerUser}).`
      );
    }

    // Budget rules — volunteer listings are exempt (no money involved).
    const isVolunteer = (pricingType || "").toUpperCase() === "VOLUNTEER";
    if (!isVolunteer) {
      if (marketplaceSettings.requireProjectBudget) {
        if (!budget || Number(budget) <= 0) {
          throw new Error(
            "A project budget is required for marketplace listings."
          );
        }
      }
      if (
        marketplaceSettings.minimumProjectBudget > 0 &&
        budget !== undefined &&
        budget !== null
      ) {
        if (Number(budget) < marketplaceSettings.minimumProjectBudget) {
          throw new Error(
            `Project budget must be at least ${marketplaceSettings.minimumProjectBudget}.`
          );
        }
      }
    }

    // Deadline rule
    if (marketplaceSettings.requireProjectDeadline) {
      if (!endDate) {
        throw new Error(
          "A project deadline (end date) is required for marketplace listings."
        );
      }
      if (new Date(endDate) <= new Date(startDate)) {
        throw new Error("Project end date must be after the start date.");
      }
    }

    // Pricing model rules
    if (
      pricingType === "fixed" &&
      !marketplaceSettings.allowFixedPriceProjects
    ) {
      throw new Error(
        "Fixed-price projects are currently not allowed on the marketplace."
      );
    }
    if (pricingType === "hourly" && !marketplaceSettings.allowHourlyProjects) {
      throw new Error(
        "Hourly projects are currently not allowed on the marketplace."
      );
    }

    // Posting cooldown
    if (marketplaceSettings.projectPostingCooldownHours > 0) {
      const lastListing = await prisma.project.findFirst({
        where: { ownerId: userId, openToCollaborators: true, isDeleted: false },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      if (lastListing) {
        const hoursSinceLast =
          (Date.now() - new Date(lastListing.createdAt).getTime()) /
          (1000 * 60 * 60);
        const hoursRemaining =
          marketplaceSettings.projectPostingCooldownHours - hoursSinceLast;
        if (hoursRemaining > 0) {
          throw new Error(
            `You must wait ${Math.ceil(hoursRemaining)} more hour(s) before posting another marketplace listing.`
          );
        }
      }
    }
  }

  // Check collaborator invitations
  if (collaboratorIds.length > 0) {
    // 1. Check collaborator limit
    if (collaboratorIds.length > limits.MAX_COLLABORATORS) {
      throw new Error(
        `Collaborator limit reached for ${user.tier} tier. Max ${limits.MAX_COLLABORATORS} collaborators allowed.`
      );
    }

    // 2. Check connections. We do NOT gate KYC here — a collaborator's
    // verification only matters at the point they'd receive a payout, which
    // is enforced in escrowRelease.service.js. Project creation stays open
    // to any mix of verified / unverified users (paid or volunteer).
    for (const collaboratorId of collaboratorIds) {
      const colProfile = await prisma.userProfile.findUnique({
        where: { id: collaboratorId },
        select: { id: true, displayName: true, legalName: true, email: true },
      });
      const collaboratorName =
        colProfile?.displayName ||
        colProfile?.legalName ||
        colProfile?.email ||
        "this collaborator";

      const isConnected = await checkConnection(userId, collaboratorId);
      if (!isConnected) {
        throw new Error(
          `You can only invite collaborators you are connected with. Please send a connection request to ${collaboratorName} first.`
        );
      }
    }
  }

  let finalCoverImageUrl = coverImageUrl || null;
  if (coverImageFile) {
    finalCoverImageUrl = await uploadProjectCoverFile(coverImageFile, userId);
  }

  const projectData = {
    name,
    description,
    genre,
    startDate: new Date(startDate),
    endDate: endDate ? new Date(endDate) : null,
    coverImageUrl: finalCoverImageUrl,
    budget: budget !== undefined && budget !== null && budget !== "" ? Number(budget) : null,
    pricingType: pricingType || null,
    visibility,
    ownerId: userId,
    openToCollaborators,
    requiredRoles,
    requiredSkills,
    collaborators: {
      create: [
        {
          userId: userId,
          role: COLLABORATOR_ROLE.OWNER,
          isActive: true,
          inviteStatus: "ACCEPTED",
        },
        ...collaboratorIds.map((id) => ({
          userId: id,
          role: COLLABORATOR_ROLE.COLLABORATOR,
          isActive: false,
          inviteStatus: "PENDING",
        })),
      ],
    },
    activities: {
      create: {
        action: "PROJECT_CREATED",
        details: `Project "${name}" was created with ${collaboratorIds.length} initial collaborators.`,
      },
    },
    metadata: {
      creatorId: userId,
      initialCollaboratorCount: collaboratorIds.length,
      creationPlatform: "web-dashboard",
      listingApprovalStatus: openToCollaborators
        ? await (async () => {
            const ms = await getPlatformMarketplaceSettings();
            return ms.listingApprovalRequired ? "PENDING" : "APPROVED";
          })()
        : null,
    },
  };

  const project = await prisma.project.create({
    data: projectData,
    include: {
      owner: { select: { displayName: true, legalName: true } },
      collaborators: true,
      activities: true,
    },
  });

  // Publish event
  await publishEvent(EVENT_TYPES.PROJECT_CREATED, { project, userId });

  // Publish invitation events for all initial collaborators
  if (Array.isArray(collaboratorIds) && collaboratorIds.length > 0) {
    const inviterName = project.owner?.displayName || project.owner?.legalName || "A project owner";
    for (const collabId of collaboratorIds) {
      await publishEvent(EVENT_TYPES.COLLABORATOR_INVITED, {
        projectId: project.id,
        projectName: project.name,
        collaboratorId: collabId,
        inviterName,
      });
    }
  }

  return project;
};

const getProjectListService = async (userId, filters = {}) => {
  const {
    visibility,
    page = 1,
    limit = 10,
    status,
    search,
    genre,
    sortBy = "createdAt",
    sortOrder = "desc",
    hasMessages,
  } = filters;
  const skip =
    (Math.max(1, parseInt(page) || 1) - 1) *
    Math.min(100, Math.max(1, parseInt(limit) || 10));
  const take = Math.min(100, Math.max(1, parseInt(limit) || 10));

  const where = {
    isDeleted: false,
    AND: [],
  };

  if (visibility) {
    where.visibility = visibility;

    // If filtering for PRIVATE, must be owner or collaborator
    if (visibility === PROJECT_VISIBILITY.PRIVATE) {
      where.AND.push({
        OR: [
          { ownerId: userId },
          {
            collaborators: {
              some: {
                userId: userId,
                isActive: true,
              },
            },
          },
        ],
      });
    }
  } else {
    // Default: Show only projects belonging to user (owner or active collaborator)
    where.AND.push({
      OR: [
        { ownerId: userId },
        {
          collaborators: {
            some: {
              userId: userId,
              isActive: true,
            },
          },
        },
      ],
    });
  }

  if (status) {
    where.status = status;
  }

  if (genre) {
    where.genre = genre;
  }

  if (search) {
    where.AND.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ],
    });
  }

  if (hasMessages === "true" || hasMessages === true) {
    where.AND.push({
      messages: {
        some: {
          NOT: {
            content: { startsWith: "👋 Welcome to the" },
          },
        },
      },
    });
  }

  // Define allowed sorting fields to prevent injection or invalid fields
  const allowedSortFields = ["createdAt", "updatedAt", "name", "startDate"];
  const validSortBy = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  const validSortOrder = ["asc", "desc"].includes(sortOrder.toLowerCase())
    ? sortOrder.toLowerCase()
    : "desc";

  // Fetch total count for pagination metadata
  const total = await prisma.project.count({ where });

  const projects = await prisma.project.findMany({
    where,
    include: {
      owner: {
        select: {
          id: true,
          email: true,
          displayName: true,
          legalName: true,
          avatarUrl: true,
        },
      },
      collaborators: {
        where: { isActive: true },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              displayName: true,
              legalName: true,
              avatarUrl: true,
            },
          },
        },
      },
      messages: {
        where: {
          NOT: {
            content: { startsWith: "👋 Welcome to the" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 5,
      },
      _count: {
        select: {
          messages: {
            where: {
              NOT: {
                content: { startsWith: "👋 Welcome to the" },
              },
            },
          },
          files: true,
        },
      },
    },
    orderBy: { [validSortBy]: validSortOrder },
    skip,
    take,
  });

  await Promise.all(
    projects.map((p) =>
      p.messages && p.messages.length > 0 ? resolveMessageVoiceUrls(p.messages) : null,
    ),
  );

  return {
    projects: projects.map((p) => withDeadline(p)),
    meta: {
      total,
      page: parseInt(page),
      limit: take,
      totalPages: Math.ceil(total / take),
    },
  };
};

const getProjectDetailsService = async (projectId, userId) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: true,
      collaborators: {
        where: {
          OR: [
            { isActive: true },
            { inviteStatus: "PENDING" },
          ],
        },
        include: {
          user: true,
        },
      },
      tasks: true,
      files: true,
      messages: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { attachments: true },
      },
      agreements: true,
      activities: {
        where: visibleActivityWhere(userId),
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found");
  }

  // Visibility Check
  if (project.visibility === PROJECT_VISIBILITY.PRIVATE) {
    const isOwner = project.ownerId === userId;
    const isCollaborator = project.collaborators.some(
      (c) => c.userId === userId && c.isActive
    );

    if (!isOwner && !isCollaborator) {
      throw new Error("Project not found");
    }
  }

  // For non-owner requests, filter collaborators list to active only
  if (project.ownerId !== userId) {
    project.collaborators = project.collaborators.filter((c) => c.isActive);
  }

  if (supabase && project.files.length > 0) {
    project.files = await Promise.all(
      project.files.map(async (file) => {
        // Legacy records may already contain a direct URL.
        if (file.url.startsWith("http")) return file;

        const { data, error } = await supabase.storage
          .from(PROJECT_FILES_BUCKET)
          .createSignedUrl(file.url, 3600);
        return !error && data?.signedUrl ? { ...file, url: data.signedUrl } : file;
      }),
    );
  }

  const senderIds = [...new Set(project.messages.map((message) => message.senderId))];
  if (senderIds.length > 0) {
    const senders = await prisma.userProfile.findMany({
      where: { id: { in: senderIds } },
      select: { id: true, email: true, displayName: true, legalName: true, avatarUrl: true },
    });
    const sendersById = new Map(senders.map((sender) => [sender.id, sender]));
    project.messages = project.messages.map((message) => ({
      ...message,
      sender: sendersById.get(message.senderId) || null,
    }));
  }

  await resolveMessageVoiceUrls(project.messages);
  await resolveMessageAttachmentUrls(project.messages);

  return withDeadline(project);
};

const inviteCollaboratorService = async (
  projectId,
  collaboratorId,
  inviterId
) => {
  // 1. Fetch project to check permissions and limits
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: true,
      collaborators: true,
    },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found.");
  }

  // 2. Permission Validation: Only owner can invite for now (as per requirements)
  if (project.ownerId !== inviterId) {
    throw new Error("Only the project owner can invite collaborators.");
  }

  assertProjectNotCompleted(project, "New collaborators can't be invited.");

  // 3. User Validation
  if (project.ownerId === collaboratorId) {
    throw new Error("This user is already the owner of the project.");
  }

  const userToInvite = await prisma.userProfile.findUnique({
    where: { id: collaboratorId },
  });

  if (!userToInvite) {
    throw new Error("The user you are trying to invite does not exist.");
  }

  // 4. Connection Check
  const isConnected = await checkConnection(inviterId, collaboratorId);
  if (!isConnected) {
    throw new Error(
      "You can only invite collaborators you are connected with."
    );
  }

  // 5. Tier/Limit Check
  const limits = TIER_LIMITS[project.owner.tier];
  const activeCollaborators = project.collaborators.filter(
    (c) => c.isActive && c.role !== COLLABORATOR_ROLE.OWNER
  );

  if (
    limits.MAX_COLLABORATORS !== -1 &&
    activeCollaborators.length >= limits.MAX_COLLABORATORS
  ) {
    throw new Error(
      `Collaborator limit reached for ${project.owner.tier} tier. Max ${limits.MAX_COLLABORATORS} collaborators allowed.`
    );
  }

  // 6. Check if already a collaborator (including inactive ones)
  const existingCollaborator = await prisma.projectCollaborator.findUnique({
    where: {
      projectId_userId: {
        projectId,
        userId: collaboratorId,
      },
    },
  });

  if (existingCollaborator) {
    if (existingCollaborator.inviteStatus === "PENDING" || existingCollaborator.isActive) {
      throw new Error(
        "This user already has a pending or active invitation for this project."
      );
    } else {
      // Re-invite a previously declined collaborator — reset to PENDING
      const collaborator = await prisma.projectCollaborator.update({
        where: { id: existingCollaborator.id },
        data: { isActive: false, inviteStatus: "PENDING", role: COLLABORATOR_ROLE.COLLABORATOR },
      });

      await publishEvent(EVENT_TYPES.COLLABORATOR_INVITED, {
        projectId,
        projectName: project.name,
        collaboratorId,
        inviterName: project.owner.displayName || project.owner.legalName || "A project owner",
      });

      return collaborator;
    }
  }

  // 7. Add new collaborator as PENDING invite
  const collaborator = await prisma.projectCollaborator.create({
    data: {
      projectId,
      userId: collaboratorId,
      role: COLLABORATOR_ROLE.COLLABORATOR,
      isActive: false,
      inviteStatus: "PENDING",
    },
  });

  // 8. Publish event
  await publishEvent(EVENT_TYPES.COLLABORATOR_INVITED, {
    projectId,
    projectName: project.name,
    collaboratorId,
    inviterName: project.owner.displayName || project.owner.legalName || "A project owner",
  });

  return collaborator;
};

/**
 * Respond to a collaboration invite (ACCEPT or DECLINE).
 * Only the invited user can respond to their own invite.
 */
const respondToInviteService = async (projectId, userId, action) => {
  if (action !== "ACCEPT" && action !== "DECLINE") {
    throw new Error("Invalid action. Must be ACCEPT or DECLINE.");
  }

  const invite = await prisma.projectCollaborator.findUnique({
    where: { projectId_userId: { projectId, userId } },
    include: { project: { include: { owner: true } } },
  });

  if (!invite) {
    throw new Error("Invitation not found.");
  }

  if (invite.inviteStatus !== "PENDING") {
    throw new Error(`This invitation has already been ${invite.inviteStatus.toLowerCase()}.`);
  }

  if (invite.role === COLLABORATOR_ROLE.OWNER) {
    throw new Error("Project owners cannot respond to their own project invite.");
  }

  const isAccepting = action === "ACCEPT";

  // Declining still works so pending invites can be cleared out.
  if (isAccepting) {
    assertProjectNotCompleted(invite.project, "Invites can't be accepted.");
  }

  const updated = await prisma.projectCollaborator.update({
    where: { projectId_userId: { projectId, userId } },
    data: {
      inviteStatus: isAccepting ? "ACCEPTED" : "DECLINED",
      isActive: isAccepting,
    },
  });

  // Notify project owner
  const eventType = isAccepting
    ? EVENT_TYPES.COLLABORATOR_INVITE_ACCEPTED
    : EVENT_TYPES.COLLABORATOR_INVITE_DECLINED;

  await publishEvent(eventType, {
    projectId,
    projectName: invite.project.name,
    ownerId: invite.project.ownerId,
    collaboratorId: userId,
  });

  return updated;
};

/**
 * Get all pending collaboration invites for the authenticated user.
 */
const getMyInvitesService = async (userId) => {
  const invites = await prisma.projectCollaborator.findMany({
    where: {
      userId,
      inviteStatus: "PENDING",
      isActive: false,
      project: { isDeleted: false },
    },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          genre: true,
          startDate: true,
          visibility: true,
          owner: {
            select: {
              id: true,
              displayName: true,
              legalName: true,
              email: true,
              avatarUrl: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return invites;
};

/** Whether an update's endDate (undefined = not being changed) differs from the current one. */
const deadlineChanged = (currentEndDate, nextEndDate) => {
  if (nextEndDate === undefined) return false;
  const current = currentEndDate ? new Date(currentEndDate).getTime() : null;
  const next = nextEndDate ? new Date(nextEndDate).getTime() : null;
  return current !== next;
};

/**
 * Log a deadline change on the project and tell its active collaborators.
 * The owner made the change, so they aren't notified.
 */
const recordDeadlineChange = async ({ projectId, projectName, ownerId, collaboratorIds, previousEndDate, endDate }) => {
  await prisma.activityLog.create({
    data: {
      projectId,
      action: "DEADLINE_CHANGED",
      details: endDate
        ? `Project deadline set to ${formatDeadlineDate(endDate)}.`
        : "Project deadline removed.",
    },
  });

  await publishEvent(EVENT_TYPES.PROJECT_DEADLINE_CHANGED, {
    projectId,
    projectName,
    ownerId,
    collaboratorIds: collaboratorIds.filter((id) => id !== ownerId),
    previousEndDate,
    endDate,
  });
};

const updateProjectService = async (projectId, userId, updateData) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ownerId: true,
      name: true,
      isDeleted: true,
      metadata: true,
      status: true,
      startDate: true,
      endDate: true,
      collaborators: { where: { isActive: true }, select: { userId: true } },
    },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found.");
  }

  if (project.ownerId !== userId) {
    throw new Error("Only the project owner can update project settings.");
  }

  if (updateData.openToCollaborators === true) {
    assertProjectNotCompleted(project, "It can't be reopened to collaborators.");
  }

  // Dates as they will be after this update.
  assertValidProjectDates(
    updateData.startDate !== undefined ? updateData.startDate : project.startDate,
    updateData.endDate !== undefined ? updateData.endDate : project.endDate
  );
  const endDateChanged = deadlineChanged(project.endDate, updateData.endDate);

  // If being opened to collaborators for the first time (or re-opened), enforce rules
  if (updateData.openToCollaborators === true) {
    if (project.moderationStatus && project.moderationStatus !== "ACTIVE") {
      const error = new Error(
        "This project was moderated and can't be opened to collaborators. Contact support if you think this is a mistake."
      );
      error.status = 403;
      error.code = "PROJECT_MODERATED";
      throw error;
    }
    const [generalSettings, marketplaceSettings] = await Promise.all([
      getPlatformGeneralSettings(),
      getPlatformMarketplaceSettings(),
    ]);

    if (!generalSettings.enableMarketplace) {
      throw new Error(
        "Marketplace is currently disabled. Projects cannot be opened for collaboration."
      );
    }

    const activeListingsCount = await prisma.project.count({
      where: {
        ownerId: userId,
        openToCollaborators: true,
        isDeleted: false,
        status: "ACTIVE",
        NOT: { id: projectId },
      },
    });
    if (activeListingsCount >= marketplaceSettings.maxActiveListingsPerUser) {
      throw new Error(
        `Maximum active marketplace listings limit reached (${marketplaceSettings.maxActiveListingsPerUser}).`
      );
    }

    // Budget rules
    const budget = updateData.budget;
    if (marketplaceSettings.requireProjectBudget) {
      if (!budget || Number(budget) <= 0) {
        throw new Error(
          "A project budget is required for marketplace listings."
        );
      }
    }
    if (marketplaceSettings.minimumProjectBudget > 0 && budget !== undefined) {
      if (Number(budget) < marketplaceSettings.minimumProjectBudget) {
        throw new Error(
          `Project budget must be at least ${marketplaceSettings.minimumProjectBudget}.`
        );
      }
    }

    // Deadline rule
    // (start/end order is checked for every update above)
    const endDate = updateData.endDate !== undefined ? updateData.endDate : project.endDate;
    if (marketplaceSettings.requireProjectDeadline && !endDate) {
      throw new Error(
        "A project deadline (end date) is required for marketplace listings."
      );
    }

    // Pricing model rules
    const pricingType = updateData.pricingType;
    if (
      pricingType === "fixed" &&
      !marketplaceSettings.allowFixedPriceProjects
    ) {
      throw new Error(
        "Fixed-price projects are currently not allowed on the marketplace."
      );
    }
    if (pricingType === "hourly" && !marketplaceSettings.allowHourlyProjects) {
      throw new Error(
        "Hourly projects are currently not allowed on the marketplace."
      );
    }

    // Update listing approval status on the metadata
    const existingMeta =
      project.metadata && typeof project.metadata === "object"
        ? project.metadata
        : {};
    updateData.metadata = {
      ...existingMeta,
      ...(updateData.metadata || {}),
      listingApprovalStatus: marketplaceSettings.listingApprovalRequired
        ? "PENDING"
        : "APPROVED",
    };
  }

  if (updateData.coverImageFile) {
    updateData.coverImageUrl = await uploadProjectCoverFile(updateData.coverImageFile, projectId);
    delete updateData.coverImageFile;
  }

  const updatedProject = await prisma.project.update({
    where: { id: projectId },
    data: {
      ...updateData,
      startDate: updateData.startDate
        ? new Date(updateData.startDate)
        : undefined,
      endDate: updateData.endDate !== undefined
        ? (updateData.endDate ? new Date(updateData.endDate) : null)
        : undefined,
      budget: updateData.budget !== undefined
        ? (updateData.budget !== null && updateData.budget !== "" ? Number(updateData.budget) : null)
        : undefined,
      pricingType: updateData.pricingType !== undefined
        ? (updateData.pricingType || null)
        : undefined,
      // A new deadline gets its own reminders.
      ...(endDateChanged
        ? { deadlineReminderSentAt: null, deadlinePassedNotifiedAt: null }
        : {}),
    },
  });

  await publishEvent(EVENT_TYPES.PROJECT_UPDATED, {
    projectId,
    userId,
    updateData,
  });

  if (endDateChanged) {
    await recordDeadlineChange({
      projectId,
      projectName: updatedProject.name,
      ownerId: project.ownerId,
      collaboratorIds: project.collaborators.map((c) => c.userId),
      previousEndDate: project.endDate,
      endDate: updatedProject.endDate,
    });
  }

  return withDeadline(updatedProject);
};

/**
 * Mark a project as completed. Owner only.
 * Completion unlocks testimonials and the public portfolio for its collaborators,
 * and closes the project to new tasks, escrow milestones, applications and invites.
 * A funded escrow must have every milestone paid out and none disputed.
 */
const completeProjectService = async (projectId, userId) => {
  const { updated, project, recipientIds } = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: {
        ownerId: true,
        name: true,
        status: true,
        isDeleted: true,
        collaborators: { where: { isActive: true }, select: { userId: true } },
        escrow: { select: { status: true, milestones: { select: { status: true } } } },
      },
    });

    if (!project || project.isDeleted) {
      const error = new Error("Project not found.");
      error.status = 404;
      throw error;
    }

    if (project.ownerId !== userId) {
      const error = new Error("Only the project owner can mark this project as completed.");
      error.status = 403;
      throw error;
    }

    if (project.status === COMPLETED_PROJECT_STATUS) {
      const error = new Error("Project is already completed.");
      error.status = 409;
      throw error;
    }

    const escrowBlocker = getEscrowCompletionBlocker(project.escrow);
    if (escrowBlocker) {
      const error = new Error(escrowBlocker);
      error.status = 409;
      throw error;
    }

    // Guard on status so two simultaneous requests can't both complete it.
    const { count } = await tx.project.updateMany({
      where: { id: projectId, status: { not: COMPLETED_PROJECT_STATUS } },
      data: {
        status: COMPLETED_PROJECT_STATUS,
        completedAt: new Date(),
        openToCollaborators: false,
      },
    });

    if (count === 0) {
      const error = new Error("Project is already completed.");
      error.status = 409;
      throw error;
    }

    await tx.activityLog.create({
      data: {
        projectId,
        action: "PROJECT_COMPLETED",
        details: `Project "${project.name}" was marked as completed by the owner.`,
      },
    });

    const updated = await tx.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, status: true, completedAt: true },
    });

    const recipientIds = [...new Set(project.collaborators.map((c) => c.userId))].filter((id) => id !== userId);

    return { updated, project, recipientIds };
  });

  if (recipientIds.length) {
    await publishEvent(EVENT_TYPES.PROJECT_COMPLETED, {
      projectId,
      projectName: project.name,
      ownerId: userId,
      recipientIds,
    });
  }

  return updated;
};

const deleteProjectService = async (projectId, userId) => {
  if (!projectId) {
    const error = new Error("Project ID is required.");
    error.status = 400;
    throw error;
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true, name: true, isDeleted: true },
  });

  if (!project || project.isDeleted) {
    const error = new Error("Project not found.");
    error.status = 404;
    throw error;
  }

  if (project.ownerId !== userId) {
    const error = new Error("Only the project owner can delete this project.");
    error.status = 403;
    throw error;
  }

  // Soft delete — set status to INACTIVE so deleted projects don't appear in active counts, and close to collaborators
  await prisma.project.update({
    where: { id: projectId },
    data: {
      isDeleted: true,
      status: "INACTIVE",
      openToCollaborators: false,
    },
  });

  // 1. Record project activity log
  try {
    await prisma.activityLog.create({
      data: {
        projectId,
        action: "PROJECT_DELETED",
        details: `Project "${project.name}" was soft-deleted by owner.`,
      },
    });
  } catch (err) {
    console.error("Failed to create activity log on project deletion:", err);
  }

  // 2. Record user audit log
  try {
    await prisma.auditLog.create({
      data: {
        userId,
        action: "PROJECT_DELETED",
        changes: {
          projectId,
          projectName: project.name,
          isDeleted: true,
          status: "INACTIVE",
          openToCollaborators: false,
          deletedAt: new Date().toISOString(),
        },
      },
    });
  } catch (err) {
    console.error("Failed to create audit log on project deletion:", err);
  }

  await publishEvent(EVENT_TYPES.PROJECT_DELETED, {
    projectId,
    projectName: project.name,
    userId,
  });

  return { message: `Project "${project.name}" has been deleted.` };
};

const removeCollaboratorService = async (
  projectId,
  targetUserId,
  requesterId
) => {
  // 1. Fetch project to check ownership
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, name: true, ownerId: true, isDeleted: true },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found.");
  }

  // 2. Find the collaborator record (by userId or record id)
  let collaboratorRecord = await prisma.projectCollaborator.findUnique({
    where: {
      projectId_userId: {
        projectId,
        userId: targetUserId,
      },
    },
  });

  if (!collaboratorRecord) {
    collaboratorRecord = await prisma.projectCollaborator.findFirst({
      where: {
        id: targetUserId,
        projectId,
      },
    });
  }

  if (!collaboratorRecord) {
    throw new Error("User is not a collaborator on this project.");
  }

  // 3. Permission Check: Only owner can remove others, or a collaborator can remove themselves
  if (project.ownerId !== requesterId && targetUserId !== requesterId) {
    throw new Error("You do not have permission to perform this action.");
  }

  // 4. Safety Check: Cannot remove the owner
  if (project.ownerId === targetUserId) {
    throw new Error("The project owner cannot be removed from the project.");
  }

  const isPending = collaboratorRecord.inviteStatus === "PENDING" && !collaboratorRecord.isActive;

  if (isPending) {
    // If the invite is pending and owner cancels it, mark as CANCELLED
    await prisma.projectCollaborator.update({
      where: { id: collaboratorRecord.id },
      data: {
        isActive: false,
        inviteStatus: "CANCELLED",
      },
    });

    await publishEvent(EVENT_TYPES.COLLABORATOR_INVITE_CANCELLED, {
      projectId,
      projectName: project.name,
      cancelledUserId: targetUserId,
      ownerId: project.ownerId,
    });

    return { message: "Collaboration invitation cancelled successfully." };
  }

  // 5. Remove active collaborator (soft delete)
  await prisma.projectCollaborator.update({
    where: { id: collaboratorRecord.id },
    data: { isActive: false },
  });

  // 6. Publish event
  await publishEvent(EVENT_TYPES.COLLABORATOR_REMOVED, {
    projectId,
    projectName: project.name,
    removedUserId: targetUserId,
  });

  return { message: "Collaborator removed successfully." };
};

const getProjectMetadataService = async (projectId) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      _count: {
        select: {
          tasks: true,
          files: true,
          messages: true,
          agreements: true,
        },
      },
      collaborators: {
        where: { isActive: true },
      },
    },
  });

  if (!project || project.isDeleted) {
    throw new Error("Project not found");
  }

  return {
    projectId: project.id,
    name: project.name,
    ownerId: project.ownerId,
    status: project.status,
    visibility: project.visibility,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    creationMetadata: project.metadata,
    currentStats: {
      ...project._count,
      collaborators: project.collaborators.length,
    },
  };
};

/**
 * IDs of marketplace-visible projects matching the text filters, which need SQL:
 * case-insensitive keyword matching inside the required roles and skills arrays,
 * and a search across name, description, genre, required skills and roles, and
 * the owner's name. Returns null when no text filter is set.
 */
const findMarketplaceTextMatches = async ({ role, skills, search }) => {
  if (!role && !skills && !search) return null;

  const conditions = [
    Prisma.sql`p."isDeleted" = false AND p.visibility = 'PUBLIC' AND p."openToCollaborators" = true`,
  ];
  const keywordPatterns = (terms) => terms.map((term) => `%${escapeLikePattern(term)}%`);

  if (role) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM unnest(p."requiredRoles") AS r WHERE r ILIKE ANY(${keywordPatterns(role)}::text[]))`
    );
  }
  if (skills) {
    conditions.push(
      Prisma.sql`EXISTS (SELECT 1 FROM unnest(p."requiredSkills") AS k WHERE k ILIKE ANY(${keywordPatterns(skills)}::text[]))`
    );
  }
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push(Prisma.sql`(
      p.name ILIKE ${pattern} OR p.description ILIKE ${pattern} OR p.genre ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM unnest(p."requiredSkills" || p."requiredRoles") AS t WHERE t ILIKE ${pattern})
      OR o."displayName" ILIKE ${pattern} OR o."firstName" ILIKE ${pattern} OR o."lastName" ILIKE ${pattern}
    )`);
  }

  const rows = await prisma.$queryRaw`
    SELECT p.id FROM "Project" p
    JOIN "UserProfile" o ON o.id = p."ownerId"
    WHERE ${Prisma.join(conditions, " AND ")}
  `;
  return rows.map((row) => row.id);
};

/**
 * Public projects open to collaboration, with filters, search, sorting and pages.
 *
 * @param {string} userId
 * @param {object} filters - parsed marketplaceQuerySchema
 */
const getMarketplaceProjectsService = async (userId, filters = {}) => {
  const {
    page = 1,
    genre,
    role,
    skills,
    search,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  // ── Enforce platform-level marketplace settings ────────────────────────────
  const [generalSettings, marketplaceSettings] = await Promise.all([
    getPlatformGeneralSettings(),
    getPlatformMarketplaceSettings(),
  ]);

  if (!generalSettings.enableMarketplace) {
    throw new Error("Marketplace is currently disabled by administrator.");
  }

  if (search && !marketplaceSettings.searchEnabled) {
    throw new Error("Search is currently disabled on the marketplace.");
  }

  if (skills && !marketplaceSettings.enableSkillBasedSearch) {
    throw new Error(
      "Skill-based search is currently disabled by administrator."
    );
  }
  // ───────────────────────────────────────────────────────────────────────────

  const take = Math.min(100, filters.limit || marketplaceSettings.searchResultsPerPage || 20);
  const skip = (page - 1) * take;

  const where = {
    isDeleted: false,
    visibility: "PUBLIC",
    openToCollaborators: true,
    // Hidden/removed/restricted by moderation: never listed publicly.
    moderationStatus: "ACTIVE",
    AND: buildMarketplaceConditions(filters),
  };

  // Exclude pending/rejected listings when listing approval is required
  if (marketplaceSettings.listingApprovalRequired) {
    where.AND.push({
      NOT: {
        OR: [
          { metadata: { path: ["listingApprovalStatus"], equals: "PENDING" } },
          { metadata: { path: ["listingApprovalStatus"], equals: "REJECTED" } },
        ],
      },
    });
  }

  if (genre) {
    where.genre = containsInsensitive(genre);
  }

  const textMatchIds = await findMarketplaceTextMatches({ role, skills, search });
  if (textMatchIds) {
    where.AND.push({ id: { in: textMatchIds } });
  }

  const total = await prisma.project.count({ where });

  const projects = await prisma.project.findMany({
    where,
    include: {
      owner: {
        select: {
          id: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          tier: true,
          identityVerified: true,
        },
      },
      collaborators: {
        select: {
          userId: true,
          role: true,
        },
      },
      _count: {
        select: {
          collaborators: true,
          applications: true,
        },
      },
    },
    orderBy: buildMarketplaceOrderBy(sortBy, sortOrder),
    skip,
    take,
  });

  return {
    projects: projects.map((p) => withDeadline({ ...p, owner: withCardDisplayName(p.owner) })),
    meta: {
      total,
      page: parseInt(page),
      limit: take,
      totalPages: Math.ceil(total / take),
    },
  };
};

const getMarketplaceProjectSummaryService = async (projectId) => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: {
        select: {
          id: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          tier: true,
          identityVerified: true,
        },
      },
      _count: {
        select: {
          collaborators: true,
        },
      },
    },
  });

  if (!project || project.isDeleted || project.visibility !== "PUBLIC" || !project.openToCollaborators) {
    throw new Error("Project summary not found, is private, or not open to collaborators.");
  }

  return withDeadline({ ...project, owner: withCardDisplayName(project.owner) });
};

// Kept for POST /projects/:id/report; same rules as POST /api/v1/reports.
const reportProjectService = async (projectId, reporterId, reportData = {}) => {
  const { createReport } = require("../../users/services/userReports.service");
  return createReport(reporterId, {
    targetType: "PROJECT",
    targetId: projectId,
    category: reportData.category,
    reason: reportData.reason,
    description: reportData.description,
  });
};

module.exports = {
  createProjectService,
  getProjectListService,
  getProjectDetailsService,
  inviteCollaboratorService,
  respondToInviteService,
  getMyInvitesService,
  updateProjectService,
  deleteProjectService,
  removeCollaboratorService,
  completeProjectService,
  getProjectMetadataService,
  getMarketplaceProjectsService,
  getMarketplaceProjectSummaryService,
  reportProjectService,
  uploadProjectCoverService,
};
