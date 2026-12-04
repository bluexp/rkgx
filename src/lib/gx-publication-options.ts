export const GX_PUBLICATIONS = {
  career: { label: "求职", action: "发布求职", cost: 10, summary: "展示求职意向与项目经验" },
  social: { label: "交友", action: "发布交友档案", cost: 2, summary: "介绍自己，认识同城和同行学伴" },
} as const;

export type GxPublicationKind = keyof typeof GX_PUBLICATIONS;
