import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import { blockingRefreshReasons, detectDataAnomalies } from "./lib/anomalies.mjs";
import { detectSupplementRegressions, localizationGaps, pendingRecipes } from "./lib/content-policy.mjs";
import { buildItemIndex, loadWikiImages } from "./lib/enrich.mjs";
import { fetchJson, fetchText } from "./lib/http.mjs";
import { fillMissingImages, imageOnlyDocuments, inspectImage } from "./lib/image-refresh.mjs";
import { loadRefreshLocalization } from "./lib/localization.mjs";
import { assertLocalizationSeries } from "./lib/official-location-source.mjs";
import { setOfficialLocationSource } from "./lib/location-localization.mjs";
import { syncOfficialSnapshot } from "./generate-localization-source.mjs";
import { normalizeTrades, summarizeValidation } from "./lib/normalize.mjs";
import { parseAssignedLiteral, secondaryPatchUrl } from "./lib/parse-static.mjs";
import { assertPrimaryRefresh, parsePrimaryData, primaryBundleUrl, readPrimaryInput } from "./lib/primary-review.mjs";
import { preserveSemanticallyUnchangedEntities, semanticChangeSummary, semanticFingerprint } from "./lib/semantic-fingerprint.mjs";
import { assertStableDataset, comparePatch, anomalyBaselineForVersion, buildStableVersionDataset, mergeVersionDatasets } from "./lib/version-datasets.mjs";
import { acceptableLive, sameLive, versionFromHtml } from "./lib/version.mjs";
import { reviewSupplements, supplementQueue } from "./lib/supplement-review.mjs";
import { reviewLinks } from "./lib/blueprint-links.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const generatedDir = path.join(projectRoot, "src/data/generated");
const cacheDir = path.join(projectRoot, ".cache/http");
const backupRoot = path.join(projectRoot, "data/backups");
const publishCheck = process.argv.includes("--publish-check");
const fetchedAt = new Date().toISOString();
const automaticImagePath = path.join(projectRoot, "data/source-snapshots/automatic-item-images.json");

const sources = {
  dumper: "https://dumpers-repo.com/wikelo/",
  wiki: "https://starcitizen.tools/Wikelo",
  emporium: "https://starcitizen.tools/Wikelo_Emporium",
  wikeloTrades: "https://wikelotrades.com/how-it-works",
  api: "https://api.star-citizen.wiki",
  scMarketApi: "https://api.sc-market.space/api/v2",
};

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !filePath.includes(".cache/")) throw error;
    return fallback;
  }
}

async function writeJsonAtomically(filePath, value) {
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  try {
    if ((await readFile(filePath, "utf8")) === serialized) return false;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.next`;
  await writeFile(temporary, serialized, "utf8");
  await rename(temporary, filePath);
  return true;
}

function localizationCoverage(trades) {
  const names = trades.flatMap((trade) => [trade.name, ...trade.requirements.map((item) => item.name), ...trade.rewards.map((item) => item.name)]);
  const localized = names.filter((name) => name.zh && name.localizationSource !== "english_fallback").length;
  return names.length ? localized / names.length : 0;
}

async function backupStableData() {
  const currentFiles = ["trades.json", "items.json", "metadata.json", "localization.json", "versioned-data.json"];
  const existing = [];
  for (const name of currentFiles) {
    try {
      await stat(path.join(generatedDir, name));
      existing.push(name);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  if (!existing.length) return null;
  if (existing.length !== currentFiles.length) throw new Error("Incomplete stable baseline; inspect before refreshing");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = path.join(backupRoot, stamp);
  await mkdir(destination, { recursive: true });
  await copyFile(path.join(projectRoot, "data/localization/official-global-derived.json"), path.join(destination, "official-global-derived.json"));
  await Promise.all(existing.map((name) => copyFile(path.join(generatedDir, name), path.join(destination, name))));
  await copyFile(automaticImagePath, path.join(destination, "automatic-item-images.json"));
  return destination;
}

async function reportOlderBackups() {
  if (process.env.GITHUB_ACTIONS === "true") return; // Artifact retention is managed by Actions.
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const entries = await readdir(backupRoot, { withFileTypes: true }).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(entry.name)) continue;
    if ((await stat(path.join(backupRoot, entry.name))).mtimeMs < cutoff) {
      console.warn("Retained backup older than 14 days for manual review:", entry.name);
    }
  }
}

async function readOverrides() {
  const overrides = await readJson(path.join(projectRoot, "data/source-snapshots/item-acquisition-overrides.json"));
  const audit = await readJson(path.join(projectRoot, "data/source-snapshots/item-acquisition-audit.json"));
  return { ...overrides.items, ...audit.items };
}

async function currentWikiVersion() {
  const health = await fetchJson(`${sources.api}/api/game-versions/default`, { timeoutMs: 10_000, retries: 2 });
  const info = health.data?.data;
  return info?.code || info?.version || info?.name || null;
}

async function loadPrimary(currentVersion) {
  if (process.env.GVY_PRIMARY_INPUT_SHA256 !== undefined) {
    const live = process.env.GVY_EXPECTED_LIVE;
    const data = readPrimaryInput(await readFile(path.join(projectRoot, ".cache/primary-source/input.json"), "utf8"), {
      digest: process.env.GVY_PRIMARY_INPUT_SHA256, currentVersion, live,
      run: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_RUN_ID}:${process.env.GITHUB_RUN_ATTEMPT}` : null,
      fingerprint: process.env.GVY_EXPECTED_PRIMARY_FINGERPRINT,
      commit: process.env.GVY_LOCALIZATION_COMMIT || null, localizationSha256: process.env.GVY_LOCALIZATION_SHA256,
    });
    console.log("Using verified primary input from this run:", live);
    return { gameVersion: live, dumperData: data };
  }
  const dumperPage = await fetchText(sources.dumper, { timeoutMs: 35_000, allowStaleCache: false });
  const gameVersion = versionFromHtml(dumperPage.text);
  if (process.env.GVY_EXPECTED_LIVE && gameVersion !== process.env.GVY_EXPECTED_LIVE) throw new Error("LIVE changed after manifest; retry with fresh inputs");
  const dumperBundle = await fetchText(primaryBundleUrl(dumperPage.text), { timeoutMs: 120_000, allowStaleCache: false });
  if (dumperPage.fromCache || dumperBundle.fromCache) throw new Error("Refusing cached primary input");
  return { gameVersion, dumperData: parsePrimaryData(dumperBundle.text) };
}

async function main() {
  await mkdir(generatedDir, { recursive: true });
  const previousTrades = await readJson(path.join(generatedDir, "trades.json"));
  const previousItems = await readJson(path.join(generatedDir, "items.json"));
  const previousMetadata = await readJson(path.join(generatedDir, "metadata.json"));
  const previousLocalization = await readJson(path.join(generatedDir, "localization.json"));
  const previousVersionedData = await readJson(path.join(generatedDir, "versioned-data.json"));

  const { gameVersion, dumperData } = await loadPrimary(previousMetadata?.gameVersion);
  const manifest = await fetchText(secondaryPatchUrl("scripts/trades/manifest.js"), { cacheDir, redirect: "error", allowStaleCache: false });
  const patches = parseAssignedLiteral(manifest.text, "window.tradePatches =").filter((entry) => entry.enabled !== false);
  patches.sort((a, b) => comparePatch(b.patch, a.patch));
  const secondaryPatch = patches[0];
  if (!secondaryPatch) throw new Error("Wikelo Trades patch manifest was empty");
  const secondarySource = await fetchText(secondaryPatchUrl(secondaryPatch.src), { cacheDir, redirect: "error", allowStaleCache: false });
  const secondaryTrades = parseAssignedLiteral(secondarySource.text, "window.trades =");

  const official = await loadRefreshLocalization();
  if (process.env.GVY_LOCALIZATION_SHA256 && process.env.GVY_LOCALIZATION_SHA256 !== official.metadata.sourceSha256) throw new Error("Localization changed after manifest");
  official.metadata.sourceVersion = assertLocalizationSeries(official.entries, gameVersion);
  setOfficialLocationSource(official.entries);
  console.log(`Localization: ${official.metadata.sourcePath}; SHA256 ${official.metadata.sourceSha256}; ${official.metadata.sourceVersion.verification}`);
  const trades = normalizeTrades({ dumperData, secondaryTrades, secondaryPatch: secondaryPatch.patch, localization: official, gameVersion, fetchedAt,
    previousTrades: previousTrades?.trades, previousItems: previousItems?.items });
  assertPrimaryRefresh(trades, process.env.GVY_EXPECTED_PRIMARY_FINGERPRINT);
  const wikiImages = await loadWikiImages(path.join(projectRoot, "data/source-snapshots/wiki-contract-images.json"));
  const aiRedrawItemImages = await loadWikiImages(path.join(projectRoot, "data/source-snapshots/ai-redraw-item-images.json"));
  const wikiItemImages = await loadWikiImages(path.join(projectRoot, "data/source-snapshots/wiki-item-images.json"));
  const apiItemImages = await loadWikiImages(path.join(projectRoot, "data/source-snapshots/api-item-images.json"));
  wikiItemImages.items = [...wikiItemImages.items, ...apiItemImages.items, ...aiRedrawItemImages.items];
  const imagePolicy = await readJson(automaticImagePath, {});
  const acquisitionOverrides = await readOverrides();

  let apiStatus = "ok";
  let apiVersion = null;
  try {
    apiVersion = await currentWikiVersion();
    if (!acceptableLive(apiVersion, gameVersion)) apiStatus = "partial";
  } catch {
    apiStatus = "partial";
  }

  let scMarketStatus = "ok";
  let scMarketVersion = null;
  let scMarketUpdatedAt = null;
  try {
    const active = await fetchJson(`${sources.scMarketApi}/game-data/versions/active`, { cacheDir, allowStaleCache: false });
    scMarketVersion = active.data?.LIVE?.version_number || null;
    scMarketUpdatedAt = active.data?.LIVE?.last_data_update || null;
    if (!acceptableLive(scMarketVersion, gameVersion)) scMarketStatus = "partial";
    else if (comparePatch(scMarketVersion, gameVersion) !== 0) scMarketStatus = "snapshot";
  } catch {
    scMarketStatus = "partial";
  }

  const apiSources = [
    { url: sources.api, status: apiStatus, updatedAt: null, checkedAt: fetchedAt, note: apiVersion ? `Default API version: ${apiVersion}` : "Item API version unavailable." },
    { url: sources.scMarketApi, status: scMarketStatus, updatedAt: scMarketUpdatedAt, checkedAt: fetchedAt, note: scMarketVersion ? `Public secondary game-data API: ${scMarketVersion}. Player listing prices are not imported into fixed Wikelo recipes.` : "Public secondary game-data API unavailable." },
  ];
  const unavailable = blockingRefreshReasons([], apiSources);
  if (unavailable.length) throw new Error(`Stable-data replacement blocked before item requests: ${unavailable.join("; ")}`);

  let wikiStatus = "snapshot";
  let wikiNote = "Human-readable Wiki page is pinned to the inspected 2026-07-14 snapshot; item facts use the public Wiki API.";
  try {
    const page = await fetchText(sources.wiki, { cacheDir, timeoutMs: 20_000, allowStaleCache: false, retries: 1 });
    if (/Wikelo is a Banu trader/i.test(page.text)) {
      wikiStatus = "ok";
      wikiNote = null;
    }
  } catch {
    // Cloudflare may require a normal browser. Never bypass it; retain the inspected snapshot.
  }

  const verifiedUnlocks = new Set();
  const enrichedItems = await buildItemIndex({ trades, localization: official, wikiImages, wikiItemImages,
    acquisitionOverrides, previousItems: previousItems?.items, imageRejections: imagePolicy.rejectedImages, verifiedUnlocks });
  // Check fresh provenance before reusing unchanged records with older stamps.
  const pendingCraftingIds = pendingRecipes(trades, enrichedItems, gameVersion);
  if (pendingCraftingIds.length) console.warn("Pending LIVE recipes:", pendingCraftingIds);
  const items = preserveSemanticallyUnchangedEntities(previousItems?.items, enrichedItems);
  const localizationWarnings = localizationGaps(trades, items);
  if (localizationWarnings.length) console.warn(JSON.stringify({ localizationWarnings }));
  // A tracked brand asset is not a data-refresh candidate. Never save a JPEG
  // or an HTML error page under the WebP path if the checkout is incomplete.
  await inspectImage(await readFile(path.join(projectRoot, "public/images/wikelo.webp")), "image/webp");

  const sourceStatus = [
    { url: sources.dumper, status: "ok", updatedAt: dumperData._extracted || null, checkedAt: fetchedAt, note: null },
    { url: sources.wikeloTrades, status: secondarySource.fromCache ? "partial" : "ok", updatedAt: secondarySource.text.match(/Generated on:\s*([^\r\n]+)/)?.[1] || null, checkedAt: fetchedAt, note: `Latest published secondary patch: ${secondaryPatch.patch}` },
    { url: sources.wiki, status: wikiStatus, updatedAt: "2026-07-14T14:39:00.000Z", checkedAt: fetchedAt, note: wikiNote },
    { url: sources.emporium, status: "snapshot", updatedAt: "2025-08-09T16:35:00.000Z", checkedAt: fetchedAt, note: "Station list cross-check snapshot." },
    ...apiSources,
  ];

  const tradeDocument = { schemaVersion: "1.0.0", gameVersion, generatedAt: fetchedAt, sourceStatus, trades };
  const schema = await readJson(path.join(projectRoot, "data/schema/trades.schema.json"));
  const ajv = new Ajv({ allErrors: true, strict: false });
  ajv.addFormat("date-time", { type: "string", validate: (value) => !Number.isNaN(Date.parse(value)) });
  ajv.addFormat("uri", { type: "string", validate: (value) => { try { new URL(value); return true; } catch { return false; } } });
  const validate = ajv.compile(schema);
  if (!validate(tradeDocument)) throw new Error(`Schema validation failed: ${JSON.stringify(validate.errors)}`);

  const coverage = localizationCoverage(trades);
  const anomalyBaseline = anomalyBaselineForVersion(previousVersionedData?.datasets ?? [], previousTrades, gameVersion);
  const anomalies = [
    ...detectDataAnomalies({ previousTrades: anomalyBaseline, trades, gameVersion }),
    ...detectSupplementRegressions({ previousTrades: previousTrades?.trades, previousItems: previousItems?.items,
      previousMetadata, trades, items: enrichedItems, verifiedUnlocks }),
  ];
  const refreshBlockers = blockingRefreshReasons(anomalies, sourceStatus);
  if (refreshBlockers.length) throw new Error(`Stable-data replacement blocked: ${refreshBlockers.join("; ")}`);
  const partialSources = sourceStatus.filter((source) => source.status === "partial" || source.status === "failed");
  const publishEligible = anomalies.length === 0 && partialSources.length === 0;
  if (publishCheck && !publishEligible) throw new Error(`Publish check blocked: ${[...anomalies, ...partialSources.map((source) => `${source.url}: ${source.status}`)].join("; ")}`);

  const changeSummary = semanticChangeSummary(
    previousTrades?.trades && previousItems?.items
      ? { gameVersion: previousTrades.gameVersion, trades: previousTrades.trades, items: previousItems.items }
      : null,
    { gameVersion, trades, items },
  );
  const tradeDataChanged = changeSummary.versionChanged
    || changeSummary.trades.added > 0
    || changeSummary.trades.modified > 0
    || changeSummary.trades.removed > 0;
  const persistedTradeDocument = !tradeDataChanged && previousTrades?.trades?.length
    ? previousTrades
    : { ...tradeDocument, trades: changeSummary.versionChanged ? trades : preserveSemanticallyUnchangedEntities(previousTrades?.trades, trades) };
  const fallbackDatasets = previousTrades?.trades?.length && previousItems?.items?.length ? [{
    gameVersion: previousTrades.gameVersion,
    generatedAt: previousTrades.generatedAt,
    sourceStatus: previousTrades.sourceStatus ?? [],
    trades: previousTrades.trades,
    items: previousItems.items,
  }] : [];
  // A link-only change belongs in metadata. Keep unchanged item and snapshot
  // timestamps, including when the index catches up during a full refresh.
  const sameItems = !changeSummary.versionChanged && previousItems?.items?.length === items.length
    && items.every((item, i) => item === previousItems.items[i]);
  const itemDocument = sameItems ? previousItems : { schemaVersion: "1.0.0", generatedAt: fetchedAt, items };
  const versionDatasets = mergeVersionDatasets(previousVersionedData?.datasets ?? fallbackDatasets, buildStableVersionDataset({
    gameVersion,
    generatedAt: itemDocument.generatedAt,
    sourceStatus,
    persistedTradeDocument,
    items,
  }));
  for (const dataset of versionDatasets) {
    const snapshotDocument = {
      schemaVersion: "1.0.0",
      gameVersion: dataset.gameVersion,
      generatedAt: dataset.generatedAt,
      sourceStatus: dataset.sourceStatus,
      trades: dataset.trades,
    };
    if (!validate(snapshotDocument)) throw new Error(`Version snapshot validation failed for ${dataset.gameVersion}: ${JSON.stringify(validate.errors)}`);
  }
  const versionedData = {
    schemaVersion: "1.0.0",
    generatedAt: sameItems && !tradeDataChanged ? previousVersionedData?.generatedAt ?? itemDocument.generatedAt : fetchedAt,
    datasets: versionDatasets,
  };

  const localizationDictionary = Object.fromEntries(items.map((item) => [item.id, item.name]));
  let candidateLocalization = { ...official.metadata, generatedAt: fetchedAt, entries: localizationDictionary };
  if (previousLocalization?.sourceSha256 === official.metadata.sourceSha256 &&
      JSON.stringify(previousLocalization.sourceVersion) === JSON.stringify(official.metadata.sourceVersion) &&
      JSON.stringify(previousLocalization.entries) === JSON.stringify(candidateLocalization.entries)) {
    candidateLocalization = previousLocalization;
  }
  const blueprintLinks = await reviewLinks({ gameVersion, items, pendingCraftingIds, previousItems: previousItems?.items },
    previousMetadata?.blueprintLinks);
  const sourceFingerprint = semanticFingerprint({
    blueprintLinks,
    pendingCraftingIds,
    gameVersion,
    trades,
    items,
    localizationDictionary,
  });
  const previousSemanticFingerprint = previousTrades?.trades && previousItems?.items
    ? semanticFingerprint({
      pendingCraftingIds: previousMetadata?.pendingCraftingIds,
      blueprintLinks: previousMetadata?.blueprintLinks,
      gameVersion: previousTrades.gameVersion,
      trades: previousTrades.trades,
      items: previousItems.items,
      localizationDictionary: previousLocalization?.entries ?? {},
    })
    : null;
  const metadata = {
    blueprintLinks,
    pendingCraftingIds,
    gameVersion,
    availableVersions: versionDatasets.map((dataset) => dataset.gameVersion),
    generatedAt: fetchedAt,
    totalTrades: trades.length,
    totalItems: items.length,
    imageCoverage: items.length ? items.filter((item) => item.imagePath).length / items.length : 0,
    localizationCoverage: coverage,
    validation: summarizeValidation(trades),
    sources: sourceStatus,
    anomalies,
    publishEligible,
    usageMode: "offline query; no account or upload",
    sourceFingerprint,
  };

  assertStableDataset({ tradeDocument: persistedTradeDocument, itemDocument, metadata, localization: candidateLocalization, versionedData });
  if (previousMetadata?.sourceFingerprint === sourceFingerprint && previousSemanticFingerprint === sourceFingerprint) {
    const previousStableDataset = previousTrades?.trades?.length && previousItems?.items?.length ? {
      gameVersion: previousTrades.gameVersion,
      generatedAt: previousItems.generatedAt || previousTrades.generatedAt,
      sourceStatus: previousTrades.sourceStatus ?? [],
      trades: previousTrades.trades,
      items: previousItems.items,
    } : null;
    const versionedDataset = previousVersionedData?.datasets?.length === 1
      ? previousVersionedData.datasets[0]
      : null;
    const versionedDatasetIsSynchronized = Boolean(previousStableDataset && versionedDataset
      && JSON.stringify(versionedDataset) === JSON.stringify(previousStableDataset));
    const repairVersion = previousLocalization?.sourceSha256 === official.metadata.sourceSha256
      && JSON.stringify(previousLocalization.sourceVersion) !== JSON.stringify(official.metadata.sourceVersion);
    if (repairVersion) {
      await backupStableData();
      await syncOfficialSnapshot(official, gameVersion);
      await writeJsonAtomically(path.join(generatedDir, "localization.json"), candidateLocalization);
    }
    if (!versionedDatasetIsSynchronized && previousStableDataset) {
      if (!repairVersion) await backupStableData();
      const repairedVersionedData = {
        schemaVersion: "1.0.0",
        generatedAt: previousItems.generatedAt || previousTrades.generatedAt,
        datasets: [previousStableDataset],
      };
      await writeJsonAtomically(path.join(generatedDir, "versioned-data.json"), repairedVersionedData);
      await reportOlderBackups();
      console.log(JSON.stringify({
        changed: repairVersion ? ["localization.json", "versioned-data.json"] : ["versioned-data.json"],
        repaired: "versioned dataset synchronized with stable items and trades",
        ...previousMetadata, blueprintLinks: undefined,
      }, null, 2));
      return;
    }
    await reportOlderBackups();
    console.log(JSON.stringify({ changed: repairVersion ? ["localization.json"] : [], unchanged: !repairVersion, ...previousMetadata, blueprintLinks: undefined }, null, 2));
    return;
  }

  await backupStableData();
  if (!official.metadata.usingDerivedSnapshot) await syncOfficialSnapshot(official, gameVersion);
  const changed = [];
  if (await writeJsonAtomically(path.join(generatedDir, "trades.json"), persistedTradeDocument)) changed.push("trades.json");
  if (await writeJsonAtomically(path.join(generatedDir, "items.json"), itemDocument)) changed.push("items.json");
  if (await writeJsonAtomically(path.join(generatedDir, "versioned-data.json"), versionedData)) changed.push("versioned-data.json");
  if (await writeJsonAtomically(path.join(generatedDir, "localization.json"), candidateLocalization)) changed.push("localization.json");
  if (await writeJsonAtomically(path.join(generatedDir, "metadata.json"), metadata)) changed.push("metadata.json");
  await reportOlderBackups();
  console.log(JSON.stringify({ changed, changeSummary, ...metadata, blueprintLinks: undefined }, null, 2));
}

async function refreshSupplements(baseline) {
  const { metadata, itemDocument: { items }, tradeDocument: { gameVersion } } = baseline;
  const file = path.join(projectRoot, ".cache/image-refresh/supplements.json");
  const { batch, attempts } = supplementQueue({ items, metadata, trades: baseline.tradeDocument.trades, state: await readJson(file, {}) });
  let official;
  if (batch.length) {
    const wikiVersion = await currentWikiVersion().catch(error => console.warn("Wiki unavailable:", String(error)));
    if (sameLive(wikiVersion, gameVersion)) {
      official = await loadRefreshLocalization();
      assertLocalizationSeries(official.entries, gameVersion);
      setOfficialLocationSource(official.entries);
    } else {
      console.warn("Wiki not on target LIVE; retaining supplements:", wikiVersion, gameVersion);
    }
  }
  const result = await reviewSupplements({ baseline, batch: official ? batch : [], attempts, localization: official,
    acquisitionOverrides: await readOverrides(), checkLinks: reviewLinks });
  console.log(JSON.stringify({ supplementReview: result.outcomes, changed: Boolean(result.documents) }));
  if (result.documents) {
    await backupStableData();
    await writeJsonAtomically(path.join(generatedDir, "items.json"), result.documents.itemDocument);
    await writeJsonAtomically(path.join(generatedDir, "versioned-data.json"), result.documents.versionedData);
    await writeJsonAtomically(path.join(generatedDir, "metadata.json"), result.documents.metadata);
    Object.assign(baseline, result.documents);
  }
  await writeJsonAtomically(file, result.state);
}

async function refreshImages() {
  const [tradeDocument, itemDocument, metadata, localization, versionedData, mapping, state] = await Promise.all([
    readJson(path.join(generatedDir, "trades.json")), readJson(path.join(generatedDir, "items.json")),
    readJson(path.join(generatedDir, "metadata.json")), readJson(path.join(generatedDir, "localization.json")),
    readJson(path.join(generatedDir, "versioned-data.json")), readJson(automaticImagePath),
    readJson(path.join(projectRoot, ".cache/image-refresh/state.json"), {}),
  ]);
  const expectedIndex = process.argv.indexOf("--expected-live-version");
  const expectedVersion = expectedIndex >= 0 ? process.argv[expectedIndex + 1] : null;
  if ((expectedIndex >= 0 && !expectedVersion) || (expectedVersion && expectedVersion !== tradeDocument?.gameVersion)) throw new Error("Image refresh LIVE version changed; retry the normal data check");
  if (!mapping || mapping.schemaVersion !== "1.0.0" || !Array.isArray(mapping.items) || !Array.isArray(mapping.reviewItemIds)) throw new Error("Invalid automatic image mapping");
  // Validate the stable baseline before requesting media, even on no-op runs.
  const baseline = { tradeDocument, itemDocument, metadata, localization, versionedData };
  assertStableDataset(baseline);
  if (process.argv.includes("--supplements")) await refreshSupplements(baseline);
  const vehicleIds = new Set(tradeDocument.trades.flatMap(t => [...t.requirements, ...t.rewards].filter(r => r.category === "vehicle").map(r => r.id)));
  const result = await fillMissingImages({ items: baseline.itemDocument.items, gameVersion: tradeDocument.gameVersion, projectRoot, cacheDir, mapping, state, vehicleIds });
  if (result.changed) {
    const documents = imageOnlyDocuments({ ...baseline, items: result.items, generatedAt: new Date().toISOString() });
    const regressions = detectSupplementRegressions({ previousTrades: tradeDocument.trades, previousItems: baseline.itemDocument.items, trades: tradeDocument.trades, items: result.items });
    if (regressions.length) throw new Error(`Image update blocked: ${regressions.join("; ")}`);
    await backupStableData();
    await writeJsonAtomically(automaticImagePath, result.mapping);
    await writeJsonAtomically(path.join(generatedDir, "items.json"), documents.itemDocument);
    await writeJsonAtomically(path.join(generatedDir, "versioned-data.json"), documents.versionedData);
    await writeJsonAtomically(path.join(generatedDir, "metadata.json"), documents.metadata);
    await reportOlderBackups();
  }
  await writeJsonAtomically(path.join(projectRoot, ".cache/image-refresh/state.json"), result.state);
  if (result.reviewed.length) {
    const reviewPath = path.join(projectRoot, ".cache/image-refresh/review-candidates.json");
    const previous = await readJson(reviewPath, { items: [] });
    const byId = new Map(previous.items.map(entry => [entry.id, entry]));
    for (const entry of result.reviewed) byId.set(entry.id, entry);
    await writeJsonAtomically(reviewPath, { items: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)) });
  }
  console.log(JSON.stringify({ imageRefresh: true, changed: result.changed, outcomes: result.outcomes, reviewRequired: result.reviewed.map(entry => entry.id) }, null, 2));
}

async function run() {
  if (!process.argv.includes("--images-only") && !process.argv.includes("--supplements")) await main();
  await refreshImages();
}

run().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
});
