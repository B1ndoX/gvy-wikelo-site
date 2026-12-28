import { readFile, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import { sha256 } from "./http.mjs";

const execute = promisify(execFile);
const NAS_SOURCE = "/volume1/docker/starcitizen-shared-input/localization/data/localization/chinese_(simplified)/global.ini";

export async function loadNasOfficialLocalization() {
  const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "nas"];
  const { stdout } = await execute("ssh", [...args, `cat '${NAS_SOURCE}'`], { encoding: "buffer", timeout: 45000, maxBuffer: 32 * 1024 * 1024 });
  const { stdout: verification } = await execute("ssh", [...args, `sha256sum '${NAS_SOURCE}'; stat -c %Y '${NAS_SOURCE}'`], { timeout: 15000 });
  const lines = verification.trim().split("\n");
  const sourceSha256 = sha256(stdout);
  if (lines[0].split(/\s+/)[0] !== sourceSha256) throw new Error("NAS localization changed during read; retry refresh");
  return { entries: parseOfficialLocalizationText(stdout.toString("utf8")), metadata: {
    sourcePath: `nas:${NAS_SOURCE}`, sourceSha256,
    sourceUpdatedAt: new Date(Number(lines.at(-1)) * 1000).toISOString(), usingDerivedSnapshot: false,
  } };
}

export function verifySyncedLocalization(manifest, compressed, commit) {
  if (manifest.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(manifest.sha256 || "") || !Number.isSafeInteger(manifest.byteLength) || manifest.byteLength < 1 || manifest.byteLength > 32 * 1024 * 1024 || manifest.versionPrecision !== "major-minor-only") throw new Error("Invalid NAS localization manifest");
  const bytes = gunzipSync(compressed, { maxOutputLength: 32 * 1024 * 1024 });
  if (bytes.length !== manifest.byteLength || sha256(bytes) !== manifest.sha256) throw new Error("NAS localization SHA256/length mismatch");
  const entries = parseOfficialLocalizationText(bytes.toString("utf8"));
  if (entries.get("frontend_pu_version")?.value !== manifest.versionLabel) throw new Error("NAS localization versionLabel mismatch");
  if (!manifest.sourcePath || !Number.isFinite(Date.parse(manifest.sourceUpdatedAt))) throw new Error("NAS localization provenance missing");
  return { entries, metadata: { sourcePath: `nas:${manifest.sourcePath}`, sourceSha256: manifest.sha256, sourceUpdatedAt: manifest.sourceUpdatedAt, sourceCommit: commit, usingDerivedSnapshot: false } };
}

export async function readSyncedLocalizationManifest(pinnedCommit, run = execute, wait = delay) {
  if (pinnedCommit && !/^[a-f0-9]{40}$/.test(pinnedCommit)) throw new Error("Invalid localization commit");
  const branch = "refs/remotes/origin/nas-localization";
  const ref = pinnedCommit || branch;
  // The manifest stage always refreshes the branch. Further stages may reuse
  // only the exact commit from that stage, never a mutable FETCH_HEAD.
  const available = pinnedCommit && await run("git", ["cat-file", "-e", pinnedCommit + "^{commit}"])
    .then(() => true, () => false);
  if (!available) {
    for (let attempt = 1; ; attempt++) {
      try {
        const shallow = process.env.GITHUB_ACTIONS === "true" ? ["--depth=1"] : [];
        await run("git", ["fetch", "--no-tags", ...shallow, "origin", pinnedCommit || "+refs/heads/nas-localization:" + branch], { timeout: 45000 });
        break;
      } catch (error) {
        const transient = error.killed || /SSL_ERROR_SYSCALL|connection (reset|timed out)|could not resolve host|temporary failure|unexpected disconnect|early EOF|returned error: (429|5\d\d)/i.test(error.stderr || error.message);
        if (!transient || attempt >= 3) throw error;
        console.warn("Transient localization input fetch failure; retrying", attempt);
        await wait(1000 * attempt);
      }
    }
  }
  const { stdout } = await run("git", ["rev-parse", "--verify", ref + "^{commit}"]);
  const commit = stdout.trim();
  if (!/^[a-f0-9]{40}$/.test(commit) || (pinnedCommit && pinnedCommit !== commit)) throw new Error("Localization commit mismatch");
  const { stdout: json } = await run("git", ["show", `${commit}:source.json`], { timeout: 15000, maxBuffer: 1024 * 1024 });
  const manifest = JSON.parse(json);
  if (manifest.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(manifest.sha256 || "")) throw new Error("Invalid NAS source manifest");
  return { commit, manifest };
}

export async function loadRefreshLocalization() {
  if (process.env.GITHUB_ACTIONS === "true") {
    const { commit, manifest } = await readSyncedLocalizationManifest(process.env.GVY_LOCALIZATION_COMMIT);
    const { stdout } = await execute("git", ["show", `${commit}:global.ini.gz`], { encoding: "buffer", timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
    console.log(`Localization: NAS-synchronized input commit ${commit}; verifying exact bytes, no stale fallback.`);
    return verifySyncedLocalization(manifest, stdout, commit);
  }
  // A local NAS failure is an error, never a silent fallback to Documents/data.
  return loadNasOfficialLocalization();
}

const CJK_RE = /[\u3400-\u9fff]/;
export const OFFICIAL_KEY_ALIASES = {
  // Reviewed stable identities use explicit VehicleName keys rather than
  // depending on optional English suffixes in an approved Chinese package.
  misc_fortune_collector_industrial: "TheCollector_ShipMod_MISC_Fortune_VehicleName",
  mrai_guardian_qi_collector_indust: "TheCollector_ShipMod_MRAI_GuardianQI_VehicleName",
  mrai_pulse_collector_civ: "TheCollector_ShipMod_MRAI_Pulse_VehicleName",
  rsi_ursa_medivac_stealth: "TheCollector_ShipMod_URSA_Medivac_VehicleName",
  xian_nox_collector_mod: "TheCollector_ShipMod_XIAN_Nox_VehicleName",
  anvl_hornet_f7_mk2_collector_mod: "TheCollector_ShipMod_F7_Hornet_VehicleName",
  argo_atls_geo_collector_grad01: "TheCollector_Mod_ATLS_Geo_Grad1_Name",
  argo_atls_geo_collector_grad02: "TheCollector_Mod_ATLS_Geo_Grad2_Name",
  argo_atls_geo_collector_grad03: "TheCollector_Mod_ATLS_Geo_Grad3_Name",
  harvestable_armillaria: "harvestable_Armillaria",
  bp_reward_cds_combat_superheavy_backpack_01_03_01: "Blueprints",
  bp_reward_cds_combat_superheavy_suit_01_03_01: "Blueprints",
  bp_reward_cds_combat_superheavy_helmet_01_03_01: "Blueprints",
  carryable_1h_cy_banu_favour_wikelo: "TheCollector_Coin_Name",
  carryable_1h_cy_banu_favour_wikelo_special: "TheCollector_PolarisBit_Name",
  carryable_1h_cy_hadesian_fragment_1_large_pristine_a: "item_NameAlienAA_fragment_1_large_pristine_a",
  carryable_1h_cy_physical_currency_scrip_council_1: "item_name_Physical_Currency_Scrip_Council_1",
  carryable_1h_cy_physical_currency_scrip_merc_1: "item_name_Physical_Currency_Scrip_Merc_1",
  fps_consumable_harddrive_delving_hardened_asd_red: "ItemGathering_ASD_HardDrive_Name",
  carryable_1h_sq_pyro_serverblade_5: "item_name_ExecHangar_CompBoard_05",
  carryable_1h_cy_advocacy_badge: "item_NameCommon_AdvocacyBadge",
  carryable_1h_cy_medal_1_damaged_a: "item_NameMedal_1_damaged_a",
  carryable_1h_cy_medal_1_damaged_b: "item_NameMedal_1_damaged_b",
  carryable_1h_cy_medal_1_damaged_c: "item_NameMedal_1_damaged_c",
  carryable_1h_cy_medal_1_damaged_d: "item_NameMedal_1_damaged_d",
  carryable_1h_cy_medal_1_pristine_a: "item_NameMedal_1_pristine_a",
  carryable_1h_cy_medal_1_pristine_b: "item_NameMedal_1_pristine_b",
  carryable_1h_cy_medal_1_pristine_c: "item_NameMedal_1_pristine_c",
  carryable_1h_cy_medal_1_pristine_d: "item_NameMedal_1_pristine_d",
  carryable_1h_cy_medal_1_worn_a: "item_NameMedal_1_worn_a",
  carryable_1h_cy_medal_1_worn_b: "item_NameMedal_1_worn_b",
  carryable_1h_cy_medal_1_worn_c: "item_NameMedal_1_worn_c",
  carryable_1h_cy_medal_1_worn_d: "item_NameMedal_1_worn_d",
  carryable_tbo_asdreward_xtl1: "Hockrow_FacilityDelve_P3M1_Sample01_Name",
  carryable_tbo_asdreward_xtl2: "Hockrow_FacilityDelve_P3M1_Sample02_Name",
  carryable_tbo_asdreward_xtl3: "Hockrow_FacilityDelve_P3M1_Sample03_Name",
  carryable_tbo_asdreward_pwl1: "Hockrow_FacilityDelve_P3M1_Sample04_Name",
  carryable_tbo_asdreward_pwl2: "Hockrow_FacilityDelve_P3M1_Sample05_Name",
  carryable_tbo_asdreward_pwl3: "Hockrow_FacilityDelve_P3M1_Sample06_Name",
  carryable_tbo_asdreward_rgl1: "Hockrow_FacilityDelve_P3M1_Sample07_Name",
  carryable_tbo_asdreward_rgl2: "Hockrow_FacilityDelve_P3M1_Sample08_Name",
  carryable_tbo_asdreward_rgl3: "Hockrow_FacilityDelve_P3M1_Sample09_Name",
};

export const CONTRACT_KEY_ALIASES = {
  thecollector_combatclothing: "TheCollector_Recipes_Title_SuperHeavyCombat",
  thecollector_intro: "TheCollector_Intro_Title",
  thecollector_foodorder: "TheCollector_Lunch_Title",
  thecollector_favours_caranite: "TheCollector_Conversion_Favors_Title",
  thecollector_favours_councilscrip: "TheCollector_Conversion_Favors_Title",
  thecollector_favours_irradiatedpearls: "TheCollector_Conversion_Favors_Title",
  thecollector_favours_mercscrip: "TheCollector_Conversion_Favors_Title",
  thecollector_favours_polarisparts: "TheCollector_Conversion_SpecialFavors_Title",
  thecollector_vehicle_ground_nox: "TheCollector_Ships_Nox_Title",
  thecollector_vehicle_ground_pulse: "TheCollector_Ships_Pulse_Title",
  thecollector_vehicle_ground_ursa_medical: "TheCollector_Ships_Ursa_Title",
  thecollector_vehicle_large_anvil_asgard: "TheCollector_Ships_Anvil_Asgard_Title",
  thecollector_vehicle_large_connie_tau: "TheCollector_Ships_Constellation_Taurus_Title",
  thecollector_vehicle_large_crusader_a2: "TheCollector_Ships_Crusader_A2_Title",
  thecollector_vehicle_large_f8c_milt: "TheCollector_Ships_F8C_Milt_Title",
  thecollector_vehicle_large_f8c_stealth: "TheCollector_Ships_F8C_Stealth_Title",
  thecollector_vehicle_large_prowler_utility: "TheCollector_Ships_Prowler_Util_Title",
  thecollector_vehicle_large_starlancer_tac: "TheCollector_Ships_Starlancer_ATC_Title",
  thecollector_vehicle_large_starlancer_max: "TheCollector_Ships_Starlift_Max_Title",
  thecollector_vehicle_medium_f7_mk2: "TheCollector_Ships_F7_MK2_Title",
  thecollector_vehicle_medium_firebird: "TheCollector_Ships_Firebird_Title",
  thecollector_vehicle_medium_guardian: "TheCollector_Ships_Guardian_Title",
  thecollector_vehicle_medium_guardianmx: "TheCollector_Ships_GuardianMX_Title",
  thecollector_vehicle_medium_guardianqi: "TheCollector_Ships_GuardianQI_Title",
  thecollector_vehicle_medium_peregrine: "TheCollector_Ships_Peregrine_Title",
  thecollector_vehicle_medium_scorpius: "TheCollector_Ships_Scorpius_Title",
  thecollector_vehicle_medium_spirit_c1: "TheCollector_Ships_Spirit_C1_Title",
  thecollector_vehicle_medium_starfighter_inferno: "TheCollector_Ships_Starfighter_Inferno_Title",
  thecollector_vehicle_medium_starfighter_ion: "TheCollector_Ships_Starfighter_Ion_Title",
  thecollector_vehicle_medium_terrapin_medic: "TheCollector_Ships_Terrapin_Medic_Title",
  thecollector_vehicle_medium_zeuscl: "TheCollector_Ships_ZeusCL_Title",
  thecollector_vehicle_medium_zeuses: "TheCollector_Ships_ZeusES_Title",
  thecollector_vehicle_small_argo_raft: "TheCollector_Ships_ARGO_Raft_Title",
  thecollector_vehicle_small_drake_golem: "TheCollector_Ships_Drake_Golem_Title",
  thecollector_vehicle_small_fortune: "TheCollector_Ships_Fortune_Indus_Title",
  thecollector_vehicle_small_intrepid: "TheCollector_Ships_Intrepid_Title",
  thecollector_vehicle_small_kruger_wolf: "TheCollector_Ships_Kruger_Wolf_Title",
  thecollector_vehicle_small_kruger_wolf_unique: "TheCollector_Ships_Wolf_Unique_Title",
  thecollector_vehicle_small_misc_prospector: "TheCollector_Ships_MISC_Prospector_Title",
  thecollector_vehicle_small_rsi_meteor: "TheCollector_Ships_Meteor_Title",
  thecollector_vehicle_super_idris: "TheCollector_Ships_Idris_Title",
  thecolllector_vehicle_ground_atls_rednblue: "TheCollector_Mod_ATLS_Geo_Grad3_Name",
  thecolllector_vehicle_ground_atls_orangengrey: "TheCollector_Mod_ATLS_Geo_Grad2_Name",
  thecolllector_vehicle_ground_atls_whitengreen: "TheCollector_Mod_ATLS_Geo_Grad1_Name",
  thecollector_vehicle_drakeclipper: "TheCollector_Recipes_Title_DrakeClipper",
  thecollector_vehicle_l22_wolf: "TheCollector_Recipes_Title_L22Wolf",
  thecollector_vehicle_ground_atls_ikti: "TheCollector_Recipes_Title_AtlsPew",
  thecollector_vehicle_ground_atls_ikti_geo: "TheCollector_Recipes_Title_AtlsJump",
  thecollector_vehicle_polaris: "TheCollector_Menu_Title_PolarisShip",
  thecollector_vehicle_apollo_triage: "TheCollector_Recipes_Title_ApolloSkin",
  thecollector_gg_venturesuit: "TheCollector_Trade_GG_VentureSuilt_Name",
  thecollector_orbarm: "TheCollector_Recipes_Title_SandArmour",
  thecollector_spikeyarmor: "TheCollector_Recipes_Title_SpikeyArmor",
  thecollector_gg_s71: "TheCollector_Trade_GG_S71_Name",
  thecollector_bigbooma: "TheCollector_Recipes_Title_BigBooma",
  thecollector_nov_molten: "TheCollector_Recipes_Title_Molten",
  thecollector_f55: "TheCollector_Recipes_Title_F55",
  thecollector_gg_coda: "TheCollector_Trade_GG_Coda_Name",
  thecollector_orbvolt_kopskull: "TheCollector_Recipes_Title_KopSkull",
  thecollector_orbvolt_koptooth: "TheCollector_Recipes_Title_KopTooth",
  thecollector_orbvolt_miltskull: "TheCollector_Recipes_Title_MiltSkull",
  thecollector_orbvolt_milttooth: "TheCollector_Recipes_Title_MiltTooth",
  thecollector_superheavycombat: "TheCollector_Recipes_Title_SuperHeavyCombat",
  thecollector_nov_lotsofzipzap: "TheCollector_Recipes_Title_LotsOfZipZap",
  thecollector_ad_hush: "TheCollector_Recipes_Title_Hush",
  thecollector_nonepistol: "TheCollector_Recipes_Title_NonePistol",
  thecollector_sb_desertarm: "TheCollector_Menu_Title_DesertArm",
  thecollector_ao_irrarm: "TheCollector_Recipes_Title_IrrArm",
  thecollector_sb_volt_desert: "TheCollector_Menu_Title_DesertVolt",
  thecollector_sb_navyarm: "TheCollector_Menu_Title_NavyArm",
  thecollector_ao_voltthwack: "TheCollector_Recipes_Title_VoltThwack",
  thecollector_gg_karna: "TheCollector_Trade_GG_Karna_Name",
  thecollector_redhunterarmour: "TheCollector_Recipes_Title_RedHunterArmor",
  thecollector_geminishotgun: "TheCollector_Recipes_Title_GMNI_Shotgun",
  // Explicitly reviewed 4.10.2 recipe identities against the official keys,
  // internal recipe names and their F55 / Monolith rewards (2026-10-10).
  thecollector_gmni_lmg: "TheCollector_Recipes_Title_GMNI_LMG",
  thecollector_greyheavycombatarmour: "TheCollector_Recipes_Title_GreyHeavyCombat",
  thecollector_nov_heavyutil: "TheCollector_Recipes_Title_HeavyUtil",
  thecollector_ad_zapzip: "TheCollector_Recipes_Title_ZipZap",
  thecollector_vglflightsuit: "TheCollector_Recipes_Title_VGLflightsuit",
  thecollector_battle: "TheCollector_Recipes_Title_Battle",
  thecollector_apar_hmg: "TheCollector_Recipes_Title_aparGatlingGun",
  thecollector_sb_volt_navy: "TheCollector_Menu_Title_NavyVolt",
  thecollector_gg_explorationsuit: "TheCollector_Trade_GG_ExpolrationSuit_Name",
  thecollector_sb_junglearm: "TheCollector_Menu_Title_JungleArm",
  thecollector_icansee: "TheCollector_Recipes_Title_Bino",
  thecollector_gg_xanthulesuit: "TheCollector_Trade_GG_XanthuleSuit_Name",
  thecollector_slimylmg: "TheCollector_Recipes_Title_SlimyLMG",
  thecollector_noneassultrifle: "TheCollector_Recipes_Title_NoneAR",
  thecollector_sb_volt_jungle: "TheCollector_Menu_Title_JungleVolt",
};

const englishIndexCache = new WeakMap();

export async function loadOfficialLocalization(sourcePath, derivedPath = null) {
  try {
    const buffer = await readFile(sourcePath);
    const sourceHash = sha256(buffer);
    const entries = parseOfficialLocalizationText(buffer.toString("utf8"));
    const sourceStat = await stat(sourcePath);
    return {
      entries,
      metadata: {
        sourcePath,
        sourceSha256: sourceHash,
        sourceUpdatedAt: sourceStat.mtime.toISOString(),
        usingDerivedSnapshot: false,
      },
    };
  } catch (error) {
    if (!derivedPath) throw error;
    const snapshot = JSON.parse(await readFile(derivedPath, "utf8"));
    const entries = new Map(
      Object.entries(snapshot.entries || {}).map(([lookupKey, entry]) => [lookupKey, entry]),
    );
    if (!entries.size || !snapshot.sourceSha256) {
      throw new Error(`Derived official localization snapshot is invalid: ${derivedPath}`);
    }
    return {
      entries,
      metadata: {
        sourcePath: snapshot.sourcePath,
        sourceSha256: snapshot.sourceSha256,
        sourceUpdatedAt: snapshot.sourceUpdatedAt,
        usingDerivedSnapshot: true,
        derivedSnapshotPath: derivedPath,
        derivedGeneratedAt: snapshot.generatedAt,
      },
    };
  }
}

export function parseOfficialLocalizationText(text) {
  const entries = new Map();
  const withoutBom = String(text).replace(/^\uFEFF/, "");
  for (const rawLine of withoutBom.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#") || line.startsWith("//")) continue;
    const separator = rawLine.indexOf("=");
    if (separator < 1) continue;
    const key = rawLine.slice(0, separator).replace(/^\uFEFF/, "").trim();
    const value = rawLine.slice(separator + 1).trim();
    const lookupKey = key.replace(/,[a-z]+$/i, "").toLowerCase();
    const previous = entries.get(lookupKey);
    if (previous && previous.value !== value) throw new Error(`Conflicting official localization key: ${key}`);
    entries.set(lookupKey, { key, value });
  }
  return entries;
}

// Presentation annotations in enhanced global.ini are not recipe facts.
// Only consume known, paired suffixes. Unknown markup invalidates this name,
// never the verified raw input or the other names in the same release.
export const INTERNAL_TEXT = /[<>]|\b(?:TheCollector_|carryable_|harvestable_|bp_reward_|fps_consumable_)|(?:static-bundle|source-snapshots|\.cache\/)/i;

export function firstChineseLine(value) {
  const lines = String(value ?? "")
    .split(/\\n|\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  // Approved enhanced / fully Chinese inputs put the name on the first line.
  // Later lines are specifications, exchange annotations, or descriptions;
  // never promote them to a name when the actual name is an English model.
  const line = lines[0]?.replace(/(?:\s*<(EM\d*)>\s*(?:[+-]?\d+(?:[.,]\d+)*\s*REP|\[蓝图\])\s*<\/\1>)+$/i, "").trim();
  if (!line || !CJK_RE.test(line) || INTERNAL_TEXT.test(line)) return null;
  if ((line.match(/[（(]/g)?.length ?? 0) !== (line.match(/[）)]/g)?.length ?? 0)) return null;
  // A name line can contain an English brand followed by [中文].
  // Only unwrap an entirely non-Chinese prefix and a complete Chinese bracket;
  // preserve manufacturer codes and brackets within a real Chinese name.
  const bracketed = line.match(/^[^\u3400-\u9fff\[\]]+\[([^\[\]]*[\u3400-\u9fff][^\[\]]*)\]$/);
  return bracketed?.[1].trim() || line;
}

function officialChinese(value, englishName, key = "") {
  const line = firstChineseLine(value);
  if (!line) return null;
  const normalizedEnglish = String(englishName ?? "").trim();
  if (normalizedEnglish && line.toLowerCase().endsWith(normalizedEnglish.toLowerCase())) {
    const stripped = line.slice(0, line.length - normalizedEnglish.length).trim();
    if (stripped && !/[a-z0-9]$/i.test(stripped)) return stripped;
  }
  // Enhanced commodity values may concatenate Chinese and English. A grade
  // such as “（AAA 级）” must not be mistaken for the start of an English suffix.
  if (String(key).toLowerCase().startsWith("items_commodities_") && !String(value).includes("\\n")) {
    const bundledLanguages = line.match(/^([\u3400-\u9fff][\u3400-\u9fff（）·\-]*)[A-Za-z]/);
    if (bundledLanguages?.[1]) return bundledLanguages[1];
  }
  return line;
}

function normalizedEnglish(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ");
}

function commodityKeyCandidates(entityClass) {
  const normalizedClass = String(entityClass ?? "").toLowerCase();
  const direct = `items_commodities_${normalizedClass}`;
  const match = normalizedClass.match(/^harvestable_(?:ore|mineral)_1h_(.+)$/);
  if (!match) return [direct];
  let resource = match[1];
  let suffix = "";
  if (resource.endsWith("ore")) {
    resource = resource.slice(0, -3);
    suffix = "_ore";
  } else if (resource.endsWith("pure")) {
    resource = resource.slice(0, -4);
    suffix = "_pure";
  }
  return [`items_commodities_${resource}${suffix}`, direct];
}

export function officialLocalizationKeyCandidates(entityClass) {
  if (!entityClass) return [];
  return [
    OFFICIAL_KEY_ALIASES[String(entityClass).toLowerCase()],
    `item_Name${entityClass}`,
    `vehicle_Name${entityClass}`,
    `item_name_${entityClass}`,
    `vehicle_name_${entityClass}`,
    ...commodityKeyCandidates(entityClass),
  ].filter(Boolean);
}

function officialEnglishIndex(entries) {
  const cached = englishIndexCache.get(entries);
  if (cached) return cached;
  const index = new Map();
  for (const entry of entries.values()) {
    if (!/(?:item|vehicle).*name|items_commodities_/i.test(entry.key)) continue;
    const name = firstChineseLine(entry.value);
    if (!name) continue;
    const lines = String(entry.value ?? "").split("\\n").map((line) => line.trim()).filter(Boolean);
    // Match the entire English title, never the end of another word or
    // variant (e.g. "Marigold" or "White Gold" are not "Gold").
    const bundled = name.match(/.*[\u3400-\u9fff）】」”]\s*([a-z0-9].*)$/i)?.[1];
    const titles = [lines[1], bundled];
    for (const line of titles) {
      if (!line || CJK_RE.test(line)) continue;
      const normalized = normalizedEnglish(line);
      if (!normalized) continue;
      const prior = index.get(normalized);
      if (!index.has(normalized)) index.set(normalized, entry);
      else if (prior && officialChinese(prior.value, line, prior.key) !== officialChinese(entry.value, line, entry.key)) {
        index.set(normalized, null);
      }
    }
  }
  englishIndexCache.set(entries, index);
  return index;
}

function officialEntryByEnglish(localization, englishName) {
  const normalized = normalizedEnglish(englishName);
  if (!normalized) return null;
  return officialEnglishIndex(localization.entries).get(normalized) ?? null;
}

export function resolveEntityLocalization(localization, entityClass, englishName) {
  if (!entityClass) return { zh: null, en: englishName, localizationSource: "english_fallback" };
  const candidates = officialLocalizationKeyCandidates(entityClass);
  // A pool is a blueprint, not the similarly numbered physical ingredient.
  // Prefer a dedicated official name, then the official generic label only.
  const materialPool = /^bp_reward_collectormaterial_\d{3}$/i.test(entityClass) && englishName === "Blueprint";
  if (materialPool) candidates.push("Blueprints");
  for (const key of candidates) {
    const entry = localization.entries.get(key.toLowerCase());
    const zh = officialChinese(entry?.value, englishName, entry?.key);
    if (zh) return { zh, en: englishName, localizationSource: "official_global_ini" };
    const officialCode = String(entry?.value ?? "")
      .split("\\n")
      .map((line) => line.trim())
      .find(Boolean);
    if (/^RCMBNT-(?:XTL|PWL|RGL)-[123]$/.test(officialCode ?? "")) {
      return { zh: null, en: officialCode, localizationSource: "official_global_ini" };
    }
  }
  const englishEntry = materialPool ? null : officialEntryByEnglish(localization, englishName);
  const englishMatchedZh = officialChinese(englishEntry?.value, englishName, englishEntry?.key);
  if (englishMatchedZh) return { zh: englishMatchedZh, en: englishName, localizationSource: "official_global_ini" };
  return { zh: null, en: englishName, localizationSource: "english_fallback" };
}

const reviewedTitleKeys = new Set(Object.values(CONTRACT_KEY_ALIASES).map(key => key.toLowerCase()));

function recipeTitle(entries, debugName, category) {
  // TheCollector_Vehicle_X and TheCollector_X (gear) use the complete recipe
  // identifier X. Never drop model/size segments or reuse another alias's key.
  const match = /^thecollector_(vehicle_)?([a-z0-9]+(?:_[a-z0-9]+)*)$/.exec(debugName);
  if (!match) return;
  const [, vehicle, suffix] = match;
  if (vehicle && category != null && category !== "vehicle") return;
  if (!vehicle && category !== "gear") return;
  const key = `thecollector_recipes_title_${suffix}`;
  if (!entries.has(key)) return;
  if (reviewedTitleKeys.has(key) || entries.has(`thecollector_ships_${suffix}_title`) ||
      entries.has(`thecollector_menu_title_${suffix}`)) return null;
  return entries.get(key);
}

export function buildContractLocalizationResolver(localization) {
  const exactTitles = new Map();
  for (const entry of localization.entries.values()) {
    if (!/^thecollector_(?:.*_(?:title|name)|(?:recipes|menu)_title_[a-z0-9_]+)$/i.test(entry.key.replace(/,[a-z]+$/i, ""))) continue;
    if (!firstChineseLine(entry.value)) continue;
    for (const line of String(entry.value).split("\\n").map(value => value.trim()).filter(Boolean)) {
      if (CJK_RE.test(line)) continue;
      const title = normalizedEnglish(line);
      if (exactTitles.has(title) && exactTitles.get(title)?.key !== entry.key) exactTitles.set(title, null);
      else if (!exactTitles.has(title)) exactTitles.set(title, entry);
    }
  }
  return (trade) => {
    const debugName = String(trade.debugName ?? "").toLowerCase();
    const alias = debugName.replace(/\(.+$/, "");
    const key = Object.hasOwn(CONTRACT_KEY_ALIASES, alias) ? CONTRACT_KEY_ALIASES[alias] : null;
    const exact = exactTitles.get(normalizedEnglish(trade.title));
    let entry = key && localization.entries.get(key.toLowerCase());
    if (!entry) {
      const recipe = key ? undefined : recipeTitle(localization.entries, debugName, trade.category);
      // Undefined means no evidence; null marks ambiguity. Do not resolve
      // competing IDs by file order or let a weaker match mask a conflict.
      if (recipe === undefined || exact === undefined || recipe === exact) entry = recipe ?? exact;
    }
    const zh = firstChineseLine(entry?.value);
    if (zh) return { zh, en: trade.title, localizationSource: "official_global_ini", key: entry.key };
    return { zh: null, en: trade.title, localizationSource: "english_fallback", key: null };
  };
}

export function retainVerifiedName(entry, previous) {
  if (!previous || !entry.id || entry.id !== previous.id || !entry.name.en?.trim() ||
      entry.name.en !== previous.name.en || entry.name.localizationSource !== "english_fallback" ||
      !["official_global_ini", "manual", "citizen_zh"].includes(previous.name.localizationSource) ||
      !previous.name.zh || firstChineseLine(previous.name.zh) !== previous.name.zh) return;
  console.warn("Retaining previously verified translation:", entry.id);
  entry.name = { ...previous.name };
}

export function cleanLocalizedName(name) {
  const { key: _key, ...publicName } = name || {};
  if (!publicName.zh) return publicName;
  const zh = name.zh.replace(/\s*\n.*$/s, "").trim();
  return { ...publicName, zh: zh || null };
}
