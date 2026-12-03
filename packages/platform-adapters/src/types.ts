export type PublishCapability = "text" | "single_image" | "multi_image" | "video";

export type PlatformId = "linkedin" | "instagram" | "medium";

export interface AdapterContext {
  destinationAccountId: string;
  dryRun: boolean;
  idempotencyKey: string;
}

export interface TextPublishInput {
  bodyUtf8: string;
  authorUrn?: string;
}

export interface MediaPublishInput {
  bodyUtf8?: string;
  media: Array<{ storageKey: string; sha256: string; mimeType: string }>;
}

export interface MemberIdentity {
  subject: string;
  displayName?: string;
  authorUrn: string;
}

export interface PublishResult {
  outcome: "succeeded" | "dry_run" | "failed" | "ambiguous";
  platformPostId?: string;
  upstream?: { statusCode?: number; requestId?: string };
  errorCode?: string;
  errorMessage?: string;
}

export interface PlatformAdapter {
  readonly platform: PlatformId;
  validateCredentials(): Promise<MemberIdentity>;
  publishText(ctx: AdapterContext, input: TextPublishInput): Promise<PublishResult>;
  publishSingleImage(ctx: AdapterContext, input: MediaPublishInput): Promise<PublishResult>;
  publishMultiImage(ctx: AdapterContext, input: MediaPublishInput): Promise<PublishResult>;
  publishVideo(ctx: AdapterContext, input: MediaPublishInput): Promise<PublishResult>;
}