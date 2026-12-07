import { describe, expect, it, vi, afterEach } from "vitest";
import { ApiClientError, apiRequest, inferRetryable } from "./api-client.js";

describe("apiRequest error propagation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps AUTHORIZATION_REQUIRED to HTTP 412 with retryable false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 412,
        statusText: "Precondition Failed",
        text: async () =>
          JSON.stringify({
            error: {
              code: "AUTHORIZATION_REQUIRED",
              message: "Publication authorization required",
            },
          }),
      }),
    );

    await expect(apiRequest("http://127.0.0.1:8090", "token123456789012", "/v1/internal/drafts")).rejects.toMatchObject({
      payload: {
        http_status: 412,
        code: "AUTHORIZATION_REQUIRED",
        message: "Publication authorization required",
        retryable: false,
      },
    });
  });

  it("does not include Authorization headers in error payloads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () =>
          JSON.stringify({
            error: { code: "INTERNAL", message: "Internal server error" },
          }),
      }),
    );

    try {
      await apiRequest("http://127.0.0.1:8090", "secret-token-value", "/v1/internal/drafts");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      const text = JSON.stringify((err as ApiClientError).payload);
      expect(text).not.toContain("secret-token");
      expect(text).not.toContain("Bearer");
    }
  });

  it("marks 5xx responses as retryable", () => {
    expect(inferRetryable(500, "INTERNAL")).toBe(true);
    expect(inferRetryable(412, "AUTHORIZATION_REQUIRED")).toBe(false);
    expect(inferRetryable(409, "PUBLICATION_IN_PROGRESS")).toBe(true);
  });

  it("omits Content-Type when there is no JSON request body", async () => {
    let capturedHeaders: HeadersInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url, init) => {
        capturedHeaders = init?.headers;
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => "{}",
        });
      }),
    );

    await apiRequest("http://127.0.0.1:8090", "token123456789012", "/v1/internal/drafts/d1");
    expect(capturedHeaders).toEqual({ Authorization: "Bearer token123456789012" });
  });
});