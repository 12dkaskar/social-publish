import type { MemberIdentity, PublishResult, TextPublishInput } from "../types.js";
import {
  buildLinkedInUgcTextPostBody,
  LINKEDIN_UGC_POSTS_URL,
  LINKEDIN_USERINFO_URL,
  type LinkedInMemberNetworkVisibility,
} from "./ugc-post.js";

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface LinkedInClientOptions {
  accessToken: string;
  memberNetworkVisibility: LinkedInMemberNetworkVisibility;
  fetchImpl?: FetchLike;
  requestTimeoutMs?: number;
}

interface LinkedInUserInfo {
  sub: string;
  name?: string;
  given_name?: string;
  family_name?: string;
}

export class LinkedInAdapter {
  readonly platform = "linkedin" as const;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: LinkedInClientOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.requestTimeoutMs ?? 30_000;
  }

  async validateCredentials(): Promise<MemberIdentity> {
    const res = await this.request(LINKEDIN_USERINFO_URL, { method: "GET" });
    if (res.status === 401) {
      throw new LinkedInApiError("TOKEN_EXPIRED", "LinkedIn access token expired or invalid", 401);
    }
    if (!res.ok) {
      throw await LinkedInApiError.fromResponse(res);
    }
    const data = (await res.json()) as LinkedInUserInfo;
    if (!data.sub) {
      throw new LinkedInApiError("LINKEDIN_VALIDATION", "userinfo missing sub", res.status);
    }
    const joined = [data.given_name, data.family_name].filter(Boolean).join(" ");
    const displayName = data.name ?? (joined || undefined);
    return {
      subject: data.sub,
      displayName,
      authorUrn: `urn:li:person:${data.sub}`,
    };
  }

  async publishText(input: TextPublishInput & { dryRun: boolean }): Promise<PublishResult> {
    if (input.dryRun) {
      return { outcome: "dry_run" };
    }

    let identity: MemberIdentity;
    try {
      identity = await this.validateCredentials();
    } catch (err) {
      if (err instanceof LinkedInApiError) {
        return {
          outcome: "failed",
          errorCode: err.code,
          errorMessage: err.message,
          upstream: { statusCode: err.statusCode },
        };
      }
      throw err;
    }

    const authorUrn = input.authorUrn ?? identity.authorUrn;
    const body = buildLinkedInUgcTextPostBody({
      authorUrn,
      text: input.bodyUtf8,
      visibility: this.opts.memberNetworkVisibility,
    });

    const json = JSON.stringify(body);
    const bytes = new TextEncoder().encode(json);

    let res: Response;
    try {
      res = await this.request(LINKEDIN_UGC_POSTS_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Restli-Protocol-Version": "2.0.0",
        },
        body: bytes,
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        return {
          outcome: "ambiguous",
          errorCode: "PUBLISH_AMBIGUOUS",
          errorMessage: "LinkedIn publish timed out; no automatic retry",
        };
      }
      throw err;
    }

    if (res.status === 201) {
      const platformPostId =
        res.headers.get("x-restli-id") ?? res.headers.get("X-RestLi-Id") ?? undefined;
      return {
        outcome: "succeeded",
        platformPostId,
        upstream: { statusCode: 201, requestId: platformPostId },
      };
    }

    if (res.status === 401) {
      return {
        outcome: "failed",
        errorCode: "TOKEN_EXPIRED",
        errorMessage: "LinkedIn access token expired or invalid",
        upstream: { statusCode: 401 },
      };
    }

    const apiErr = await LinkedInApiError.fromResponse(res);
    return {
      outcome: "failed",
      errorCode: apiErr.code,
      errorMessage: apiErr.message,
      upstream: { statusCode: apiErr.statusCode },
    };
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.opts.accessToken}`,
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

export class LinkedInApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "LinkedInApiError";
  }

  static async fromResponse(res: Response): Promise<LinkedInApiError> {
    let detail: unknown;
    try {
      detail = await res.json();
    } catch {
      detail = await res.text();
    }
    return new LinkedInApiError(
      "LINKEDIN_VALIDATION",
      `LinkedIn API error (${res.status})`,
      res.status,
      detail,
    );
  }
}

function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof DOMException ||
    (err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted")))
  );
}