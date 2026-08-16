import { listAgentKnowledge, renderKnowledgeMarkdown } from "../../../lib/agentKnowledge";

export const runtime = "edge";

export async function GET(request: Request) {
  try {
    const entries = await listAgentKnowledge();
    const url = new URL(request.url);
    if (url.searchParams.get("format") === "md") {
      return new Response(renderKnowledgeMarkdown(entries), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": "inline; filename=METRICON_AGENT_KNOWLEDGE.md",
        },
      });
    }
    return Response.json({ entries, count: entries.length });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось прочитать базу знаний" }, { status: 500 });
  }
}
