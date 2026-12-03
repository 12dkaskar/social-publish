import type { PrismaClient } from "@social-publish/db";
import { AppError, Codes } from "../errors.js";
import { DraftService } from "./draft-service.js";

export class ApprovalService {
  constructor(
    private readonly db: PrismaClient,
    private readonly drafts: DraftService,
  ) {}

  async approveDraft(params: {
    draftId: string;
    version: number;
    bodySha256: string;
    mediaFingerprintSha256: string;
    approverSubject: string;
  }) {
    const draft = await this.db.draft.findUnique({
      where: { id: params.draftId },
      include: { platformAccount: true },
    });
    if (!draft) {
      throw new AppError(Codes.DRAFT_NOT_FOUND, "Draft not found", 404);
    }

    const versionRow = await this.db.draftVersion.findUnique({
      where: { draftId_version: { draftId: params.draftId, version: params.version } },
    });
    if (!versionRow) {
      throw new AppError(Codes.VERSION_MISMATCH, "Draft version not found", 409);
    }

    const currentMediaFp = await this.drafts.getMediaFingerprint(params.draftId);
    if (
      versionRow.bodySha256 !== params.bodySha256 ||
      currentMediaFp !== params.mediaFingerprintSha256
    ) {
      throw new AppError(Codes.HASH_MISMATCH, "Content hash does not match draft version", 409);
    }

    await this.db.approval.updateMany({
      where: { draftId: params.draftId, status: "active" },
      data: { status: "revoked" },
    });

    const approval = await this.db.approval.create({
      data: {
        draftId: params.draftId,
        version: params.version,
        bodySha256: params.bodySha256,
        mediaFingerprintSha256: params.mediaFingerprintSha256,
        platformAccountId: draft.platformAccountId,
        platform: draft.platform,
        approverSubject: params.approverSubject,
        status: "active",
      },
    });

    await this.db.draft.update({
      where: { id: params.draftId },
      data: { status: "approved" },
    });

    return { approval_id: approval.id };
  }

  async authorizePublish(params: {
    draftId: string;
    ttlSeconds: number;
    allowMcpTrigger: boolean;
  }) {
    const approval = await this.db.approval.findFirst({
      where: { draftId: params.draftId, status: "active" },
      orderBy: { approvedAt: "desc" },
    });
    if (!approval) {
      throw new AppError(Codes.APPROVAL_REQUIRED, "Active approval required", 412);
    }

    await this.db.publicationAuthorization.updateMany({
      where: { draftId: params.draftId, status: "active" },
      data: { status: "revoked" },
    });

    const expiresAt = new Date(Date.now() + params.ttlSeconds * 1000);
    const auth = await this.db.publicationAuthorization.create({
      data: {
        draftId: params.draftId,
        approvalId: approval.id,
        version: approval.version,
        bodySha256: approval.bodySha256,
        mediaFingerprintSha256: approval.mediaFingerprintSha256,
        allowMcpTrigger: params.allowMcpTrigger,
        expiresAt,
        status: "active",
      },
    });

    return { authorization_id: auth.id, expires_at: expiresAt.toISOString() };
  }

  async getActiveAuthorization(draftId: string) {
    const now = new Date();
    const auth = await this.db.publicationAuthorization.findFirst({
      where: {
        draftId,
        status: "active",
        expiresAt: { gt: now },
        consumedAt: null,
      },
      orderBy: { authorizedAt: "desc" },
    });
    if (!auth) return null;
    if (auth.expiresAt <= now) {
      await this.db.publicationAuthorization.update({
        where: { id: auth.id },
        data: { status: "expired" },
      });
      return null;
    }
    return auth;
  }
}