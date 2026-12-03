import { z } from "zod";

export const PlatformSchema = z.enum(["linkedin", "instagram", "medium"]);
export type Platform = z.infer<typeof PlatformSchema>;

export const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const DraftIdSchema = z.string().uuid();

export const PublicationJobStatusSchema = z.enum([
  "pending",
  "preflight",
  "executing",
  "succeeded",
  "failed",
  "ambiguous",
  "dry_run_complete",
]);

export type PublicationJobStatus = z.infer<typeof PublicationJobStatusSchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
  correlation_id: z.string(),
});