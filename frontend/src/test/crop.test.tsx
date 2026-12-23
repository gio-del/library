import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CoverPicker } from '../components/CoverPicker';
import { moveRect, resizeRect } from '../components/CropSheet';

const sizes: [number, number][] = [];
let bmp = { width: 400, height: 600 };
const drawImage = vi.fn();

beforeEach(() => {
  sizes.length = 0; drawImage.mockClear(); bmp = { width: 400, height: 600 };
  globalThis.createImageBitmap = vi.fn(async () => ({ ...bmp })) as never;
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage, translate: vi.fn(), rotate: vi.fn() })) as never;
  HTMLCanvasElement.prototype.toBlob = vi.fn(function (this: HTMLCanvasElement, cb: BlobCallback) { sizes.push([this.width, this.height]); cb(new Blob(['x'], { type: 'image/jpeg' })); }) as never;
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 300, right: 200, bottom: 300, toJSON() {} });
});

async function pick(onPick = vi.fn()) {
  const { container } = render(<CoverPicker onPick={onPick} />);
  const input = container.querySelector('input[type=file]') as HTMLInputElement;
  await userEvent.upload(input, new File(['a'], 'c.png', { type: 'image/png' }));
  await screen.findByAltText('Photo to crop');
  return onPick;
}
const drag = (el: Element, dx: number, dy: number) => {
  fireEvent.pointerDown(el, { pointerId: 1, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 100 + dx, clientY: 100 + dy });
  fireEvent.pointerUp(el, { pointerId: 1 });
};

describe('Crop the cover', () => {
  it('the box starts on the whole photo and «Use the photo» delivers the full size', async () => {
    const onPick = await pick();
    expect(screen.getByRole('dialog', { name: 'Crop the cover' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use the photo' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(sizes.at(-1)).toEqual([400, 600]);
    expect(onPick.mock.calls[0][1]).toBe('c.png');
  });

  it('resizing from a corner and dragging: the Blob has the crop size', async () => {
    const onPick = await pick();
    drag(screen.getByTestId('crop-se'), -100, -150); // half of width and height
    drag(screen.getByTestId('crop-nw'), 20, 30); // x: 0.1, y: 0.1 -> w .4, h .4
    drag(screen.getByTestId('crop-box'), 10, 15);
    await userEvent.click(screen.getByRole('button', { name: 'Use the photo' }));
    await waitFor(() => expect(onPick).toHaveBeenCalled());
    expect(sizes.at(-1)).toEqual([160, 240]);
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 60, 90, 160, 240, 0, 0, 160, 240);
  });

  it('repeated taps on «Use the photo» = a single delivery', async () => {
    const onPick = await pick();
    await userEvent.tripleClick(screen.getByRole('button', { name: 'Use the photo' }));
    await waitFor(() => expect(onPick).toHaveBeenCalled());
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('Cancel: no cover', async () => {
    const onPick = await pick();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onPick).not.toHaveBeenCalled();
  });

  it('Rotate swaps width and height', async () => {
    const onPick = await pick();
    await userEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    await waitFor(() => expect(sizes).toContainEqual([600, 400]));
    await userEvent.click(screen.getByRole('button', { name: 'Use the photo' }));
    await waitFor(() => expect(onPick).toHaveBeenCalled());
  });

  it('handles >= 44px and no horizontal scroll', async () => {
    await pick();
    expect(screen.getByTestId('crop-nw')).toHaveClass('size-11');
    expect(screen.getByRole('dialog').className).not.toMatch(/overflow-x-(auto|scroll)/);
  });

  it('moveRect/resizeRect stay inside the photo and above the minimum', () => {
    const r = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
    expect(moveRect(r, 5, -5)).toMatchObject({ x: 0.5, y: 0 });
    const s = resizeRect(r, 'se', -5, -5);
    expect(s.w).toBeCloseTo(0.1); expect(s.h).toBeCloseTo(0.1);
  });
});

describe('Crop the cover: photo that does not load (#65)', () => {
  it("if the image does not load it shows the error instead of the empty box", async () => {
    await pick();
    fireEvent.error(screen.getByAltText('Photo to crop'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unreadable image: choose another one.');
    expect(screen.queryByTestId('crop-box')).not.toBeInTheDocument();
  });
});
