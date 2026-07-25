/**
 * soul/llm.js — 观澄的大脑
 * StepFun 云端 LLM 客户端，流式输出
 */
import OpenAI from 'openai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 多路径查找 .env（脚本所在目录 + 上级目录）
function findEnv() {
  const candidates = [
    path.join(__dirname, '.env.local'),
    path.join(__dirname, '..', '.env.local'),
    path.join(__dirname, '..', '..', '.env.local'),
    path.join(__dirname, '.env'),
    path.join(__dirname, '..', '.env'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const envPath = findEnv();
if (envPath) {
  dotenv.config({ path: envPath });
}

const STEPFUN_KEY = process.env.OPENAI_API_KEY;
const BASE_URL = process.env.OPENAI_BASE_URL || 'https://api.stepfun.com/v1';
const MODEL = process.env.OPENAI_MODEL || 'step-1o-turbo-vision';

if (!STEPFUN_KEY) {
  const searchPaths = [
    path.join(__dirname, '.env.local'),
    path.join(__dirname, '..', '.env.local'),
    path.join(__dirname, '..', '..', '.env.local'),
    path.join(__dirname, '.env'),
    path.join(__dirname, '..', '.env'),
  ];
  console.error('缺少 OPENAI_API_KEY（在 .env.local 里配置 StepFun key）');
  console.error('已查找路径:\n  ' + searchPaths.map(p => path.resolve(p)).join('\n  '));
  process.exit(1);
}

export const client = new OpenAI({ baseURL: BASE_URL, apiKey: STEPFUN_KEY });
export const MODEL_NAME = MODEL;

/**
 * 流式调用 LLM，每次 yield 一个文本片段
 * @param {Array} messages - OpenAI 格式消息数组
 * @yields {string} 文本片段
 */
export async function* streamChat(messages) {
  const stream = await client.chat.completions.create({
    model: MODEL,
    messages,
    stream: true,
    temperature: 0.8,
    max_tokens: 2000,
  });

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content || '';
    if (delta) yield delta;
  }
}

/**
 * 非流式调用，返回完整文本
 */
export async function complete(messages) {
  const res = await client.chat.completions.create({
    model: MODEL,
    messages,
    temperature: 0.8,
    max_tokens: 2000,
  });
  return res.choices[0]?.message?.content || '';
}
