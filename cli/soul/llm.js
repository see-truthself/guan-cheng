/**
 * soul/llm.js — ESM 适配器，委派到共享 lib/llm.js（CJS）
 */
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const lib = require_('../../lib/llm.js');

export const client = lib.client;
export const MODEL_NAME = lib.MODEL;
export const { streamChat, streamRaw, complete } = lib;
