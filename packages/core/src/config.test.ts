import { describe, expect, it } from "vitest";
import { AppConfigSchema } from "./config.js";

describe("AppConfigSchema", () => {
  it("defaults live publish off and CONNECTIONS visibility", () => {
    const cfg = AppConfigSchema.parse({
      databaseUrl: "postgresql://x",
      mcpServiceToken: "1234567890123456",
      adminApiToken: "1234567890123456",
      approvalApiKey: "1234567890123456",
    });
    expect(cfg.livePublishEnabled).toBe(false);
    expect(cfg.linkedInMemberNetworkVisibility).toBe("CONNECTIONS");
    expect(cfg.duplicateWindowDays).toBe(30);
  });
});