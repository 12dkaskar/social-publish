import type { FastifyInstance } from "fastify";

export async function registerHealthRoutes(app: FastifyInstance) {
  app.get("/health", async () => ({ ok: true }));
  app.get("/ready", async (req, reply) => {
    const db = app.services.db;
    try {
      await db.$queryRaw`SELECT 1`;
      return reply.send({ ok: true });
    } catch (err) {
      req.log.error(err);
      return reply.status(503).send({ ok: false });
    }
  });
}