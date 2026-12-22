// The hover card. Data arrives from the main process through executeJavaScript; titles are untrusted (textContent only).
type PreviewData = { title: string; host: string; state: string; image: string; imageHeight: number };

(window as unknown as { __preview(data: PreviewData): void }).__preview = (data) => {
  const byId = (id: string): HTMLElement => document.getElementById(id)!;
  const image = byId("thumb") as HTMLImageElement;
  image.hidden = !data.image;
  if (data.image.startsWith("data:image/jpeg;base64,")) image.src = data.image;
  else image.removeAttribute("src");
  image.style.height = `${data.imageHeight}px`;
  byId("title").textContent = data.title;
  byId("host").textContent = data.host;
  byId("state").textContent = data.state;
  byId("state").hidden = !data.state;
};
