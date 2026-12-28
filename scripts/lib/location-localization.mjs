import snapshot from "../../data/localization/official-global-derived.json" with { type: "json" };
import { TERMINAL_ALIASES, deriveOfficialLocations } from "./official-location-source.mjs";

let officialEntries = deriveOfficialLocations(new Map(Object.entries(snapshot.entries)));
export function setOfficialLocationSource(entries) {
  officialEntries = deriveOfficialLocations(entries);
}
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function replaceToken(text, english, chinese) {
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${escapePattern(english)}(?![A-Za-z0-9])`, "gi"), () => chinese);
}

const EXACT_REPLACEMENTS = [
  ["Kel-To - August Dunlow Spaceport - Orison", "科途便利店 · 奥古斯特·顿洛空港 · 奥里森"],
  ["Kel-To - Cloudview Center - Orison", "科途便利店 · 云景中心 · 奥里森"],
  ["Kel-To - Aspire Grand - New Babbage", "科途便利店 · 志远大厦 · 新巴贝奇"],
  ["Kel-To - NBIS - New Babbage", "科途便利店 · 新巴贝奇星际空港"],
  ["Ellroy's - New Babbage", "埃尔罗伊咖啡店 · 新巴贝奇"],
  ["Ellroy's - Orison", "埃尔罗伊咖啡店 · 奥里森"],
  ["Ellroy's - ARC-L1", "埃尔罗伊咖啡店 · 弧 L1 广袤森林站"],
  ["Whammer's - New Babbage", "重锤汉堡 · 新巴贝奇"],
  ["Whammer's - Orison", "重锤汉堡 · 奥里森"],
  ["Teach's Ship Shop - Levski", "蒂奇的飞船店 · 列夫斯基"],
  ["Teach's Item Shop - Levski", "蒂奇的物品店 · 列夫斯基"],
  ["New Deal - Crusader Showroom - Orison", "全新交易 · 十字军展厅 · 奥里森"],
  ["New Deal - Teasa Spaceport - Lorville", "全新交易 · 蒂莎空港 · 罗威尔"],
  ["Astro Armada - Area 18", "天文舰队 · 18区"],
  ["CenterMass - New Babbage", "中心质量 · 新巴贝奇"],
  ["Conscientious Objects - Levski", "尽职之物 · 列夫斯基"],
  ["Conscientious Levski", "尽职之物 · 列夫斯基"],
  ["Tammany and Sons", "坦姆尼父子"],
  ["Buy and Fly - Checkmate", "购后即飞 · 死局空间站"],
  ["Buy and Fly - Orbituary", "购后即飞 · 轨道讣闻站"],
  ["Buy and Fly - Ruin Station", "购后即飞 · 废墟空间站"],
  ["Shop Sacren's Plot", "商店 · 萨克伦领地"],
  ["Shop Kabir's Post", "商店 · 卡比尔驿站"],
  ["Shop Frigid Knot", "商店 · 冰结镇"],
  ["Shop Jackson's Swap", "商店 · 杰克森交易站"],
  ["Shop Canard View", "商店 · 鸭翼观景处"],
  ["Shop Blackrock Exchange", "商店 · 黑岩交易所"],
  ["Guns - Dudley & Daughters", "武器店 · 达德利父女空间站"],
  ["Guns - Patch City", "武器店 · 补丁城"],
  ["Guns Dudley", "武器店 · 达德利父女空间站"],
  ["Guns Starlight", "武器店 · 星光服务站"],
  ["Guns Gaslight", "武器店 · 煤气灯空间站"],
  ["Guns Rod's Fuel", "武器店 · 路德补给站"],
  ["Guns Patch City", "武器店 · 补丁城"],
  ["Guns Checkmate", "武器店 · 死局空间站"],
  ["Shooters Checkmate", "射手 · 死局空间站"],
  ["CZ Checkmate", "争夺区 · 死局空间站"],
  ["Cargo Center Supplies - Baijini Point", "货运中心用品店 · 拜基尼空间站"],
  ["Cargo Center Supplies - Port Tressler", "货运中心用品店 · 特雷斯勒空间站"],
  ["Cargo Services - Nyx Gateway (Pyro)", "货运服务 · 尼克斯星门（派罗）"],
  ["Cargo Services - Nyx Gateway (Stanton)", "货运服务 · 尼克斯星门（斯坦顿）"],
  ["Cargo Services - Levski", "货运服务 · 列夫斯基"],
  ["Cargo Levski", "货运服务 · 列夫斯基"],
  ["Armor - Nyx Gateway (Pyro)", "护甲店 · 尼克斯星门（派罗）"],
  ["Armor - Nyx Gateway (Stanton)", "护甲店 · 尼克斯星门（斯坦顿）"],
  ["Armor - Port Tressler", "护甲店 · 特雷斯勒空间站"],
  ["Armor - MIC-L1", "护甲店 · 微 L1 浅边站"],
  ["FPS Armor Pyro Gateway (Nyx)", "个人护甲店 · 派罗星门（尼克斯）"],
  ["FPS Armor Stanton Gateway (Nyx)", "个人护甲店 · 斯坦顿星门（尼克斯）"],
  ["Live Fire Weapons- Nyx Gateway (Pyro)", "荷枪实弹武器店 · 尼克斯星门（派罗）"],
  ["Live Fire Weapons - MIC-L1", "荷枪实弹武器店 · 微 L1 浅边站"],
  ["Live Fire Nyx Gateway (Pyro)", "荷枪实弹武器店 · 尼克斯星门（派罗）"],
  ["Live Fire Pyro Gateway (Nyx)", "荷枪实弹武器店 · 派罗星门（尼克斯）"],
  ["Live Fire Stanton Gateway (Nyx)", "荷枪实弹武器店 · 斯坦顿星门（尼克斯）"],
  ["Juice Bar - ARC-L4", "果汁吧 · 弧 L4 黯淡幽谷站"],
  ["Juice Bar - ARC-L2", "果汁吧 · 弧 L2 活力小径站"],
  ["Juice Bar - ARC-L1", "果汁吧 · 弧 L1 广袤森林站"],
];

const TOKEN_REPLACEMENTS = [
  ["Security Post Kareah", "加利亚安保站"],
  ["Nyx Gateway", "尼克斯星门"],
  ["Pyro Gateway", "派罗星门"],
  ["Stanton Gateway", "斯坦顿星门"],
  ["Port Tressler", "特雷斯勒空间站"],
  ["Baijini Point", "拜基尼空间站"],
  ["Ruin Station", "废墟空间站"],
  ["Orbituary", "轨道讣闻站"],
  ["Checkmate", "死局空间站"],
  ["Patch City", "补丁城"],
  ["Cloudview Center", "云景中心"],
  ["August Dunlow Spaceport", "奥古斯特·顿洛空港"],
  ["Aspire Grand", "志远大厦"],
  ["Teasa Spaceport", "蒂莎空港"],
  ["New Babbage", "新巴贝奇"],
  ["Area 18", "18区"],
  ["Orison", "奥里森"],
  ["Levski", "列夫斯基"],
  ["Lorville", "罗威尔"],
  ["Seraphim", "炽天使空间站"],
  ["ARC-L1", "弧 L1 广袤森林站"],
  ["MIC-L1", "微 L1 浅边站"],
  ["ARC-L2", "弧 L2 活力小径站"],
  ["ARC-L4", "弧 L4 黯淡幽谷站"],
  ["ASD Onyx Facility", "ASD 玛瑙设施"],
  ["Ruptura PAF-I", "破碎站 平台校准设施-I"],
  ["Farro Data Center II", "法罗数据中心 II"],
  ["Farro Data Center", "法罗数据中心"],
  ["Farro", "法罗"],
  ["Glaciem Ring", "冰川环带"],
  ["Keeger Belt", "基格小行星带"],
  ["Adair's Retreat", "阿黛尔幽居"],
  ["Shepherd's Rest", "牧人驿站"],
  ["Gonzo", "狂乱营地"],
  ["Aberdeen", "阿伯丁"],
  ["Daymar", "戴玛尔"],
  ["Euterpe", "欧忒耳佩"],
  ["Magda", "玛格达"],
  ["microTech", "微科星"],
  ["Monox", "殁氧星"],
  ["Bloom", "盛放星"],
  ["Pyro IV", "派罗 IV"],
  ["Pyro I", "派罗 I"],
  ["Hurston", "赫斯顿"],
  ["Arial", "艾瑞尔"],
  ["Calliope", "卡利俄佩"],
  ["Cellin", "赛琳"],
  ["Clio", "克利俄"],
  ["Lyria", "莉瑞雅"],
  ["Wala", "瓦菈"],
  ["Ita", "依塔"],
  ["Fairo", "法伊罗"],
  ["ArcCorp Mining Area", "弧光集团采矿区"],
  ["Shubin", "舒宾星际"],
  ["Nyx", "尼克斯"],
  ["Hathor", "哈索尔"],
  ["Lazarus", "拉撒路"],
  ["Crypt Keycard", "地穴密钥卡"],
  ["Crypt", "地穴"],
  ["Ace Pilot", "王牌飞行员"],
  ["Apex", "巅峰期"],
  ["Carinite (Pure)", "纯净科力晶"],
  ["Mercenary Guild", "雇佣兵公会"],
  ["The Council", "议会"],
  ["Tactical Strike Group", "战术打击小组"],
  ["QV Extraction", "QV 撤离行动"],
  ["Pristine", "完好"],
];

export function localizeLocationText(value) {
  if (!value) return value;
  let output = String(value);
  output = output.replace(/\bCordry's(?: - | )Levski\b/g, "科德里小铺 · 列夫斯基");
  output = output.replace(/\bSeraphim Station\b/g, "Seraphim");
  output = output.replace(/\bWeapons (?:&|and) Armor\b/g, "武器与护甲店");
  // Canonical terminal labels only; e.g. don't expand an arbitrary "Ruin".
  for (const [alias, record] of Object.entries(TERMINAL_ALIASES)) {
    output = output.replace(new RegExp(`(^|[：、])${escapePattern(alias)}(?=、|\\s*等 \\d+ 处|$)`, "g"), (_, prefix) => `${prefix}${record.canonical}`);
  }
  for (const [english, entry] of Object.entries(officialEntries).sort((a, b) => b[0].length - a[0].length)) {
    output = replaceToken(output, english, entry.zh);
  }
  for (const [english, chinese] of EXACT_REPLACEMENTS) output = output.replaceAll(english, chinese);
  for (const [english, chinese] of TOKEN_REPLACEMENTS) output = output.replaceAll(english, chinese);
  // Generic API service labels, not fabricated proper names.
  output = replaceToken(output, "Juice Bar", "果汁吧");
  output = replaceToken(output, "FPS Shop", "商店");
  output = replaceToken(output, "Shop", "商店");
  output = replaceToken(output, "Equipment", "装备");
  output = replaceToken(output, "Whammer's", "重锤汉堡");
  return output
    .replace(/(?<!幽灵竞技场（)\bGhost Arena\b/g, "幽灵竞技场（Ghost Arena）")
    .replace(/(?<!风暴破坏者研究区（)\bStorm Breaker\b/g, "风暴破坏者研究区（Storm Breaker）")
    .replace(/(?<!碎岩者采矿区（)\bRockbreaker\b/g, "碎岩者采矿区（Rockbreaker）")
    .replace(/Weapons & Armor/g, "武器与护甲店")
    .replace(/\bSCU\b/g, "SCU")
    .replace(/完好（完好）/g, "完好")
    .replace(/基格小行星带\s*小行星带/g, "基格小行星带");
}

export function remainingUnlocalizedLocationTokens(value) {
  const text = String(value ?? "");
  if (text.includes("可购买地点：")) {
    // Audit all residual words, not a finite list of yesterday's place names.
    // Station codes and roman numerals are not untranslated prose.
    const stripped = text.slice(text.indexOf("可购买地点：") + 6)
      .replace(/IO(?=北塔|北区大厦)/g, "")
      .replace(/\b(?:L[1-5]|I{1,3}|IV|VI)\b/g, "");
    return [...new Set(stripped.replace(/\b(?:Green Circle|Sharp Shooters)\b/g, "").match(/[A-Za-z][A-Za-z'’ -]*[A-Za-z]|[A-Za-z]/g) ?? [])].map(word => word.trim());
  }
  return [
    "New Babbage", "Orison", "Levski", "Lorville", "Area 18", "Nyx Gateway", "Pyro Gateway",
    "Stanton Gateway", "Port Tressler", "Baijini Point", "Security Post Kareah", "Ruin Station",
    "Orbituary", "Checkmate", "Patch City", "Cloudview Center", "August Dunlow Spaceport", "Teasa Spaceport",
    "Aberdeen", "Daymar", "Euterpe", "Magda", "microTech", "Monox", "Bloom", "Glaciem Ring", "Keeger Belt",
    "Farro", "ArcCorp Mining Area", "Shubin",
  ].filter((token) => text.includes(token));
}

export function reviewedLocationExceptions(value) {
  if (!String(value ?? "").includes("可购买地点：")) return [];
  return [...new Set(String(value).match(/\b(?:Green Circle|Sharp Shooters)\b/g) ?? [])];
}
