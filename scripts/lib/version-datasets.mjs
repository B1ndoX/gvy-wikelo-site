import { isDeepStrictEqual } from "node:util";
import { semanticFingerprint } from "./semantic-fingerprint.mjs";
import { isVersionOlder, semanticPatch } from "./version.mjs";

// Only check the persisted set, not a previous snapshot awaiting repair by a full refresh.
export function assertStableDataset({ tradeDocument, itemDocument, metadata, localization, versionedData }) {
  const { gameVersion, trades } = tradeDocument;
  const { items } = itemDocument;
  const { entries, sourceVersion } = localization;
  const fail = reason => { throw new Error("Expected synchronized LIVE data: " + reason); };
  if (!/^\d+\.\d+\.\d+ LIVE\.\d+$/.test(gameVersion) || metadata.gameVersion !== gameVersion
    || !isDeepStrictEqual(metadata.availableVersions, [gameVersion])
    || (sourceVersion?.matchedLiveVersion ?? sourceVersion?.targetLiveVersion) !== gameVersion) fail("version mismatch");
  if (!Array.isArray(trades) || !trades.length || metadata.totalTrades !== trades.length
    || !Array.isArray(items) || !items.length || metadata.totalItems !== items.length
    || !entries || Array.isArray(entries) || Object.keys(entries).length !== items.length) fail("invalid arrays or counts");
  const expected = buildStableVersionDataset({ gameVersion, generatedAt: itemDocument.generatedAt, persistedTradeDocument: tradeDocument, items });
  if (!isDeepStrictEqual(versionedData.datasets, [expected])) fail("version snapshot differs from stable documents");

  const itemIds = new Set(), tradeIds = new Set();
  for (const item of items) {
    if (typeof item?.id !== "string" || !item.id.trim() || itemIds.has(item.id)) fail("missing or duplicate item ID: " + item?.id);
    if (!item.name || !Object.hasOwn(entries, item.id) || !isDeepStrictEqual(entries[item.id], item.name)) fail("inconsistent name: " + item.id);
    itemIds.add(item.id);
  }
  for (const trade of trades) {
    if (typeof trade?.id !== "string" || !trade.id.trim() || tradeIds.has(trade.id)) fail("missing or duplicate trade ID: " + trade?.id);
    if (trade.gameVersion !== gameVersion || !Array.isArray(trade.requirements) || !Array.isArray(trade.rewards)
      || [...trade.requirements, ...trade.rewards].some(entry => !itemIds.has(entry?.id))) fail("unresolved trade or wrong version: " + trade.id);
    tradeIds.add(trade.id);
  }
  const { pendingCraftingIds = [] } = metadata;
  if (!Array.isArray(pendingCraftingIds) || new Set(pendingCraftingIds).size !== pendingCraftingIds.length ||
      pendingCraftingIds.some(id => !itemIds.has(id))) fail("invalid pending crafting IDs");
  const { blueprintLinks } = metadata;
  if (blueprintLinks) {
    if (blueprintLinks.gameVersion !== gameVersion) fail("wrong blueprint index version");
    const byId = new Map(items.map(item => [item.id, item]));
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    for (const [id, links] of Object.entries(blueprintLinks.items)) {
      const item = byId.get(id);
      if (!item || (links.blueprintId && (!uuid.test(links.blueprintId) || pendingCraftingIds.includes(id)
          || (!id.startsWith("bp_reward_") && links.blueprintId !== item.crafting?.blueprintId)))) fail("invalid blueprint target: " + id);
      for (const mid of [...links.unlocks ?? [], ...links.missions ?? []]) {
        if (!uuid.test(mid) || !blueprintLinks.missions[mid]?.title?.trim()) fail("invalid mission target: " + id);
      }
    }
  }
  if (metadata.sourceFingerprint !== semanticFingerprint({ gameVersion, trades, items, localizationDictionary: entries, pendingCraftingIds, blueprintLinks })) fail("fingerprint mismatch");
}

export function comparePatch(left, right) {
  const a = semanticPatch(left);
  const b = semanticPatch(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function buildNumber(version) {
  return Number(String(version).match(/\.(\d+)$/)?.[1] ?? 0);
}

function newest(datasets) {
  return [...datasets].sort((left, right) => {
    const patchOrder = comparePatch(right.gameVersion, left.gameVersion);
    if (patchOrder) return patchOrder;
    return buildNumber(right.gameVersion) - buildNumber(left.gameVersion);
  })[0] ?? null;
}

export function mergeVersionDatasets(previousDatasets, incomingDataset) {
  if (!/\bLIVE\.\d+$/i.test(incomingDataset.gameVersion)) {
    throw new Error(`Wikelo refresh accepts LIVE data only: ${incomingDataset.gameVersion}`);
  }
  const previousLive = newest(previousDatasets.filter((dataset) => /\bLIVE\.\d+$/i.test(dataset.gameVersion)));
  if (previousLive && isVersionOlder(incomingDataset.gameVersion, previousLive.gameVersion)) return [previousLive];
  return [incomingDataset];
}

export function activeLiveVersion(datasets) {
  return newest(datasets.filter((dataset) => /\bLIVE\.\d+$/i.test(dataset.gameVersion)))?.gameVersion ?? null;
}

export function buildStableVersionDataset({ gameVersion, generatedAt, sourceStatus, persistedTradeDocument, items }) {
  return {
    gameVersion,
    generatedAt,
    sourceStatus: persistedTradeDocument?.sourceStatus ?? sourceStatus,
    trades: persistedTradeDocument?.trades ?? [],
    items,
  };
}

export function anomalyBaselineForVersion(previousDatasets, legacyDocument, incomingVersion) {
  if (!/\bLIVE\.\d+$/i.test(incomingVersion)) throw new Error(`Wikelo anomaly checks accept LIVE data only: ${incomingVersion}`);
  const live = newest(previousDatasets.filter((dataset) => /\bLIVE\.\d+$/i.test(dataset.gameVersion)));
  if (legacyDocument?.gameVersion && (!live || isVersionOlder(live.gameVersion, legacyDocument.gameVersion))) return legacyDocument;
  return live ? { gameVersion: live.gameVersion, trades: live.trades } : legacyDocument ?? null;
}
