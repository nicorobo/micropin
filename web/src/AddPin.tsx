import { useEffect, useRef, useState } from "react";
import {
  imageMimeSchema,
  sourceUrlSchema,
  type InspectResponse,
} from "../../shared/api";
import { BoardApiError, errorMessage, inspectLink, saveCandidate } from "./api";
import { SourceLink } from "./SourceLink";
import styles from "./Board.module.css";

type Props = {
  initialUrl?: string;
  onUpload: (files: File[], sourceUrl?: string) => void;
  onSaved: () => void;
};

export function AddPin({ initialUrl, onUpload, onSaved }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef<AbortController>(null);
  const keys = useRef(new Map<string, string>());
  const [url, setUrl] = useState(initialUrl ?? "");
  const [inspection, setInspection] = useState<InspectResponse | null>(null);
  const [source, setSource] = useState<string>();
  const [candidateId, selectCandidate] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expired, setExpired] = useState(false);
  const [failure, setFailure] = useState("");

  async function inspect(input: string) {
    inFlight.current?.abort();
    setFailure("");
    setInspection(null);
    setExpired(false);
    selectCandidate(null);
    setSource(undefined);
    const valid = sourceUrlSchema.safeParse(input.trim());
    if (!valid.success) {
      setFailure("Enter a valid HTTP or HTTPS URL.");
      setInspecting(false);
      return;
    }
    setSource(valid.data);
    const controller = new AbortController();
    inFlight.current = controller;
    setInspecting(true);
    try {
      const result = await inspectLink(valid.data, controller.signal);
      if (controller.signal.aborted) return;
      setInspection(result);
      setSource(result.sourceUrl);
      selectCandidate(result.selectedCandidateId);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setInspecting(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted && initialUrl) void inspect(initialUrl);
    });
    return () => {
      mounted = false;
      inFlight.current?.abort();
    };
  }, [initialUrl]);

  async function save() {
    if (!inspection || !candidateId || saving || expired) return;
    const identity = `${inspection.importId}:${candidateId}`;
    const key = keys.current.get(identity) ?? crypto.randomUUID();
    keys.current.set(identity, key);
    setSaving(true);
    setFailure("");
    try {
      await saveCandidate(inspection.importId, candidateId, key);
      onSaved();
    } catch (error) {
      if (error instanceof BoardApiError && error.code === "import_expired")
        setExpired(true);
      setFailure(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  function changeUrl(input: string) {
    inFlight.current?.abort();
    setUrl(input);
    setInspecting(false);
    setSource(undefined);
    setInspection(null);
    setExpired(false);
    selectCandidate(null);
    setFailure("");
  }

  const showLinkResult = source && !inspecting;

  return (
    <div className={styles.addBody}>
      <input
        type="file"
        accept={imageMimeSchema.options.join(",")}
        multiple={!source}
        ref={fileInput}
        hidden
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          if (files.length) onUpload(files, source);
        }}
      />
      {!source && (
        <div className={styles.filePicker}>
          <div>
            <h3>Upload images</h3>
            <p>JPEG, PNG, WebP, or AVIF</p>
          </div>
          <button
            className={styles.secondaryButton}
            type="button"
            data-initial-focus={initialUrl ? undefined : true}
            onClick={() => fileInput.current?.click()}
          >
            Choose files
          </button>
        </div>
      )}
      <form
        className={styles.linkForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void inspect(url);
        }}
      >
        <label htmlFor="pin-link">Link URL</label>
        <div className={styles.linkInputRow}>
          <input
            id="pin-link"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://"
            data-initial-focus={initialUrl ? true : undefined}
            value={url}
            disabled={saving}
            onChange={(event) => changeUrl(event.target.value)}
          />
          <button
            type="submit"
            className={styles.secondaryButton}
            disabled={!url.trim() || inspecting || saving}
          >
            {expired ? "Preview again" : "Preview link"}
          </button>
        </div>
      </form>

      {inspecting && (
        <p role="status" className={styles.muted}>
          Finding images…
        </p>
      )}
      {failure && (
        <p role="alert" className={styles.error}>
          {failure}
        </p>
      )}

      {showLinkResult && (
        <section className={styles.linkResult}>
          <header className={styles.linkResultHeader}>
            {inspection?.title && <h3>{inspection.title}</h3>}
            <SourceLink url={source} provider={inspection?.provider} />
          </header>
          {inspection?.candidates.length ? (
            <fieldset
              className={styles.candidateField}
              disabled={saving || expired}
            >
              <legend className={styles.srOnly}>Choose an image</legend>
              <div
                className={
                  inspection.candidates.length === 1
                    ? styles.oneCandidate
                    : styles.candidates
                }
              >
                {inspection.candidates.map((candidate, index) => (
                  <label key={candidate.id} className={styles.candidate}>
                    <input
                      type="radio"
                      name="candidate"
                      checked={candidate.id === candidateId}
                      onChange={() => selectCandidate(candidate.id)}
                      aria-label={`Image ${index + 1}, ${candidate.width} by ${candidate.height} pixels`}
                    />
                    <span className={styles.candidateImage}>
                      <img
                        src={candidate.previewUrl}
                        alt=""
                        width={candidate.width}
                        height={candidate.height}
                      />
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            !failure && (
              <p className={styles.muted}>
                No usable images found. You can attach one to this link.
              </p>
            )
          )}
          <div className={styles.actions}>
            <button
              className={styles.secondaryButton}
              type="button"
              disabled={saving}
              onClick={() => fileInput.current?.click()}
            >
              Attach an image
            </button>
            {inspection?.candidates.length ? (
              <button
                className={styles.primaryButton}
                type="button"
                disabled={!candidateId || saving || expired}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Save pin"}
              </button>
            ) : null}
          </div>
        </section>
      )}
    </div>
  );
}
