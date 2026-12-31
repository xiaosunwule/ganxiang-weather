import { compact, asStringList, safeText } from "./text.js";

const LEVEL_WORDS = [
  ["红色", "red", "红色"],
  ["橙色", "orange", "橙色"],
  ["黄色", "yellow", "黄色"],
  ["蓝色", "blue", "蓝色"],
  ["红警", "red", "红色"],
  ["橙警", "orange", "橙色"],
  ["黄警", "yellow", "黄色"],
  ["蓝警", "blue", "蓝色"],
];

const REALTIME_PATTERNS = [
  /(?:现在|此刻|目前|当前|实时|今天|今晚|明天|明早|等会|接下来).{0,14}(?:有没有|有吗|是否|会不会|下不下|下没下|多少度|几度|天气怎么样|天气如何|什么预警|发布了吗|下雨吗|下暴雨吗|下雪吗|下暴雪吗|有暴雪吗|有霜冻吗|道路结冰吗|会结冰吗|有台风吗|有冰雹吗|有霾吗|有沙尘暴吗|有沙尘吗|有森林火险吗|有倒春寒吗|有地质灾害吗|有滑坡吗|有泥石流吗|台风路径|气温是多少|气温多少)/,
  /(?:有没有|有吗|是否|会不会|下不下|下没下|多少度|几度|天气怎么样|天气如何|什么预警|发布了吗|下雨吗|下暴雨吗|下雪吗|下暴雪吗|有暴雪吗|有霜冻吗|道路结冰吗|有台风吗|有冰雹吗|有霾吗).{0,10}(?:现在|此刻|目前|实时|今天|今晚|明天)/,
  /(?:查一下|查询|查查|告诉我).{0,10}(?:实时|当前|现在|今天|明天|此刻).{0,8}(?:天气|预警|气温|台风)/,
  /^(?:现在|此刻|目前|今天|明天).{0,6}(?:天气|气温|下雨|下暴雨|下雪|下暴雪|台风).{0,6}(?:怎么样|如何|吗|呢|多少|几度)/,
  /^(?:现在|此刻|目前|当前|实时).{0,8}(?:有|是|发布|发|来|到)?(?:暴雨|大雨|雨|雪|台风|高温|寒潮|冰雹|干旱|霜冻|雾霾|霾|道路结冰|沙尘暴|沙尘|森林火险|山火|倒春寒|寒露风|连阴雨|地质灾害|滑坡|泥石流|预警).{0,4}(?:吗|么|没|没有)$/,
  /^(?:现在|此刻|目前|今天|今晚|明天|明早)天气(?:如何|怎么样|好吗|咋样)?$/,
];

function firstMatchIndex(text, terms) {
  let best = -1;
  for (const term of terms) {
    const idx = text.indexOf(term);
    if (idx >= 0 && (best < 0 || idx < best)) best = idx;
  }
  return best;
}

export function detectRealtime(query) {
  const q = compact(query);
  return REALTIME_PATTERNS.some((pattern) => pattern.test(q));
}

const WEATHER_LOOKUP_FUTURE = /(?:明天|明早|明晚|明儿|后天|大后天|今晚|今夜|这周末|周末|这周|本周|下周|未来|接下来|一会儿|等会|待会|稍后|周[一二三四五六日天]|星期[一二三四五六日天])/;
const WEATHER_LOOKUP_NOW = /(?:现在|此刻|目前|当前|实时|眼下|这时候|外面|今天|今日|今儿|今早)/;
const WEATHER_LOOKUP_RECENT = /(?:最近|这几天|这两天|这阵子|近期)/;
const WEATHER_LOOKUP_VARIABLES = /(?:天气|气温|温度|多少度|几度|降温|升温|下雨|下雪|雨夹雪|阵雨|雷阵雨|有雨|有雪|晴天|晴吗|阴天|多云|冷不冷|冷吗|热不热|热吗|风大|大风|风力|刮风|湿度|空气质量|能见度|雾霾|大雾|雾吗|有雾|带伞|穿什么|羽绒服|晒不晒|适合出门|能出门|出门吗|紫外线|太阳)/;
const WEATHER_LOOKUP_HAZARD = /(?:暴雨|大雨|雷电|雷雨|冰雹|高温|寒潮|台风|暴雪|大雪|霜冻|道路结冰|沙尘暴|沙尘|森林火险|霾|山洪|地质灾害|滑坡|泥石流|崩塌|预警|警报|信号)/;
const WEATHER_LOOKUP_QUESTION = /(?:吗|么|没|呢|怎么样|如何|咋样|是什么|是啥|多少|几度|冷不冷|热不热|大不大|会不会|有没有|是否|下不下|下没下|情况|查一下|查查|查询|看看|告诉我|预报|哪些|有哪些|什么时候)/;
const WEATHER_LOOKUP_BLOCK = /(?:怎么办|怎么做|如何处理|怎么处理|怎么应对|如何应对|怎么避险|如何避险|如何防御|怎么防|如何防|注意什么|要注意|注意事项|要准备什么|该准备什么|需要准备|要防范|是什么意思|什么意思|代表什么|含义|区别|分级|几级|什么颜色|为什么|为何|真的假的|谣言|辟谣|准不准|准吗|准确吗|可靠吗|可信吗|不准|空报|怎么用|有什么用|什么是)/;
const WEATHER_LOOKUP_LABELS = {
  forecast: "天气预报查询",
  observation: "天气实况查询",
  weather_info: "天气信息查询",
  forecast_warning: "天气预报 / 预警查询",
  warning_now: "当前天气 / 预警实况查询",
};

const OFFICIAL_WEATHER_LINKS = [
  {
    label: "中国天气网 · 城市天气预报",
    url: "https://www.weather.com.cn/",
    note: "进入后选择或搜索你所在的城市，查看最新天气预报；中国气象局公共气象服务中心主办。",
  },
  {
    label: "江西省气象局官网",
    url: "http://jx.cma.gov.cn/",
    note: "查看江西本地天气预报、预警和气象服务信息。",
  },
  {
    label: "中国气象局 · 气象预警地图",
    url: "https://weather.cma.cn/web/alarm/map.html",
    note: "查看当前正在生效的气象预警，以官方页面为准。",
  },
];

const OFFICIAL_WARNING_LINKS = [
  {
    label: "中国气象局 · 气象预警地图",
    url: "https://weather.cma.cn/web/alarm/map.html",
    note: "按地区查看当前正在生效的气象预警。",
  },
  {
    label: "江西省气象局官网",
    url: "http://jx.cma.gov.cn/",
    note: "查看江西本地气象预警和气象部门正式发布。",
  },
  {
    label: "国家预警信息发布中心",
    url: "https://www.12379.cn/",
    note: "国家突发事件预警信息发布平台。",
  },
];

/**
 * Detects time-sensitive weather/forecast questions that look like lookup requests.
 * This is deliberately separate from hazard/避险 questions: "现在有暴雨吗" lookup,
 * while "现在收到暴雨红色预警，怎么办" remains an actionable hazard query.
 * Returns { type, label } or null.
 */
export function detectWeatherLookup(query) {
  const q = compact(query);
  if (!q || WEATHER_LOOKUP_BLOCK.test(q)) return null;
  const future = WEATHER_LOOKUP_FUTURE.test(q);
  const now = WEATHER_LOOKUP_NOW.test(q);
  const recent = WEATHER_LOOKUP_RECENT.test(q);
  const timeSensitive = future || now || recent;
  const weatherVariable = WEATHER_LOOKUP_VARIABLES.test(q);
  const hazardVariable = WEATHER_LOOKUP_HAZARD.test(q);
  const asks = WEATHER_LOOKUP_QUESTION.test(q);
  const warningContext = /(?:预警|警报|信号|等级|级别|颜色)/.test(q);
  const standalone = /^(?:天气|气温|温度|多少度|几度|天气怎么样|天气如何|天气情况|天气预报)$/.test(q);

  if (!asks && !(timeSensitive && (weatherVariable || hazardVariable)) && !standalone) return null;
  if (!timeSensitive && warningContext) return null;
  if (!timeSensitive && !weatherVariable && !standalone) return null;

  if (weatherVariable && (timeSensitive || standalone || asks)) {
    const type = future ? "forecast" : (now || recent ? "observation" : "weather_info");
    return { type, label: WEATHER_LOOKUP_LABELS[type] };
  }
  if (timeSensitive && hazardVariable) {
    const type = future ? "forecast_warning" : "warning_now";
    return { type, label: WEATHER_LOOKUP_LABELS[type] };
  }
  return null;
}

export function detectHazards(query, hazards) {
  const q = compact(query);
  const matches = [];
  for (const hazard of hazards) {
    const aliases = [...new Set([hazard.name, ...hazard.aliases].map(compact))];
    for (const alias of aliases) {
      if (!alias) continue;
      const index = q.indexOf(alias);
      if (index >= 0) matches.push({ id: hazard.id, alias, index, weight: alias.length });
    }
  }
  // 长别名优先：“雷暴大风”命中强对流，而不是只命中“大风”。
  matches.sort((a, b) => b.weight - a.weight || a.index - b.index);
  return [...new Set(matches.map((item) => item.id))];
}

export function detectLevel(query) {
  const q = compact(query);
  // 取最后一次出现的颜色词：“暴雨红色预警怎么办，那橙色呢”应以橙色为准。
  let best = null;
  let bestIndex = -1;
  for (const [word, key, label] of LEVEL_WORDS) {
    const needle = compact(word);
    const index = q.lastIndexOf(needle);
    if (index > bestIndex) {
      best = { key, label };
      bestIndex = index;
    }
  }
  if (best) return best;
  if (/(?:暴雨|雷电|高温|寒潮|台风|大风|大雾|冰雹|强对流|暴雪|干旱|霜冻|霾|道路结冰|沙尘暴|森林火险|农业气象|地质灾害|滑坡|泥石流|崩塌|预警)/.test(q)) {
    const single = [
      ["红色", "red", "红色"],
      ["橙色", "orange", "橙色"],
      ["黄色", "yellow", "黄色"],
      ["蓝色", "blue", "蓝色"],
    ];
    for (const [word, key, label] of single) {
      if (q.includes(word[0]) && /(?:预警|警报|信号)/.test(q)) return { key, label };
    }
  }
  return null;
}

export function detectCity(query, cities) {
  const q = compact(query);
  for (const city of cities) {
    const aliases = [...new Set([city.name, city.shortName, ...city.aliases].map(compact))].sort((a, b) => b.length - a.length);
    if (aliases.some((alias) => q.includes(alias))) return city;
  }
  return null;
}

const LOCAL_RISK_SUBJECT = "(?:我(?:所在(?:的)?(?:城市|地方|地区))?|我们(?:这里|这儿|这边|那儿|那边|市)?|我市|本市|本地|当地|这里|这儿|这边|这个城市|家乡)";
const LOCAL_RISK_OVERVIEW = new RegExp(`^${LOCAL_RISK_SUBJECT}?(?:的)?(?:常见|主要|多发|易发|高发)(?:的)?(?:哪些|什么|啥)?(?:气象)?(?:灾害|风险)(?:有)?(?:哪些|什么|啥|是什么|是啥)?[？?。!！]*$`);
const LOCAL_RISK_WHAT = new RegExp(`^${LOCAL_RISK_SUBJECT}?(?:的)?(?:有哪些|有什么|哪些)(?:常见|主要|多发|易发)?(?:的)?(?:气象)?(?:灾害|风险)[？?。!！]*$`);
const LOCAL_RISK_PREVENT = new RegExp(`^${LOCAL_RISK_SUBJECT}(?:的)?(?:要|需要|应该)?(?:重点)?(?:防|防范|警惕|注意)(?:哪些|什么|啥)?(?:气象)?(?:灾害|风险)?[？?。!！]*$`);
const LOCAL_RISK_NAMED = /^(?:本地|当地|这里|我们这里|我市|本市|我所在(?:的)?(?:城市|地方)?)(?:的)?(?:风险|常见灾害|灾害风险)[？?。!！]*$/;
const LOCAL_RISK_EXCLUDE = /(?:暴雨|大雨|雷电|雷雨|强对流|冰雹|大风|高温|寒潮|台风|暴雪|大雪|霜冻|道路结冰|大雾|雾霾|霾|沙尘|森林火险|山火|农业气象|干旱|洪涝|山洪|滑坡|泥石流|崩塌|内涝|预警|警报|信号|实时|现在|今天|明天|此刻|发布|怎么办|怎么做)/;

/**
 * “常见的灾害有哪些”这类没有点名城市的本地风险问题，应按用户当前选择的城市回答，
 * 而不是被上一轮对话里的旧城市带走，也不应落到兜底回答。
 */
export function isLocalRiskQuery(query) {
  const raw = compact(query);
  const q = raw.replace(/^(?:那|那么)/, "").replace(/[？?。!！]+$/, "");
  if (!q || q.length > 36 || LOCAL_RISK_EXCLUDE.test(q)) return false;
  return LOCAL_RISK_OVERVIEW.test(q) || LOCAL_RISK_WHAT.test(q) || LOCAL_RISK_PREVENT.test(q) || LOCAL_RISK_NAMED.test(q);
}

export function isAskingLevels(query) {
  const q = compact(query);
  return /(?:几级|哪几种颜色|什么颜色|颜色.{0,6}(?:代表|意思|含义|区别|分级|等级)|分级|等级|级别|红黄蓝橙|蓝黄橙红|哪个更急|代表什么|意味着什么)/.test(q);
}

function matchesAny(q, regex) {
  return regex.test(q);
}

/**
 * 高确定性 FAQ 路由优先于灾害总览，例如“孩子上学遇到暴雨红色预警”应优先回答停课规则。
 */
export function detectFaq(query, { hazards, hasHazard }) {
  const q = compact(query);

  if (/(?:110|119|120|122|报警电话|急救电话|求救电话|紧急电话|求救号码|怎么报警|怎么求救|打什么电话|打哪个电话|遇到危险.{0,8}电话)/.test(q)) return "emergency-call";
  if (/(?:截图|谣言|辟谣|网传|真的假的|朋友圈.{0,8}(?:预警|天气)|微信群.{0,8}(?:预警|天气)|(?:转发|扩散).{0,8}(?:预警|截图|通知))/.test(q)) return "rumor-verify";
  if (/(?:中暑|热射病|皮肤干热|不出汗|高热.{0,6}(?:意识|抽搐)|体温.{0,4}(?:40|41|42))/.test(q)) return "heatstroke";
  const geoWarning = /(?:地质灾害(?:气象)?风险|滑坡(?:气象)?风险|泥石流(?:气象)?风险|崩塌(?:气象)?风险|(?:地质灾害|滑坡|泥石流|崩塌).{0,8}(?:红色|橙色|黄色|蓝色)预警)/.test(q);
  if (!geoWarning && /(?:山洪|泥石流|滑坡|地质灾害|落石|溯溪|沟谷|山体.{0,6}(?:裂|塌|响)|露营.{0,6}(?:雨|山|沟)|山区.{0,6}(?:暴雨|强降雨|下雨|遇雨))/.test(q)) return "mountain-flood";

  // 结冰路面的驾驶问题比“灾害总览”更需要具体操作，优先路由到专题。
  if (/(?:道路结冰|路面结冰|路上结冰|结冰路面|地穿甲|冰雪路面|路滑)/.test(q) && /(?:开车|驾车|行车|车辆|汽车|驾驶|打滑|怎么走|出行|刹车)/.test(q)) return "ice-driving";

  const vehicle = /(?:开车|驾车|行车|汽车|轿车|车辆|车被|车内|破窗|安全锤|熄火|弃车)/;
  const flood = /(?:积水|水淹|被困|涉水|熄火|漂浮|暴雨|洪水|逃生|怎么办|破窗|车门|被水|落水)/;
  if (matchesAny(q, vehicle) && matchesAny(q, flood)) return "driving-flood";

  if (/(?:(?:家里|屋里|室内|家中|店铺|商铺|地下室|地下空间|地下车库|一楼).{0,10}(?:进水|积水|水进|被淹|水浸|淹)|(?:进水|水浸|水淹).{0,8}(?:家里|屋里|室内|地下室|地下车库|一楼))/.test(q)) return "home-flood";

  if (/(?:停课|复课|上学|放学|校车|幼儿园|学生.{0,8}(?:学校|暴雨|预警|台风)|孩子.{0,6}(?:上学|学校|校车)|学校.{0,8}(?:暴雨|预警|停课|安全))/.test(q)) return "school-safety";

  if (/(?:有人|看见|看到|遇到|救).{0,6}(?:落水|溺水|掉进|被水冲走)|(?:溺水|落水).{0,6}(?:怎么救|如何救|急救|救援)|水中救人|溺水急救/.test(q)) return "drowning-rescue";

  if (/(?:停电|断电|没电|跳闸)/.test(q)) return "power-outage";

  if (/(?:应急物资|应急包|家庭应急|应急储备|防灾包|救生包|应急用品)/.test(q) || /(?:家里|家庭).{0,8}(?:准备什么|备些什么|要准备|该准备|储备什么)/.test(q)) return "emergency-kit";

  if ((/(?:雾霾|霾天|灰霾|空气质量差|空气污染)/.test(q) || (q.includes("霾") && /(?:口罩|开窗|净化器|空气净化)/.test(q))) && /(?:口罩|开窗|通风|净化器|锻炼|运动|孩子|老人|健康|防护|出门|室内|怎么办)/.test(q)) return "haze-health";

  if (/(?:倒春寒|小满寒)/.test(q)) return "late-spring-cold";
  if (/寒露风/.test(q)) return "autumn-cold-wind";
  if (/(?:连阴雨|阴雨寡照)/.test(q)) return "continuous-rain";
  if (/(?:农业干旱|秋旱|春旱|土壤缺墒|抗旱保苗)/.test(q)) return "agri-drought";
  if (/(?:水稻[^。！？]{0,8}高温|一季稻[^。！？]{0,8}高温|高温热害|水稻避暑)/.test(q)) return "rice-heat";

  if (/(?:台风.{0,10}(?:江西|内陆|不沿海|不登陆)|(?:江西|内陆|不沿海).{0,10}台风)/.test(q)) return "typhoon-inland";

  if (/(?:为什么.{0,8}(?:没下雨|没下暴雨|风平浪静|没感觉)|(?:没下雨|没下暴雨|风平浪静|没感觉).{0,10}(?:预警|预报)|(?:预警|预报).{0,8}(?:不准|空报|没用))/.test(q)) return "forecast-uncertainty";

  const cold = /(?:寒潮|冷空气|降温|骤降|过冬|取暖|一氧化碳|煤气)/;
  const vulnerable = /(?:老人|孩子|儿童|慢病|高血压|心脏|孕产妇|中毒|取暖|煤气)/;
  if (matchesAny(q, cold) && matchesAny(q, vulnerable)) return "cold-health";

  if (/(?:预警解除|解除预警|雨停后|雨停了|退水|灾后|水退|返回家中|可以出门吗|能马上出门)/.test(q)) return "after-warning";

  if (!hasHazard && /(?:红|橙|黄|蓝|四级|几级|颜色|等级|级别|哪个更急|代表什么|含义)/.test(q) && /(?:预警|信号|颜色|级别|等级|更急|代表|含义)/.test(q)) {
    return "warning-levels";
  }

  if (/(?:哪里|在哪|怎么|如何).{0,6}(?:查|看|获取|收到).{0,6}(?:预警|警报|实时|官方)|(?:官方渠道|查预警|查询预警|实时预警|有没有预警|现在有预警|查天气|现在天气|实时天气|现在多少度|几度)/.test(q)) {
    return "official-channels";
  }

  return null;
}

export function analyzeQuery(query, { hazards, cities }) {
  const q = compact(query);
  const hazardIds = detectHazards(query, hazards);
  const primaryHazard = hazardIds.length ? hazards.find((h) => h.id === hazardIds[0]) : null;
  const level = detectLevel(query);
  const city = detectCity(query, cities);
  const localRisk = isLocalRiskQuery(query);
  const realtime = detectRealtime(query);
  const weatherLookup = detectWeatherLookup(query);
  const asksLevels = isAskingLevels(query);
  const faqId = detectFaq(query, { hazards, hasHazard: hazardIds.length > 0 });

  return {
    query: safeText(query, 500),
    compact: q,
    hazardIds,
    primaryHazard,
    level,
    city,
    localRisk,
    realtime,
    weatherLookup,
    asksLevels,
    faqId,
  };
}

function signalFor(hazard, level) {
  if (!hazard) return null;
  if (hazard.levels.length === 0) {
    return {
      hazardId: hazard.id,
      hazardName: hazard.name,
      label: hazard.specialLabel || hazard.name,
      tone: hazard.specialTone || "combo",
      meaning: hazard.specialMeaning || "专题",
    };
  }
  if (level && hazard.levels.some((item) => item.key === level.key)) {
    const data = hazard.levels.find((item) => item.key === level.key);
    return {
      hazardId: hazard.id,
      hazardName: hazard.name,
      levelKey: level.key,
      label: `${hazard.name}${data.label}预警`,
      tone: level.key,
      meaning: data.meaning,
    };
  }
  return { hazardId: hazard.id, hazardName: hazard.name, levelKey: null, label: `${hazard.name}预警`, tone: "neutral", meaning: "通用避险" };
}

const HAZARD_FOLLOWUPS = {
  rainstorm: ["暴雨红色预警怎么办？", "暴雨天开车被困怎么办？", "山区遇暴雨怎么防山洪？"],
  lightning: ["打雷时在户外怎么办？", "雷电橙色预警怎么办？", "雷雨天为什么不能躲树下？"],
  convective: ["强对流天气是什么？", "雷暴大风来了怎么防？", "冰雹来了怎么办？"],
  coldwave: ["寒潮天老人孩子怎么防？", "寒潮来袭要准备什么？", "一氧化碳中毒怎么防？"],
  typhoon: ["江西不沿海，为什么还要防台风？", "台风来了怎么防风防雨？", "山区遇暴雨怎么防山洪？"],
  heat: ["中暑了怎么办？", "怀疑热射病怎么办？", "高温天老人孩子怎么防？"],
  gale: ["大风预警来了怎么办？", "大风天停车要注意什么？", "雷暴大风来了怎么防？"],
  fog: ["大雾天开车怎么用灯？", "雾天开车能开远光灯吗？", "大雾天气出行注意什么？"],
  snowstorm: ["暴雪预警来了怎么办？", "道路结冰怎么开车？", "暴雪天气要准备什么？"],
  hail: ["冰雹橙色预警怎么办？", "冰雹红色预警怎么办？", "冰雹来了怎么办？"],
  drought: ["干旱橙色预警怎么办？", "干旱红色预警怎么办？", "干旱时家里怎么节水？"],
  frost: ["霜冻蓝色预警怎么办？", "霜冻来了农作物怎么防？", "霜冻黄色预警怎么办？"],
  haze: ["霾黄色预警怎么办？", "霾橙色预警怎么办？", "雾霾天要不要戴口罩？"],
  roadicing: ["道路结冰黄色预警怎么办？", "道路结冰怎么开车？", "道路结冰红色预警怎么办？"],
  forestfire: ["森林火险红色预警怎么办？", "发现山火怎么办？", "森林防火十不要是什么？"],
  duststorm: ["沙尘暴黄色预警怎么办？", "沙尘暴来了怎么防护？", "沙尘天气能开窗吗？"],
  agromet: ["农业气象灾害风险预警怎么看？", "倒春寒怎么防？", "寒露风怎么防？"],
  geohazard: ["地质灾害气象风险橙色预警怎么办？", "地质灾害气象风险红色预警怎么办？", "山区遇暴雨怎么防山洪？"],
};

const FAQ_FOLLOWUPS = {
  "warning-levels": ["暴雨红色预警怎么办？", "不同颜色的预警分别代表什么？", "雷电预警有几种颜色？"],
  "official-channels": ["暴雨红色预警怎么办？", "怎么分辨预警截图是不是真的？", "什么是强对流天气？"],
  "driving-flood": ["家里进水了怎么办？", "暴雨红色预警怎么办？", "预警解除后能马上回家吗？"],
  "home-flood": ["暴雨天开车被困怎么办？", "预警解除后能马上回家吗？", "暴雨红色预警怎么办？"],
  "mountain-flood": ["江西不沿海，为什么还要防台风？", "暴雨红色预警怎么办？", "预警解除后能马上回家吗？"],
  "school-safety": ["暴雨红色预警怎么办？", "哪里能查官方实时预警？", "孩子上学遇到暴雨预警怎么办？"],
  "typhoon-inland": ["台风来了怎么防风防雨？", "山区遇暴雨怎么防山洪？", "暴雨红色预警怎么办？"],
  "forecast-uncertainty": ["强对流天气是什么？", "暴雨红色预警怎么办？", "雷暴大风来了怎么防？"],
  "cold-health": ["寒潮来袭要准备什么？", "寒潮预警颜色代表什么？", "一氧化碳中毒怎么防？"],
  "heatstroke": ["高温橙色预警怎么办？", "高温天老人孩子怎么防？", "高温红色预警怎么办？"],
  "rumor-verify": ["哪里能查官方实时预警？", "暴雨红色预警怎么办？", "预警解除后能马上回家吗？"],
  "after-warning": ["山区遇暴雨怎么防山洪？", "暴雨红色预警怎么办？", "暴雨天开车被困怎么办？"],
  "emergency-call": ["家里进水了怎么办？", "暴雨天开车被困怎么办？", "预警解除后能马上回家吗？"],
  "ice-driving": ["道路结冰黄色预警怎么办？", "暴雪天气开车要注意什么？", "大雾天开车怎么用灯？"],
  "emergency-kit": ["停电了怎么办？", "家里进水了怎么办？", "暴雪天气要准备什么？"],
  "drowning-rescue": ["有人落水怎么救？", "遇到危险打什么电话？", "暴雨天开车被困怎么办？"],
  "power-outage": ["停电了怎么办？", "家里要准备什么应急物资？", "暴雪天气要准备什么？"],
  "haze-health": ["霾橙色预警怎么办？", "雾霾天能开窗吗？", "空气净化器能防霾吗？"],
  "late-spring-cold": ["倒春寒怎么防？", "连阴雨对农业有什么影响？", "农业气象灾害风险预警怎么看？"],
  "autumn-cold-wind": ["寒露风怎么防？", "水稻高温热害怎么防？", "农业气象灾害风险预警怎么看？"],
  "continuous-rain": ["连阴雨怎么防？", "倒春寒怎么防？", "稻谷收获遇到连阴雨怎么办？"],
  "agri-drought": ["秋旱对农业有什么影响？", "干旱橙色预警怎么办？", "农业气象灾害风险预警怎么看？"],
  "rice-heat": ["水稻高温热害怎么防？", "高温热害是什么？", "农业气象灾害风险预警怎么看？"],
};

export function followupsFor(kind, id, ctx = {}) {
  const cityName = ctx.city?.shortName || "南昌";
  if (kind === "hazard") return HAZARD_FOLLOWUPS[id] || [`${ctx.city?.shortName || "南昌"}常见的灾害有哪些？`, "暴雨红色预警怎么办？", "强对流天气是什么？"];
  if (kind === "faq") return FAQ_FOLLOWUPS[id] || ["暴雨红色预警怎么办？", "强对流天气是什么？", `${cityName}常见的灾害有哪些？`];
  if (kind === "city") return [`${ctx.city?.shortName || cityName}暴雨预警要注意什么？`, "暴雨红色预警怎么办？", "强对流天气是什么？"];
  return ["暴雨红色预警怎么办？", "强对流天气是什么？", `${cityName}常见的灾害有哪些？`];
}

function baseAnswer() {
  return {
    headline: "",
    lead: "",
    signal: null,
    sections: [],
    family: [],
    notice: "",
    closing: "",
    localTip: "",
    chips: [],
    officialLinks: [],
  };
}

export function answerForHazard(hazard, { level, asksLevels, city, extraHazards = [] } = {}) {
  const answer = baseAnswer();
  answer.signal = signalFor(hazard, level);
  const levelData = level ? hazard.levels.find((item) => item.key === level.key) : null;

  if (levelData) {
    answer.headline = levelData.headline;
    answer.lead = `${hazard.name}${levelData.label}预警属于“${levelData.meaning}”级别。${hazard.tagline}`;
    answer.sections = [
      {
        title: "先看懂",
        icon: "eye",
        items: [`${hazard.name}${levelData.label}预警：${levelData.headline}。`, hazard.what],
      },
      { title: "现在就这样做", icon: "check", items: levelData.actions },
      { title: "这些事别做", icon: "ban", items: levelData.avoid },
    ];
    answer.family = levelData.family;
    answer.closing = hazard.levelCaveat || "具体预警信号、停课停工和交通管制，以当地气象台和政府部门的正式发布为准。";
  } else {
    answer.headline = hazard.tagline;
    answer.lead = hazard.summary;
    const understand = [hazard.what];
    if (level && hazard.levels.length === 0) {
      understand.unshift(hazard.singleLevelNote || `你提到了“${level.label}”，但“${hazard.name}”不是单一颜色的天气预警信号；请核对具体信号名称、发布机构和等级，以下按通用原则说明。`);
      answer.signal = signalFor(hazard, null);
    } else if (level) {
      const supported = hazard.levels.map((item) => `${item.label}（${item.meaning}）`).join("、");
      understand.unshift(`你提到了“${level.label}”，但本知识库收录的${hazard.name}预警常见级别是：${supported || "各地规定不同"}。请核对信号全称和发布台站；以下按${hazard.name}天气的通用避险原则说明。`);
      answer.signal = signalFor(hazard, null);
    }
    if (asksLevels && hazard.levels.length) {
      const ladder = hazard.levels.map((item) => `${item.label}（${item.meaning}）`).join(" → ");
      understand.push(`颜色怎么读：${ladder}。颜色越往后，级别越高；不同灾种可能没有蓝色或红色，具体以当地信号为准。`);
    } else if (hazard.levels.length) {
      const ladder = hazard.levels.map((item) => `${item.label}=${item.meaning}`).join("，");
      understand.push(`常见级别：${ladder}。收到具体颜色后，按对应级别采取行动。`);
    }
    if (hazard.levels.length === 0 && hazard.levelCaveat) understand.push(hazard.levelCaveat);
    if (extraHazards.length) {
      understand.push(`你还提到了${extraHazards.map((h) => h.name).join("、")}。多种预警同时发布时，按更高级别防御，并同时防范叠加风险。`);
    }
    answer.sections = [
      { title: "先看懂", icon: "eye", items: understand },
      { title: "现在就这样做", icon: "check", items: hazard.generalActions },
      { title: "这些事别做", icon: "ban", items: hazard.generalAvoid },
    ];
    answer.family = hazard.generalFamily;
    answer.closing = hazard.levelCaveat || "不同地区和灾种的标准可能调整，具体以当地气象台最新发布为准。";
  }
  answer.notice = hazard.emergencyNote || "";
  // 城市一句话主要围绕强降雨和内涝；只在暴雨回答里展示，避免雷电/高温回答贴上不相关的内涝提醒。
  if (city && (hazard.id === "rainstorm" || hazard.id === "convective")) answer.localTip = city.localLine;
  return answer;
}

export function answerForFaq(faq, { city, signal = null, guardrail = false } = {}) {
  const answer = baseAnswer();
  answer.headline = guardrail ? "实时预警我查不到，请以官方发布为准" : faq.headline;
  answer.lead = guardrail
    ? "我不接入实时气象观测和预警数据，无法确认你所在位置此刻的预警情况。"
    : faq.summary;
  answer.signal = signal;
  answer.sections = [
    { title: "先看懂", icon: "eye", items: faq.what },
    { title: guardrail ? "现在去官方查" : "现在就这样做", icon: "check", items: faq.steps },
    { title: "这些事别做", icon: "ban", items: faq.avoid },
  ];
  answer.family = faq.family;
  answer.notice = guardrail ? "查实时预警请使用官方渠道；生命财产受到威胁，立即拨打110/119/120。" : "";
  if (guardrail) answer.officialLinks = OFFICIAL_WARNING_LINKS;
  answer.closing = "本工具提供科普和避险建议，不替代当地气象台、政府部门的正式预警和应急指令。";
  return answer;
}

/**
 * A helpful scope boundary for weather/forecast lookup questions.
 * It never pretends to know the weather: it names the question type,
 * explains what this assistant can do, and gives official destinations.
 */
export function answerForWeatherLookup({ city, lookup } = {}) {
  const answer = baseAnswer();
  const type = lookup?.type || "weather_info";
  const label = lookup?.label || "天气信息查询";
  const cityName = city?.shortName || "";
  const place = cityName ? `你当前选择的城市是${city?.name || `${cityName}市`}。` : "";
  const isWarningLookup = type === "forecast_warning" || type === "warning_now";
  const isForecast = type === "forecast" || type === "forecast_warning";

  if (isWarningLookup) {
    answer.headline = isForecast
      ? "未来的预警和天气我查不到，请以官方预报、预警为准"
      : "此刻的预警和天气我无法确认，请查官方实时发布";
  } else if (type === "observation") {
    answer.headline = "此刻的天气我查不到，请到官方天气入口查看";
  } else if (type === "forecast") {
    answer.headline = "天气预报我查不到，可以到官方天气入口查看";
  } else {
    answer.headline = "实时天气和预报我查不到，请走官方渠道";
  }

  answer.lead = `你问的是${label}，不是预警含义或避险方法。${place}我是赣象卫士，专门做气象预警科普和避险行动建议。我不接实时天气、天气预报或实时预警数据，所以我无法确认你所问的天气、气温或预警情况，也不会给你编一个天气结果。`;
  answer.sections = [
    {
      title: "你问的问题属于",
      icon: "eye",
      items: [
        `${label}：你想知道当下或接下来某时的天气、气温、降水、风力或有没有预警。这类信息必须看气象部门的最新发布。`,
        "赣象卫士做的是气象预警科普和避险建议，不是天气预报、实时天气或实时预警查询工具。",
      ],
    },
    {
      title: "我能帮你做什么",
      icon: "chat",
      items: [
        "解释预警信号的含义、颜色、等级和适用场景，例如“暴雨红色预警意味着什么”。",
        "按你所在的情景给出可执行行动和禁忌：低洼积水、户外雷电、冰雹、道路结冰、寒潮取暖、森林火险、倒春寒育秧等。",
        "列出回答依据的公开来源，生成家庭群、社区群、班级群可以转发的行动卡。",
        "你可以接着问：“暴雨红色预警怎么办？”“寒潮来了要准备什么？”“发现可疑预警截图怎么核实？”",
      ],
    },
    {
      title: "现在去官方查",
      icon: "link",
      items: [
        isForecast
          ? "查最新天气预报：打开下方中国天气网或江西省气象局官网，选择你所在的城市查看。"
          : "查当前天气或正在生效的预警：打开下方中国气象局气象预警地图或江西省气象局官网，按城市查看。",
        "建议同时核对：发布台站、发布时间、影响区域和预警颜色。",
        "如果你已经收到当地气象台发布的预警，把预警名称和颜色告诉我，我可以接着讲怎么避险。",
      ],
    },
    {
      title: "这些事别做",
      icon: "ban",
      items: [
        "不要把我这里的城市常见灾害清单、气候特点或科普知识当作明天的天气预报。",
        "不要把没有发布台站、时间和区域的截图当作实时预警；转发前先到官方渠道核对。",
        "遇到人员被困、落水、触电、胸痛、呼吸困难等紧急情况，立即拨打110/119/120。",
      ],
    },
  ];
  answer.officialLinks = isWarningLookup ? OFFICIAL_WARNING_LINKS : OFFICIAL_WEATHER_LINKS;
  answer.family = [
    `我查不到${cityName || "本地"}的实时天气或预报，请打开官方天气入口或气象局官网查看。`,
    "如果已经收到预警，可以问我预警颜色、含义和避险行动。",
    "紧急情况拨打110/119/120，不要等网页答案。",
  ];
  answer.notice = "下方是官方查询入口，不是本工具提供的天气结果；当前天气、预报和预警一律以官方最新发布为准。";
  answer.closing = "本工具提供气象科普与避险建议，不提供天气预报、实时天气或实时预警查询，不替代官方发布和应急指令。";
  return answer;
}

export function answerForCity(city, hazardsById) {
  const answer = baseAnswer();
  const hazards = city.focus.map((id) => hazardsById.get(id)).filter(Boolean);
  answer.headline = `${city.name}：这份天气风险清单请收好`;
  answer.lead = city.intro;
  answer.chips = hazards.map((h) => ({ id: h.id, name: h.name }));
  answer.sections = [
    {
      title: "重点关注",
      icon: "pin",
      items: [
        `常见气象灾害：${hazards.map((h) => h.name).join("、")}。这是基于江西气候特点和公开资料的定性科普提示，不是逐市风险区划，也不代表今天会发布这些预警。`,
      ],
    },
    { title: "生活中的提醒", icon: "check", items: city.tips },
    {
      title: "本地一句话",
      icon: "home",
      items: [city.localLine, "具体预警、停课停工、转移和交通管制，以你所在县区的气象台和政府部门发布为准。"],
    },
  ];
  answer.family = [
    city.localLine,
    "关注当地气象台最新预警，别只看通用天气预报。",
    "遇到危险先拨110/119/120。",
  ];
  answer.closing = "以上为长期气候特点提示，不是实时预报；查实时预警请使用官方渠道。";
  return answer;
}

export function answerForFallback(city) {
  const answer = baseAnswer();
  answer.headline = "这个问题我还答不了，先别拿它当避险依据";
  answer.lead = "我目前只覆盖江西常见气象灾害的科普、预警信号和公众避险。知识库里没有足够依据，我不会编造答案。";
  answer.sections = [
    {
      title: "你可以这样问",
      icon: "chat",
      items: ["暴雨红色预警我该怎么做？", "什么是强对流天气？", `我在${city?.shortName || "南昌"}，平时要重点防哪些灾害？`],
    },
    {
      title: "查实时预警",
      icon: "link",
      items: [
        "江西省气象局：jx.cma.gov.cn",
        "中国气象局气象预警：weather.cma.cn/web/alarm/map.html",
        "国家预警信息发布中心：12379.cn",
      ],
    },
    { title: "紧急求助", icon: "phone", items: ["生命财产受到威胁，立即拨打110、119或120。"] },
  ];
  answer.closing = "本工具不接入实时天气数据；正式预警和应急指令以官方发布为准。";
  return answer;
}

/**
 * 本地模式回答：检索结果仍用于“依据”展示，答案正文由结构化知识卡生成，可离线、可复核、不会编造。
 */
export function buildLocalAnswer({ analysis, intent, ctx, docs = [] }) {
  const { hazards, faqs, cities, sources } = ctx;
  const hazardById = ctx.hazardById || new Map(hazards.map((h) => [h.id, h]));
  const faqById = new Map(faqs.map((f) => [f.id, f]));
  const city = analysis.city || (intent.cityId ? cities.find((c) => c.id === intent.cityId) : null) || ctx.defaultCity;
  const primary = analysis.primaryHazard;
  const signal = primary ? signalFor(primary, analysis.level) : null;
  let answer;
  let sourceIds = [];
  let followups;
  let kind = intent.type;

  if (intent.type === "faq" && intent.weatherLookup) {
    answer = answerForWeatherLookup({ city, lookup: intent.weatherLookup });
    sourceIds = [];
    followups = followupsFor("faq", "official-channels", { city });
    kind = "guardrail";
  } else if (intent.type === "faq") {
    const faq = faqById.get(intent.faqId);
    answer = answerForFaq(faq, { city, signal, guardrail: Boolean(intent.guardrail) });
    if (intent.guardrail) {
      if (primary && analysis.level) {
        const levelData = primary.levels.find((l) => l.key === analysis.level.key);
        if (levelData) {
          answer.lead += `如果你已经收到“${primary.name}${levelData.label}预警”，请在输入框继续问“${primary.name}${levelData.label}预警怎么办”，我会给出对应的避险建议。`;
        }
      }
      kind = "guardrail";
    }
    sourceIds = faq.sourceRefs;
    followups = followupsFor(kind === "guardrail" ? "faq" : kind, faq.id, { city });
  } else if (intent.type === "hazard" && primary) {
    const others = analysis.hazardIds.slice(1).map((id) => hazardById.get(id)).filter(Boolean);
    answer = answerForHazard(primary, {
      level: analysis.level,
      asksLevels: analysis.asksLevels,
      city,
      extraHazards: others,
    });
    sourceIds = primary.sourceRefs;
    followups = followupsFor("hazard", primary.id, { city });
  } else if (intent.type === "city") {
    const target = cities.find((c) => c.id === intent.cityId) || city;
    answer = answerForCity(target, hazardById);
    sourceIds = target.sourceRefs;
    followups = followupsFor("city", target.id, { city: target });
  } else {
    answer = answerForFallback(city);
    sourceIds = ["jx-warning-rules", "cma-interview-2025"];
    followups = followupsFor("fallback", null, { city });
  }

  const sourceMap = new Map(sources.map((source) => [source.id, source]));
  const citations = [...new Set(sourceIds)].map((id) => sourceMap.get(id)).filter(Boolean).map((source) => ({ ...source, snippet: source.usage || "" }));
  const used = docs.map((doc) => ({ id: doc.id, title: doc.title, score: doc.score }));

  return {
    answer,
    citations,
    followups: [...new Set(followups)].slice(0, 3),
    grounding: { docs: used, topScore: docs[0]?.score || 0 },
  };
}

export function normalizeLLMAnswer(raw, { allowedSources, fallbackAnswer, signal = null }) {
  if (!raw || typeof raw !== "object") throw new Error("模型返回不是对象");
  const headline = safeText(raw.headline, 80);
  const lead = safeText(raw.lead, 500);
  if (!headline || !lead) throw new Error("模型返回缺少 headline/lead");

  const sections = [];
  if (Array.isArray(raw.sections)) {
    for (const section of raw.sections.slice(0, 4)) {
      if (!section || typeof section !== "object") continue;
      const title = safeText(section.title, 24);
      const items = asStringList(section.items, { maxItems: 6, maxLength: 260 });
      if (title && items.length) sections.push({ title, icon: iconForSection(title), items });
    }
  }
  if (!sections.length) throw new Error("模型返回没有可用段落");
  const family = asStringList(raw.family ?? raw.familyCard ?? raw.quickCard?.lines, { maxItems: 4, maxLength: 120 });
  const rawCitations = Array.isArray(raw.citations) ? raw.citations : [];
  const citations = rawCitations
    .map((item) => (typeof item === "string" ? item : item?.id || item?.sourceId))
    .filter((id) => typeof id === "string" && allowedSources.has(id));

  return {
    headline,
    lead,
    signal: signal || null,
    sections,
    family: family.length ? family : fallbackAnswer.family,
    notice: `${fallbackAnswer.notice ? `${fallbackAnswer.notice} ` : ""}AI 生成内容仅供参考；请以当地气象台最新发布和政府应急指令为准。`.trim(),
    closing: safeText(raw.closing, 300) || "具体预警和应急指令，以当地气象台、政府部门正式发布为准。",
    localTip: fallbackAnswer.localTip || "",
    chips: fallbackAnswer.chips || [],
    officialLinks: fallbackAnswer.officialLinks || [],
    citations,
  };
}

function iconForSection(title) {
  if (/看懂|含义|先/.test(title)) return "eye";
  if (/别做|不要|避免|禁忌/.test(title)) return "ban";
  if (/看懂|做|行动|应对|步骤/.test(title)) return "check";
  if (/家人|三句|转发/.test(title)) return "heart";
  return "check";
}

export function resolveLLMFollowups(intent, ctx, city) {
  if (!intent) return followupsFor("fallback", null, { city });
  return followupsFor(intent.type === "faq" && intent.guardrail ? "faq" : intent.type, intent.type === "hazard" ? intent.hazardId : intent.faqId, { city });
}
