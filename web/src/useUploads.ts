import { useRef, useState } from "react";
import { MAX_IMAGE_BYTES, type Pin } from "../../shared/api";
import { BoardApiError, errorMessage, uploadPin } from "./api";

type Upload = { key: string; file: File; sourceUrl?: string };
export type UploadStatus = Upload & { error?: string; retryable?: boolean };

export function useUploads(onSave: (file: File, pin: Pin) => void) {
  const [jobs, setJobs] = useState<UploadStatus[]>([]);
  const pending = useRef<Upload[]>([]);
  const running = useRef(false);

  async function drain() {
    if (running.current) return;
    running.current = true;
    try {
      let upload = pending.current.shift();
      while (upload) {
        const { key, file, sourceUrl } = upload;
        try {
          const pin = await uploadPin(file, key, sourceUrl);
          setJobs((current) => current.filter((item) => item.key !== key));
          onSave(file, pin);
        } catch (error) {
          const retryable = !(
            error instanceof BoardApiError &&
            (error.code === "unsupported_image" ||
              error.code === "image_too_large")
          );
          setJobs((current) =>
            current.map((item) =>
              item.key === key
                ? { ...item, error: errorMessage(error), retryable }
                : item,
            ),
          );
        }
        upload = pending.current.shift();
      }
    } finally {
      running.current = false;
    }
  }

  function add(files: File[], sourceUrl?: string) {
    const uploads = files.map((file) => {
      const upload = { key: crypto.randomUUID(), file, sourceUrl };
      if (file.size > MAX_IMAGE_BYTES) {
        return {
          ...upload,
          error: "Choose an image under 20 MiB.",
          retryable: false,
        };
      }
      pending.current.push(upload);
      return upload;
    });
    setJobs((current) => [...current, ...uploads]);
    void drain();
  }

  function retry(upload: Upload) {
    const { key, file, sourceUrl } = upload;
    setJobs((current) =>
      current.map((item) =>
        item.key === key ? { key, file, sourceUrl } : item,
      ),
    );
    pending.current.push({ key, file, sourceUrl });
    void drain();
  }

  function dismiss(key: string) {
    setJobs((current) => current.filter((item) => item.key !== key));
  }

  return { jobs, add, retry, dismiss };
}
