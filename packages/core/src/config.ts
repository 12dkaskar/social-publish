import { z } from "zod";

const LinkedInVisibilitySchema = z.enum(["CONNECTIONS", "PUBLIC"]);

export const AppConfigSchema = z.object({
  nodeEnv: z.enum(["development", "test", "production"]).default("development"),
  port: z.coerce.number().int().positive().default(8090),
  databaseUrl: z.string().min(1),
  mcpServiceToken: z.string().min(16),
  adminApiToken: z.string().min(16),
  approvalApiKey: z.string().min(16),
  livePublishEnabled: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  duplicateWindowDays: z.coerce.number().int().positive().default(30),
  mediaRoot: z.string().default("./data/media"),
  linkedInAccessToken: z.string().optional(),
  linkedInMemberNetworkVisibility: LinkedInVisibilitySchema.default("CONNECTIONS"),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return AppConfigSchema.parse({
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    mcpServiceToken: env.MCP_SERVICE_TOKEN,
    adminApiToken: env.ADMIN_API_TOKEN,
    approvalApiKey: env.APPROVAL_API_KEY,
    livePublishEnabled: env.LIVE_PUBLISH_ENABLED,
    duplicateWindowDays: env.DUPLICATE_WINDOW_DAYS,
    mediaRoot: env.MEDIA_ROOT,
    linkedInAccessToken: env.LINKEDIN_ACCESS_TOKEN,
    linkedInMemberNetworkVisibility: env.LINKEDIN_MEMBER_NETWORK_VISIBILITY,
  });
}