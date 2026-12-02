import { useCallback, useEffect, useRef, useState } from "react";
import {
  normalizeTag,
  tagNameSchema,
  type Pin,
  type PinPage,
  type TagWithCount,
} from "../../shared/api";
import { errorMessage, listPins, listTags } from "./api";

export const tagLimit = 20;

export function countAssignedTags(pins: Pin[]) {
  const counts = new Map<string, number>();
  for (const pin of pins) {
    for (const { name } of pin.tags)
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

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

type Result = PinPage & {
  scope: string;
  filters: string[];
  through: Pin | undefined;
  error: string;
  busy: boolean;
};

function comparePins(left: Pin, right: Pin) {
  if (left.createdAt !== right.createdAt)
    return left.createdAt > right.createdAt ? -1 : 1;
  if (left.id === right.id) return 0;
  return left.id > right.id ? -1 : 1;
}

function applyChange(result: Result, id: string, pin: Pin | null): Result {
  const index = result.pins.findIndex((item) => item.id === id);
  const matches =
    pin &&
    result.filters.every((filter) =>
      pin.tags.some(({ name }) => name === filter),
    );
  if (!pin || !matches) {
    return index === -1
      ? result
      : {
          ...result,
          pins: result.pins.filter((item) => item.id !== id),
        };
  }
  if (index !== -1) {
    const pins = result.pins.slice();
    pins[index] = pin;
    return { ...result, pins };
  }
  // A matching edited pin can enter the loaded range without resetting the
  // cursor. A pin beyond that range will be picked up by normal pagination.
  const loadedAll = !result.busy && !result.error && !result.nextCursor;
  if (loadedAll || (result.through && comparePins(pin, result.through) <= 0))
    return { ...result, pins: [...result.pins, pin].sort(comparePins) };
  return result;
}

export function usePins(filters: string[], revision: number) {
  const [result, setResult] = useState<Result | null>(null);
  const active = useRef<{
    controller: AbortController;
    changes: Map<string, Pin | null>;
  }>(null);
  const scope = JSON.stringify([revision, filters]);
  const current = result?.scope === scope ? result : null;

  function request(cursor: string | null, previous?: Result) {
    active.current?.controller.abort();
    const controller = new AbortController();
    const changes = new Map<string, Pin | null>();
    active.current = { controller, changes };
    const initial: Result = {
      scope,
      filters,
      pins: previous?.pins ?? [],
      through: previous?.through,
      nextCursor: cursor,
      error: "",
      busy: true,
    };
    setResult(initial);

    function finish(next: Result) {
      if (controller.signal.aborted) return;
      active.current = null;
      for (const [id, pin] of changes) next = applyChange(next, id, pin);
      setResult(next);
    }

    void listPins(filters, cursor, controller.signal).then(
      (page) => {
        const seen = new Set(initial.pins.map((pin) => pin.id));
        finish({
          ...initial,
          pins: [
            ...initial.pins,
            ...page.pins.filter((pin) => !seen.has(pin.id)),
          ],
          through: page.pins.at(-1) ?? initial.through,
          nextCursor: page.nextCursor,
          busy: false,
        });
      },
      (error: unknown) => {
        finish({
          ...initial,
          error: errorMessage(error),
          busy: false,
        });
      },
    );
  }

  useEffect(() => {
    request(null);
    return () => active.current?.controller.abort();
  }, [scope]);

  const applyPins = useCallback((pins: Pin[], removed: string[] = []) => {
    const changes = new Map<string, Pin | null>();
    for (const pin of pins) changes.set(pin.id, pin);
    for (const id of removed) changes.set(id, null);
    for (const [id, pin] of changes) active.current?.changes.set(id, pin);
    setResult((previous) => {
      if (!previous) return previous;
      for (const [id, pin] of changes)
        previous = applyChange(previous, id, pin);
      return previous;
    });
  }, []);
  const applyPin = useCallback((pin: Pin) => applyPins([pin]), [applyPins]);
  const removePin = useCallback(
    (id: string) => applyPins([], [id]),
    [applyPins],
  );

  return {
    pins: current?.pins ?? [],
    nextCursor: current?.nextCursor ?? null,
    error: current?.error ?? "",
    busy: current?.busy ?? true,
    applyPin,
    applyPins,
    removePin,
    loadMore: () => {
      if (current?.nextCursor && !current.busy && !active.current) {
        request(current.nextCursor, current);
      }
    },
    retry: () => request(current?.nextCursor ?? null, current ?? undefined),
  };
}

export function useTags(revision: number) {
  const [result, setResult] = useState<{
    tags: TagWithCount[] | null;
    totalPins: number | null;
    error: string;
  }>({ tags: null, totalPins: null, error: "" });

  useEffect(() => {
    const controller = new AbortController();
    void listTags(controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) setResult({ ...list, error: "" });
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
