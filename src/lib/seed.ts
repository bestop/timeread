// 首次启动种子：程序化生成水彩质感初始背景 + 导入参考图文案
// 图片本体直接写入数据库（Postgres BYTEA / SQLite BLOB），跨实例持久化，不再依赖临时文件
import sharp from 'sharp';
import { db, ensureSchema } from './db';
import type { Season } from './season';

// ---------- 确定性随机 ----------
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------- 水彩背景生成 ----------
interface BgSpec {
  name: string;
  base: string;
  blobs: string[];
  kind: 'blobs' | 'streaks' | 'marble';
  palette: string; // 指定配色（非 auto）
}

export const BG_SPECS: BgSpec[] = [
  { name: '云雾青绿', base: '#DDE7DA', blobs: ['#8FB49B', '#C3D8C2', '#FFFFFF', '#A9C6AE', '#EDF3EA'], kind: 'blobs', palette: 'pine' },
  { name: '粉黛石纹', base: '#EDE9E1', blobs: ['#D8A8A2', '#9CC2B6', '#E5D3C4', '#C4B9D4', '#F2EBE2'], kind: 'marble', palette: 'walnut' },
  { name: '油画米白', base: '#EFEDE7', blobs: ['#C9CFD6', '#DDD5C6', '#B9C5CE', '#E8E3D8'], kind: 'blobs', palette: 'ink' },
  { name: '晴空蔚蓝', base: '#A3C4E6', blobs: ['#C7DDF1', '#7FA8D6', '#E2EEF8', '#8FB8E0', '#B5D0EC'], kind: 'blobs', palette: 'azure' },
  { name: '薄荷横纹', base: '#D2E5DB', blobs: ['#BCD9CB', '#E3F0E8', '#A9CDBB', '#DCEDE3'], kind: 'streaks', palette: 'moss' },
  { name: '素笺淡绿', base: '#F1F4EB', blobs: ['#8FBF9C', '#C2DCC9', '#FFFFFF', '#A8CDB4'], kind: 'blobs', palette: 'pine' },
  { name: '云影灰白', base: '#E9EBEE', blobs: ['#CBD1D8', '#B4BCC6', '#F2F4F6', '#D8DDE3'], kind: 'blobs', palette: 'ink' },
  { name: '暖沙杏色', base: '#F0E5D8', blobs: ['#E2C9B2', '#D9BBA9', '#F6EFE5', '#D2A98E'], kind: 'marble', palette: 'walnut' },
  { name: '晨雾黛蓝', base: '#DCE6EE', blobs: ['#A9BFD3', '#C7D6E2', '#8FA9BE', '#E8EFF4', '#B8C9D6'], kind: 'marble', palette: 'azure' },
  { name: '晚霞橘粉', base: '#F6E3D3', blobs: ['#E8A87C', '#D98E73', '#F2C6A0', '#EFC3B8', '#E5B48F'], kind: 'blobs', palette: 'terra' },
  { name: '竹影青瓷', base: '#E4EFE6', blobs: ['#A9CBB2', '#CBE0D0', '#8FB89C', '#EFF6EE'], kind: 'streaks', palette: 'pine' },
  { name: '雪夜墨蓝', base: '#232B3A', blobs: ['#33415C', '#46587A', '#2B3648', '#5A6E8F'], kind: 'blobs', palette: 'moon' },
  { name: '海盐青蓝', base: '#D9ECEC', blobs: ['#A8D2D4', '#C4E4E2', '#8FBFC6', '#EAF4F2'], kind: 'streaks', palette: 'azure' },
  { name: '秋枫赭黄', base: '#F3E8D2', blobs: ['#D9A05B', '#C47F42', '#E8C88F', '#B96A44', '#EFE0C2'], kind: 'marble', palette: 'terra' },
  { name: '樱粉云朵', base: '#F7E8EC', blobs: ['#EFC3D0', '#E5A9BC', '#F9EFF2', '#DFC7D8'], kind: 'blobs', palette: 'walnut' },
  { name: '宣纸赭石', base: '#F2EDE3', blobs: ['#CBB99B', '#B49B78', '#E6DCC8', '#A68F6D'], kind: 'marble', palette: 'ink' },
];

async function grainBuffer(w: number, h: number, alpha: number): Promise<Buffer> {
  const buf = Buffer.alloc(w * h * 4);
  let seed = 42;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < w * h; i++) {
    const g = 96 + Math.floor(rnd() * 64); // 96-160 中灰波动
    buf[i * 4] = g;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = g;
    buf[i * 4 + 3] = alpha;
  }
  return sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

export async function generateWatercolorBg(spec: BgSpec, idx: number): Promise<Buffer> {
  const W = 1080;
  const H = 1440;
  const rnd = mulberry32(1000 + idx * 7919);
  let shapes = '';
  const count = spec.kind === 'streaks' ? 14 : 7 + Math.floor(rnd() * 4);
  for (let i = 0; i < count; i++) {
    const c = spec.blobs[Math.floor(rnd() * spec.blobs.length)];
    const cx = Math.round(rnd() * W);
    const cy = Math.round(rnd() * H);
    const op = (0.16 + rnd() * 0.3).toFixed(2);
    const rot = Math.round(rnd() * 180);
    if (spec.kind === 'streaks') {
      const rx = 340 + Math.round(rnd() * 420);
      const ry = 26 + Math.round(rnd() * 60);
      shapes += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}" opacity="${op}" transform="rotate(${rot % 14 - 7} ${cx} ${cy})"/>`;
    } else {
      const rx = 200 + Math.round(rnd() * 400);
      const ry = 140 + Math.round(rnd() * 320);
      shapes += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}" opacity="${op}" transform="rotate(${rot} ${cx} ${cy})"/>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${spec.base}"/>${shapes}</svg>`;
  const blurSigma = spec.kind === 'marble' ? 34 : spec.kind === 'streaks' ? 22 : 64;
  const base = await sharp(Buffer.from(svg)).blur(blurSigma).toBuffer();

  // 纸纹颗粒
  const grain = await grainBuffer(W, H, 14);
  return sharp(base)
    .composite([{ input: grain, blend: 'overlay' }])
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
}

// ---------- 初始文案（源自参考日签卡） ----------
const INITIAL_QUOTES: { content: string; footnote?: string; season?: Season | null }[] = [
  {
    content:
      '你一定要~~少吃多睡~~【多存钱】，多健身。\n别总觉得没找对人，压根没有对的人，只有越来越好的自己。\n向外求，求而不得；向内求，生生不息。\n很多人都没有你早上喝的那杯水重要。',
  },
  {
    content:
      '人在休息的时候，要出来去山上走一走。因为人和木在一起就是休，人和山在一起便是仙，人和土在一起便是佳。\n\n所以如果你的【状态不佳】，那就出来【山间和土地】玩一玩。风会抚平心中杂念，山会接纳所有疲惫。',
  },
  {
    content:
      '【顶级的清醒】，是低配物质，朴素生活，好好取悦自己。\n\n人到一定阶段，便懂得"~~独与天地精神往来~~"。热闹是旁人的狂欢，孤独才是自己的自由。\n\n独处时自在舒服，便是内心强大。能量高的人，才懂得享受孤独。孤独的最高境界，是无需他人理解，不必事事解释。',
  },
  {
    content:
      '【让自己开心】的秘诀就是不搭理一切影响自己情绪的人和事。\n\n不和差点意思的人周旋，我本阳光明媚，不是任何人无聊时的消遣。\n\n所以远离让自己不舒服的关系，~~人生何其短~~，怎么灿烂怎么闪。',
  },
  {
    content:
      '一个人的优点和缺点本就~~无法割裂~~。有【上进心】的人往往强势，情绪稳定的人容易情感漠视，稳重的人略显无趣，随和的人容易软弱，包容的人缺少主见。\n\n当初吸引你的特质，日后也可能成为你厌恶的地方。想要热烈真诚，就要接纳冲动鲁莽；偏爱独立自主，便难走进他的内心。',
  },
  {
    content:
      '人不该困在忙碌里，忽略自己的灵魂。\n\n当懂得人生是用来【体验】而非将就时，属于你的生活才算真正开始。\n\n放下不属于自己的【人和事】，感受风和星月，好好体会生活。',
    footnote: 'Do not go gentle into that good night, and rage at close of day.',
  },
  {
    content:
      '人一定要~~多出去走走~~，去哪儿不重要，重要的是人不能长时间待在同一个地方。\n\n趁阳光温柔，风也自由，跳出眼前的方寸天地，去见不一样的风景，舒展被困住的情绪，在路上慢慢治愈自己。',
  },
  {
    content:
      '慢慢来，谁不是一边受伤一边学会坚强。你走的每一步都算数，时间会给你答案。\n\n生活或许平淡，但热爱从不缺席。愿你眼里有光，心中有暖，~~无惧岁月漫长~~。',
    footnote: 'Whatever is worth doing is worth doing well.',
  },
  // 2026-12 补充：同风格原创 12 条（含 2 条公版英文注脚）
  {
    content: "茶要慢慢喝，路要缓缓走。\n\n日子不必过得太满，留一点空白给风，留一点余闲给自己。\n\n【把生活调成静音】，在无人处，也能听见自己心里的声音。",
  },
  {
    content: "冬天最暖的不是炉火，是有人提醒你“天冷了，多穿点”。\n\n被人惦记着，再长的夜也不会冷。\n\n愿你出门有灯，回家有饭，~~心里有惦记的人~~。",
    season: 'winter',
  },
  {
    content: "古人造字，早已把答案藏进笔画里：忙，是【心亡】；息，是自心。\n\n人一忙，心就远了；停下来喘口气，才听得见自己的心跳。\n\n再要紧的事，也别让心走丢。~~慢慢来~~，才走得远。",
  },
  {
    content: "孤独不是没人陪你，是心里没有自己的位置。\n\n【学会与自己相处】，一个人也能把日子过得热气腾腾：读一本书，泡一壶茶，看一场日落。\n\n当你不再向外索取，内心自会长出力量。",
  },
  {
    content: "叶子落了，不是树的舍弃，是季节的叮嘱。\n\n该告别的，就好好告别；该放下的，就轻轻放下。\n\n万物有时，聚散有时。落下的叶子，是在教我们【轻轻地放手】。",
    footnote: "Nothing gold can stay.",
    season: 'autumn',
  },
  {
    content: "日子偶尔灰暗，但请相信，~~灰是光的影子~~。\n\n天总会亮，花总会开，你担心的事，总会有答案。\n\n【心里有光的人】，走到哪里都是晴天。",
    footnote: "Hope is the thing with feathers that perches in the soul.",
  },
  {
    content: "一盏灯，一杯茶，一本书，就是一整个安稳的夜晚。\n\n读书的意义，是让心在别人的故事里走了一圈，回来时更懂得自己的好。\n\n书里没有黄金屋，却有【一个更辽阔的世界】，和一个更安静的自己。",
  },
  {
    content: "钱是赚出来的，也是~~省出来的~~。\n\n不必羡慕别人的热闹，把小日子过稳，把心情过好，比什么都强。\n\n【手里有余钱，心里不慌】；身上无病，便是人间清福。",
  },
  {
    content: "坐要正，站要直，~~话要少而稳~~。\n\n行住坐卧都是修行，柴米油盐皆是道场。\n\n【把小事做好】，就是最好的人生。",
  },
  {
    content: "月亮不嫌夜黑，星星不嫌天远。\n\n人也要学会在无人喝彩的时候，自己给自己一点掌声。\n\n~~好好睡一觉~~，梦会替你把心事轻轻放下。",
  },
  {
    content: "出去走一走吧，去有风的地方，去有树影的地方。\n\n脚步慢下来，心才跟得上；眼睛亮起来，日子才看得到光。\n\n【走远路的人】，不为抵达哪里，只为路上那个舒展的自己。",
  },
  {
    content: "一年将尽，把遗憾留给旧岁，把【期待】留给新年。\n\n谢谢你今年也认真生活了：辛苦了，也~~好好的~~。\n\n新的一年，愿你眼里有光，手上有事，心里有人，脚下有路。",
    season: 'winter',
  },
  // 季节主题包：春 / 夏 / 秋 / 冬 各 5 条（2026-12 补充；英文注脚为公版名句）
  // 季节主题包 · 春（5 条）
  {
    content: "春风不挑门第，吹到谁家，谁家就开了花。\n\n日子也一样，不挑早晚，【认真过的人】，先等到春天。\n\n慢慢来，所有的种子，都有自己的花期。",
    season: 'spring',
  },
  {
    content: "春天的美，在于万物都有~~重新开始~~的意思。\n\n草可以再绿，花可以再开，人也一样——昨天的遗憾，今天可以重头。\n\n别怕起步晚，【春天从不催促谁】，只负责叫醒。",
    season: 'spring',
  },
  {
    content: "趁春光正好，把心里的窗户打开，让风进来，让光进来。\n\n有些事想不通，就出去走走；有些人放不下，就交给时间。\n\n春天最擅长的事，是【把旧的翻篇，把新的叫醒】。",
    season: 'spring',
  },
  {
    content: "燕子回来的时候，不问去年的风雨，只管衔今年的新泥。\n\n人也该这样：不为过去叹息，只为眼前忙碌。\n\n春天是做事的季节：想种的，现在就种；~~想见的，现在就去见~~。",
    season: 'spring',
  },
  {
    content: "你看那些开在路边的花，没有人鼓掌，也开得那样认真。\n\n开花是花自己的事，不为谁看，也不为谁停。\n\n人也一样：~~认真生活的人~~，自带春光。",
    footnote: "And then my heart with pleasure fills, and dances with the daffodils.",
    season: 'spring',
  },
  // 季节主题包 · 夏（5 条）
  {
    content: "夏天把日子拉得很长，长得足够把一件事做完，把一句话说清。\n\n别辜负这样的白昼——早起一点，多做一点，~~晚上就能睡得更香~~。\n\n热烈的季节，适合【热烈地活】。",
    season: 'summer',
  },
  {
    content: "蝉在树上叫了整个夏天，不为谁听，只为了不辜负这一季。\n\n人也该有一件这样的事：不为掌声，只为喜欢，认真地做下去。\n\n夏天教会我们：~~热爱本身~~，就是意义。",
    season: 'summer',
  },
  {
    content: "一碗凉面，一块西瓜，一把竹椅，树荫底下就是整个夏天。\n\n幸福从来不大，它藏在~~具体的小事~~里：一口凉、一阵风、一片荫。\n\n【把小日子过甜】，就是大本事。",
    season: 'summer',
  },
  {
    content: "草在夏天最像自己——不羡慕树的高，不嫉妒花的香，只管绿得踏实。\n\n人也一样，不必活成别人的样子；你的位置，就是你的天地。\n\n【一片草叶】，也是星辰一样的旅程。",
    footnote: "I believe a leaf of grass is no less than the journey-work of the stars.",
    season: 'summer',
  },
  {
    content: "夏天就要过夏天的样子：吃当季的瓜果，吹当季的风，淋一场当季的雨。\n\n别在夏天想冬天的雪，也别在冬天想夏天的凉——【活在当下这一季】，才是真的活。\n\n四季各有各的好，~~一样都别错过~~。",
    footnote: "Live in each season as it passes; breathe the air, drink the drink, taste the fruit, and resign yourself to the influence of the earth.",
    season: 'summer',
  },
  // 季节主题包 · 秋（5 条）
  {
    content: "秋天是算账的季节：春天种了什么，夏天忙了什么，秋天都会如实告诉你。\n\n但也不必慌——收多收少，都是自己的；【尽了力的人】，秋天都算丰收。",
    season: 'autumn',
  },
  {
    content: "天高了，云淡了，风把树叶一片一片地还给大地。\n\n人也该学学秋天的利落：该收的收，该放的放，~~该翻篇的翻篇~~。\n\n【心里空一点】，才装得下更重要的事。",
    season: 'autumn',
  },
  {
    content: "桂花开了，不声不响，香满了整条巷子。\n\n真正的香，从不张扬；真正厉害的人，也常常安安静静。\n\n学桂花：~~把日子过香~~，不把日子过响。",
    season: 'autumn',
  },
  {
    content: "秋天的果实都懂得低头：越饱满，越谦逊；越成熟，越~~不动声色~~。\n\n麦穗如此，人也如此。\n\n【成熟是一种味道】，像秋天的雾气和果子，温厚而清甜。",
    footnote: "Season of mists and mellow fruitfulness.",
    season: 'autumn',
  },
  {
    content: "叶子落的时候，树没有挽留，叶也没有抱怨，各自身上都带着一整年的光。\n\n离别也可以是体面的：~~好好告别~~，然后各自去成为新的风景。\n\n每一片叶子，都曾对树说过【我认真地绿过】。",
    footnote: "Every leaf speaks bliss to me, fluttering from the autumn tree.",
    season: 'autumn',
  },
  // 季节主题包 · 冬（5 条）
  {
    content: "冬天的好，是简单：一碗热汤，一床厚被，一句“到家了”。\n\n季节越冷，越能看见~~哪些是暖的~~：身子要暖，屋子要暖，人心也要暖。\n\n【把冷交给冬天】，把暖留给自己。",
    season: 'winter',
  },
  {
    content: "雪把大地盖住，不是掩盖，是让土地好好睡一觉。\n\n人也一样：累了就休，困了就睡，不必为“什么都不做”而愧疚。\n\n冬天教我们的第一件事，是【允许自己休息】。",
    season: 'winter',
  },
  {
    content: "炉火不急，慢慢烧，才烧得久；日子不赶，慢慢过，才过得有味。\n\n冬天最适合慢火慢炖：一锅汤，一本书，一个不慌不忙的下午。\n\n【慢一点】，才热得透。",
    season: 'winter',
  },
  {
    content: "腊梅在最冷的时候开，雪越大，香越清。\n\n人也一样：难处不是白挨的，挨过去的，都在心里开成了花。\n\n【冷到极处】，自有暗香。",
    season: 'winter',
  },
  {
    content: "冬天再长，也只是春天的一段路。\n\n雪下藏着麦子，枝上含着芽；所有的沉默，都在悄悄积蓄。\n\n别急着下结论——【熬过冬天的】，都算赢。",
    footnote: "If Winter comes, can Spring be far behind?",
    season: 'winter',
  },
  // 治愈 / 人间清醒 / 人生哲理 素材包（2026-12 补充；通用文案不标季节；英文注脚为公版名句）
  // 治愈（5 条）
  {
    content: "手机没电会响，人没电却只会硬撑。\n\n【允许自己关机一会儿】：累了就歇，困了就睡，情绪满了就哭一场。\n\n~~人不是机器~~，别等坏了才想起保养。",
  },
  {
    content: "不是每天都得是晴天。\n\n允许有【灰扑扑的日子】：不想努力，不想说话，什么都不想干。\n\n就像天下雨，不是天的错——~~情绪来了，让它下完~~，天自己会晴。",
    footnote: "Into each life some rain must fall, some days must be dark and dreary.",
  },
  {
    content: "别再骂自己了：那件没做好的事，换成朋友，你舍不得这样骂他。\n\n【对自己好一点】，像安慰别人那样安慰自己。\n\n~~你和自己的关系~~，是一生最长的关系，别把它处成仇人。",
  },
  {
    content: "把日子过好的秘诀，一半在饭碗里，一半在被窝里。\n\n认真吃好每一顿饭，睡好每一个觉——【身体的委屈，最后都由心情来还】。\n\n~~守住吃睡这两件小事~~，人生就赢了一大半。",
    footnote: "Very little is needed to make a happy life; it is all within yourself, in your way of thinking.",
  },
  {
    content: "幸福不在山顶，在山脚的小摊上：一杯热的，一份刚出锅的，一句“趁热吃”。\n\n大喜的日子不多，【小暖的日子常在】。\n\n~~会数小幸福的人~~，一辈子都富有。",
  },
  // 人间清醒（5 条）
  {
    content: "成年人的社交真相：不回应就是回应，不表态就是表态。\n\n与其在原地反复猜，不如【转身去忙自己的事】。\n\n~~把注意力收回自己身上~~，是最省心的活法。",
  },
  {
    content: "不必逢人解释自己：信你的，不用解释；不信你的，解释也白搭。\n\n【自证是个无底洞】，越解释，越像认罪。\n\n~~把说明的力气省下来~~，拿去过自己的日子。",
    footnote: "This above all: to thine own self be true.",
  },
  {
    content: "人最大的内耗，是替别人写好剧本，再怪人家不照着演。\n\n期待越高，责备越多——【管好自己的期待】，是成年人的必修课。\n\n~~想让谁可靠，都不如让自己可靠~~。",
  },
  {
    content: "别拿自己的幕后，去比别人的台前。\n\n你看见的【光鲜都是剪辑过的】；看不见的地方，人人都有狼狈。\n\n~~比来比去~~，输掉的永远是心情。",
  },
  {
    content: "情绪是有成本的：生一次气，亏一天心情；较一次劲，赔一段关系。\n\n【不划算的账别做】——惹你的人，不值得你加倍支付。\n\n~~止损不止用在股票上~~，也用在心情上。",
  },
  // 人生哲理（5 条）
  {
    content: "答案都在路上，不在起点。\n\n很多事坐着是想不明白的，走着走着就通了——【路会把想不通的，一步步想通】。\n\n~~先出发的人~~，先遇到答案。",
    footnote: "To strive, to seek, to find, and not to yield.",
  },
  {
    content: "普通不等于失败：一粥一饭地过日子，也是了不起的坚持。\n\n不是人人都要活成传奇；【把平凡的日子过出滋味】，就是自己的英雄。\n\n~~了不起的从来不是人生~~，是过日子的人。",
  },
  {
    content: "生活关上一扇门时，很少敲锣打鼓地提醒你。\n\n失去常在暗中，得到也是：多年后回头才看清，那次“可惜”，原来是【绕道护你】。\n\n~~当时只道是寻常~~。",
  },
  {
    content: "世上没有白走的路，也没有白挨的疼。\n\n走过的弯路，会变成认路的本事；挨过的难处，会变成【看人的眼光】。\n\n~~经历从不作废~~，它只是先存着，日后慢慢兑。",
  },
  {
    content: "时间从不急着回答，它只是把答案活给你看。\n\n年轻时非要问个明白的事，【到了岁数，自然就懂了】。\n\n~~别催，别抢~~——人这一生，是慢慢明白的一生。",
  },
  // 治愈 / 人间清醒 / 人生哲理 / 释怀·成长 素材包·第二批（2026-12 补充；通用文案不标季节；英文注脚为公版名句）
  // 治愈（5 条）
  {
    content: "夜再深，回家的人远远看见一盏灯，脚步就轻了。\n\n【给自己也留一盏】：再累的晚上，也别把日子过成全黑。\n\n灯不用很亮，~~亮着就好~~。",
  },
  {
    content: "最舒服的衣服，往往不是新的，是洗软了的那件。\n\n人和人的关系也一样：不必时时刻刻有趣，【处久了不累】，就是好的。\n\n~~合身比好看重要~~，合心比热闹重要。",
  },
  {
    content: "饭要一口一口吃，路要一步一步走——这不是啰嗦，是【日子本来的节奏】。\n\n急着吞下的饭不香，急着赶完的路不踏实。\n\n~~慢不是落后~~，是把自己顾好。",
  },
  {
    content: "不是每一天都要进步，有些日子，原地不退就是了不起。\n\n情绪会低，状态会掉，【允许自己有段不上进的日子】。\n\n~~人是四季，不是机器~~，冬天也要过。",
  },
  {
    content: "难过了，先让自己难过完；哭完了，洗把脸，吃口热的。\n\n情绪是天气，【不是人生】；吃过饭，天就缓过来了。\n\n~~会哭也要会吃饭~~，这才叫会过日子。",
  },
  // 人间清醒（5 条）
  {
    content: "帮忙的规矩：救急不救穷，帮困不帮懒。\n\n【心软要有分寸】：你拉不动一个自己不想站的人。\n\n~~把自己拖下水~~，不叫善良，叫没边界。",
  },
  {
    content: "成年人相处，只筛选，不改造。\n\n想改变一个人的性格，比搬一座山还费劲；【选对人，比改对人省力】。\n\n~~别当谁的救世主~~，过好自己的日子。",
  },
  {
    content: "饭局上的热闹，多半散场就凉了。\n\n真正的朋友不在通讯录的长度里，在【落难时那句“我在”】里。\n\n~~把凑热闹的时间省下来~~，留给值得的人。",
    footnote: "No man is an island, entire of itself; every man is a piece of the continent.",
  },
  {
    content: "看一个人，别听他说了什么，要看他做了什么。\n\n说得漂亮的人多，【做得踏实的人少】；判断人，交给时间。\n\n~~行动才是最诚实的语言~~。",
  },
  {
    content: "天上掉的馅饼，多半是陷阱的盖子。\n\n免费的往往最贵：占过的小便宜，日后【都要加倍还回去】。\n\n~~该花的钱别省~~，不该占的便宜别占。",
  },
  // 人生哲理（5 条）
  {
    content: "潮水涨了会退，退了会涨，海从不为一次涨落较劲。\n\n人也会起落：好运时别得意，低谷时别绝望，【都是一阵潮】。\n\n~~涨落之间~~，海还是海，你还是你。",
  },
  {
    content: "种一棵树最好的时间是十年前，其次是现在。\n\n很多人卡在“太晚了”三个字里，把自己耽误了一辈子。\n\n~~什么时候开始都不晚~~，晚的是永远不开始。",
  },
  {
    content: "水不争高处，只往低处流，流着流着，就成了江河。\n\n人也别急着抢，把该做的做好，【该来的，自然会来】。\n\n~~水到渠成~~，急不来。",
  },
  {
    content: "桃树李树不说话，树下自然被人踩出一条路。\n\n真本事不用天天挂嘴上，【做出样子来】，比说一万句都管用。\n\n~~桃李不言，下自成蹊~~。",
  },
  {
    content: "一粒沙里看世界，一朵花里见春天。\n\n不必去远方找意义——【把眼前的小事做好】，就是活着的样子。\n\n~~日子不在别处~~，就在手边。",
    footnote: "To see a World in a Grain of Sand.",
  },
  // 释怀·成长（5 条）
  {
    content: "原谅别人之前，先原谅自己：你当时已经用自己懂得的，做了最好的决定。\n\n【后知后觉不算错】，是走过的证据。\n\n~~放自己一马~~，日子才过得下去。",
    footnote: "Two roads diverged in a wood, and I—I took the one less traveled by.",
  },
  {
    content: "放下不是忘记，是再想起来，心里不疼了。\n\n有些人有些事，留着也不必再翻，【让它在原地老去】。\n\n~~背了太久的包袱~~，可以放下了。",
  },
  {
    content: "长大，是从学会告别开始的。\n\n有些路只能一个人走，有些人只能送一程——【目送不是失去】，是把彼此还给人海。\n\n~~好好挥手~~，是最后的体面。",
  },
  {
    content: "受过伤的地方，不必急着补，让它慢慢长。\n\n时间不白花，【长出的是新的自己】；疼过的地方，往往最结实。\n\n~~带着旧伤生活~~，是本事，不是遗憾。",
  },
  {
    content: "没有人能替你过日子：饭要自己吃，路要自己走，觉要自己睡。\n\n别人的建议听听就好，【人生是你自己的】；冷暖自知，甘苦自尝。\n\n~~心里安稳~~，比什么都强。",
    footnote: "Nothing can bring you peace but yourself.",
  },
  // ---- 2026-12-31 新增素材包：四季各 3 条（补季节池）+ 通用 8 条 ----
  {
    content: "一场春雨过后，泥土有了香气，枝头冒出新芽。\n\n万物都在悄悄用力，你也别辜负这股劲：【想做的事，现在就开始】。\n\n春天不等人，~~好在它年年都来~~。",
    footnote: "There is no time like Spring, when life's alive in everything.",
    season: 'spring',
  },
  {
    content: "风筝飞得高，不是因为它多有力气，是它懂得借风。\n\n人也一样：顺势而为不是偷懒，是【知道力气该往哪里使】。\n\n逆风时站稳，顺风时~~放手去飞~~。",
    season: 'spring',
  },
  {
    content: "春天播下的种子，不会第二天就开花。\n\n有些努力要等一个季节才看得见，【急不得，也停不得】。\n\n你只管浇水，~~花有花的时间~~。",
    season: 'spring',
  },
  {
    content: "夏天的雨说来就来，噼里啪啦一场，雨停了天更蓝。\n\n情绪也该这样：痛快淋一场，【哭完就放晴】。\n\n别把乌云存着，~~存久了会发霉~~。",
    footnote: "Shall I compare thee to a summer's day?",
    season: 'summer',
  },
  {
    content: "荷叶托着水珠，风一吹，滚来滚去就是不散。\n\n心里有定力的人也这样：外界再晃，【自己不乱】。\n\n~~稳住~~，是一种本事。",
    season: 'summer',
  },
  {
    content: "夏夜的街边摊，烟火气里全是认真生活的人。\n\n一串烧烤、一杯冰饮、一句“老板，老样子”——【日子就是这样热起来的】。\n\n~~人间值得~~，多半在这样的夜里。",
    season: 'summer',
  },
  {
    content: "柿子红了，挂在枝头，像一盏盏小灯笼。\n\n所有的等待都有回音：春天许的愿，【秋天来兑现】。\n\n~~慢慢熟~~，才甜。",
    footnote: "Fall, leaves, fall; die, flowers, away.",
    season: 'autumn',
  },
  {
    content: "秋天适合登高：站得高一点，看得远一点，心里的事就小一点。\n\n很多烦恼不是无解，是【离得太近】。\n\n退后一步，~~天地宽了~~。",
    season: 'autumn',
  },
  {
    content: "把去年的毛衣翻出来，抖一抖，还是软的，还是暖的。\n\n旧物有旧物的好：【陪过你的，都算数】。\n\n~~惜物的人~~，日子不会太差。",
    season: 'autumn',
  },
  {
    content: "冬天夜长，正好围炉夜话：说说这一年，听听身边人。\n\n话不在多，【在有人听】；夜不在长，在心里亮。\n\n~~炉火边的话~~，最暖。",
    footnote: "In the bleak mid-winter, frosty wind made moan.",
    season: 'winter',
  },
  {
    content: "冰面再滑，慢慢走也能过河；越慌，越容易摔。\n\n难走的路都一样：【一步一步，稳稳地来】。\n\n~~慢~~，有时候是最快的办法。",
    season: 'winter',
  },
  {
    content: "年末大扫除，扫掉的不只是灰，还有一年的旧情绪。\n\n该扔的扔，该留的留，【给新年腾个地方】。\n\n~~清清爽爽~~，迎接下一程。",
    season: 'winter',
  },
  {
    content: "清晨的第一杯水，是给身体的问候，也是给自己的信号：新的一天，开始了。\n\n昨天再难，也已经是昨天；【今天有今天的活法】。\n\n~~先喝水~~，再出发。",
    footnote: "Write it on your heart that every day is the best day in the year.",
  },
  {
    content: "给自己做一顿饭，不必丰盛，热乎就行。\n\n洗菜、切菜、下锅——【照顾自己，是最实在的浪漫】。\n\n~~好好吃饭~~，就是好好生活。",
  },
  {
    content: "东西坏了先别扔，修一修，还能陪你很久。\n\n关系也是：有点小毛病，【修一修再用】，比换新的更长情。\n\n~~惜物惜人~~，都是修行。",
  },
  {
    content: "有些话当面说不出口，就写下来吧。\n\n一封信、一张卡片、一条长长的消息——【慢下来的心意，最动人】。\n\n~~写给在乎的人~~，趁还来得及。",
  },
  {
    content: "想不通的时候，就去散步：脚步动起来，脑子就松开了。\n\n很多答案不是想出来的，是【走出来的】。\n\n~~走一走~~，路就宽了。",
    footnote: "The impediment to action advances action.",
  },
  {
    content: "给爸妈打个电话吧，不必有什么事，听听声音就好。\n\n他们要的从来不多：【知道你好好的】，就够了。\n\n~~常联系~~，别等有空。",
  },
  {
    content: "学新东西的时候，笨拙是必经之路。\n\n谁不是从不会到会：【丢脸的次数，就是进步的次数】。\n\n~~先开始~~，再慢慢变好。",
  },
  {
    content: "日子过简单一点：少一点比较，多一点知足；少一点欲望，多一点安稳。\n\n【简单不是将就】，是想清楚了之后的选择。\n\n~~心宽了~~，路就顺了。",
    footnote: "Simplify, simplify.",
  },
];

// 固定种子 ID：并发冷启动时重复播种会因主键冲突被安全跳过
const seedBgId = (i: number) => `preset-bg-${i + 1}`;
const seedQuoteId = (i: number) => `preset-quote-${i + 1}`;

let seeding: Promise<void> | null = null;

// 预设同步版本：预设文案/背景数量组合。新增预设后数量变化，
// 下次访问自动补齐缺失条目（只补缺失、不覆盖已有、跳过用户删过的墓碑条目）。
const SEED_VERSION = `${INITIAL_QUOTES.length}:${BG_SPECS.length}`;

async function syncPresets(): Promise<void> {
  const versionRow = await db.appMeta.findUnique({ where: { key: 'seedVersion' }, select: { value: true } });
  if (versionRow?.value === SEED_VERSION) return; // 版本未变：快速返回，不查素材表

  const [existingQuotes, existingBgs, tombstones] = await Promise.all([
    db.quote.findMany({ select: { id: true, content: true } }),
    db.background.findMany({ select: { id: true, label: true, origin: true } }),
    db.appMeta.findMany({ where: { key: { startsWith: 'deleted:' } }, select: { key: true } }),
  ]);
  const deleted = new Set(tombstones.map((r) => r.key.slice('deleted:'.length)));
  const quoteIds = new Set(existingQuotes.map((q) => q.id));
  // 存量库里部分预设文案是此前经 API 手动补录的（cuid 主键）：按正文去重，避免重复灌入
  const quoteContents = new Set(existingQuotes.map((q) => q.content));
  const bgIds = new Set(existingBgs.map((b) => b.id));
  const presetBgLabels = new Set(existingBgs.filter((b) => b.origin === 'preset').map((b) => b.label));

  let failures = 0;
  for (let i = 0; i < BG_SPECS.length; i++) {
    const id = seedBgId(i);
    const spec = BG_SPECS[i];
    if (bgIds.has(id) || presetBgLabels.has(spec.name) || deleted.has(id)) continue;
    try {
      const buf = await generateWatercolorBg(spec, i);
      await db.background.create({
        data: { id, label: spec.name, origin: 'preset', palette: spec.palette, data: new Uint8Array(buf) },
      });
    } catch (e) {
      // 并发同步主键冲突视为已存在；其余失败记账，版本标记不更新、下次重试
      if ((e as { code?: string })?.code === 'P2002') continue;
      failures++;
      console.error(`[seed] background ${id} sync failed:`, e);
    }
  }
  for (let i = 0; i < INITIAL_QUOTES.length; i++) {
    const id = seedQuoteId(i);
    const q = INITIAL_QUOTES[i];
    if (quoteIds.has(id) || quoteContents.has(q.content) || deleted.has(id)) continue;
    try {
      await db.quote.create({
        data: { id, content: q.content, footnote: q.footnote ?? null, season: q.season ?? null },
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'P2002') continue;
      failures++;
      console.error(`[seed] quote ${id} sync failed:`, e);
    }
  }

  if (failures > 0) {
    throw new Error(`seed sync incomplete: ${failures} item(s) failed`);
  }
  await db.appMeta.upsert({
    where: { key: 'seedVersion' },
    create: { key: 'seedVersion', value: SEED_VERSION },
    update: { value: SEED_VERSION },
  });
  // 兼容旧版 seeded 标记
  await db.appMeta.upsert({
    where: { key: 'seeded' },
    create: { key: 'seeded', value: '1' },
    update: { value: '1' },
  });
}

export async function ensureSeeded(): Promise<void> {
  if (seeding) return seeding;
  seeding = (async () => {
    await ensureSchema(); // 空库（Neon 首次接入）自动建表
    try {
      await syncPresets();
    } catch (e) {
      console.error('[seed] failed:', e);
      seeding = null; // 允许下次重试（版本标记未更新时下次访问会再同步）
    }
  })();
  return seeding;
}
