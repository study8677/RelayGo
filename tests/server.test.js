import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import { request } from "node:http";
import { createConnection } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { contentType, createAppServer, parsePort } from "../server.js";

const project = fileURLToPath(new URL("../", import.meta.url));
const host = "127.0.0.1";

async function tempDir(t) {
  const dir = await fs.mkdtemp(join(project, ".relaygo-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function listen(t, root) {
  const server = createAppServer({ root });
  server.listen(0, host);
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return server.address().port;
}

// Keep the original request target intact, including encoded dot segments.
function send(port, path, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, method, path, agent: false, headers: { Host: "ignored.invalid" } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

function checkHeaders({ headers, status }) {
  assert.equal(headers["content-security-policy"], "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.match(headers["permissions-policy"], /geolocation=\(\)/);
  assert.equal(headers["cross-origin-opener-policy"], "same-origin");
  assert.equal(headers["cross-origin-resource-policy"], "same-origin");
  if (status >= 400) assert.equal(headers["content-type"], "text/plain; charset=utf-8");
}

test("homepage, query strings and all public resources return exact bytes and cache headers", async t => {
  const port = await listen(t);
  for (const [target, file, mime] of [
    ["/", "index.html", "text/html"], ["/?q=Claude", "index.html", "text/html"],
    ["/index.html", "index.html", "text/html"], ["/styles.css?v=2", "styles.css", "text/css"],
    ["/favicon.svg", "favicon.svg", "image/svg+xml"], ["/src/%61pp.js", "src/app.js", "text/javascript"],
    ["/src/data.js", "src/data.js", "text/javascript"], ["/src/render.js", "src/render.js", "text/javascript"]
  ]) {
    const result = await send(port, target);
    assert.equal(result.status, 200, target);
    checkHeaders(result);
    assert.deepEqual(result.body, await fs.readFile(join(project, file)));
    assert.equal(result.headers["content-length"], String(result.body.length));
    assert.equal(result.headers["content-type"], mime + "; charset=utf-8");
    assert.equal(result.headers["cache-control"], file === "index.html" ? "no-cache" : "public, max-age=3600");
    assert.ok(Number.isFinite(Date.parse(result.headers["last-modified"])));
  }
});

test("public files with trailing or interior empty path segments return 404", async t => {
  const port = await listen(t);
  for (const target of ["/src/app.js/", "/src/app.js//", "/src//app.js", "/src/%2fapp.js", "/src/app.js%2F"]) {
    const result = await send(port, target);
    assert.equal(result.status, 404, target);
    assert.equal(result.body.toString(), "Not Found");
    checkHeaders(result);
  }
  assert.equal((await send(port, "/src/app.js")).status, 200);
});

test("private files, dot segments and missing assets return only generic errors", async t => {
  const port = await listen(t);
  for (const target of [
    "/.git", "/.git/HEAD", "/.git/config", "/.gitignore", "/.env", "/package.json", "/package-lock.json",
    "/server.js", "/README.md", "/docs/PRD.md", "/tests/server.test.js", "/node_modules/pkg/main.js",
    "/src/.private.js", "/src/.hidden/a.js", "/src/foo.json", "/src/no.js", "/nope", "/src/%2e%2e/index.html",
    "/src%2f..%2findex.html", "/../index.html", "/%2E%2E/styles.css", "/src/%2e/ok.js"
  ]) {
    const result = await send(port, target);
    assert.equal(result.status, 404, target);
    assert.equal(result.body.toString(), "Not Found");
    checkHeaders(result);
  }
});

test("bad request targets and malformed or repeated encoding are rejected without interrupting service", async t => {
  const port = await listen(t);
  for (const target of [
    "//other.invalid/index.html", "http://other.invalid/", "/%2fother.invalid", "/%00", "/%", "/%zz",
    "/%E0%A4", "/src\\app.js", "/src%5capp.js", "/%252e%252e%252findex.html"
  ]) {
    const result = await send(port, target);
    assert.equal(result.status, 400, target);
    checkHeaders(result);
  }
  assert.equal((await send(port, "/")).status, 200);
});

test("sibling prefixes, external links and links to private files inside root stay private", async t => {
  const dir = await tempDir(t);
  const root = join(dir, "site");
  const sibling = root + "-x";
  await fs.mkdir(join(root, "src"), { recursive: true });
  await fs.mkdir(join(sibling, "src"), { recursive: true });
  await fs.writeFile(join(sibling, "src/private.js"), "SENSITIVE");
  await fs.writeFile(join(root, "server.js"), "SENSITIVE");
  await fs.symlink(join(sibling, "src/private.js"), join(root, "src/link.js"));
  await fs.symlink(join(sibling, "src"), join(root, "src/external"));
  await fs.symlink(join(root, "server.js"), join(root, "src/private.js"));
  await fs.mkdir(join(root, "src/directory.js"));
  await fs.writeFile(join(root, "src/empty.JS"), "");
  await fs.writeFile(join(root, "src/示 例.js"), "demo");
  const port = await listen(t, root);
  for (const path of [
    "/..%2fsite-x/src/private.js", "/src%2f..%2f..%2fsite-x/src/private.js",
    "/src/link.js", "/src/external/private.js", "/src/private.js", "/src/directory.js"
  ]) {
    const result = await send(port, path);
    assert.equal(result.status, 404, path);
    assert.doesNotMatch(result.body.toString(), /SENSITIVE/);
  }
  const empty = await send(port, "/src/empty.JS");
  assert.equal(empty.status, 200);
  assert.equal(empty.body.length, 0);
  assert.equal((await send(port, "/src/" + encodeURIComponent("示 例.js"))).body.toString(), "demo");
});

test("only GET and HEAD are allowed", async t => {
  const port = await listen(t);
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
    const result = await send(port, "/", method);
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, "GET, HEAD");
    checkHeaders(result);
  }
});

test("parser errors and CONNECT also return plain text with the security policy", async t => {
  const port = await listen(t);
  for (const [line, status] of [["GET relative", 400], ["CONNECT localhost:443", 405]]) {
    const socket = createConnection({ host, port });
    let response = "";
    socket.on("data", chunk => { response += chunk; });
    socket.write(`${line} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
    await once(socket, "end");
    assert.ok(response.startsWith(`HTTP/1.1 ${status} `));
    const fields = response.split("\r\n\r\n")[0].split("\r\n").slice(1);
    const headers = Object.fromEntries(fields.map(field => {
      const [key, value] = field.split(": ");
      return [key.toLowerCase(), value];
    }));
    checkHeaders({ headers, status });
    if (status === 405) assert.equal(headers.allow, "GET, HEAD");
  }
});

test("HEAD sends GET metadata, without a body or read stream", async t => {
  const port = await listen(t);
  const get = await send(port, "/");
  const open = fs.open;
  let streams = 0;
  t.mock.method(fs, "open", async (...args) => {
    const handle = await open(...args);
    t.mock.method(handle, "createReadStream", () => { streams++; });
    return handle;
  });
  const head = await send(port, "/", "HEAD");
  assert.equal(head.status, 200);
  for (const key of Object.keys(get.headers).filter(key => key !== "date")) {
    assert.equal(head.headers[key], get.headers[key], key);
  }
  assert.equal(head.body.length, 0);
  const missing = await send(port, "/404", "HEAD");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.length, 0);
  assert.equal(streams, 0);
});

test("MIME lookup is case insensitive and only textual types get UTF-8", () => {
  for (const [file, type] of [
    ["a.JSON", "application/json; charset=utf-8"], ["a.MJS", "text/javascript; charset=utf-8"],
    ["a.webmanifest", "application/manifest+json; charset=utf-8"], ["a.txt", "text/plain; charset=utf-8"],
    ["a.ICO", "image/x-icon"], ["a.woff2", "font/woff2"], ["a.PNG", "image/png"],
    ["a.jpg", "image/jpeg"], ["a.webp", "image/webp"], ["a.bin", "application/octet-stream"]
  ]) assert.equal(contentType(file), type);
});

test("permission denial and first-read failure return safe errors and release the handle", async t => {
  const port = await listen(t);
  const open = fs.open;
  let failedHandle;
  const mock = t.mock.method(fs, "open", async () => {
    throw Object.assign(new Error("private"), { code: "EACCES" });
  });
  const denied = await send(port, "/");
  assert.equal(denied.status, 403);
  checkHeaders(denied);
  mock.mock.mockImplementation(async (...args) => {
    failedHandle = await open(...args);
    t.mock.method(failedHandle, "createReadStream", () => new Readable({
      read() { this.destroy(new Error("private")); }
    }));
    return failedHandle;
  });
  const failure = await send(port, "/");
  assert.equal(failure.status, 500);
  checkHeaders(failure);
  assert.doesNotMatch(failure.body.toString(), /private/);
  assert.equal(failedHandle.fd, -1);
  mock.mock.restore();
  assert.equal((await send(port, "/")).status, 200);
});

test("client disconnect during transfer closes the file and leaves the server usable", { timeout: 5000 }, async t => {
  const root = await tempDir(t);
  await fs.writeFile(join(root, "index.html"), "");
  await fs.truncate(join(root, "index.html"), 16 * 1024 * 1024);
  const port = await listen(t, root);
  const open = fs.open;
  let closed;
  t.mock.method(fs, "open", async (...args) => {
    const handle = await open(...args);
    closed = once(handle, "close");
    return handle;
  });
  await new Promise((resolve, reject) => {
    request({ host, port, agent: false }, res => {
      res.once("data", () => {
        res.destroy();
        resolve();
      });
    }).on("error", reject).end();
  });
  await closed;
  assert.equal((await send(port, "/", "HEAD")).status, 200);
});

test("a read error after headers terminates the transfer and closes its handle", async t => {
  const port = await listen(t);
  const open = fs.open;
  let closed;
  const mock = t.mock.method(fs, "open", async (...args) => {
    const handle = await open(...args);
    closed = once(handle, "close");
    t.mock.method(handle, "createReadStream", () => Readable.from((async function* () {
      yield Buffer.from("partial");
      await new Promise(resolve => setImmediate(resolve));
      throw new Error("read failed");
    })()));
    return handle;
  });
  await assert.rejects(send(port, "/"), { code: "ECONNRESET" });
  await closed;
  mock.mock.restore();
  assert.equal((await send(port, "/")).status, 200);
});

test("PORT accepts the default, zero and the full integer range only", () => {
  assert.equal(parsePort(), 4173);
  for (const port of [0, "0", "4173", 65535]) assert.equal(parsePort(port), Number(port));
  for (const port of ["", " ", "abc", "-1", 65536, "4173.5", NaN, "1e3", "0x10", null, [1]]) {
    assert.throws(() => parsePort(port), /PORT.*65535/);
  }
});

test("CLI rejects invalid ports and reports listener failures with a nonzero exit", async t => {
  const port = await listen(t);
  for (const [value, pattern] of [["invalid", /PORT/], [String(port), /EADDRINUSE/]]) {
    const child = spawnSync(process.execPath, ["server.js"], {
      cwd: project, env: { ...process.env, HOST: host, PORT: value }, encoding: "utf8", timeout: 5000
    });
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stderr, pattern);
  }
});

test("importing the module from stdin never starts a listener", () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-"], {
    cwd: project, input: 'import "./server.js";', encoding: "utf8", timeout: 5000,
    env: { ...process.env, PORT: "invalid" }
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, "");
});

test("CLI starts via a relative symlink from another cwd and handles both shutdown signals", { timeout: 10000 }, async t => {
  const cwd = await tempDir(t);
  await fs.symlink(join(project, "server.js"), join(cwd, "entry.js"));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const env = { ...process.env, PORT: "0" };
    delete env.HOST;
    const child = spawn(process.execPath, ["./entry.js"], { cwd, env });
    const exit = once(child, "exit");
    t.after(() => { if (child.exitCode === null) child.kill(); });
    const [message] = await once(child.stdout, "data");
    const url = new URL(message.toString().trim().split(" ").at(-1));
    assert.equal(url.hostname, host);
    assert.ok(Number(url.port) > 0);
    const response = await send(url.port, "/?q=1");
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, await fs.readFile(join(project, "index.html")));
    child.kill(signal);
    assert.deepEqual(await exit, [0, null]);
  }
});
