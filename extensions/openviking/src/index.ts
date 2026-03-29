/**
 * OpenViking Extension for pi-coding-agent
 * 
 * Provides long-term memory integration via OpenViking API.
 * - Semantic search for context retrieval
 * - Memory storage for important information
 * - Session start hook to load relevant context
 */

import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";

const OPENVIKING_BASE_URL = "http://localhost:1933";

interface OpenVikingHealth {
  status: string;
  healthy: boolean;
  version: string;
}

interface SearchResult {
  content: string;
  score: number;
  path?: string;
}

interface FindResponse {
  results: SearchResult[];
}

/**
 * Check if OpenViking service is healthy
 */
async function checkHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${OPENVIKING_BASE_URL}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const data = (await response.json()) as OpenVikingHealth;
    return data.healthy === true;
  } catch {
    return false;
  }
}

/**
 * Search memories semantically
 */
async function findMemories(query: string, n: number = 5): Promise<SearchResult[]> {
  try {
    const response = await fetch(`${OPENVIKING_BASE_URL}/api/v1/search/find`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, n }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as FindResponse;
    return data.results || [];
  } catch {
    return [];
  }
}

/**
 * Store a memory
 */
async function storeMemory(content: string): Promise<boolean> {
  try {
    const response = await fetch(`${OPENVIKING_BASE_URL}/api/v1/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "system", content }],
        auto_commit: true,
      }),
      signal: AbortSignal.timeout(10000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Extension factory
 */
export default function (pi: ExtensionAPI): void {
  // Register /openviking command
  pi.registerCommand("openviking", {
    description: "OpenViking 长期记忆管理",
    async handler(args: string, ctx: ExtensionContext) {
      const subCommand = args.trim().split(/\s+/)[0];
      const query = args.trim().slice(subCommand.length).trim();

      switch (subCommand) {
        case "status": {
          const healthy = await checkHealth();
          ctx.ui.notify(
            healthy ? "OpenViking 服务运行正常" : "OpenViking 服务不可用",
            healthy ? "info" : "warning"
          );
          break;
        }

        case "find":
        case "search": {
          if (!query) {
            ctx.ui.notify("请提供搜索关键词: /openviking find <query>", "warning");
            return;
          }
          const results = await findMemories(query);
          if (results.length === 0) {
            ctx.ui.notify("未找到相关记忆", "info");
          } else {
            const summary = results.map((r, i) => `${i + 1}. ${r.content.slice(0, 100)}...`).join("\n");
            ctx.ui.notify(`找到 ${results.length} 条记忆:\n${summary}`, "info");
          }
          break;
        }

        case "save":
        case "store": {
          if (!query) {
            ctx.ui.notify("请提供要保存的内容: /openviking save <content>", "warning");
            return;
          }
          const success = await storeMemory(query);
          ctx.ui.notify(
            success ? "记忆已保存" : "保存失败",
            success ? "info" : "error"
          );
          break;
        }

        default:
          ctx.ui.notify(
            "用法: /openviking [status|find|save] [args]\n" +
              "  status - 检查服务状态\n" +
              "  find <query> - 语义搜索记忆\n" +
              "  save <content> - 保存记忆",
            "info"
          );
      }
    },
  });

  // Register memory tool for LLM
  pi.registerTool({
    name: "openviking_search",
    label: "OpenViking 语义检索",
    description: "从长期记忆系统中检索相关上下文。用于在会话开始时或需要回忆之前信息时使用。",
    promptSnippet: "openviking_search(query, n=5) - 语义检索长期记忆",
    parameters: Type.Object({
      query: Type.String({ description: "搜索查询" }),
      n: Type.Optional(Type.Number({ description: "返回结果数量，默认 5" })),
    }),
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const results = await findMemories(params.query, params.n ?? 5);
      return {
        content: [
          {
            type: "text" as const,
            text:
              results.length > 0
                ? `找到 ${results.length} 条相关记忆:\n${results
                    .map((r, i) => `${i + 1}. ${r.content}`)
                    .join("\n\n")}`
                : "未找到相关记忆",
          },
        ],
        details: { count: results.length },
      };
    },
  });

  pi.registerTool({
    name: "openviking_store",
    label: "OpenViking 存储记忆",
    description: "将重要信息存储到长期记忆系统。用于保存决策、偏好、经验教训等需要跨会话记住的信息。",
    promptSnippet: "openviking_store(content) - 存储长期记忆",
    parameters: Type.Object({
      content: Type.String({ description: "要保存的记忆内容" }),
    }),
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const success = await storeMemory(params.content);
      return {
        content: [
          {
            type: "text" as const,
            text: success ? "记忆已成功保存" : "保存失败，请检查 OpenViking 服务状态",
          },
        ],
        details: { success },
      };
    },
  });

  // Session start hook - check OpenViking status
  pi.on("session_start", async (event, ctx) => {
    const healthy = await checkHealth();
    if (healthy) {
      ctx.ui.setStatus("openviking", "🧠 OpenViking");
    } else {
      ctx.ui.setStatus("openviking", "🧠 OpenViking (离线)");
    }
  });

  console.log("[OpenViking] Extension loaded");
}