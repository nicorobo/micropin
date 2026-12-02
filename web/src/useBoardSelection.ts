import { useEffect, useRef, useState } from "react";
import type { BulkTagResponse, Pin } from "../../shared/api";
import { errorMessage } from "./api";

export type SidebarTagFeedback = { message: string; retryLabel?: string };

type Selection = {
  scope: string;
  pins: Map<string, Pin>;
  sidebarFeedback?: SidebarTagFeedback;
  dialogNotice?: string;
};

export function countAssignedTags(pins: readonly Pin[]) {
  const counts = new Map<string, number>();
  for (const pin of pins) {
    for (const { name } of pin.tags)
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function summarizeBulkTag({ results }: BulkTagResponse) {
  const counts = { added: 0, already_tagged: 0, at_limit: 0, missing: 0 };
  const updated: Pin[] = [];
  const missing: string[] = [];
  for (const result of results) {
    counts[result.status]++;
    if (result.status === "missing") missing.push(result.id);
    else updated.push(result.pin);
  }
  const summary = [
    `Added to ${counts.added} ${counts.added === 1 ? "pin" : "pins"}.`,
  ];
  if (counts.already_tagged)
    summary.push(`${counts.already_tagged} already had this tag.`);
  if (counts.at_limit) summary.push(`${counts.at_limit} at the tag limit.`);
  if (counts.missing) summary.push(`${counts.missing} no longer available.`);
  return { updated, missing, message: summary.join(" ") };
}

export function useBoardSelection(
  scope: string,
  loadedPins: Pin[],
  addTag: (ids: string[], label: string) => Promise<BulkTagResponse>,
  onTagged: (updated: Pin[], missing: string[]) => void,
) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const applying = useRef(false);
  const active = selection?.scope === scope ? selection : null;

  useEffect(() => {
    setSelection((current) => (current?.scope === scope ? current : null));
  }, [scope]);

  const selected = active?.pins;
  const loaded = selected?.size
    ? new Map(loadedPins.map((pin) => [pin.id, pin]))
    : null;
  const pins = [...(selected?.values() ?? [])].map(
    (pin) => loaded?.get(pin.id) ?? pin,
  );

  function toggleMode() {
    setSelection((current) =>
      current?.scope === scope ? null : { scope, pins: new Map() },
    );
  }

  function togglePin(pin: Pin) {
    setSelection((current) => {
      if (current?.scope !== scope) return current;
      const pins = new Map(current.pins);
      if (pins.has(pin.id)) pins.delete(pin.id);
      else pins.set(pin.id, pin);
      return { scope, pins };
    });
  }

  function clearFeedback() {
    setSelection((current) =>
      current && current.pins === selected
        ? { scope, pins: current.pins }
        : current,
    );
  }

  async function apply(label: string, from: "sidebar" | "dialog") {
    if (!selected?.size || applying.current) return false;
    applying.current = true;
    setBusy(true);
    setSelection((current) =>
      current?.pins === selected
        ? {
            ...current,
            dialogNotice: undefined,
            sidebarFeedback:
              from === "sidebar"
                ? { message: `Adding “${label}”…` }
                : undefined,
          }
        : current,
    );
    try {
      const result = await addTag([...selected.keys()], label);
      const { updated, missing, message } = summarizeBulkTag(result);
      onTagged(updated, missing);
      setSelection((current) => {
        if (!current) return current;
        const pins = new Map(current.pins);
        for (const pin of updated) {
          if (pins.has(pin.id)) pins.set(pin.id, pin);
        }
        for (const id of missing) pins.delete(id);
        if (current.pins !== selected) return { ...current, pins };
        return {
          ...current,
          pins,
          sidebarFeedback: from === "sidebar" ? { message } : undefined,
          dialogNotice: from === "dialog" ? message : undefined,
        };
      });
      return true;
    } catch (error) {
      if (from === "dialog") throw error;
      setSelection((current) =>
        current?.pins === selected
          ? {
              ...current,
              sidebarFeedback: {
                message: errorMessage(error),
                retryLabel: label,
              },
            }
          : current,
      );
      return false;
    } finally {
      applying.current = false;
      setBusy(false);
    }
  }

  return {
    selected,
    pins,
    busy,
    sidebarFeedback: active?.sidebarFeedback,
    dialogNotice: active?.dialogNotice,
    toggleMode,
    togglePin,
    clearFeedback,
    apply,
  };
}
