import { answer } from "@/lib/api";
import { share } from "@/lib/chain";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return answer(request, () => share(id));
}
