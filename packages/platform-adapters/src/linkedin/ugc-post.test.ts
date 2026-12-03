import { describe, expect, it } from "vitest";
import { buildLinkedInUgcTextPostBody } from "./ugc-post.js";

describe("buildLinkedInUgcTextPostBody", () => {
  it("preserves UTF-8 commentary text without transformation", () => {
    const text = "Hello 👋\n\n- bullet one\n• bullet two";
    const body = buildLinkedInUgcTextPostBody({
      authorUrn: "urn:li:person:YENWoZekVM",
      text,
      visibility: "CONNECTIONS",
    });
    expect(body.author).toBe("urn:li:person:YENWoZekVM");
    expect(body.specificContent["com.linkedin.ugc.ShareContent"].shareCommentary.text).toBe(
      text,
    );
    expect(body.visibility["com.linkedin.ugc.MemberNetworkVisibility"]).toBe("CONNECTIONS");
    expect(body.lifecycleState).toBe("PUBLISHED");
    expect(
      body.specificContent["com.linkedin.ugc.ShareContent"].shareMediaCategory,
    ).toBe("NONE");
  });
});