import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { AppError, Codes } from "@social-publish/core";
import { registerAppErrorHandler } from "./error-handler.js";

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
});