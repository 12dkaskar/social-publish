import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, Codes } from "@social-publish/core";
import { registerAppErrorHandler } from "./error-handler.js";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public");

describe("registerAppErrorHandler", () => {
  it("returns HTTP 412 for AUTHORIZATION_REQUIRED AppError from core", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.get("/probe", async () => {
      throw new AppError(
        Codes.AUTHORIZATION_REQUIRED,
        "Publication authorization required",
        412,
      );
    });

    const res = await app.inject({ method: "GET", url: "/probe" });
    expect(res.statusCode).toBe(412);
    const body = res.json() as { error: { code: string } };
    expect(body.error.code).toBe(Codes.AUTHORIZATION_REQUIRED);
    await app.close();
  });

  it("returns HTTP 412 when static plugin is registered after routes (production order)", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.get("/probe", async () => {
      throw new AppError(
        Codes.AUTHORIZATION_REQUIRED,
        "Publication authorization required",
        412,
      );
    });
    await app.register(fastifyStatic, { root: publicDir, prefix: "/approval/" });

    const res = await app.inject({ method: "GET", url: "/probe" });
    expect(res.statusCode).toBe(412);
    await app.close();
  });

  it("returns HTTP 500 when a non-AppError is thrown", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.get("/probe", async () => {
      throw new Error("unexpected");
    });

    const res = await app.inject({ method: "GET", url: "/probe" });
    expect(res.statusCode).toBe(500);
    await app.close();
  });

  it("returns HTTP 400 for empty application/json body (FST_ERR_CTP_EMPTY_JSON_BODY)", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.post("/probe", async () => ({}));

    const res = await app.inject({
      method: "POST",
      url: "/probe",
      headers: { "content-type": "application/json" },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { code: string }; correlation_id: string };
    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(body.correlation_id).toBeTruthy();
    await app.close();
  });

  it("returns HTTP 400 for malformed JSON body", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.post("/probe", async () => ({}));

    const res = await app.inject({
      method: "POST",
      url: "/probe",
      headers: { "content-type": "application/json" },
      payload: "{",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: "INVALID_REQUEST", message: "Invalid JSON body" } });
    await app.close();
  });

  it("returns HTTP 415 for unsupported media type", async () => {
    const app = Fastify({ logger: false });
    registerAppErrorHandler(app);
    app.post(
      "/probe",
      { schema: { body: { type: "object", properties: { ok: { type: "boolean" } } } } },
      async () => ({}),
    );

    const res = await app.inject({
      method: "POST",
      url: "/probe",
      headers: { "content-type": "text/xml" },
      payload: "<x/>",
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
    await app.close();
  });
});