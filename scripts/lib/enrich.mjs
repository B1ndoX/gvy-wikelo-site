import { readFile } from "node:fs/promises";
import { fetchJson, sha256 } from "./http.mjs";
import { readQuantity } from "./normalize.mjs";
import { resolveEntityLocalization, retainVerifiedName } from "./localization.mjs";
import { localizeLocationText } from "./location-localization.mjs";
import { terminalLabel } from "./official-location-source.mjs";
import { acceptableLive, sameLive } from "./version.mjs";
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
  const all = unique(values.map((value) => localizeLocationText(value)?.trim()))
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

function requestOptions(cacheDir, fresh) {
  return { cacheDir, preferCache: !fresh, allowStaleCache: false, timeoutMs: fresh ? 8_000 : 20_000,
    ...(fresh && { retries: 1 }) };
}

async function apiRecord(entry, cacheDir, live, fresh) {
  let vehicleId;
  for (const candidate of apiLookupCandidates(entry)) {
    const encoded = encodeURIComponent(candidate);
    for (const resource of ["items", "vehicles"]) {
      try {
        const result = await fetchJson(`${API_ROOT}/${resource}/${encoded}?locale=zh_CN`, requestOptions(cacheDir, fresh));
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

async function commodityRecord(entry, cacheDir, live, fresh) {
  for (const candidate of apiLookupCandidates(entry)) {
    try {
      const result = await fetchJson(`${API_ROOT}/commodities/${encodeURIComponent(candidate)}?locale=zh_CN`, requestOptions(cacheDir, fresh));
      if (verifiedRecord(entry, result.data?.data, live)) return result.data.data;
    } catch (error) {
      reportLookup(entry, error);
      // Not every trade item is a commodity.
    }
  }
  return null;
}

function ingredientAmount(row) {
  const scu = row.quantity_scu != null;
  if (scu === (row.quantity != null)) throw new Error("Missing or ambiguous blueprint unit");
  return { quantity: readQuantity(scu ? row.quantity_scu : row.quantity, scu), unit: scu ? "SCU" : "x" };
}

// The summary merges repeated slots (e.g. 0.04 + 0.02 SCU of iron).
// A single-choice slot lists *all* its alternatives in that same summary.
function craftingIngredients(blueprint, localization, previous) {
  const groups = blueprint.requirement_groups;
  const slots = new Map();
  if (groups !== undefined) {
    if (!Array.isArray(groups) || !groups.length) throw new Error("Invalid blueprint groups");
    const choices = new Set();
    let count = 0;
    for (const { children, required_count, key } of groups) {
      if (!Array.isArray(children) || !children.length || (required_count !== 1 && required_count !== children.length)) {
        throw new Error("Unsupported blueprint group");
      }
      const isChoice = required_count === 1 && children.length > 1;
      const choiceGroup = isChoice ? key?.trim() : null;
      if (isChoice) {
        if (!choiceGroup || choices.has(choiceGroup)) throw new Error("Ambiguous blueprint choice");
        choices.add(choiceGroup);
      }
      for (const child of children) {
        const { quantity, unit } = ingredientAmount(child);
        if (child.min_quality == null && previous?.ingredients?.some(i => i.id === child.uuid && i.minQuality)) {
          throw new Error("Missing verified blueprint quality");
        }
        const minQuality = child.min_quality ?? 0;
        const prior = slots.get(child.uuid);
        if (!child.uuid || !Number.isFinite(minQuality) || minQuality < 0 ||
            (prior && (choiceGroup || prior.choiceGroup || prior.unit !== unit || prior.minQuality !== minQuality))) {
          throw new Error("Invalid or ambiguous blueprint slot");
        }
        slots.set(child.uuid, { quantity: (prior?.quantity ?? 0) + quantity, unit, minQuality, choiceGroup });
        count++;
      }
    }
    if (blueprint.ingredient_count != null && blueprint.ingredient_count !== count) throw new Error("Incomplete blueprint slots");
  } else if (previous?.ingredients?.some(i => i.choiceGroup || i.minQuality)) {
    throw new Error("Missing verified blueprint groups");
  }

  const ingredients = blueprint.ingredients.map(row => {
    const id = row.item_uuid || row.resource_type_uuid;
    if (!id || (row.item_uuid && row.resource_type_uuid) || !row.name?.trim()) throw new Error("Invalid blueprint ingredient");
    const { quantity, unit } = ingredientAmount(row);
    const slot = slots.get(id);
    const tolerance = unit === "SCU" ? Math.min(1e-10, Number.EPSILON * quantity * 4) : 0;
    if (groups && (!slot || slot.unit !== unit || Math.abs(slot.quantity - quantity) > tolerance)) {
      throw new Error("Blueprint ingredient does not match slots");
    }
    slots.delete(id);
    const byId = resolveEntityLocalization(localization, id, row.name);
    return {
      id, name: byId.localizationSource === "english_fallback" ? resolveEntityLocalization(localization, row.name, row.name) : byId,
      quantity, unit,
      ...(slot?.minQuality > 0 && { minQuality: slot.minQuality }),
      ...(slot?.choiceGroup && { choiceGroup: slot.choiceGroup }),
      sourceUrl: row.web_url || null,
    };
  });
  if (slots.size) throw new Error("Incomplete blueprint ingredients");
  return ingredients;
}

async function craftingFrom(record, cacheDir, localization, live, fresh, previous) {
  const blueprintLink = Array.isArray(record?.blueprint) ? record.blueprint[0]?.link : null;
  if (!blueprintLink) return null;
  const blueprintId = record.blueprint[0].uuid;
  if (!/^[a-z0-9-]+$/i.test(blueprintId ?? "") || blueprintLink !== `${API_ROOT}/blueprints/${blueprintId}`) return null;
  try {
    const result = await fetchJson(`${blueprintLink}?locale=zh_CN`, requestOptions(cacheDir, fresh));
    const blueprint = result.data?.data;
    if (blueprint?.uuid !== blueprintId || blueprint.output_item_uuid !== record.uuid ||
        !sameLive(blueprint.game_version, record.version) ||
        (blueprint.output_class && blueprint.output_class.toLowerCase() !== record.class_name?.toLowerCase()) ||
        !acceptableLive(blueprint.game_version, live) || !Array.isArray(blueprint.ingredients) || !blueprint.ingredients.length) {
      throw new Error("Invalid blueprint identity, LIVE or material count");
    }
    const missions = blueprint.unlocking_missions;
    if (!Array.isArray(missions) || blueprint.unlocking_missions_count !== missions.length ||
        missions.some(m => !m.title?.trim() || !/^https:\/\/api\.star-citizen\.wiki\/missions\/[\da-f-]+$/i.test(m.web_url)) ||
        new Set(missions.map(m => m.web_url)).size !== missions.length) {
      throw new Error("Incomplete blueprint unlocks");
    }
    const hasUuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(blueprintId);
    if (previous?.blueprintId && !hasUuid) throw new Error("Missing verified blueprint UUID");
    return {
      ...(hasUuid && { blueprintId }),
      sourceUrl: blueprint.web_url || record.web_url || null,
      gameVersion: blueprint.game_version || record.version || null,
      craftTimeSeconds: Number.isFinite(blueprint.craft_time_seconds) ? blueprint.craft_time_seconds : null,
      ingredients: craftingIngredients(blueprint, localization, previous),
      unlocks: missions.map((mission) => ({
        title: mission.title,
        sourceUrl: mission.web_url || null,
      })),
    };
  } catch (error) {
    reportLookup({ id: blueprintId }, error);
    return null;
  }
}

function acquisitionFrom(record, commodity, rewardTrades, crafting, overrides = [], previous) {
  const rewardCount = new Set(rewardTrades.map(relation => relation.tradeId)).size;
  const methods = overrides.filter(method => method.type !== "barter" || rewardCount)
    .map(method => method.type === "barter"
      ? { ...method, location: `可从 ${rewardCount} 笔兑换合同获得，${method.location}` } : method);
  const purchases = record?.uex_prices?.purchase || [];
  if (purchases.length) {
    const { locations, total } = stableLocationSummary(purchases.map(terminalLabel));
    const prices = purchases.map((shop) => shop.price_buy).filter(Number.isFinite);
    // Some shops return distinct terminal URLs. Keep an existing valid
    // citation, otherwise choose deterministically with its matching date.
    const priorUrl = previous?.acquisition?.find(method => method.type === "purchase")?.sourceUrl;
    const cited = purchases.filter(shop => shop.uex_link);
    const first = cited.find(shop => shop.uex_link === priorUrl)
      ?? cited.sort((a, b) => a.uex_link.localeCompare(b.uex_link, "en"))[0];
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

export async function buildItemIndex({ trades, localization, cacheDir, wikiImages, wikiItemImages = { items: [] }, acquisitionOverrides = {}, previousItems = [], imageRejections = [], onlyIds, verifiedUnlocks }) {
  const live = trades[0]?.gameVersion;
  const byId = new Map();
  for (const trade of trades) {
    for (const [role, items] of [["requirement", trade.requirements], ["reward", trade.rewards]]) {
      for (const item of items) {
        if (onlyIds && !onlyIds.has(item.id)) continue;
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
  // Keep time for validation and the guarded push; a partial full index
  // must never become a publishable candidate.
  const fullBudget = !onlyIds && AbortSignal.timeout(12 * 60_000);
  for (let offset = 0; offset < entries.length; offset += 8) {
    if (fullBudget?.aborted) throw new Error("Full item review exceeded budget; retaining stable data");
    const chunk = entries.slice(offset, offset + 8);
    const enriched = await Promise.all(chunk.map(async (entry) => {
      const fresh = Boolean(onlyIds);
      const record = entry.id.startsWith("bp_reward_") ? null : await apiRecord(entry, cacheDir, live, fresh);
      const hasBuiltInRoute = Boolean(record?.uex_prices?.purchase?.length || record?.is_lootable || record?.is_craftable || entry.rewardedBy.length || acquisitionOverrides[entry.id]?.acquisition?.length);
      const commodity = entry.requiredBy.length && !hasBuiltInRoute ? await commodityRecord(entry, cacheDir, live, fresh) : null;
      const priorCrafting = previousById.get(entry.id)?.crafting;
      const crafting = await craftingFrom(record, cacheDir, localization, live, fresh, priorCrafting);
      if (crafting && sameLive(crafting.gameVersion, live)) verifiedUnlocks?.add(entry.id);
      const priorIngredients = priorCrafting?.ingredients;
      for (const ingredient of crafting?.ingredients ?? []) {
        retainVerifiedName(ingredient, priorIngredients?.find(old => old.id === ingredient.id));
      }
      const rewardTradeImage = entry.rewardedBy.map((relation) => wikiImageByTitle.get(relation.tradeName.en.toLowerCase()))
        .find(image => image?.itemIds?.includes(entry.id));
      const pinnedItemImage = wikiItemImageById.get(entry.id);
      const previousImage = previousById.get(entry.id);
      const selectedImage = [
        previousImage?.imagePath && previousImage.imageKind === "ai_redraw" ? { localPath: previousImage.imagePath, sourceUrl: previousImage.imageSourceUrl, kind: "ai_redraw" } : null,
        pinnedItemImage?.localPath ? { localPath: pinnedItemImage.localPath, sourceUrl: pinnedItemImage.pageUrl || pinnedItemImage.imageUrl, url: pinnedItemImage.imageUrl, kind: pinnedItemImage.imageKind || "exact" } : null,
        rewardTradeImage?.localPath ? { localPath: rewardTradeImage.localPath, sourceUrl: rewardTradeImage.imageUrl } : null,
        previousImage?.imagePath && previousImage.imagePath !== pinnedItemImage?.localPath
          ? { localPath: previousImage.imagePath, sourceUrl: previousImage.imageSourceUrl, kind: previousImage.imageKind } : null,
      ].find(image => image && (image.kind === "ai_redraw" || !rejectedImage(entry, image, imageRejections)));
      // Automated downloads run after LIVE facts have passed their gates, in
      // the bounded exact-identity image phase. Never replace verified assets
      // because an API URL/thumbnail changed, or silently substitute a variant.
      const selectedImageKind = selectedImage?.kind || "exact";
      const itemOverride = acquisitionOverrides[entry.id] || {};
      const previous = previousById.get(entry.id);
      // Vehicle endpoints sometimes drop translated optional fields. Retain
      // only for the same verified identity, unchanged name and canonical URL.
      const sameVehicle = entry.category === "vehicle" && record?.apiResource === "vehicles"
        && record.web_url?.startsWith("https://api.star-citizen.wiki/vehicles/")
        && previous?.sourceUrl === record.web_url && previous.name.en === entry.name.en;
      let descriptionZh = cleanPublicDescription(itemOverride.descriptionZh || record?.description);
      if (!descriptionZh && sameVehicle && previous.descriptionZh) {
        console.warn("Retaining verified vehicle description:", entry.id);
        descriptionZh = previous.descriptionZh;
      }
      let imagePath = null;
      let imageSourceUrl = null;
      if (selectedImage?.localPath) {
        imagePath = selectedImage.localPath;
        imageSourceUrl = selectedImage.sourceUrl;
      }
      const imageKind = imagePath ? selectedImageKind : "none";
      const acquisition = acquisitionFrom(record, commodity, entry.rewardedBy, crafting, itemOverride.acquisition || [], previous);
      return {
        id: entry.id,
        name: entry.name,
        category: record?.type_label || record?.type || (sameVehicle && previous.category) || entry.category,
        descriptionZh,
        imagePath,
        imageSourceUrl,
        imageKind,
        sourceUrl: record?.web_url || null,
        sourceUpdatedAt: record?.updated_at || null,
        sourceGameVersion: record?.version || null,
        isLootable: Boolean(record?.is_lootable),
        isCraftable: Boolean(record?.is_craftable),
        ...(acquisition.some(method => method.type === "mission") && record?.uuid && { missionItemId: record.uuid }),
        acquisition,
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
