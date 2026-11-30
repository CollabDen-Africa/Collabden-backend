/**
 * Query builders for the dashboard search bar. Pure (no Prisma client), so the
 * access rules can be unit tested. Every group is scoped to what the user can
 * already open: projects they own or actively collaborate on, and people they
 * work with or are connected to.
 */

const SEARCH_TYPES = ["projects", "collaborators", "agreements", "tasks", "files"];

// Prisma passes `contains` straight into ILIKE, so escape LIKE wildcards to
// make "%" and "_" match literally instead of matching everything.
const escapeLikePattern = (value) => value.replace(/[\\%_]/g, "\\$&");

const contains = (q) => ({ contains: escapeLikePattern(q), mode: "insensitive" });

// Same rule as requireProjectAccess: owner, or an active collaborator.
const buildAccessibleProjectWhere = (userId) => ({
  isDeleted: false,
  OR: [
    { ownerId: userId },
    { collaborators: { some: { userId, isActive: true } } },
  ],
});

const projectSummarySelect = { id: true, name: true };

const buildSearchQueries = (userId, q, take) => {
  const accessibleProject = buildAccessibleProjectWhere(userId);

  return {
    projects: {
      where: {
        AND: [
          accessibleProject,
          { OR: [{ name: contains(q) }, { description: contains(q) }] },
        ],
      },
      select: {
        id: true,
        name: true,
        description: true,
        genre: true,
        status: true,
        coverImageUrl: true,
        ownerId: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take,
    },

    collaborators: {
      where: {
        id: { not: userId },
        accountStatus: "ACTIVE",
        AND: [
          {
            OR: [
              // Active collaborators on projects the user can access
              { collaborations: { some: { isActive: true, project: accessibleProject } } },
              // Owners of projects the user collaborates on
              { ownedProjects: { some: { isDeleted: false, collaborators: { some: { userId, isActive: true } } } } },
              // Accepted connections, in either direction
              { sentRequests: { some: { receiverId: userId, status: "ACCEPTED" } } },
              { receivedRequests: { some: { senderId: userId, status: "ACCEPTED" } } },
            ],
          },
          {
            OR: [
              { displayName: contains(q) },
              { firstName: contains(q) },
              { lastName: contains(q) },
            ],
          },
        ],
      },
      select: {
        id: true,
        displayName: true,
        displayNameMode: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        role: true,
      },
      orderBy: { displayName: "asc" },
      take,
    },

    agreements: {
      where: {
        project: accessibleProject,
        title: contains(q),
        // FR96: hide agreements the owner has explicitly hidden from this user
        NOT: { permissions: { some: { userId, canView: false } } },
      },
      select: {
        id: true,
        title: true,
        status: true,
        projectId: true,
        project: { select: projectSummarySelect },
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take,
    },

    tasks: {
      where: {
        project: accessibleProject,
        OR: [{ title: contains(q) }, { description: contains(q) }],
      },
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        projectId: true,
        project: { select: projectSummarySelect },
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take,
    },

    files: {
      where: {
        project: accessibleProject,
        name: contains(q),
      },
      select: {
        id: true,
        name: true,
        type: true,
        size: true,
        projectId: true,
        project: { select: projectSummarySelect },
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
      take,
    },
  };
};

module.exports = {
  SEARCH_TYPES,
  escapeLikePattern,
  buildAccessibleProjectWhere,
  buildSearchQueries,
};
