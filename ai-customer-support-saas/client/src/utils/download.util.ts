/**
 * Saves an already-fetched `Blob` under `filename`.
 *
 * The document download endpoint requires the Authorization header, so the
 * bytes must be requested through the shared HTTP client and then handed to
 * the browser as an object URL. The anchor is removed immediately and the URL
 * is revoked on the next task so the download is not cancelled.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
