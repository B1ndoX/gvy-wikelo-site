import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const USER_AGENT = "GVY-Wikelo/0.1 (+https://wikelo.gvyvoyagers.vip)";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchBody(url, options, decode) {
  const body = text => decode ? { text, data: decode(text) } : { text };
  const cacheDir = options.cacheDir;
  const cacheKey = createHash("sha256").update(url).digest("hex");
  const cacheFile = cacheDir ? path.join(cacheDir, `${cacheKey}.txt`) : null;
  const missFile = cacheDir ? path.join(cacheDir, `${cacheKey}.miss`) : null;
  let lastError;

  if (cacheFile && options.preferCache) {
    try {
      const info = await stat(cacheFile);
      if (Date.now() - info.mtimeMs < (options.cacheMaxAgeMs ?? 24 * 60 * 60 * 1000)) {
        return { ...body(await readFile(cacheFile, "utf8")), fromCache: true, url };
      }
    } catch {
      // No fresh positive cache.
    }
    try {
      const info = await stat(missFile);
      if (Date.now() - info.mtimeMs < (options.cacheMaxAgeMs ?? 24 * 60 * 60 * 1000)) {
        if ((await readFile(missFile, "utf8")) === "404") throw new Error(`Cached not-found response for ${url}`);
      }
    } catch (error) {
      if (String(error).includes("Cached not-found")) throw error;
    }
  }

  for (let attempt = 0; attempt < (options.retries ?? 3); attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 25_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: options.redirect ?? "follow",
        headers: { "user-agent": USER_AGENT, accept: options.accept ?? "*/*" },
      });
      if (!response.ok) {
        const error = new Error(`${response.status} ${response.statusText}`);
        error.nonRetryable = response.status >= 400 && response.status < 500 && response.status !== 429;
        if (response.status === 404 && missFile) {
          await mkdir(cacheDir, { recursive: true });
          await writeFile(missFile, String(response.status), "utf8");
        }
        throw error;
      }
      // A proxy may return a 200 HTML error page. Decode before caching it.
      const result = body(await response.text());
      if (cacheFile) {
        await mkdir(cacheDir, { recursive: true });
        await writeFile(cacheFile, result.text, "utf8");
      }
      return { ...result, fromCache: false, url, etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified") };
    } catch (error) {
      lastError = error;
      if (error?.nonRetryable) break;
      if (attempt + 1 < (options.retries ?? 3)) await wait(700 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }

  if (cacheFile && options.allowStaleCache === true) {
    try {
      return { ...body(await readFile(cacheFile, "utf8")), fromCache: true, url, error: String(lastError) };
    } catch {
      // No usable cache.
    }
  }
  throw new Error(`Failed to fetch ${url}: ${lastError}`);
}

export function fetchText(url, options = {}) {
  return fetchBody(url, options);
}

export function fetchJson(url, options = {}) {
  return fetchBody(url, { ...options, accept: "application/json" }, JSON.parse);
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
