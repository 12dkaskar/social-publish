import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@social-publish/db";
import type { PrismaClient, PublicationJobStatus } from "@social-publish/db";
import type { LinkedInAdapter } from "@social-publish/platform-adapters";
import { ApprovalService } from "./approval-service.js";
import { DraftService } from "./draft-service.js";
import { PublicationService } from "./publication-service.js";
import { AppError, Codes } from "../errors.js";
import type { AppConfig } from "../config.js";

const bodySha = "b".repeat(64);
const mediaFp = "a".repeat(64);

function liveConfig(): AppConfig {
  return {
    nodeEnv: "test",
    port: 8090,
    databaseUrl: "postgresql://test",
    mcpServiceToken: "1234567890123456",
    adminApiToken: "1234567890123456",
    approvalApiKey: "1234567890123456",
    livePublishEnabled: true,
    duplicateWindowDays: 30,
    mediaRoot: "./data/media",
    linkedInMemberNetworkVisibility: "CONNECTIONS",
  };
}

type HarnessOptions = {
  mediaAttachmentCount?: number;
  allowMcpTrigger?: boolean;
  duplicateJob?: { id: string } | null;
  existingIdempotentJob?: {
    id: string;
    status: PublicationJobStatus;
    outcome: { errorCode: string | null; platformPostId: string | null; errorDetail: unknown };
  } | null;
  versionRow?: { version: number; bodySha256: string; bodyText: string } | null;
  authorization?: {
    id: string;
    allowMcpTrigger: boolean;
    version: number;
    bodySha256: string;
  } | null;
  linkedInPublish?: LinkedInAdapter["publishText"];
  livePublishEnabled?: boolean;
  simulateDbPublicationLocks?: boolean;
  seedJobs?: Array<{
    id: string;
    draftId: string;
    version: number;
    bodySha256: string;
    platformAccountId: string;
    status: PublicationJobStatus;
  }>;
};

function buildHarness(options: HarnessOptions = {}) {
  const drafts = new DraftService({} as PrismaClient);
  drafts.getMediaFingerprint = vi.fn().mockResolvedValue(mediaFp);

  const authRow =
    options.authorization === null
      ? null
      : (options.authorization ?? {
          id: "auth-1",
          allowMcpTrigger: options.allowMcpTrigger ?? true,
          version: 1,
          bodySha256: bodySha,
        });

  const approvals = new ApprovalService({} as PrismaClient, drafts);
  approvals.getActiveAuthorization = vi.fn().mockResolvedValue(authRow);

  let createCount = 0;
  const jobStore = [...(options.seedJobs ?? [])];
  const inFlightStatuses: PublicationJobStatus[] = ["executing", "ambiguous"];

  const findFirst = vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
    if (
      where.status === "succeeded" &&
      where.dryRun === false &&
      where.bodySha256 &&
      where.platformAccountId
    ) {
      return options.duplicateJob ?? null;
    }
    if (where.status === "ambiguous") {
      return (
        jobStore.find((j) => {
          if (j.status !== "ambiguous") return false;
          if (where.draftId && j.draftId === where.draftId) return true;
          if (
            where.bodySha256 &&
            where.platformAccountId &&
            j.bodySha256 === where.bodySha256 &&
            j.platformAccountId === where.platformAccountId
          ) {
            return true;
          }
          return false;
        }) ?? null
      );
    }
  if (where.status && typeof where.status === "object" && "in" in where.status) {
      const statuses = (where.status as { in: PublicationJobStatus[] }).in;
      return (
        jobStore.find((j) => {
          if (!statuses.includes(j.status)) return false;
          if (
            where.draftId &&
            where.version !== undefined &&
            j.draftId === where.draftId &&
            j.version === where.version
          ) {
            return true;
          }
          if (
            where.bodySha256 &&
            where.platformAccountId &&
            j.bodySha256 === where.bodySha256 &&
            j.platformAccountId === where.platformAccountId
          ) {
            return true;
          }
          return false;
        }) ?? null
      );
    }
    return options.duplicateJob ?? null;
  });

  const db = {
    publicationJob: {
      findUnique: vi.fn().mockResolvedValue(options.existingIdempotentJob ?? null),
      findFirst,
      create: vi.fn().mockImplementation(async ({ data }) => {
        if (options.simulateDbPublicationLocks && data.status === "executing") {
          const collision = jobStore.some(
            (j) =>
              inFlightStatuses.includes(j.status) &&
              ((j.draftId === data.draftId && j.version === data.version) ||
                (j.bodySha256 === data.bodySha256 &&
                  j.platformAccountId === data.platformAccountId)),
          );
          if (collision) {
            throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
              code: "P2002",
              clientVersion: "test",
            });
          }
          jobStore.push({
            id: `job-pending-${createCount + 1}`,
            draftId: data.draftId,
            version: data.version,
            bodySha256: data.bodySha256,
            platformAccountId: data.platformAccountId,
            status: "executing",
          });
        }
        createCount += 1;
        const id = `job-${createCount}`;
        if (options.simulateDbPublicationLocks && data.status === "executing") {
          const pending = jobStore.find((j) => j.status === "executing" && j.id.startsWith("job-pending"));
          if (pending) pending.id = id;
        }
        return {
          id,
          status: (data.status ?? "executing") as PublicationJobStatus,
          dryRun: data.dryRun ?? false,
          outcome: data.outcome?.create
            ? {
                errorCode: data.outcome.create.errorCode ?? null,
                platformPostId: data.outcome.create.platformPostId ?? null,
                errorDetail: data.outcome.create.errorDetail ?? null,
              }
            : null,
        };
      }),
      update: vi.fn().mockImplementation(async ({ where, data }) => {
        const existing = jobStore.find((j) => j.id === where.id);
        if (existing && data.status) {
          existing.status = data.status as PublicationJobStatus;
        }
        return {
          id: where.id,
          status: (data.status ?? "succeeded") as PublicationJobStatus,
          outcome: data.outcome?.create
            ? {
                errorCode: data.outcome.create.errorCode ?? null,
                platformPostId: data.outcome.create.platformPostId ?? null,
                errorDetail: data.outcome.create.errorDetail ?? null,
              }
            : { errorCode: null, platformPostId: null, errorDetail: null },
        };
      }),
    },
    draftVersion: {
      findUnique: vi.fn().mockResolvedValue(
        options.versionRow === null
          ? null
          : (options.versionRow ?? { version: 1, bodySha256: bodySha, bodyText: "hello" }),
      ),
    },
    approval: {
      findFirst: vi.fn().mockResolvedValue({
        version: 1,
        bodySha256: bodySha,
        mediaFingerprintSha256: mediaFp,
      }),
    },
    draftMediaAttachment: {
      count: vi.fn().mockResolvedValue(options.mediaAttachmentCount ?? 0),
    },
    draft: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        id: "draft-1",
        platformAccountId: "acct-1",
      }),
    },
    publicationAuthorization: {
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  } as unknown as PrismaClient;

  const linkedIn =
    options.linkedInPublish != null
      ? ({ publishText: vi.fn(options.linkedInPublish) } as unknown as LinkedInAdapter)
      : ({
          publishText: vi.fn().mockResolvedValue({
            outcome: "succeeded",
            platformPostId: "urn:li:share:mock-1",
          }),
        } as unknown as LinkedInAdapter);

  const config = liveConfig();
  if (options.livePublishEnabled === false) {
    config.livePublishEnabled = false;
  }

  const service = new PublicationService(db, drafts, approvals, config, linkedIn);
  return { service, db, linkedIn, findFirst, getCreateCount: () => createCount };
}

describe("publication safety regression", () => {
  it("duplicate detection queries only non-dry-run succeeded jobs", async () => {
    const { service, findFirst } = buildHarness({ duplicateJob: null });
    await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "req-live-01",
      triggeredBy: "approval_ui",
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "succeeded",
          dryRun: false,
        }),
      }),
    );
  });

  it("blocks publication when a prior live success exists for the same body hash", async () => {
    const { service, getCreateCount } = buildHarness({
      duplicateJob: { id: "prior-live-job" },
    });
    const result = await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "req-live-02",
      triggeredBy: "approval_ui",
    });

    expect(result.duplicate_blocked).toBe(true);
    expect(result.status).toBe("failed");
    expect(getCreateCount()).toBe(1);
  });

  it("does not treat dry-run-only history as duplicate (find returns no live match)", async () => {
    const publishText = vi.fn(async (input: { dryRun: boolean }) =>
      input.dryRun ? { outcome: "dry_run" as const } : { outcome: "succeeded" as const },
    );
    const { service } = buildHarness({
      duplicateJob: null,
      livePublishEnabled: false,
      linkedInPublish: publishText,
    });
    const result = await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "req-dry-01",
      triggeredBy: "approval_ui",
    });

    expect(result.duplicate_blocked).toBe(false);
    expect(result.status).toBe("dry_run_complete");
    expect(publishText).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
  });

  it("invokes LinkedIn at most once for concurrent requests on the same draft version", async () => {
    let resolvePublish!: () => void;
    const publishGate = new Promise<void>((resolve) => {
      resolvePublish = resolve;
    });
    const publishText = vi.fn(async () => {
      await publishGate;
      return { outcome: "succeeded" as const, platformPostId: "urn:li:share:mock-1" };
    });
    const { service, linkedIn } = buildHarness({
      simulateDbPublicationLocks: true,
      linkedInPublish: publishText,
    });

    const outcomes = Promise.allSettled([
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "concurrent-aaa",
        triggeredBy: "approval_ui",
      }),
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "concurrent-bbb",
        triggeredBy: "approval_ui",
      }),
    ]);

    await new Promise((r) => setTimeout(r, 25));
    expect(publishText).toHaveBeenCalledTimes(1);
    resolvePublish();

    const [first, second] = await outcomes;
    const successes = [first, second].filter((o) => o.status === "fulfilled");
    const failures = [first, second].filter((o) => o.status === "rejected");

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    if (failures[0].status === "rejected") {
      expect(failures[0].reason).toMatchObject({ code: Codes.PUBLICATION_IN_PROGRESS });
    }
    expect(linkedIn!.publishText).toHaveBeenCalledTimes(1);
  });

  it("returns existing job for the same client_request_id without creating another", async () => {
    const existing = {
      id: "job-existing",
      status: "succeeded" as PublicationJobStatus,
      outcome: { errorCode: null, platformPostId: "urn:li:share:1", errorDetail: null },
    };
    const { service, db, getCreateCount } = buildHarness({ existingIdempotentJob: existing });
    const result = await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "idem-repeat",
      triggeredBy: "approval_ui",
    });

    expect(result.publication_job_id).toBe("job-existing");
    expect(getCreateCount()).toBe(0);
    expect(db.publicationJob.create).not.toHaveBeenCalled();
  });

  it("rejects stale draft version (missing version row)", async () => {
    const { service } = buildHarness({ versionRow: null });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 99,
        clientRequestId: "stale-ver-1",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.VERSION_MISMATCH, httpStatus: 409 });
  });

  it("rejects when authorization does not match requested version", async () => {
    const { service } = buildHarness({
      authorization: {
        id: "auth-1",
        allowMcpTrigger: true,
        version: 2,
        bodySha256: bodySha,
      },
    });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "auth-mismatch",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.HASH_MISMATCH, httpStatus: 409 });
  });

  it("rejects publication without active authorization", async () => {
    const { service } = buildHarness({ authorization: null });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "no-auth-01",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({
      code: Codes.AUTHORIZATION_REQUIRED,
      httpStatus: 412,
    });
  });

  it("does not consume authorization on ambiguous LinkedIn outcome", async () => {
    const publishText = vi.fn().mockResolvedValue({
      outcome: "ambiguous",
      errorCode: "PUBLISH_AMBIGUOUS",
      errorMessage: "LinkedIn publish timed out; no automatic retry",
    });
    const { service, db, linkedIn } = buildHarness({ linkedInPublish: publishText });
    const result = await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "ambig-01",
      triggeredBy: "approval_ui",
    });

    expect(result.status).toBe("ambiguous");
    expect(linkedIn!.publishText).toHaveBeenCalledTimes(1);
    expect(db.publicationAuthorization.update).not.toHaveBeenCalled();
  });

  it("consumes authorization after successful live publish", async () => {
    const { service, db } = buildHarness();
    await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "consume-01",
      triggeredBy: "approval_ui",
    });
    expect(db.publicationAuthorization.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "auth-1", status: "active" }),
        data: expect.objectContaining({ status: "consumed" }),
      }),
    );
  });

  it("blocks republication with a new client_request_id while an ambiguous job is unresolved", async () => {
    const { service } = buildHarness({
      seedJobs: [
        {
          id: "job-ambiguous",
          draftId: "draft-1",
          version: 1,
          bodySha256: bodySha,
          platformAccountId: "acct-1",
          status: "ambiguous",
        },
      ],
    });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "ambig-retry-2",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({
      code: Codes.AMBIGUOUS_PUBLICATION_UNRESOLVED,
      httpStatus: 409,
    });
  });

  it("rejects publication with media attachments before calling LinkedIn", async () => {
    const publishText = vi.fn();
    const { service, linkedIn } = buildHarness({
      mediaAttachmentCount: 1,
      linkedInPublish: publishText,
    });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "media-block",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.MEDIA_PUBLISH_NOT_SUPPORTED });
    expect(linkedIn!.publishText).not.toHaveBeenCalled();
  });
});

describe("approval and authorization invalidation", () => {
  it("revokes active approvals and authorizations when draft body changes", async () => {
    const approvalUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const authUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const db = {
      draft: {
        findUnique: vi.fn().mockResolvedValue({
          id: "draft-1",
          versions: [{ version: 1 }],
        }),
        update: vi.fn(),
      },
      draftVersion: { create: vi.fn().mockResolvedValue({}) },
      approval: {
        count: vi.fn().mockResolvedValue(1),
        updateMany: approvalUpdate,
      },
      publicationAuthorization: {
        count: vi.fn().mockResolvedValue(1),
        updateMany: authUpdate,
      },
    } as unknown as PrismaClient;

    const drafts = new DraftService(db);
    const result = await drafts.updateDraft({ draftId: "draft-1", bodyText: "edited" });

    expect(result.approval_invalidated).toBe(true);
    expect(approvalUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "revoked" } }),
    );
    expect(authUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "revoked" } }),
    );
  });

  it("treats expired authorization as inactive", async () => {
    const update = vi.fn();
    const db = {
      publicationAuthorization: {
        findFirst: vi.fn().mockResolvedValue({
          id: "auth-expired",
          expiresAt: new Date(Date.now() - 60_000),
          consumedAt: null,
          status: "active",
        }),
        update,
      },
    } as unknown as PrismaClient;

    const drafts = new DraftService({} as PrismaClient);
    const approvals = new ApprovalService(db, drafts);
    const active = await approvals.getActiveAuthorization("draft-1");

    expect(active).toBeNull();
    expect(update).toHaveBeenCalledWith({
      where: { id: "auth-expired" },
      data: { status: "expired" },
    });
  });

  it("does not return consumed authorization as active", async () => {
    const db = {
      publicationAuthorization: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
    } as unknown as PrismaClient;
    const drafts = new DraftService({} as PrismaClient);
    const approvals = new ApprovalService(db, drafts);
    await expect(approvals.getActiveAuthorization("draft-1")).resolves.toBeNull();
    expect(db.publicationAuthorization.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          consumedAt: null,
          status: "active",
        }),
      }),
    );
  });
});