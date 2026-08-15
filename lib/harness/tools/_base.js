/**
 * lib/harness/tools/_base.js — Tool 基类
 *
 * 每个工具继承此类，实现 name / description / tag / run。
 * 加新工具 = 新建一个文件，不改任何其他代码。
 */
class Tool {
  /** 工具名（小写英文，如 'shell'、'browser'）*/
  get name() { throw new Error('Tool.name 必须覆盖'); }

  /** 一句话描述，自动注入 system prompt */
  get description() { throw new Error('Tool.description 必须覆盖'); }

  /** CLI 文本标签（大写，如 'SHELL'、'BROWSER'）*/
  get tag() { return this.name.toUpperCase(); }

  /** JSON Schema，预留原生 function calling 用 */
  get inputSchema() {
    return {
      type: 'object',
      properties: { input: { type: 'string', description: this.description } },
      required: ['input'],
    };
  }

  /**
   * 执行工具。子类必须实现。
   * @param {string} input - 用户/LLM 传入的参数字符串
   * @returns {Promise<string>} 工具结果文本，永不抛异常
   */
  async run(input) { throw new Error('Tool.run 必须覆盖'); }

  /**
   * 从 LLM 输出文本中提取工具调用
   * @param {string} text - LLM 输出文本
   * @returns {{ name: string, input: string } | null}
   */
  parseFromText(text) {
    const re = new RegExp(`<${this.tag}>([\\s\\S]*?)</${this.tag}>`, 'i');
    const m = text.match(re);
    return m ? { name: this.name, input: m[1].trim() } : null;
  }
}

module.exports = Tool;
