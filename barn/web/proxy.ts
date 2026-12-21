import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { asker, PER_MINUTE, sharedLimiter } from "./lib/limit";

/**
 * A page counts against the same limit as an answer of the API (Q95). Every
 * page names the only scripts that may run in it, by a word that is new each
 * time. Nothing loads from anywhere but the Barn.
 */
export function proxy(request: NextRequest) {
  const wait = sharedLimiter().wait(asker(request.headers));
  if (wait > 0) {
    return new NextResponse(
      `At most ${PER_MINUTE} pages and answers a minute: wait ${wait} seconds.\n`,
      {
        status: 429,
        headers: {
          "retry-after": String(wait),
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        },
      },
    );
  }
  const nonce = randomBytes(16).toString("base64");
  const policy = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    // The bars of The field have their width in the page itself.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  // Next.js reads the word from the request and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = { matcher: ["/((?!api/|_next/).*)"] };
