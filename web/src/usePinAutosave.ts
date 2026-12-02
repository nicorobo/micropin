import { useCallback, useLayoutEffect, useReducer, useRef } from "react";
import {
  normalizeTag,
  pinUpdateSchema,
  type Pin,
  type PinUpdate,
  type TagChanges,
} from "../../shared/api";
import { addTagToPins, deletePin, errorMessage, updatePin } from "./api";

const noteDelay = 400;

type Draft = { note: string; tags: string[] };
type Status = "idle" | "pending" | "saving" | "saved" | "failed";

export type PinEditor = Draft & {
  status: Status;
  error: string;
  deleting: boolean;
  setNote: (note: string) => void;
  setTags: (tags: string[]) => void;
  retry: () => void;
};

type Save = {
  draft: Draft;
  acknowledged: Draft;
  inFlight?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  failedUpdate?: PinUpdate;
  error: string;
  deletion?: Promise<void>;
};

function readDraft(pin: Pin): Draft {
  return { note: pin.note, tags: pin.tags.map(({ label }) => label) };
}

function sameTags(left: string[], right: string[]) {
  return (
    left.length === right.length && left.every((tag, i) => tag === right[i])
  );
}

function tagsByName(labels: string[]) {
  return new Map(labels.map((label) => [normalizeTag(label), label]));
}

function changesBetween(before: string[], after: string[], retry?: TagChanges) {
  const previous = tagsByName(before);
  const next = tagsByName(after);
  // A failed request may have committed. Reassert the desired state of its tags.
  const touched = new Set([
    ...(retry?.add.map(normalizeTag) ?? []),
    ...(retry?.remove ?? []),
  ]);
  const add = [...next].flatMap(([name, label]) =>
    !previous.has(name) || touched.has(name) ? [label] : [],
  );
  const remove = [...new Set([...previous.keys(), ...touched])].filter(
    (name) => !next.has(name),
  );
  return add.length || remove.length ? { add, remove } : undefined;
}

function rebaseTags(serverTags: string[], changes?: TagChanges) {
  if (!changes) return serverTags;
  const tags = tagsByName(serverTags);
  for (const name of changes.remove) tags.delete(name);
  for (const label of changes.add) {
    const name = normalizeTag(label);
    if (!tags.has(name)) tags.set(name, label);
  }
  return [...tags.values()];
}

function pendingFields(save: Save): PinUpdate {
  const { draft, acknowledged, timer, failedUpdate } = save;
  const update: PinUpdate = {};
  if (
    !timer &&
    (draft.note !== acknowledged.note || failedUpdate?.note !== undefined)
  )
    update.note = draft.note;
  const tagChanges = changesBetween(
    acknowledged.tags,
    draft.tags,
    failedUpdate?.tagChanges,
  );
  if (tagChanges) update.tagChanges = tagChanges;
  return update;
}

function statusOf(save: Save | undefined, saved: boolean): Status {
  if (save?.error) return "failed";
  if (save?.inFlight) return "saving";
  if (save?.timer) return "pending";
  return saved ? "saved" : "idle";
}

export function usePinAutosave(onSaved: (pin: Pin, update: PinUpdate) => void) {
  const records = useRef(new Map<string, Save>());
  const savedPins = useRef(new Set<string>());
  const batchPins = useRef(new Map<string, Promise<void>>());
  const [, render] = useReducer((version: number) => version + 1, 0);
  const savedCallback = useRef(onSaved);
  useLayoutEffect(() => {
    savedCallback.current = onSaved;
  }, [onSaved]);

  function startDraft(pin: Pin): Save {
    const values = readDraft(pin);
    const save = { draft: values, acknowledged: values, error: "" };
    records.current.set(pin.id, save);
    return save;
  }

  const send = useCallback(function send(id: string, save: Save) {
    if (
      save.inFlight ||
      save.error ||
      save.deletion ||
      batchPins.current.has(id)
    )
      return;
    const update = pendingFields(save);
    if (update.note === undefined && update.tagChanges === undefined) {
      // Once edits settle, the editor reads committed values from the board.
      if (!save.timer) records.current.delete(id);
      return;
    }
    const parsed = pinUpdateSchema.safeParse(update);
    if (!parsed.success) {
      save.error = "Check the note and tags, then try saving again.";
      render();
      return;
    }

    const sentNote = update.note ?? save.acknowledged.note;
    const sentTags = save.draft.tags;
    save.inFlight = updatePin(id, parsed.data)
      .then(
        (pin) => {
          const latest = save.draft;
          const saved = readDraft(pin);
          save.draft = {
            note: latest.note === sentNote ? saved.note : latest.note,
            tags: rebaseTags(saved.tags, changesBetween(sentTags, latest.tags)),
          };
          save.acknowledged = saved;
          save.failedUpdate = undefined;
          savedPins.current.add(id);
          savedCallback.current(pin, parsed.data);
        },
        (error: unknown) => {
          save.failedUpdate = parsed.data;
          save.error = errorMessage(error);
        },
      )
      .finally(() => {
        save.inFlight = undefined;
        send(id, save);
        render();
      });
    render();
  }, []);

  const flush = useCallback(
    (id: string) => {
      const save = records.current.get(id);
      if (!save) return;
      clearTimeout(save.timer);
      save.timer = undefined;
      send(id, save);
      render();
    },
    [send],
  );

  function retry(id: string) {
    const save = records.current.get(id);
    if (!save?.error) return;
    save.error = "";
    flush(id);
  }

  function editor(pin: Pin): PinEditor {
    const save = records.current.get(pin.id);
    return {
      ...(save?.draft ?? readDraft(pin)),
      status: statusOf(save, savedPins.current.has(pin.id)),
      error: save?.error ?? "",
      deleting: Boolean(save?.deletion),
      setNote: (note) => {
        const active = records.current.get(pin.id);
        if (active?.deletion || (active?.draft.note ?? pin.note) === note)
          return;
        const save = active ?? startDraft(pin);
        save.draft = { ...save.draft, note };
        clearTimeout(save.timer);
        save.timer = setTimeout(() => flush(pin.id), noteDelay);
        render();
      },
      setTags: (tags) => {
        const active = records.current.get(pin.id);
        if (
          active?.deletion ||
          sameTags((active?.draft ?? readDraft(pin)).tags, tags)
        )
          return;
        const save = active ?? startDraft(pin);
        save.draft = { ...save.draft, tags };
        send(pin.id, save);
        render();
      },
      retry: () => retry(pin.id),
    };
  }

  function remove(pin: Pin) {
    const save = records.current.get(pin.id) ?? startDraft(pin);
    if (save.deletion) return save.deletion;
    clearTimeout(save.timer);
    save.timer = undefined;
    save.deletion = Promise.all([save.inFlight, batchPins.current.get(pin.id)])
      .then(() => deletePin(pin.id))
      .then(
        () => {
          records.current.delete(pin.id);
          savedPins.current.delete(pin.id);
          render();
        },
        (error: unknown) => {
          save.deletion = undefined;
          send(pin.id, save);
          render();
          throw error;
        },
      );
    render();
    return save.deletion;
  }

  async function applyTag(pinIds: string[], label: string) {
    const request = Promise.all(
      pinIds.map((id) => records.current.get(id)?.inFlight),
    ).then(() => addTagToPins(pinIds, label));
    const settled = request.then(
      () => {},
      () => {},
    );
    for (const id of pinIds) batchPins.current.set(id, settled);
    try {
      const batch = await request;
      for (const result of batch.results) {
        if (result.status === "missing") {
          const save = records.current.get(result.id);
          clearTimeout(save?.timer);
          records.current.delete(result.id);
          savedPins.current.delete(result.id);
          continue;
        }
        const save = records.current.get(result.pin.id);
        if (!save) continue;
        const committed = readDraft(result.pin);
        const pending = changesBetween(
          save.acknowledged.tags,
          save.draft.tags,
          save.failedUpdate?.tagChanges,
        );
        const notePending =
          save.draft.note !== save.acknowledged.note ||
          save.failedUpdate?.note !== undefined;
        save.draft = {
          note: notePending ? save.draft.note : committed.note,
          tags: rebaseTags(committed.tags, pending),
        };
        save.acknowledged = committed;
      }
      return batch;
    } finally {
      for (const id of pinIds) {
        batchPins.current.delete(id);
        const save = records.current.get(id);
        if (save) send(id, save);
      }
      render();
    }
  }

  const failures = [...records.current].flatMap(([id, { error, deletion }]) =>
    error && !deletion ? [{ id, error }] : [],
  );

  return { editor, flush, failures, retry, remove, applyTag };
}
