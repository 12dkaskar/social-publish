import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import type { AppConfig } from "@social-publish/core";
import type { PrismaClient } from "@social-publish/db";
import { registerAppErrorHandler } from "../plugins/error-handler.js";
import { registerInternalRoutes } from "./internal.js";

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

async function createTestApp() {
  const findMany = vi.fn().mockResolvedValue([]);
  const app = Fastify({ logger: false });
  app.decorate("config", testConfig);
  app.decorate("services", {
    drafts: {},
    approvals: {},
    media: {},
    publications: {},
    db: {
      publicationJob: { findMany },
    } as unknown as PrismaClient,
  });
  registerAppErrorHandler(app);
  await registerInternalRoutes(app);
  return { app, findMany };
}

describe("GET /v1/internal/publications query validation", () => {
  it("returns 400 for invalid limit query values", async () => {
    const { app } = await createTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/v1/internal/publications?limit=nope",
      headers: { authorization: `Bearer ${mcpToken}` },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_REQUEST");
    await app.close();
  });

  it("returns 400 for out-of-range limit", async () => {
    const { app } = await createTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/v1/internal/publications?limit=51",
      headers: { authorization: `Bearer ${mcpToken}` },
    });

    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it("accepts limit as HTTP query string and applies take", async () => {
    const { app, findMany } = await createTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/v1/internal/publications?limit=5",
      headers: { authorization: `Bearer ${mcpToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5 }),
    );
    await app.close();
  });

  it("defaults limit to 20 when limit query param is omitted", async () => {
    const { app, findMany } = await createTestApp();

    const res = await app.inject({
      method: "GET",
      url: "/v1/internal/publications",
      headers: { authorization: `Bearer ${mcpToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 20 }),
    );
    await app.close();
  });
});