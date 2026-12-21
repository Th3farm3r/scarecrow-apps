// The newest release of each repository, from GitHub's public API.
export interface Release {
  repository: string;
  version: string;
  page: string;
}

interface Answer {
  tag_name: string;
  html_url: string;
  assets: { name: string; browser_download_url: string }[];
}

const get = async (url: string) => {
  const response = await fetch(url, {
    headers: { "user-agent": "scarecrow-bot" },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).host} answers ${response.status}`);
  return response;
};

/** Null as long as there is none, and while the repository is private. */
export async function newestRelease(
  github: string,
  repository: string,
): Promise<Release | null> {
  const response = await get(`${github}/repos/${repository}/releases/latest`);
  if (!response) return null;
  const { tag_name, html_url, assets } = (await response.json()) as Answer;
  // A release without its list and the list's signature is not finished yet.
  // Neither is read: the bot tells of the page, not of its checksums (Q91).
  const names = new Set(assets.map((asset) => asset.name));
  if (!names.has("SHA256SUMS") || !names.has("SHA256SUMS.sig")) return null;
  return { repository, version: tag_name, page: html_url };
}
