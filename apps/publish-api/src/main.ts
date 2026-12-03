import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { createPrismaClient } from "@social-publish/db";
import { LinkedInAdapter } from "@social-publish/platform-adapters";
import {
  ApprovalService,
  DraftService,
  loadConfig,
  MediaService,
  PublicationService,
  AppError,
} from "@social-publish/core";
import { registerApprovalRoutes } from "./routes/approval.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerInternalRoutes } from "./routes/internal.js";
import { errorHandler } from "./plugins/error-handler.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = loadConfig();
  const db = createPrismaClient();

  const linkedIn =
    config.linkedInAccessToken != null && config.linkedInAccessToken.length > 0
      ? new LinkedInAdapter({
          accessToken: config.linkedInAccessToken,
          memberNetworkVisibility: config.linkedInMemberNetworkVisibility,
        })
      : null;

  const drafts = new DraftService(db);
  const approvals = new ApprovalService(db, drafts);
  const media = new MediaService(db, config, drafts);
  const publications = new PublicationService(db, drafts, approvals, config, linkedIn);

  const app = Fastify({
    logger: {
      level: config.nodeEnv === "development" ? "info" : "warn",
      transport:
        config.nodeEnv === "development"
          ? { target: "pino-pretty", options: { colorize: true } }
          : undefined,
      redact: {
        paths: [
          "req.headers.authorization",
          "headers.authorization",
          "LINKEDIN_ACCESS_TOKEN",
        ],
        remove: true,
      },
    },
    genReqId: () => crypto.randomUUID(),
  });

  app.decorate("config", config);
  app.decorate("services", { drafts, approvals, media, publications, db });

  await app.register(errorHandler);
  await registerHealthRoutes(app);
  await registerInternalRoutes(app);
  await registerApprovalRoutes(app);

  const publicDir = join(__dirname, "..", "public");
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: "/approval/",
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.httpStatus).send({
        error: { code: err.code, message: err.message, details: err.details },
        correlation_id: req.id,
      });
    }
    req.log.error(err);
    return reply.status(500).send({
      error: { code: "INTERNAL", message: "Internal server error" },
      correlation_id: req.id,
    });
  });

  await app.listen({ port: config.port, host: "0.0.0.0" });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});