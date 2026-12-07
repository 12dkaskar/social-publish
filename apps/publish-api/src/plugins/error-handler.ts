import type { FastifyError, FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { isAppError } from "@social-publish/core";

function mapFastifyClientError(
  err: FastifyError,
): { status: number; code: string; message: string } | null {
  if (typeof err.code !== "string" || !err.code.startsWith("FST_ERR_")) {
    return null;
  }
  const status = err.statusCode ?? 500;
  if (status < 400 || status >= 500) {
    return null;
  }

  switch (err.code) {
    case "FST_ERR_CTP_EMPTY_JSON_BODY":
      return {
        status: 400,
        code: "INVALID_REQUEST",
        message: "Request body is required when Content-Type is application/json",
      };
    case "FST_ERR_CTP_INVALID_JSON_BODY":
      return { status: 400, code: "INVALID_REQUEST", message: "Invalid JSON body" };
    case "FST_ERR_CTP_INVALID_MEDIA_TYPE":
      return { status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported media type" };
    default:
      if (status === 415) {
        return { status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "Unsupported media type" };
      }
      if (status === 400) {
        return { status: 400, code: "INVALID_REQUEST", message: err.message };
      }
      return { status, code: "INVALID_REQUEST", message: err.message };
  }
}

export function registerAppErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, req, reply) => {
    if (isAppError(err)) {
      return reply.status(err.httpStatus).send({
        error: { code: err.code, message: err.message, details: err.details },
        correlation_id: req.id,
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: "INVALID_REQUEST",
          message: "Invalid request parameters",
          details: err.issues,
        },
        correlation_id: req.id,
      });
    }
    const fastifyClient = mapFastifyClientError(err as FastifyError);
    if (fastifyClient) {
      return reply.status(fastifyClient.status).send({
        error: { code: fastifyClient.code, message: fastifyClient.message },
        correlation_id: req.id,
      });
    }
    req.log.error(err);
    return reply.status(500).send({
      error: { code: "INTERNAL", message: "Internal server error" },
      correlation_id: req.id,
    });
  });
}