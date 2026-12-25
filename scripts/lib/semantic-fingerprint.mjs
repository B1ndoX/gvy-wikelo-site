import { sha256 } from "./http.mjs";

const volatileKeys = new Set([
  "checkedAt",
  "fetchedAt",
  "generatedAt",
  "sourceUpdatedAt",
  "updatedAt",
  "sourceGameVersion",
]);

const entityNoiseKeys = new Set([...volatileKeys, "gameVersion"]);

function canonicalize(value, ignoredKeys = volatileKeys) {
  if (Array.isArray(value)) {
    return value
      .map((entry) => canonicalize(entry, ignoredKeys))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !ignoredKeys.has(key))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalize(entry, ignoredKeys)]),
  );
}

export function semanticFingerprint({ gameVersion, trades, items, localizationDictionary }) {
  return sha256(JSON.stringify(canonicalize({
    gameVersion,
    trades,
    items,
    localizationDictionary,
  })));
}

// Compare only the known display variants of shop prefixes. Never rewrite
// published text or weaken the persisted data checksum used for recovery.
function entityKey(value) {
  const entity = canonicalize(value, entityNoiseKeys);
  for (const method of entity.acquisition ?? []) {
    if (method.type === "purchase" && method.location?.startsWith("可购买地点：")) {
      method.location = method.location.replace(/(：|、)(商店(?:终端)?|护甲店)\s+(?:-\s+)?/g,
        (_, separator, shop) => separator + (shop === "商店终端" ? "商店" : shop) + " ");
    }
  }
  return JSON.stringify(entity);
}

export function preserveSemanticallyUnchangedEntities(previous = [], next = []) {
  const previousById = new Map(previous.map((entry) => [entry.id, entry]));
  return next.map((entry) => {
    const stable = previousById.get(entry.id);
    if (!stable) return entry;
    return entityKey(stable) === entityKey(entry)
      ? stable
      : entry;
  });
}

export function semanticChangeSummary(previous, next) {
  const summarize = (before = [], after = []) => {
    const beforeById = new Map(before.map((entry) => [entry.id, entry]));
    const afterById = new Map(after.map((entry) => [entry.id, entry]));
    const added = [...afterById.keys()].filter((id) => !beforeById.has(id));
    const removed = [...beforeById.keys()].filter((id) => !afterById.has(id));
    const modified = [...afterById.keys()].filter((id) => (
      beforeById.has(id)
      && entityKey(beforeById.get(id)) !== entityKey(afterById.get(id))
    ));
    return { added: added.length, modified: modified.length, removed: removed.length };
  };
  return {
    versionChanged: previous?.gameVersion !== next.gameVersion,
    trades: summarize(previous?.trades, next.trades),
    items: summarize(previous?.items, next.items),
  };
}
