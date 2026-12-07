import { useEffect, useRef, useState } from "preact/hooks";
import { DEVELOPER_AGENT_DOCUMENT, DEVELOPER_OPENAPI_DOCUMENT } from "@/lib/developer-api";

export default function DeveloperAgentPrompt({ prompt, expanded = false }: { prompt: string; expanded?: boolean }) {
  const preview = useRef<HTMLDetailsElement>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (expanded && preview.current) preview.current.open = true;
  }, [expanded]);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setNotice("智能体提示词已复制。");
    } catch {
      if (preview.current) preview.current.open = true;
      promptField.current?.focus();
      promptField.current?.select();
      setNotice("已选中提示词，请手动复制。");
    }
  }

  return (
    <div class="developer-agent" id="agent-setup">
      <h3>智能体提示词</h3>
      <p>将提示词粘贴到你使用的 AI 智能体，说明要开发的功能。需要实际调用时，在密钥配置中设置 <code>RKGX_API_KEY</code>。</p>
      <div class="developer-actions developer-agent-actions">
        <button type="button" class="btn btn-primary btn-sm" onClick={() => void copyPrompt()}>复制智能体提示词</button>
        <a href={DEVELOPER_OPENAPI_DOCUMENT}>OpenAPI 规范</a>
        <a href={DEVELOPER_AGENT_DOCUMENT}>纯文本</a>
      </div>
      <p class="developer-notice" role="status" hidden={!notice}>{notice}</p>
      <details ref={preview}>
        <summary>预览提示词</summary>
        <textarea ref={promptField} rows={10} value={prompt} readOnly spellcheck={false} aria-label="智能体提示词全文" />
      </details>
    </div>
  );
}
