// Next.js leaves the files browsers load out of the folder it makes for
// deploying. With them in it, that folder is all the Barn's site needs.
import { cpSync, rmSync } from "node:fs";

const to = ".next/standalone/barn/web/.next/static";
rmSync(to, { recursive: true, force: true });
cpSync(".next/static", to, { recursive: true });
