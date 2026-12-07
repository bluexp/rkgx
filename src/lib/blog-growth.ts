interface GrowthUpdate {
  title: string;
  description: string;
  href?: string;
}

interface GrowthDay {
  date: string;
  updates: GrowthUpdate[];
}

export const registrationMilestone = {
  date: "2026-12-01",
  metrics: [
    { value: 1000, label: "已登录学伴" },
    { value: 814, label: "近 24 小时活跃人数" },
    { value: 2342, label: "全站阅读次数" },
    { value: 1986, label: "全站作答次数" },
  ],
  href: "/blog/first-1000-learners/",
};

export const websiteGrowth: GrowthDay[] = [
  {
    date: "2026-12-07",
    updates: [
      { title: "发布学伴小镇上线手记", description: "博客列表加入文章封面。手记写下小镇陪大家慢慢备考的初衷，也介绍了怎样找学习搭子。", href: "/blog/study-town-launch/" },
      { title: "学伴小镇登上首页", description: "首页可以切换六处户外场景和两间学习室。登录后可点「找自己」、关注学伴或申请结对。微信小程序和公众号二维码默认收起，点标题即可展开。", href: "/#town" },
      { title: "Labs 实验室开放", description: "可以在小镇看近期学习动态，也可以试做关键路径、挣值与完工预测和案例变更控制实验。", href: "/labs/" },
    ],
  },
  {
    date: "2026-12-05",
    updates: [
      { title: "网页上线「我的笔记」", description: "原文划线自动收录，每篇可另写 500 字个人文字。", href: "/me/notes/" },
      { title: "微信小程序 2.0.1 体验版", description: "可浏览同一账号在网页保存的划线和个人文字。真机验证通过。" },
      { title: "开发者中心与开放 API", description: "学伴登录网站后可注册开发者、管理 API 密钥和查看调用用量。首批接口提供教材章节、文章目录、历年试卷及公开样题。正式站验收确认四个接口均可调用，密钥撤销后立即失效。", href: "/developers/" },
      { title: "学伴与教材浏览快照", description: "北京时间 12:18，已登录学伴 2,974 人，累计教材文章浏览 7,656 次。", href: "/#home-overview" },
      { title: "120 篇学习笔记和前 15 篇教材改写版可听朗读", description: "在文章里点「AI 朗读」即可播放，也可以拖动进度或调整倍速。", href: "/study/01/" },
    ],
  },
  {
    date: "2026-12-04",
    updates: [
      { title: "33 道历年案例完成校对", description: "校对 2023 至 2026 年 11 批案例的题面和参考答案，重新分开背景、小问与答案。计算数据和图表要点也整理成网页和小程序上都能逐行阅读的文字。", href: "/exams/cases/" },
      { title: "两站首页显示同一份教材文章浏览统计", description: "在新旧网站读学习笔记和教材改写版，浏览次数会合并统计。同一位读者在 30 分钟内重复打开同一篇，只计一次。", href: "/#home-overview" },
      { title: "好友可用学号确认推荐人", description: "可以分享邀请链接，也可以把学号发给好友。每有一位好友首次确认推荐关系，推荐人获得 0.1 GX。", href: "/me/referrals/" },
    ],
  },
  {
    date: "2026-12-03",
    updates: [
      { title: "新站 xxxtxmgls.com 开放访问", description: "高项自学小站新增国内访问入口，学习笔记、教材改写版、历年真题和案例都可从这里进入。", href: "/" },
      { title: "高项小程序 AI 开发模式通过微信团队评测", description: "1.3.6 版通过 61 条用例中的 59 条，覆盖资料查找、计算专题和在线答题。", href: "/blog/wechat-ai-team-evaluation/" },
      { title: "按学号找学习搭子", description: "登录后可以按学号查找已开放搜索的学伴，关注对方或发出结对申请。", href: "/me/partners/" },
      { title: "可用学分可以兑换 GX", description: "每 1,000 可用学分可兑换 1 GX。求职帖和交友档案分别需要 10 GX 和 2 GX，审核通过时扣除。", href: "/blog/gx-for-career-and-connection/" },
      { title: "备考计划进度可以查看计算说明", description: "在个人中心点「怎么算？」，可以查看各科进度的计算口径。", href: "/blog/exam-readiness/" },
    ],
  },
  {
    date: "2026-12-02",
    updates: [
      { title: "个人中心新增备考计划进度", description: "登录后可查看各科备考进度、薄弱科目和下一步复习建议。", href: "/me/" },
      { title: "题单显示作答次数和最近一次结果", description: "历年真题、原创练习、教材习题和章节题单都能回看作答记录，网页和小程序可用同一账号接着练。", href: "/exams/" },
    ],
  },
  {
    date: "2026-12-01",
    updates: [
      { title: "小站把一起备考的朋友称为学伴", description: "发布办站手记，记录共同自学的理念和学习账号的用途。", href: "/blog/learning-companions/" },
      { title: "首页显示全站统计和个人名次", description: "访客可查看自动刷新的已登录学伴总数和累计教材文章浏览次数。学伴登录后可在同一位置查看自己的累计学分名次。", href: "/#home-overview" },
      { title: "网站时间线和学伴成长档案上线", description: "在博客回看小站的更新，在个人中心查看自己的阅读、作答、错题复习记录和学习里程碑。", href: "/me/growth/" },
      { title: "学分榜增加阅读量和做题量", description: "访客也能查看榜单。阅读量按读过的教材文章篇数去重，做题量按作答次数计算。", href: "/leaderboard/" },
    ],
  },
  {
    date: "2026-11-30",
    updates: [
      { title: "各章原创练习扩充到 576 道", description: "新增 384 道，第 4 版教材 24 章各有 24 道题。做完可以顺着解析和页码回查。", href: "/exams/original/" },
      { title: "历年论文资料上线", description: "整理 2023 至 2026 年 11 批论文题面，提供写作解析和教材定位。", href: "/exams/essays/" },
      { title: "522 篇文章支持扫码接着读", description: "120 篇学习笔记和 402 篇教材改写版各有对应的小程序码。" },
      { title: "好友推荐与头像上线", description: "可以把网站分享给朋友，好友确认推荐人后发放 GX 奖励。个人资料页提供 24 枚可选头像。", href: "/me/referrals/" },
      { title: "国内访问和站内查找提速", description: "优化国内网络下的页面加载，修正搜索排序和改写版目录分页。", href: "/notes/" },
    ],
  },
  {
    date: "2026-11-29",
    updates: [
      { title: "文章能点开术语和图表", description: "正文首次出现的术语可点开查看释义与教材页码。105 篇学习笔记增加教材图表入口，31 篇改写版补入原创图解。", href: "/study/" },
      { title: "真题图表可以和题干对照", description: "49 张图表按 37 道原题整理，能在同一页回查完整题目。", href: "/exams/figures/" },
      { title: "各章练习记录可在首页查看", description: "登录后可以按章查看作答数、答对数和正确率，从练过的章节继续巩固。", href: "/" },
    ],
  },
  {
    date: "2026-11-28",
    updates: [
      { title: "学习笔记按教材重新编排", description: "120 篇笔记按第 4 版教材顺序编号，用小节名称作标题，原有网址可继续访问。", href: "/study/" },
    ],
  },
  {
    date: "2026-11-27",
    updates: [
      { title: "高项自学小站成形", description: "把公众号的学习笔记和教材改写版按章节整理，再和历年真题、案例及错题复习放在一起。", href: "/blog/nine-years-journey/" },
    ],
  },
];

export const wechatGrowth = [
  { date: "2025 年 4 月 5 日", event: "累计发表 100 篇文章" },
  { date: "2020 年 10 月 13 日", event: "关注人数达到 10,000" },
  { date: "2019 年夏", event: "关注人数达到 5,000" },
  { date: "2018 年春", event: "关注人数达到 1,000" },
  { date: "2017 年底", event: "关注人数达到 500" },
  { date: "2017 年 8 月底", event: "迎来第 100 位关注者" },
  { date: "2017 年 8 月 4 日", event: "发出第一篇备考文章" },
  { date: "2017 年 7 月 28 日", event: "注册「信息系统项目管理师」公众号" },
];
