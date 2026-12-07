import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, Codes, type AppConfig } from "@social-publish/core";
import type { PublicationService } from "@social-publish/core";
import { buildApp } from "./app.js";
import { registerAppErrorHandler } from "./plugins/error-handler.js";
import { registerInternalRoutes } from "./routes/internal.js";
import { apiRequest, ApiClientError } from "../../publish-mcp/src/api-client.js";

const mcpToken = "1234567890123456";

const testConfig: AppConfig = {
  nodeEnv: "test",
  port: 8090,
  databaseUrl: "postgresql://test",
  mcpServiceToken: mcpToken,
  adminApiToken: "1234567890123456",
  approvalApiKey: "1234567890123456",
  livePublishEnabled: false,
  duplicateWindowDays: 30,
  mediaRoot: "./data/media",
  linkedInMemberNetworkVisibility: "CONNECTIONS",
};

function publicationsMock(
  requestPublication: PublicationService["requestPublication"],
) {
  return { requestPublication } as unknown as PublicationService;
}

async function postPublication(app: Awaited<ReturnType<typeof buildApp>>, body: object) {
  return app.inject({
    method: "POST",
    url: "/v1/internal/publications",
    headers: {
      authorization: `Bearer ${mcpToken}`,
      "content-type": "application/json",
    },
    payload: body,
  });
}

const publicationBody = {
  draft_id: "00000000-0000-4000-8000-000000000001",
  version: 1,
  client_request_id: "client-req-001",
};

describe("publish-api domain errors (bootstrap integration)", () => {
  it("returns HTTP 412 for AUTHORIZATION_REQUIRED from PublicationService", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
      registerStatic: true,
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(412);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error).toEqual({
      code: Codes.AUTHORIZATION_REQUIRED,
      message: "Publication authorization required",
    });
    expect(requestPublication).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("returns HTTP 412 for APPROVAL_REQUIRED", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.APPROVAL_REQUIRED, "Approved version required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
      registerStatic: true,
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(412);
    expect(res.json()).toMatchObject({
      error: { code: Codes.APPROVAL_REQUIRED, message: "Approved version required" },
    });
    await app.close();
  });

  it("returns HTTP 412 when authorization is expired (no active authorization)", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(412);
    await app.close();
  });

  it("returns duplicate publication contract (HTTP 200, duplicate_blocked)", async () => {
    const requestPublication = vi.fn().mockResolvedValue({
      publication_job_id: "job-dup",
      status: "failed",
      duplicate_blocked: true,
    });
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      publication_job_id: "job-dup",
      duplicate_blocked: true,
    });
    await app.close();
  });

  it("returns HTTP 409 for concurrent publication (PUBLICATION_IN_PROGRESS)", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(
        Codes.PUBLICATION_IN_PROGRESS,
        "Another publication is already in progress for this draft version or content",
        409,
      ),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: Codes.PUBLICATION_IN_PROGRESS } });
    await app.close();
  });

  it("returns HTTP 409 for unresolved ambiguous publication", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(
        Codes.AMBIGUOUS_PUBLICATION_UNRESOLVED,
        "A previous publication attempt is ambiguous and must be resolved before retrying",
        409,
      ),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: Codes.AMBIGUOUS_PUBLICATION_UNRESOLVED } });
    await app.close();
  });

  it("returns sanitized HTTP 500 for unknown exceptions", async () => {
    const requestPublication = vi.fn().mockRejectedValue(new Error("database connection leaked"));
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(500);
    const body = res.json() as { error: { code: string; message: string } };
    expect(body.error.code).toBe("INTERNAL");
    expect(body.error.message).toBe("Internal server error");
    expect(JSON.stringify(body)).not.toContain("database connection leaked");
    await app.close();
  });

  it("does not create a publication job when publication is rejected", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );
    const create = vi.fn();
    const app = await buildApp({
      config: testConfig,
      services: {
        publications: publicationsMock(requestPublication),
        db: { publicationJob: { create } } as never,
      },
    });

    await postPublication(app, publicationBody);
    expect(create).not.toHaveBeenCalled();
    await app.close();
  });

  it("preserves idempotent replay from PublicationService without duplicate jobs", async () => {
    const output = {
      publication_job_id: "job-existing",
      status: "dry_run_complete",
      duplicate_blocked: false,
    };
    const requestPublication = vi.fn().mockResolvedValue(output);
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
    });

    const first = await postPublication(app, publicationBody);
    const second = await postPublication(app, publicationBody);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json()).toEqual(output);
    expect(second.json()).toEqual(output);
    expect(requestPublication).toHaveBeenCalledTimes(2);
    await app.close();
  });
});

describe("production plugin order regression", () => {
  it("maps domain errors when @fastify/static is registered after routes", async () => {
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );

    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.decorate("config", testConfig);
    app.decorate("services", {
      drafts: {},
      approvals: {},
      media: {},
      publications: publicationsMock(requestPublication),
      db: { publicationJob: { findMany: vi.fn() } },
    });
    await registerInternalRoutes(app);
    const publicDir = join(__dirname, "..", "public");
    await app.register(fastifyStatic, { root: publicDir, prefix: "/approval/" });

    const res = await postPublication(app, publicationBody);
    expect(res.statusCode).toBe(412);
    await app.close();
  });
});

describe("MCP client preserves domain errors from API envelope", () => {
  it("maps 412 AUTHORIZATION_REQUIRED with retryable false", async () => {
    const requestPublication = vi.fn().mockRejectedValue(
      new AppError(Codes.AUTHORIZATION_REQUIRED, "Publication authorization required", 412),
    );
    const app = await buildApp({
      config: testConfig,
      services: { publications: publicationsMock(requestPublication) },
      registerStatic: false,
    });

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 8090;

    try {
      await apiRequest(`http://127.0.0.1:${port}`, mcpToken, "/v1/internal/publications", {
        method: "POST",
        body: publicationBody,
      });
      expect.fail("expected ApiClientError");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      expect((err as ApiClientError).payload).toEqual({
        http_status: 412,
        code: Codes.AUTHORIZATION_REQUIRED,
        message: "Publication authorization required",
        retryable: false,
      });
    } finally {
      await app.close();
    }
  });
});