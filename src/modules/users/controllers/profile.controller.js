const prisma = require('../../../config/prismaClient');
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const path = require("path");
const sharp = require("sharp");
const supabase = require("../../../config/supabase");
const { sendEmail } = require("../../../utils/sendEmail");
const { getBackupEmailVerificationTemplate } = require("../../../utils/emailTemplates");
const {
  publicProfileSelect,
  publicProjectWhere,
  buildPortfolioProjectSelect,
} = require("../../../utils/publicProfile");
const { toPublicEndorsement } = require("../../../helpers/endorsementRules");
const endorsementService = require("../services/endorsement.service");
const AVATAR_BUCKET = "user-avatars";

/**
 * Update general profile info (display name, bio, skills, social links, etc.)
 */
const updateProfile = async (req, res) => {
  try {
    const userId = req.user.id;

    const ALLOWED_FIELDS = [
      "legalName",
      "displayName",
      "firstName",
      "lastName",
      "avatarUrl",
      "bio",
      "role",
      "location",
      "yearsOfExperience",
      "creativePhilosophy",
      "experience",
      "skills",
      "specializations",
      "primaryRoles",
      "genres",
      "portfolioLinks",
      "socialLinks",
      "openToCollaborate",
      "displayNameMode",
      "whoCanMessage",
      "showLocation",
    ];

    // Strip any fields not in the allowed list (extra security layer on top of Zod)
    let updateData = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => ALLOWED_FIELDS.includes(key))
    );

    if (Object.keys(updateData).length === 0) {
      return res
        .status(400)
        .json({ error: "No valid fields provided for update" });
    }

    const oldProfile = await prisma.userProfile.findUnique({
      where: { id: userId },
    });

    // Lock firstName and lastName once identity is verified
    if (oldProfile?.identityVerified) {
      if (updateData.firstName !== undefined || updateData.lastName !== undefined) {
        return res.status(403).json({
          error: "First name and last name cannot be changed after identity verification.",
        });
      }
    }

    if (!oldProfile) {
      return res.status(404).json({ error: "Profile not found" });
    }

    const newProfile = await prisma.userProfile.update({
      where: { id: userId },
      data: updateData,
    });

    await prisma.auditLog.create({
      data: {
        userId,
        action: "PROFILE_UPDATE",
        changes: { before: oldProfile, after: newProfile },
      },
    });

    res
      .status(200)
      .json({ message: "Profile updated successfully", profile: newProfile });
  } catch (error) {
    console.error("Error updating profile:", error);
    res.status(500).json({ error: "Failed to update profile" });
  }
};

/**
 * Change email — requires the user to confirm their current password first.
 * Marks isVerified = false so they must re-verify the new address.
 */
const updateEmail = async (req, res) => {
  try {
    const userId = req.user.id;
    const { newEmail, currentPassword } = req.body;

    const user = await prisma.userProfile.findUnique({ where: { id: userId } });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Google OAuth users have no password — block direct email change
    if (!user.password) {
      return res.status(400).json({
        error:
          "Email cannot be changed directly for accounts linked via Google. Use Google account settings.",
      });
    }

    const isPasswordCorrect = await bcrypt.compare(
      currentPassword,
      user.password
    );
    if (!isPasswordCorrect) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const emailTaken = await prisma.userProfile.findUnique({
      where: { email: newEmail },
    });
    if (emailTaken) {
      return res
        .status(409)
        .json({ error: "This email is already in use by another account" });
    }

    await prisma.userProfile.update({
      where: { id: userId },
      data: {
        email: newEmail,
        isVerified: false, // Force re-verification of the new address
      },
    });

    await prisma.auditLog.create({
      data: {
        userId,
        action: "EMAIL_CHANGE",
        changes: { oldEmail: user.email, newEmail },
      },
    });

    res.status(200).json({
      message:
        "Email updated successfully. Please verify your new email address.",
    });
  } catch (error) {
    console.error("Error updating email:", error);
    res.status(500).json({ error: "Failed to update email" });
  }
};

/**
 * Update or remove phone number.
 */
const updatePhone = async (req, res) => {
  try {
    const userId = req.user.id;
    const { phoneNumber } = req.body;

    await prisma.userProfile.update({
      where: { id: userId },
      data: { phoneNumber: phoneNumber ?? null },
    });

    res.status(200).json({
      message: phoneNumber
        ? "Phone number updated successfully"
        : "Phone number removed",
    });
  } catch (error) {
    console.error("Error updating phone:", error);
    res.status(500).json({ error: "Failed to update phone number" });
  }
};

/**
 * Change password — requires current password for verification.
 */
const changePassword = async (req, res) => {
  try {
    const userId = req.user.id;
    const { currentPassword, newPassword } = req.body;

    const user = await prisma.userProfile.findUnique({ where: { id: userId } });

    if (!user || !user.password) {
      return res.status(400).json({
        error:
          "Password cannot be set for accounts linked via Google. Use Google account settings.",
      });
    }

    const isPasswordCorrect = await bcrypt.compare(
      currentPassword,
      user.password
    );
    if (!isPasswordCorrect) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    // Prevent reusing the same password
    const isSamePassword = await bcrypt.compare(newPassword, user.password);
    if (isSamePassword) {
      return res.status(400).json({
        error: "New password must be different from your current password",
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await prisma.userProfile.update({
      where: { id: userId },
      data: { password: hashedPassword },
    });

    await prisma.auditLog.create({
      data: { userId, action: "PASSWORD_CHANGE", changes: {} },
    });

    res.status(200).json({ message: "Password changed successfully" });
  } catch (error) {
    console.error("Error changing password:", error);
    res.status(500).json({ error: "Failed to change password" });
  }
};

/**
 * Update profile picture URL.
 */
/**
 * Upload a profile picture to Supabase Storage and save the public URL.
 * Accepts: multipart/form-data with a single file field named 'avatar'.
 * Max size: 5MB upload limit. Automatically cropped and optimized to 500x500 WebP (~50-100KB).
 */
const uploadAvatar = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        error: "No file uploaded. Include a file in the 'avatar' field.",
      });
    }

    if (!supabase) {
      return res
        .status(500)
        .json({ error: "Error uploading your picture. Try again later." });
    }

    const userId = req.user.id;

    const optimizedBuffer = await sharp(req.file.buffer)
      .resize(500, 500, { fit: "cover", position: "center" })
      .webp({ quality: 80 })
      .toBuffer();

    const storagePath = `${userId}/avatar_${Date.now()}.webp`;

    let { error: uploadError } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(storagePath, optimizedBuffer, {
        contentType: "image/webp",
        upsert: true,
      });

    // If bucket does not exist yet, attempt to create it and retry upload
    if (
      uploadError &&
      (uploadError.statusCode === "404" ||
        uploadError.error === "Bucket not found" ||
        uploadError.message?.toLowerCase().includes("not found"))
    ) {
      await supabase.storage.createBucket(AVATAR_BUCKET, { public: true });
      const retryResult = await supabase.storage
        .from(AVATAR_BUCKET)
        .upload(storagePath, optimizedBuffer, {
          contentType: "image/webp",
          upsert: true,
        });
      uploadError = retryResult.error;
    }

    if (uploadError) {
      console.error("Supabase upload error:", uploadError);
      return res
        .status(500)
        .json({
          error: `Supabase storage upload failed: ${uploadError.message}`,
        });
    }

    const { data: publicUrlData } = supabase.storage
      .from(AVATAR_BUCKET)
      .getPublicUrl(storagePath);

    const avatarUrl = publicUrlData.publicUrl;

    await prisma.userProfile.update({
      where: { id: userId },
      data: { avatarUrl },
    });

    res
      .status(200)
      .json({
        message: "Profile picture uploaded to Supabase storage successfully.",
        avatarUrl,
      });
  } catch (error) {
    console.error("Error uploading avatar to Supabase:", error);
    res
      .status(500)
      .json({ error: error.message || "Failed to upload profile picture." });
  }
};

const updateAvatar = async (req, res) => {
  try {
    const userId = req.user.id;
    const { avatarUrl } = req.body;

    await prisma.userProfile.update({
      where: { id: userId },
      data: { avatarUrl },
    });

    res.status(200).json({ message: "Profile picture updated successfully", avatarUrl });
  } catch (error) {
    console.error("Error updating avatar:", error);
    res.status(500).json({ error: "Failed to update profile picture" });
  }
};



const getProfile = async (req, res) => {
  try {
    const { userId } = req.params;
    const viewerId = req.user?.id;

    const profile = await prisma.userProfile.findUnique({
      where: { id: userId },
      select: publicProfileSelect,
    });

    if (!profile) {
      return res.status(404).json({ error: "Profile not found" });
    }

    if (viewerId !== userId && profile.showLocation === false) {
      profile.location = null;
    }


    const stats = await endorsementService.getProfileStats(userId);

    res.status(200).json({
      ...profile,
      receivedEndorsements: profile.receivedEndorsements.map(toPublicEndorsement),
      stats,
    });
  } catch (error) {
    console.error("Error fetching profile:", error);
    res.status(500).json({ error: "Failed to fetch profile" });
  }
};

// Errors from the endorsement service carry a stable `code` for clients.
const sendEndorsementError = (res, error, fallbackMessage) => {
  if (error.status) {
    return res.status(error.status).json({ error: error.message, ...(error.code && { code: error.code }) });
  }
  console.error(`${fallbackMessage}:`, error);
  return res.status(500).json({ error: fallbackMessage });
};

/**
 * Endorse a collaborator for a skill on their profile, verified by a shared project.
 */
const addEndorsement = async (req, res) => {
  try {
    const endorsement = await endorsementService.createSkillEndorsement(req.user.id, req.params.userId, req.body);
    res.status(201).json({ message: "Endorsement added successfully", endorsement });
  } catch (error) {
    sendEndorsementError(res, error, "Failed to add endorsement");
  }
};

/**
 * Projects the caller and :userId are both active collaborators on.
 */
const getSharedProjects = async (req, res) => {
  try {
    const projects = await endorsementService.getSharedProjects(req.user.id, req.params.userId);
    res.status(200).json(projects);
  } catch (error) {
    console.error("Error fetching shared projects:", error);
    res.status(500).json({ error: "Failed to fetch shared projects" });
  }
};

/**
 * The endorser edits the text or rating of their own endorsement.
 */
const updateEndorsement = async (req, res) => {
  try {
    const endorsement = await endorsementService.updateEndorsement(req.params.endorsementId, req.user.id, req.body);
    res.status(200).json({ message: "Endorsement updated successfully", endorsement });
  } catch (error) {
    sendEndorsementError(res, error, "Failed to update endorsement");
  }
};

/**
 * The endorser withdraws their own endorsement.
 */
const deleteEndorsement = async (req, res) => {
  try {
    await endorsementService.deleteEndorsement(req.params.endorsementId, req.user.id);
    res.status(200).json({ message: "Endorsement withdrawn successfully" });
  } catch (error) {
    sendEndorsementError(res, error, "Failed to withdraw endorsement");
  }
};

/**
 * The recipient hides or shows an endorsement on their public profile.
 */
const setEndorsementVisibility = async (req, res) => {
  try {
    const endorsement = await endorsementService.setEndorsementVisibility(
      req.params.endorsementId,
      req.user.id,
      req.body.hidden
    );
    res.status(200).json({ message: "Endorsement visibility updated", endorsement });
  } catch (error) {
    sendEndorsementError(res, error, "Failed to update endorsement visibility");
  }
};

const getPortfolio = async (req, res) => {
  try {
    const { userId } = req.params;

    const portfolio = await prisma.projectCollaborator.findMany({
      where: {
        userId: userId,
        project: {
          status: 'COMPLETED',
          ...publicProjectWhere,
        }
      },
      include: {
        project: {
          select: buildPortfolioProjectSelect(userId),
        }
      },
      orderBy: [
        { isPinned: 'desc' },
        { createdAt: 'desc' }
      ]
    });

    res.status(200).json(portfolio);
  } catch (error) {
    console.error("Error fetching portfolio:", error);
    res.status(500).json({ error: "Failed to fetch portfolio" });
  }
};

const updatePortfolioEntry = async (req, res) => {
  try {
    const userId = req.user.id;
    const { projectId } = req.params;
    const { contributionRole, completedMusicLink, isPinned } = req.body;

    const collaboratorEntry = await prisma.projectCollaborator.findUnique({
      where: {
        projectId_userId: { projectId, userId }
      },
      include: {
        project: true
      }
    });

    if (!collaboratorEntry) {
      return res.status(404).json({ error: "Portfolio entry not found" });
    }

    if (collaboratorEntry.project.status !== 'COMPLETED') {
      return res.status(400).json({ error: "Project must be completed to update portfolio entry" });
    }

    const updatedEntry = await prisma.projectCollaborator.update({
      where: {
        id: collaboratorEntry.id
      },
      data: {
        contributionRole: contributionRole !== undefined ? contributionRole : undefined,
        completedMusicLink: completedMusicLink !== undefined ? completedMusicLink : undefined,
        isPinned: isPinned !== undefined ? isPinned : undefined,
      }
    });

    res.status(200).json({ message: "Portfolio entry updated successfully", entry: updatedEntry });
  } catch (error) {
    console.error("Error updating portfolio entry:", error);
    res.status(500).json({ error: "Failed to update portfolio entry" });
  }
};

/**
 * Leave a testimonial (with optional rating) for a collaborator on a completed project.
 */
const addProjectEndorsement = async (req, res) => {
  try {
    const endorsement = await endorsementService.createTestimonial(req.user.id, req.params.projectId, req.body);
    res.status(201).json({ message: "Endorsement added successfully", endorsement });
  } catch (error) {
    sendEndorsementError(res, error, "Failed to add project endorsement");
  }
};

/**
 * Get the authenticated user's account preferences (theme).
 * The same value is also returned on login and GET /user/profile.
 */
const getPreferences = async (req, res) => {
  try {
    const preferences = await prisma.userProfile.findUnique({
      where: { id: req.user.id },
      select: { theme: true },
    });

    if (!preferences) {
      return res.status(404).json({ error: "Profile not found" });
    }

    res.status(200).json({ preferences });
  } catch (error) {
    console.error("Error fetching preferences:", error);
    res.status(500).json({ error: "Failed to fetch preferences" });
  }
};

/**
 * Update the authenticated user's account preferences so they carry over to every device.
 */
const updatePreferences = async (req, res) => {
  try {
    const preferences = await prisma.userProfile.update({
      where: { id: req.user.id },
      data: { theme: req.body.theme },
      select: { theme: true },
    });

    res.status(200).json({ message: "Preferences updated successfully", preferences });
  } catch (error) {
    console.error("Error updating preferences:", error);
    res.status(500).json({ error: "Failed to update preferences" });
  }
};

const getProfileCompleteness = async (req, res) => {
  try {
    const userId = req.user.id;

    const profile = await prisma.userProfile.findUnique({
      where: { id: userId },
    });

    if (!profile) {
      return res.status(404).json({ error: "Profile not found" });
    }

    const requiredFields = [
      "legalName",
      "displayName",
      "avatarUrl",
      "email",
      "experience",
    ];

    const missingFields = [];

    for (const field of requiredFields) {
      if (!profile[field]) {
        missingFields.push(field);
      }
    }

    if (!profile.skills || profile.skills.length === 0) {
      missingFields.push("skills");
    }

    if (!profile.genres || profile.genres.length === 0) {
      missingFields.push("genres");
    }

    res.status(200).json({
      isComplete: missingFields.length === 0,
      missingFields,
    });
  } catch (error) {
    console.error("Error fetching profile completeness:", error);
    res.status(500).json({ error: "Failed to fetch profile completeness" });
  }
};

const browseCollaborators = async (req, res) => {
  try {
    const { skills, genres, q } = req.query;

    const filters = {
      openToCollaborate: true,
      marketplaceStatus: "ACTIVE",
    };

    if (skills) {
      filters.skills = { hasSome: skills.split(",").map(s => s.trim()) };
    }
    console
    if (genres) {
      filters.genres = { hasSome: genres.split(",").map(g => g.trim()) };
    }

    if (q) {
      filters.OR = [
        { displayName: { contains: q, mode: 'insensitive' } },
        { bio: { contains: q, mode: 'insensitive' } },
      ];
    }

    const collaborators = await prisma.userProfile.findMany({
      where: filters,
      select: {
        id: true,
        displayName: true,
        avatarUrl: true,
        skills: true,
        genres: true,
        experience: true,
        bio: true,
      },
    });

    res.status(200).json(collaborators);
  } catch (error) {
    console.error("Error browsing collaborators:", error);
    res.status(500).json({ error: "Failed to browse collaborators" });
  }
};

/**
 * Add or replace the backup email for the authenticated user.
 * Sends a 6-digit OTP to the new address; the address is not marked verified yet.
 */
const addBackupEmail = async (req, res) => {
  try {
    const userId = req.user.id;
    const { backupEmail } = req.body;
    const normalized = backupEmail.toLowerCase();

    const user = await prisma.userProfile.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: "User not found" });

    if (normalized === user.email) {
      return res.status(400).json({ error: "Backup email cannot be the same as your primary email" });
    }

    // Make sure this address isn't already the primary or backup email of another account
    const taken = await prisma.userProfile.findFirst({
      where: {
        OR: [{ email: normalized }, { backupEmail: normalized }],
        NOT: { id: userId },
      },
    });
    console.log("taken", taken);
    if (taken) {
      return res.status(409).json({ error: "This email is already associated with another account" });
    }

    const token = crypto.randomInt(100000, 999999).toString();

    await prisma.userProfile.update({
      where: { id: userId },
      data: {
        backupEmail: normalized,
        backupEmailVerified: false,
        backupEmailToken: token,
        backupEmailTokenExpiry: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    console.log("before email")

    const emailTemplate = getBackupEmailVerificationTemplate(token);
    await sendEmail({
      to: normalized,
      subject: "Verify your CollabDen backup email",
      text: emailTemplate.text,
      html: emailTemplate.html,
    });

    await prisma.auditLog.create({
      data: { userId, action: "BACKUP_EMAIL_ADDED", changes: { backupEmail: normalized } },
    });

    return res.status(200).json({ message: "Verification code sent to your backup email" });
  } catch (error) {
    console.error("Error adding backup email:", error);
    res.status(500).json({ error: "Failed to add backup email" });
  }
};

/**
 * Verify the backup email OTP sent during addBackupEmail.
 */
const verifyBackupEmail = async (req, res) => {
  try {
    const userId = req.user.id;
    const { token } = req.body;

    const user = await prisma.userProfile.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: "User not found" });

    if (!user.backupEmail || !user.backupEmailToken) {
      return res.status(400).json({ error: "No pending backup email verification" });
    }
    if (user.backupEmailVerified) {
      return res.status(409).json({ error: "Backup email is already verified" });
    }
    if (user.backupEmailToken !== token) {
      return res.status(400).json({ error: "Invalid verification code" });
    }
    if (user.backupEmailTokenExpiry && new Date() > user.backupEmailTokenExpiry) {
      return res.status(400).json({ error: "Verification code has expired" });
    }

    await prisma.userProfile.update({
      where: { id: userId },
      data: {
        backupEmailVerified: true,
        backupEmailToken: null,
        backupEmailTokenExpiry: null,
      },
    });

    await prisma.auditLog.create({
      data: { userId, action: "BACKUP_EMAIL_VERIFIED", changes: { backupEmail: user.backupEmail } },
    });

    return res.status(200).json({ message: "Backup email verified successfully" });
  } catch (error) {
    console.error("Error verifying backup email:", error);
    res.status(500).json({ error: "Failed to verify backup email" });
  }
};

/**
 * Remove the backup email from the authenticated user's account.
 */
const removeBackupEmail = async (req, res) => {
  try {
    const userId = req.user.id;

    const user = await prisma.userProfile.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!user.backupEmail) {
      return res.status(400).json({ error: "No backup email to remove" });
    }

    await prisma.userProfile.update({
      where: { id: userId },
      data: {
        backupEmail: null,
        backupEmailVerified: false,
        backupEmailToken: null,
        backupEmailTokenExpiry: null,
      },
    });

    await prisma.auditLog.create({
      data: { userId, action: "BACKUP_EMAIL_REMOVED", changes: { backupEmail: user.backupEmail } },
    });

    return res.status(200).json({ message: "Backup email removed successfully" });
  } catch (error) {
    console.error("Error removing backup email:", error);
    res.status(500).json({ error: "Failed to remove backup email" });
  }
};

module.exports = {
  updateProfile,
  updateEmail,
  updatePhone,
  changePassword,
  updateAvatar,
  uploadAvatar,
  getProfile,
  addEndorsement,
  getPortfolio,
  updatePortfolioEntry,
  addProjectEndorsement,
  getSharedProjects,
  updateEndorsement,
  deleteEndorsement,
  setEndorsementVisibility,
  getProfileCompleteness,
  getPreferences,
  updatePreferences,
  browseCollaborators,
  addBackupEmail,
  verifyBackupEmail,
  removeBackupEmail,
};

