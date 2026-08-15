const Tool = require('./_base.js');
const { retrieveWithSources } = require('../../obsidian-retrieval.js');

class KnowledgeTool extends Tool {
  get name() { return 'knowledge'; }
  get description() { return '在已授权的 Obsidian 知识库中检索资料。输入应是需要查阅的主题或问题。'; }

  async run(input) {
    const result = retrieveWithSources(input, 2);
    if (!result.context) {
      return { content: '[知识库没有找到相关的已授权笔记]', sources: [] };
    }
    return { content: result.context, sources: result.sources };
  }
}

module.exports = new KnowledgeTool();
