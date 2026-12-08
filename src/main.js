import { loadJournal, saveJournal } from "./db.js";

const $ = selector => document.querySelector(selector);
const state = { dreams: [], edges: [], dreamCategoryFilter: "all", settings: { startMode: "text" } };
let visibleDreamLimit = 40;
let recorder = null;
let recordingChunks = [];
let recordingBlob = null;
let recordingStartedAt = 0;
let timerHandle = null;
let activeEdgeId = null;
let savedAnswerEdgeId = null;
let deferredInstallPrompt = null;

const installButton = $("#install-app");
const installHelpDialog = $("#install-help");
const textForm = $("#text-form");
const voiceForm = $("#voice-form");
const recordButton = $("#record-button");
const statusBox = $("#capture-status");
const aiDialog = $("#ai-consent");


function isInstalledPwa() {
  return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installButton.textContent = "Install private app";
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installButton.textContent = "App installed";
  installButton.disabled = true;
  setStatus("Dream Atlas was added to this device.");
});

installButton.addEventListener("click", async () => {
  if (isInstalledPwa()) {
    setStatus("Dream Atlas is already installed on this device.");
    return;
  }
  if (!deferredInstallPrompt) {
    installHelpDialog.showModal();
    return;
  }
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  if (choice?.outcome === "accepted") {
    setStatus("Installing Dream Atlas on this device…");
  }
});

$("#close-install-help").addEventListener("click", () => installHelpDialog.close());
installHelpDialog.addEventListener("click", event => {
  if (event.target === installHelpDialog) installHelpDialog.close();
});

function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `dream-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}
function listValues(value) {
  return String(value ?? "").split(",").map(item => item.trim()).filter(Boolean);
}
function dateLabel(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
async function persist() {
  await saveJournal(state);
}
function setStatus(message, tone = "ok") {
  statusBox.textContent = message;
  statusBox.style.color = tone === "error" ? "#f3aaa2" : "#b9e4c9";
}
function setActiveTab(name) {
  const textActive = name === "text";
  $("#text-tab").classList.toggle("active", textActive);
  $("#voice-tab").classList.toggle("active", !textActive);
  $("#text-tab").setAttribute("aria-selected", String(textActive));
  $("#voice-tab").setAttribute("aria-selected", String(!textActive));
  $("#text-panel").hidden = !textActive;
  $("#voice-panel").hidden = textActive;
}

function render() {
  renderDreams();
  renderMap();
  renderEdges();
  updateInviteState();
  $("#dream-count").textContent = state.dreams.length ? `· ${state.dreams.length}` : "";
  $("#start-mode").value = state.settings.startMode ?? "text";
  const aiEnabled = state.settings.aiEnabled === true;
  $("#ai-enabled").checked = aiEnabled;
  $("#ai-enabled").closest(".ai-toggle").querySelector("strong").textContent =
    aiEnabled ? "AI reflections: on" : "AI reflections: off";
}

function buildDreamCategoryFilter() {
  const select = $("#dream-category-filter");
  const previous = state.dreamCategoryFilter || "all";
  const categories = [...new Set(state.dreams.flatMap(dream => Array.isArray(dream.categories) ? dream.categories : []))]
    .filter(value => typeof value === "string" && value.trim())
    .sort((a, b) => a.localeCompare(b));
  select.innerHTML = '<option value="all">All dreams</option>' +
    categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  select.value = categories.includes(previous) ? previous : "all";
  state.dreamCategoryFilter = select.value;
}

function renderDreams() {
  const container = $("#dream-list");
  buildDreamCategoryFilter();
  const selectedCategory = state.dreamCategoryFilter || "all";
  const filtered = state.dreams
    .filter(dream => selectedCategory === "all" || (dream.categories ?? []).includes(selectedCategory))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shown = filtered.slice(0, visibleDreamLimit);
  const more = $("#show-more-dreams");
  more.hidden = filtered.length <= visibleDreamLimit;
  more.textContent = `Show more dreams (${filtered.length - visibleDreamLimit} left)`;

  if (!filtered.length) {
    container.innerHTML = state.dreams.length
      ? '<div class="empty">No dreams are in this category yet.</div>'
      : '<div class="empty">Your first dream can be a sentence, a fragment, or a recording.<br>Nothing is interpreted unless you choose.</div>';
    return;
  }

  container.innerHTML = shown.map(dream => {
    const tags = [
      ...(dream.motifs ?? []).map(value => ({ label: value })),
      dream.feeling && { label: dream.feeling },
      dream.place && { label: dream.place },
      ...(dream.figures ?? []).map(value => ({ label: value })),
      ...(dream.categories ?? []).map(value => ({ label: value, category: true }))
    ].filter(Boolean);
    const audio = dream.audioBlob
      ? `<audio controls preload="none" src="${URL.createObjectURL(dream.audioBlob)}" aria-label="Voice note for ${escapeHtml(dream.title)}"></audio><div class="audio-indicator">● Voice note saved on this device</div>`
      : "";
    return `<article class="dream-card" data-dream-id="${escapeHtml(dream.id)}">
      <div class="dream-card-head">
        <div><h3>${escapeHtml(dream.title)}</h3><div class="dream-date">${escapeHtml(dateLabel(dream.createdAt))}${dream.importedFrom ? " · imported from Diary" : ""}</div></div>
        <button class="small-btn delete-btn" type="button" data-action="delete" aria-label="Delete ${escapeHtml(dream.title)}">Delete</button>
      </div>
      ${dream.narrative ? `<p class="dream-copy">${escapeHtml(dream.narrative)}</p>` : '<p class="dream-copy" style="color:#9c91ad">No written transcript. Audio stays on this device.</p>'}
      ${audio}
      ${tags.length ? `<div class="tags">${tags.map(tag => `<span class="tag">${escapeHtml(tag.label)}</span>`).join("")}</div>` : ""}
      <div class="category-editor">
        <label>Categories · comma separated
          <input type="text" data-action="category-input" maxlength="360" value="${escapeHtml((dream.categories ?? []).join(", "))}" placeholder="Dreams, recurring, family">
        </label>
        <button class="small-btn" type="button" data-action="save-categories">Save categories</button>
      </div>
      <label class="match-consent"><input type="checkbox" data-action="matching-opt-in" ${dream.shareForMatching ? "checked" : ""}> Include its feature labels in future matching</label>
    </article>`;
  }).join("");
}

function renderMap() {
  const stage = $("#map-stage");
  const n = state.dreams.length;
  if (!n) {
    stage.innerHTML = '<div class="map-empty">Your map will appear here.<br>Save dreams, then choose which ones relate.</div>';
    return;
  }
  const mapDreams = state.dreams.slice(0, 40);
  const visibleCount = mapDreams.length;
  const width = 600, height = 260;
  const centerX = width / 2, centerY = height / 2;
  const radiusX = Math.min(225, 45 + visibleCount * 22);
  const radiusY = Math.min(86, 25 + visibleCount * 8);
  const palette = ["#f4a98c", "#c9b8ef", "#b9e4c9", "#f2d28c"];
  const points = new Map();
  mapDreams.forEach((dream, index) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index / Math.max(visibleCount, 1));
    points.set(dream.id, {
      x: centerX + Math.cos(angle) * radiusX,
      y: centerY + Math.sin(angle) * radiusY,
      color: palette[index % palette.length]
    });
  });

  const lines = state.edges.map(edge => {
    const a = points.get(edge.from), b = points.get(edge.to);
    if (!a || !b) return "";
    const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
    return `<g><line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#877a99" stroke-width="1.5" stroke-dasharray="4 5"/><text x="${midX}" y="${midY - 7}" fill="#f2d28c" font-size="9" text-anchor="middle">${escapeHtml(edge.label)}</text></g>`;
  }).join("");

  const nodes = mapDreams.map(dream => {
    const point = points.get(dream.id);
    const label = dream.title.length > 18 ? dream.title.slice(0, 17) + "…" : dream.title;
    return `<g><circle cx="${point.x}" cy="${point.y}" r="9" fill="${point.color}" stroke="#211b31" stroke-width="3"/><text x="${point.x}" y="${point.y + 25}" fill="#f5eddc" font-size="10" text-anchor="middle">${escapeHtml(label)}</text></g>`;
  }).join("");

  stage.innerHTML = `<svg class="map-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Dream map showing ${visibleCount} dreams and user-created links; at most 40 dreams are displayed"><g>${lines}${nodes}</g></svg>`;
}

function fillSelect(select, items, placeholder, labelFn) {
  const oldValue = select.value;
  select.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` + items.map(item =>
    `<option value="${escapeHtml(item.id)}">${escapeHtml(labelFn(item))}</option>`
  ).join("");
  if (items.some(item => item.id === oldValue)) select.value = oldValue;
}

function renderEdges() {
  const dreamOptions = state.dreams;
  fillSelect($("#edge-from"), dreamOptions, "Choose a dream", item => item.title);
  fillSelect($("#edge-to"), dreamOptions, "Choose a dream", item => item.title);
  fillSelect($("#reflect-edge"), state.edges, "Choose one of your links", edge => {
    const a = state.dreams.find(item => item.id === edge.from)?.title ?? "Dream";
    const b = state.dreams.find(item => item.id === edge.to)?.title ?? "Dream";
    return `${a} — ${edge.label} — ${b}`;
  });

  const list = $("#edge-list");
  if (!state.edges.length) {
    list.innerHTML = "";
    return;
  }
  list.innerHTML = state.edges.map(edge => {
    const a = state.dreams.find(item => item.id === edge.from)?.title ?? "Dream";
    const b = state.dreams.find(item => item.id === edge.to)?.title ?? "Dream";
    return `<div class="edge"><span>${escapeHtml(a)} <strong>${escapeHtml(edge.label)}</strong> ${escapeHtml(b)}</span><button class="small-btn delete-btn" type="button" data-edge-delete="${escapeHtml(edge.id)}" aria-label="Remove this link">Remove</button></div>`;
  }).join("");
}

function updateInviteState() {
  const select = $("#reflect-edge");
  const edge = state.edges.find(item => item.id === select.value);
  const ready = state.dreams.length >= 2 && Boolean(edge);
  const enabled = state.settings.aiEnabled === true;
  const button = $("#invite-ai");
  button.disabled = !ready || !enabled;
  select.disabled = state.edges.length === 0;
  $("#reflection-status").textContent = !enabled
    ? "AI is off. Turn it on only when you are ready to ask about a link you created."
    : ready
      ? "You made this link. Invite AI to ask questions about it; your map will stay yours."
      : "Add at least two dreams and a link you created to invite AI.";
  $("#reflection-status").classList.toggle("ready", ready && enabled);

  const output = $("#ai-output");
  const answerArea = $("#answer-area");
  if (edge?.aiQuestions?.length) {
    output.innerHTML = edge.aiQuestions.map(question => `<div class="question">${escapeHtml(question)}</div>`).join("");
    answerArea.hidden = false;
    $("#ai-answer").value = edge.userReflection ?? "";
    savedAnswerEdgeId = edge.id;
  } else {
    output.innerHTML = "";
    answerArea.hidden = true;
  }
}

async function addDream(record) {
  state.dreams.unshift({ id: uid(), createdAt: new Date().toISOString(), shareForMatching: false, categories: [], ...record });
  await persist();
  render();
}

textForm.addEventListener("submit", async event => {
  event.preventDefault();
  await addDream({
    type: "text",
    title: $("#text-title").value.trim(),
    narrative: $("#text-story").value.trim(),
    motifs: listValues($("#text-motifs").value),
    feeling: $("#text-feeling").value.trim(),
    place: $("#text-place").value.trim(),
    figures: listValues($("#text-people").value),
    shareForMatching: false
  });
  textForm.reset();
  setStatus("Dream saved to this device.");
});

$("#text-tab").addEventListener("click", () => setActiveTab("text"));
$("#voice-tab").addEventListener("click", () => setActiveTab("voice"));

recordButton.addEventListener("click", async () => {
  if (recorder?.state === "recording") {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    $("#voice-hint").textContent = "Voice recording is unavailable in this browser. Try the web app over HTTPS in a recent browser.";
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    recordingChunks = [];
    recorder.addEventListener("dataavailable", event => {
      if (event.data.size) recordingChunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      recordingBlob = new Blob(recordingChunks, { type: recorder.mimeType || "audio/webm" });
      stream.getTracks().forEach(track => track.stop());
      $("#voice-preview").src = URL.createObjectURL(recordingBlob);
      $("#voice-preview-wrap").style.display = "block";
      $("#save-voice-button").disabled = false;
      $("#record-label").textContent = "Recording ready. You can listen before saving.";
      recordButton.classList.remove("recording");
      recordButton.setAttribute("aria-label", "Record again");
      recordButton.textContent = "↻";
      clearInterval(timerHandle);
    });
    recorder.start();
    recordingStartedAt = Date.now();
    recordButton.classList.add("recording");
    recordButton.setAttribute("aria-label", "Stop voice recording");
    recordButton.textContent = "■";
    $("#record-label").textContent = "Listening… tap to stop";
    timerHandle = setInterval(() => {
      const seconds = Math.floor((Date.now() - recordingStartedAt) / 1000);
      $("#record-timer").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    }, 250);
  } catch {
    $("#voice-hint").textContent = "Microphone permission was not granted. You can still write the dream instead.";
  }
});

voiceForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!recordingBlob) return;
  await addDream({
    type: "voice",
    title: $("#voice-title").value.trim(),
    narrative: $("#voice-transcript").value.trim(),
    motifs: listValues($("#voice-motifs").value),
    feeling: $("#voice-feeling").value.trim(),
    place: $("#voice-place").value.trim(),
    figures: listValues($("#voice-people").value),
    audioBlob: recordingBlob,
    shareForMatching: false
  });
  voiceForm.reset();
  recordingBlob = null;
  $("#voice-preview-wrap").style.display = "none";
  $("#voice-preview").removeAttribute("src");
  $("#save-voice-button").disabled = true;
  $("#record-timer").textContent = "00:00";
  $("#record-label").textContent = "Tap to record a voice note";
  recordButton.textContent = "●";
  recordButton.setAttribute("aria-label", "Start voice recording");
  setStatus("Voice note saved to this device.");
});

$("#dream-list").addEventListener("change", async event => {
  if (event.target.dataset.action !== "matching-opt-in") return;
  const card = event.target.closest("[data-dream-id]");
  const dream = state.dreams.find(item => item.id === card?.dataset.dreamId);
  if (!dream) return;
  dream.shareForMatching = event.target.checked;
  await persist();
  setStatus(event.target.checked
    ? "Opt-in saved for this dream. Nothing has been shared; matching is not connected yet."
    : "This dream is excluded from future matching.");
});

$("#dream-list").addEventListener("click", async event => {
  const categoryButton = event.target.closest("[data-action=save-categories]");
  if (categoryButton) {
    const categoryCard = categoryButton.closest("[data-dream-id]");
    const categoryDream = state.dreams.find(item => item.id === categoryCard?.dataset.dreamId);
    const input = categoryCard?.querySelector("[data-action=category-input]");
    if (!categoryDream || !input) return;
    categoryDream.categories = [...new Set(listValues(input.value).map(value => value.slice(0, 60)))].slice(0, 30);
    await persist();
    render();
    setStatus("Dream categories saved on this device.");
    return;
  }
  const button = event.target.closest("[data-action=delete]");
  if (!button) return;
  const card = button.closest("[data-dream-id]");
  const dream = state.dreams.find(item => item.id === card?.dataset.dreamId);
  if (!dream || !confirm(`Delete “${dream.title}” and its saved audio?`)) return;
  state.dreams = state.dreams.filter(item => item.id !== dream.id);
  state.edges = state.edges.filter(edge => edge.from !== dream.id && edge.to !== dream.id);
  await persist();
  render();
  setStatus("Dream and its links deleted from this device.");
});

$("#edge-kind").addEventListener("change", event => {
  $("#custom-edge-wrap").hidden = event.target.value !== "user-defined";
});
$("#edge-form").addEventListener("submit", async event => {
  event.preventDefault();
  const from = $("#edge-from").value;
  const to = $("#edge-to").value;
  if (!from || !to || from === to) {
    $("#reflection-status").textContent = from === to ? "Choose two different dreams." : "Choose both dreams first.";
    return;
  }
  const kind = $("#edge-kind").value;
  const labels = {
    recurs: "returns in",
    "same-place": "shares a place with",
    "same-figure": "shares a figure with",
    transforms: "transforms into",
    continues: "continues as",
    "emotional-shift": "shares a feeling with",
    contrasts: "contrasts with",
    "user-defined": $("#custom-edge").value.trim()
  };
  const label = labels[kind];
  if (!label) return;
  if (state.edges.some(edge => edge.from === from && edge.to === to && edge.label === label)) {
    $("#reflection-status").textContent = "You already added that link.";
    return;
  }
  state.edges.push({ id: uid(), from, to, kind, label, createdAt: new Date().toISOString(), aiQuestions: [], userReflection: "" });
  await persist();
  render();
  $("#edge-from").value = "";
  $("#edge-to").value = "";
  $("#custom-edge").value = "";
  setStatus("Your relationship was added to the dream map.");
});

$("#edge-list").addEventListener("click", async event => {
  const button = event.target.closest("[data-edge-delete]");
  if (!button) return;
  state.edges = state.edges.filter(edge => edge.id !== button.dataset.edgeDelete);
  await persist();
  render();
});

$("#ai-enabled").addEventListener("change", async event => {
  state.settings.aiEnabled = event.target.checked;
  await persist();
  $("#ai-enabled").closest(".ai-toggle").querySelector("strong").textContent =
    event.target.checked ? "AI reflections: on" : "AI reflections: off";
  $("#ai-output").innerHTML = "";
  $("#answer-area").hidden = true;
  updateInviteState();
});
$("#reflect-edge").addEventListener("change", updateInviteState);
$("#invite-ai").addEventListener("click", () => {
  if (state.settings.aiEnabled !== true) return;
  const edge = state.edges.find(item => item.id === $("#reflect-edge").value);
  if (!edge) return;
  const from = state.dreams.find(item => item.id === edge.from);
  const to = state.dreams.find(item => item.id === edge.to);
  if (!from?.narrative || !to?.narrative) {
    $("#reflection-status").textContent = "To invite AI, add written text or a transcript to both linked dreams. Audio is never sent.";
    return;
  }
  activeEdgeId = edge.id;
  $("#consent-description").textContent =
    `The written text, titles, and labels for “${from.title}” and “${to.title}”, plus your “${edge.label}” link, will be sent to OpenAI for reflective questions. Audio is not sent. OpenAI API data controls and temporary retention rules apply. AI will not create or change your map.`;
  aiDialog.showModal();
});
$("#consent-cancel").addEventListener("click", () => aiDialog.close());
$("#consent-continue").addEventListener("click", async () => {
  aiDialog.close();
  if (state.settings.aiEnabled !== true) return;
  await askAIAboutUserLink();
});

async function askAIAboutUserLink() {
  const edge = state.edges.find(item => item.id === activeEdgeId);
  if (!edge) return;
  const from = state.dreams.find(item => item.id === edge.from);
  const to = state.dreams.find(item => item.id === edge.to);
  if (!from || !to) return;
  const output = $("#ai-output");
  output.innerHTML = '<div class="question">Thinking of questions for the link you made…</div>';
  $("#answer-area").hidden = true;
  $("#reflection-status").textContent = "Sending only the selected written dream notes and your link.";
  try {
    const response = await fetch("./api/reflect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        invited: true,
        link: { label: edge.label, kind: edge.kind },
        dreams: [from, to].map(dream => ({
          title: dream.title,
          narrative: dream.narrative,
          motifs: dream.motifs ?? [],
          feeling: dream.feeling ?? "",
          place: dream.place ?? "",
          figures: dream.figures ?? []
        }))
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "AI reflection could not be loaded.");
    edge.aiQuestions = Array.isArray(payload.questions) ? payload.questions : [];
    edge.aiInvitedAt = new Date().toISOString();
    savedAnswerEdgeId = edge.id;
    await persist();
    output.innerHTML = edge.aiQuestions.map(question => `<div class="question">${escapeHtml(question)}</div>`).join("")
      || '<div class="question">No questions came back this time. Your map is unchanged.</div>';
    $("#answer-area").hidden = false;
    $("#ai-answer").value = edge.userReflection ?? "";
    $("#reflection-status").textContent = "AI asked questions about your link. Your map is unchanged.";
  } catch (error) {
    output.innerHTML = `<div class="question">${escapeHtml(error.message)} Check the app setup, or keep building your map without AI.</div>`;
    $("#reflection-status").textContent = "AI is unavailable. Your dream and map remain on this device.";
  }
}

$("#save-answer").addEventListener("click", async () => {
  const edge = state.edges.find(item => item.id === savedAnswerEdgeId);
  if (!edge) return;
  edge.userReflection = $("#ai-answer").value.trim();
  await persist();
  $("#reflection-status").textContent = "Your reflection was saved with this link.";
});

async function importDiaryDreams(file) {
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) {
    setStatus("That import file is over 50 MB. Split the Diary export and try again.", "error");
    return;
  }
  try {
    const payload = JSON.parse(await file.text());
    if (payload?.format !== "diary-dreams-for-atlas-v1" || !Array.isArray(payload.notes)) {
      throw new Error("Choose the JSON file exported by Diary’s “Export Dream group” button.");
    }
    const seen = new Set(state.dreams.map(dream => dream.diarySourceId).filter(Boolean));
    const imported = payload.notes.flatMap(note => {
      if (!note || typeof note !== "object") return [];
      const sourceId = String(note.sourceId ?? "");
      if (!sourceId || seen.has(sourceId)) return [];
      seen.add(sourceId);
      const categories = [...new Set((Array.isArray(note.categories) ? note.categories : ["Dreams"])
        .filter(value => typeof value === "string")
        .map(value => value.trim().slice(0, 60))
        .filter(Boolean))].slice(0, 30);
      if (!categories.some(value => value.toLocaleLowerCase() === "dreams")) categories.unshift("Dreams");
      return [{
        id: uid(),
        diarySourceId: sourceId,
        importedFrom: "Diary",
        createdAt: new Date().toISOString(),
        type: "imported",
        title: String(note.title || "Untitled Diary dream").slice(0, 180),
        narrative: String(note.narrative ?? note.text ?? ""),
        motifs: [],
        feeling: "",
        place: "",
        figures: [],
        categories,
        shareForMatching: false
      }];
    });
    if (!imported.length) {
      setStatus("No new Diary dream notes found. They may already be imported, or none were in the file.", "error");
      return;
    }
    const previousDreams = state.dreams;
    state.dreams = [...imported, ...previousDreams];
    try {
      await persist();
    } catch (error) {
      state.dreams = previousDreams;
      throw error;
    }
    visibleDreamLimit = Math.max(visibleDreamLimit, 40);
    render();
    setStatus(`Imported ${imported.length.toLocaleString()} Diary dream notes into this browser. No upload was made.`);
  } catch (error) {
    setStatus(error.message || "Could not import that file. Your existing dreams are unchanged.", "error");
  }
}

function blobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read a voice note."));
    reader.readAsDataURL(blob);
  });
}

async function exportDreamsLocally() {
  if (!state.dreams.length) {
    setStatus("No Dream Atlas dreams are saved in this browser profile. Open the app instance where you saved them; Diary notes are separate.");
    return;
  }
  const approved = confirm(
    "Create a readable, unencrypted JSON file containing all dreams, labels, map links, reflections, settings, and saved voice recordings? The file will download to this device. No upload or AI request is made. Keep the file private."
  );
  if (!approved) return;

  const button = $("#export-dreams");
  button.disabled = true;
  setStatus("Preparing a local export…");
  try {
    const dreams = [];
    for (const dream of state.dreams) {
      const exported = { ...dream };
      delete exported.audioBlob;
      if (dream.audioBlob instanceof Blob) {
        exported.audioDataUrl = await blobAsDataUrl(dream.audioBlob);
      }
      dreams.push(exported);
    }
    const payload = {
      format: "dream-atlas-local-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      dreams,
      edges: state.edges,
      settings: state.settings
    };
    const file = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dream-atlas-local-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    setStatus("Local export downloaded. It is unencrypted; keep it private.");
  } catch {
    setStatus("Export failed. Your original dreams remain saved in this browser.", "error");
  } finally {
    button.disabled = false;
  }
}

$("#export-dreams").addEventListener("click", exportDreamsLocally);
$("#import-diary-dreams").addEventListener("click", () => $("#diary-import-file").click());
$("#diary-import-file").addEventListener("change", async event => {
  await importDiaryDreams(event.target.files?.[0]);
  event.target.value = "";
});
$("#dream-category-filter").addEventListener("change", event => {
  state.dreamCategoryFilter = event.target.value;
  visibleDreamLimit = 40;
  renderDreams();
});
$("#show-more-dreams").addEventListener("click", () => {
  visibleDreamLimit += 40;
  renderDreams();
});

$("#start-mode").addEventListener("change", async event => {
  state.settings.startMode = event.target.value;
  await persist();
  setActiveTab(event.target.value);
  setStatus("Opening view saved.");
  if (event.target.value === "voice") recordButton.focus();
  else $("#text-title").focus();
});

async function boot() {
  try {
    const saved = await loadJournal();
    state.dreams = Array.isArray(saved.dreams) ? saved.dreams : [];
    state.edges = Array.isArray(saved.edges) ? saved.edges : [];
    state.settings = { ...state.settings, ...(saved.settings ?? {}) };
    render();
    setActiveTab(state.settings.startMode === "voice" ? "voice" : "text");
    if (state.settings.startMode === "voice") recordButton.focus({ preventScroll: true });
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  } catch {
    setStatus("Local storage could not be opened. Try a recent browser with site storage enabled.", "error");
  }
}
boot();
