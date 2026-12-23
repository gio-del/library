import { useEffect, useRef, useState } from 'react';
import { Sheet } from './Sheet';
import { Button } from './ui';

// Rear camera in a sheet: live preview, «Take», then «Retake» / «Use this photo».
// The stream is always stopped when the sheet closes (the content unmounts with it).
function Body({ onPhoto, onClose }: { onPhoto(b: Blob): void; onClose(): void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const shooting = useRef(false);
  const [state, setState] = useState<'wait' | 'live' | 'shot' | 'error'>('wait');
  const [msg, setMsg] = useState('');

  const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };

  useEffect(() => {
    let dead = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setMsg('This browser cannot use the camera: choose the photo from the gallery.'); setState('error'); return; }
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        setState('live');
      } catch (e) {
        if (dead) return;
        const denied = (e as DOMException).name === 'NotAllowedError' || (e as DOMException).name === 'SecurityError';
        setMsg(denied ? 'Camera permission denied: enable it in the browser settings, or choose the photo from the gallery.' : 'Camera not available: choose the photo from the gallery.');
        setState('error');
      }
    })();
    return () => { dead = true; stop(); };
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (state !== 'live' || !v || !stream.current) return;
    v.srcObject = stream.current;
    void v.play?.()?.catch?.(() => {});
  }, [state]);

  function shoot() {
    if (shooting.current) return;
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c) return;
    shooting.current = true;
    c.width = v.videoWidth || 640;
    c.height = v.videoHeight || 480;
    c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
    stop();
    setState('shot');
  }

  function use() {
    if (shooting.current === false) return;
    shooting.current = false;
    canvasRef.current?.toBlob((b) => {
      if (b) onPhoto(b);
      onClose();
    }, 'image/jpeg', 0.9);
  }

  async function retake() {
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
      shooting.current = false;
      setState('live');
    } catch { setMsg('Camera not available: choose the photo from the gallery.'); setState('error'); }
  }

  if (state === 'error') {
    return (
      <div className="flex flex-col gap-3 py-3">
        <p role="alert" className="m-0 text-danger">{msg}</p>
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 py-3">
      {state === 'wait' && <p className="m-0 text-muted">Starting the camera…</p>}
      <video ref={videoRef} playsInline muted aria-label="Camera preview" className={state === 'live' ? 'max-h-[50dvh] w-full rounded-lg bg-scrim' : 'hidden'} />
      <canvas ref={canvasRef} aria-label="Taken photo" className={state === 'shot' ? 'max-h-[50dvh] w-full rounded-lg object-contain' : 'hidden'} />
      {state === 'live' && <Button onClick={shoot}>Take</Button>}
      {state === 'shot' && (
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => void retake()}>Retake</Button>
          <Button className="flex-1" onClick={use}>Use this photo</Button>
        </div>
      )}
    </div>
  );
}

export function CameraSheet({ open, onOpenChange, onPhoto }: { open: boolean; onOpenChange(o: boolean): void; onPhoto(b: Blob): void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Photograph the cover">
      <Body onPhoto={onPhoto} onClose={() => onOpenChange(false)} />
    </Sheet>
  );
}
