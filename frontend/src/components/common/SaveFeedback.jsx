import React, { useEffect } from "react";
import { BadgeCheck, CircleAlert, X } from "lucide-react";
import "../../styles/save-feedback.css";

export function SaveFeedback({ feedback, onClose }) {
  useEffect(() => {
    if (!feedback || feedback.tone === "error") return undefined;
    const timer = setTimeout(onClose, 6500);
    return () => clearTimeout(timer);
  }, [feedback, onClose]);

  if (!feedback) return null;
  const failed = feedback.tone === "error";
  return (
    <div
      className={`save-feedback ${failed ? "error" : "success"}`}
      role={failed ? "alert" : "status"}
      aria-live={failed ? "assertive" : "polite"}
    >
      {failed ? <CircleAlert size={21} /> : <BadgeCheck size={21} />}
      <div>
        <strong>{failed ? "Changes not saved" : "Changes saved"}</strong>
        <span>{feedback.message}</span>
      </div>
      <button type="button" aria-label="Close notification" onClick={onClose}>
        <X size={18} />
      </button>
    </div>
  );
}
