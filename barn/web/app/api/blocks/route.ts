import { answer, whole } from "@/lib/api";
import { blocks } from "@/lib/chain";

export const GET = (request: Request) =>
  answer(request, () => blocks(whole(request, "below", 0)));
