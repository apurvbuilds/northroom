import type { JobRow } from "../catalog/db.js";
import type { TrackView } from "../catalog/search.js";
import { DURATIONS, GENRES, MOODS, USE_CASES } from "../shared/taxonomy.js";
import { escapeHtml, formatDuration } from "./page.js";

export function adminPage(input: {
  stats: {
    tracks: number;
    published: number;
    review: number;
    jobs: number;
    succeeded: number;
    failed: number;
    pending: number;
    storageBytes: number;
    spendMonth: number;
    plays: number;
    downloads: number;
  };
  jobs: JobRow[];
  review: TrackView[];
  musicConfigured: boolean;
  musicNote: string;
  caps: { daily: number; monthly: number; perTrack: number; rpm: number; concurrency: number };
}): string {
  return `<section class="page-intro">
    <h1>Library desk</h1>
    <p>${escapeHtml(input.musicNote)}</p>
  </section>
  <section class="stats">
    ${stat("Tracks", String(input.stats.tracks))}
    ${stat("Published", String(input.stats.published))}
    ${stat("In review", String(input.stats.review))}
    ${stat("Jobs", String(input.stats.jobs))}
    ${stat("Succeeded", String(input.stats.succeeded))}
    ${stat("Failed", String(input.stats.failed))}
    ${stat("Pending", String(input.stats.pending))}
    ${stat("Storage", formatBytes(input.stats.storageBytes))}
    ${stat("Month spend", `$${input.stats.spendMonth.toFixed(2)}`)}
    ${stat("Plays", String(input.stats.plays))}
    ${stat("Downloads", String(input.stats.downloads))}
  </section>
  <section class="desk-grid">
    <form class="desk-form" id="enqueue" action="/api/admin/jobs" method="post">
      <h2>Queue a generation</h2>
      <p class="note">Caps: ${input.caps.rpm} music requests/minute, concurrency ${input.caps.concurrency}, $${input.caps.perTrack.toFixed(2)} estimated per track, $${input.caps.daily.toFixed(2)}/day, $${input.caps.monthly.toFixed(2)}/month. Nothing is published automatically.</p>
      <label>Mood <select name="mood" required>${MOODS.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label>Genre <select name="genre" required>${GENRES.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label>Use <select name="useCase" required>${USE_CASES.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label>Duration <select name="duration" required>${DURATIONS.map((item) => `<option value="${item.slug}">${escapeHtml(item.name)}</option>`).join("")}</select></label>
      <label>Energy <select name="energy"><option>low</option><option selected>medium</option><option>high</option></select></label>
      <label>Vocals <select name="vocals"><option value="instrumental">instrumental</option><option value="vocal">vocal</option></select></label>
      <label>Instrumentation <input name="instrumentation" required value="acoustic guitar, light percussion, felt piano"></label>
      <label>Title hint <input name="titleHint" placeholder="Optional"></label>
      <label>Scene <input name="scene" placeholder="Optional, for example a winter train platform"></label>
      <label>Custom prompt <textarea name="prompt" rows="5" placeholder="Leave blank to use the composed brief."></textarea></label>
      <label>Priority <input name="priority" type="number" value="0"></label>
      <button type="submit" ${input.musicConfigured ? "" : "disabled"}>Queue job</button>
      ${input.musicConfigured ? "" : "<p class=\"note\">Queue stays closed until XAI_MUSIC_MODEL is set to a model the docs actually list.</p>"}
    </form>
    <div>
      <h2>Jobs</h2>
      <table>
        <thead><tr><th>Status</th><th>Prompt</th><th>Attempts</th><th></th></tr></thead>
        <tbody>
          ${input.jobs.map((job) => `<tr>
            <td>${escapeHtml(job.status)}</td>
            <td>${escapeHtml(job.prompt.slice(0, 140))}${job.error ? `<br><small>${escapeHtml(job.error)}</small>` : ""}</td>
            <td>${job.attempts}/${job.max_attempts}</td>
            <td>
              ${job.status === "queued" || job.status === "running" ? `<button type="button" data-job="${job.id}" data-action="pause">Pause</button>` : ""}
              ${job.status === "paused" ? `<button type="button" data-job="${job.id}" data-action="resume">Resume</button>` : ""}
            </td>
          </tr>`).join("") || "<tr><td colspan=\"4\">No jobs yet.</td></tr>"}
        </tbody>
      </table>
      <h2>Review</h2>
      <ul class="review">
        ${input.review.map((track) => `<li>
          <strong>${escapeHtml(track.title)}</strong>
          <span>${formatDuration(track.durationSeconds)} · score ${track.qualityScore?.toFixed(2) ?? "—"}</span>
          <p>${escapeHtml(track.qualityNotes || "No automated notes.")}</p>
          <button type="button" data-play="${track.slug}" data-title="${escapeHtml(track.title)}" data-src="/api/tracks/${track.slug}/audio?preview=1">Preview</button>
          <button type="button" data-track="${track.id}" data-decision="published">Approve</button>
          <button type="button" data-track="${track.id}" data-decision="rejected">Reject</button>
        </li>`).join("") || "<li>Nothing is waiting for a person.</li>"}
      </ul>
    </div>
  </section>
  <script src="/admin.js" defer></script>`;
}

function stat(label: string, value: string): string {
  return `<div class="stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
