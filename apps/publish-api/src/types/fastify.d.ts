import type { AppConfig } from "@social-publish/core";
import type { ApprovalService, DraftService, MediaService, PublicationService } from "@social-publish/core";
import type { PrismaClient } from "@social-publish/db";

declare module "fastify" {
  interface FastifyInstance {
    config: AppConfig;
    services: {
      drafts: DraftService;
      approvals: ApprovalService;
      media: MediaService;
      publications: PublicationService;
      db: PrismaClient;
    };
  }
}