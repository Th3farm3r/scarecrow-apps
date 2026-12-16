import { answer, whole } from "@/lib/api";
import { address, KINDS, type Kind } from "@/lib/chain";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address: text } = await params;
  const kind = new URL(request.url).searchParams.get("show");
  return answer(request, () =>
    address(
      text,
      whole(request, "page", 1),
      kind !== null && Object.hasOwn(KINDS, kind) ? (kind as Kind) : undefined,
    ),
  );
}
