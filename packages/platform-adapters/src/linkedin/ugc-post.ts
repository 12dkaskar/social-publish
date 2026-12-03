export type LinkedInMemberNetworkVisibility = "CONNECTIONS" | "PUBLIC";

export interface LinkedInUgcTextPostBody {
  author: string;
  lifecycleState: "PUBLISHED";
  specificContent: {
    "com.linkedin.ugc.ShareContent": {
      shareCommentary: { text: string };
      shareMediaCategory: "NONE";
    };
  };
  visibility: {
    "com.linkedin.ugc.MemberNetworkVisibility": LinkedInMemberNetworkVisibility;
  };
}

/** Payload shape validated via PowerShell against POST /v2/ugcPosts */
export function buildLinkedInUgcTextPostBody(params: {
  authorUrn: string;
  text: string;
  visibility: LinkedInMemberNetworkVisibility;
}): LinkedInUgcTextPostBody {
  return {
    author: params.authorUrn,
    lifecycleState: "PUBLISHED",
    specificContent: {
      "com.linkedin.ugc.ShareContent": {
        shareCommentary: { text: params.text },
        shareMediaCategory: "NONE",
      },
    },
    visibility: {
      "com.linkedin.ugc.MemberNetworkVisibility": params.visibility,
    },
  };
}

export const LINKEDIN_UGC_POSTS_URL = "https://api.linkedin.com/v2/ugcPosts";
export const LINKEDIN_USERINFO_URL = "https://api.linkedin.com/v2/userinfo";