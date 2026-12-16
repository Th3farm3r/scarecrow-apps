import { answer } from "@/lib/api";
import { field } from "@/lib/chain";

export const GET = (request: Request) => answer(request, field);
