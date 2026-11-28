/** Downscale an uploaded image file to a reasonable data URL. */
export function fileToDataURL(file, max = 2048) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = reject;
    fr.onload = () => {
      if (file.type === 'image/svg+xml' || file.type === 'image/gif') return resolve({ url: fr.result });
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        if (k === 1 && fr.result.length < 3e6) return resolve({ url: fr.result, w: img.width, h: img.height });
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, c.width, c.height);
        // PNG only when the picture really has see-through parts: a photo saved as PNG/WEBP re-encoded as PNG
        // grew 3–5× (MBs per photo), which made typing, saving and page switching slow in that design
        const png = (file.type === 'image/png' || file.type === 'image/webp') && hasAlpha(g, c.width, c.height);
        resolve({ url: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9), w: c.width, h: c.height });
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/** True when any pixel is not fully opaque. */
function hasAlpha(g, w, h) {
  const d = g.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}
