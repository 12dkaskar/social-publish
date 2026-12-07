import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { createPrismaClient } from "@social-publish/db";
import { LinkedInAdapter } from "@social-publish/platform-adapters";
import {
  ApprovalService,
  DraftService,
  loadConfig,
  MediaService,
  PublicationService,
  type AppConfig,
} from "@social-publish/core";
import type { PrismaClient } from "@social-publish/db";
import { registerApprovalRoutes } from "./routes/approval.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerInternalRoutes } from "./routes/internal.js";
import { registerAppErrorHandler } from "./plugins/error-handler.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export type AppServices = FastifyInstance["services"];

export type BuildAppOptions = {
  config?: AppConfig;
  services?: Partial<AppServices>;
  /** When false, skips @fastify/static (default true — matches production). */
  registerStatic?: boolean;
};

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const db = options.services?.db ?? createPrismaClient();

  const linkedIn =
    config.linkedInAccessToken != null && config.linkedInAccessToken.length > 0
      ? new LinkedInAdapter({
          accessToken: config.linkedInAccessToken,
          memberNetworkVisibility: config.linkedInMemberNetworkVisibility,
        })
      : null;

  const drafts = options.services?.drafts ?? new DraftService(db);
  const approvals = options.services?.approvals ?? new ApprovalService(db, drafts);
  const media = options.services?.media ?? new MediaService(db, config, drafts);
  const publications =
    options.services?.publications ??
    new PublicationService(db, drafts, approvals, config, linkedIn);

  const app = Fastify({
    logger:
      config.nodeEnv === "development"
        ? {
            level: "info",
            transport: { target: "pino-pretty", options: { colorize: true } },
            redact: {
              paths: [
                "req.headers.authorization",
                "headers.authorization",
                "LINKEDIN_ACCESS_TOKEN",
              ],
              remove: true,
            },
          }
        : {
            level: "warn",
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
  app.decorate("services", {
    drafts,
    approvals,
    media,
    publications,
    db,
  });

  // Must run before routes and encapsulated plugins (e.g. @fastify/static).
  // Registering a child plugin after routes but before setErrorHandler leaves
  // route errors on Fastify's default handler (HTTP 500 for domain errors).
  registerAppErrorHandler(app);

  await registerHealthRoutes(app);
  await registerInternalRoutes(app);
  await registerApprovalRoutes(app);

  if (options.registerStatic !== false) {
    const publicDir = join(__dirname, "..", "public");
    await app.register(fastifyStatic, {
      root: publicDir,
      prefix: "/approval/",
    });
  }

  return app;
}