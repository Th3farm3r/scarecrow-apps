import { answer } from "@/lib/api";
import { block } from "@/lib/chain";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ reference: string }> },
) {
  const { reference } = await params;
  return answer(request, () => block(reference));
}
