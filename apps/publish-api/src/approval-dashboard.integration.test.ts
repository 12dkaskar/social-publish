import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { AppError, Codes, type AppConfig, type PublicationService } from "@social-publish/core";
import { buildApp } from "./app.js";
import {
  approvalAuthHeaders,
  approvalDashboardApproveBody,
  approvalDashboardAuthorizeBody,
  approvalJsonAuthHeaders,
} from "./approval-dashboard-http.js";

const approvalKey = "1234567890123456";
const mcpToken = "1234567890123456";
const draftId = "00000000-0000-4000-8000-000000000001";
const publicationJobId = "00000000-0000-4000-8000-000000000002";
const bodySha = "a".repeat(64);
const mediaFp = "b".repeat(64);

const testConfig: AppConfig = {
  nodeEnv: "test",
  port: 8090,
  databaseUrl: "postgresql://test",
  mcpServiceToken: mcpToken,
  adminApiToken: "1234567890123456",
  approvalApiKey: approvalKey,
  livePublishEnabled: false,
  duplicateWindowDays: 30,
  mediaRoot: "./data/media",
  linkedInMemberNetworkVisibility: "CONNECTIONS",
};

const draftView = {
  draft_id: draftId,
  version: 1,
  body_sha256: bodySha,
  media_fingerprint_sha256: mediaFp,
};

const publicIndexHtml = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "public", "index.html"),
  "utf8",
);

function publicationsMock(
  requestPublication: PublicationService["requestPublication"],
): PublicationService {
  return { requestPublication } as unknown as PublicationService;
}

function baseDraftMocks() {
  return {
    db: {
      draft: {
        findUnique: vi.fn().mockResolvedValue({
          id: draftId,
          platform: "linkedin",
          platformAccount: { displayName: "Test Account", accountKey: "acct" },
        }),
      },
      approval: {
        findFirst: vi.fn().mockResolvedValue({ id: "approval-1", status: "active" }),
      },
      publicationJob: {
        findUnique: vi.fn().mockResolvedValue({
          id: publicationJobId,
          status: "dry_run_complete",
          outcome: { errorCode: null, platformPostId: null, errorDetail: null },
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: publicationJobId,
            draftId,
            version: 1,
            status: "dry_run_complete",
            dryRun: true,
            createdAt: new Date("2025-01-01T00:00:00.000Z"),
            finishedAt: new Date("2025-01-01T00:00:01.000Z"),
            outcome: { platformPostId: null },
          },
        ]),
      },
    },
    drafts: {
      getLatestVersion: vi
        .fn()
        .mockResolvedValue({ version: 1, bodyText: "Hello", bodySha256: bodySha }),
      getMediaFingerprint: vi.fn().mockResolvedValue(mediaFp),
    },
    approvals: {
      getActiveAuthorization: vi.fn().mockResolvedValue({ id: "authz-1", allowMcpTrigger: false }),
      approveDraft: vi.fn().mockResolvedValue({ approval_id: "approval-new" }),
      authorizePublish: vi
        .fn()
        .mockResolvedValue({ authorization_id: "authz-new", expires_at: "2026-01-01T00:00:00.000Z" }),
    },
  };
}

describe("approval dashboard HTTP (request construction)", () => {
  it("static UI uses auth-only headers for load draft and publish (no JSON Content-Type without body)", () => {
    expect(publicIndexHtml).toContain("authHeaders()");
    expect(publicIndexHtml).toContain("jsonAuthHeaders()");
    expect(publicIndexHtml).toMatch(
      /getElementById\("publishBtn"\)\.onclick = async \(\) => \{[\s\S]*?headers: authHeaders\(\)/,
    );
  });

  it("load draft without Content-Type succeeds", async () => {
    const mocks = baseDraftMocks();
    const app = await buildApp({
      config: testConfig,
      services: mocks as never,
      registerStatic: false,
    });

    const res = await app.inject({
      method: "GET",
      url: `/v1/approval/drafts/${draftId}`,
      headers: approvalAuthHeaders(approvalKey),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      draft_id: draftId,
      version: 1,
      has_active_approval: true,
    });
    await app.close();
  });

  it("publish now without body omits Content-Type and reaches PublicationService", async () => {
    const requestPublication = vi.fn().mockResolvedValue({
      publication_job_id: "job-dry",
      status: "dry_run_complete",
      duplicate_blocked: false,
    });
    const mocks = baseDraftMocks();
    const app = await buildApp({
      config: testConfig,
      services: {
        ...mocks,
        publications: publicationsMock(requestPublication),
      } as never,
      registerStatic: false,
    });

    const res = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/publish`,
      headers: approvalAuthHeaders(approvalKey),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "dry_run_complete" });
    expect(requestPublication).toHaveBeenCalledWith(
      expect.objectContaining({ draftId, triggeredBy: "approval_ui" }),
    );
    await app.close();
  });

  it("approve and authorize send valid JSON payloads", async () => {
    const mocks = baseDraftMocks();
    const app = await buildApp({
      config: testConfig,
      services: mocks as never,
      registerStatic: false,
    });

    const approveRes = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/approve`,
      headers: approvalJsonAuthHeaders(approvalKey),
      payload: approvalDashboardApproveBody(draftView),
    });
    expect(approveRes.statusCode).toBe(200);
    expect(mocks.approvals.approveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        draftId,
        version: 1,
        bodySha256: bodySha,
        mediaFingerprintSha256: mediaFp,
      }),
    );

    const authRes = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/authorize-publish`,
      headers: approvalJsonAuthHeaders(approvalKey),
      payload: approvalDashboardAuthorizeBody(true),
    });
    expect(authRes.statusCode).toBe(200);
    expect(mocks.approvals.authorizePublish).toHaveBeenCalledWith({
      draftId,
      ttlSeconds: 300,
      allowMcpTrigger: true,
    });
    await app.close();
  });
});

describe("approval dashboard client / parser errors", () => {
  it("returns HTTP 400 for empty JSON body on publish when Content-Type is application/json", async () => {
    const requestPublication = vi.fn();
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
      registerStatic: false,
    });

    const res = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/publish`,
      headers: approvalJsonAuthHeaders(approvalKey),
    });

    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string; message: string }; correlation_id: string };
    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(body.correlation_id).toBeTruthy();
    expect(requestPublication).not.toHaveBeenCalled();
    await app.close();
  });

  it("returns HTTP 400 for malformed JSON on approve", async () => {
    const app = await buildApp({ config: testConfig, registerStatic: false });

    const res = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/approve`,
      headers: approvalJsonAuthHeaders(approvalKey),
      payload: "{",
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: "INVALID_REQUEST", message: "Invalid JSON body" } });
    await app.close();
  });

  it("returns HTTP 415 for unsupported media type through bootstrap error handler", async () => {
    const app = await buildApp({ config: testConfig, registerStatic: false });
    app.post(
      "/v1/test/parser-probe",
      { schema: { body: { type: "object", properties: { ok: { type: "boolean" } } } } },
      async () => ({ ok: true }),
    );

    const res = await app.inject({
      method: "POST",
      url: "/v1/test/parser-probe",
      headers: { "content-type": "text/xml" },
      payload: "<x/>",
    });

    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
    await app.close();
  });
});

describe("approval dashboard publication safeguards", () => {
  async function postDashboardPublish(
    app: Awaited<ReturnType<typeof buildApp>>,
    requestPublication: PublicationService["requestPublication"],
  ) {
    return app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/publish`,
      headers: approvalAuthHeaders(approvalKey),
    });
  }

  it("returns HTTP 412 when publication authorization is missing", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: {
        ...baseDraftMocks(),
        publications: publicationsMock(requestPublication),
      } as never,
      registerStatic: false,
    });

    const res = await postDashboardPublish(app, requestPublication);
    expect(res.statusCode).toBe(412);
    expect(res.json()).toMatchObject({
      error: { code: Codes.AUTHORIZATION_REQUIRED },
    });
    await app.close();
  });

  it("blocks duplicate publication (HTTP 200, duplicate_blocked)", async () => {
    const requestPublication = vi.fn().mockResolvedValue({
      publication_job_id: "job-dup",
      status: "failed",
      duplicate_blocked: true,
    });
    const app = await buildApp({
      config: testConfig,
      services: {
        ...baseDraftMocks(),
        publications: publicationsMock(requestPublication),
      } as never,
      registerStatic: false,
    });

    const res = await postDashboardPublish(app, requestPublication);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ duplicate_blocked: true });
    await app.close();
  });

  it("returns HTTP 409 for concurrent publication", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.PUBLICATION_IN_PROGRESS, "Another publication is already in progress", 409),
    );
    const app = await buildApp({
      config: testConfig,
      services: {
        ...baseDraftMocks(),
        publications: publicationsMock(requestPublication),
      } as never,
      registerStatic: false,
    });

    const res = await postDashboardPublish(app, requestPublication);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: Codes.PUBLICATION_IN_PROGRESS } });
    await app.close();
  });

  it("returns HTTP 409 for ambiguous publication", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(
        Codes.AMBIGUOUS_PUBLICATION_UNRESOLVED,
        "A previous publication attempt is ambiguous and must be resolved before retrying",
        409,
      ),
    );
    const app = await buildApp({
      config: testConfig,
      services: {
        ...baseDraftMocks(),
        publications: publicationsMock(requestPublication),
      } as never,
      registerStatic: false,
    });

    const res = await postDashboardPublish(app, requestPublication);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: Codes.AMBIGUOUS_PUBLICATION_UNRESOLVED } });
    await app.close();
  });
});

describe("MCP publication status/history without JSON Content-Type on GET", () => {
  it("loads publication status and history with auth-only headers", async () => {
    const mocks = baseDraftMocks();
    const app = await buildApp({
      config: testConfig,
      services: mocks as never,
      registerStatic: false,
    });

    const statusRes = await app.inject({
      method: "GET",
      url: `/v1/internal/publications/${publicationJobId}`,
      headers: { authorization: `Bearer ${mcpToken}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json()).toMatchObject({ publication_job_id: publicationJobId });

    const listRes = await app.inject({
      method: "GET",
      url: `/v1/internal/publications?draft_id=${draftId}`,
      headers: { authorization: `Bearer ${mcpToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json()).toMatchObject({
      items: [expect.objectContaining({ publication_job_id: publicationJobId })],
    });
    await app.close();
  });
});

describe("approval workflow via dashboard endpoints", () => {
  it("authorize publish returns HTTP 412 without active approval", async () => {
    const mocks = baseDraftMocks();
    mocks.approvals.authorizePublish = vi.fn().mockRejectedValue(
      new AppError(Codes.APPROVAL_REQUIRED, "Active approval required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: mocks as never,
      registerStatic: false,
    });

    const res = await app.inject({
      method: "POST",
      url: `/v1/approval/drafts/${draftId}/authorize-publish`,
      headers: approvalJsonAuthHeaders(approvalKey),
      payload: approvalDashboardAuthorizeBody(false),
    });
    expect(res.statusCode).toBe(412);
    expect(res.json()).toMatchObject({ error: { code: Codes.APPROVAL_REQUIRED } });
    await app.close();
  });
});