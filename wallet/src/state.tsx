// What every screen needs: the status as it changes, the settings, and a way
// to ask for the passphrase.

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isLocked, native, onStatus, type SettingsView, type Status } from "./native";
import { Dialog, Field, Trouble, useTask } from "./parts";
import { hideAmounts } from "./words";

type Wallet = {
  status: Status;
  view: SettingsView;
  change: (settings: Partial<SettingsView["settings"]>) => Promise<void>;
  /** Asks for the passphrase if the wallet is locked. False if none is given. */
  unlock: () => Promise<boolean>;
  /** Does what needs a key, and asks for the passphrase first if it must. */
  withKey: <T>(work: () => Promise<T>) => Promise<T | undefined>;
};

const Context = createContext<Wallet | null>(null);

export function useWallet(): Wallet {
  const wallet = useContext(Context);
  if (!wallet) throw new Error("used outside of the wallet");
  return wallet;
}

/** Tells the native side that somebody is here, so that it does not lock. */
function useInUse() {
  useEffect(() => {
    let told = 0;
    const tell = () => {
      if (Date.now() - told < 15_000) return;
      told = Date.now();
      native.inUse();
    };
    const signs = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    for (const sign of signs) addEventListener(sign, tell, { passive: true });
    return () => {
      for (const sign of signs) removeEventListener(sign, tell);
    };
  }, []);
}

export function WalletState({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>();
  const [view, setView] = useState<SettingsView>();
  const [asking, setAsking] = useState(false);
  const answer = useRef<(unlocked: boolean) => void>(undefined);
  useInUse();

  useEffect(() => {
    const heard = onStatus(setStatus);
    heard.then(native.status).then(setStatus);
    native.settings().then(setView);
    return () => {
      heard.then((stop) => stop());
    };
  }, []);

  hideAmounts(view?.settings.hide_amounts ?? false);
  const theme = view?.settings.theme;
  useEffect(() => {
    if (theme === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
  }, [theme]);

  const change = useCallback<Wallet["change"]>(async (settings) => {
    const { settings: now } = await native.settings();
    await native.changeSettings({ ...now, ...settings });
    setView(await native.settings());
  }, []);

  const unlock = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        answer.current?.(false);
        answer.current = resolve;
        setAsking(true);
      }),
    [],
  );
  const close = useCallback((unlocked: boolean) => {
    setAsking(false);
    answer.current?.(unlocked);
    answer.current = undefined;
  }, []);

  const withKey = useCallback<Wallet["withKey"]>(
    async (work) => {
      try {
        return await work();
      } catch (error) {
        if (!isLocked(error)) throw error;
        return (await unlock()) ? work() : undefined;
      }
    },
    [unlock],
  );

  const wallet = useMemo(
    () => status && view && { status, view, change, unlock, withKey },
    [status, view, change, unlock, withKey],
  );
  if (!wallet) return null;
  return (
    <Context value={wallet}>
      {children}
      {asking && <Unlock done={close} />}
    </Context>
  );
}

function Unlock({ done }: { done: (unlocked: boolean) => void }) {
  const [passphrase, setPassphrase] = useState("");
  const task = useTask();
  return (
    <Dialog title="Unlock the wallet" onClose={() => done(false)}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          task.run(async () => {
            await native.unlock(passphrase);
            done(true);
          });
        }}
      >
        <Field
          label="Passphrase"
          type="password"
          value={passphrase}
          onChange={setPassphrase}
          autoFocus
        />
        <Trouble of={task} />
        <div className="buttons">
          <button type="submit" className="main" disabled={task.busy}>
            {task.busy ? "Unlocking…" : "Unlock"}
          </button>
          <button type="button" onClick={() => done(false)}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
