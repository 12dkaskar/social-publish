import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { AppError } from "@social-publish/core";

export function registerAppErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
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
    req.log.error(err);
    return reply.status(500).send({
      error: { code: "INTERNAL", message: "Internal server error" },
      correlation_id: req.id,
    });
  });
}