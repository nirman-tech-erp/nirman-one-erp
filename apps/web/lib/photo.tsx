"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { api, apiFileUrl } from "./api";

/**
 * Phone cameras take 4–12 MB photos. Shrink to at most 1600 px on the long
 * side as JPEG before sending: about 200–400 KB, still sharp enough to read a
 * bill or check rebar spacing, and quick to send over a site's mobile data.
 */
export async function shrinkPhoto(file: File, maxSide = 1600): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That file is not a photo we can read."));
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not prepare the photo."))), "image/jpeg", 0.8));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Send a photo of a task, expense or diary entry. Returns the stored photo's id. */
export async function uploadPhoto(entityType: "TASK" | "EXPENSE" | "DAILY_LOG", entityId: string, file: File) {
  const blob = await shrinkPhoto(file);
  const name = encodeURIComponent(file.name.replace(/\.[^.]+$/, "") + ".jpg");
  const out = await api<{ id: string }>(
    `/documents/upload?entityType=${entityType}&entityId=${entityId}&fileName=${name}`,
    { method: "POST", body: blob, headers: { "Content-Type": "image/jpeg" } },
  );
  return out.id;
}

/** A "Take / choose photo" button. On phones it offers the camera directly. */
export function PhotoButton({ label = "Add photo", onPick, busy }: {
  label?: string; onPick: (f: File) => void; busy?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <button type="button" disabled={busy} onClick={() => ref.current?.click()}
        className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-stone-300 text-stone-700 hover:bg-stone-50 disabled:opacity-50">
        <Camera size={15} /> {busy ? "Sending…" : label}
      </button>
    </>
  );
}

/** A stored photo as a small thumbnail; tap to see it full size. */
export function Photo({ docId, size = 64 }: { docId: string; size?: number }) {
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true, made = "";
    apiFileUrl(`/documents/${docId}/content`).then((u) => { made = u; if (alive) setUrl(u); }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [docId]);
  if (!url) return <span className="inline-block bg-stone-100 rounded-lg" style={{ width: size, height: size }} />;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-block align-middle">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="Photo" className="rounded-lg object-cover border border-stone-200" style={{ width: size, height: size }} />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <button className="absolute top-4 right-4 text-white" aria-label="Close"><X size={28} /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Photo" className="max-w-full max-h-full rounded-lg" />
        </div>
      )}
    </>
  );
}
