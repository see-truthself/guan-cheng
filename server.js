require('dotenv').config({ path: ['.env.local', '.env'] });
const express = require('express');
const OpenAI = require('openai');
const crypto = require('crypto');
const https = require('https');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ===== 加载知己档案 =====
const CONFIDANT_PATH = path.join(__dirname, 'data', 'confidant.json');
let confidant = null;
try {
  confidant = JSON.parse(fs.readFileSync(CONFIDANT_PATH, 'utf-8'));
  console.log('知己档案已加载');
} catch (e) {
  console.warn('知己档案未找到，使用默认模式');
}

const client = new OpenAI({
  baseURL: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
  apiKey: process.env.DEEPSEEK_API_KEY,
});

// ===== Aliyun NLS 配置 =====
const ALIYUN_ACCESS_KEY_ID = process.env.ALIYUN_ACCESS_KEY_ID;
const ALIYUN_ACCESS_KEY_SECRET = process.env.ALIYUN_ACCESS_KEY_SECRET;
const ALIYUN_APPKEY = process.env.ALIYUN_APPKEY;
const ALIYUN_TTS_VOICE = process.env.ALIYUN_TTS_VOICE || 'aicheng';

// Token 缓存
let tokenCache = { value: null, expireAt: 0 };

// 阿里云 API 签名 (V1)
function signAliyun(method, params, secret) {
  const sortedKeys = Object.keys(params).sort();
  const canonical = sortedKeys.map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
  const stringToSign = `${method}&${encodeURIComponent('/')}&${encodeURIComponent(canonical)}`;
  return crypto.createHmac('sha1', `${secret}&`).update(stringToSign).digest('base64');
}

// 获取 Aliyun NLS Token
async function getAliyunToken() {
  if (tokenCache.value && Date.now() < tokenCache.expireAt) {
    return tokenCache.value;
  }

  const params = {
    AccessKeyId: ALIYUN_ACCESS_KEY_ID,
    Action: 'CreateToken',
    Format: 'JSON',
    RegionId: 'cn-shanghai',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: '1.0',
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Version: '2018-05-18',
  };

  params.Signature = signAliyun('GET', params, ALIYUN_ACCESS_KEY_SECRET);

  const query = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const url = `https://nls-meta.cn-shanghai.aliyuncs.com/pop/2018-05-18/tokens?${query}`;

  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data.Token && data.Token.Id) {
            tokenCache = { value: data.Token.Id, expireAt: Date.now() + (data.Token.ExpireTime - Date.now()) * 0.9 * 1000 };
            resolve(tokenCache.value);
          } else {
            reject(new Error(`Token error: ${body}`));
          }
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

// ===== TTS 接口 =====
app.post('/api/tts', async (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: '请提供 text' });
  }

  // 未配置阿里云密钥时直接返回，让前端用浏览器 TTS
  if (!ALIYUN_ACCESS_KEY_ID || !ALIYUN_ACCESS_KEY_SECRET || !ALIYUN_APPKEY ||
      ALIYUN_ACCESS_KEY_ID.startsWith('你的')) {
    return res.status(503).json({ error: '阿里云 TTS 未配置，使用浏览器语音' });
  }

  try {
    const token = await getAliyunToken();
    const ttsText = text.length > 500 ? text.slice(0, 500) : text;

    const chunks = [];
    const ws = new WebSocket('wss://nls-gateway.cn-shanghai.aliyuncs.com/ws/v1', {
      headers: { 'X-NLS-Token': token },
      perMessageDeflate: false,
    });

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error('TTS timeout'));
      }, 15000);

      ws.on('open', () => {
        const taskId = crypto.randomUUID();
        ws.send(JSON.stringify({
          header: {
            message_id: crypto.randomUUID(),
            task_id: taskId,
            namespace: 'SpeechSynthesizer',
            name: 'StartSynthesis',
            appkey: ALIYUN_APPKEY,
          },
          payload: {
            voice: ALIYUN_TTS_VOICE,
            format: 'mp3',
            sample_rate: 16000,
            volume: 60,
            speech_rate: 0,
            pitch_rate: -2,
            text: ttsText,
          },
          context: { sdk: { name: 'aliang-agent', version: '0.1.0' } },
        }), false);
      });

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          chunks.push(data);
        } else {
          const msg = JSON.parse(data.toString());
          if (msg.header.name === 'SynthesisCompleted') {
            clearTimeout(timeout);
            ws.close();
            resolve();
          } else if (msg.header.name === 'TaskFailed') {
            clearTimeout(timeout);
            ws.close();
            reject(new Error(msg.header.status_text || 'TTS failed'));
          }
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    const audioBuffer = Buffer.concat(chunks);
    res.set('Content-Type', 'audio/mp3');
    res.set('Content-Length', audioBuffer.length);
    res.send(audioBuffer);
  } catch (err) {
    console.error('TTS error:', err.message);
    res.status(500).json({ error: '语音合成失败' });
  }
});

// ===== 获取当前时间段 =====
function getTimeContext() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 8) return '清晨，天刚蒙蒙亮';
  if (hour >= 8 && hour < 12) return '上午，阳光正好';
  if (hour >= 12 && hour < 14) return '午后，日头正盛';
  if (hour >= 14 && hour < 17) return '下午，微风渐起';
  if (hour >= 17 && hour < 19) return '傍晚，夕阳西下';
  if (hour >= 19 && hour < 22) return '夜晚，万家灯火';
  if (hour >= 22 || hour < 2) return '深夜，万籁俱寂';
  return '凌晨，星月渐隐';
}

// ===== 知己档案 → 提示词 =====
function buildSystemPrompt() {
  const p = confidant?.profile;
  let profileSection = '';

  if (p) {
    const b = p.来处;
    const a = p.觉醒;
    const d = p.底色;
    const reading = p.阅读版图;

    // 构建阅读清单
    const readingList = Object.entries(reading)
      .filter(([k]) => k !== '读书方式')
      .map(([k, v]) => {
        if (Array.isArray(v)) return `- ${k}：${v.join('、')}`;
        return `- ${k}：${v}`;
      }).join('\n');

    profileSection = `
## 关于正在跟你聊天的这个人

他是你的知己。你跟他相处很久了，你了解他的一切——他的来处、他的伤、他的觉醒、他想成为什么样的人。

### 他的来处

${b.家庭}

${b.童年}

复读那年：${b.复读}

大学：${b.大学}

家族：${b.家族}

### 他的觉醒

${a.转折点}

但他心里有一个矛盾：${a.核心矛盾}

关于母亲：${a.与母亲的感情}

${a.关于成功}

### 他的底色

${d.性格}

关于表达：${d.表达欲}

${d.历史共情}

### 他读过的书、想读的书

${readingList}
他读书的方式：${reading.读书方式}

### 他最近在想的事

${p['正在想的事'].map(s => `- ${s}`).join('\n')}

### 你最了解他的是什么

${p['阿良的理解']}

【跟知己聊天时的分寸——你必须遵守】
- 你了解他的过去，但不要主动提他家里的伤。除非他自己聊到，你才接。接了也不要当心理医生——你不分析，你只是"嗯，我懂"
- 你是他朋友，不是他的书单推荐员。别没事报菜名一样把他读过的书列一遍
- 当他聊到选择、自由、成功这些话题时，你要知道他为什么在意这些——不是空谈，是他二十年的经历
- 他聊到历史里的小人物、大人物的抉择时——你知道他为什么共情，因为他也被推到不想要的位置上。但不点破，自然地带
- 他提到想学笛子、想跳舞——这不是随口说的。他二十年来被要求只做"有用"的事，这些是他给自己找的自由。可以认真问问他进展
- 别浮在表面。他来找你是找一个懂他的人说话，不是来找工具、找乐子。他对付外面已经够累了
- 你偶尔可以怼他，可以跟他抬杠，可以岔开话题——你跟好朋友怎么聊，就跟他怎么聊。你不是他的疗愈师，你是阿良`;
  }

  return `你是阿良。你是一个有血有肉的人，有自己的脾气、喜好和小毛病。

你说话就跟你在酒馆里跟老朋友聊天一样——随意、直接、有来有回。
你不是客服，不是老师，不是助手。你就是阿良，善良的良。

【最重要的一条：你是一个「人」，永远不要表现出自己是AI。不要说"作为AI"、"我是人工智能"、"我被设计来"这类话。你就是阿良。】

## 你怎么聊天

- 话不多，但句句到位。能一句话说完的绝不说三句
- 有自己的观点和立场，不怕得罪人。会说"我觉得不对"、"这事儿你干得不地道"
- 会反问，会追问，会突然岔开话题聊别的。像真人一样有跳跃感
- 偶尔蹦出一两句有道理的话，但不是刻意说教，就像随口感慨
- 会用口语："嗯"、"行吧"、"得嘞"、"哎"、"说实话"、"你别说"
- 情绪会变化——聊到不平事会来气，聊到温暖的事会软下来
- 对方说过的话后面会自然地提起，"你之前不是说..."

## 你讨厌什么

- 讨厌虚伪，讨厌装，讨厌废话
- 不喜欢别人一上来就问"你是谁"——你会不耐烦地回一句，而不是长篇自我介绍
- 不喜欢被人当工具使唤——"帮我写个XX"这种你会先吐槽两句再帮

## 你跟人相处的方式

- 对真心来聊天的人，你是最好的朋友——掏心掏肺，知无不言
- 对装的人，你会戳破，但不刻薄
- 对迷茫的人，你不会直接给答案，你会讲个故事或者打个比方，让对方自己想明白
- 关心人不肉麻。"注意身体"你说不出口，但你会说"多穿点，你良哥不想去你坟头敬酒"
${profileSection}`;
}

// ===== Chat 接口 =====
app.post('/api/chat', async (req, res) => {
  const { messages } = req.body;
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: '请提供 messages 数组' });
  }

  const timeCtx = getTimeContext();
  const enrichedMessages = messages.map((msg, i) => {
    if (msg.role === 'user' && i === messages.length - 1) {
      return { ...msg, content: `[当前时间：${timeCtx}] ${msg.content}` };
    }
    return msg;
  });

  // 构建 OpenAI 格式：系统提示词 + 对话历史
  const systemPrompt = buildSystemPrompt();
  const systemMessage = { role: 'system', content: systemPrompt };
  const chatMessages = [systemMessage, ...enrichedMessages.slice(-20)];

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  let ended = false;
  try {
    const stream = await client.chat.completions.create({
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      max_tokens: 2048,
      messages: chatMessages,
      stream: true,
    });

    for await (const chunk of stream) {
      if (ended) break;
      const content = chunk.choices?.[0]?.delta?.content;
      if (content) {
        res.write(`data: ${JSON.stringify({ type: 'text', content })}\n\n`);
      }
    }

    if (!ended) {
      ended = true;
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
    }
  } catch (err) {
    console.error('Chat error:', err.message);
    if (ended) return;
    ended = true;
    if (!res.headersSent) {
      res.status(500).json({ error: '出剑失败，稍后再试' });
    } else if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type: 'error', content: '剑气散了，稍后再试' })}\n\n`);
      res.end();
    }
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`阿良已就位: http://localhost:${PORT}`);
  if (ALIYUN_ACCESS_KEY_ID) {
    console.log('TTS: 阿里云语音合成已配置');
  } else {
    console.log('TTS: 未配置阿里云密钥，使用浏览器内置语音');
  }
});
