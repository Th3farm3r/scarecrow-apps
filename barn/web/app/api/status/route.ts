import { answer } from "@/lib/api";
import { status } from "@/lib/chain";

export const GET = (request: Request) => answer(request, status);
