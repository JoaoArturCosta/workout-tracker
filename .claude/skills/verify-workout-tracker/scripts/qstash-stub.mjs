// Stands in for the QStash HTTP API: accepts publishes, logs them, delivers nothing.
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const [port, log] = process.argv.slice(2);
createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const messageId = `verify-${randomUUID()}`;
  const delay = request.headers["upstash-delay"] ?? null;
  appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), method: request.method, url: request.url, delay, body, messageId })}\n`);
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ messageId }));
}).listen(Number(port), "127.0.0.1");
