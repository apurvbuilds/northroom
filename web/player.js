const audio = new Audio();
window.__northroomAudio = audio;
const root = document.querySelector("#player");
const toggle = document.querySelector("#player-toggle");
const title = document.querySelector("#player-title");
const sub = document.querySelector("#player-sub");
const seek = document.querySelector("#player-seek");
const time = document.querySelector("#player-time");
const volume = document.querySelector("#player-volume");
const page = document.querySelector("#player-page");
const queue = [];
let index = -1;

function format(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function playItem(item) {
  const existing = queue.findIndex((entry) => entry.slug === item.slug);
  if (existing === -1) {
    queue.push(item);
    index = queue.length - 1;
  } else {
    index = existing;
  }
  audio.src = item.src;
  title.textContent = item.title;
  sub.textContent = item.slug;
  page.href = `/t/${item.slug}`;
  root.hidden = false;
  audio.play().catch(() => {});
  toggle.textContent = "Pause";
  toggle.setAttribute("aria-label", "Pause");
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-play]");
  if (!button) return;
  playItem({
    slug: button.dataset.play,
    title: button.dataset.title,
    src: button.dataset.src,
  });
});

toggle.addEventListener("click", () => {
  if (!audio.src) return;
  if (audio.paused) {
    audio.play();
    toggle.textContent = "Pause";
  } else {
    audio.pause();
    toggle.textContent = "Play";
    toggle.setAttribute("aria-label", "Play");
  }
});

audio.addEventListener("timeupdate", () => {
  if (!audio.duration) return;
  seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  time.textContent = `${format(audio.currentTime)} / ${format(audio.duration)}`;
});

seek.addEventListener("input", () => {
  if (!audio.duration) return;
  audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
});

volume.addEventListener("input", () => {
  audio.volume = Number(volume.value);
});

audio.addEventListener("ended", () => {
  if (index + 1 < queue.length) playItem(queue[index + 1]);
  else {
    toggle.textContent = "Play";
    toggle.setAttribute("aria-label", "Play");
  }
});

const share = document.querySelector("#share");
if (share) {
  share.addEventListener("click", async () => {
    const url = share.dataset.url;
    if (navigator.share) {
      await navigator.share({ url, title: document.title });
      return;
    }
    await navigator.clipboard.writeText(url);
    share.textContent = "Link copied";
  });
}
