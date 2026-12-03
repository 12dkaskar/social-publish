import type { FastifyInstance } from "fastify";
import {
  AttachMediaInput,
  CreateDraftInput,
  GetDraftStatusInput,
  GetPublicationStatusInput,
  ListPublicationsInput,
  PreviewDraftInput,
  RequestPublicationInput,
  UpdateDraftInput,
} from "@social-publish/contracts";
import { requireAdminToken, requireMcpToken } from "../middleware/auth.js";

export async function registerInternalRoutes(app: FastifyInstance) {
  const auth = requireMcpToken(app);

  app.post("/v1/internal/drafts", { preHandler: auth }, async (req, reply) => {
    const body = CreateDraftInput.parse(req.body);
    const created = await app.services.drafts.createDraft({
      platformAccountId: body.destination_account_id,
      bodyText: body.body_text,
      contentSessionId: body.content_session_id,
    });
    return reply.send(created);
  });

  app.patch("/v1/internal/drafts/:draftId", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const body = UpdateDraftInput.parse({ ...(req.body as object), draft_id: draftId });
    const updated = await app.services.drafts.updateDraft({
      draftId,
      bodyText: body.body_text,
      expectedVersion: body.expected_version,
    });
    return reply.send(updated);
  });

  app.get("/v1/internal/drafts/:draftId/preview", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const query = PreviewDraftInput.parse({
      draft_id: draftId,
      version: (req.query as { version?: string }).version
        ? Number((req.query as { version?: string }).version)
        : undefined,
    });

    const draft = await app.services.db.draft.findUnique({
      where: { id: query.draft_id },
      include: {
        platformAccount: true,
        attachments: { include: { mediaObject: true }, orderBy: { sortOrder: "asc" } },
      },
    });
    if (!draft) {
      return reply.status(404).send({
        error: { code: "DRAFT_NOT_FOUND", message: "Draft not found" },
        correlation_id: req.id,
      });
    }

    const versionRow =
      query.version !== undefined
        ? await app.services.db.draftVersion.findUnique({
            where: { draftId_version: { draftId, version: query.version } },
          })
        : await app.services.drafts.getLatestVersion(draftId);

    if (!versionRow) {
      return reply.status(404).send({
        error: { code: "VERSION_MISMATCH", message: "Version not found" },
        correlation_id: req.id,
      });
    }

    return reply.send({
      draft_id: draftId,
      version: versionRow.version,
      body_text: versionRow.bodyText,
      body_byte_length: Buffer.byteLength(versionRow.bodyText, "utf8"),
      body_sha256: versionRow.bodySha256,
      media: draft.attachments.map((a) => ({
        storage_key: a.mediaObject.storageKey,
        sha256: a.mediaObject.sha256,
        mime_type: a.mediaObject.mimeType,
        sort_order: a.sortOrder,
      })),
      platform: draft.platform,
      destination_account_label:
        draft.platformAccount.displayName ?? draft.platformAccount.accountKey,
    });
  });

  app.post("/v1/internal/drafts/:draftId/media", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const body = AttachMediaInput.parse({ ...(req.body as object), draft_id: draftId });
    const result = await app.services.media.attachMedia({
      draftId,
      attachments: body.attachments.map((a) => ({
        storage_key: a.storage_key,
        sha256: a.sha256,
        mime_type: a.mime_type,
        sort_order: a.sort_order,
      })),
    });
    return reply.send(result);
  });

  app.get("/v1/internal/drafts/:draftId/status", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    GetDraftStatusInput.parse({ draft_id: draftId });
    const version = await app.services.drafts.getLatestVersion(draftId);
    const mediaFp = await app.services.drafts.getMediaFingerprint(draftId);
    const authz = await app.services.approvals.getActiveAuthorization(draftId);
    const approval = await app.services.db.approval.findFirst({
      where: { draftId, status: "active" },
    });

    return reply.send({
      draft_id: draftId,
      version: version.version,
      body_sha256: version.bodySha256,
      media_fingerprint_sha256: mediaFp,
      has_active_approval: approval != null,
      has_active_publication_authorization: authz != null,
      allow_mcp_trigger: authz?.allowMcpTrigger ?? false,
      live_publish_enabled: app.config.livePublishEnabled,
    });
  });

  app.post("/v1/internal/publications", { preHandler: auth }, async (req, reply) => {
    const body = RequestPublicationInput.parse(req.body);
    try {
      const result = await app.services.publications.requestPublication({
        draftId: body.draft_id,
        version: body.version,
        clientRequestId: body.client_request_id,
        triggeredBy: "mcp",
      });
      return reply.send(result);
    } catch (err: unknown) {
      throw err;
    }
  });

  app.get("/v1/internal/publications/:jobId", { preHandler: auth }, async (req, reply) => {
    const jobId = (req.params as { jobId: string }).jobId;
    GetPublicationStatusInput.parse({ publication_job_id: jobId });
    const job = await app.services.db.publicationJob.findUnique({
      where: { id: jobId },
      include: { outcome: true },
    });
    if (!job) {
      return reply.status(404).send({
        error: { code: "NOT_FOUND", message: "Publication job not found" },
        correlation_id: req.id,
      });
    }
    return reply.send({
      publication_job_id: job.id,
      status: job.status,
      duplicate_blocked: job.outcome?.errorCode === "DUPLICATE_POST",
      platform_post_id: job.outcome?.platformPostId ?? undefined,
      error: job.outcome?.errorCode
        ? {
            code: job.outcome.errorCode,
            message:
              (job.outcome.errorDetail as { message?: string } | null)?.message ??
              job.outcome.errorCode,
          }
        : undefined,
    });
  });

  app.get("/v1/internal/publications", { preHandler: auth }, async (req, reply) => {
    const query = ListPublicationsInput.parse(req.query);
    const jobs = await app.services.db.publicationJob.findMany({
      where: {
        draftId: query.draft_id,
        platformAccountId: query.destination_account_id,
      },
      orderBy: { createdAt: "desc" },
      take: query.limit,
      include: { outcome: true },
    });

    return reply.send({
      items: jobs.map((j) => ({
        publication_job_id: j.id,
        draft_id: j.draftId,
        version: j.version,
        status: j.status,
        platform_post_id: j.outcome?.platformPostId ?? null,
        dry_run: j.dryRun,
        created_at: j.createdAt.toISOString(),
        finished_at: j.finishedAt?.toISOString() ?? null,
      })),
      next_cursor: null,
    });
  });

  const adminAuth = requireAdminToken(app);

  app.post("/v1/admin/platform-accounts", { preHandler: adminAuth }, async (req, reply) => {
    const body = req.body as {
      platform: "linkedin";
      account_key: string;
      display_name?: string;
    };
    const account = await app.services.db.platformAccount.upsert({
      where: {
        platform_accountKey: { platform: body.platform, accountKey: body.account_key },
      },
      create: {
        platform: body.platform,
        accountKey: body.account_key,
        displayName: body.display_name,
      },
      update: { displayName: body.display_name },
    });
    return reply.send({
      destination_account_id: account.id,
      label: account.displayName ?? account.accountKey,
      preview_excerpt: "",
    });
  });
}