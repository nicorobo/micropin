import type { UploadStatus } from "./useUploads";
import controls from "./Controls.module.css";
import feedback from "./Feedback.module.css";
import styles from "./UploadQueue.module.css";

type Props = {
  jobs: UploadStatus[];
  notice: string;
  onRetry: (job: UploadStatus) => void;
  onDismiss: (key: string) => void;
};

export function UploadQueue({ jobs, notice, onRetry, onDismiss }: Props) {
  const pending = jobs.filter((job) => !job.error).length;
  return (
    <>
      <p className="sr-only" role="status">
        {pending
          ? `Uploading ${pending} ${pending === 1 ? "image" : "images"}`
          : notice}
      </p>
      {jobs.length > 0 && (
        <ul className={styles.uploadQueue} aria-label="Uploads">
          {jobs.map((job) => (
            <li key={job.key} className={feedback.banner}>
              <span>
                <strong>{job.file.name}</strong>
                <br />
                <span
                  className={job.error ? feedback.error : feedback.muted}
                  role={job.error ? "alert" : undefined}
                >
                  {job.error || "Uploading…"}
                </span>
              </span>
              {job.error && (
                <div className={styles.queueActions}>
                  {job.retryable && (
                    <button
                      type="button"
                      className={controls.secondaryButton}
                      onClick={() => onRetry(job)}
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    className={controls.textButton}
                    onClick={() => onDismiss(job.key)}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
