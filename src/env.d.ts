/// <reference types="astro/client" />
/// <reference path="../worker-configuration.d.ts" />

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

interface Env {
  WECHAT_MINIAPP_APP_ID?: string;
  WECHAT_MINIAPP_APP_SECRET?: string;
}

declare namespace App {
  interface Locals extends Runtime {
    user?: {
      id: string;
      nickname: string;
      avatarUrl: string;
      role: string;
      targetExam: string;
      dailyGoal: number;
      pointsBalance: number;
      pointsLifetime: number;
      checkinStreak: number;
      lastCheckinDate: string;
    } | null;
  }
}
