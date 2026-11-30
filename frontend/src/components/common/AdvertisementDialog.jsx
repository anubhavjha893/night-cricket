import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { API_BASE } from "../../services/api";
import { useApp } from "../../hooks/useApp";
import "../../styles/advertisement.css";

export function AdvertisementDialog() {
  const { config, configLoading } = useApp();
  const [open, setOpen] = useState(false);
  const shown = useRef(false);
  const ad = config?.advertisement;

  useEffect(() => {
    if (configLoading || shown.current || !ad?.enabled || !ad.imageUrl) return;
    shown.current = true;
    const imageUrl = `${API_BASE}${ad.imageUrl}`;
    const imageWarmup = new Image();
    imageWarmup.decoding = "async";
    imageWarmup.src = imageUrl;
    const timer = setTimeout(() => setOpen(true), Math.max(0, Number(ad.delaySeconds) || 0) * 1000);
    return () => {
      clearTimeout(timer);
      imageWarmup.src = "";
    };
  }, [configLoading, ad?.enabled, ad?.imageUrl, ad?.delaySeconds]);

  if (!open || !ad?.imageUrl) return null;
  return (
    <div className="advertisement-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="advertisement-card" role="dialog" aria-modal="true" aria-label="Advertisement">
        <button type="button" className="advertisement-close" aria-label="Close advertisement" onClick={() => setOpen(false)}><X size={22} /></button>
        <img src={`${API_BASE}${ad.imageUrl}`} alt="Advertisement" loading="eager" decoding="async" />
      </section>
    </div>
  );
}
