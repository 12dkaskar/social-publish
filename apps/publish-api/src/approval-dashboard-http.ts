/**
 * Fetch header/body construction for the approval dashboard (`public/index.html`).
 * Integration tests use this module; keep in sync when changing the static UI.
 */

export function approvalAuthHeaders(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` };
}

export function approvalJsonAuthHeaders(apiKey: string): Record<string, string> {
  return {
    ...approvalAuthHeaders(apiKey),
    "content-type": "application/json",
  };
}

export type ApprovalDraftViewPayload = {
  draft_id: string;
  version: number;
  body_sha256: string;
  media_fingerprint_sha256: string;
};

export function approvalDashboardApproveBody(view: ApprovalDraftViewPayload) {
  return {
    version: view.version,
    body_sha256: view.body_sha256,
    media_fingerprint_sha256: view.media_fingerprint_sha256,
  };
}

export function approvalDashboardAuthorizeBody(allowMcpTrigger: boolean) {
  return {
    ttl_seconds: 300,
    allow_mcp_trigger: allowMcpTrigger,
  };
}