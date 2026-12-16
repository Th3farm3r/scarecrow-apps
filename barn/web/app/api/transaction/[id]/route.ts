import { answer } from "@/lib/api";
import { transaction } from "@/lib/chain";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return answer(request, () => transaction(id));
}
