const { Router } = require("express");
const {
  getCollaborators,
  getConnectedCollaborators,
  getCollaboratorById,
  updateAvailability,
  listSkills,
  listGenres,
} = require("../controllers/collaborator.controller");
const { authMiddleware } = require("../../../middleware/auth.middleware");
const validateRequest = require("../../../middleware/validateRequest");
const { updateAvailabilitySchema } = require("../../../schemas/collaborator.schema");

const router = Router();

/**
 * @swagger
 * components:
 *   schemas:
 *     CollaboratorCard:
 *       type: object
 *       description: |
 *         A profile in the collaborator directory. Contact details (email) are never included.
 *         `displayName` is always set: it falls back to the legal name, then first and last name,
 *         then "CollabDen member".
 *       properties:
 *         id: { type: string }
 *         displayName: { type: string, example: "Demo Keys" }
 *         legalName: { type: string, nullable: true }
 *         firstName: { type: string, nullable: true }
 *         lastName: { type: string, nullable: true }
 *         avatarUrl: { type: string, nullable: true }
 *         bio: { type: string, nullable: true }
 *         role: { type: string, nullable: true, example: "Producer" }
 *         primaryRoles: { type: array, items: { type: string }, example: ["Producer", "Mixing Engineer"] }
 *         specializations: { type: array, items: { type: string }, example: ["Afrobeats production"] }
 *         experience: { type: string, nullable: true }
 *         skills: { type: array, items: { type: string } }
 *         genres: { type: array, items: { type: string } }
 *         openToCollaborate: { type: boolean }
 *         identityVerified: { type: boolean }
 *         tier: { type: string }
 *         createdAt: { type: string, format: date-time }
 *         lastActiveAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *           description: Day of last activity (midnight UTC); the time of day is not exposed
 *         averageRating:
 *           type: number
 *           nullable: true
 *           example: 4.7
 *           description: Average of visible testimonial ratings, 1 decimal. null without ratings or while the admin hides ratings.
 *         testimonialCount:
 *           type: integer
 *           nullable: true
 *           description: Visible testimonials. null while the admin hides reviews.
 *         endorsementCount:
 *           type: integer
 *           nullable: true
 *           description: Visible endorsements (skill and testimonial). null while the admin hides ratings.
 *         projectCount:
 *           type: integer
 *           description: Completed projects the user owned or was an accepted collaborator on
 */

/**
 * @swagger
 * /api/v1/user/collaborators:
 *   get:
 *     summary: Collaborator directory with filters, sorting, ratings and activity numbers
 *     description: |
 *       Lists profiles other than the caller's. Deactivated, deleted, suspended and banned accounts are left out.
 *     tags: [Collaborators]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         description: Search by display name, legal name, first name or last name (case-insensitive, partial)
 *       - in: query
 *         name: skills
 *         schema:
 *           type: string
 *         description: Comma-separated skills, any of them. Case-insensitive exact match ("mixing" finds "Mixing").
 *       - in: query
 *         name: genres
 *         schema:
 *           type: string
 *         description: Comma-separated genres, any of them. Case-insensitive exact match.
 *       - in: query
 *         name: role
 *         schema:
 *           type: string
 *         description: |
 *           Comma-separated roles, any of them. Case-insensitive keyword match against primaryRoles,
 *           specializations, role and experience ("producer" finds "Music Producer"), or an exact skill.
 *       - in: query
 *         name: openToCollaborate
 *         schema:
 *           type: string
 *           enum: [true, false, all]
 *         description: Availability filter. Defaults to the admin's default collaborator visibility.
 *       - in: query
 *         name: verified
 *         schema:
 *           type: string
 *           enum: [true, false]
 *         description: Only identity-verified (true) or unverified (false) profiles
 *       - in: query
 *         name: minRating
 *         schema:
 *           type: number
 *           minimum: 1
 *           maximum: 5
 *         description: Minimum average testimonial rating. Ignored while the admin hides ratings.
 *       - in: query
 *         name: activeWithinDays
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 365
 *         description: Only profiles active in the last N days
 *       - in: query
 *         name: sort
 *         schema:
 *           type: string
 *           enum: [newest, rating, projects, endorsements, active]
 *           default: newest
 *         description: |
 *           `rating` = highest average rating (unrated last), `projects` = most completed projects,
 *           `endorsements` = most endorsements, `active` = most recently active.
 *           `rating` and `endorsements` fall back to `newest` while the admin hides ratings.
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *         description: Send page or limit to get a paginated `{ collaborators, meta }` response
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *     responses:
 *       200:
 *         description: |
 *           Without page or limit: an array of every matching collaborator (kept for existing clients).
 *           With page or limit: `{ collaborators, meta: { total, page, limit, totalPages, sort } }`.
 *         content:
 *           application/json:
 *             schema:
 *               oneOf:
 *                 - type: array
 *                   items:
 *                     $ref: '#/components/schemas/CollaboratorCard'
 *                 - type: object
 *                   properties:
 *                     collaborators:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/CollaboratorCard'
 *                     meta:
 *                       type: object
 *                       properties:
 *                         total: { type: integer, example: 42 }
 *                         page: { type: integer, example: 1 }
 *                         limit: { type: integer, example: 20 }
 *                         totalPages: { type: integer, example: 3 }
 *                         sort: { type: string, example: rating, description: The sort actually applied }
 *       400:
 *         description: Invalid query (bad sort, minRating, page, limit, verified, activeWithinDays or too many terms)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 */
// The controller excludes req.user.id from marketplace results. Authentication is
// required here so that identity is available for every marketplace request.
router.get("/", authMiddleware, getCollaborators);

/**
 * @swagger
 * /api/v1/user/collaborators/connected:
 *   get:
 *     summary: The caller's accepted connections, with the same filters, sorting and fields as the directory
 *     tags: [Collaborators]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: name
 *         schema:
 *           type: string
 *         description: Search by display name, legal name, first name or last name (case-insensitive, partial)
 *       - in: query
 *         name: skills
 *         schema:
 *           type: string
 *         description: Comma-separated skills, any of them. Case-insensitive exact match ("mixing" finds "Mixing").
 *       - in: query
 *         name: genres
 *         schema:
 *           type: string
 *         description: Comma-separated genres, any of them. Case-insensitive exact match.
 *       - in: query
 *         name: role
 *         schema:
 *           type: string
 *         description: |
 *           Comma-separated roles, any of them. Case-insensitive keyword match against primaryRoles,
 *           specializations, role and experience ("producer" finds "Music Producer"), or an exact skill.
 *       - in: query
 *         name: openToCollaborate
 *         schema:
 *           type: string
 *           enum: [true, false, all]
 *         description: Availability filter. Defaults to the admin's default collaborator visibility.
 *       - in: query
 *         name: verified
 *         schema:
 *           type: string
 *           enum: [true, false]
 *         description: Only identity-verified (true) or unverified (false) profiles
 *       - in: query
 *         name: minRating
 *         schema:
 *           type: number
 *           minimum: 1
 *           maximum: 5
 *         description: Minimum average testimonial rating. Ignored while the admin hides ratings.
 *       - in: query
 *         name: activeWithinDays
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 365
 *         description: Only profiles active in the last N days
 *       - in: query
 *         name: sort
 *         schema:
 *           type: string
 *           enum: [newest, rating, projects, endorsements, active]
 *           default: newest
 *         description: |
 *           `rating` = highest average rating (unrated last), `projects` = most completed projects,
 *           `endorsements` = most endorsements, `active` = most recently active.
 *           `rating` and `endorsements` fall back to `newest` while the admin hides ratings.
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *         description: Send page or limit to get a paginated `{ collaborators, meta }` response
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *     responses:
 *       200:
 *         description: |
 *           Without page or limit: an array of every matching collaborator (kept for existing clients).
 *           With page or limit: `{ collaborators, meta: { total, page, limit, totalPages, sort } }`.
 *         content:
 *           application/json:
 *             schema:
 *               oneOf:
 *                 - type: array
 *                   items:
 *                     $ref: '#/components/schemas/CollaboratorCard'
 *                 - type: object
 *                   properties:
 *                     collaborators:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/CollaboratorCard'
 *                     meta:
 *                       type: object
 *                       properties:
 *                         total: { type: integer, example: 42 }
 *                         page: { type: integer, example: 1 }
 *                         limit: { type: integer, example: 20 }
 *                         totalPages: { type: integer, example: 3 }
 *                         sort: { type: string, example: rating, description: The sort actually applied }
 *       400:
 *         description: Invalid query (bad sort, minRating, page, limit, verified, activeWithinDays or too many terms)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ValidationError'
 */
router.get("/connected", authMiddleware, getConnectedCollaborators);

/**
 * @swagger
 * /api/v1/user/collaborators/skills:
 *   get:
 *     summary: Get a list of all unique skills currently present in user profiles
 *     tags: [Collaborators]
 *     responses:
 *       200:
 *         description: Unique skills list retrieved successfully
 */
router.get("/skills", listSkills);

/**
 * @swagger
 * /api/v1/user/collaborators/genres:
 *   get:
 *     summary: Get a list of all unique genres currently present in user profiles
 *     tags: [Collaborators]
 *     responses:
 *       200:
 *         description: Unique genres list retrieved successfully
 */
router.get("/genres", listGenres);

/**
 * @swagger
 * /api/v1/user/collaborators/availability:
 *   patch:
 *     summary: Update collaborator availability status
 *     tags: [Collaborators]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - openToCollaborate
 *             properties:
 *               openToCollaborate:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Availability status updated successfully
 */
router.patch("/availability", authMiddleware, validateRequest(updateAvailabilitySchema), updateAvailability);

/**
 * @swagger
 * /api/v1/user/collaborators/{userId}:
 *   get:
 *     summary: Retrieve detailed collaborator profile including portfolio, history, and endorsements
 *     description: |
 *       Public. Includes identityVerified, role, primaryRoles and specializations. Email is not included,
 *       and displayName is always set (same fallback as the directory).
 *     tags: [Collaborators]
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: string
 *         description: The user ID to retrieve
 *     responses:
 *       200:
 *         description: Detailed profile information retrieved successfully
 *       404:
 *         description: Collaborator not found
 */
router.get("/:userId", getCollaboratorById);

module.exports = router;
