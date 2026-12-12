// Tiny static server for dist/ (falls back to public/). Binds PORT (default 8080).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const root = existsSync("dist") ? "dist" : "public";
const port = Number(process.env.PORT || 8080);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".md": "text/markdown" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") return res.end("ok");
  const p = normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
  const file = join(root, p.endsWith("/") ? p + "index.html" : p);
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "0.0.0.0", () => console.log(`serving ${root} on :${port}`));
