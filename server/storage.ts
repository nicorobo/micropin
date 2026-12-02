export interface ImageStorage {
  write(
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
    mime: string,
  ): Promise<void>;
  stream(key: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>>>;
  /** Treat a missing object as successfully removed. */
  remove(key: string): Promise<void>;
}
