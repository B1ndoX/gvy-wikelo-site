import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, utimes, readFile, readdir, rm, writeFile, cp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { semanticFingerprint } from "../scripts/lib/semantic-fingerprint.mjs";
import { sha256 } from "../scripts/lib/http.mjs";
import { exactImageRecord, fillMissingImages, imageCandidates, imageOnlyDocuments, imageQueue, imageUrl, inspectImage, rejectedImage, validAutomaticImageSource, IMAGE_RETRY_MS } from "../scripts/lib/image-refresh.mjs";
import { buildItemIndex } from "../scripts/lib/enrich.mjs";

const roots: string[] = [];
async function temporary() {
  const root = await mkdtemp(path.join(tmpdir(), "wikelo-image-test-"));
  roots.push(root);
  return root;
}
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const LIVE = "4.10.2 LIVE.12913470";
const now = Date.parse("2026-10-20T12:00:00Z");
const url = "https://media.starcitizen.tools/a/ab/Shadowflux_Arms.png";
const item = (id = "armor_shadowflux") => ({ id, name: { en: "Armor Shadowflux", zh: "护甲 Shadowflux", localizationSource: "official_global_ini" },
  category: "Arms (Armor)", imagePath: null, imageKind: "none", imageSourceUrl: null,
  acquisition: [{ type: "craft", sourceUrl: "https://api.star-citizen.wiki/blueprints/armor" }],
  crafting: { ingredients: [{ id: "ore", quantity: 2, unit: "SCU" }] }, requiredBy: [], rewardedBy: [], descriptionZh: "护甲" });
const record = (id = "armor_shadowflux") => ({ uuid: "uuid-123", class_name: id, name: "Armor Shadowflux", version: "4.10.2-LIVE.12913470",
  web_url: "https://api.star-citizen.wiki/items/armor-shadowflux", images: [{ original_url: url, thumbnail_url: "https://media.starcitizen.tools/thumb/a/ab/Shadowflux_Arms.png/600px.webp" }] });
const mapping = () => ({ schemaVersion: "1.0.0", reviewItemIds: [] as string[], items: [] as unknown[] });
let png: Buffer;
beforeAll(async () => {
  const pixels = Buffer.alloc(320 * 240 * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37 + Math.floor(i / 13)) % 256;
  png = await sharp(pixels, { raw: { width: 320, height: 240, channels: 3 } }).png().toBuffer();
});
function network() {
  return vi.fn(async (input: string) => input.startsWith("https://api.star-citizen.wiki/api/")
    ? new Response(JSON.stringify({ data: record() }), { headers: { "content-type": "application/json" } })
    : new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } }));
}

describe("bounded image discovery policy", () => {
  it("defers unstarted photos without a download, false miss, or cooldown", async () => {
    const controller = new AbortController(), download = vi.fn();
    const items = [item("arm"), item("leg")];
    const lookup = vi.fn(async ({ id }: { id: string }) => { controller.abort(); return record(id); });
    const result = await fillMissingImages({ items, gameVersion: LIVE, projectRoot: await temporary(),
      mapping: mapping(), now, lookup, download, budget: controller.signal });
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(download).not.toHaveBeenCalled();
    expect(result.outcomes).toEqual([{ id: "arm", status: "deferred" }]);
    expect(imageQueue(items, result.state, LIVE, [], now)).toHaveLength(2);
  });
  it("keeps checking all missing images when successive runners have no cache", () => {
    const items = Array.from({ length: 15 }, (_, n) => item("photo-" + n));
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      for (const row of imageQueue(items, {}, LIVE, [], now + i * 6 * 3600_000)) seen.add(row.item.id);
    }
    expect(seen.size).toBe(items.length);
  });
  it("only queues missing physical items, not blueprints, exact/AI/community/reference images", () => {
    const missing = item();
    const items = [missing, { ...item("bp_reward_x"), category: "blueprint" }, ...["exact", "ai_redraw", "community", "base_model"].map(kind => ({ ...item(kind), imagePath: "/existing.webp", imageKind: kind }))];
    expect(imageQueue(items, {}, LIVE, [], now).map((entry: any) => entry.item.id)).toEqual([missing.id]);
  });
  it("batches four, fairly rotates the rest, observes cooldown and retries after 24h", async () => {
    const items = Array.from({ length: 7 }, (_, n) => item(`missing-${n}`));
    const root = await temporary();
    const result = await fillMissingImages({ items, mapping: mapping(), gameVersion: LIVE, projectRoot: root, now, lookup: async () => null });
    expect(result.outcomes).toHaveLength(4);
    expect(imageQueue(items, result.state, LIVE, [], now + 6 * 3600_000).map((entry: any) => entry.item.id)).toEqual(["missing-4", "missing-5", "missing-6"]);
    expect(imageQueue(items.slice(0, 4), result.state, LIVE, [], now + IMAGE_RETRY_MS - 1)).toHaveLength(0);
    expect(imageQueue(items.slice(0, 4), result.state, LIVE, [], now + IMAGE_RETRY_MS)).toHaveLength(4);
  });
  it("cache loss, future clock, new identity/version or an unpublished success cannot permanently hide missing images", async () => {
    const original = item(); const root = await temporary();
    const result = await fillMissingImages({ items: [original], mapping: mapping(), gameVersion: LIVE, projectRoot: root, now, lookup: async () => null });
    expect(imageQueue([original], result.state, LIVE, [], now)).toHaveLength(0);
    expect(imageQueue([original], {}, LIVE, [], now)).toHaveLength(1);
    expect(imageQueue([original], result.state, LIVE, [], now - 1)).toHaveLength(1);
    expect(imageQueue([{ ...original, name: { ...original.name, en: "Different Variant" } }], result.state, LIVE, [], now)).toHaveLength(1);
    expect(imageQueue([original], result.state, "4.11.0 LIVE.1", [], now)).toHaveLength(1);
    Object.values(result.state.attempts).forEach((attempt: any) => { attempt.status = "applied"; });
    expect(imageQueue([original], result.state, LIVE, [], now)).toHaveLength(1);
    const corrupt = await fillMissingImages({ items: [original], mapping: mapping(), state: null, gameVersion: LIVE, projectRoot: root, now, lookup: async () => null });
    expect(corrupt.outcomes).toHaveLength(1);
  });
  it("requires exact class/UUID and LIVE provenance, never similar names or PTU/EPTU variants", () => {
    expect(exactImageRecord(item(), record())).toBe(true);
    expect(exactImageRecord(item("uuid-123"), record())).toBe(true);
    expect(exactImageRecord(item(), { ...record(), class_name: "armor_base" })).toBe(false);
    expect(exactImageRecord(item(), { ...record(), version: "4.11.0-LIVE.1" }, LIVE)).toBe(false);
    for (const version of ["4.11.0-PTU.1", "4.11.0-EPTU.1", "4.11.0", "LIVE.1 PTU"]) expect(exactImageRecord(item(), { ...record(), version })).toBe(false);
  });
  it("routes localized vehicle labels by the LIVE line-item ID without changing the item or trusting a foreign URL", async () => {
    const vehicles = [
      { ...item("argo_atls_ikti"), category: "地面" },
      { ...item("rsi_polaris_collector_military"), category: "打击" },
      { ...item("rsi_zeus_cl_collector_indust"), category: "运输船" },
    ];
    const material = { ...item("ore"), category: "地面", sourceUrl: "https://example.org/vehicles/ore" };
    const fetch = vi.fn(async (input: string) => Response.json({ data: { ...record(new URL(input).pathname.split("/").pop()), images: [] } }));
    vi.stubGlobal("fetch", fetch);
    const result = await fillMissingImages({ items: [...vehicles, material], vehicleIds: new Set(vehicles.map(v => v.id)),
      mapping: mapping(), gameVersion: LIVE, now });
    expect(result.changed).toBe(false);
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/api/vehicles/argo_atls_ikti", "/api/items/ore", "/api/vehicles/rsi_polaris_collector_military", "/api/vehicles/rsi_zeus_cl_collector_indust",
    ]);
    fetch.mockClear();
    await fillMissingImages({ items: [{ ...vehicles[0], sourceUrl: "https://api.star-citizen.wiki/vehicles/argo-atls-ikti" },
      { ...vehicles[1], category: "vehicle" }], mapping: mapping(), gameVersion: LIVE, now });
    expect(fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/api/vehicles/argo_atls_ikti", "/api/vehicles/rsi_polaris_collector_military"]);
  });
  it("prefers original URLs, ignores API order/cache parameters and excludes placeholders/untrusted hosts", () => {
    const entries = [record().images[0], { original_url: `${url}?new#x` }, { thumbnail_url: "https://media.starcitizen.tools/Placeholderv2.png" }];
    expect(imageCandidates({ images: entries })).toEqual(imageCandidates({ images: [...entries].reverse() }));
    expect(imageCandidates(record())[0].url).toBe(url);
    for (const bad of ["http://media.starcitizen.tools/a.png", "https://evil.test/a.png", "https://media.starcitizen.tools:999/a.png", "https://user@media.starcitizen.tools/a.png", "https://media.starcitizen.tools/%50laceholder.png"]) expect(imageUrl(bad)).toBeNull();
  });
  it("rejects an exact manual source across renames without blocking other cards or allowing automatic downloads", () => {
    const sourceUrl = "https://media.robertsspaceindustries.com/one/source.jpg";
    const rules = [{ id: item().id, sourceUrl, localPath: "/images/wiki/old.jpg" }];
    const candidate = { localPath: "/images/wiki/new.jpg", sourceUrl: "https://example.org/card", url: sourceUrl };
    expect(rejectedImage(item(), candidate, rules)).toBe(true);
    expect(rejectedImage(item(), { sourceUrl }, rules)).toBe(true);
    expect(rejectedImage(item(), { ...candidate, url: sourceUrl.replace("/one/", "/two/") }, rules)).toBe(false);
    expect(rejectedImage(item("other"), candidate, rules)).toBe(false);
    expect(imageUrl(sourceUrl)).toBeNull();
  });
  it("does not restore rejected pictures through aliases, missing originals or thumbnail URLs", async () => {
    const rules = [{ id: item().id, sourceUrl: url }];
    const thumb = record().images[0].thumbnail_url;
    const other = "https://media.starcitizen.tools/b/bb/Other.png";
    expect(rejectedImage(item(), { url, sourceUrl: other }, rules)).toBe(true);
    expect(rejectedImage(item(), { sourceUrl: url.replace("Shadowflux_", "%53hadowflux%20") }, rules)).toBe(true);
    expect(rejectedImage(item(), { sourceUrl: other }, rules)).toBe(false);
    expect(rejectedImage(item("another"), { sourceUrl: thumb }, rules)).toBe(false);
    expect(imageCandidates(record()).map((candidate: any) => candidate.url)).toEqual([url, thumb]);
    expect(imageCandidates({ images: [{ original_url: other, thumbnail_url: thumb }] })).toEqual([{ url: other, sourceUrl: other }]);
    expect(imageCandidates({ images: [{ original_url: "https://media.starcitizen.tools/placeholder.png", thumbnail_url: other }] })).toEqual([]);
    const download = vi.fn();
    await fillMissingImages({ items: [item()], mapping: { ...mapping(), rejectedImages: rules }, gameVersion: LIVE,
      projectRoot: await temporary(), lookup: async () => ({ ...record(), images: [{ thumbnail_url: thumb }] }), download });
    expect(download).not.toHaveBeenCalled();
  });
  it("skips rejected originals before counting the three allowed attempts", async () => {
    const images = Array.from({ length: 7 }, (_, i) => ({ original_url: url.replace("Arms", "Arms" + i) }));
    const rejectedImages = images.slice(0, 3).map(image => ({ id: item().id, sourceUrl: image.original_url }));
    const download = vi.fn(async (_url: string) => { throw new Error("unavailable"); });
    await fillMissingImages({ items: [item()], mapping: { ...mapping(), rejectedImages }, gameVersion: LIVE,
      lookup: async () => ({ ...record(), images }), download });
    expect(download.mock.calls.map(([url]) => url)).toEqual(images.slice(3, 6).map(image => image.original_url));
  });
});

describe("image byte validation and immutable assets", () => {
  it("imports distinct same-named photos by full URL without touching existing bindings", async () => {
    const root = await temporary();
    const snapshots = path.join(root, "data/source-snapshots");
    await mkdir(snapshots, { recursive: true });
    await cp(path.resolve("scripts/import-wiki-assets.mjs"), path.join(root, "scripts/import-wiki-assets.mjs"));
    await symlink(path.resolve("scripts/lib"), path.join(root, "scripts/lib"), "dir");
    const first = "https://media.example.org/a/source.png", second = "https://media.example.org/b/source.png";
    const other = await sharp(png).flop().png().toBuffer();
    const assets = [{ url: first, path: path.join(root, "a.png") }, { url: second, path: path.join(root, "b.png") }];
    await writeFile(assets[0].path, png);
    await writeFile(assets[1].path, other);
    const portraitUrl = "https://media.example.org/Wikelo_Hologram.webp";
    await writeFile(path.join(snapshots, "wiki-summary.json"), JSON.stringify({ portrait: { imageUrl: portraitUrl } }));
    const portraitPath = path.join(root, "public/images/wikelo.webp");
    await mkdir(path.dirname(portraitPath), { recursive: true });
    const originalPortrait = await sharp(png).webp().toBuffer();
    await writeFile(portraitPath, originalPortrait);
    assets.push({ url: first + "?Wikelo_Hologram", path: assets[0].path }, { url: portraitUrl, path: assets[1].path });
    await writeFile(path.join(root, "manifest.json"), JSON.stringify({ assets }));
    const pinned = { title: "Pinned", imageUrl: first, localPath: "/images/wiki/pinned.png" };
    const missing = { title: "Unrelated", imageUrl: "https://media.example.org/c/source.png" };
    const snapshot = path.join(snapshots, "wiki-item-images.json");
    await writeFile(snapshot, JSON.stringify({ items: [pinned, missing, { title: "Correct", imageUrl: second }] }));
    await writeFile(path.join(snapshots, "wiki-contract-images.json"), '{"items":[]}');
    const run = () => execFileSync(process.execPath, [path.join(root, "scripts/import-wiki-assets.mjs"), root], { encoding: "utf8" });
    expect(run()).toContain("Imported 1 item images");
    const after = await readFile(snapshot, "utf8");
    expect(JSON.parse(after).items).toEqual([pinned, missing, expect.objectContaining({ bundledFromUrl: second, sha256: sha256(other) })]);
    expect(await readFile(path.join(root, "public/images/wiki/correct.png"))).toEqual(other);
    expect(run()).toContain("Imported 0 item images");
    expect(await readFile(portraitPath)).toEqual(originalPortrait);
    expect(await readFile(snapshot, "utf8")).toBe(after);
  });
  it("fully decodes PNG/JPEG/WebP while preserving natural dimensions and original hash", async () => {
    for (const [format, mime] of [["png", "image/png"], ["jpeg", "image/jpeg"], ["webp", "image/webp"]]) {
      const bytes = await sharp(png).toFormat(format as any).toBuffer();
      expect(await inspectImage(bytes, mime)).toMatchObject({ width: 320, height: 240, sha256: sha256(bytes) });
    }
  });
  it("rejects HTML-200, mislabeled MIME, truncated data, tiny/blank/transparent and extreme-ratio images", async () => {
    for (const [bytes, mime] of [[Buffer.from("<html>".repeat(300)), "image/png"], [png, "text/html"], [png.subarray(0, 60), "image/png"]] as const) await expect(inspectImage(bytes, mime)).rejects.toThrow();
    for (const options of [{ width: 40, height: 40, channels: 3 }, { width: 320, height: 240, channels: 3 }, { width: 320, height: 240, channels: 4 }, { width: 1800, height: 100, channels: 3 }]) {
      const bytes = await sharp({ create: { ...options, background: { r: 0, g: 0, b: 0, alpha: 0 } } } as any).png().toBuffer();
      await expect(inspectImage(bytes, "image/png")).rejects.toThrow();
    }
  });
  it("uses a fresh API read and exact original bytes; repeat runs do not fetch or mutate published images", async () => {
    const root = await temporary(); const fetch = network(); vi.stubGlobal("fetch", fetch);
    const original = item();
    const result = await fillMissingImages({ items: [original], gameVersion: LIVE, projectRoot: root, cacheDir: path.join(root, "http"), mapping: mapping(), now });
    expect(result.changed).toBe(true); expect(result.outcomes[0].status).toBe("applied");
    const updated = result.items[0];
    expect(updated.imagePath).toBe(`/images/auto/${sha256(png)}.png`);
    expect(await readFile(path.join(root, "public", updated.imagePath))).toEqual(png);
    expect(result.mapping.items[0]).toMatchObject({ sha256: sha256(png), width: 320, height: 240, sourceType: "wiki_api_exact_identity", hasWatermark: "unknown" });
    expect(fetch.mock.calls.map(call => call[0])).toEqual(["https://api.star-citizen.wiki/api/items/armor_shadowflux?locale=en_EN", url]);
    fetch.mockClear();
    const second = await fillMissingImages({ items: result.items, mapping: result.mapping, state: result.state, gameVersion: LIVE, projectRoot: root, now });
    expect(second.changed).toBe(false); expect(second.items).toEqual(result.items); expect(second.mapping).toEqual(result.mapping); expect(fetch).not.toHaveBeenCalled();
  });
  it("shares a successful photo download only within one batch, never identity or rejection decisions", async () => {
    const projectRoot = await temporary();
    const fetch = network();
    vi.stubGlobal("fetch", fetch);
    const lookup = vi.fn(async ({ id }: { id: string }) => ({
      ...record(id === "wrong" ? "other" : id), uuid: "uuid-" + id,
    }));
    const options = { projectRoot, gameVersion: LIVE, now, lookup,
      mapping: { ...mapping(), rejectedImages: [{ id: "rejected", sourceUrl: url }] } };
    const result = await fillMissingImages({ ...options, items: ["arms", "core", "rejected", "wrong"].map(item) });
    expect(lookup).toHaveBeenCalledTimes(4);
    expect(fetch.mock.calls.map(([target]) => target)).toEqual([url]);
    expect(result.mapping.items).toMatchObject([
      { id: "arms", identity: { className: "arms", uuid: "uuid-arms" } },
      { id: "core", identity: { className: "core", uuid: "uuid-core" } },
    ]);
    expect(result.items[0].imagePath).toBe(result.items[1].imagePath);
    expect(result.outcomes).toMatchObject([{ status: "applied" }, { status: "applied" }, { status: "missing" }, { status: "failed" }]);
    await fillMissingImages({ ...options, items: [item("legs")] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("does not cache a failed download or collapse distinct URLs sharing a filename", async () => {
    const other = url.replace("/a/ab/", "/b/bc/");
    const fetch = network().mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    const result = await fillMissingImages({ projectRoot: await temporary(), gameVersion: LIVE, now, mapping: mapping(),
      items: ["arms", "core", "legs", "other"].map(item),
      lookup: async ({ id }: { id: string }) => ({ ...record(id), images: [{ original_url: id === "other" ? other : url }] }) });
    expect(fetch.mock.calls.map(([target]) => target)).toEqual([url, url, other]);
    expect(result.outcomes).toMatchObject([{ status: "failed" }, { status: "applied" }, { status: "applied" }, { status: "applied" }]);
  });
  it("network failure/old HTTP cache/bad media never blocks LIVE facts or manufactures a picture", async () => {
    const root = await temporary(); const cacheDir = path.join(root, "http"); await mkdir(cacheDir);
    const api = "https://api.star-citizen.wiki/api/items/armor_shadowflux?locale=en_EN";
    await writeFile(path.join(cacheDir, `${sha256(api)}.txt`), JSON.stringify({ data: record() }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Missing", { status: 404 })));
    const options = { items: [item()], gameVersion: LIVE, projectRoot: root, cacheDir, mapping: mapping(), now };
    const missing = await fillMissingImages(options);
    expect(missing.changed).toBe(false); expect(missing.items).toEqual(options.items);
    vi.stubGlobal("fetch", vi.fn(async (input: string) => input.startsWith("https://api.") ? new Response(JSON.stringify({ data: record() })) : new Response("<html>blocked</html>".repeat(100), { headers: { "content-type": "text/html" } })));
    const bad = await fillMissingImages(options);
    expect(bad.changed).toBe(false); expect(bad.outcomes[0].status).toBe("failed");
    await expect(readdir(path.join(root, "public/images/auto"))).rejects.toThrow();
  });
  it("only records discovery candidates for explicitly reviewed existing AI/reference images", async () => {
    const root = await temporary(); const fetch = network(); vi.stubGlobal("fetch", fetch);
    const original = { ...item(), imagePath: "/existing-ai.webp", imageKind: "ai_redraw" };
    const result = await fillMissingImages({ items: [original], mapping: { ...mapping(), reviewItemIds: [original.id] }, gameVersion: LIVE, projectRoot: root, now });
    expect(result.changed).toBe(false); expect(result.items).toEqual([original]); expect(result.reviewed).toHaveLength(1); expect(result.mapping.items).toHaveLength(0);
  });
  it("rejects non-LIVE datasets before any request", async () => {
    const root = await temporary(); const lookup = vi.fn();
    await expect(fillMissingImages({ items: [item()], mapping: mapping(), gameVersion: "4.11.0 PTU.1", projectRoot: root, now, lookup })).rejects.toThrow("LIVE");
    expect(lookup).not.toHaveBeenCalled();
  });
});

function baseline() {
  const generatedAt = new Date(now).toISOString();
  const sourceStatus = [{ url, status: "ok", checkedAt: generatedAt }];
  const trades = [{ id: "t", gameVersion: LIVE, debugName: "trade", name: item().name, category: "armor", status: "active",
    minReputation: null, reputationGain: 1, station: { zh: null, en: null, status: "missing" },
    requirements: [{ id: item().id, name: item().name, quantity: 1, unit: "x", category: "armor", isBlueprint: false, isGameBound: false }],
    rewards: [], hasBlueprint: false, sourceUrls: [url], sourceUpdatedAt: null, fetchedAt: generatedAt, validationStatus: "verified", conflicts: [] }];
  const tradeDocument = { schemaVersion: "1.0.0", gameVersion: LIVE, generatedAt, sourceStatus, trades };
  const itemDocument = { schemaVersion: "1.0.0", generatedAt, items: [item()] };
  const localization = { entries: { [item().id]: item().name }, sourceSha256: sha256("fixture"), sourceVersion: { matchedLiveVersion: LIVE } };
  const metadata = { gameVersion: LIVE, availableVersions: [LIVE], generatedAt, totalTrades: 1, totalItems: 1,
    sourceFingerprint: semanticFingerprint({ gameVersion: LIVE, trades, items: itemDocument.items, localizationDictionary: localization.entries }) };
  const versionedData = { schemaVersion: "1.0.0", generatedAt, datasets: [{ gameVersion: LIVE, generatedAt, sourceStatus, trades, items: itemDocument.items }] };
  return { tradeDocument, itemDocument, metadata, localization, versionedData };
}

describe("image-only persistence guards", () => {
  it("rechecks stored ID, LIVE ceiling, allowed original/thumbnail pair and rejection rules", () => {
    const identity = { className: item().id, uuid: record().uuid, sourceVersion: "4.10.1-LIVE.1" };
    const image = { imageKind: "exact", localPath: "/images/auto/existing.png", identity,
      imageUrl: url, downloadedUrl: record().images[0].thumbnail_url };
    expect(validAutomaticImageSource(item(), image, LIVE)).toBe(true);
    expect(validAutomaticImageSource(item(identity.uuid), image, LIVE)).toBe(true);
    expect(validAutomaticImageSource(item("wrong"), image, LIVE)).toBe(false);
    for (const sourceVersion of ["4.10.2-PTU.1", "4.10.2-EPTU.1", "4.10.3-LIVE.1"]) {
      expect(validAutomaticImageSource(item(), { ...image, identity: { ...identity, sourceVersion } }, LIVE)).toBe(false);
    }
    for (const change of [{ identity: null }, { imageKind: "community" }, { downloadedUrl: url.replace("Arms", "Legs") },
      { downloadedUrl: "https://example.org/file.png" }, { imageUrl: "https://example.org/file.png" }]) {
      expect(validAutomaticImageSource(item(), { ...image, ...change }, LIVE)).toBe(false);
    }
    for (const rule of [{ sourceUrl: url }, { sourceUrl: image.downloadedUrl }, { localPath: image.localPath }]) {
      expect(validAutomaticImageSource(item(), image, LIVE, [{ id: item().id, ...rule }])).toBe(false);
    }
  });
  it("keeps snapshot/data synchronized and forbids changing acquisition, quantities, names, IDs or verified pictures", () => {
    const before = baseline();
    const updated = { ...item(), imagePath: "/images/auto/verified.png", imageSourceUrl: url, imageKind: "exact" };
    const result = imageOnlyDocuments({ ...before, items: [updated], generatedAt: "new" });
    expect(result.versionedData.datasets[0].items).toEqual(result.itemDocument.items);
    expect(result.metadata.totalItems).toBe(1); expect(result.metadata.imageCoverage).toBe(1);
    expect(result.itemDocument.items[0].acquisition).toEqual(item().acquisition);
    for (const change of [{ acquisition: [] }, { id: "wrong" }, { name: { en: "wrong" } }, { crafting: { ingredients: [{ quantity: 3 }] } }, { imageKind: "base_model" }]) expect(() => imageOnlyDocuments({ ...before, items: [{ ...updated, ...change }], generatedAt: "new" })).toThrow();
    expect(() => imageOnlyDocuments({ ...before, items: [], generatedAt: "new" })).toThrow();
    expect(() => imageOnlyDocuments({ ...before, ...result, items: [{ ...updated, imagePath: "/different.png" }], generatedAt: "new" })).toThrow("Forbidden image-only change");
  });
  it("rejects stale version snapshots and PTU before persistence", () => {
    const before = baseline(); before.versionedData.datasets[0].items = [];
    expect(() => imageOnlyDocuments({ ...before, items: before.itemDocument.items, generatedAt: "new" })).toThrow("synchronized LIVE");
    before.tradeDocument.gameVersion = "4.11.0 EPTU.1";
    expect(() => imageOnlyDocuments({ ...before, items: before.itemDocument.items, generatedAt: "new" })).toThrow("LIVE");
  });
  it("never re-signs a mismatched LIVE baseline during an image-only refresh", () => {
    for (const corrupt of [{ sourceFingerprint: "stale" }, { totalItems: 2 }, { totalTrades: 2 }, { availableVersions: [LIVE, "4.11.0 PTU.1"] }]) {
      const before = baseline();
      Object.assign(before.metadata, corrupt);
      expect(() => imageOnlyDocuments({ ...before, items: before.itemDocument.items, generatedAt: "new" })).toThrow("synchronized LIVE");
    }
    const before = baseline();
    before.localization.entries[item().id].zh = "其他名称";
    expect(() => imageOnlyDocuments({ ...before, items: before.itemDocument.items, generatedAt: "new" })).toThrow("synchronized LIVE");
  });
  it("rejects a matching fingerprint over wrong LIVE, duplicate, missing or unresolved IDs", () => {
    for (const change of [
      (b: ReturnType<typeof baseline>) => { b.tradeDocument.trades[0].gameVersion = "4.11.0 LIVE.2"; },
      (b: ReturnType<typeof baseline>) => { b.tradeDocument.trades.push(b.tradeDocument.trades[0]); },
      (b: ReturnType<typeof baseline>) => { b.tradeDocument.trades[0].id = " "; },
      (b: ReturnType<typeof baseline>) => { b.tradeDocument.trades[0].requirements[0].id = "unknown"; },
      (b: ReturnType<typeof baseline>) => { b.itemDocument.items.push(item()); },
      (b: ReturnType<typeof baseline>) => { b.itemDocument.items[0].id = ""; },
    ]) {
      const before = baseline();
      change(before);
      const { items } = before.itemDocument, { trades } = before.tradeDocument;
      Object.assign(before.metadata, { totalTrades: trades.length, totalItems: items.length,
        sourceFingerprint: semanticFingerprint({ gameVersion: LIVE, trades, items, localizationDictionary: before.localization.entries }) });
      expect(() => imageOnlyDocuments({ ...before, items, generatedAt: "new" })).toThrow("synchronized LIVE");
    }
  });
  it("the full enrichment path preserves existing exact and AI images despite an API image change", async () => {
    const root = await temporary(); vi.stubGlobal("fetch", network());
    for (const kind of ["exact", "base_model", "community", "ai_redraw"]) {
      const previous = { ...item(), imagePath: "/reviewed.webp", imageSourceUrl: "https://reviewed.test/photo", imageKind: kind };
      const trade = { id: "t", name: { en: "Trade", zh: "交易" }, requirements: [{ ...item(), quantity: 1, unit: "x" }], rewards: [] };
      const result = await buildItemIndex({ trades: [trade], localization: { entries: {} }, cacheDir: path.join(root, "http"), wikiImages: { items: [] }, previousItems: [previous] });
      expect(result[0]).toMatchObject({ imagePath: previous.imagePath, imageKind: kind, imageSourceUrl: previous.imageSourceUrl });
    }
  });
  it("never lends a contract's primary reward picture to unlisted bonus armor/ammunition", async () => {
    const root = await temporary(); vi.stubGlobal("fetch", network());
    const armor = item(), ship = { ...item("ship"), category: "vehicle" };
    const wrong = { ...armor, imagePath: "/ship.png", imageSourceUrl: url, imageKind: "exact" };
    const rules = [{ id: armor.id, localPath: wrong.imagePath, sourceUrl: url }];
    const trade = { id: "t", name: { en: "Trade", zh: "交易" }, requirements: [], rewards: [ship, armor, item("new-magazine")] };
    const images = { items: [{ title: "Trade", imageUrl: url, localPath: "/ship.png", itemIds: [ship.id] }] };
    const result = await buildItemIndex({ trades: [trade], localization: { entries: {} }, cacheDir: path.join(root, "http"), wikiImages: images, previousItems: [wrong], imageRejections: rules });
    expect(result.find((i: any) => i.id === ship.id).imagePath).toBe("/ship.png");
    expect(result.find((i: any) => i.id === armor.id).imageKind).toBe("none");
    expect(result.find((i: any) => i.id === "new-magazine").imageKind).toBe("none");
    expect(rejectedImage(armor, { sourceUrl: `${url}?cache=1` }, rules)).toBe(true);
    const blocked = await fillMissingImages({ items: [armor], mapping: { ...mapping(), rejectedImages: rules }, gameVersion: LIVE, projectRoot: root, lookup: async () => record(), download: async () => { throw new Error("Should not use rejected original"); } });
    expect(blocked.changed).toBe(false);
    // A page URL must not hide a rejected original, even via the previous-file fallback.
    const pinned = { id: armor.id, pageUrl: "https://example.org/armor", imageUrl: url, localPath: "/renamed.png" };
    const retry = await buildItemIndex({ trades: [trade], localization: { entries: {} }, cacheDir: path.join(root, "http"),
      wikiImages: images, wikiItemImages: { items: [pinned] }, imageRejections: rules,
      previousItems: [{ ...wrong, imagePath: pinned.localPath, imageSourceUrl: pinned.pageUrl }] });
    expect(retry.find((i: any) => i.id === armor.id).imagePath).toBeNull();
  });
  it("locks every current Image2 mapping, even if a contract/pinned source or rejection rule disagrees", async () => {
    const root = await temporary(); vi.stubGlobal("fetch", network());
    const current = JSON.parse(await readFile(path.join(process.cwd(), "src/data/generated/items.json"), "utf8")).items.filter((i: any) => i.imageKind === "ai_redraw");
    const trade = { id: "t", name: { en: "Trade", zh: "交易" }, requirements: [], rewards: current };
    const conflicting = current.map((i: any) => ({ id: i.id, localPath: "/wrong.png", imageKind: "exact", pageUrl: url }));
    const result = await buildItemIndex({ trades: [trade], localization: { entries: {} }, cacheDir: path.join(root, "http"), wikiImages: { items: [{ title: "Trade", localPath: "/wrong.png", imageUrl: url, itemIds: current.map((i: any) => i.id) }] }, wikiItemImages: { items: conflicting }, previousItems: current, imageRejections: current.map((i: any) => ({ id: i.id, localPath: i.imagePath })) });
    for (const before of current) expect(result.find((i: any) => i.id === before.id)).toMatchObject({ imagePath: before.imagePath, imageSourceUrl: before.imageSourceUrl, imageKind: before.imageKind });
    expect(current.length).toBeGreaterThan(0);
  });
  it("runs the real images-only command twice in an isolated repository, backs up provenance, and restores it", async () => {
    const root = await temporary(); const before = baseline();
    await cp(path.join(process.cwd(), "scripts"), path.join(root, "scripts"), { recursive: true });
    await cp(path.resolve("src/lib/display.ts"), path.join(root, "src/lib/display.ts"));
    await symlink(path.join(process.cwd(), "node_modules"), path.join(root, "node_modules"), "dir");
    await mkdir(path.join(root, "src/data/generated"), { recursive: true });
    await mkdir(path.join(root, "data/source-snapshots"), { recursive: true });
    await cp(path.join(process.cwd(), "data/source-snapshots/reviewed-location-names.json"), path.join(root, "data/source-snapshots/reviewed-location-names.json"));
    await cp(path.join(process.cwd(), "data/schema"), path.join(root, "data/schema"), { recursive: true });
    await mkdir(path.join(root, "data/localization"));
    const official = JSON.parse(await readFile(path.join(process.cwd(), "data/localization/official-global-derived.json"), "utf8"));
    await writeFile(path.join(root, "data/localization/official-global-derived.json"), JSON.stringify({ ...official,
      sourceSha256: before.localization.sourceSha256, sourceVersion: before.localization.sourceVersion }));
    const documents = { "trades.json": before.tradeDocument, "items.json": before.itemDocument, "metadata.json": before.metadata, "localization.json": before.localization, "versioned-data.json": before.versionedData };
    for (const [name, value] of Object.entries(documents)) await writeFile(path.join(root, "src/data/generated", name), JSON.stringify(value));
    const mappingPath = path.join(root, "data/source-snapshots/automatic-item-images.json");
    await writeFile(mappingPath, JSON.stringify(mapping()));
    const preload = path.join(root, "fetch.mjs");
    await writeFile(preload, `globalThis.fetch=async(url)=>String(url).startsWith('https://api.')?new Response(${JSON.stringify(JSON.stringify({ data: record() }))}):new Response(Buffer.from(${JSON.stringify(png.toString("base64"))},'base64'),{headers:{'content-type':'image/png'}});`);
    const command = path.join(root, "scripts/refresh-data.mjs");
    const run = () => execFileSync(process.execPath, ["--import", preload, command, "--images-only", "--expected-live-version", LIVE], { cwd: root, encoding: "utf8" });
    expect(JSON.parse(run()).changed).toBe(true);
    const old = path.join(root, "data/backups", "2020-01-01T00-00-00-000Z");
    await mkdir(old);
    await writeFile(path.join(old, "keep.txt"), "retained");
    await utimes(old, 1, 1);
    const hashes = await Promise.all(Object.keys(documents).map(async name => sha256(await readFile(path.join(root, "src/data/generated", name)))));
    expect(JSON.parse(run()).changed).toBe(false);
    expect(await Promise.all(Object.keys(documents).map(async name => sha256(await readFile(path.join(root, "src/data/generated", name)))))).toEqual(hashes);
    for (const name of ["trades.json", "localization.json"]) expect(await readFile(path.join(root, "src/data/generated", name), "utf8")).toBe(JSON.stringify(documents[name as keyof typeof documents]));
    expect(await readFile(path.join(old, "keep.txt"), "utf8")).toBe("retained");
    const backups = (await readdir(path.join(root, "data/backups"))).filter(name => name !== path.basename(old)); expect(backups).toHaveLength(1);
    expect(JSON.parse(await readFile(path.join(root, "data/backups", backups[0], "automatic-item-images.json"), "utf8"))).toEqual(mapping());
    const snapshot = path.join(root, "data/backups", backups[0], "versioned-data.json");
    const original = await readFile(snapshot);
    await writeFile(snapshot, JSON.stringify({ datasets: [] }));
    const restore = () => execFileSync(process.execPath, [path.join(root, "scripts/restore-data.mjs"), backups[0]], { cwd: root, stdio: "pipe" });
    expect(restore).toThrow();
    expect(JSON.parse(await readFile(mappingPath, "utf8")).items).toHaveLength(1);
    await writeFile(snapshot, original);
    const lint = () => execFileSync(process.execPath, [path.join(root, "scripts/validate-data.mjs")], { cwd: root, stdio: "pipe" });
    lint();
    const currentMapping = await readFile(mappingPath);
    await writeFile(mappingPath, JSON.stringify(mapping()));
    expect(lint).toThrow("Missing automatic image mapping");
    await writeFile(mappingPath, JSON.stringify({ ...JSON.parse(currentMapping.toString()), rejectedImages: [{ id: item().id, sourceUrl: url }] }));
    expect(lint).toThrow("Invalid automatic image source");
    await writeFile(mappingPath, currentMapping);
    const metaPath = path.join(root, "src/data/generated/metadata.json");
    const meta = await readFile(metaPath);
    await writeFile(metaPath, JSON.stringify({ ...JSON.parse(meta.toString()), totalItems: 2 }));
    expect(lint).toThrow("synchronized LIVE");
    await writeFile(metaPath, meta);
    const tradePath = path.join(root, "data/backups", backups[0], "trades.json");
    const trade = JSON.parse(await readFile(tradePath, "utf8"));
    await writeFile(tradePath, JSON.stringify({ ...trade, generatedAt: "not-a-date" }));
    expect(restore).toThrow("Schema");
    expect(JSON.parse(await readFile(mappingPath, "utf8")).items).toHaveLength(1);
    await writeFile(tradePath, JSON.stringify(trade));
    const snapshotPath = path.join(root, "data/backups", backups[0], "official-global-derived.json");
    const source = await readFile(snapshotPath);
    await writeFile(snapshotPath, JSON.stringify({ ...before.localization, sourceSha256: sha256("other") }));
    expect(restore).toThrow("inconsistent LIVE backup");
    await writeFile(snapshotPath, source);
    restore();
    expect(JSON.parse(await readFile(mappingPath, "utf8"))).toEqual(mapping());
    expect(JSON.parse(await readFile(path.join(root, "src/data/generated/items.json"), "utf8"))).toEqual(before.itemDocument);
    expect(() => execFileSync(process.execPath, [command, "--images-only", "--expected-live-version", "4.11.0 LIVE.1"], { cwd: root, stdio: "pipe" })).toThrow();
  });
});
