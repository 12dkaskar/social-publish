import { describe, expect, it, vi } from "vitest";
import { LinkedInAdapter, type FetchLike } from "./client.js";

describe("LinkedInAdapter", () => {
  it("does not call LinkedIn when dryRun is true", async () => {
    const fetchImpl = vi.fn();
    const adapter = new LinkedInAdapter({
      accessToken: "test-token",
      memberNetworkVisibility: "CONNECTIONS",
      fetchImpl: fetchImpl as unknown as FetchLike,
    });
    const result = await adapter.publishText({ bodyUtf8: "hello", dryRun: true });
    expect(result.outcome).toBe("dry_run");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts UTF-8 JSON to /v2/ugcPosts on success", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("userinfo")) {
        return new Response(JSON.stringify({ sub: "YENWoZekVM", name: "Test User" }), {
          status: 200,
        });
      }
      if (url.includes("ugcPosts")) {
        const headers = new Headers();
        headers.set("x-restli-id", "urn:li:share:123");
        return new Response(null, { status: 201, headers });
      }
      return new Response("not found", { status: 404 });
    });

    const adapter = new LinkedInAdapter({
      accessToken: "test-token",
      memberNetworkVisibility: "CONNECTIONS",
      fetchImpl: fetchImpl as unknown as FetchLike,
    });

    const result = await adapter.publishText({
      bodyUtf8: "Line one\n\nLine two",
      dryRun: false,
    });

    expect(result.outcome).toBe("succeeded");
    expect(result.platformPostId).toBe("urn:li:share:123");

    const ugcCall = fetchImpl.mock.calls.find((c) => String(c[0]).includes("ugcPosts"));
    expect(ugcCall).toBeDefined();
    const init = ugcCall![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-Restli-Protocol-Version"]).toBe("2.0.0");
    const bodyBytes = init.body as Uint8Array;
    const parsed = JSON.parse(new TextDecoder().decode(bodyBytes));
    expect(parsed.specificContent["com.linkedin.ugc.ShareContent"].shareCommentary.text).toBe(
      "Line one\n\nLine two",
    );
  });

  it("returns ambiguous on timeout without retrying", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("userinfo")) {
        return new Response(JSON.stringify({ sub: "abc" }), { status: 200 });
      }
      throw new DOMException("The operation was aborted", "AbortError");
    });

    const adapter = new LinkedInAdapter({
      accessToken: "test-token",
      memberNetworkVisibility: "CONNECTIONS",
      fetchImpl: fetchImpl as unknown as FetchLike,
      requestTimeoutMs: 5,
    });

    const result = await adapter.publishText({ bodyUtf8: "x", dryRun: false });
    expect(result.outcome).toBe("ambiguous");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});