"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_LANG,
  DEFAULT_UI_MODE,
  parseLang,
  parseUiMode,
  STORAGE_KEY_LANG,
  STORAGE_KEY_MODE,
  tx,
  type Lang,
  type UiMode,
} from "./i18n";

export interface UiPreferencesContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  mode: UiMode;
  setMode: (m: UiMode) => void;
  t: (en: string, tr: string) => string;
}

const DEFAULT_CONTEXT_VALUE: UiPreferencesContextValue = {
  lang: DEFAULT_LANG,
  setLang: () => {},
  mode: DEFAULT_UI_MODE,
  setMode: () => {},
  t: (en: string) => en,
};

const UiPreferencesContext = createContext<UiPreferencesContextValue>(
  DEFAULT_CONTEXT_VALUE,
);

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage write errors in restricted browsing contexts.
  }
}

export function UiPreferencesProvider({ children }: { children: ReactNode }) {
  // Strictly fixed defaults during SSR and first client render to guarantee zero hydration mismatch.
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG);
  const [mode, setModeState] = useState<UiMode>(DEFAULT_UI_MODE);
  const pathname = usePathname();
  const initializedRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlLang = parseLang(params.get("lang"));
    const urlMode = parseUiMode(params.get("mode"));

    if (!initializedRef.current) {
      initializedRef.current = true;

      const resolvedLang = urlLang ?? parseLang(readStorage(STORAGE_KEY_LANG));
      if (resolvedLang) {
        setLangState(resolvedLang);
        if (urlLang) {
          writeStorage(STORAGE_KEY_LANG, resolvedLang);
        }
      }

      const resolvedMode = urlMode ?? parseUiMode(readStorage(STORAGE_KEY_MODE));
      if (resolvedMode) {
        setModeState(resolvedMode);
        if (urlMode) {
          writeStorage(STORAGE_KEY_MODE, resolvedMode);
        }
      }
      return;
    }

    // On subsequent client-side navigations, honor explicit query params if provided.
    if (urlLang) {
      setLangState(urlLang);
      writeStorage(STORAGE_KEY_LANG, urlLang);
    }
    if (urlMode) {
      setModeState(urlMode);
      writeStorage(STORAGE_KEY_MODE, urlMode);
    }
  }, [pathname]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY_LANG) {
        const next = parseLang(event.newValue);
        if (next) setLangState(next);
      } else if (event.key === STORAGE_KEY_MODE) {
        const next = parseUiMode(event.newValue);
        if (next) setModeState(next);
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setLang = useCallback((nextLang: Lang) => {
    setLangState(nextLang);
    writeStorage(STORAGE_KEY_LANG, nextLang);
    if (typeof document !== "undefined") {
      document.documentElement.lang = nextLang;
    }
  }, []);

  const setMode = useCallback((nextMode: UiMode) => {
    setModeState(nextMode);
    writeStorage(STORAGE_KEY_MODE, nextMode);
  }, []);

  const t = useCallback(
    (en: string, tr: string) => tx(lang, en, tr),
    [lang],
  );

  const value = useMemo<UiPreferencesContextValue>(
    () => ({ lang, setLang, mode, setMode, t }),
    [lang, setLang, mode, setMode, t],
  );

  return (
    <UiPreferencesContext.Provider value={value}>
      {children}
    </UiPreferencesContext.Provider>
  );
}

export function useUiPreferences(): UiPreferencesContextValue {
  return useContext(UiPreferencesContext);
}
