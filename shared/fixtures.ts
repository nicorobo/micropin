import type { ApiError, InspectResponse, Pin, PinPage, Tag } from "./api";

export const sampleTags: Tag[] = [
  { name: "album art", label: "Album Art" },
  { name: "portrait", label: "Portrait" },
];
const id = "6e12d6c9-78bb-40c6-b913-48c3c05180c1";
const importId = "11be6458-2f70-45c7-a7c9-be7cf2bbce2c";
const candidateId = "a1a02022-6adf-49af-a8d4-ce0b1f295080";

export const samplePin: Pin = {
  id,
  createdAt: "2026-12-01T20:00:00.000Z",
  updatedAt: "2026-12-01T20:00:00.000Z",
  sourceUrl: "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy",
  provider: "spotify",
  note: "Type treatment for the record sleeve",
  tags: sampleTags,
  media: {
    original: {
      url: `/api/media/${id}/original`,
      width: 800,
      height: 1200,
      mime: "image/jpeg",
      bytes: 58754,
    },
    thumbnails: [
      {
        url: `/api/media/${id}/320`,
        width: 213,
        height: 320,
        size: 320,
        mime: "image/avif",
      },
      {
        url: `/api/media/${id}/640`,
        width: 427,
        height: 640,
        size: 640,
        mime: "image/avif",
      },
    ],
  },
};
export const samplePage: PinPage = { pins: [samplePin], nextCursor: null };
export const sampleInspection: InspectResponse = {
  importId,
  expiresAt: "2026-12-01T20:10:00.000Z",
  sourceUrl: samplePin.sourceUrl!,
  provider: "spotify",
  title: "Album cover",
  candidates: [
    {
      id: candidateId,
      previewUrl: `/api/imports/${importId}/candidates/${candidateId}`,
      width: 800,
      height: 1200,
    },
  ],
  selectedCandidateId: candidateId,
};
export const sampleExpired: ApiError = {
  error: {
    code: "import_expired",
    message: "This preview expired. Inspect the link again.",
  },
};
