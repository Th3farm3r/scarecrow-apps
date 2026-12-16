import { answer } from "@/lib/api";
import { warnings } from "@/lib/warnings";

export const GET = (request: Request) => answer(request, warnings);
