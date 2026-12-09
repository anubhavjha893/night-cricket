import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, Rotate3D, ZoomIn } from "lucide-react";
import "../../styles/match-ball.css";

export function MatchBall({ className = "" }) {
  const canvas = useRef(null);
  const controls = useRef(null);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [spinning, setSpinning] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let renderer;
    const fail = (message) => {
      if (controller.signal.aborted) return;
      setError(message);
      setReady(false);
      setActive(false);
    };
    import("../../utils/matchBallRenderer")
      .then(({ createMatchBall }) => {
        controller.signal.throwIfAborted();
        return createMatchBall(canvas.current, {
          signal: controller.signal,
          onReady: () => {
            if (!controller.signal.aborted) setReady(true);
          },
          onError: fail,
        });
      })
      .then((result) => {
        renderer = result;
        if (controller.signal.aborted) result.dispose();
        else controls.current = result;
      })
      .catch(() =>
        fail(
          "3D preview is unavailable. The ball preview is still visible below.",
        ),
      );
    return () => {
      controller.abort();
      renderer?.dispose();
      controls.current = null;
    };
  }, [active]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      if (media.matches) setSpinning(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  useEffect(() => {
    controls.current?.setSpinning(spinning);
  }, [spinning, ready]);

  return (
    <div className={`match-ball ${className}`} data-ready={ready}>
      <div className="match-ball-stage">
        <div className="match-ball-orbit" aria-hidden="true" />
        <div className="match-ball-shadow" aria-hidden="true" />
        <img
          className="match-ball-poster"
          src="/assets/match-ball/poster.webp"
          alt="Oxblood red leather cricket ball with six rows of cream stitching"
          width="600"
          height="480"
          loading="lazy"
          decoding="async"
          hidden={ready}
        />
        {active && (
          <canvas
            ref={canvas}
            className="match-ball-canvas"
            tabIndex={ready ? 0 : -1}
            aria-label="Interactive cricket ball. Drag or use arrow keys to rotate, plus and minus to zoom, and zero to reset."
            style={{ visibility: ready ? "visible" : "hidden" }}
          />
        )}
      </div>
      <div className="match-ball-controls">
        {!active ? (
          <button
            type="button"
            onClick={() => {
              setError("");
              setActive(true);
            }}
          >
            <Rotate3D size={16} aria-hidden="true" />{" "}
            {error ? "Retry 3D preview" : "Explore in 3D"}
          </button>
        ) : !ready ? (
          <span role="status">Loading match ball…</span>
        ) : (
          <>
            <button
              type="button"
              aria-pressed={spinning}
              onClick={() => setSpinning((current) => !current)}
            >
              <Rotate3D size={16} aria-hidden="true" />{" "}
              {spinning ? "Pause rotation" : "Rotate ball"}
            </button>
            <button type="button" onClick={() => controls.current?.detail()}>
              <ZoomIn size={16} aria-hidden="true" /> Seam detail
            </button>
            <button
              type="button"
              aria-label="Reset ball view"
              onClick={() => controls.current?.reset()}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      <p className="match-ball-hint" role={error ? "status" : undefined}>
        {error ||
          (ready
            ? "Drag to rotate · Use arrow keys when focused"
            : "Oxblood leather. Six rows of cream stitching.")}
      </p>
    </div>
  );
}
