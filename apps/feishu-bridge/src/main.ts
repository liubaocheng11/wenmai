import { Client, WSClient, EventDispatcher } from '@larksuiteoapi/node-sdk';
import { parseIntent, formatEvent, HELP_TEXT, type FeishuIntent } from '@wenmai/feishu';

const APP_ID = process.env.WENMAI_FEISHU_APP_ID ?? '';
const APP_SECRET = process.env.WENMAI_FEISHU_APP_SECRET ?? '';
const WORKER = process.env.WENMAI_WORKER_URL ?? 'http://localhost:4319';
const DEFAULT_CHAT = process.env.WENMAI_FEISHU_CHAT_ID ?? '';

if (!APP_ID || !APP_SECRET) {
  console.error('缺少 WENMAI_FEISHU_APP_ID / WENMAI_FEISHU_APP_SECRET，无法连接飞书。请配置后重试。');
  process.exit(0);
}

const client = new Client({ appId: APP_ID, appSecret: APP_SECRET });
let lastChatId = DEFAULT_CHAT;

async function sendText(chatId: string, text: string): Promise<void> {
  if (!chatId) return;
  try {
    await client.im.v1.message.create({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: chatId, msg_type: 'text', content: JSON.stringify({ text }) },
    });
  } catch (e) {
    console.error('[feishu] 回执发送失败：', e instanceof Error ? e.message : e);
  }
}

async function callWorker(path: string, method: 'GET' | 'POST', body?: unknown): Promise<any> {
  const res = await fetch(`${WORKER}${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json().catch(() => ({}));
}

async function handleIntent(intent: FeishuIntent): Promise<string> {
  switch (intent.kind) {
    case 'directive':
      await callWorker('/steer', 'POST', { type: 'directive', payload: { text: intent.text } });
      return `🎚 已记下导向：${intent.text}`;
    case 'pause':
      await callWorker('/steer', 'POST', { type: 'pause', payload: {} });
      return '⏸ 已入队暂停（下次检查点生效）';
    case 'revise':
      await callWorker('/steer', 'POST', { type: 'revise', payload: { sceneId: intent.sceneId, instruction: intent.instruction } });
      return `🔧 已入队修订：场景 ${intent.sceneId}`;
    case 'start': {
      const r = await callWorker('/start', 'POST', intent.maxScenes ? { maxScenes: intent.maxScenes } : {});
      return r?.accepted ? `▶️ 开始写作${intent.maxScenes ? `（最多 ${intent.maxScenes} 场景）` : ''}` : '（worker 未接受，可能已在运行）';
    }
    case 'status': {
      const s = await callWorker('/status', 'GET');
      if (s?.error) return `ℹ️ ${s.error}`;
      return `📊 状态 ${s.running ? '写作中' : '空闲'}｜已写 ${s.scenesWritten} 场景｜token 入${s.inputTokens}/出${s.outputTokens}` +
        (s.directives?.length ? `\n活跃导向：${s.directives.join('；')}` : '');
    }
    case 'help':
      return HELP_TEXT;
    case 'unknown':
      return '没听懂～发 /帮助 看用法，或直接发一句话作为写作导向。';
  }
}

function extractText(contentJson: string): string {
  try {
    const parsed = JSON.parse(contentJson) as { text?: string };
    return (parsed.text ?? '').replace(/@_user_\d+/g, '').trim();
  } catch {
    return '';
  }
}

async function subscribeEvents(): Promise<void> {
  for (;;) {
    try {
      const res = await fetch(`${WORKER}/events`);
      if (!res.body) throw new Error('无响应体');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
          if (!dataLine) continue;
          try {
            const evt = JSON.parse(dataLine.slice(5).trim());
            const msg = formatEvent(evt);
            if (msg && lastChatId) void sendText(lastChatId, msg);
          } catch {
            /* 忽略非 JSON */
          }
        }
      }
    } catch (e) {
      console.error('[feishu] /events 连接断开，5s 后重连：', e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

async function main() {
  const dispatcher = new EventDispatcher({}).register({
    'im.message.receive_v1': async (data: any) => {
      const chatId: string = data?.message?.chat_id ?? '';
      if (chatId) lastChatId = chatId;
      if (data?.message?.message_type !== 'text') {
        await sendText(chatId, '目前只支持文本消息～发 /帮助 看用法。');
        return;
      }
      const text = extractText(data?.message?.content ?? '{}');
      const intent = parseIntent(text);
      try {
        const reply = await handleIntent(intent);
        await sendText(chatId, reply);
      } catch (e) {
        await sendText(chatId, `⚠️ 处理失败：${e instanceof Error ? e.message : e}`);
      }
    },
  });

  const wsClient = new WSClient({ appId: APP_ID, appSecret: APP_SECRET });
  void subscribeEvents();
  await wsClient.start({ eventDispatcher: dispatcher });
  console.log(`wenmai 飞书 bridge 已连接（worker ${WORKER}）`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
