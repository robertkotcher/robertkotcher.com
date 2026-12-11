export function GET() {
  return Response.json({ error: "Budget research workflows have been removed." }, { status: 410 });
}
