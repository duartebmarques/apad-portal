// A browser drops what it is still loading when the network changes. Without its styles, or a script it cannot start without, the page loads again.
{
  const lost = new Set(); addEventListener("error", ({ target: t }) => lost.add(t.rel || t.tagName), true);
  addEventListener("load", () => { if (lost.has("stylesheet") || (lost.has("SCRIPT") && !window.apad?.up)) setTimeout(() => location.reload(), 2000); });
}
