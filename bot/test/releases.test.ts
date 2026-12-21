import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { newestRelease } from "../src/releases.ts";

// A GitHub of its own, which counts what is asked of it.
async function github(assets: string[]) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(request.url ?? "");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (request.url === "/repos/Th3farm3r/scarecrow/releases/latest") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          tag_name: "v0.2.0",
          html_url: "https://github.com/Th3farm3r/scarecrow/releases/tag/v0.2.0",
          assets: assets.map((name) => ({
            name,
            browser_download_url: `${base}/files/${name}`,
          })),
        }),
      );
      return;
    }
    response.end(`${"ab".repeat(32)}  scarecrow-0.2.0-linux-x86_64.tar.gz\n`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, asked, stop: () => server.close() };
}

test("a release is its page alone: its list is not read, and without the signature it is not finished", async () => {
  const signed = await github([
    "scarecrow-0.2.0-linux-x86_64.tar.gz",
    "SHA256SUMS",
    "SHA256SUMS.sig",
  ]);
  try {
    assert.deepEqual(await newestRelease(signed.base, "Th3farm3r/scarecrow"), {
      repository: "Th3farm3r/scarecrow",
      version: "v0.2.0",
      page: "https://github.com/Th3farm3r/scarecrow/releases/tag/v0.2.0",
    });
    assert.deepEqual(signed.asked, ["/repos/Th3farm3r/scarecrow/releases/latest"]);
  } finally {
    signed.stop();
  }
  const unsigned = await github(["scarecrow-0.2.0-linux-x86_64.tar.gz", "SHA256SUMS"]);
  try {
    assert.equal(await newestRelease(unsigned.base, "Th3farm3r/scarecrow"), null);
  } finally {
    unsigned.stop();
  }
});
