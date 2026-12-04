import { z } from "zod";
import { DraftIdSchema } from "./common.js";

/**
 * Normalize a single HTTP query value to a strict non-negative integer string, then to number.
 * Rejects empty strings, booleans, null, arrays (including duplicate query keys), fractions, and non-digits.
 */
export function coerceStrictQueryInt(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (value === null || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value)) {
      return value;
    }
    return value;
  }
  if (typeof value !== "string") {
    return value;
  }
  if (value === "" || !/^\d+$/.test(value)) {
    return value;
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    return value;
  }
  return n;
}

const optionalStrictQueryInt = z.preprocess(
  coerceStrictQueryInt,
  z.number().int().positive().optional(),
);

const listLimitQueryInt = z.preprocess(
  coerceStrictQueryInt,
  z.number().int().min(1).max(50).default(20),
);

/** HTTP querystring shape for GET /v1/internal/publications (MCP list_publications proxy). */
export const ListPublicationsQueryInput = z.object({
  draft_id: DraftIdSchema.optional(),
  destination_account_id: z.string().uuid().optional(),
  limit: listLimitQueryInt,
  cursor: z.string().min(1).optional(),
});

/** HTTP querystring shape for GET /v1/internal/drafts/:draftId/preview */
export const PreviewDraftQueryInput = z.object({
  draft_id: DraftIdSchema,
  version: optionalStrictQueryInt,
});

export type ListPublicationsQuery = z.infer<typeof ListPublicationsQueryInput>;
export type PreviewDraftQuery = z.infer<typeof PreviewDraftQueryInput>;