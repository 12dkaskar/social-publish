import type { FastifyRequest, FastifyReply, FastifyInstance } from "fastify";

export function requireMcpToken(app: FastifyInstance) {
  return async function mcpAuth(req: FastifyRequest, reply: FastifyReply) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token || token !== app.config.mcpServiceToken) {
      return reply.status(401).send({
        error: { code: "UNAUTHORIZED", message: "Invalid MCP service token" },
        correlation_id: req.id,
      });
    }
  };
}

export function requireAdminToken(app: FastifyInstance) {
  return async function adminAuth(req: FastifyRequest, reply: FastifyReply) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token || token !== app.config.adminApiToken) {
      return reply.status(401).send({
        error: { code: "UNAUTHORIZED", message: "Invalid admin credentials" },
        correlation_id: req.id,
      });
    }
  };
}

export function requireApprovalKey(app: FastifyInstance) {
  return async function approvalAuth(req: FastifyRequest, reply: FastifyReply) {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token || token !== app.config.approvalApiKey) {
      return reply.status(401).send({
        error: { code: "UNAUTHORIZED", message: "Invalid approval credentials" },
        correlation_id: req.id,
      });
    }
  };
}