import { once } from "node:events";
import { constants, promises as fs } from "node:fs";
import { createServer, STATUS_CODES } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));
const securityHeaders = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin"
};

const types = {
  ".html": "text/html", ".css": "text/css", ".txt": "text/plain",
  ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2"
};

export function contentType(file) {
  const type = types[extname(file).toLowerCase()] || "application/octet-stream";
  return /^(text\/|application\/.*json$|image\/svg\+xml$)/.test(type) ? `${type}; charset=utf-8` : type;
}

function errorHeaders(status) {
  return {
    ...securityHeaders,
    ...(status === 405 && { Allow: "GET, HEAD" }),
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(STATUS_CODES[status]),
    "Cache-Control": "no-store"
  };
}

function fail(response, status) {
  response.writeHead(status, errorHeaders(status)).end(STATUS_CODES[status]);
}

// Node passes parser errors and CONNECT directly to the socket, without a ServerResponse.
function rejectSocket(socket, status) {
  if (!socket.writable || socket.bytesWritten) return socket.destroy();
  const lines = Object.entries(errorHeaders(status)).map(([name, value]) => `${name}: ${value}`);
  const message = STATUS_CODES[status];
  socket.end([`HTTP/1.1 ${status} ${message}`, ...lines, "Connection: close", "", message].join("\r\n"));
}

function publicPath(path) {
  const segments = path.split("/").slice(1);
  if (segments.some(segment => segment === "" || segment.startsWith("."))) return false;
  return ["/index.html", "/styles.css", "/favicon.svg"].includes(path)
    || (path.startsWith("/src/") && extname(path).toLowerCase() === ".js");
}

function inside(root, file) {
  const path = relative(root, file);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function serve(target, method, response, root) {
  if (!target.startsWith("/") || target.startsWith("//") || /[\\\0]/.test(target)) {
    return fail(response, 400);
  }
  // URL parsing removes dot segments, including encoded ones. Check the raw path too.
  const rawPath = target.split(/[?#]/, 1)[0];
  const path = decodeURIComponent(new URL(target, "http://localhost").pathname);
  if (/[\\\0]/.test(path) || path.startsWith("//") || /%[\da-f]{2}/i.test(path)) {
    return fail(response, 400);
  }
  if (/\/(?:\.|%2e)/i.test(rawPath)) return fail(response, 404);
  const resource = path === "/" ? "/index.html" : path;
  const candidate = resolve(root, `.${resource}`);
  if (!inside(root, candidate) || !publicPath(resource)) return fail(response, 404);

  const [realRoot, file] = await Promise.all([fs.realpath(root), fs.realpath(candidate)]);
  // A link must not expose private files even when its destination is inside the root.
  const destination = "/" + relative(realRoot, file).split(sep).join("/");
  if (!inside(realRoot, file) || !publicPath(destination)) return fail(response, 404);

  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile()) return fail(response, 404);
    const headers = {
      ...securityHeaders,
      "Content-Type": contentType(resource),
      "Content-Length": info.size,
      "Last-Modified": info.mtime.toUTCString(),
      "Cache-Control": resource === "/index.html" ? "no-cache" : "public, max-age=3600"
    };
    if (method === "HEAD") return response.writeHead(200, headers).end();

    const source = handle.createReadStream();
    // pipeline destroys its destination on error. Wait for the first read so
    // an initial I/O failure can still produce a complete HTTP error response.
    await once(source, "readable");
    if (response.destroyed) return source.destroy();
    response.writeHead(200, headers);
    await pipeline(source, response);
  } finally {
    await handle.close();
  }
}

export function createAppServer({ root = projectRoot } = {}) {
  root = resolve(root);
  const server = createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return fail(response, 405);
    }
    try {
      await serve(request.url, request.method, response, root);
    } catch (error) {
      if (response.headersSent || response.destroyed) return response.destroy();
      if (error instanceof URIError) return fail(response, 400);
      if (["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG"].includes(error.code)) return fail(response, 404);
      if (["EACCES", "EPERM"].includes(error.code)) return fail(response, 403);
      fail(response, 500);
    }
  });
  server.on("connect", (request, socket) => rejectSocket(socket, 405));
  server.on("clientError", (error, socket) => rejectSocket(socket, 400));
  return server;
}

export function parsePort(value = 4173) {
  if (!["number", "string"].includes(typeof value) || !/^\d+$/.test(String(value)) || Number(value) > 65535) {
    throw new RangeError("PORT 必须是 0 到 65535 之间的整数");
  }
  return Number(value);
}

function start() {
  const host = process.env.HOST || "127.0.0.1";
  const port = parsePort(process.env.PORT);
  const server = createAppServer();
  server.on("error", error => {
    console.error("RelayGo 启动或运行失败", error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = host.includes(":") ? `[${host}]` : host;
    console.log(`RelayGo running at http://${address}:${server.address().port}`);
  });
  process.once("SIGINT", () => server.close());
  process.once("SIGTERM", () => server.close());
}

if (process.argv[1] && await fs.realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  try {
    start();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
