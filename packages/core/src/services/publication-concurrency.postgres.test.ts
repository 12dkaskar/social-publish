import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createPrismaClient, Prisma } from "@social-publish/db";
import type { LinkedInAdapter } from "@social-publish/platform-adapters";
import { mediaFingerprintSha256, sha256Utf8 } from "../hash.js";
import type { AppConfig } from "../config.js";
import { ApprovalService } from "./approval-service.js";
import { DraftService } from "./draft-service.js";
import { PublicationService } from "./publication-service.js";
import { AppError, Codes } from "../errors.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describePostgres = testDatabaseUrl ? describe : describe.skip;

function testConfig(): AppConfig {
  return {
    nodeEnv: "test",
    port: 8090,
    databaseUrl: testDatabaseUrl!,
    mcpServiceToken: "1234567890123456",
    adminApiToken: "1234567890123456",
    approvalApiKey: "1234567890123456",
    livePublishEnabled: true,
    duplicateWindowDays: 30,
    mediaRoot: "./data/media",
    linkedInMemberNetworkVisibility: "CONNECTIONS",
  };
}

describePostgres("PublicationService PostgreSQL concurrency guards", () => {
  const db = createPrismaClient(testDatabaseUrl);
  let platformAccountId: string;
  let draftId: string;
  const bodyText = `concurrency probe ${Date.now()}`;
  const bodySha256 = sha256Utf8(bodyText);
  const mediaFp = mediaFingerprintSha256([]);
  let publishCalls = 0;

  const linkedIn = {
    publishText: async () => {
      publishCalls += 1;
      await new Promise((r) => setTimeout(r, 150));
      return { outcome: "succeeded" as const, platformPostId: "urn:li:share:pg-1" };
    },
  } satisfies LinkedInAdapter;

  beforeAll(async () => {
    const account = await db.platformAccount.create({
      data: {
        platform: "linkedin",
        accountKey: `pg-concurrency-${Date.now()}`,
        displayName: "PG Concurrency",
      },
    });
    platformAccountId = account.id;

    const draft = await db.draft.create({
      data: {
        platform: "linkedin",
        platformAccountId,
        versions: {
          create: {
            version: 1,
            bodyText,
            bodySha256,
          },
        },
      },
    });
    draftId = draft.id;

    await db.approval.create({
      data: {
        draftId,
        version: 1,
        bodySha256,
        mediaFingerprintSha256: mediaFp,
        platformAccountId,
        platform: "linkedin",
        approverSubject: "pg-test",
        status: "active",
      },
    });

    await db.publicationAuthorization.create({
      data: {
        draftId,
        approvalId: (
          await db.approval.findFirstOrThrow({ where: { draftId, status: "active" } })
        ).id,
        version: 1,
        bodySha256,
        mediaFingerprintSha256: mediaFp,
        allowMcpTrigger: true,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "active",
      },
    });
  });

  afterAll(async () => {
    await db.publicationOutcome.deleteMany({
      where: { publicationJob: { draftId } },
    });
    await db.publicationJob.deleteMany({ where: { draftId } });
    await db.publicationAuthorization.deleteMany({ where: { draftId } });
    await db.approval.deleteMany({ where: { draftId } });
    await db.draftVersion.deleteMany({ where: { draftId } });
    await db.draft.deleteMany({ where: { id: draftId } });
    await db.platformAccount.deleteMany({ where: { id: platformAccountId } });
    await db.$disconnect();
  });

  it("allows only one LinkedIn adapter invocation under concurrent publication requests", async () => {
    publishCalls = 0;
    const drafts = new DraftService(db);
    const approvals = new ApprovalService(db, drafts);
    const service = new PublicationService(db, drafts, approvals, testConfig(), linkedIn);

    const results = await Promise.allSettled([
      service.requestPublication({
        draftId,
        version: 1,
        clientRequestId: `pg-concurrent-a-${Date.now()}`,
        triggeredBy: "approval_ui",
      }),
      service.requestPublication({
        draftId,
        version: 1,
        clientRequestId: `pg-concurrent-b-${Date.now()}`,
        triggeredBy: "approval_ui",
      }),
    ]);

    expect(publishCalls).toBeLessThanOrEqual(1);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled.length + rejected.length).toBe(2);
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    if (rejected[0]?.status === "rejected") {
      expect(rejected[0].reason).toBeInstanceOf(AppError);
      expect((rejected[0].reason as AppError).code).toBe(Codes.PUBLICATION_IN_PROGRESS);
    }
  });

  it("enforces partial unique indexes for in-flight publications", async () => {
    const executing = await db.publicationJob.create({
      data: {
        draftId,
        platformAccountId,
        version: 1,
        bodySha256,
        idempotencyKey: `pg-index-probe-${Date.now()}`,
        triggeredBy: "approval_ui",
        status: "executing",
        dryRun: false,
        startedAt: new Date(),
      },
    });

    let duplicateErr: unknown;
    try {
      await db.publicationJob.create({
        data: {
          draftId,
          platformAccountId,
          version: 1,
          bodySha256,
          idempotencyKey: `pg-index-probe-dup-${Date.now()}`,
          triggeredBy: "approval_ui",
          status: "executing",
          dryRun: false,
          startedAt: new Date(),
        },
      });
    } catch (err) {
      duplicateErr = err;
    }

    expect(duplicateErr).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((duplicateErr as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");

    await db.publicationJob.delete({ where: { id: executing.id } });
  });
});