// Stored pictures on the screen. Pages and volumes know a picture by its id; it is read from the device when shown.
import { h } from "./ui.js";
import { getPicture } from "./store.js";
import { blobUrl } from "./images.js";

/** Image element of a stored picture. A redraw moves the element already on the screen instead of loading it again, so nothing jumps. */
export function pictureImg(id, alt = "", cls = "") {
  const shown = document.querySelector(`#app img[data-picture="${id}"]`);
  if (shown) return shown;
  const img = h("img", { class: cls || null, dataset: { picture: id } });
  showPicture(img, id, alt);
  return img;
}

/** Put a stored picture into an image element. */
export async function showPicture(img, id, alt = img.alt) {
  const blob = await getPicture(id);
  img.alt = alt;
  if (blob) img.src = blobUrl(blob);
}
