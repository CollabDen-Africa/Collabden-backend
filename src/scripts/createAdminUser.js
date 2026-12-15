/**
 * Script: createAdminUser.js
 * Usage:  node src/scripts/createAdminUser.js <email> [role]
 *
 * Creates an admin directly in the database (whichever DATABASE_URL is set).
 * Role defaults to SUPER_ADMIN. The password is asked for when the script runs
 * (or read from ADMIN_PASSWORD, for non-interactive use); it's never stored in code.
 * 2FA stays on. Safe to run twice: it skips an email that's already an admin.
 */

require("dotenv").config();
const readline = require("node:readline");
const bcrypt = require("bcryptjs");
const prisma = require("../config/prismaClient");
const { createAdminSchema, ADMIN_ROLES } = require("../schemas/adminUser.schema");

const askHidden = (question) =>
  new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = (text) => {
      if (!rl.stdoutMuted) rl.output.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });

async function createAdminUser() {
  const [email, role = "SUPER_ADMIN"] = process.argv.slice(2);
  if (!email) {
    console.error(`Usage: node src/scripts/createAdminUser.js <email> [${ADMIN_ROLES.join("|")}]`);
    process.exit(1);
  }

  const password = process.env.ADMIN_PASSWORD || (await askHidden("Password (min 12 characters): "));

  const parsed = createAdminSchema.safeParse({ email, password, role });
  if (!parsed.success) {
    parsed.error.issues.forEach((issue) => console.error(`❌ ${issue.message}`));
    process.exit(1);
  }

  try {
    const existing = await prisma.adminUser.findUnique({ where: { email: parsed.data.email } });
    if (existing) {
      console.log(`⚠️  "${parsed.data.email}" is already an admin. Skipping.`);
      console.log(`   Role: ${existing.role} | Status: ${existing.accountStatus}`);
      return;
    }

    const admin = await prisma.adminUser.create({
      data: {
        email: parsed.data.email,
        password: await bcrypt.hash(parsed.data.password, 10),
        role: parsed.data.role,
        accountStatus: "ACTIVE",
      },
    });

    console.log("✅ Admin created");
    console.log(`   ID:    ${admin.id}`);
    console.log(`   Email: ${admin.email}`);
    console.log(`   Role:  ${admin.role}`);
    console.log(`   2FA:   ${admin.isTwoFactorEnabled ? "On" : "Off"}`);
  } catch (error) {
    console.error("❌ Failed to create admin:", error.message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

createAdminUser();
