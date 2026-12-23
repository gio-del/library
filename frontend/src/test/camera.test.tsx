import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CoverPicker } from '../components/CoverPicker';

function track() { return { stop: vi.fn() }; }
function mockCamera(gum: () => Promise<unknown>) {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(gum) } });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() })) as never;
  globalThis.createImageBitmap = vi.fn(async () => ({ width: 400, height: 600 })) as never;
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/jpeg' }))) as never;
}

afterEach(() => { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined }); });

describe('Take a photo', () => {
  it('offers gallery and camera', () => {
    render(<CoverPicker onPick={() => {}} />);
    expect(screen.getByText('Choose from gallery')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Take a photo/ })).toBeInTheDocument();
  });

  it('double tap on Take = one photo; Use this photo delivers it and turns the camera off', async () => {
    const t = track();
    mockCamera(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] }));
    const onPick = vi.fn();
    render(<CoverPicker onPick={onPick} />);
    await userEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    const shoot = await screen.findByRole('button', { name: 'Take' });
    await userEvent.dblClick(shoot);
    expect(await screen.findByRole('button', { name: 'Use this photo' })).toBeInTheDocument();
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledTimes(1);
    expect(t.stop).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Use this photo' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Use the photo' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('Retake turns the camera on again', async () => {
    const t = track();
    mockCamera(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] }));
    render(<CoverPicker onPick={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Take' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Retake' }));
    expect(await screen.findByRole('button', { name: 'Take' })).toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('closing the sheet stops the stream', async () => {
    const t = track();
    mockCamera(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] }));
    const onPick = vi.fn();
    render(<CoverPicker onPick={onPick} />);
    await userEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    await screen.findByRole('button', { name: 'Take' });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(t.stop).toHaveBeenCalled());
    expect(onPick).not.toHaveBeenCalled();
  });

  it('permission denied: clear message and gallery still available', async () => {
    mockCamera(async () => { throw new DOMException('no', 'NotAllowedError'); });
    render(<CoverPicker onPick={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Camera permission denied/);
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.getByText('Choose from gallery')).toBeInTheDocument();
  });

  it('without a camera: clear message', async () => {
    render(<CoverPicker onPick={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /Take a photo/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/gallery/);
  });
});
