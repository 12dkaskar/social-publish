import { z } from "zod";
import {
  DraftIdSchema,
  PlatformSchema,
  PublicationJobStatusSchema,
  Sha256Schema,
} from "./common.js";

export const CreateDraftInput = z.object({
  platform: z.literal("linkedin"),
  destination_account_id: z.string().uuid(),
  body_text: z.string().min(1).max(30_000),
  content_session_id: z.string().uuid().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  client_request_id: z.string().max(128).optional(),
});

export const CreateDraftOutput = z.object({
  draft_id: z.string().uuid(),
  version: z.literal(1),
  body_sha256: Sha256Schema,
  status: z.literal("open"),
  preview_excerpt: z.string().max(280),
});

export const UpdateDraftInput = z.object({
  draft_id: DraftIdSchema,
  expected_version: z.number().int().positive().optional(),
  body_text: z.string().min(1).max(30_000),
});

export const UpdateDraftOutput = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int().positive(),
  body_sha256: Sha256Schema,
  approval_invalidated: z.boolean(),
});

export const PreviewDraftInput = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int().positive().optional(),
});

export const PreviewDraftOutput = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int(),
  body_text: z.string(),
  body_byte_length: z.number().int(),
  body_sha256: Sha256Schema,
  media: z.array(
    z.object({
      storage_key: z.string(),
      sha256: Sha256Schema,
      mime_type: z.string(),
      sort_order: z.number().int(),
    }),
  ),
  platform: PlatformSchema,
  destination_account_label: z.string(),
});

export const AttachMediaInput = z.object({
  draft_id: DraftIdSchema,
  attachments: z
    .array(
      z.object({
        storage_key: z.string().min(1),
        sha256: Sha256Schema,
        mime_type: z.string(),
        sort_order: z.number().int().nonnegative(),
      }),
    )
    .min(1)
    .max(20),
});

export const AttachMediaOutput = z.object({
  draft_id: DraftIdSchema,
  media_fingerprint_sha256: Sha256Schema,
  approval_invalidated: z.boolean(),
});

export const GetDraftStatusInput = z.object({
  draft_id: DraftIdSchema,
});

export const DraftStatusSchema = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int(),
  body_sha256: Sha256Schema,
  media_fingerprint_sha256: Sha256Schema,
  has_active_approval: z.boolean(),
  has_active_publication_authorization: z.boolean(),
  allow_mcp_trigger: z.boolean(),
  live_publish_enabled: z.boolean(),
});

export const RequestPublicationInput = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int().positive(),
  client_request_id: z.string().min(8).max(128),
});

export const RequestPublicationOutput = z.object({
  publication_job_id: z.string().uuid(),
  status: PublicationJobStatusSchema,
  duplicate_blocked: z.boolean(),
  platform_post_id: z.string().optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});

export const GetPublicationStatusInput = z.object({
  publication_job_id: z.string().uuid(),
});

export const ListPublicationsInput = z.object({
  draft_id: DraftIdSchema.optional(),
  destination_account_id: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().optional(),
});

export const PublicationSummarySchema = z.object({
  publication_job_id: z.string().uuid(),
  draft_id: DraftIdSchema,
  version: z.number().int(),
  status: PublicationJobStatusSchema,
  platform_post_id: z.string().nullable(),
  dry_run: z.boolean(),
  created_at: z.string().datetime(),
  finished_at: z.string().datetime().nullable(),
});

export const ListPublicationsOutput = z.object({
  items: z.array(PublicationSummarySchema),
  next_cursor: z.string().nullable(),
});