/**
 * pi 内核骨架导读 01 — agent-loop.ts（原文件 803 行 → 这里约 90 行）
 *
 * 用法：
 *   1. 先读你自己的 C:/Users/ZhuanZ/Documents/New project/lib/agent.js 的 turn()（约 100 行）
 *   2. 再读本文件，每段旁边的【自测】是你要能口头回答的问题
 *   3. 觉得懂了，再打开原文件对着行号看：packages/agent/src/agent-loop.ts
 *      （类型、事件发射、AbortSignal 全部跳过，只看你在这里见过的控制流）
 *
 * 阅读心法：TS 类型声明是给编译器看的噪音，人类读者只看三样东西——
 *   函数名（动词）、while/if（决策）、数组push（数据往哪流）。
 */

// ═══════════ 入口：一轮对话的完整生命（原 L156）═══════════
//
// 【自测 1】观澄的 agent.turn() 收到消息后最多循环 8 步（MAX_STEPS）。
//          pi 没有 MAX_STEPS，它靠什么停下来的？（答案藏在本函数的两个 while 条件里）

async function runLoop(initialContext, newMessages, config, emit, streamFn) {
  let currentContext = initialContext;
  let lastCompletedTurn = undefined;

  // 开工前先问一句：用户是不是在我干活时又打字了？（原 L168）
  let pendingMessages = await config.getSteeringMessages?.() || [];

  // ── 外层循环：agent 本来要停了，但有人排队叫它续命（原 L172）──
  while (true) {
    let hasMoreToolCalls = true;

    // ── 内层循环：还有工具要跑、或有插话要处理，就继续 turn（原 L175）──
    while (hasMoreToolCalls || pendingMessages.length > 0) {

      // 上一轮干完了？让外部钩子准备下一轮（换模型、压缩上下文），然后再问一次
      // 有没有新插话——因为"准备"可能耗时很久，期间用户可能又说话了（原 L177）
      if (lastCompletedTurn) {
        const next = await config.prepareNextTurn?.(lastCompletedTurn);
        if (next) { /* 换 context / 换模型 / 换思考档位 */ }
        if (pendingMessages.length === 0) {
          pendingMessages = await config.getSteeringMessages?.() || [];
        }
      }

      // ★ 插话注入：用户在工具执行期间打的话，在这里塞进上下文，
      //   模型下一轮就能看见——不是丢弃，不是顶掉（原 L200）
      if (pendingMessages.length > 0) {
        for (const message of pendingMessages) {
          currentContext.messages.push(message);
          newMessages.push(message);
        }
        pendingMessages = [];
      }

      // ★ 调 LLM：流式拿回复。transformContext 钩子在这之前被调用——
      //   你发消息前，别人有机会改写发给模型的历史（原 L215）
      const message = await streamAssistantResponse(currentContext, config, streamFn);
      newMessages.push(message);

      // 出错/被中止 → 结束整个 agent（原 L222）
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        return;
      }

      // 从回复里挑出工具调用（模型可能只说话不调工具）
      const toolCalls = message.content.filter(c => c.type === "toolCall");
      let toolResults = [];
      hasMoreToolCalls = false;

      if (toolCalls.length > 0) {
        // ★ 防呆（原 L233）：stopReason === "length" 意味着回复被 token 上限截断了——
        //   截断的工具调用参数可能是残缺 JSON，执行它可能出事故。
        //   所以：整批作废，全部判为错误结果，绝不执行。
        //   【自测 2】观澄的 agent.js 循环里有没有对应的防呆？没有的话，
        //   什么场景会踩到？（提示：StepFun 返回 max_tokens 截断时）
        const batch = message.stopReason === "length"
          ? await failToolCallsFromTruncatedMessage(toolCalls, emit)  // 全部判死
          : await executeToolCalls(currentContext, message, config, emit);  // 正常执行
        toolResults.push(...batch.messages);
        hasMoreToolCalls = !batch.terminate;  // 某个工具说"到此为止"就收工
      }

      // ★ 工具结果回注：观察喂回上下文，成为模型下一步的输入（原 L241）
      for (const result of toolResults) {
        currentContext.messages.push(result);
        newMessages.push(result);
      }

      lastCompletedTurn = { message, toolResults, context: currentContext };

      // 外部钩子可以说"这轮之后就停"（原 L254）
      if (await config.shouldStopAfterTurn?.(lastCompletedTurn)) {
        return;
      }

      // 又问一次有没有插话（原 L259）
      pendingMessages = await config.getSteeringMessages?.() || [];
    }
    // ── 内层结束：模型不再调工具、没有插话 → agent 本来要停了 ──

    // ★ 但还有人排队吗？follow-up 队列：任务收尾时用户又给了新指令（原 L266）
    //   有 → 塞进 pending，外层 continue，整个流程重新跑起来
    const followUpMessages = await config.getFollowUpMessages?.() || [];
    if (followUpMessages.length > 0) {
      pendingMessages = followUpMessages;
      continue;
    }

    break;  // 真的没人叫它了，才停
  }
}

// 【自测 3】对照题（读完原文件后回答）：
//   观澄 lib/agent.js 的 while (steps < MAX_STEPS) 是"数步数"停下；
//   pi 的内层 while (hasMoreToolCalls || pending.length) 是"没活干"才停。
//   这两种停法的本质区别是什么？哪种更适合"陪伴聊天"场景，哪种更适合"执行任务"场景？
//   （没有标准答案——观澄两者都要，这正是你 V7 双循环要调和的）

// ═══════════ 三个钩子的位置（原文件锚点）═══════════
// transformContext   → streamAssistantResponse 开头（L290 附近）：发 LLM 前改写历史
//                      【观澄对应】sliceContext(-20) 裸切窗口该升级成的钩子位
// beforeToolCall     → prepareToolCall 内（L626）：参数校验后、执行前，{block:true} 拒绝
//                      【观澄对应】天气守卫该搬来的家；拒绝会伪装成工具错误喂回模型
// afterToolCall      → finalizeToolCall 内（L731）：可改写 content/details/terminate
//                      【观澄对应】truncateResult 已经在做的事，钩子化后可插拔

// ═══════════ 第二步预告 ═══════════
// 读完本骨架 + 原文件对照后，下一个只读一个文件：
//   packages/agent/src/types.ts 里的 AgentLoopConfig（L149 起）
//   ——你会发现整个内核的可扩展面就是这一个接口上的十来个可选函数字段。
//   "内核不受腐蚀"的秘诀：不是没有功能，是功能全部长在钩子上。
