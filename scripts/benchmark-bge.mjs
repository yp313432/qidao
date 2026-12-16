// Compile BgeEncoder.java and scripts/bge/Bench.java into a folder with ort.jar (1.22.0), vocab.txt and model_quantized.onnx. Run node scripts/benchmark-bge.mjs <folder>.
import { execFileSync } from "node:child_process";
import { hybridResults } from "../src/lib/remote-recall.ts";
import { recallMemories } from "../src/lib/recall.ts";
const docs = [
  "她做调查时最怕被陌生人拒绝，后来改用匿名投票。",
  "她下夜班后很难睡着，即使身体很累。",
  "她给自己的聊天应用取名 Yisle。",
  "她以前喜欢喝拿铁，现在改喝无糖红茶了。",
  "上次说好等雨停了再一起去书店。",
  "导师要求修改开题报告里的研究背景和实验流程。",
  "她不喜欢有人在她忙的时候催她回消息。",
  "项目的记忆界面是一片淡紫和浅金色的星云。",
  "她不吃香菜，点面的时候会让老板去掉。",
  "她在海边捡了一颗浅蓝色的贝壳。",
  "她喜欢早晨起来看书，尤其喜欢科幻小说。",
  "她给猫咪起名叫奶茶。",
  "她下周三要去医院上白班。",
  "她的毕业论文选题是太极拳与身体平衡。",
  "他喜欢在咖啡店里写日记。",
  "他记得她在下雨天容易心情不好。",
];
const calibration = [
  [1, "刚下夜班又睡不着"],
  [2, "Yisle"],
  [13, "论文选题"],
  [8, "我不吃什么？"],
  [0, "为什么当时没选发问卷？"],
  [3, "我最近换成喝什么了？"],
  [4, "天气放晴后咱俩约好去哪儿来着？"],
  [5, "老师打回来的是哪两部分？"],
  [6, "加班的时候一直被追着问怎么不理人，真的很烦"],
  [7, "存放回忆的那个页面配色是什么？"],
  [9, "上回在沙滩上带走了什么纪念品？"],
  [11, "家里那只毛孩子叫什么？"],
  [12, "下个星期哪天不用值大夜？"],
  [10, "我一般什么时候阅读？"],
  [14, "他习惯在哪里记录一天的生活？"],
  [15, "阴天会影响我的情绪吗？"],
  [-1, "手机还有多少电？"],
  [-1, "帮我算一下三乘七"],
  [-1, "明天去修自行车"],
  [-1, "我想换一个新键盘"],
];
const holdout = [
  [8, "吃面时要让店员别加哪样东西？"],
  [1, "通宵工作之后为什么还不能马上休息？"],
  [2, "我们做的那个 app 最后叫啥？"],
  [3, "现在点饮料还选拿铁吗？"],
  [4, "那次下雨耽搁了什么计划？"],
  [5, "开题被要求返工，具体哪里不合格？"],
  [6, "对方一直追问我为什么不回，我会开心吗？"],
  [7, "回忆在界面上画成了什么形状？"],
  [9, "海边捡到的东西是什么颜色的？"],
  [10, "她平常爱看哪类小说？"],
  [11, "小猫的名字和哪种饮料一样？"],
  [12, "下周去医院值班是什么时候？"],
  [13, "毕业设计和哪种传统运动有关？"],
  [14, "谁会在咖啡馆里写点日常？"],
  [15, "为什么一下雨就容易不开心？"],
  [0, "做研究时她最害怕别人怎么回应？"],
  [-1, "我的鞋穿多大码？"],
  [-1, "今晚的火车几点出发？"],
  [-1, "最近看了哪部电影？"],
  [-1, "路由器密码是多少？"],
];
for (const tests of [calibration, holdout]) {
  const input = [...docs.map((t) => "!" + t), ...tests.map(([, q]) => "?" + q)].join("\n") + "\n";
  const vec = execFileSync("java", ["-cp", ".:ort.jar", "com.yanping.qidao.Bench"], {
    input,
    cwd: process.argv[2] || ".",
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((x) => JSON.parse(x));
  const list = docs.map((content, i) => ({ id: String(i), content }));
  let hits = 0,
    raw = 0,
    basic = 0,
    neg = 0;
  for (const [i, [target, q]] of tests.entries()) {
    const v = vec[i + docs.length];
    const order = docs
      .map((_, j) => [j, vec[j].reduce((a, x, k) => a + x * v[k], 0)])
      .sort((a, b) => b[1] - a[1]);
    const local = (await recallMemories(q, { list, semantic: false, hybrid: true, limit: 6 }))
      .items;
    const hybrid = hybridResults(list, vec.slice(0, docs.length), v, local, 0.4, 3);
    if (target >= 0) {
      if (order[0][0] === target) raw++;
      if (Number(local[0]?.memory.id) === target) basic++;
      if (Number(hybrid[0]?.memory.id) === target) hits++;
    } else if (!hybrid.length) neg++;
    console.log(q, target, hybrid.map((h) => h.memory.id + "@" + h.score.toFixed(3)).join(" "));
  }
  console.log({ basic, raw, hits, neg });
}
