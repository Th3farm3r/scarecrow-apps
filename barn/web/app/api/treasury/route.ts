import { answer } from "@/lib/api";
import { treasury } from "@/lib/chain";

export const GET = (request: Request) => answer(request, treasury);
