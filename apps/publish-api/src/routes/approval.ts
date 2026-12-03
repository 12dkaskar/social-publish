import type { FastifyInstance } from "fastify";
import { ApproveDraftRequest, AuthorizePublishRequest } from "@social-publish/contracts";
import { requireApprovalKey } from "../middleware/auth.js";

export async function registerApprovalRoutes(app: FastifyInstance) {
  const auth = requireApprovalKey(app);

  app.get("/v1/approval/drafts/:draftId", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const draft = await app.services.db.draft.findUnique({
      where: { id: draftId },
      include: { platformAccount: true },
    });
    if (!draft) {
      return reply.status(404).send({
        error: { code: "DRAFT_NOT_FOUND", message: "Draft not found" },
        correlation_id: req.id,
      });
    }

    const version = await app.services.drafts.getLatestVersion(draftId);
    const mediaFp = await app.services.drafts.getMediaFingerprint(draftId);
    const approval = await app.services.db.approval.findFirst({
      where: { draftId, status: "active" },
    });
    const authz = await app.services.approvals.getActiveAuthorization(draftId);

    return reply.send({
      draft_id: draftId,
      version: version.version,
      body_text: version.bodyText,
      body_sha256: version.bodySha256,
      media_fingerprint_sha256: mediaFp,
      platform: draft.platform,
      destination_account_label:
        draft.platformAccount.displayName ?? draft.platformAccount.accountKey,
      has_active_approval: approval != null,
      has_active_authorization: authz != null,
    });
  });

  app.post("/v1/approval/drafts/:draftId/approve", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const body = ApproveDraftRequest.parse(req.body);
    const result = await app.services.approvals.approveDraft({
      draftId,
      version: body.version,
      bodySha256: body.body_sha256,
      mediaFingerprintSha256: body.media_fingerprint_sha256,
      approverSubject: "local-ui",
    });
    return reply.send(result);
  });

  app.post(
    "/v1/approval/drafts/:draftId/authorize-publish",
    { preHandler: auth },
    async (req, reply) => {
      const draftId = (req.params as { draftId: string }).draftId;
      const body = AuthorizePublishRequest.parse(req.body);
      const result = await app.services.approvals.authorizePublish({
        draftId,
        ttlSeconds: body.ttl_seconds,
        allowMcpTrigger: body.allow_mcp_trigger,
      });
      return reply.send(result);
    },
  );

  app.post("/v1/approval/drafts/:draftId/publish", { preHandler: auth }, async (req, reply) => {
    const draftId = (req.params as { draftId: string }).draftId;
    const version = await app.services.drafts.getLatestVersion(draftId);
    const clientRequestId = crypto.randomUUID();
    const result = await app.services.publications.requestPublication({
      draftId,
      version: version.version,
      clientRequestId,
      triggeredBy: "approval_ui",
    });
    return reply.send(result);
  });
}