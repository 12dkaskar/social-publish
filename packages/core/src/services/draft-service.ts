import type { PrismaClient } from "@social-publish/db";
import { AppError, Codes } from "../errors.js";
import { mediaFingerprintSha256, previewExcerpt, sha256Utf8 } from "../hash.js";

export class DraftService {
  constructor(private readonly db: PrismaClient) {}

  async createDraft(params: {
    platformAccountId: string;
    bodyText: string;
    contentSessionId?: string;
  }) {
    const account = await this.db.platformAccount.findUnique({
      where: { id: params.platformAccountId },
    });
    if (!account) {
      throw new AppError(Codes.PLATFORM_ACCOUNT_NOT_FOUND, "Destination account not found", 404);
    }

    const bodySha256 = sha256Utf8(params.bodyText);
    const emptyMediaFp = mediaFingerprintSha256([]);

    const draft = await this.db.draft.create({
      data: {
        platform: account.platform,
        platformAccountId: account.id,
        contentSessionId: params.contentSessionId,
        versions: {
          create: {
            version: 1,
            bodyText: params.bodyText,
            bodySha256,
          },
        },
      },
      include: { platformAccount: true },
    });

    await this.invalidateApprovals(draft.id);

    return {
      draft_id: draft.id,
      version: 1 as const,
      body_sha256: bodySha256,
      status: "open" as const,
      preview_excerpt: previewExcerpt(params.bodyText),
      media_fingerprint_sha256: emptyMediaFp,
    };
  }

  async updateDraft(params: {
    draftId: string;
    bodyText: string;
    expectedVersion?: number;
  }) {
    const draft = await this.db.draft.findUnique({
      where: { id: params.draftId },
      include: {
        versions: { orderBy: { version: "desc" }, take: 1 },
      },
    });
    if (!draft) {
      throw new AppError(Codes.DRAFT_NOT_FOUND, "Draft not found", 404);
    }

    const latest = draft.versions[0];
    if (!latest) {
      throw new AppError(Codes.DRAFT_NOT_FOUND, "Draft has no versions", 404);
    }
    if (params.expectedVersion !== undefined && latest.version !== params.expectedVersion) {
      throw new AppError(Codes.VERSION_MISMATCH, "Draft version conflict", 409, {
        current_version: latest.version,
      });
    }

    const nextVersion = latest.version + 1;
    const bodySha256 = sha256Utf8(params.bodyText);

    await this.db.draftVersion.create({
      data: {
        draftId: draft.id,
        version: nextVersion,
        bodyText: params.bodyText,
        bodySha256,
      },
    });

    const hadApproval = await this.invalidateApprovals(draft.id);

    await this.db.draft.update({
      where: { id: draft.id },
      data: { status: "open", updatedAt: new Date() },
    });

    return {
      draft_id: draft.id,
      version: nextVersion,
      body_sha256: bodySha256,
      approval_invalidated: hadApproval,
    };
  }

  async getLatestVersion(draftId: string) {
    const version = await this.db.draftVersion.findFirst({
      where: { draftId },
      orderBy: { version: "desc" },
    });
    if (!version) {
      throw new AppError(Codes.DRAFT_NOT_FOUND, "Draft not found", 404);
    }
    return version;
  }

  async getMediaFingerprint(draftId: string): Promise<string> {
    const attachments = await this.db.draftMediaAttachment.findMany({
      where: { draftId },
      include: { mediaObject: true },
      orderBy: { sortOrder: "asc" },
    });
    return mediaFingerprintSha256(attachments.map((a) => a.mediaObject.sha256));
  }

  async invalidateApprovals(draftId: string): Promise<boolean> {
    const activeApprovals = await this.db.approval.count({
      where: { draftId, status: "active" },
    });
    const activeAuths = await this.db.publicationAuthorization.count({
      where: { draftId, status: "active" },
    });

    if (activeApprovals === 0 && activeAuths === 0) {
      return false;
    }

    await this.db.approval.updateMany({
      where: { draftId, status: "active" },
      data: { status: "revoked" },
    });
    await this.db.publicationAuthorization.updateMany({
      where: { draftId, status: "active" },
      data: { status: "revoked" },
    });
    return true;
  }
}