const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const { logAdminAction, ADMIN_AUDIT_TARGETS } = require("../../../helpers/adminAudit");
const { notifyUser, notifyUsers } = require("../../../helpers/userNotify");
const { badRequest, notFound, conflict } = require("../../../helpers/appError");

/**
 * Retrieve collaborator profiles and project postings with summary counts, pagination, sorting, search, and filtering.
 * FR: FRA26, FRA27, FRA28 | NFR: NFRA18, NFRA19
 */
const getMarketplaceListings = async (filters = {}) => {
  const {
    page = 1,
    limit = 10,
    type = "all", // "all", "profiles", "projects"
    search,
    profileStatus,
    marketplaceStatus,
    moderationStatus,
    approvalStatus,
    openToCollaborate,
    projectStatus,
    reportStatus,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = filters;

  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;
  const skip = (pageNum - 1) * limitNum;
  const direction = sortOrder.toLowerCase() === "asc" ? "asc" : "desc";

  // Build Profile Query Conditions
  const profileWhere = {};
  if (search) {
    profileWhere.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { displayName: { contains: search, mode: "insensitive" } },
      { firstName: { contains: search, mode: "insensitive" } },
      { lastName: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
    ];
  }
  if (profileStatus && profileStatus !== "All") {
    profileWhere.accountStatus = profileStatus.toUpperCase();
  }
  // Marketplace visibility set by moderation (ACTIVE | RESTRICTED | HIDDEN | REMOVED).
  if (marketplaceStatus && marketplaceStatus !== "All") {
    profileWhere.marketplaceStatus = String(marketplaceStatus).toUpperCase();
  }
  if (openToCollaborate !== undefined && openToCollaborate !== "All") {
    profileWhere.openToCollaborate = openToCollaborate === "true" || openToCollaborate === true;
  }
  if (reportStatus && reportStatus !== "All") {
    if (reportStatus === "HAS_REPORTS") {
      profileWhere.reportsAgainst = { some: {} };
    } else if (reportStatus === "NO_REPORTS") {
      profileWhere.reportsAgainst = { none: {} };
    } else {
      profileWhere.reportsAgainst = { some: { status: reportStatus } };
    }
  }

  // Build Project Query Conditions
  const projectWhere = { visibility: "PUBLIC" };
  if (search) {
    projectWhere.OR = [
      { id: { contains: search, mode: "insensitive" } },
      { name: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { owner: { displayName: { contains: search, mode: "insensitive" } } },
      { owner: { email: { contains: search, mode: "insensitive" } } },
    ];
  }
  if (projectStatus && projectStatus !== "All") {
    const upperStatus = projectStatus.toUpperCase();
    if (upperStatus === "ARCHIVED" || upperStatus === "REMOVED") {
      projectWhere.isDeleted = true;
    } else {
      projectWhere.status = upperStatus;
      projectWhere.isDeleted = false;
    }
  } else {
    projectWhere.isDeleted = false;
  }
  if (moderationStatus && moderationStatus !== "All") {
    projectWhere.moderationStatus = String(moderationStatus).toUpperCase();
  }
  if (approvalStatus && approvalStatus !== "All") {
    projectWhere.metadata = { path: ["listingApprovalStatus"], equals: String(approvalStatus).toUpperCase() };
  }
  if (reportStatus && reportStatus !== "All") {
    if (reportStatus === "HAS_REPORTS") {
      projectWhere.reports = { some: {} };
    } else if (reportStatus === "NO_REPORTS") {
      projectWhere.reports = { none: {} };
    } else {
      projectWhere.reports = { some: { status: reportStatus } };
    }
  }

  // Execute Parallel Queries
  const fetchProfiles = type === "all" || type === "profiles";
  const fetchProjects = type === "all" || type === "projects";

  const allowedUserSorts = ["createdAt", "displayName", "lastActiveAt"];
  const profileSortField = allowedUserSorts.includes(sortBy) ? sortBy : "createdAt";

  const allowedProjectSorts = ["createdAt", "name", "status"];
  const projectSortField = allowedProjectSorts.includes(sortBy) ? sortBy : "createdAt";

  const [
    totalProfilesCount,
    profilesList,
    totalProjectsCount,
    projectsList,
    statsTotalUsers,
    statsOpenToCollab,
    statsTotalProjects,
    statsPublicProjects,
    statsReportedProfiles,
    statsReportedProjects,
    statsPendingReview,
    statsModeratedProfiles,
    statsModeratedProjects,
  ] = await Promise.all([
    fetchProfiles ? prisma.userProfile.count({ where: profileWhere }) : 0,
    fetchProfiles
      ? prisma.userProfile.findMany({
          where: profileWhere,
          skip,
          take: limitNum,
          orderBy: { [profileSortField]: direction },
          select: {
            id: true,
            displayName: true,
            firstName: true,
            lastName: true,
            email: true,
            avatarUrl: true,
            bio: true,
            skills: true,
            genres: true,
            isVerified: true,
            identityVerified: true,
            openToCollaborate: true,
            accountStatus: true,
            marketplaceStatus: true,
            marketplaceStatusReason: true,
            tier: true,
            createdAt: true,
            lastActiveAt: true,
            _count: {
              select: {
                collaborations: { where: { isActive: true } },
                ownedProjects: true,
                reportsAgainst: true,
              },
            },
          },
        })
      : [],
    fetchProjects ? prisma.project.count({ where: projectWhere }) : 0,
    fetchProjects
      ? prisma.project.findMany({
          where: projectWhere,
          skip,
          take: limitNum,
          orderBy: { [projectSortField]: direction },
          include: {
            owner: {
              select: {
                id: true,
                displayName: true,
                email: true,
                avatarUrl: true,
                isVerified: true,
                identityVerified: true,
              },
            },
            _count: {
              select: {
                collaborators: { where: { isActive: true } },
                applications: true,
                reports: true,
              },
            },
          },
        })
      : [],
    prisma.userProfile.count(),
    prisma.userProfile.count({ where: { openToCollaborate: true } }),
    prisma.project.count({ where: { isDeleted: false } }),
    prisma.project.count({ where: { visibility: "PUBLIC", isDeleted: false } }),
    prisma.report.count({ where: { reportedUserId: { not: null }, status: "OPEN" } }),
    prisma.report.count({ where: { projectId: { not: null }, status: "OPEN" } }),
    prisma.project.count({
      where: { isDeleted: false, metadata: { path: ["listingApprovalStatus"], equals: "PENDING" } },
    }),
    prisma.userProfile.count({ where: { marketplaceStatus: { not: "ACTIVE" } } }),
    prisma.project.count({ where: { moderationStatus: { not: "ACTIVE" } } }),
  ]);

  return {
    summary: {
      totalProfiles: statsTotalUsers,
      totalOpenToCollaborate: statsOpenToCollab,
      totalProjects: statsTotalProjects,
      totalPublicProjects: statsPublicProjects,
      reportedProfilesCount: statsReportedProfiles,
      reportedProjectsCount: statsReportedProjects,
      // Listings waiting for approval (only used when listingApprovalRequired is on).
      pendingReviewCount: statsPendingReview,
      moderatedProfilesCount: statsModeratedProfiles,
      moderatedProjectsCount: statsModeratedProjects,
    },
    profiles: fetchProfiles
      ? {
          items: profilesList,
          total: totalProfilesCount,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(totalProfilesCount / limitNum),
        }
      : null,
    projects: fetchProjects
      ? {
          items: projectsList,
          total: totalProjectsCount,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(totalProjectsCount / limitNum),
        }
      : null,
  };
};

/**
 * Retrieve detailed collaborator profile information.
 * FR: FRA29
 */
const getCollaboratorProfileDetails = async (id) => {
  const profile = await prisma.userProfile.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      legalName: true,
      displayName: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
      bio: true,
      experience: true,
      skills: true,
      genres: true,
      portfolioLinks: true,
      socialLinks: true,
      phoneNumber: true,
      openToCollaborate: true,
      isVerified: true,
      identityVerified: true,
      tier: true,
      accountStatus: true,
      marketplaceStatus: true,
      marketplaceStatusReason: true,
      marketplaceModeratedAt: true,
      lastActiveAt: true,
      createdAt: true,
      updatedAt: true,
      collaborations: {
        orderBy: { createdAt: "desc" },
        include: {
          project: {
            select: {
              id: true,
              name: true,
              genre: true,
              status: true,
              visibility: true,
              owner: {
                select: {
                  id: true,
                  displayName: true,
                  email: true,
                },
              },
            },
          },
        },
      },
      ownedProjects: {
        where: { isDeleted: false },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          genre: true,
          status: true,
          visibility: true,
          createdAt: true,
          _count: {
            select: {
              collaborators: true,
              applications: true,
            },
          },
        },
      },
      applications: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          project: {
            select: {
              id: true,
              name: true,
              status: true,
            },
          },
        },
      },
      reportsAgainst: {
        orderBy: { createdAt: "desc" },
        include: {
          reporter: {
            select: {
              id: true,
              displayName: true,
              email: true,
            },
          },
        },
      },
      adminNotes: {
        orderBy: { createdAt: "desc" },
        include: {
          admin: {
            select: {
              id: true,
              email: true,
              role: true,
            },
          },
        },
      },
    },
  });

  if (!profile) {
    throw notFound("Collaborator profile not found", "PROFILE_NOT_FOUND");
  }

  return profile;
};

/**
 * Retrieve detailed project listing information.
 * FR: FRA30
 */
const getProjectPostingDetails = async (id) => {
  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      owner: {
        select: {
          id: true,
          displayName: true,
          legalName: true,
          firstName: true,
          lastName: true,
          email: true,
          avatarUrl: true,
          isVerified: true,
          identityVerified: true,
          tier: true,
        },
      },
      collaborators: {
        where: { isActive: true },
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              email: true,
              avatarUrl: true,
              skills: true,
              isVerified: true,
            },
          },
        },
      },
      applications: {
        orderBy: { createdAt: "desc" },
        include: {
          applicant: {
            select: {
              id: true,
              displayName: true,
              email: true,
              avatarUrl: true,
              skills: true,
              genres: true,
              isVerified: true,
            },
          },
        },
      },
      reports: {
        orderBy: { createdAt: "desc" },
        include: {
          reporter: {
            select: {
              id: true,
              displayName: true,
              email: true,
            },
          },
        },
      },
      adminNotes: {
        orderBy: { createdAt: "desc" },
        include: {
          admin: {
            select: {
              id: true,
              email: true,
              role: true,
            },
          },
        },
      },
    },
  });

  if (!project) {
    throw notFound("Project posting not found", "PROJECT_NOT_FOUND");
  }

  // Application Activity Summary
  const applicationStats = {
    total: project.applications.length,
    pending: project.applications.filter((a) => a.status === "PENDING").length,
    accepted: project.applications.filter((a) => a.status === "ACCEPTED").length,
    rejected: project.applications.filter((a) => a.status === "REJECTED").length,
  };

  return {
    ...project,
    applicationActivity: applicationStats,
  };
};

/**
 * Review reports submitted against marketplace content (profiles & postings).
 * FR: FRA31
 */
const getMarketplaceReports = async (filters = {}) => {
  const { page = 1, limit = 10, targetType = "all", status, search } = filters;
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;
  const skip = (pageNum - 1) * limitNum;

  const where = {};

  if (targetType === "profile") {
    where.reportedUserId = { not: null };
  } else if (targetType === "project") {
    where.projectId = { not: null };
  }

  if (status && status !== "All") {
    where.status = status;
  }

  if (search) {
    where.OR = [
      { reason: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
      { reporter: { email: { contains: search, mode: "insensitive" } } },
      { reporter: { displayName: { contains: search, mode: "insensitive" } } },
      { reportedUser: { displayName: { contains: search, mode: "insensitive" } } },
      { project: { name: { contains: search, mode: "insensitive" } } },
    ];
  }

  const [total, reports] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { createdAt: "desc" },
      include: {
        reporter: {
          select: {
            id: true,
            displayName: true,
            email: true,
            avatarUrl: true,
          },
        },
        reportedUser: {
          select: {
            id: true,
            displayName: true,
            email: true,
            avatarUrl: true,
            accountStatus: true,
          },
        },
        project: {
          select: {
            id: true,
            name: true,
            status: true,
            visibility: true,
            isDeleted: true,
          },
        },
      },
    }),
  ]);

  return {
    reports,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum),
  };
};

/**
 * Retrieve single report details with reported content context.
 * FR: FRA31
 */
const getMarketplaceReportById = async (reportId) => {
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: {
      reporter: {
        select: {
          id: true,
          displayName: true,
          email: true,
          avatarUrl: true,
        },
      },
      reportedUser: {
        select: {
          id: true,
          displayName: true,
          email: true,
          avatarUrl: true,
          bio: true,
          skills: true,
          genres: true,
          accountStatus: true,
          openToCollaborate: true,
        },
      },
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          genre: true,
          status: true,
          visibility: true,
          isDeleted: true,
          owner: {
            select: {
              id: true,
              displayName: true,
              email: true,
            },
          },
        },
      },
    },
  });

  if (!report) {
    throw notFound("Report not found", "REPORT_NOT_FOUND");
  }

  return report;
};

/**
 * Update report status after completing an investigation.
 * FR: FRA31
 */
const updateMarketplaceReportStatus = async (adminId, reportId, status) => {
  const validStatuses = ["OPEN", "REVIEWED", "ACTION_TAKEN", "DISMISSED"];
  if (!validStatuses.includes(status)) {
    throw badRequest(`Invalid report status. Must be one of: ${validStatuses.join(", ")}`, "INVALID_STATUS");
  }

  const existingReport = await prisma.report.findUnique({ where: { id: reportId } });
  if (!existingReport) {
    throw notFound("Report not found", "REPORT_NOT_FOUND");
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedReport = await tx.report.update({
      where: { id: reportId },
      data: { status },
      include: {
        reporter: { select: { id: true, displayName: true, email: true } },
        reportedUser: { select: { id: true, displayName: true } },
        project: { select: { id: true, name: true } },
      },
    });

    await tx.adminAuditLog.create({
      data: {
        adminId,
        action: "MARKETPLACE_REPORT_STATUS_UPDATED",
        targetUserId: existingReport.reportedUserId || null,
        details: {
          reportId,
          previousStatus: existingReport.status,
          newStatus: status,
          targetProjectId: existingReport.projectId || null,
        },
      },
    });

    return updatedReport;
  });

  return result;
};

/**
 * Add an internal administrative note to marketplace content (profile or project).
 * FR: FRA31
 */
const addMarketplaceNote = async (adminId, payload) => {
  const { content, targetUserId, targetProjectId } = payload;

  if (!targetUserId && !targetProjectId) {
    throw badRequest("Either targetUserId or targetProjectId must be provided", "TARGET_REQUIRED");
  }

  if (targetUserId) {
    const user = await prisma.userProfile.findUnique({ where: { id: targetUserId } });
    if (!user) throw notFound("Target user profile not found", "PROFILE_NOT_FOUND");
  }

  if (targetProjectId) {
    const project = await prisma.project.findUnique({ where: { id: targetProjectId } });
    if (!project) throw notFound("Target project posting not found", "PROJECT_NOT_FOUND");
  }

  const note = await prisma.adminNote.create({
    data: {
      adminId,
      targetUserId: targetUserId || null,
      targetProjectId: targetProjectId || null,
      content,
    },
    include: {
      admin: {
        select: {
          id: true,
          email: true,
          role: true,
        },
      },
    },
  });

  await prisma.adminAuditLog.create({
    data: {
      adminId,
      action: "MARKETPLACE_ADMIN_NOTE_ADDED",
      targetUserId: targetUserId || null,
      details: {
        noteId: note.id,
        targetProjectId: targetProjectId || null,
      },
    },
  });

  return note;
};

const PROFILE_ACTIONS = {
  // marketplaceStatus only: the account itself keeps working (login, projects, payments).
  RESTRICT: { status: "RESTRICTED", openToCollaborate: false },
  HIDE: { status: "HIDDEN", openToCollaborate: false },
  REMOVE: { status: "REMOVED", openToCollaborate: false },
  RESTORE: { status: "ACTIVE", openToCollaborate: true },
};

const PROJECT_ACTIONS = {
  RESTRICT: { status: "RESTRICTED", openToCollaborators: false },
  HIDE: { status: "HIDDEN", openToCollaborators: false },
  REMOVE: { status: "REMOVED", openToCollaborators: false },
  RESTORE: { status: "ACTIVE" },
};

const PAST = { RESTRICT: "restricted", HIDE: "hidden", REMOVE: "removed", RESTORE: "restored", APPROVE: "approved", REJECT: "rejected" };

/**
 * Moderate a collaborator's marketplace listing: RESTRICT | HIDE | REMOVE | RESTORE.
 * Changes UserProfile.marketplaceStatus only; the account status is untouched.
 * (Account-level suspension/ban lives under /admin/users/:id/moderate.)
 * SUSPEND is accepted as a legacy alias for REMOVE.
 */
const moderateCollaboratorProfile = async (adminId, profileId, payload, ipAddress = null, userAgent = null) => {
  const action = String(payload.action || "").toUpperCase() === "SUSPEND" ? "REMOVE" : String(payload.action || "").toUpperCase();
  const { reason, notes, notifyUser: shouldNotify = true } = payload;
  const plan = PROFILE_ACTIONS[action];
  if (!plan) throw badRequest("Invalid moderation action for profile", "INVALID_ACTION");

  const profile = await prisma.userProfile.findUnique({
    where: { id: profileId },
    select: { id: true, displayName: true, email: true, accountStatus: true, openToCollaborate: true, marketplaceStatus: true },
  });
  if (!profile) throw notFound("Collaborator profile not found", "PROFILE_NOT_FOUND");
  if (profile.marketplaceStatus === plan.status) {
    throw conflict(`Profile marketplace status is already ${plan.status}`, "NO_CHANGE");
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedProfile = await tx.userProfile.update({
      where: { id: profileId },
      data: {
        marketplaceStatus: plan.status,
        marketplaceStatusReason: action === "RESTORE" ? null : reason,
        marketplaceModeratedAt: new Date(),
        openToCollaborate: plan.openToCollaborate,
      },
      select: {
        id: true,
        displayName: true,
        email: true,
        accountStatus: true,
        openToCollaborate: true,
        marketplaceStatus: true,
        marketplaceStatusReason: true,
        marketplaceModeratedAt: true,
      },
    });

    await logAdminAction(
      {
        adminId,
        action: `MARKETPLACE_PROFILE_${action}`,
        targetUserId: profileId,
        targetType: ADMIN_AUDIT_TARGETS.USER,
        targetId: profileId,
        reason,
        details: {
          actionPerformed: action,
          reason,
          notes: notes || null,
          previousMarketplaceStatus: profile.marketplaceStatus,
          newMarketplaceStatus: plan.status,
          previousOpenToCollaborate: profile.openToCollaborate,
          newOpenToCollaborate: plan.openToCollaborate,
        },
        ipAddress,
        userAgent,
      },
      tx
    );

    return updatedProfile;
  });

  if (shouldNotify) {
    await notifyUser({
      userId: profileId,
      title: `Marketplace profile ${PAST[action]}`,
      message:
        action === "RESTORE"
          ? "Your marketplace profile is visible again."
          : `Your marketplace profile was ${PAST[action]} by moderation. Reason: ${reason}`,
      type: "CONTENT_MODERATED",
      email: action !== "RESTORE",
    });
  }

  return result;
};

/**
 * Moderate a project posting: RESTRICT | HIDE | REMOVE | RESTORE set
 * Project.moderationStatus (the project itself is never deleted, so its
 * workspace, escrow and history stay intact). APPROVE | REJECT set the
 * listing approval status.
 */
const moderateProjectPosting = async (adminId, projectId, payload, ipAddress = null, userAgent = null) => {
  const action = String(payload.action || "").toUpperCase();
  const { reason, notes, notifyOwner = true } = payload;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      owner: { select: { id: true, displayName: true, email: true } },
      collaborators: { where: { isActive: true }, select: { userId: true } },
    },
  });
  if (!project) throw notFound("Project posting not found", "PROJECT_NOT_FOUND");

  let updateData;
  if (PROJECT_ACTIONS[action]) {
    const plan = PROJECT_ACTIONS[action];
    if (project.moderationStatus === plan.status) {
      throw conflict(`Project moderation status is already ${plan.status}`, "NO_CHANGE");
    }
    updateData = {
      moderationStatus: plan.status,
      moderationReason: action === "RESTORE" ? null : reason,
      moderatedAt: new Date(),
      moderatedByAdminId: adminId,
      ...(plan.openToCollaborators === false ? { openToCollaborators: false } : {}),
    };
  } else if (action === "APPROVE" || action === "REJECT") {
    const existingMeta = project.metadata && typeof project.metadata === "object" ? project.metadata : {};
    updateData = { metadata: { ...existingMeta, listingApprovalStatus: action === "APPROVE" ? "APPROVED" : "REJECTED" } };
  } else {
    throw badRequest("Invalid moderation action for project posting", "INVALID_ACTION");
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedProject = await tx.project.update({
      where: { id: projectId },
      data: updateData,
      select: {
        id: true,
        name: true,
        visibility: true,
        status: true,
        isDeleted: true,
        openToCollaborators: true,
        ownerId: true,
        moderationStatus: true,
        moderationReason: true,
        moderatedAt: true,
        metadata: true,
      },
    });

    await logAdminAction(
      {
        adminId,
        action: `MARKETPLACE_PROJECT_${action}`,
        targetUserId: project.ownerId,
        targetType: ADMIN_AUDIT_TARGETS.PROJECT,
        targetId: projectId,
        reason,
        details: {
          targetProjectId: projectId,
          projectName: project.name,
          actionPerformed: action,
          reason,
          notes: notes || null,
          previousState: {
            moderationStatus: project.moderationStatus,
            openToCollaborators: project.openToCollaborators,
          },
          newState: {
            moderationStatus: updatedProject.moderationStatus,
            openToCollaborators: updatedProject.openToCollaborators,
          },
        },
        ipAddress,
        userAgent,
      },
      tx
    );

    return updatedProject;
  });

  if (notifyOwner) {
    const verb = PAST[action];
    await notifyUser({
      userId: project.ownerId,
      title: `Project posting ${verb}`,
      message: `Your project posting "${project.name}" was ${verb} by moderation.${reason ? ` Reason: ${reason}` : ""}`,
      type: "CONTENT_MODERATED",
      link: `/projects/${projectId}`,
      email: !["RESTORE", "APPROVE"].includes(action),
    });
    const others = project.collaborators.map((c) => c.userId).filter((id) => id !== project.ownerId);
    if (["RESTRICT", "HIDE", "REMOVE", "RESTORE"].includes(action) && others.length) {
      await notifyUsers(others, {
        title: `Project posting ${verb}`,
        message: `The project "${project.name}" was ${verb} by moderation.`,
        type: "CONTENT_MODERATED",
        link: `/projects/${projectId}`,
      });
    }
  }

  await publishEvent(EVENT_TYPES.PROJECT_UPDATED, {
    projectId,
    action: `MARKETPLACE_${action}`,
    reason,
  });

  return result;
};

/**
 * View marketplace audit history
 */
const getMarketplaceAuditHistory = async (query = {}) => {
  const { page = 1, limit = 10, search, targetType = "all", targetUserId, targetProjectId, action } = query;
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 10;
  const skip = (pageNum - 1) * limitNum;

  const where = {
    action: { startsWith: "MARKETPLACE_" },
  };

  if (targetType === "profile") {
    where.action = { startsWith: "MARKETPLACE_PROFILE_" };
  } else if (targetType === "project") {
    where.action = { startsWith: "MARKETPLACE_PROJECT_" };
  }
  if (action) where.action = String(action).toUpperCase();
  if (targetUserId) where.targetUserId = targetUserId;
  if (targetProjectId) {
    where.AND = [
      { OR: [{ targetType: ADMIN_AUDIT_TARGETS.PROJECT, targetId: targetProjectId }, { details: { path: ["targetProjectId"], equals: targetProjectId } }] },
    ];
  }

  if (search) {
    where.OR = [
      { action: { contains: search, mode: "insensitive" } },
      { admin: { email: { contains: search, mode: "insensitive" } } },
      { targetUser: { displayName: { contains: search, mode: "insensitive" } } },
      { targetUser: { email: { contains: search, mode: "insensitive" } } },
    ];
  }

  const [total, auditLogs] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({
      where,
      skip,
      take: limitNum,
      orderBy: { createdAt: "desc" },
      include: {
        admin: {
          select: {
            id: true,
            email: true,
            role: true,
          },
        },
        targetUser: {
          select: {
            id: true,
            displayName: true,
            email: true,
          },
        },
      },
    }),
  ]);

  return {
    auditLogs: auditLogs.map((log) => ({
      ...log,
      reason: log.reason ?? log.details?.reason ?? null,
      notes: log.details?.notes ?? null,
      targetProjectId: log.targetType === ADMIN_AUDIT_TARGETS.PROJECT ? log.targetId : log.details?.targetProjectId ?? null,
    })),
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum),
  };
};

module.exports = {
  getMarketplaceListings,
  getCollaboratorProfileDetails,
  getProjectPostingDetails,
  getMarketplaceReports,
  getMarketplaceReportById,
  updateMarketplaceReportStatus,
  addMarketplaceNote,
  moderateCollaboratorProfile,
  moderateProjectPosting,
  getMarketplaceAuditHistory,
};
