"use client";

import { upload } from "@vercel/blob/client";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ClipboardEvent,
} from "react";
import { attachmentMessages } from "@/lib/attachment-messages";
import {
  ApiError,
  Notice,
  api,
  ErrorNotice,
  useAuth,
  useDraft,
  useLocale,
} from "./ui";
import styles from "./discussion-attachments.module.css";

type Limits = { maxImages: number; maxBytes: number; maxPixels: number };
type ImageDraft = {
  key: string;
  id?: string;
  name: string;
  caption: string;
  status: "uploading" | "validating" | "ready" | "failed";
  previewUrl?: string;
  problem?: "interrupted" | "expired" | "failed" | "size" | "format";
};
type Draft = { draftId: string; images: ImageDraft[] };
type ReadyImage = { id: string; status: string; previewUrl?: string };

export function useAttachmentDraft(scope: string) {
  const auth = useAuth();
  const locale = useLocale();
  const m = attachmentMessages(locale);
  const [draft, setDraft, clear, restored] = useDraft<Draft>(
    `attachments-${scope}-${auth.user?.id ?? "guest"}`,
    { draftId: "", images: [] },
  );
  const [limits, setLimits] = useState<Limits | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<keyof typeof m | null>(null);
  const [checked, setChecked] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const files = useRef(new Map<string, File>());
  const current = useRef(draft);
  current.current = draft;
  const counter = useRef(0);
  const busy = useRef(new Set<string>());
  useEffect(() => {
    setChecked(false);
    setLimits(null);
    if (!auth.user) return;
    let active = true;
    api<Limits>("/api/attachments/config")
      .then((value) => {
        if (active) setLimits(value);
      })
      .catch((e) => {
        if (active) {
          setError(e);
          setMessage("limitsFailed");
        }
      });
    return () => {
      active = false;
    };
  }, [auth.user?.id]);
  useEffect(() => {
    if (!restored || !auth.user) return;
    let active = true;
    // Authentication can change the storage key before the hook's next render.
    // Read that key directly so an expired saved reference is never admitted as ready.
    let saved = current.current;
    try {
      const raw = sessionStorage.getItem(
        `metro:attachments-${scope}-${auth.user.id}`,
      );
      saved = raw ? (JSON.parse(raw) as Draft) : { draftId: "", images: [] };
    } catch {
      /* The in-memory draft remains available when storage is disabled. */
    }

    if (!saved.draftId || !saved.images.length) {
      setChecked(true);
      return;
    }
    api<{ attachments: ReadyImage[] }>(
      `/api/attachments?draftId=${encodeURIComponent(saved.draftId)}`,
    )
      .then(({ attachments }) => {
        if (!active) return;
        setDraft((previous) => ({
          ...previous,
          images: previous.images.map((item) => {
            const remote = attachments.find(
              (value) => String(value.id) === item.id,
            );
            if (remote?.status === "ready")
              return {
                ...item,
                status: "ready",
                previewUrl: remote.previewUrl,
                problem: undefined,
              };
            return {
              ...item,
              status: "failed",
              problem:
                remote && !["deleted", "removed"].includes(remote.status)
                  ? "interrupted"
                  : "expired",
            };
          }),
        }));
        setChecked(true);
      })
      .catch((e) => {
        if (active) {
          setError(e);
          setMessage("blocked");
        }
      });
    return () => {
      active = false;
    };
  }, [restored, auth.user?.id, scope, setDraft]);
  function patch(key: string, value: Partial<ImageDraft>) {
    setDraft((previous) => ({
      ...previous,
      images: previous.images.map((item) =>
        item.key === key ? { ...item, ...value } : item,
      ),
    }));
  }
  async function send(key: string, file: File, draftId: string) {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    setError(null);
    patch(key, { status: "uploading", problem: undefined });
    let id: string | undefined;
    try {
      const reservation = await api<{ id: string; pathname: string }>(
        "/api/attachments/reserve",
        {
          method: "POST",
          body: JSON.stringify({
            draftId,
            bytes: file.size,
            contentType: file.type,
          }),
        },
      );
      id = String(reservation.id);
      patch(key, { id });
      await upload(reservation.pathname, file, {
        access: "private",
        handleUploadUrl: "/api/attachments/token",
        clientPayload: JSON.stringify({ id }),
        onUploadProgress: (event) =>
          setProgress((previous) => ({ ...previous, [key]: event.percentage })),
      });
      patch(key, { status: "validating" });
      const result = await api<ReadyImage>("/api/attachments/complete", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      if (result.status !== "ready")
        throw new Error("Attachment validation did not complete");
      patch(key, {
        status: "ready",
        previewUrl: result.previewUrl,
        problem: undefined,
      });
      files.current.delete(key);
    } catch (e) {
      setError(e);
      patch(key, { status: "failed", problem: "failed" });
    } finally {
      busy.current.delete(key);
    }
  }
  function add(incoming: File[]) {
    if (!auth.user || !restored || !checked || !limits) return;
    setMessage(null);
    const previous = current.current;
    if (previous.images.length + incoming.length > limits.maxImages) {
      setMessage("count");
      return;
    }
    const draftId =
      previous.draftId ||
      `${scope}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const additions: ImageDraft[] = incoming.map((file) => {
      const key = `${Date.now().toString(36)}-${++counter.current}`;
      files.current.set(key, file);
      const problem = !["image/png", "image/jpeg", "image/webp"].includes(
        file.type,
      )
        ? "format"
        : file.size > limits.maxBytes
          ? "size"
          : undefined;
      return {
        key,
        name: file.name || "image",
        caption: "",
        status: problem ? "failed" : "uploading",
        problem,
      };
    });
    const next = { draftId, images: [...previous.images, ...additions] };
    current.current = next;
    setDraft(next);
    additions.forEach((item) => {
      if (!item.problem)
        void send(item.key, files.current.get(item.key)!, draftId);
    });
  }
  function paste(event: ClipboardEvent) {
    const images = Array.from(event.clipboardData.files).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (images.length && auth.user) {
      event.preventDefault();
      add(images);
    }
  }
  function drop(event: DragEvent) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    add(Array.from(event.dataTransfer.files));
  }
  const blocked =
    draft.images.length > 0 &&
    (!auth.user ||
      !checked ||
      !limits ||
      draft.images.length > limits.maxImages ||
      draft.images.some((item) => item.status !== "ready"));
  return {
    draft,
    restored,
    checked,
    limits,
    error,
    message,
    progress,
    blocked,
    add,
    paste,
    drop,
    clear: () => {
      clear();
      files.current.clear();
      setMessage(null);
      setError(null);
    },
    payload: draft.images.length
      ? {
          attachmentDraftId: draft.draftId,
          attachments: draft.images.map((item) => ({
            id: item.id!,
            caption: item.caption,
          })),
        }
      : {},
    caption: (key: string, caption: string) => patch(key, { caption }),
    remove: async (item: ImageDraft) => {
      if (busy.current.has(item.key)) return;
      try {
        if (item.id && item.problem !== "expired")
          await api(`/api/attachments/${item.id}`, { method: "DELETE" });
        files.current.delete(item.key);
        setMessage(null);
        setDraft((previous) => ({
          ...previous,
          images: previous.images.filter((image) => image.key !== item.key),
        }));
        setError(null);
      } catch (e) {
        setError(e);
      }
    },
    retry: (item: ImageDraft) => {
      const file = files.current.get(item.key);
      if (!file) {
        patch(item.key, { problem: "interrupted" });
        return;
      }
      // A completed reservation is rechecked before any second upload is created.
      if (item.id) {
        void api<ReadyImage>("/api/attachments/complete", {
          method: "POST",
          body: JSON.stringify({ id: item.id }),
        })
          .then((result) => {
            if (result.status === "ready") {
              setError(null);
              patch(item.key, {
                status: "ready",
                previewUrl: result.previewUrl,
                problem: undefined,
              });
            } else patch(item.key, { problem: "interrupted" });
          })
          .catch((e) => {
            setError(e);
            patch(item.key, { problem: "interrupted" });
          });
      } else void send(item.key, file, draft.draftId);
    },
  };
}
export function AttachmentComposer({
  state,
}: {
  state: ReturnType<typeof useAttachmentDraft>;
}) {
  const locale = useLocale();
  const auth = useAuth();
  const m = attachmentMessages(locale);
  if (!auth.user) return <p className="field-hint">{m.guest}</p>;
  return (
    <section className={styles.composer} aria-label={m.title}>
      <strong>{m.title}</strong>
      <p className="field-hint">{m.hint}</p>
      {state.limits && (
        <p className="field-hint">
          {m.limits
            .replace("{count}", String(state.limits.maxImages))
            .replace("{mib}", String(state.limits.maxBytes / 1048576))
            .replace("{pixels}", state.limits.maxPixels.toLocaleString(locale))}
        </p>
      )}
      <label className={styles.choose}>
        {m.choose}
        <input
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          aria-label={m.choose}
          disabled={!state.limits || !state.checked}
          onChange={(event) => {
            state.add(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
      </label>
      {!state.checked && <p role="status">{m.checking}</p>}
      {state.message && <p role="alert">{m[state.message]}</p>}
      <AttachmentErrorNotice error={state.error} />
      <div className={styles.grid}>
        {state.draft.images.map((item) => (
          <div className={styles.card} key={item.key}>
            {item.previewUrl && (
              <img
                src={item.previewUrl}
                alt={item.caption || item.name}
                className={styles.preview}
              />
            )}
            <span className={styles.name}>{item.name}</span>
            <span role="status">
              {item.status === "uploading"
                ? `${m.uploading} ${Math.round(state.progress[item.key] ?? 0)}%`
                : item.status === "validating"
                  ? m.validating
                  : item.status === "ready"
                    ? m.ready
                    : m[item.problem ?? "failed"]}
            </span>
            {item.status === "uploading" && (
              <progress
                max={100}
                value={state.progress[item.key] ?? 0}
                aria-label={m.uploading}
              />
            )}
            <label>
              {m.caption}
              <input
                value={item.caption}
                maxLength={500}
                onChange={(event) =>
                  state.caption(item.key, event.target.value)
                }
              />
            </label>
            <div className={styles.actions}>
              {item.status === "failed" &&
                !["size", "format", "expired"].includes(item.problem ?? "") && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => state.retry(item)}
                  >
                    {m.retry}
                  </button>
                )}
              <button
                type="button"
                className="button button-secondary"
                disabled={
                  item.status === "uploading" || item.status === "validating"
                }
                onClick={() => void state.remove(item)}
              >
                {m.remove}
              </button>
            </div>
          </div>
        ))}
      </div>
      {state.blocked && <p role="alert">{m.blocked}</p>}
    </section>
  );
}

type PublishedImage = {
  id: string;
  imageUrl: string;
  previewUrl: string;
  caption?: string;
  width: number;
  height: number;
};
export function AttachmentGallery({
  images,
  onRemoved,
}: {
  images?: PublishedImage[];
  onRemoved?: () => void;
}) {
  const m = attachmentMessages(useLocale());
  const auth = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<PublishedImage | null>(null);
  const [originalSize, setOriginalSize] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [cleanupPending, setCleanupPending] = useState(false);
  const visible = images?.filter((item) => !hidden.includes(item.id)) ?? [];
  async function remove(item: PublishedImage) {
    if (!window.confirm(m.confirmRemove)) return;
    setRemoving(item.id);
    try {
      const result = await api<{ cleanupPending?: boolean }>(
        `/api/attachments/${item.id}`,
        { method: "DELETE" },
      );
      setError(null);
      setCleanupPending(result.cleanupPending === true);
      setHidden((previous) => [...previous, item.id]);
      onRemoved?.();
    } catch (e) {
      setError(e);
    } finally {
      setRemoving(null);
    }
  }
  return (
    <>
      {!!visible.length && (
        <div className={styles.grid}>
          {visible.map((item) => (
            <figure className={styles.card} key={item.id}>
              <button
                type="button"
                className={styles.open}
                aria-label={`${m.enlarge}${item.caption ? `: ${item.caption}` : ""}`}
                onClick={() => {
                  setSelected(item);
                  setOriginalSize(false);
                  dialog.current?.showModal();
                }}
              >
                <img
                  src={item.previewUrl}
                  alt={item.caption || m.title}
                  className={styles.preview}
                  loading="lazy"
                />
              </button>
              {item.caption && <figcaption>{item.caption}</figcaption>}
              {auth.user?.role === "admin" && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={removing !== null}
                  onClick={() => void remove(item)}
                >
                  {m.removePublished}
                </button>
              )}
            </figure>
          ))}
        </div>
      )}
      <AttachmentErrorNotice error={error} />
      {cleanupPending && <Notice>{m.cleanupPending}</Notice>}
      <dialog
        ref={dialog}
        aria-label={m.title}
        className={styles.dialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className={styles.toolbar}>
          <button
            type="button"
            className="button button-secondary"
            aria-pressed={originalSize}
            onClick={() => setOriginalSize((value) => !value)}
          >
            {originalSize ? m.fit : m.zoom}
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => dialog.current?.close()}
          >
            {m.close}
          </button>
        </div>
        {selected && (
          <>
            <div className={styles.fullImage} tabIndex={0} aria-label={m.title}>
              <img
                src={selected.imageUrl}
                alt={selected.caption || m.title}
                width={selected.width}
                height={selected.height}
                style={
                  originalSize
                    ? { width: selected.width, maxWidth: "none" }
                    : undefined
                }
              />
            </div>
            {selected.caption && <p>{selected.caption}</p>}
          </>
        )}
      </dialog>
    </>
  );
}

export function AttachmentErrorNotice({ error }: { error: unknown }) {
  const m = attachmentMessages(useLocale());
  const keys: Record<string, keyof typeof m> = {
    attachment_bytes: "size",
    attachment_pixels: "pixels",
    attachment_format: "format",
    attachment_invalid: "invalid",
    attachment_count: "count",
    attachment_policy_changed: "policy",
    attachment_not_found: "expired",
    attachment_expired: "expired",
    attachment_not_ready: "blocked",
    attachment_daily_quota: "dailyQuota",
    attachment_storage_quota: "storageQuota",
    attachment_configuration: "configuration",
    attachment_storage_configuration: "configuration",
    attachment_outcome_unknown: "unknown",
    attachment_upload_missing: "interrupted",
    attachment_changed: "interrupted",
    attachment_preview: "failed",
    attachment_draft: "expired",
  };
  const key =
    error instanceof ApiError ? keys[error.code.toLowerCase()] : undefined;
  return key ? (
    <Notice tone="error">{m[key]}</Notice>
  ) : (
    <ErrorNotice error={error} />
  );
}
