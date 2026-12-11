// Give already-scheduled pieces the brand's default channels they lack.
//
// Scheduling has added each brand's default channels since kun#359
// (lib/social-core.ts withDefaultChannels). Pieces scheduled before that carry
// a Facebook variant only; this writes the missing siblings with the SAME rule,
// the same text, media and time, status `scheduled`, so the drain (Instagram)
// and the Studio lane (TikTok) pick them up. Never touches a sent variant.
//
//   pnpm tsx --conditions=react-server scripts/social-fanout.ts --brand balqalam          (dry: prints the plan)
//   pnpm tsx --conditions=react-server scripts/social-fanout.ts --brand balqalam --write
import dotenv from "dotenv";

dotenv.config({ quiet: true });

async function main() {
  const argv = process.argv.slice(2);
  const brand = argv[argv.indexOf("--brand") + 1];
  const write = argv.includes("--write");
  if (!brand || argv.indexOf("--brand") < 0)
    throw new Error("--brand <id> is required");

  const { db } = await import("@/lib/db");
  const { withDefaultChannels } = await import("@/lib/social-channels");

  const pieces = await db.socialPiece.findMany({
    where: {
      brand,
      variants: { some: { channel: "facebook", status: "scheduled" } },
    },
    include: { variants: true },
    orderBy: { createdAt: "asc" },
  });

  let created = 0;
  for (const piece of pieces) {
    const fb = piece.variants.find(
      (v) => v.channel === "facebook" && v.status === "scheduled",
    );
    if (!fb) continue;
    const have = piece.variants.map((v) => v.channel);
    const want = withDefaultChannels(brand, ["facebook"], fb.mediaUrls);
    const missing = want.filter((c) => !have.includes(c));
    const when = fb.scheduledFor?.toISOString() ?? "-";
    console.log(
      `${when}  ${piece.id}  has ${have.join(",")}  ${missing.length ? `+ ${missing.join(",")}` : "complete"}`,
    );
    if (!write) continue;
    for (const channel of missing) {
      await db.socialVariant.create({
        data: {
          pieceId: piece.id,
          channel,
          text: fb.text,
          mediaUrl: fb.mediaUrls[0] ?? fb.mediaUrl,
          mediaUrls: fb.mediaUrls,
          status: "scheduled",
          scheduledFor: fb.scheduledFor,
        },
      });
      created++;
    }
  }
  console.log(
    write ? `created ${created} variant(s)` : "dry run: --write to create",
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
