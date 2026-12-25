import { readFile } from "node:fs/promises";
import { fetchJson, sha256 } from "./http.mjs";
import { readQuantity } from "./normalize.mjs";
import { resolveEntityLocalization, retainVerifiedName } from "./localization.mjs";
import { localizeLocationText } from "./location-localization.mjs";
import { terminalLabel } from "./official-location-source.mjs";
import { acceptableLive } from "./version.mjs";
import { rejectedImage } from "./image-refresh.mjs";

const API_ROOT = "https://api.star-citizen.wiki/api";

function slug(value) {
  return String(value ?? "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || sha256(String(value)).slice(0, 12);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

export function stableLocationSummary(values, limit = 8) {
  const all = unique(values.map((value) => localizeLocationText(value)))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  return { locations: all.slice(0, limit), total: all.length };
}

export function stableMediaUrl(value) {
  if (!value) return value;
  try {
    const url = new URL(value);
    if (url.hostname === "media.starcitizen.tools") {
      url.search = "";
      url.hash = "";
    }
    return url.href;
  } catch {
    return value;
  }
}

function cleanPublicDescription(value) {
  const text = String(value ?? "")
    .replace(/<\/?[A-Z][A-Z0-9_]*>/g, "")
    .replace(/\s+\n/g, "\n")
    .trim();
  return text && /[\u3400-\u9fff]/.test(text) ? text : null;
}

export function apiLookupCandidates(entry) {
  const english = String(entry?.name?.en || "").trim();
  return unique([entry?.id, slug(english)]);
}

export function baseVehicleLookupCandidates(entry, record) {
  const english = String(record?.name || entry?.name?.en || "").trim();
  const baseName = english
    .replace(/\s+Wikelo\b.*$/i, "")
    .replace(/\s+(?:War|Work|Sneak|Speedy|Savior)\s+Special$/i, "")
    .trim();
  const baseId = String(entry?.id || "").replace(/_collector(?:_[a-z0-9]+)*$/i, "");
  const words = baseName.split(/\s+/);
  return unique([
    baseId && baseId !== entry?.id ? baseId : null,
    baseId && baseId !== entry?.id ? slug(baseId) : null,
    baseName && baseName !== english ? slug(baseName) : null,
    baseName && baseName !== english && words.length > 2 ? slug(words.slice(1).join(" ")) : null,
  ]);
}

export function baseItemLookupCandidates(entry, record) {
  const english = String(record?.name || entry?.name?.en || "").trim();
  const baseName = english
    .replace(/\s+[“\"][^”\"]+[”\"]\s+/g, " ")
    .replace(/\bAscension\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const baseId = String(entry?.id || "")
    .replace(/_iae\d{4}(?:_\d+)*$/i, "")
    .replace(/_collector\d+(?:_\d+)*$/i, "");
  return unique([
    baseId && baseId !== entry?.id ? baseId : null,
    baseId && baseId !== entry?.id ? slug(baseId) : null,
    baseName && baseName !== english ? slug(baseName) : null,
  ]);
}

// Resource trades and their Wiki cargo containers have distinct classes.
// Reviewed against the stable item web URLs and full names. Never used for images.
const resourceIds = new Map(Object.entries({
  Savrilium: "fae442fb-a321-4def-b27e-f6a7425ba317",
  Tungsten: "71ee8b89-5a81-40c4-89db-03fdd9c5da5f",
  Quantainium: "b83976c6-9580-4179-a3b7-54ac2f8bea23",
  Copper: "9e6a15af-b35f-4387-9598-f1a020455a03",
  Corundum: "0cbe992e-013a-48ba-b219-0c10c0478ff9",
  harvestable_ore_1h_saldyniumore: "af0b43f4-53fb-44e3-be4a-7695857810e3",
  harvestable_mineral_1h_sadaryx: "21ff77df-951a-42a8-a9d9-d80c4f845f68",
  harvestable_mineral_1h_carinitepure: "e8bb7b47-b62b-4a8f-99d6-7f65f3290b93",
  harvestable_mineral_1h_carinite: "2c5e97e1-a83a-4333-8846-dcfafc456d39",
  harvestable_ore_1h_jacliumore: "27b445e2-3f34-4796-8730-aadf6f019f6c",
}));

export function verifiedRecord(entry, record, live) {
  if (!record?.uuid || !acceptableLive(record.version, live)) return false;
  return [record.class_name, record.uuid].some(value => value?.toLowerCase() === entry.id.toLowerCase())
    || (resourceIds.get(entry.id) === record.uuid && entry.name.en === record.name);
}

function reportLookup(entry, error) {
  if (!/Cached not-found|: 404\b/.test(String(error))) console.warn("Supplement lookup:", entry.id, String(error));
}

async function apiRecord(entry, cacheDir, live) {
  let vehicleId;
  for (const candidate of apiLookupCandidates(entry)) {
    const encoded = encodeURIComponent(candidate);
    for (const resource of ["items", "vehicles"]) {
      try {
        const result = await fetchJson(`${API_ROOT}/${resource}/${encoded}?locale=zh_CN`, {
          cacheDir,
          timeoutMs: 20_000,
          preferCache: true, allowStaleCache: false,
          cacheMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
        });
        if (result.data?.data?.uuid) {
          if (!verifiedRecord(entry, result.data.data, live) || (vehicleId && vehicleId !== result.data.data.uuid)) {
            reportLookup(entry, "unverified identity or LIVE version");
            continue;
          }
          // Generic item responses identify vehicles but omit their shops.
          // Resolve the same identifier through the vehicle resource instead.
          if (resource === "items" && result.data.data.is_vehicle === true) {
            vehicleId = result.data.data.uuid;
            continue;
          }
          return { ...result.data.data, apiResource: resource, fromCache: result.fromCache, lookupKey: candidate };
        }
      } catch (error) {
        reportLookup(entry, error);
        // Try the next public identifier or resource type.
      }
    }
  }
  return null;
}

async function commodityRecord(entry, cacheDir, live) {
  for (const candidate of apiLookupCandidates(entry)) {
    try {
      const result = await fetchJson(`${API_ROOT}/commodities/${encodeURIComponent(candidate)}?locale=zh_CN`, {
        cacheDir,
        timeoutMs: 20_000,
        preferCache: true, allowStaleCache: false,
        cacheMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
      });
      if (verifiedRecord(entry, result.data?.data, live)) return result.data.data;
    } catch (error) {
      reportLookup(entry, error);
      // Not every trade item is a commodity.
    }
  }
  return null;
}

async function craftingFrom(record, cacheDir, localization, live) {
  const blueprintLink = Array.isArray(record?.blueprint) ? record.blueprint[0]?.link : null;
  if (!blueprintLink) return null;
  const blueprintId = record.blueprint[0].uuid;
  if (!blueprintId || blueprintLink !== `${API_ROOT}/blueprints/${blueprintId}`) return null;
  try {
    const result = await fetchJson(`${blueprintLink}?locale=zh_CN`, {
      cacheDir,
      timeoutMs: 20_000,
      preferCache: true, allowStaleCache: false,
      cacheMaxAgeMs: 7 * 24 * 60 * 60 * 1000,
    });
    const blueprint = result.data?.data;
    if (blueprint?.uuid !== blueprintId || blueprint.output_item_uuid !== record.uuid ||
        !acceptableLive(blueprint.game_version, live) || !Array.isArray(blueprint.ingredients) || !blueprint.ingredients.length) {
      throw new Error("Invalid blueprint identity, LIVE or material count");
    }
    return {
      sourceUrl: blueprint.web_url || record.web_url || null,
      gameVersion: blueprint.game_version || record.version || null,
      craftTimeSeconds: Number.isFinite(blueprint.craft_time_seconds) ? blueprint.craft_time_seconds : null,
      ingredients: blueprint.ingredients.map((ingredient) => {
        const id = ingredient.item_uuid || ingredient.resource_type_uuid || ingredient.name;
        const byId = resolveEntityLocalization(localization, id, ingredient.name);
        const localizedName = byId.localizationSource === "english_fallback"
          ? resolveEntityLocalization(localization, ingredient.name, ingredient.name)
          : byId;
        return {
          id,
          name: localizedName,
          quantity: readQuantity(ingredient.quantity_scu ?? ingredient.quantity, ingredient.quantity_scu != null),
          unit: ingredient.quantity_scu !== null && ingredient.quantity_scu !== undefined ? "SCU" : "x",
          sourceUrl: ingredient.web_url || null,
        };
      }),
      unlocks: (blueprint.unlocking_missions || []).map((mission) => ({
        title: mission.title,
        sourceUrl: mission.web_url || null,
      })),
    };
  } catch (error) {
    reportLookup({ id: blueprintId }, error);
    return null;
  }
}

function acquisitionFrom(record, commodity, rewardTrades, crafting, overrides = []) {
  const rewardCount = new Set(rewardTrades.map(relation => relation.tradeId)).size;
  const methods = overrides.filter(method => method.type !== "barter" || rewardCount)
    .map(method => method.type === "barter"
      ? { ...method, location: `可从 ${rewardCount} 笔兑换合同获得，${method.location}` } : method);
  const purchases = record?.uex_prices?.purchase || [];
  if (purchases.length) {
    const { locations, total } = stableLocationSummary(purchases.map(terminalLabel));
    const prices = purchases.map((shop) => shop.price_buy).filter(Number.isFinite);
    const first = purchases[0];
    methods.push({
      type: "purchase",
      label: "商店购买",
      location: locations.length ? `可购买地点：${locations.join("、")}${total > locations.length ? ` 等 ${total} 处` : ""}` : "游戏内商店终端",
      price: prices.length && new Set(prices).size === 1 ? prices[0] : null,
      currency: "aUEC",
      sourceUrl: first?.uex_link || record?.web_url || null,
      sourceUpdatedAt: first?.date_updated || null,
    });
  }
  if (record?.is_craftable && !methods.some((method) => method.type === "craft")) {
    methods.push({ type: "craft", label: "使用蓝图制作", location: crafting ? "完整配方见下方“制作配方”" : "完整配方暂无", price: null, currency: null, sourceUrl: crafting?.sourceUrl || record.web_url || null, sourceUpdatedAt: record.updated_at || null });
  }
  if (commodity && !methods.some((method) => method.type === "mine" || method.type === "harvest")) {
    const { locations, total } = stableLocationSummary((commodity.locations || []).map((location) => {
      const parent = location.parent_name ? `${location.parent_name} · ` : "";
      return `${parent}${location.display_name || location.name}`;
    }));
    const harvesting = commodity.kind === "harvestable";
    methods.push({
      type: harvesting ? "harvest" : "mine",
      label: harvesting ? "现场采集" : "采矿获取",
      location: locations.length
        ? `已确认地点：${locations.join("、")}${total > locations.length ? ` 等 ${total} 处` : ""}`
        : "可通过采集获得，但当前版本没有已确认的固定矿点",
      price: null,
      currency: null,
      sourceUrl: commodity.web_url || null,
      sourceUpdatedAt: null,
    });
  }
  if (rewardTrades.length && !methods.some((method) => method.type === "wikelo" || method.type === "barter")) {
    methods.push({ type: "wikelo", label: "完成维科洛合同", location: `可从 ${rewardCount} 笔交易获得，具体交易见下方`, price: null, currency: null, sourceUrl: "https://starcitizen.tools/Wikelo", sourceUpdatedAt: null });
  }
  if (record?.is_lootable && !methods.length) {
    methods.push({ type: "loot", label: "随机战利品", location: "可从战利品箱或敌人身上获得，但没有已确认的固定掉落点", price: null, currency: null, sourceUrl: record.web_url || null, sourceUpdatedAt: record.updated_at || null });
  }
  if (!methods.length) methods.push({ type: "unknown", label: "获取方式暂无", location: "具体获取路径暂无", price: null, currency: null, sourceUrl: record?.web_url || null, sourceUpdatedAt: record?.updated_at || null });
  return methods.map((method) => ({
    ...method,
    label: localizeLocationText(method.label),
    location: localizeLocationText(method.location),
  }));
}

export async function buildItemIndex({ trades, localization, cacheDir, wikiImages, wikiItemImages = { items: [] }, acquisitionOverrides = {}, previousItems = [], imageRejections = [] }) {
  const live = trades[0]?.gameVersion;
  const byId = new Map();
  for (const trade of trades) {
    for (const [role, items] of [["requirement", trade.requirements], ["reward", trade.rewards]]) {
      for (const item of items) {
        const current = byId.get(item.id) || { id: item.id, name: item.name, category: item.category, requiredBy: [], rewardedBy: [] };
        const relation = { tradeId: trade.id, tradeName: trade.name, quantity: item.quantity, unit: item.unit };
        if (role === "requirement") current.requiredBy.push(relation);
        else current.rewardedBy.push(relation);
        byId.set(item.id, current);
      }
    }
  }

  const wikiImageByTitle = new Map((wikiImages.items || []).map((entry) => [entry.title.toLowerCase(), entry]));
  const wikiItemImageById = new Map((wikiItemImages.items || []).map((entry) => [entry.id, entry]));
  const previousById = new Map(previousItems.map(item => [item.id, item]));
  const entries = [...byId.values()];
  const results = [];
  for (let offset = 0; offset < entries.length; offset += 8) {
    const chunk = entries.slice(offset, offset + 8);
    const enriched = await Promise.all(chunk.map(async (entry) => {
      const record = entry.id.startsWith("bp_reward_") ? null : await apiRecord(entry, cacheDir, live);
      const hasBuiltInRoute = Boolean(record?.uex_prices?.purchase?.length || record?.is_lootable || record?.is_craftable || entry.rewardedBy.length || acquisitionOverrides[entry.id]?.acquisition?.length);
      const commodity = entry.requiredBy.length && !hasBuiltInRoute ? await commodityRecord(entry, cacheDir, live) : null;
      const crafting = await craftingFrom(record, cacheDir, localization, live);
      const priorIngredients = previousById.get(entry.id)?.crafting?.ingredients;
      for (const ingredient of crafting?.ingredients ?? []) {
        retainVerifiedName(ingredient, priorIngredients?.find(old => old.id === ingredient.id));
      }
      const rewardTradeImage = entry.rewardedBy.map((relation) => wikiImageByTitle.get(relation.tradeName.en.toLowerCase()))
        .find(image => image?.itemIds?.includes(entry.id));
      const pinnedItemImage = wikiItemImageById.get(entry.id);
      const previousImage = previousById.get(entry.id);
      const selectedImage = [
        previousImage?.imagePath && previousImage.imageKind === "ai_redraw" ? { localPath: previousImage.imagePath, sourceUrl: previousImage.imageSourceUrl, kind: "ai_redraw" } : null,
        pinnedItemImage?.localPath ? { localPath: pinnedItemImage.localPath, sourceUrl: pinnedItemImage.pageUrl || pinnedItemImage.imageUrl, kind: pinnedItemImage.imageKind || "exact" } : null,
        rewardTradeImage?.localPath ? { localPath: rewardTradeImage.localPath, sourceUrl: rewardTradeImage.imageUrl } : null,
        previousImage?.imagePath ? { localPath: previousImage.imagePath, sourceUrl: previousImage.imageSourceUrl, kind: previousImage.imageKind } : null,
      ].find(image => image && (image.kind === "ai_redraw" || !rejectedImage(entry, image, imageRejections)));
      // Automated downloads run after LIVE facts have passed their gates, in
      // the bounded exact-identity image phase. Never replace verified assets
      // because an API URL/thumbnail changed, or silently substitute a variant.
      const selectedImageKind = selectedImage?.kind || "exact";
      const itemOverride = acquisitionOverrides[entry.id] || {};
      let imagePath = null;
      let imageSourceUrl = null;
      if (selectedImage?.localPath) {
        imagePath = selectedImage.localPath;
        imageSourceUrl = selectedImage.sourceUrl;
      }
      const imageKind = imagePath ? selectedImageKind : "none";
      return {
        id: entry.id,
        name: entry.name,
        category: record?.type_label || record?.type || entry.category,
        descriptionZh: cleanPublicDescription(itemOverride.descriptionZh || record?.description),
        imagePath,
        imageSourceUrl,
        imageKind,
        sourceUrl: record?.web_url || null,
        sourceUpdatedAt: record?.updated_at || null,
        sourceGameVersion: record?.version || null,
        isLootable: Boolean(record?.is_lootable),
        isCraftable: Boolean(record?.is_craftable),
        acquisition: acquisitionFrom(record, commodity, entry.rewardedBy, crafting, itemOverride.acquisition || []),
        crafting,
        requiredBy: entry.requiredBy,
        rewardedBy: entry.rewardedBy,
      };
    }));
    results.push(...enriched);
    if ((offset + chunk.length) % 32 === 0 || offset + chunk.length === entries.length) {
      console.log(`Enriched ${offset + chunk.length}/${entries.length} item records…`);
    }
  }
  return results.sort((a, b) => a.name.en.localeCompare(b.name.en));
}

export async function loadWikiImages(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}
