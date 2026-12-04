import { describe, expect, it } from "vitest";
import {
  ListPublicationsQueryInput,
  PreviewDraftQueryInput,
  coerceStrictQueryInt,
} from "./http-query.js";
import { ListPublicationsInput } from "./mcp-tools.js";

const draftId = "11111111-1111-4111-8111-111111111111";
const accountId = "22222222-2222-4222-8222-222222222222";

describe("coerceStrictQueryInt", () => {
  it("rejects empty string, boolean, and null", () => {
    expect(coerceStrictQueryInt("")).toBe("");
    expect(coerceStrictQueryInt(true)).toBe(true);
    expect(coerceStrictQueryInt(false)).toBe(false);
    expect(coerceStrictQueryInt(null)).toBe(null);
  });

  it("rejects fractional and non-numeric strings", () => {
    expect(coerceStrictQueryInt("5.5")).toBe("5.5");
    expect(coerceStrictQueryInt("abc")).toBe("abc");
  });

  it("coerces digit strings to integers", () => {
    expect(coerceStrictQueryInt("5")).toBe(5);
    expect(coerceStrictQueryInt("20")).toBe(20);
  });
});

describe("ListPublicationsQueryInput", () => {
  it("defaults limit to 20 when query is empty", () => {
    expect(ListPublicationsQueryInput.parse({}).limit).toBe(20);
  });

  it("accepts limit from HTTP query string", () => {
    expect(ListPublicationsQueryInput.parse({ limit: "5" }).limit).toBe(5);
  });

  it("accepts numeric limit when already a number", () => {
    expect(ListPublicationsQueryInput.parse({ limit: 5 }).limit).toBe(5);
  });

  it("rejects invalid and out-of-range limits", () => {
    expect(() => ListPublicationsQueryInput.parse({ limit: "" })).toThrow();
    expect(() => ListPublicationsQueryInput.parse({ limit: "0" })).toThrow();
    expect(() => ListPublicationsQueryInput.parse({ limit: "51" })).toThrow();
    expect(() => ListPublicationsQueryInput.parse({ limit: "nope" })).toThrow();
    expect(() => ListPublicationsQueryInput.parse({ limit: true })).toThrow();
    expect(() => ListPublicationsQueryInput.parse({ limit: ["5", "6"] })).toThrow();
  });

  it("parses optional filters from query strings", () => {
    const parsed = ListPublicationsQueryInput.parse({
      draft_id: draftId,
      destination_account_id: accountId,
      limit: "10",
    });
    expect(parsed.draft_id).toBe(draftId);
    expect(parsed.destination_account_id).toBe(accountId);
    expect(parsed.limit).toBe(10);
  });
});

describe("MCP list_publications → HTTP query bridge", () => {
  it("empty MCP arguments yield default limit serialized for the API", () => {
    const mcpInput = ListPublicationsInput.parse({});
    expect(mcpInput.limit).toBe(20);

    const qs = new URLSearchParams();
    qs.set("limit", String(mcpInput.limit));
    const queryObject = Object.fromEntries(qs.entries());

    expect(ListPublicationsQueryInput.parse(queryObject).limit).toBe(20);
  });

  it("numeric MCP limit round-trips through query serialization", () => {
    const mcpInput = ListPublicationsInput.parse({ limit: 5 });
    const qs = new URLSearchParams({ limit: String(mcpInput.limit) });
    expect(ListPublicationsQueryInput.parse(Object.fromEntries(qs)).limit).toBe(5);
  });
});

describe("PreviewDraftQueryInput", () => {
  it("accepts optional version from query string", () => {
    const parsed = PreviewDraftQueryInput.parse({
      draft_id: draftId,
      version: "2",
    });
    expect(parsed.version).toBe(2);
  });

  it("rejects invalid version query values", () => {
    expect(() =>
      PreviewDraftQueryInput.parse({ draft_id: draftId, version: "2.5" }),
    ).toThrow();
    expect(() =>
      PreviewDraftQueryInput.parse({ draft_id: draftId, version: "" }),
    ).toThrow();
  });
});