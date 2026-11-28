const form = document.querySelector("#enqueue");
if (form) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const token = localStorage.getItem("northroom-admin-token");
    const response = await fetch(form.action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
    });
    const body = await response.json();
    if (!response.ok) {
      window.alert(body.error || "Could not queue the job.");
      return;
    }
    window.location.reload();
  });
}

document.addEventListener("click", async (event) => {
  const jobButton = event.target.closest("[data-job]");
  const decision = event.target.closest("[data-decision]");
  const token = localStorage.getItem("northroom-admin-token");
  const headers = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  if (jobButton) {
    await fetch(`/api/admin/jobs/${jobButton.dataset.job}/${jobButton.dataset.action}`, { method: "POST", headers });
    window.location.reload();
  }
  if (decision) {
    await fetch(`/api/admin/tracks/${decision.dataset.track}/decision`, {
      method: "POST",
      headers,
      body: JSON.stringify({ status: decision.dataset.decision }),
    });
    window.location.reload();
  }
});
