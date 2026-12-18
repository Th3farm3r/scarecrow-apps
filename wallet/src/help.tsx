// The documentation, inside the wallet. A "?" beside a word says it in one
// sentence, and opens the page about it at the side.

import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import pages from "./help.generated.json";
import { Icon } from "./icons";
import { native, type Page, wordsOf } from "./native";
import { Title } from "./parts";
import { many } from "./words";

type Place = { page: string; at?: string | undefined };
type Help = { open: (page: string, at?: string) => void };
const Context = createContext<Help>({ open: () => {} });
export const useHelp = () => useContext(Context);

const pageOf = (name: string) => pages.find((page) => page.name === name) ?? pages[0];

export function HelpSide({ children }: { children: ReactNode }) {
  const [place, setPlace] = useState<Place>();
  const help = useMemo(
    () => ({ open: (page: string, at?: string) => setPlace({ page, at }) }),
    [],
  );
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPlace(undefined);
      if (event.key === "F1") {
        event.preventDefault();
        location.hash = "help";
      }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  return (
    <Context value={help}>
      {children}
      {place && <Drawer place={place} go={setPlace} close={() => setPlace(undefined)} />}
    </Context>
  );
}

function Drawer({
  place,
  go,
  close,
}: {
  place: Place;
  go: (place: Place) => void;
  close: () => void;
}) {
  const page = pageOf(place.page);
  const id = useId();
  const before = useRef(document.activeElement);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const from = before.current;
    first.current?.focus();
    return () => {
      if (from instanceof HTMLElement) from.focus();
    };
  }, []);
  if (!page) return null;
  return (
    <aside className="drawer" aria-labelledby={id}>
      <header>
        <h2 id={id}>{page.title}</h2>
        <button
          type="button"
          ref={first}
          className="plain"
          onClick={close}
          aria-label="Close help"
        >
          <Icon name="close" />
        </button>
      </header>
      <Text page={page} at={place.at} go={(page, at) => go({ page, at })} />
      <footer>
        <button
          type="button"
          className="plain"
          onClick={() => {
            close();
            location.hash = "help";
          }}
        >
          All help pages
        </button>
      </footer>
    </aside>
  );
}

function Text({
  page,
  at,
  go,
}: {
  page: (typeof pages)[number];
  at?: string | undefined;
  go: (page: string, at?: string) => void;
}) {
  const [trouble, setTrouble] = useState<string>();
  const text = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new page scrolls to its top.
  useEffect(() => {
    setTrouble(undefined);
    const box = text.current;
    const found = at && box?.querySelector<HTMLElement>(`#help-${at}`);
    if (box) box.scrollTop = found ? found.offsetTop - box.offsetTop - 8 : 0;
    for (const old of box?.querySelectorAll(".found") ?? [])
      old.classList.remove("found");
    if (found) found.classList.add("found");
  }, [page, at]);
  const follow = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a");
    if (!link) return;
    event.preventDefault();
    if (link.dataset.page) go(link.dataset.page, link.dataset.at);
    else if (link.dataset.web) {
      // Only the pages the native side has on its list open, in the browser.
      native
        .openPage({ page: link.dataset.web } as Page)
        .catch((error) => setTrouble(wordsOf(error)));
    }
  };
  return (
    <>
      {/* biome-ignore lint/a11y: the links inside take the focus and the keys. */}
      <div
        ref={text}
        className="help-text"
        onClick={follow}
        // biome-ignore lint/security/noDangerouslySetInnerHtml: our own pages, made when the wallet is built.
        dangerouslySetInnerHTML={{ __html: page.html }}
      />
      {trouble && <p className="notice">{trouble}</p>}
    </>
  );
}

/** A "?" beside a word. The sentence shows on hover and focus, the page on a click. */
export function Ask({
  page,
  at,
  children,
}: {
  page: string;
  at?: string;
  children: string;
}) {
  const { open } = useHelp();
  const id = useId();
  return (
    <span className="ask">
      <button
        type="button"
        aria-label="What is this?"
        aria-describedby={id}
        onClick={() => open(page, at)}
      >
        ?
      </button>
      <span role="tooltip" id={id}>
        {children} <em>Click to read more.</em>
      </span>
    </span>
  );
}

const GROUPS: [string, string[]][] = [
  ["Use the wallet", ["wallet", "send", "mine", "pool", "reward-lock"]],
  ["Look closer", ["read-the-barn", "questions", "troubleshooting"]],
  ["For the terminal", ["start-here", "download", "run-a-node", "rpc", "public-node"]],
  ["The whole idea", ["strawpaper"]],
];

export function HelpScreen() {
  const [name, setName] = useState("wallet");
  const [at, setAt] = useState<string>();
  const [search, setSearch] = useState("");
  const page = pageOf(name);
  const words = search.trim().toLowerCase();
  const found = useMemo(() => {
    if (words.length < 2) return undefined;
    return pages
      .map((page) => {
        const place = page.text.toLowerCase().indexOf(words);
        const section = page.sections.find(({ title }) =>
          title.toLowerCase().includes(words),
        );
        const inTitle = page.title.toLowerCase().includes(words);
        if (place < 0 && !section && !inTitle) return undefined;
        const from = Math.max(0, page.text.indexOf(" ", Math.max(0, place - 40)));
        return {
          page,
          at: section?.id,
          score:
            (inTitle ? 4 : 0) +
            (section ? 2 : 0) +
            page.text.toLowerCase().split(words).length / 100,
          line: place < 0 ? "" : `…${page.text.slice(from, from + 110).trim()}…`,
        };
      })
      .filter((hit) => hit !== undefined)
      .sort((a, b) => b.score - a.score);
  }, [words]);
  const open = (page: string, at?: string) => {
    setName(page);
    setAt(at);
  };
  return (
    <>
      <div className="title-row">
        <Title>Help</Title>
        <input
          type="search"
          className="find"
          aria-label="Search the help"
          placeholder="Search, for example: locked"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="help">
        <nav aria-label="Help pages">
          {found ? (
            <>
              <h2>
                {found.length === 0
                  ? "Nothing found"
                  : `Found on ${many(found.length, "page")}`}
              </h2>
              {found.map(({ page, at, line }) => (
                <button
                  type="button"
                  key={page.name}
                  aria-current={page.name === name || undefined}
                  onClick={() => open(page.name, at)}
                >
                  {page.title}
                  <small>{line}</small>
                </button>
              ))}
            </>
          ) : (
            GROUPS.map(([group, names]) => (
              <div key={group}>
                <h2>{group}</h2>
                {names.map((one) => (
                  <button
                    type="button"
                    key={one}
                    aria-current={one === name || undefined}
                    onClick={() => open(one)}
                  >
                    {pageOf(one)?.title}
                  </button>
                ))}
              </div>
            ))
          )}
        </nav>
        {page && (
          <article className="panel">
            <h2>{page.title}</h2>
            <Text page={page} at={at} go={open} />
          </article>
        )}
      </div>
      <p className="muted">
        These pages are part of the wallet. They work without a connection, and nobody
        sees what you read.
      </p>
    </>
  );
}
