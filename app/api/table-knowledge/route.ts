import { getBusinessGroupDocument, listRuntimeBusinessDocuments } from "../../../lib/tableKnowledge";

export const runtime = "edge";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const groupId = url.searchParams.get("group");
    if (groupId) {
      const document = await getBusinessGroupDocument(groupId);
      if (!document) return Response.json({ error: "Бизнес-группа не найдена" }, { status: 404 });
      if (url.searchParams.get("format") === "md") {
        return new Response(document.content, {
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": `inline; filename="${document.markdownFile}"`,
          },
        });
      }
      return Response.json(document);
    }
    return Response.json(await listRuntimeBusinessDocuments());
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось прочитать описания таблиц" }, { status: 500 });
  }
}
