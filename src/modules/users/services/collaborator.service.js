const prisma = require("../../../config/prismaClient");
const { publishEvent } = require("../../../events/publisher");
const EVENT_TYPES = require("../../../events/eventTypes");
const { Prisma } = require("@prisma/client");
const {
  withCardDisplayName,
  effectiveCollaboratorSort,
  toActivityDay,
  visibleCardStats,
  DEFAULT_PAGE_LIMIT,
} = require("../../../helpers/collaboratorCard");
const { escapeLikePattern } = require("../../../helpers/likePattern");
const {
  getPlatformGeneralSettings,
  getPlatformMarketplaceSettings,
  getPlatformUserSettings,
} = require("../../../services/platformSettings.service");

// Account states hidden from the directory.
const HIDDEN_ACCOUNT_STATUSES = Prisma.sql`('DEACTIVATED', 'DELETED', 'SUSPENDED', 'BANNED')`;

// Visible endorsements: approved by admins and not hidden by the recipient.
const VISIBLE_ENDORSEMENT = Prisma.sql`e."recipientId" = u.id AND e."isApproved" = true AND e."isHidden" = false`;

const SORT_ORDER = {
  newest: Prisma.sql`"createdAt" DESC, id`,
  rating: Prisma.sql`"averageRating" DESC NULLS LAST, "testimonialCount" DESC, "createdAt" DESC, id`,
  projects: Prisma.sql`"projectCount" DESC, "createdAt" DESC, id`,
  endorsements: Prisma.sql`"endorsementCount" DESC, "createdAt" DESC, id`,
  active: Prisma.sql`"lastActiveAt" DESC, id`,
};

const CARD_SELECT = {
  id: true,
  displayName: true,
  legalName: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  bio: true,
  role: true,
  primaryRoles: true,
  specializations: true,
  experience: true,
  skills: true,
  genres: true,
  openToCollaborate: true,
  identityVerified: true,
  tier: true,
  createdAt: true,
};

/** IDs of the user's accepted connections. */
const getConnectedUserIds = async (userId) => {
  const connections = await prisma.userConnection.findMany({
    where: {
      status: "ACCEPTED",
      OR: [{ senderId: userId }, { receiverId: userId }],
    },
    select: { senderId: true, receiverId: true },
  });
  return connections.map((c) => (c.senderId === userId ? c.receiverId : c.senderId));
};

/** SQL conditions on "UserProfile" u for the directory filters. */
const buildCollaboratorConditions = ({ ids, excludeUserId, openFilter, name, skills, genres, role, verified, activeWithinDays }) => {
  const conditions = [
    Prisma.sql`u."accountStatus"::text NOT IN ${HIDDEN_ACCOUNT_STATUSES}`,
    // Profiles an admin restricted, hid or removed from the marketplace stay out of the directory.
    Prisma.sql`u."marketplaceStatus"::text = 'ACTIVE'`,
  ];

  if (ids) conditions.push(Prisma.sql`u.id IN (${Prisma.join(ids)})`);
  if (excludeUserId) conditions.push(Prisma.sql`u.id <> ${excludeUserId}`);
  if (openFilter !== undefined) conditions.push(Prisma.sql`u."openToCollaborate" = ${openFilter}`);
  if (verified !== undefined) conditions.push(Prisma.sql`u."identityVerified" = ${verified}`);

  if (activeWithinDays) {
    const since = new Date(Date.now() - activeWithinDays * 24 * 60 * 60 * 1000);
    conditions.push(Prisma.sql`u."lastActiveAt" >= ${since}`);
  }

  if (name) {
    const pattern = `%${escapeLikePattern(name)}%`;
    conditions.push(Prisma.sql`(
      u."displayName" ILIKE ${pattern} OR u."firstName" ILIKE ${pattern}
      OR u."lastName" ILIKE ${pattern} OR u."legalName" ILIKE ${pattern}
    )`);
  }

  // Exact skill/genre, ignoring case: "mixing" finds "Mixing".
  if (skills) {
    conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM unnest(u.skills) AS s WHERE lower(s) = ANY(${skills}::text[]))`);
  }
  if (genres) {
    conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM unnest(u.genres) AS g WHERE lower(g) = ANY(${genres}::text[]))`);
  }

  // Any of the roles, as a keyword: "producer" finds "Music Producer" in the
  // profile's primary roles, specializations, role or experience, or an exact skill.
  if (role) {
    const patterns = role.map((term) => `%${escapeLikePattern(term)}%`);
    conditions.push(Prisma.sql`(
      EXISTS (SELECT 1 FROM unnest(u."primaryRoles" || u.specializations) AS r WHERE r ILIKE ANY(${patterns}::text[]))
      OR u.role ILIKE ANY(${patterns}::text[])
      OR u.experience ILIKE ANY(${patterns}::text[])
      OR EXISTS (SELECT 1 FROM unnest(u.skills) AS s WHERE lower(s) = ANY(${role}::text[]))
    )`);
  }

  return Prisma.join(conditions, " AND ");
};

/**
 * Collaborator directory: filtered profiles with rating and activity numbers.
 * Used by the marketplace (every open profile) and "my connections".
 *
 * Returns a plain array when neither page nor limit is given (every match), or
 * `{ collaborators, meta }` when they are.
 *
 * @param {object} filters - parsed collaboratorListQuerySchema plus excludeUserId / connectedToUserId
 */
const listCollaborators = async (filters = {}) => {
  const {
    name,
    skills,
    genres,
    role,
    openToCollaborate,
    verified,
    minRating,
    activeWithinDays,
    sort = "newest",
    page,
    limit,
    excludeUserId,
    connectedToUserId,
  } = filters;

  const [generalSettings, marketplaceSettings] = await Promise.all([
    getPlatformGeneralSettings(),
    getPlatformMarketplaceSettings(),
  ]);

  if (!connectedToUserId && !generalSettings.enableMarketplace) {
    throw new Error("Marketplace is currently disabled by administrator.");
  }

  if (!connectedToUserId && (name || role) && !marketplaceSettings.searchEnabled) {
    throw new Error("Search is currently disabled on the marketplace.");
  }

  if (!connectedToUserId && skills && !marketplaceSettings.enableSkillBasedSearch) {
    throw new Error(
      "Skill-based search is currently disabled by administrator."
    );
  }

  const showRatings = marketplaceSettings.showCollaboratorRatings;
  const appliedSort = effectiveCollaboratorSort(sort, showRatings);
  const paginated = page !== undefined || limit !== undefined;
  const pageNumber = page || 1;
  const pageSize = limit || DEFAULT_PAGE_LIMIT;
  const emptyResult = () =>
    paginated
      ? { collaborators: [], meta: { total: 0, page: pageNumber, limit: pageSize, totalPages: 0, sort: appliedSort } }
      : [];

  let ids;
  if (connectedToUserId) {
    ids = await getConnectedUserIds(connectedToUserId);
    if (ids.length === 0) return emptyResult();
  }

  // Default to showing only users who are open to collaborate unless specified otherwise.
  // Fall back to defaultCollaboratorVisibility when caller doesn't pass a filter.
  let openFilter;
  if (openToCollaborate !== undefined) {
    openFilter = openToCollaborate === "all" ? undefined : openToCollaborate === "true" || openToCollaborate === true;
  } else if (!connectedToUserId) {
    const defaultVis = marketplaceSettings.defaultCollaboratorVisibility || "all";
    openFilter = defaultVis === "all" ? undefined : true;
  }

  const where = buildCollaboratorConditions({
    ids,
    excludeUserId,
    openFilter,
    name,
    skills,
    genres,
    role,
    verified,
    activeWithinDays,
  });
  // A rating filter means nothing while ratings are hidden, so it is ignored then.
  const ratingFilter =
    minRating !== undefined && showRatings ? Prisma.sql`WHERE "averageRating" >= ${minRating}` : Prisma.empty;
  const pageClause = paginated ? Prisma.sql`LIMIT ${pageSize} OFFSET ${(pageNumber - 1) * pageSize}` : Prisma.empty;

  const matched = Prisma.sql`
    WITH matched AS (
      SELECT
        u.id,
        u."createdAt",
        u."lastActiveAt",
        (SELECT AVG(e.rating)::float FROM "Endorsement" e
          WHERE ${VISIBLE_ENDORSEMENT} AND e.type = 'TESTIMONIAL' AND e.rating IS NOT NULL) AS "averageRating",
        (SELECT COUNT(*)::int FROM "Endorsement" e
          WHERE ${VISIBLE_ENDORSEMENT} AND e.type = 'TESTIMONIAL') AS "testimonialCount",
        (SELECT COUNT(*)::int FROM "Endorsement" e WHERE ${VISIBLE_ENDORSEMENT}) AS "endorsementCount",
        (SELECT COUNT(*)::int FROM "Project" p
          WHERE p.status = 'COMPLETED' AND p."isDeleted" = false
            AND (p."ownerId" = u.id OR EXISTS (
              SELECT 1 FROM "ProjectCollaborator" pc
              WHERE pc."projectId" = p.id AND pc."userId" = u.id AND pc."inviteStatus" = 'ACCEPTED'
            ))) AS "projectCount"
      FROM "UserProfile" u
      WHERE ${where}
    )
  `;

  const rows = await prisma.$queryRaw`
    ${matched}
    SELECT *, COUNT(*) OVER()::int AS "total"
    FROM matched
    ${ratingFilter}
    ORDER BY ${SORT_ORDER[appliedSort]}
    ${pageClause}
  `;

  if (rows.length === 0) {
    if (!paginated || pageNumber === 1) return emptyResult();
    // Past the last page: still report the total.
    const [{ total }] = await prisma.$queryRaw`${matched} SELECT COUNT(*)::int AS total FROM matched ${ratingFilter}`;
    return {
      collaborators: [],
      meta: { total, page: pageNumber, limit: pageSize, totalPages: Math.ceil(total / pageSize), sort: appliedSort },
    };
  }

  const profiles = await prisma.userProfile.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    select: CARD_SELECT,
  });
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const settings = {
    showCollaboratorRatings: showRatings,
    showCollaboratorReviews: marketplaceSettings.showCollaboratorReviews,
  };

  const collaborators = rows
    .filter((row) => profileById.has(row.id))
    .map((row) => ({
      ...withCardDisplayName(profileById.get(row.id)),
      lastActiveAt: toActivityDay(row.lastActiveAt),
      ...visibleCardStats(row, settings),
    }));

  if (!paginated) return collaborators;

  const total = rows[0].total;
  return {
    collaborators,
    meta: { total, page: pageNumber, limit: pageSize, totalPages: Math.ceil(total / pageSize), sort: appliedSort },
  };
};

/**
 * Retrieve detailed profile details of a collaborator including portfolio,
 * collaboration history, and endorsements.
 */
const getCollaboratorDetails = async (userId) => {
  // Decides whether review text, star ratings and the endorsement count are shown.
  const marketplaceSettings = await getPlatformMarketplaceSettings();

  const profile = await prisma.userProfile.findUnique({
    where: { id: userId },
    select: {
      id: true,
      displayName: true,
      legalName: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
      bio: true,
      role: true,
      primaryRoles: true,
      specializations: true,
      identityVerified: true,
      experience: true,
      skills: true,
      genres: true,
      portfolioLinks: true,
      socialLinks: true,
      openToCollaborate: true,
      tier: true,
      createdAt: true,
    },
  });

  if (!profile) return null;

  // 1. Portfolio: Completed projects where they were collaborators
  const portfolioEntries = await prisma.projectCollaborator.findMany({
    where: {
      userId,
      project: { status: "COMPLETED" },
    },
    include: {
      project: {
        include: {
          collaborators: {
            include: {
              user: {
                select: {
                  id: true,
                  displayName: true,
                  firstName: true,
                  lastName: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const portfolio = portfolioEntries.map((entry) => ({
    projectId: entry.projectId,
    projectName: entry.project.name,
    role: entry.contributionRole || entry.role || "Collaborator",
    completedMusicLink: entry.completedMusicLink,
    isPinned: entry.isPinned,
    startDate: entry.project.startDate || entry.createdAt,
    endDate: entry.project.endDate || entry.project.updatedAt,
    collaborators: entry.project.collaborators.map((c) => ({
      userId: c.user.id,
      name: c.user.displayName || `${c.user.firstName} ${c.user.lastName}`,
    })),
  }));

  // 2. Collaboration History: All projects (owned + collaborated)
  const ownedProjects = await prisma.project.findMany({
    where: { ownerId: userId },
    select: { id: true, name: true, status: true, createdAt: true },
  });

  const collaboratorProjects = await prisma.projectCollaborator.findMany({
    where: { userId },
    include: {
      project: {
        select: { id: true, name: true, status: true, createdAt: true },
      },
    },
  });

  // Calculate project statistics
  const allProjects = [];
  const projectIds = new Set();

  ownedProjects.forEach((p) => {
    projectIds.add(p.id);
    allProjects.push({
      id: p.id,
      name: p.name,
      status: p.status,
      role: "Owner",
      startDate: p.createdAt,
    });
  });

  collaboratorProjects.forEach((cp) => {
    if (!projectIds.has(cp.project.id)) {
      projectIds.add(cp.project.id);
      allProjects.push({
        id: cp.project.id,
        name: cp.project.name,
        status: cp.project.status,
        role: cp.contributionRole || cp.role || "Collaborator",
        startDate: cp.project.createdAt,
      });
    }
  });

  const history = {
    totalProjectsCount: allProjects.length,
    completedProjectsCount: allProjects.filter((p) => p.status === "COMPLETED")
      .length,
    activeProjectsCount: allProjects.filter(
      (p) => p.status === "ACTIVE" || p.status === "IN_PROGRESS"
    ).length,
    projects: allProjects.sort(
      (a, b) => new Date(b.startDate) - new Date(a.startDate)
    ),
  };

  // 3. Endorsements: Received endorsements
  const endorsements = await prisma.endorsement.findMany({
    where: { recipientId: userId, isApproved: true, isHidden: false },
    include: {
      endorser: {
        select: {
          id: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
        },
      },
      project: {
        select: { id: true, name: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return {
    ...withCardDisplayName(profile),
    portfolio,
    history,
    endorsements: endorsements.map((e) => ({
      id: e.id,
      type: e.type,
      skill: e.skill,
      // Redact review text and star ratings if admin has disabled them
      content: marketplaceSettings.showCollaboratorReviews ? e.content : null,
      rating: marketplaceSettings.showCollaboratorRatings ? e.rating : null,
      createdAt: e.createdAt,
      endorser: {
        userId: e.endorser.id,
        name:
          e.endorser.displayName ||
          `${e.endorser.firstName} ${e.endorser.lastName}`,
        avatarUrl: e.endorser.avatarUrl,
      },
      project: e.project ? { id: e.project.id, name: e.project.name } : null,
    })),
    // Omit endorsement count (rating indicator) if admin disabled ratings
    endorsementCount: marketplaceSettings.showCollaboratorRatings
      ? endorsements.length
      : null,
  };
};

/**
 * Update availability status for a collaborator.
 */
const updateAvailabilityStatus = async (userId, openToCollaborate) => {
  if (openToCollaborate === true) {
    const [generalSettings, marketplaceSettings, userSettings] =
      await Promise.all([
        getPlatformGeneralSettings(),
        getPlatformMarketplaceSettings(),
        getPlatformUserSettings(),
      ]);

    if (!generalSettings.enableMarketplace) {
      throw new Error("Marketplace is currently disabled by administrator.");
    }

    if (!marketplaceSettings.allowSellerRegistrations) {
      throw new Error(
        "Seller and collaborator listings are currently disabled on the marketplace."
      );
    }

    if (userSettings.verificationToSellOnMarketplace) {
      const user = await prisma.userProfile.findUnique({
        where: { id: userId },
        select: { identityVerified: true },
      });
      if (!user || !user.identityVerified) {
        throw new Error(
          "Identity verification is required before listing yourself as open to collaborate on the marketplace."
        );
      }
    }
  }
  // ───────────────────────────────────────────────────────────────────────────

  const oldProfile = await prisma.userProfile.findUnique({
    where: { id: userId },
    select: { openToCollaborate: true },
  });

  if (!oldProfile) return null;

  const updatedProfile = await prisma.userProfile.update({
    where: { id: userId },
    data: { openToCollaborate },
  });

  // Publish event for notifications
  await publishEvent(EVENT_TYPES.AVAILABILITY_STATUS_UPDATED, {
    userId,
    openToCollaborate,
  });

  return updatedProfile;
};

/**
 * Retrieve list of all unique skills currently present in user profiles.
 */
const getUniqueSkills = async () => {
  const profiles = await prisma.userProfile.findMany({
    select: { skills: true },
  });

  const skillsSet = new Set();
  profiles.forEach(p => {
    if (p.skills) {
      p.skills.forEach(s => skillsSet.add(s.trim()));
    }
  });

  return Array.from(skillsSet).sort();
};


const DEFAULT_GENRES = [
  "Afrobeats",
  "Amapiano",
  "R&B",
  "Electronic",
  "Hip-Hop",
  "Jazz",
  "Folk",
  "Ambient",
  "Pop",
  "Classical",
  "Cinematic",
  "Rock",
  "Gospel",
  "Reggae",
  "Dancehall",
  "Highlife",
  "Country",
  "Blues",
  "Soul",
  "Trap"
];

const getUniqueGenres = async () => {
  const profiles = await prisma.userProfile.findMany({
    select: { genres: true },
  });

  const genresSet = new Set(DEFAULT_GENRES);
  profiles.forEach(p => {
    if (p.genres) {
      p.genres.forEach(g => {
        if (g && g.trim()) genresSet.add(g.trim());
      });
    }
  });

  return Array.from(genresSet).sort();
};

module.exports = {
  listCollaborators,
  getCollaboratorDetails,
  updateAvailabilityStatus,
  getUniqueSkills,
  getUniqueGenres,
};
