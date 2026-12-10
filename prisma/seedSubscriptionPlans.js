const prisma = require("../src/config/prismaClient");

const PLANS = [
  {
    tier: "BASIC",
    name: "Basic",
    description: "Get started on CollabDen for free.",
    priceMonthly: 0,
    priceAnnual: 0,
    features: [
      "Send up to 2 job briefs per month",
      "500 MB file storage",
      "10% platform fee on transactions",
      "Verified identity + portfolio profile",
    ],
  },
  {
    tier: "ADVANCE",
    name: "Advance",
    description: "More briefs, more storage, lower fees.",
    priceMonthly: 5000,
    priceAnnual: 4000,
    features: [
      "Send up to 10 job briefs per month",
      "5 GB file storage",
      "7% platform fee (save 3%)",
      "Boosted search listing",
    ],
  },
  {
    tier: "PRO",
    name: "Pro",
    description: "Unlimited briefs and priority listing.",
    priceMonthly: 12000,
    priceAnnual: 9600,
    features: [
      "Unlimited job briefs per month",
      "25 GB file storage",
      "5% platform fee (save 5%)",
      "Priority listing + 'Pro' badge",
      "Sell beats & stems on marketplace",
    ],
  },
  {
    tier: "ELITE",
    name: "Elite",
    description: "Top placement with the lowest fees.",
    priceMonthly: 25000,
    priceAnnual: 20000,
    features: [
      "Top placement in discovery",
      "100 GB file storage",
      "3% platform fee (lowest available)",
      "Faster payout processing",
      "Dedicated account manager",
    ],
  },
];

async function main() {
  for (const plan of PLANS) {
    // `update` is intentionally empty: re-running never overwrites edits made by admins.
    await prisma.subscriptionPlan.upsert({
      where: { tier: plan.tier },
      update: {},
      create: plan,
    });
    console.log(`Seeded plan: ${plan.tier}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
