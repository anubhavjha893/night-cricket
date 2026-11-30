import React, { useEffect, useState } from "react";
import { Megaphone, MessageCircle, Save } from "lucide-react";
import { api } from "../../services/api";
import { useApp } from "../../hooks/useApp";
import { Alert } from "../common/Alert";
import { Loading } from "../common/Loading";
import { Field } from "../forms/Field";
import { FileUpload } from "../forms/FileUpload";
import { SaveFeedback } from "../common/SaveFeedback";
import { optimizePosterImage } from "../../utils/optimizePosterImage";

const ANNOUNCEMENT_TEMPLATE = `Namaste {{playerName}},

\u{1F3CF} *Urmila Gupta Memorial Cricket Tournament \u{2014} Season 2*

\u{1F4E2} *Mega Auction:* 25 December
\u{1F4CD} *Auction Venue:* Tenughat Panchayat Bhawan
\u{1F3DF}\u{FE0F} *Tournament Venue:* Golden Jubilee Ground, Tenughat
\u{1F4C5} *Registration Last Date:* 2 December

\u{26A0}\u{FE0F} *Mahattvapurna Suchna:* Jald se jald apna registration complete karein. Slots full hone ke baad committee zimmedar nahi hogi.

\u{1F517} *Register Now:*
{{registrationLink}}

\u{1F4F2} *WhatsApp Support:* 8825170314

Kripya is announcement ko apne cricket premi doston ke saath share karein.

\u{2014} Tournament Organising Committee`;

export function AdminCommunication() {
  const { refreshConfig } = useApp();
  const [settings, setSettings] = useState(null);
  const [advertisementPoster, setAdvertisementPoster] = useState(null);
  const [removeAdvertisementPoster, setRemoveAdvertisementPoster] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/admin/communication")
      .then((result) => setSettings({
        whatsappMessage: "",
        advertisementEnabled: false,
        advertisementDelaySeconds: 5,
        ...result,
      }))
      .catch((problem) => setError(problem.message));
  }, []);

  const set = (key) => (event) =>
    setSettings((previous) => ({ ...previous, [key]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setFeedback(null);
    try {
      const body = new FormData();
      body.append("whatsappMessage", settings.whatsappMessage || "");
      body.append("advertisementEnabled", String(Boolean(settings.advertisementEnabled)));
      body.append("advertisementDelaySeconds", String(settings.advertisementDelaySeconds ?? 5));
      body.append("removeAdvertisementPoster", String(removeAdvertisementPoster));
      if (advertisementPoster)
        body.append("advertisementPoster", await optimizePosterImage(advertisementPoster));

      const result = await api("/admin/communication", { method: "PUT", body });
      setSettings(result.settings);
      setAdvertisementPoster(null);
      setRemoveAdvertisementPoster(false);
      setFeedback({ tone: "success", message: "Ads & WhatsApp settings were saved." });
      await refreshConfig();
    } catch (problem) {
      setError(problem.message);
      setFeedback({ tone: "error", message: problem.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-layout">
      <SaveFeedback feedback={feedback} onClose={() => setFeedback(null)} />
      <div className="panel settings-panel">
        <h2><Megaphone size={22} /> Ads & WhatsApp</h2>
        <p>Configure the separate custom message button and the website advertisement.</p>
        {error && <Alert>{error}</Alert>}
        {!settings ? (!error && <Loading />) : (
          <form onSubmit={save}>
            <section className="admin-feature-settings">
              <h3><MessageCircle size={19} /> Custom WhatsApp text</h3>
              <p>This is separate from the existing WhatsApp button and its fixed approval/rejection messages.</p>
              <Field id="whatsappMessage" label="Message text (optional)">
                <textarea id="whatsappMessage" value={settings.whatsappMessage || ""} onChange={set("whatsappMessage")} maxLength={3000} rows={5} placeholder="Enter the text for the custom Send button." />
              </Field>
              {settings.whatsappMessage?.includes("\uFFFD") && <Alert>The saved message contains a damaged character. Use the tournament announcement below, or replace that character, then save again.</Alert>}
              <button type="button" className="button button-secondary" onClick={() => setSettings((previous) => ({ ...previous, whatsappMessage: ANNOUNCEMENT_TEMPLATE }))}>Use this tournament announcement</button>
              <small className="small-note">Dynamic placeholders: <code>{"{{name}}"}</code>/<code>{"{{playerName}}"}</code>, <code>{"{{tournamentName}}"}</code>, <code>{"{{season}}"}</code>, <code>{"{{venue}}"}</code>, <code>{"{{registrationLink}}"}</code>. They are replaced when you click Send. Edit this text and save any time; keep placeholders you want personalized.</small>
            </section>
            <section className="admin-feature-settings">
              <h3><Megaphone size={19} /> Website advertisement</h3>
              <p>Show the saved poster in a centered modal after the selected page-load delay.</p>
              <FileUpload id="advertisementPoster" label="Advertisement poster" optional file={advertisementPoster} onChange={(file, fileError) => { setAdvertisementPoster(file); setError(fileError); }} />
              {settings.advertisementPosterId && <label className="checkbox-line"><input type="checkbox" checked={removeAdvertisementPoster} onChange={(event) => { const remove = event.target.checked; setRemoveAdvertisementPoster(remove); if (remove) setSettings((previous) => ({ ...previous, advertisementEnabled: false })); }} /><span>Remove the saved advertisement poster</span></label>}
              <label className="checkbox-line"><input type="checkbox" checked={Boolean(settings.advertisementEnabled)} onChange={(event) => setSettings((previous) => ({ ...previous, advertisementEnabled: event.target.checked }))} /><span>Enable advertisement on the website</span></label>
              <Field id="advertisementDelaySeconds" label="Show after page load">
                <select id="advertisementDelaySeconds" value={settings.advertisementDelaySeconds ?? 5} onChange={set("advertisementDelaySeconds")}>
                  {[0, 3, 5, 10, 15, 30, 60].map((seconds) => <option key={seconds} value={seconds}>{seconds === 0 ? "Immediately" : `${seconds} seconds`}</option>)}
                </select>
              </Field>
              <small className="small-note">Visitors can close the ad. It appears again on the next full page load.</small>
            </section>
            <button className="button" disabled={busy}><Save size={17} /> {busy ? "Saving…" : "Save Ads & WhatsApp"}</button>
          </form>
        )}
      </div>
    </div>
  );
}
