import { DownloadSimple } from "@phosphor-icons/react";
import { appUrl } from "../api/client";

/** Owners can download everything the company has in Nighty. */
export function DataSettings() {
  return <div className="plan-settings">
    <section className="settings-card"><header><h2>Download all data</h2><p>A ZIP file with every team, person, shift, entry, Tag post, attachment and audit event, as JSON and the original files. Password hashes and secrets are left out.</p></header>
      <footer><a className="primary-button" href={appUrl("/api/company/export")} download><DownloadSimple /> Download ZIP</a></footer></section>
  </div>;
}
