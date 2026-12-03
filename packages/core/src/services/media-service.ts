import { access, stat } from "node:fs/promises";
import { join, normalize } from "node:path";
import type { PrismaClient } from "@social-publish/db";
import type { AppConfig } from "../config.js";
import { AppError, Codes } from "../errors.js";
import { DraftService } from "./draft-service.js";

export class MediaService {
  constructor(
    private readonly db: PrismaClient,
    private readonly config: AppConfig,
    private readonly drafts: DraftService,
  ) {}

  private resolveStoragePath(storageKey: string): string {
    const root = normalize(this.config.mediaRoot);
    const full = normalize(join(root, storageKey));
    if (!full.startsWith(root)) {
      throw new AppError(Codes.MEDIA_NOT_FOUND, "Invalid storage key", 400);
    }
    return full;
  }

  async attachMedia(params: {
    draftId: string;
    attachments: Array<{
      storage_key: string;
      sha256: string;
      mime_type: string;
      sort_order: number;
    }>;
    contentSessionId?: string;
  }) {
    const draft = await this.db.draft.findUnique({ where: { id: params.draftId } });
    if (!draft) {
      throw new AppError(Codes.DRAFT_NOT_FOUND, "Draft not found", 404);
    }

    for (const item of params.attachments) {
      const path = this.resolveStoragePath(item.storage_key);
      try {
        await access(path);
        const st = await stat(path);
        const media = await this.db.mediaObject.upsert({
          where: { storageKey: item.storage_key },
          create: {
            storageKey: item.storage_key,
            sha256: item.sha256,
            mimeType: item.mime_type,
            byteSize: BigInt(st.size),
            contentSessionId: params.contentSessionId ?? draft.contentSessionId,
          },
          update: {
            sha256: item.sha256,
            mimeType: item.mime_type,
            byteSize: BigInt(st.size),
          },
        });

        await this.db.draftMediaAttachment.upsert({
          where: {
            draftId_mediaObjectId: {
              draftId: params.draftId,
              mediaObjectId: media.id,
            },
          },
          create: {
            draftId: params.draftId,
            mediaObjectId: media.id,
            sortOrder: item.sort_order,
          },
          update: { sortOrder: item.sort_order },
        });
      } catch {
        throw new AppError(Codes.MEDIA_NOT_FOUND, `Media not found: ${item.storage_key}`, 404);
      }
    }

    const approvalInvalidated = await this.drafts.invalidateApprovals(params.draftId);
    const mediaFingerprint = await this.drafts.getMediaFingerprint(params.draftId);

    return {
      draft_id: params.draftId,
      media_fingerprint_sha256: mediaFingerprint,
      approval_invalidated: approvalInvalidated,
    };
  }
}