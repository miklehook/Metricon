import businessRequirementsHtml from "../../public/docs/metricon-business-requirements.html?raw";

export const runtime = "edge";

export async function GET() {
  return new Response(businessRequirementsHtml, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
