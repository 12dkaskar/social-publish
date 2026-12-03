#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { z } from "zod";
import {
  AttachMediaInput,
  CreateDraftInput,
  GetDraftStatusInput,
  GetPublicationStatusInput,
  ListPublicationsInput,
  PreviewDraftInput,
  RequestPublicationInput,
  UpdateDraftInput,
} from "@social-publish/contracts";

const apiUrl = process.env.PUBLISH_API_URL ?? "http://127.0.0.1:8090";
const token = process.env.MCP_SERVICE_TOKEN;

if (!token) {
  console.error("MCP_SERVICE_TOKEN is required");
  process.exit(1);
}

async function api<T>(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const res = await fetch(`${apiUrl}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: init?.body != null ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || res.statusText);
  }
  return JSON.parse(text) as T;
}

function registerZodTool<T extends z.ZodObject<z.ZodRawShape>>(
  server: McpServer,
  name: string,
  description: string,
  schema: T,
  readOnly: boolean,
  handler: (args: z.infer<T>) => Promise<unknown>,
) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: schema.shape,
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: name === "request_publication",
      },
    },
    async (args) => {
      const parsed = schema.parse(args);
      const data = await handler(parsed);
      return {
        content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
      };
    },
  );
}

async function main() {
  const server = new McpServer({ name: "social-publish", version: "0.1.0" });

  registerZodTool(server, "create_draft", "Create a new LinkedIn draft (version 1)", CreateDraftInput, false, (args) =>
    api("/v1/internal/drafts", { method: "POST", body: args }),
  );

  registerZodTool(server, "update_draft", "Create a new draft version", UpdateDraftInput, false, (input) =>
    api(`/v1/internal/drafts/${input.draft_id}`, { method: "PATCH", body: input }),
  );

  registerZodTool(server, "preview_draft", "Preview draft text and media", PreviewDraftInput, true, (input) => {
    const versionQuery = input.version ? `?version=${input.version}` : "";
    return api(`/v1/internal/drafts/${input.draft_id}/preview${versionQuery}`);
  });

  registerZodTool(server, "attach_media", "Attach filesystem media to draft", AttachMediaInput, false, (input) =>
    api(`/v1/internal/drafts/${input.draft_id}/media`, { method: "POST", body: input }),
  );

  registerZodTool(server, "get_draft_status", "Draft version and approval state", GetDraftStatusInput, true, (input) =>
    api(`/v1/internal/drafts/${input.draft_id}/status`),
  );

  registerZodTool(server, "request_publication", "Request publication when authorized", RequestPublicationInput, false, (args) =>
    api("/v1/internal/publications", { method: "POST", body: args }),
  );

  registerZodTool(server, "get_publication_status", "Get publication job status", GetPublicationStatusInput, true, (input) =>
    api(`/v1/internal/publications/${input.publication_job_id}`),
  );

  registerZodTool(server, "list_publications", "List publication history", ListPublicationsInput, true, (input) => {
    const qs = new URLSearchParams();
    if (input.draft_id) qs.set("draft_id", input.draft_id);
    if (input.destination_account_id) qs.set("destination_account_id", input.destination_account_id);
    qs.set("limit", String(input.limit));
    if (input.cursor) qs.set("cursor", input.cursor);
    return api(`/v1/internal/publications?${qs.toString()}`);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});