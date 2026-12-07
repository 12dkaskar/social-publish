import { buildApp } from "./app.js";

async function main() {
  const app = await buildApp();
  await app.listen({ port: app.config.port, host: "0.0.0.0" });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});