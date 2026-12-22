import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("👑 Seeding Creator account (separate CreatorAccount table)...");

  const passwordHash = await bcrypt.hash("Creator@2026!", 12);

  const creator = await prisma.creatorAccount.upsert({
    where: { username: "creator" },
    update: {
      isActive: true,
      deletedAt: null,
    },
    create: {
      username: "creator",
      email: "creator@ckcareeracademy.com",
      passwordHash,
      fullName: "System Creator & Owner",
      isActive: true,
    },
  });

  // Remove any legacy CREATOR rows from school User table if present
  await prisma.user.deleteMany({ where: { role: "CREATOR" } });

  console.log(`✅ Creator account ready:`);
  console.log(`   Username: ${creator.username}`);
  console.log(`   Email:    ${creator.email}`);
  console.log(`   Table:    CreatorAccount`);
  console.log(`   Password: Creator@2026!`);
}

main()
  .catch((e) => {
    console.error("❌ Failed to seed Creator account:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
