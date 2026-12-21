// The bot's own words link only to the project's places (Q91): its sites and
// the Barn, its two repositories, and its Discord invite. Every other link is
// taken out, and a masked link becomes plain text.

/** The project's Discord invite, as the start page gives it. */
export const INVITE = "https://discord.gg/Jk2wDAEn89";

const OWN = [
  /^https:\/\/(?:[a-z0-9-]+\.)*donotbuystraw\.com(?:[/?#]|$)/i,
  /^https:\/\/github\.com\/Th3farm3r\/(?:scarecrow|scarecrow-apps)(?:[/?#]|$)/i,
];
const REMOVED = "(link removed)";

const isOwn = (url: string) => url === INVITE || OWN.some((own) => own.test(url));

/** A link's own end, without the full stop or comma of the sentence after it. */
function split(found: string): [string, string] {
  const end = found.match(/[.,;:!?'"]+$/)?.[0] ?? "";
  return [found.slice(0, found.length - end.length), end];
}

export function ownLinksOnly(text: string): string {
  return (
    text
      // [words](link)
      .replace(
        /\[([^\]\n]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?\s*\)/gi,
        (_, words: string, url: string) =>
          `${words} ${isOwn(url) ? `(${url})` : REMOVED}`.trim(),
      )
      // <link>, which Discord shows without a preview
      .replace(/<(https?:\/\/[^\s>]+)>/gi, (_, url: string) =>
        isOwn(url) ? `<${url}>` : REMOVED,
      )
      // a link as it is
      .replace(/(?<!<)https?:\/\/[^\s<>()[\]]+/gi, (found) => {
        const [url, end] = split(found);
        return `${isOwn(url) ? url : REMOVED}${end}`;
      })
      // an invite without its https://
      .replace(
        /(?<![\w/.])(?:www\.)?(?:discord(?:app)?\.(?:gg|com\/invite)|dsc\.gg)\/[\w-]+/gi,
        (found) => (`https://${found}` === INVITE ? found : REMOVED),
      )
  );
}
