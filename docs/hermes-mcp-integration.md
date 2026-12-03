# Hermes MCP integration

Official references:

- [MCP Config Reference](https://hermes-agent.nousresearch.com/docs/reference/mcp-config-reference)
- [MCP feature guide](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp)

## `~/.hermes/config.yaml`

```yaml
mcp_servers:
  social-publish:
    command: node
    args:
      - "/mcp/social-publish/apps/publish-mcp/dist/index.js"
    cwd: "/mcp/social-publish"
    env:
      PUBLISH_API_URL: "http://publish-api:8090"
      MCP_SERVICE_TOKEN: "${env:PUBLISH_MCP_SERVICE_TOKEN}"
    enabled: true
    timeout: 120
    connect_timeout: 60
    supports_parallel_tool_calls: false
    trust: untrusted
    tools:
      include:
        - create_draft
        - update_draft
        - preview_draft
        - attach_media
        - get_draft_status
        - request_publication
        - get_publication_status
        - list_publications
```

## `~/.hermes/.env`

```bash
PUBLISH_MCP_SERVICE_TOKEN=replace-with-same-as-publish-api-MCP_SERVICE_TOKEN
```

Do **not** place `LINKEDIN_ACCESS_TOKEN` in Hermes env.

## LinkedIn API (validated)

| Step | Request |
|------|---------|
| Identity | `GET https://api.linkedin.com/v2/userinfo` |
| Text post | `POST https://api.linkedin.com/v2/ugcPosts` |
| Headers | `Authorization`, `X-Restli-Protocol-Version: 2.0.0`, `Content-Type: application/json; charset=utf-8` |
| Body | `author`, `lifecycleState`, `specificContent.com.linkedin.ugc.ShareContent`, `visibility` |
| Success | `201` + `X-RestLi-Id` |

Default visibility: `CONNECTIONS` (matches PowerShell validation). Override with `LINKEDIN_MEMBER_NETWORK_VISIBILITY=PUBLIC` on **publish-api only**.