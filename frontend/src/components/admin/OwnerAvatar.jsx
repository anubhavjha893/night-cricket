import React, { useEffect, useState } from "react";
import { privatePhotoResponse } from "../../services/directUpload";

export function OwnerAvatar({ owner, className = "" }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (!owner.photoId) return;
    const controller = new AbortController();
    let objectUrl;
    setUrl("");
    privatePhotoResponse(
      owner.photoId,
      AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    )
      .then((response) => {
        if (!response.ok) throw new Error("Owner photo unavailable");
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [owner.photoId]);

  const initials = owner.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <span className={`owner-avatar ${className}`}>
      {url ? <img src={url} alt={`${owner.name} profile`} /> : initials}
    </span>
  );
}
