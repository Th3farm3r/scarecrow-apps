import { answer } from "@/lib/api";
import { search } from "@/lib/chain";

/** The path of the page for what is asked: a height, an ID or an address. */
export const GET = (request: Request) =>
  answer(request, async () => {
    const path = await search(new URL(request.url).searchParams.get("q") ?? "");
    return path && { path };
  });
