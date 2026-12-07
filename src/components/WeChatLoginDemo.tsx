import { useEffect, useState } from "preact/hooks";

interface Props {
  accountName: string;
  code?: string | null;
  onClose: () => void;
}

const FALLBACK_CODE = "864030";

const STEPS = [
  { id: 0, label: "① 扫码进公众号" },
  { id: 1, label: "② 发送 6 位数字" },
  { id: 2, label: "③ 网页自动登录" },
] as const;

export default function WeChatLoginDemo({ accountName, code, onClose }: Props) {
  const activeCode = code && /^\d{6}$/.test(code) ? code : FALLBACK_CODE;
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [typedCount, setTypedCount] = useState(0);
  const [sent, setSent] = useState(false);
  const [showReply, setShowReply] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    if (paused) return;

    const timers: number[] = [];
    const schedule = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    if (step === 0) {
      setTypedCount(0);
      setSent(false);
      setShowReply(false);
      schedule(() => setStep(1), 2400);
    } else if (step === 1) {
      setTypedCount(0);
      setSent(false);
      setShowReply(false);
      for (let i = 1; i <= activeCode.length; i++) {
        schedule(() => setTypedCount(i), 350 + i * 220);
      }
      schedule(() => {
        setSent(true);
        setTypedCount(0);
      }, 350 + activeCode.length * 220 + 550);
      schedule(() => setStep(2), 350 + activeCode.length * 220 + 1350);
    } else if (step === 2) {
      setSent(true);
      setTypedCount(0);
      setShowReply(false);
      schedule(() => setShowReply(true), 220);
      schedule(() => setStep(0), 4200);
    }

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [step, paused, runKey, activeCode]);

  function jumpTo(target: 0 | 1 | 2) {
    setPaused(false);
    setStep(target);
    setRunKey((k) => k + 1);
  }

  function replay() {
    setPaused(false);
    setStep(0);
    setRunKey((k) => k + 1);
  }

  const inputPreview = activeCode.slice(0, typedCount);

  return (
    <div
      class="card"
      style="max-width:380px;width:100%;margin:0 auto;padding:22px 22px 20px;border-top:3px solid var(--brand);text-align:left;animation:wcDemoPanelIn 0.22s ease-out;"
    >
      <style>{`
        @keyframes wcDemoPanelIn {
          from { opacity: 0; transform: translateX(10px); }
          to { opacity: 1; transform: translateX(0); }
        }
        @keyframes wcScanBeam {
          0% { transform: translateY(0); opacity: 0.25; }
          15% { opacity: 1; }
          85% { opacity: 1; }
          100% { transform: translateY(104px); opacity: 0.25; }
        }
        @keyframes wcMsgIn {
          from { opacity: 0; transform: translateY(8px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes wcCaret {
          0%, 49% { opacity: 1; }
          50%, 100% { opacity: 0; }
        }
        @keyframes wcTapPulse {
          0% { transform: scale(1); }
          50% { transform: scale(0.92); }
          100% { transform: scale(1); }
        }
      `}</style>

      {/* Header */}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span
            style="width:8px;height:8px;border-radius:999px;background:var(--wechat);display:inline-block;box-shadow:0 0 0 3px rgba(7,193,96,0.18);"
            aria-hidden="true"
          />
          <h2 style="margin:0;font-size:0.9375rem;font-weight:700;color:var(--ink-primary);">扫码登录演示</h2>
        </div>

        <div style="display:flex;align-items:center;gap:6px;">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            style="border:1px solid var(--border-hairline);background:var(--bg-subtle);color:var(--ink-secondary);border-radius:999px;padding:3px 9px;font-size:0.71875rem;cursor:pointer;"
          >
            {paused ? "继续" : "暂停"}
          </button>
          <button
            type="button"
            onClick={replay}
            style="border:1px solid var(--border-hairline);background:var(--bg-subtle);color:var(--ink-secondary);border-radius:999px;padding:3px 9px;font-size:0.71875rem;cursor:pointer;"
          >
            重播
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="收起演示"
            title="收起演示"
            style="border:0;background:transparent;color:var(--ink-muted);width:24px;height:24px;border-radius:999px;font-size:1.125rem;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;"
          >
            ×
          </button>
        </div>
      </div>

      {/* Step selector pills */}
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-bottom:14px;">
        {STEPS.map((s) => {
          const active = step === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => jumpTo(s.id)}
              style={`border:1px solid ${
                active ? "rgba(7,193,96,0.45)" : "var(--border-hairline)"
              };background:${
                active ? "rgba(7,193,96,0.1)" : "var(--bg-subtle)"
              };color:${
                active ? "var(--wechat)" : "var(--ink-muted)"
              };border-radius:9px;padding:6px 4px;font-size:0.71875rem;font-weight:${
                active ? "700" : "500"
              };cursor:pointer;transition:all 0.15s;white-space:nowrap;`}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      {/* Realistic Smartphone Frame (9:19.5 iPhone aspect ratio) */}
      <div style="display:flex;justify-content:center;">
        <div
          style="position:relative;width:220px;padding:8px;border-radius:34px;background:linear-gradient(145deg,#2b2c30 0%,#151618 60%,#232428 100%);box-shadow:0 16px 32px rgba(0,0,0,0.22),inset 0 0 0 1px rgba(255,255,255,0.14);"
          aria-label="微信扫码发送6位数字登录演示动画"
        >
          {/* Side hardware buttons */}
          <span
            aria-hidden="true"
            style="position:absolute;left:-2.5px;top:76px;width:2.5px;height:26px;border-radius:2px 0 0 2px;background:#3a3b40;"
          />
          <span
            aria-hidden="true"
            style="position:absolute;left:-2.5px;top:112px;width:2.5px;height:40px;border-radius:2px 0 0 2px;background:#3a3b40;"
          />
          <span
            aria-hidden="true"
            style="position:absolute;right:-2.5px;top:98px;width:2.5px;height:52px;border-radius:0 2px 2px 0;background:#3a3b40;"
          />

          {/* Inner Phone Screen */}
          <div style="border-radius:26px;overflow:hidden;background:#ededed;color:#191919;display:flex;flex-direction:column;">
            {/* Phone Status Bar + Dynamic Island */}
            <div
              style={`height:24px;padding:0 13px;display:flex;align-items:center;justify-content:space-between;font-size:0.59375rem;font-weight:700;position:relative;${
                step === 0 ? "background:#111312;color:#f5f5f5;" : "background:#ededed;color:#191919;"
              }`}
            >
              <span class="tabular">14:17</span>
              <span
                aria-hidden="true"
                style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:54px;height:13px;border-radius:999px;background:#09090a;"
              />
              <span style="display:inline-flex;align-items:center;gap:3px;font-size:0.53125rem;">
                <span>5G</span>
                <span
                  style={`display:inline-block;width:13px;height:7.5px;border-radius:2px;border:1px solid ${
                    step === 0 ? "rgba(255,255,255,0.75)" : "rgba(0,0,0,0.65)"
                  };padding:1px;`}
                >
                  <span
                    style={`display:block;width:80%;height:100%;border-radius:1px;background:${
                      step === 0 ? "#ffffff" : "#191919"
                    };`}
                  />
                </span>
              </span>
            </div>

            {/* WeChat Top Bar */}
            <div
              style={`height:30px;padding:0 10px;display:flex;align-items:center;justify-content:space-between;font-size:0.6875rem;font-weight:600;${
                step === 0
                  ? "background:#111312;color:#ffffff;border-bottom:1px solid rgba(255,255,255,0.06);"
                  : "background:#ededed;color:#191919;border-bottom:1px solid rgba(0,0,0,0.06);"
              }`}
            >
              <span style="font-size:0.875rem;line-height:1;opacity:0.85;">‹</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                {step === 0 ? "扫一扫" : accountName}
              </span>
              {step === 0 ? (
                <span style="font-size:0.59375rem;opacity:0.75;">相册</span>
              ) : (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20c1.5-3.5 4.2-5 7-5s5.5 1.5 7 5" />
                </svg>
              )}
            </div>

            {/* Screen Body */}
            <div style="height:356px;position:relative;display:flex;flex-direction:column;justify-content:space-between;">
              {step === 0 ? (
                /* STAGE 1: Camera Viewfinder Scanning the Real QR Code */
                <div style="flex:1;position:relative;overflow:hidden;background:#0f1210;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;text-align:center;">
                  {/* Real QR code as blurred camera background */}
                  <img
                    src="/media/wechat-qr.jpg"
                    alt=""
                    aria-hidden="true"
                    style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.22;filter:blur(5px) brightness(0.65);transform:scale(1.15);pointer-events:none;"
                  />

                  {/* Crisp Scanner Frame showing the real QR code */}
                  <div style="position:relative;z-index:1;width:122px;height:122px;border-radius:10px;background:#ffffff;padding:7px;box-shadow:0 0 0 999px rgba(10,12,11,0.48),0 10px 24px rgba(0,0,0,0.35);overflow:hidden;">
                    <img
                      src="/media/wechat-qr.jpg"
                      alt=""
                      aria-hidden="true"
                      style="width:100%;height:100%;object-fit:contain;display:block;border-radius:4px;pointer-events:none;"
                    />

                    {/* 4 Green Scanner Corners */}
                    <span style="position:absolute;top:0;left:0;width:15px;height:15px;border-top:3px solid #07c160;border-left:3px solid #07c160;border-radius:4px 0 0 0;" />
                    <span style="position:absolute;top:0;right:0;width:15px;height:15px;border-top:3px solid #07c160;border-right:3px solid #07c160;border-radius:0 4px 0 0;" />
                    <span style="position:absolute;bottom:0;left:0;width:15px;height:15px;border-bottom:3px solid #07c160;border-left:3px solid #07c160;border-radius:0 0 0 4px;" />
                    <span style="position:absolute;bottom:0;right:0;width:15px;height:15px;border-bottom:3px solid #07c160;border-right:3px solid #07c160;border-radius:0 0 4px 0;" />

                    {/* Sweeping green laser beam */}
                    <div
                      style="position:absolute;top:8px;left:6px;right:6px;height:2.5px;background:linear-gradient(90deg,transparent,#07c160,#7dffb3,#07c160,transparent);box-shadow:0 0 12px 2px rgba(7,193,96,0.8);animation:wcScanBeam 1.6s ease-in-out infinite;"
                    />
                  </div>

                  <div style="position:relative;z-index:1;margin-top:20px;font-size:0.6875rem;font-weight:600;color:#ffffff;text-shadow:0 1px 4px rgba(0,0,0,0.6);">
                    对准左侧二维码扫一扫
                  </div>
                  <div style="position:relative;z-index:1;margin-top:4px;font-size:0.625rem;color:rgba(255,255,255,0.78);">
                    进入「{accountName}」对话框
                  </div>
                </div>
              ) : (
                /* STAGE 2 & 3: WeChat Official Account Chat */
                <>
                  <div style="flex:1;padding:10px 8px 8px;overflow:hidden;display:flex;flex-direction:column;gap:8px;background:#ededed;">
                    <div style="text-align:center;font-size:0.5625rem;color:#999;">刚刚</div>

                    {sent && (
                      <div style="display:flex;justify-content:flex-end;align-items:flex-start;gap:5px;animation:wcMsgIn 0.24s ease-out;">
                        <div
                          class="mono tabular"
                          style="background:#95ec69;color:#111;padding:5px 8px;border-radius:6px;font-size:0.78125rem;font-weight:600;letter-spacing:0.06em;box-shadow:0 1px 1px rgba(0,0,0,0.04);"
                        >
                          {activeCode}
                        </div>
                        <div
                          style="width:22px;height:22px;border-radius:4px;background:linear-gradient(135deg,#3b82f6,#60a5fa);color:#fff;font-size:0.59375rem;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;"
                        >
                          我
                        </div>
                      </div>
                    )}

                    {step === 2 && showReply && (
                      <div style="display:flex;justify-content:flex-start;align-items:flex-start;gap:5px;animation:wcMsgIn 0.28s ease-out;">
                        <div
                          style="width:22px;height:22px;border-radius:999px;background:#ffffff;border:1.5px solid #115e3c;color:#115e3c;font-size:0.59375rem;font-weight:800;display:flex;align-items:center;justify-content:center;flex-shrink:0;"
                        >
                          高
                        </div>
                        <div style="background:#ffffff;color:#191919;padding:7px 8px;border-radius:6px;font-size:0.625rem;line-height:1.5;text-align:left;max-width:154px;box-shadow:0 1px 2px rgba(0,0,0,0.04);">
                          <div>✅ {activeCode} 验证成功，请返回网页（2 秒内自动登录）。</div>
                          <div style="margin-top:2px;">下次登录：</div>
                          <div>• 同一浏览器 180 天免登</div>
                          <div>• 换设备或重登时，直接发送网页最新 6 位数字即可 注：每次扫码都需要输入6位数字哦</div>
                        </div>
                      </div>
                    )}

                    {step === 2 && showReply && (
                      <div
                        style="margin-top:auto;align-self:center;background:#07c160;color:#fff;font-size:0.625rem;font-weight:600;padding:3px 9px;border-radius:999px;box-shadow:0 4px 12px rgba(7,193,96,0.32);animation:wcMsgIn 0.3s ease-out;"
                      >
                        ✓ 网页端已自动完成登录
                      </div>
                    )}
                  </div>

                  <div style="height:36px;padding:4px 6px;background:#f7f7f7;border-top:1px solid rgba(0,0,0,0.06);display:flex;align-items:center;gap:4px;">
                    <div
                      class="mono tabular"
                      style="flex:1;height:26px;background:#ffffff;border-radius:5px;padding:0 6px;display:flex;align-items:center;font-size:0.71875rem;font-weight:600;letter-spacing:0.06em;color:#191919;border:1px solid rgba(0,0,0,0.06);overflow:hidden;"
                    >
                      {inputPreview ? (
                        <>
                          <span>{inputPreview}</span>
                          <span style="display:inline-block;width:1.5px;height:12px;background:#07c160;margin-left:2px;animation:wcCaret 0.9s infinite;" />
                        </>
                      ) : (
                        <span style="font-family:var(--font-sans);font-size:0.59375rem;font-weight:400;letter-spacing:0;color:#9a9a9a;white-space:nowrap;">
                          输入左侧 6 位数字…
                        </span>
                      )}
                    </div>
                    <div
                      style={`height:26px;padding:0 8px;border-radius:5px;font-size:0.65625rem;font-weight:600;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all 0.15s;${
                        typedCount === activeCode.length
                          ? "background:#07c160;color:#fff;animation:wcTapPulse 0.45s ease-in-out;"
                          : typedCount > 0
                          ? "background:#07c160;color:#fff;"
                          : "background:#e5e5e5;color:#999;"
                      }`}
                    >
                      发送
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Bottom Home Indicator Bar */}
            <div
              style={`height:14px;display:flex;align-items:center;justify-content:center;${
                step === 0 ? "background:#0f1210;" : "background:#f7f7f7;"
              }`}
            >
              <span
                aria-hidden="true"
                style={`width:72px;height:3.5px;border-radius:999px;background:${
                  step === 0 ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.22)"
                };`}
              />
            </div>
          </div>
        </div>
      </div>

      <p style="margin:12px 0 0;font-size:0.75rem;color:var(--ink-muted);text-align:center;line-height:1.55;">
        注：每次扫码重登，都需发送左侧最新的 <strong style="color:var(--ink-secondary);">6 位数字</strong>。
      </p>
    </div>
  );
}
