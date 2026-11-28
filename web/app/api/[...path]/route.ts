import { proxyToApi } from "@/lib/proxy";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

async function handle(req: Request, { params }: Context) {
  const { path } = await params;
  return proxyToApi(req, path, process.env.API_URL ?? "http://api:8080");
}

export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
