import { useEffect, useRef, useState } from "react";
import {
  normalizeTag,
  tagNameSchema,
  type Pin,
  type PinPage,
  type Tag,
} from "../../shared/api";
import { errorMessage, listPins, listTags } from "./api";

export const tagLimit = 20;

function readFilters() {
  const filters = new URLSearchParams(location.search).getAll("tag");
  return [...new Set(filters.map(normalizeTag).filter(Boolean))]
    .filter((tag) => tagNameSchema.safeParse(tag).success)
    .slice(0, tagLimit);
}

export function useFilters() {
  const [filters, setFilters] = useState(readFilters);
  useEffect(() => {
    const restore = () => setFilters(readFilters());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  function changeFilters(next: string[]) {
    const url = new URL(location.href);
    url.searchParams.delete("tag");
    for (const tag of next) url.searchParams.append("tag", tag);
    try {
      history.pushState(null, "", url);
    } catch {
      location.assign(url);
    }
    setFilters(next);
  }
  return { filters, changeFilters };
}

type Result = PinPage & { error: string; busy: boolean };

export function usePins(filters: string[], revision: number) {
  const [result, setResult] = useState<(Result & { scope: string }) | null>(
    null,
  );
  const active = useRef<AbortController>(null);
  const scope = JSON.stringify([revision, filters]);
  const current = result?.scope === scope ? result : null;

  function request(cursor: string | null, previous: Pin[] = []) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setResult({
      scope,
      pins: previous,
      nextCursor: cursor,
      error: "",
      busy: true,
    });

    void listPins(filters, cursor, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        const seen = new Set(previous.map((pin) => pin.id));
        setResult({
          scope,
          pins: [...previous, ...page.pins.filter((pin) => !seen.has(pin.id))],
          nextCursor: page.nextCursor,
          error: "",
          busy: false,
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          scope,
          pins: previous,
          nextCursor: cursor,
          error: errorMessage(error),
          busy: false,
        });
      },
    );
  }

  useEffect(() => {
    request(null);
    return () => active.current?.abort();
  }, [scope]);

  return {
    pins: current?.pins ?? [],
    nextCursor: current?.nextCursor ?? null,
    error: current?.error ?? "",
    busy: current?.busy ?? true,
    loadMore: () => {
      if (
        current?.nextCursor &&
        !current.busy &&
        !active.current?.signal.aborted
      ) {
        request(current.nextCursor, current.pins);
      }
    },
    retry: () => request(current?.nextCursor ?? null, current?.pins ?? []),
  };
}

export function useTags(revision: number) {
  const [result, setResult] = useState<{ tags: Tag[]; error: string }>({
    tags: [],
    error: "",
  });

  useEffect(() => {
    const controller = new AbortController();
    void listTags(controller.signal).then(
      (tags) => {
        if (!controller.signal.aborted) setResult({ tags, error: "" });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult((previous) => ({
            ...previous,
            error: errorMessage(error),
          }));
        }
      },
    );
    return () => controller.abort();
  }, [revision]);

  return result;
}
