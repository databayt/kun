import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { getDelivery } from "@/lib/delivery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return json(await getDelivery());
}
