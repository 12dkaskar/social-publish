import type { PrismaClient, PublicationJobStatus } from "@social-publish/db";
import type { LinkedInAdapter } from "@social-publish/platform-adapters";
import type { AppConfig } from "../config.js";
import { AppError, Codes } from "../errors.js";
import { DraftService } from "./draft-service.js";
import { ApprovalService } from "./approval-service.js";

export class PublicationService {
  constructor(
    private readonly db: PrismaClient,
    private readonly drafts: DraftService,
    private readonly approvals: ApprovalService,
    private readonly config: AppConfig,
    private readonly linkedIn: LinkedInAdapter | null,
  ) {}

  async requestPublication(params: {
    draftId: string;
    version: number;
    clientRequestId: string;
    triggeredBy: "mcp" | "approval_ui";
  }) {
    const existing = await this.db.publicationJob.findUnique({
      where: { idempotencyKey: params.clientRequestId },
      include: { outcome: true },
    });
    if (existing) {
      return this.toOutput(existing);
    }

    const versionRow = await this.db.draftVersion.findUnique({
      where: { draftId_version: { draftId: params.draftId, version: params.version } },
    });
    if (!versionRow) {
      throw new AppError(Codes.VERSION_MISMATCH, "Draft version not found", 409);
    }

    const approval = await this.db.approval.findFirst({
      where: {
        draftId: params.draftId,
        status: "active",
        version: params.version,
        bodySha256: versionRow.bodySha256,
      },
    });
    if (!approval) {
      throw new AppError(Codes.APPROVAL_REQUIRED, "Approved version required", 412);
    }

    const mediaFp = await this.drafts.getMediaFingerprint(params.draftId);
    if (mediaFp !== approval.mediaFingerprintSha256) {
      throw new AppError(Codes.HASH_MISMATCH, "Media fingerprint changed since approval", 409);
    }

    const authorization = await this.approvals.getActiveAuthorization(params.draftId);
    if (!authorization) {
      throw new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412);
    }
    if (
      authorization.version !== params.version ||
      authorization.bodySha256 !== versionRow.bodySha256
    ) {
      throw new AppError(Codes.HASH_MISMATCH, "Authorization does not match version", 409);
    }

    if (params.triggeredBy === "mcp" && !authorization.allowMcpTrigger) {
      throw new AppError(
        Codes.MCP_PUBLISH_NOT_ALLOWED,
        "MCP publish not allowed; use approval UI or enable allow_mcp_trigger",
        403,
      );
    }

    const mediaAttachmentCount = await this.db.draftMediaAttachment.count({
      where: { draftId: params.draftId },
    });
    if (mediaAttachmentCount > 0) {
      throw new AppError(
        Codes.MEDIA_PUBLISH_NOT_SUPPORTED,
        "LinkedIn image and video publishing is not implemented; remove media attachments before publishing",
        422,
      );
    }

    const draft = await this.db.draft.findUniqueOrThrow({
      where: { id: params.draftId },
    });

    const duplicate = await this.findDuplicate(
      versionRow.bodySha256,
      draft.platformAccountId,
    );
    if (duplicate) {
      const job = await this.db.publicationJob.create({
        data: {
          draftId: params.draftId,
          platformAccountId: draft.platformAccountId,
          version: params.version,
          bodySha256: versionRow.bodySha256,
          idempotencyKey: params.clientRequestId,
          triggeredBy: params.triggeredBy,
          status: "failed",
          dryRun: !this.config.livePublishEnabled,
          finishedAt: new Date(),
          outcome: {
            create: {
              outcome: "failed",
              errorCode: Codes.DUPLICATE_POST,
              errorDetail: { duplicate_job_id: duplicate.id },
            },
          },
        },
        include: { outcome: true },
      });
      const out = this.toOutput(job);
      return { ...out, duplicate_blocked: true };
    }

    const dryRun = !this.config.livePublishEnabled;
    let job = await this.db.publicationJob.create({
      data: {
        draftId: params.draftId,
        platformAccountId: draft.platformAccountId,
        version: params.version,
        bodySha256: versionRow.bodySha256,
        idempotencyKey: params.clientRequestId,
        triggeredBy: params.triggeredBy,
        status: "executing",
        dryRun,
        startedAt: new Date(),
      },
    });

    let status: PublicationJobStatus = dryRun ? "dry_run_complete" : "succeeded";
    let platformPostId: string | undefined;
    let errorCode: string | undefined;
    let errorMessage: string | undefined;

    if (this.linkedIn) {
      const result = await this.linkedIn.publishText({
        bodyUtf8: versionRow.bodyText,
        dryRun,
      });
      if (result.outcome === "succeeded") {
        platformPostId = result.platformPostId;
        status = "succeeded";
      } else if (result.outcome === "dry_run") {
        status = "dry_run_complete";
      } else if (result.outcome === "ambiguous") {
        status = "ambiguous";
        errorCode = result.errorCode;
        errorMessage = result.errorMessage;
      } else {
        status = "failed";
        errorCode = result.errorCode;
        errorMessage = result.errorMessage;
      }
    } else if (!dryRun) {
      status = "failed";
      errorCode = "LINKEDIN_NOT_CONFIGURED";
      errorMessage = "LinkedIn access token not configured on publish-api";
    }

    const finishedJob = await this.db.publicationJob.update({
      where: { id: job.id },
      data: {
        status,
        finishedAt: new Date(),
        outcome: {
          create: {
            outcome: status,
            platformPostId: platformPostId ?? null,
            errorCode: errorCode ?? null,
            errorDetail: errorMessage ? { message: errorMessage } : undefined,
            upstreamMeta: undefined,
          },
        },
      },
      include: { outcome: true },
    });

    if (status !== "ambiguous" && status !== "failed") {
      await this.db.publicationAuthorization.update({
        where: { id: authorization.id },
        data: { status: "consumed", consumedAt: new Date() },
      });
    }

    const output = this.toOutput(finishedJob);
    return { ...output, duplicate_blocked: false };
  }

  private async findDuplicate(bodySha256: string, platformAccountId: string) {
    const windowStart = new Date(
      Date.now() - this.config.duplicateWindowDays * 24 * 60 * 60 * 1000,
    );
    return this.db.publicationJob.findFirst({
      where: {
        bodySha256,
        platformAccountId,
        status: "succeeded",
        dryRun: false,
        createdAt: { gte: windowStart },
      },
    });
  }

  private toOutput(job: {
    id: string;
    status: PublicationJobStatus;
    outcome: {
      platformPostId: string | null;
      errorCode: string | null;
      errorDetail: unknown;
    } | null;
  }) {
    const detail = job.outcome?.errorDetail as { message?: string } | null | undefined;
    return {
      publication_job_id: job.id,
      status: job.status,
      duplicate_blocked: job.outcome?.errorCode === Codes.DUPLICATE_POST,
      platform_post_id: job.outcome?.platformPostId ?? undefined,
      error:
        job.outcome?.errorCode && (detail?.message || job.outcome.errorCode)
          ? {
              code: job.outcome.errorCode,
              message: detail?.message ?? job.outcome.errorCode,
            }
          : undefined,
    };
  }
}