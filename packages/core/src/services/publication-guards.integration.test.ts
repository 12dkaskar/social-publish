import { describe, expect, it, vi } from "vitest";
import type { PrismaClient, PublicationJobStatus } from "@social-publish/db";
import { ApprovalService } from "./approval-service.js";
import { DraftService } from "./draft-service.js";
import { PublicationService } from "./publication-service.js";
import { AppError, Codes } from "../errors.js";
import type { AppConfig } from "../config.js";

const baseConfig: AppConfig = {
  nodeEnv: "test",
  port: 8090,
  databaseUrl: "postgresql://test",
  mcpServiceToken: "1234567890123456",
  adminApiToken: "1234567890123456",
  approvalApiKey: "1234567890123456",
  livePublishEnabled: false,
  duplicateWindowDays: 30,
  mediaRoot: "./data/media",
  linkedInMemberNetworkVisibility: "CONNECTIONS",
};

function buildPublicationHarness(options: {
  mediaAttachmentCount?: number;
  allowMcpTrigger?: boolean;
  hasApproval?: boolean;
  hasAuthorization?: boolean;
  duplicateJob?: { id: string } | null;
}) {
  const drafts = new DraftService({} as PrismaClient);
  drafts.getMediaFingerprint = vi.fn().mockResolvedValue("a".repeat(64));

  const approvals = new ApprovalService({} as PrismaClient, drafts);
  approvals.getActiveAuthorization = vi.fn().mockResolvedValue(
    options.hasAuthorization === false
      ? null
      : {
          id: "auth-1",
          allowMcpTrigger: options.allowMcpTrigger ?? false,
          version: 1,
          bodySha256: "b".repeat(64),
        },
  );

  const db = {
    publicationJob: {
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(options.duplicateJob ?? null),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        id: "job-1",
        status: (data.status ?? "executing") as PublicationJobStatus,
        dryRun: true,
        outcome: data.outcome?.create
          ? {
              errorCode: data.outcome.create.errorCode ?? null,
              platformPostId: null,
              errorDetail: data.outcome.create.errorDetail ?? null,
            }
          : null,
      })),
      update: vi.fn().mockImplementation(async ({ where }) => ({
        id: where.id,
        status: "dry_run_complete" as PublicationJobStatus,
        outcome: { errorCode: null, platformPostId: null, errorDetail: null },
      })),
    },
    draftVersion: {
      findUnique: vi.fn().mockResolvedValue({
        version: 1,
        bodySha256: "b".repeat(64),
        bodyText: "hello",
      }),
    },
    approval: {
      findFirst: vi.fn().mockResolvedValue(
        options.hasApproval === false
          ? null
          : {
              version: 1,
              bodySha256: "b".repeat(64),
              mediaFingerprintSha256: "a".repeat(64),
            },
      ),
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
    },
  } as unknown as PrismaClient;

  const service = new PublicationService(db, drafts, approvals, baseConfig, null);
  return { service, db };
}

describe("PublicationService integration guards", () => {
  it("rejects publication without approval", async () => {
    const { service } = buildPublicationHarness({ hasApproval: false, hasAuthorization: true });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "idem-12345678",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.APPROVAL_REQUIRED });
  });

  it("rejects MCP publish when allow_mcp_trigger is false", async () => {
    const { service } = buildPublicationHarness({ allowMcpTrigger: false });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "idem-12345678",
        triggeredBy: "mcp",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.MCP_PUBLISH_NOT_ALLOWED });
  });

  it("blocks duplicate live body hash within window", async () => {
    const { service } = buildPublicationHarness({
      duplicateJob: { id: "old-job" },
    });
    const result = await service.requestPublication({
      draftId: "draft-1",
      version: 1,
      clientRequestId: "idem-12345678",
      triggeredBy: "approval_ui",
    });
    expect(result.duplicate_blocked).toBe(true);
    expect(result.status).toBe("failed");
  });

  it("rejects publication when draft has media attachments", async () => {
    const { service } = buildPublicationHarness({ mediaAttachmentCount: 2 });
    await expect(
      service.requestPublication({
        draftId: "draft-1",
        version: 1,
        clientRequestId: "idem-12345678",
        triggeredBy: "approval_ui",
      }),
    ).rejects.toMatchObject<Partial<AppError>>({ code: Codes.MEDIA_PUBLISH_NOT_SUPPORTED });
  });
});

describe("DraftService version invalidation", () => {
  it("invalidates active approvals when draft body changes", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const db = {
      draft: {
        findUnique: vi.fn().mockResolvedValue({
          id: "draft-1",
          versions: [{ version: 1 }],
        }),
        update: vi.fn(),
      },
      draftVersion: {
        create: vi.fn().mockResolvedValue({}),
      },
      approval: {
        count: vi.fn().mockResolvedValue(1),
        updateMany,
      },
      publicationAuthorization: {
        count: vi.fn().mockResolvedValue(0),
        updateMany: vi.fn(),
      },
    } as unknown as PrismaClient;

    const drafts = new DraftService(db);
    const result = await drafts.updateDraft({
      draftId: "draft-1",
      bodyText: "updated copy",
    });

    expect(result.approval_invalidated).toBe(true);
    expect(updateMany).toHaveBeenCalled();
  });
});