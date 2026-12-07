const posterFile = "gaoxiang-essay-expert-v1.1.4.png";

export const essayExpert = {
  name: "高项论文专家",
  shareUrl: "https://www.workbuddy.cn/share/asset?shareCode=tmGZiLlQJHjjxnq6nxYHjC&sig=CZzCV0ketzmOKodi",
  poster: {
    file: posterFile,
    url: `/media/workbuddy/${posterFile}`,
    label: "高项论文专家的 WorkBuddy 微信小程序码",
    caption: "用微信扫一扫，打开高项论文专家。",
    width: 652,
    height: 848,
  },
  intro: "按题目写完整论文，把项目素材或提纲扩写成稿，也可批改初稿和对照改稿。连接资料库后，可查历年题面、写作解析和第四版教材页码。",
  credit: "本专家与墨菲的书房网络科技（沈阳）有限公司联合开发。",
  steps: [
    "在 WorkBuddy 打开专家。如有提示，连接「高项论文资料库」。",
    "可直接发题面。连接后也可发题名或考期与批次。",
    "想看范文可只发题目或主题。想用自己的项目写作，请附项目素材或提纲。批改可先发一段正文。",
  ],
  modes: [
    { title: "拆题与提纲", description: "连接资料库后，结合教材要点和真实项目经历，梳理每段要回答的问题与证据。" },
    { title: "写完整论文", description: "提供项目素材或提纲，按题目要求扩写成全文。只给题目或主题时，可生成用虚构项目示范的原创范文。" },
    { title: "批改初稿", description: "发题面和初稿。专家引用正文核对分项要求、本人职责、决策与结果，指出优先修改处。" },
    { title: "对照改稿", description: "提交同题初稿与改稿并标明稿次，检查上次的缺口补到了什么程度。" },
    { title: "复盘已交卷的新题", description: "交卷后提交新题、新稿和上次首稿，评估本次作答并检查薄弱点是否再次出现。" },
  ],
};
