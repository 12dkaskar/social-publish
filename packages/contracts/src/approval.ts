import { z } from "zod";
import { DraftIdSchema, Sha256Schema } from "./common.js";

export const ApproveDraftRequest = z.object({
  version: z.number().int().positive(),
  body_sha256: Sha256Schema,
  media_fingerprint_sha256: Sha256Schema,
});

export const AuthorizePublishRequest = z.object({
  ttl_seconds: z.number().int().min(60).max(3600).default(300),
  allow_mcp_trigger: z.boolean().default(false),
});

export const ApprovalDraftView = z.object({
  draft_id: DraftIdSchema,
  version: z.number().int(),
  body_text: z.string(),
  body_sha256: Sha256Schema,
  media_fingerprint_sha256: Sha256Schema,
  platform: z.literal("linkedin"),
  destination_account_label: z.string(),
  has_active_approval: z.boolean(),
  has_active_authorization: z.boolean(),
});