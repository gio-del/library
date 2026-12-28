import { useCallback, useEffect, useRef, useState } from 'react';
import { validIsbn13 } from '../lib/isbn';

interface Detector { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector } }

// The browser's reader if present (Chrome Android), otherwise zxing loaded only now (Safari iOS, Firefox).
async function makeDetector(): Promise<Detector> {
  if (window.BarcodeDetector) return new window.BarcodeDetector({ formats: ['ean_13'] });
  return (await import('../lib/zxing')).createDetector();
}

// The light («torch») is not in the DOM types; only some browsers and cameras report it.
function capabilities(track: MediaStreamTrack): { torch?: boolean | boolean[]; focusMode?: string[] } {
  try { return (track.getCapabilities?.() ?? {}) as ReturnType<typeof capabilities>; } catch { return {}; }
}

// Camera + EAN-13 reader: calls onCode once per valid ISBN-13 code (again only after 2.5 s without seeing it).
export function useScanner(onCode: (isbn: string) => void, onError: (msg: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const scanning = useRef(false);
  const starting = useRef(false);
  const closed = useRef(0); // counts the stops
  const cb = useRef(onCode);
  const err = useRef(onError);
  cb.current = onCode;
  err.current = onError;
  const [active, setActive] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const torch = useRef(false);
  const switching = useRef<MediaStreamTrack | null>(null);

  const stop = useCallback(() => {
    closed.current++;
    scanning.current = false;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setActive(false);
    // Stopping the track switches the light off: the next camera starts with it off.
    torch.current = false;
    setTorchAvailable(false);
    setTorchOn(false);
  }, []);

  const open = useCallback(async () => {
    if (!navigator.mediaDevices) { err.current('This browser cannot use the camera: type the ISBN by hand.'); return; }
    const before = closed.current;
    let detector: Detector;
    try { detector = await makeDetector(); } catch { err.current('Barcode reader not available: type the ISBN by hand.'); return; }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch { err.current('Camera not available: type the ISBN by hand.'); return; }
    // Closed while the camera was starting: switch it off.
    if (closed.current !== before) { stream.current.getTracks().forEach((t) => t.stop()); stream.current = null; return; }
    try {
      const [track] = stream.current.getVideoTracks();
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
    } catch { /* focus not adjustable */ }
    const video = videoRef.current!;
    video.srcObject = stream.current;
    await video.play();
    scanning.current = true;
    setActive(true);
    // Read once the video plays: some phones report the light only then.
    const running = stream.current?.getVideoTracks()[0];
    const light = running && capabilities(running).torch;
    setTorchAvailable(light === true || (Array.isArray(light) && light.includes(true)));
    let last: string | null = null;
    let seen = 0;
    const tick = async () => {
      if (!scanning.current) return;
      try {
        const codes = await detector.detect(video);
        const hit = codes.map((c) => String(c.rawValue).replace(/\D/g, '')).find(validIsbn13);
        if (hit) {
          seen = Date.now();
          if (hit !== last) { last = hit; cb.current(hit); }
        } else if (last && Date.now() - seen > 2500) last = null;
      } catch { /* frame not ready */ }
      setTimeout(tick, 300);
    };
    void tick();
  }, []);

  // Double tap on «Open the camera»: a single stream.
  const start = useCallback(async () => {
    if (scanning.current || starting.current) return;
    starting.current = true;
    try { await open(); } finally { starting.current = false; }
  }, [open]);

  // One change at a time: taps while the camera is still switching are ignored.
  const toggleTorch = useCallback(async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || switching.current === track) return;
    switching.current = track;
    const on = !torch.current;
    // New constraints replace the old ones: ask for the continuous focus again, in the same set.
    const set = { torch: on, ...(capabilities(track).focusMode?.includes('continuous') && { focusMode: 'continuous' }) };
    try {
      await track.applyConstraints({ advanced: [set as MediaTrackConstraintSet] });
      // The camera may have been closed in the meantime.
      if (stream.current?.getVideoTracks()[0] === track) { torch.current = on; setTorchOn(on); }
    } catch {
      if (stream.current?.getVideoTracks()[0] === track) err.current('The light did not respond: try again.');
    }
    if (switching.current === track) switching.current = null;
  }, []);

  useEffect(() => stop, [stop]);
  return { videoRef, active, start, stop, torchAvailable, torchOn, toggleTorch };
}
