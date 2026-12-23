/** Shares a text: system share sheet if available, otherwise copies it to the clipboard and says so. */
export async function shareText(title: string, text: string, toast: (t: string, error?: boolean) => void, failed: string): Promise<void> {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title, text }); } catch { /* cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Copiato');
  } catch { toast(failed, true); }
}
