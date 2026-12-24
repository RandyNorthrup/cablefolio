// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import 'fake-indexeddb/auto';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  getDefaultNormalizer,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTTP_STATUS, PHOTO_ANNOTATED_REASON } from '../../shared/constants.ts';
import { formatClock } from '../../shared/date-format.ts';
import { PHOTO_FORM_FIELDS } from '../../shared/schemas/photo.ts';
import { keys } from '../api/hooks.ts';
import { createQueryClient } from '../App.tsx';
import { SESSION_QUERY_KEY } from '../auth/session.ts';
import { queueWrite } from '../offline/queue.ts';
import { resetOfflineState } from '../offline/state.ts';
import { dropCopy, openCopyFor } from '../offline/store.ts';
import { sessionPoint } from '../photos/geolocate.ts';
import { preparePhoto } from '../photos/prepare.ts';
import { exifJpeg, JPEG_WITHOUT_METADATA } from '../test-utils/exif-fixture.ts';
import { type FakeHandler, fakeApi } from '../test-utils/fake-api.ts';
import { fieldSession } from '../test-utils/field-seat.tsx';
import {
  archivedPhoto,
  IDS,
  photo as closetPhoto,
  signedInSession,
} from '../test-utils/fixtures.ts';
import { PhotoGallery } from './PhotoGallery.tsx';
import { ToastProvider } from './Toast.tsx';
import type { Photo, PhotoNodeType } from '../../shared/schemas/photo.ts';
import type { CascadeCounts } from '../../shared/schemas/responses.ts';

// Where the device is is the browser's answer, which jsdom has none of, and it
// is remembered for the tab's life — so it is mocked here and each test says
// what the browser said. The default is "no position", which is what every test
// but the location ones is about.
vi.mock('../photos/geolocate.ts', () => ({
  sessionPoint: vi.fn(async () => await Promise.resolve(null)),
}));

vi.mock('../photos/prepare.ts', async () => await import('../test-utils/prepare-stub.ts'));

// The page as Testing Library reads it: every run of spaces one plain space.
// A time of day is held whole with a no-break space (formatWhen, formatClock),
// so an expected stamp is read the same way before it is looked for.
const asRead = getDefaultNormalizer();

const ROOM_ID = IDS.room;
const PHOTO_ID = IDS.photo;
const NEW_ID = '33333333-3333-4333-8333-333333333333';
const LIST = `GET /api/rooms/${ROOM_ID}/photos`;
const ARCHIVED_LIST = `GET /api/rooms/${ROOM_ID}/photos?archived=1`;

function photo(id: string, caption: string): Photo {
  return { ...closetPhoto, id, caption };
}

function noPhotos(): Record<string, FakeHandler> {
  return {
    [LIST]: { status: HTTP_STATUS.OK, body: { photos: [] } },
    [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { photos: [] } },
  };
}

const TAKEN_AT = '2026-09-03T14:12:07.000Z';

/** A picked file whose EXIF carries a DateTimeOriginal, and one that does not. */
function dated(name: string): File {
  return new File([exifJpeg({ date: '2026:09:03 14:12:07' })], name, { type: 'image/jpeg' });
}

function undated(name: string): File {
  return new File([JPEG_WITHOUT_METADATA], name, { type: 'image/jpeg' });
}

/** An API that accepts an upload; the multipart body is read back from fetch. */
function uploadingApi() {
  return fakeApi({
    ...noPhotos(),
    [`POST /api/rooms/${ROOM_ID}/photos`]: () => ({
      status: HTTP_STATUS.CREATED,
      body: { photo: photo(NEW_ID, '') },
    }),
  });
}

/** The multipart body of the upload that was sent, or undefined for none. */
function uploadedForm(): FormData | undefined {
  const init = vi.mocked(fetch).mock.calls.find(([, options]) => options?.method === 'POST')?.[1];
  return init?.body instanceof FormData ? init.body : undefined;
}

/** Open the drawing tools on the picked photo and place one text mark. */
async function markUp(sheet: HTMLElement, words: string): Promise<HTMLElement> {
  fireEvent.click(within(sheet).getByRole('button', { name: 'Annotate' }));
  const drawing = await screen.findByRole('dialog', { name: 'Annotate rack.jpg' });
  // Text is placed with a tap once the words are typed.
  fireEvent.click(within(drawing).getByRole('button', { name: 'Text' }));
  fireEvent.change(within(drawing).getByLabelText('Text to place'), { target: { value: words } });
  fireEvent.pointerDown(within(drawing).getByLabelText('Marks on the photo: 0'), {
    clientX: 10,
    clientY: 10,
  });
  expect(await within(drawing).findByLabelText('Marks on the photo: 1')).toBeInTheDocument();
  return drawing;
}

function renderGallery(nodeType: PhotoNodeType = 'room', nodeId: string = ROOM_ID) {
  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <PhotoGallery nodeType={nodeType} nodeId={nodeId} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

/**
 * Pick one undated photo, read the line the sheet shows about where it was
 * taken, and upload it; the upload has been sent when this returns.
 */
async function uploadReading(line: string): Promise<void> {
  uploadingApi();
  renderGallery();
  await screen.findByText('No photos yet.');
  fireEvent.change(screen.getByLabelText('Choose photos'), {
    target: { files: [undated('riser.jpg')] },
  });
  const sheet = await screen.findByRole('form', { name: 'Add photo' });
  expect(await within(sheet).findByText(line)).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Upload photo' }));

  await waitFor(() => {
    expect(uploadedForm()).toBeDefined();
  });
}

afterEach(async () => {
  // Only the queued-upload test opens a copy; dropping none is a no-op.
  await dropCopy();
  resetOfflineState();
  vi.unstubAllGlobals();
});

describe('PhotoGallery', () => {
  it('lists thumbnails that open the viewer, and says so when there are none', async () => {
    fakeApi({
      ...noPhotos(),
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [photo(PHOTO_ID, 'Front of rack')] } },
    });
    renderGallery();
    const thumb = await screen.findByRole('button', { name: 'Open photo: Front of rack' });
    expect(thumb.querySelector('img')).toHaveAttribute('src', `/api/photos/${PHOTO_ID}/thumb`);
    fireEvent.click(thumb);
    const dialog = screen.getByRole('dialog', { name: 'Photo' });
    expect(dialog.querySelector('img')).toHaveAttribute('src', `/api/photos/${PHOTO_ID}/file`);
    expect(screen.getByLabelText('Caption')).toHaveValue('Front of rack');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    // Where it was taken, with links into the phone's own maps app.
    expect(within(dialog).getByText('37.77493, -122.41942 ±12 m')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Apple Maps' })).toHaveAttribute(
      'href',
      expect.stringContaining('37.77493%2C-122.41942'),
    );
    // A current photo offers archiving, never restore or a permanent delete.
    expect(within(dialog).getByRole('button', { name: 'Archive…' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Archived/u)).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show archived/u })).not.toBeInTheDocument();
  });

  it('draws a photo taken with no signal from the bytes still in the queue', async () => {
    await openCopyFor('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const form = new FormData();
    form.set(PHOTO_FORM_FIELDS.thumb, new Blob(['small']), 'thumb.jpg');
    form.set(PHOTO_FORM_FIELDS.file, new Blob(['whole']), 'photo.jpg');
    await queueWrite(
      { method: 'POST', path: `/api/rooms/${ROOM_ID}/photos`, body: undefined, form },
      { effect: 'create', entity: `photos/${NEW_ID}`, holder: 'photo', row: { id: NEW_ID } },
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:queued'), revokeObjectURL: vi.fn() }),
    );
    fakeApi({
      ...noPhotos(),
      [LIST]: {
        status: HTTP_STATUS.OK,
        body: { photos: [photo(NEW_ID, 'Taken offline'), photo(PHOTO_ID, 'Filed already')] },
      },
    });
    renderGallery();

    const waiting = await screen.findByRole('button', { name: 'Open photo: Taken offline' });
    await waitFor(() => {
      expect(waiting.querySelector('img')).toHaveAttribute('src', 'blob:queued');
    });
    // The photo the server already holds is read from the server, as before.
    expect(
      screen.getByRole('button', { name: 'Open photo: Filed already' }).querySelector('img'),
    ).toHaveAttribute('src', `/api/photos/${PHOTO_ID}/thumb`);

    // The viewer opens on the same bytes rather than a route that would 404.
    fireEvent.click(waiting);
    const dialog = await screen.findByRole('dialog', { name: 'Photo' });
    await waitFor(() => {
      expect(dialog.querySelector('img')).toHaveAttribute('src', 'blob:queued');
    });
  });

  it('shows an empty state', async () => {
    fakeApi(noPhotos());
    renderGallery();
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
  });

  it('resizes a picked file, posts it as multipart, and shows the new thumbnail', async () => {
    const stored: Photo[] = [];
    const api = fakeApi({
      ...noPhotos(),
      [LIST]: () => ({ status: HTTP_STATUS.OK, body: { photos: stored } }),
      [`POST /api/rooms/${ROOM_ID}/photos`]: () => {
        stored.push(photo(NEW_ID, ''));
        return { status: HTTP_STATUS.CREATED, body: { photo: photo(NEW_ID, '') } };
      },
    });
    renderGallery();
    await screen.findByText('No photos yet.');
    const input = screen.getByLabelText('Choose photos');
    fireEvent.change(input, {
      target: { files: [new File(['raw'], 'IMG_0001.HEIC', { type: 'image/heic' })] },
    });
    // The picked file waits in a panel for an optional caption first.
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    fireEvent.change(within(sheet).getByLabelText('Caption for IMG_0001.HEIC'), {
      target: { value: '  Rack from the door ' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload photo' }));
    expect(await screen.findByRole('button', { name: 'Open photo' })).toBeInTheDocument();
    const post = api.calls.find((entry) => entry.method === 'POST');
    expect(post).toBeDefined();
    const fetchMock = vi.mocked(fetch);
    const postInit = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1];
    expect(postInit?.body).toBeInstanceOf(FormData);
    const form = postInit?.body as FormData;
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(form.get('thumb')).toBeInstanceOf(Blob);
    expect(form.get('caption')).toBe('Rack from the door');
    expect(new Headers(postInit?.headers).has('Content-Type')).toBe(false);
  });

  it('previews several picked files with a caption each, and forgets them on cancel', async () => {
    const createObjectURL = vi.fn(() => 'blob:preview');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    fakeApi(noPhotos());
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: {
        files: [
          new File(['a'], 'front.jpg', { type: 'image/jpeg' }),
          new File(['b'], 'back.jpg', { type: 'image/jpeg' }),
        ],
      },
    });
    const sheet = await screen.findByRole('form', { name: 'Add 2 photos' });
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(within(sheet).getByLabelText('Caption for back.jpg')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Upload 2 photos' })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('form', { name: 'Add 2 photos' })).not.toBeInTheDocument();
    });
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it('reads the date out of the picked file and sends it beside the tags', async () => {
    const api = uploadingApi();
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [dated('IMG_1.jpg')] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    // The file's own EXIF date, shown before anything is uploaded.
    expect(
      await within(sheet).findByText(asRead(`Taken ${formatClock('2026-09-03T14:12')}`)),
    ).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: 'before' }));
    fireEvent.change(within(sheet).getByLabelText('Tags for IMG_1.jpg'), {
      target: { value: 'wall plate' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add' }));
    // A tag added by mistake comes off again.
    fireEvent.click(within(sheet).getByRole('button', { name: 'damage' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove tag damage' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload photo' }));

    await waitFor(() => {
      expect(uploadedForm()).toBeDefined();
    });
    const form = uploadedForm();
    expect(form?.get('takenAt')).toBe(TAKEN_AT);
    expect(form?.get('tags')).toBe('["before","wall plate"]');
    // Nothing was drawn, so the upload does not claim to be annotated.
    expect(form?.get('annotated')).toBeNull();
    expect(api.calls.some((call) => call.method === 'POST')).toBe(true);
  });

  it('stamps the photo with where the device is, and shows the reading first', async () => {
    vi.mocked(sessionPoint).mockResolvedValueOnce({
      latitude: 37.77493,
      longitude: -122.41942,
      accuracyMeters: 12,
    });
    await uploadReading('Taken at 37.77493, -122.41942 ±12 m');
    expect(uploadedForm()?.get(PHOTO_FORM_FIELDS.point)).toBe(
      '{"latitude":37.77493,"longitude":-122.41942,"accuracyMeters":12}',
    );
  });

  it('uploads with an empty position when the browser gives none, and says so', async () => {
    await uploadReading('Location not recorded — the upload goes ahead without one.');
    expect(uploadedForm()?.get(PHOTO_FORM_FIELDS.point)).toBe('');
  });

  it('asks where the device is only once photos are picked, and says why beside the button', async () => {
    vi.mocked(sessionPoint).mockClear();
    fakeApi(noPhotos());
    renderGallery();
    await screen.findByText('No photos yet.');
    // Opening the page asks nothing: the browser's prompt follows a pick.
    expect(sessionPoint).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Help: photos' }));
    expect(
      within(screen.getByRole('note', { name: 'photos' })).getByText(
        /asks to share this device’s location, so each photo records where it was taken/u,
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [undated('door.jpg')] },
    });
    await screen.findByRole('form', { name: 'Add photo' });
    expect(sessionPoint).toHaveBeenCalledTimes(1);
  });

  it('reports no date when the picked file carried none', async () => {
    fakeApi(noPhotos());
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [undated('screenshot.jpg')] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    expect(await within(sheet).findByText('Date unknown')).toBeInTheDocument();
    expect(within(sheet).queryByText(/^Taken /u)).not.toBeInTheDocument();
  });

  it('burns a mark drawn before upload into the image and says the copy is annotated', async () => {
    uploadingApi();
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [undated('rack.jpg')] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    const drawing = await markUp(sheet, 'Port 12');
    fireEvent.click(within(drawing).getByRole('button', { name: 'Done' }));

    expect(await within(sheet).findByRole('button', { name: 'Annotated: 1 mark' })).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Upload photo' }));
    await waitFor(() => {
      expect(uploadedForm()).toBeDefined();
    });
    expect(uploadedForm()?.get('annotated')).toBe('1');
    // The marks reach preparePhoto, which burns them into both encodes.
    expect(vi.mocked(preparePhoto).mock.calls.at(-1)?.[1]).toBeTypeOf('function');
  });

  it('drops the marks again when the drawing is canceled or undone', async () => {
    fakeApi(noPhotos());
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [undated('rack.jpg')] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    const drawing = await markUp(sheet, 'Here');
    fireEvent.click(within(drawing).getByRole('button', { name: 'Undo' }));
    expect(await within(drawing).findByLabelText('Marks on the photo: 0')).toBeInTheDocument();
    expect(within(drawing).getByRole('button', { name: 'Undo' })).toBeDisabled();
    fireEvent.click(within(drawing).getByRole('button', { name: 'Cancel' }));
    expect(await within(sheet).findByRole('button', { name: 'Annotate' })).toBeVisible();
  });

  it('reports the server message when an upload is refused', async () => {
    fakeApi({
      ...noPhotos(),
      [`POST /api/rooms/${ROOM_ID}/photos`]: {
        status: HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
        body: {
          error: 'unsupported_media_type',
          message: 'The photo must be a JPEG, PNG, or WebP image',
        },
      },
    });
    renderGallery();
    await screen.findByText('No photos yet.');
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [new File(['raw'], 'notes.txt', { type: 'text/plain' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Upload photo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('JPEG, PNG, or WebP');
    expect(screen.getByRole('button', { name: 'Add photo' })).toBeEnabled();
  });

  it('keeps the photo when archiving is canceled, left without a reason, or refused', async () => {
    const api = fakeApi({
      ...noPhotos(),
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [photo(PHOTO_ID, 'Keep me')] } },
      [`POST /api/photos/${PHOTO_ID}/archive`]: {
        status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
        body: { error: 'internal_error', message: 'Unexpected server error' },
      },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Keep me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive…' }));
    const form = screen.getByRole('form', { name: 'Archive photo' });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Archive photo' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Archive…' }));
    fireEvent.submit(screen.getByRole('form', { name: 'Archive photo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Required');
    expect(api.calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Blurry' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Archive photo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unexpected server error');
    expect(screen.getByRole('dialog', { name: 'Photo' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open photo: Keep me' })).toBeInTheDocument();
  });

  it('saves a caption, archives the photo with a reason, shows it archived, and restores it', async () => {
    let caption = 'Before';
    let archived: Photo | null = null;
    const api = fakeApi({
      [LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { photos: archived === null ? [photo(PHOTO_ID, caption)] : [] },
      }),
      [ARCHIVED_LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { photos: archived === null ? [] : [archived] },
      }),
      [`PATCH /api/photos/${PHOTO_ID}`]: (body) => {
        caption = (body as { caption: string }).caption;
        return { status: HTTP_STATUS.OK, body: { photo: photo(PHOTO_ID, caption) } };
      },
      [`POST /api/photos/${PHOTO_ID}/archive`]: (body) => {
        archived = {
          ...archivedPhoto,
          id: PHOTO_ID,
          caption,
          archiveReason: (body as { reason: string }).reason,
        };
        return { status: HTTP_STATUS.OK, body: { photo: archived } };
      },
      [`POST /api/photos/${PHOTO_ID}/restore`]: () => {
        archived = null;
        return { status: HTTP_STATUS.OK, body: { photo: photo(PHOTO_ID, caption) } };
      },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Before' }));
    fireEvent.change(screen.getByLabelText('Caption'), { target: { value: 'After' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Edit caption' }));
    await waitFor(() => {
      expect(caption).toBe('After');
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Caption saved.');

    fireEvent.click(screen.getByRole('button', { name: 'Archive…' }));
    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: '  Panel replaced in May ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Archive photo' }));
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.calls.find((call) => call.path.endsWith('/archive'))?.body).toEqual({
      reason: 'Panel replaced in May',
    });

    // The archived photo sits behind its toggle with the record the Worker wrote.
    fireEvent.click(await screen.findByRole('button', { name: 'Show archived photos (1)' }));
    const list = screen.getByRole('list', { name: 'Archived photos' });
    expect(within(list).getByRole('button', { name: 'Open archived photo: After' })).toBeVisible();
    expect(list).toHaveTextContent(/Archived .*2026.* by randy: Panel replaced in May/u);
    expect(within(list).queryByText('Server closet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide archived photos (1)' }));
    expect(screen.queryByRole('list', { name: 'Archived photos' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show archived photos (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore photo: After' }));
    expect(await screen.findByRole('button', { name: 'Open photo: After' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /archived/u })).not.toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/restore'))).toBe(true);
  });

  it('opens an archived photo with its record; a manager may delete it for good', async () => {
    let deleted = false;
    const api = fakeApi({
      ...noPhotos(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: signedInSession },
      [ARCHIVED_LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { photos: deleted ? [] : [archivedPhoto] },
      }),
      [`DELETE /api/photos/${IDS.archivedPhoto}`]: () => {
        deleted = true;
        return { status: HTTP_STATUS.NO_CONTENT };
      },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Show archived photos (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open archived photo: Old panel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Photo' });
    expect(dialog).toHaveTextContent(/Archived .* by randy: Panel replaced/u);
    expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Archive…' })).not.toBeInTheDocument();

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Delete permanently' }));
    // The confirm takes the viewer's place; Cancel brings the viewer back.
    const confirm = await screen.findByRole('dialog', { name: 'Delete photo for good?' });
    expect(screen.queryByRole('dialog', { name: 'Photo' })).not.toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog', { name: 'Photo' })).toBeInTheDocument();
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Delete photo for good?' })).getByRole(
        'button',
        { name: 'Delete for good' },
      ),
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(api.calls.some((call) => call.method === 'DELETE')).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /archived/u })).not.toBeInTheDocument();
    });
  });

  it('files an annotated copy as a new photo and archives the original', async () => {
    const original = { ...photo(PHOTO_ID, 'Front of rack'), tags: ['rack front'] };
    let archived: { reason: string } | null = null;
    const api = fakeApi({
      ...noPhotos(),
      [LIST]: () => ({
        status: HTTP_STATUS.OK,
        body: { photos: archived === null ? [original] : [] },
      }),
      [`GET /api/photos/${PHOTO_ID}/file`]: { status: HTTP_STATUS.OK, body: null },
      [`POST /api/rooms/${ROOM_ID}/photos`]: () => ({
        status: HTTP_STATUS.CREATED,
        body: { photo: photo(NEW_ID, 'Front of rack') },
      }),
      [`POST /api/photos/${PHOTO_ID}/archive`]: (body) => {
        archived = body as { reason: string };
        return { status: HTTP_STATUS.OK, body: { photo: archivedPhoto } };
      },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Front of rack' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo' });
    // The date and the tags are on the photo's own page.
    expect(viewer).toHaveTextContent(asRead(`Taken ${formatClock('2026-09-01T09:15')}`));
    expect(within(viewer).getByRole('list', { name: 'Tags' })).toHaveTextContent('rack front');

    fireEvent.click(within(viewer).getByRole('button', { name: 'Annotate…' }));
    const drawing = await screen.findByRole('dialog', { name: 'Annotate photo' });
    fireEvent.click(within(drawing).getByRole('button', { name: 'Text' }));
    fireEvent.change(within(drawing).getByLabelText('Text to place'), {
      target: { value: 'Replaced' },
    });
    fireEvent.pointerDown(within(drawing).getByLabelText('Marks on the photo: 0'), {
      clientX: 5,
      clientY: 5,
    });
    fireEvent.click(within(drawing).getByRole('button', { name: 'Done' }));

    await waitFor(() => {
      expect(archived).not.toBeNull();
    });
    // The original is archived with the reason that says what replaced it,
    // never overwritten; the copy carries its caption, tags, and date.
    expect(archived).toEqual({ reason: PHOTO_ANNOTATED_REASON });
    const uploaded = uploadedForm();
    expect(uploaded?.get('caption')).toBe('Front of rack');
    expect(uploaded?.get('tags')).toBe('["rack front"]');
    expect(uploaded?.get('takenAt')).toBe(original.takenAt);
    expect(uploaded?.get('annotated')).toBe('1');
    expect(api.calls.filter((call) => call.method === 'DELETE')).toEqual([]);
  });

  it('leaves the photo alone when the drawing is canceled or nothing was drawn', async () => {
    const api = fakeApi({
      ...noPhotos(),
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [photo(PHOTO_ID, 'Front of rack')] } },
      [`GET /api/photos/${PHOTO_ID}/file`]: { status: HTTP_STATUS.OK, body: null },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Front of rack' }));
    fireEvent.click(screen.getByRole('button', { name: 'Annotate…' }));
    const drawing = await screen.findByRole('dialog', { name: 'Annotate photo' });
    // Done with nothing drawn uploads nothing and archives nothing.
    fireEvent.click(within(drawing).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Annotate photo' })).not.toBeInTheDocument();
    });
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'Photo' })).toBeInTheDocument();
  });

  it('says so when the stored image cannot be fetched to annotate', async () => {
    fakeApi({
      ...noPhotos(),
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [photo(PHOTO_ID, 'Front of rack')] } },
    });
    renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Front of rack' }));
    fireEvent.click(screen.getByRole('button', { name: 'Annotate…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('dialog', { name: 'Annotate photo' })).not.toBeInTheDocument();
  });

  it('lets a field seat mark up its own new capture, but not a photo already filed', async () => {
    fakeApi({
      ...noPhotos(),
      'GET /api/auth/session': { status: HTTP_STATUS.OK, body: fieldSession },
      [LIST]: { status: HTTP_STATUS.OK, body: { photos: [photo(PHOTO_ID, 'Front of rack')] } },
    });
    const queryClient = renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Open photo: Front of rack' }));
    const viewer = screen.getByRole('dialog', { name: 'Photo' });
    await waitFor(() => {
      expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeDefined();
    });
    // Marking up a filed photo archives the original, which a field seat never
    // does; its caption is capture, and stays the field seat's to write. Until
    // the session is read every write is offered, so these go once it is.
    await waitFor(() => {
      expect(within(viewer).queryByRole('button', { name: 'Annotate…' })).not.toBeInTheDocument();
    });
    expect(within(viewer).queryByRole('button', { name: 'Archive…' })).not.toBeInTheDocument();
    expect(within(viewer).getByRole('button', { name: 'Save caption' })).toBeEnabled();
    fireEvent.click(within(viewer).getByRole('button', { name: 'Close' }));
    // A photo it is taking is its own to mark up before it is filed.
    fireEvent.change(screen.getByLabelText('Choose photos'), {
      target: { files: [undated('rack.jpg')] },
    });
    const sheet = await screen.findByRole('form', { name: 'Add photo' });
    expect(within(sheet).getByRole('button', { name: 'Annotate' })).toBeEnabled();
  });

  it('offers a user restore but no permanent delete', async () => {
    fakeApi({
      ...noPhotos(),
      'GET /api/auth/session': {
        status: HTTP_STATUS.OK,
        body: { ...signedInSession, role: 'user' },
      },
      [ARCHIVED_LIST]: { status: HTTP_STATUS.OK, body: { photos: [archivedPhoto] } },
    });
    const queryClient = renderGallery();
    fireEvent.click(await screen.findByRole('button', { name: 'Show archived photos (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open archived photo: Old panel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Photo' });
    expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    await waitFor(() => {
      expect(queryClient.getQueryData(SESSION_QUERY_KEY)).toBeDefined();
    });
    expect(
      within(dialog).queryByRole('button', { name: 'Delete permanently' }),
    ).not.toBeInTheDocument();
  });
});

describe('PhotoGallery on a property with no photos of its own', () => {
  const PROPERTY_ID = IDS.property;
  const NONE: CascadeCounts = {
    properties: 0,
    rooms: 2,
    racks: 1,
    items: 4,
    drops: 0,
    photos: 0,
    checklists: 0,
  };

  function emptyProperty(photosBeneath: number): void {
    fakeApi({
      [`GET /api/properties/${PROPERTY_ID}/photos`]: {
        status: HTTP_STATUS.OK,
        body: { photos: [] },
      },
      [`GET /api/properties/${PROPERTY_ID}/photos?archived=1`]: {
        status: HTTP_STATUS.OK,
        body: { photos: [] },
      },
      [`GET /api/properties/${PROPERTY_ID}/counts`]: {
        status: HTTP_STATUS.OK,
        body: { ...NONE, photos: photosBeneath },
      },
    });
  }

  it('says how many its rooms and devices hold, and links to the photo timeline', async () => {
    emptyProperty(5);
    renderGallery('property', PROPERTY_ID);
    const line = await screen.findByText(
      /^No photos on the property itself — 5 across its rooms and devices:/u,
    );
    expect(within(line).getByRole('link', { name: 'open the photo timeline' })).toHaveAttribute(
      'href',
      `/properties/${PROPERTY_ID}/photos`,
    );
    expect(screen.queryByText('No photos yet.')).toBeNull();
  });

  it('says there are none yet when nothing beneath it has one either', async () => {
    emptyProperty(0);
    const queryClient = renderGallery('property', PROPERTY_ID);
    // The count has come back before the line is read, so a link it drew would be there.
    await waitFor(() => {
      expect(queryClient.getQueryState(keys.counts('properties', PROPERTY_ID))?.status).toBe(
        'success',
      );
    });
    expect(screen.getByText('No photos yet.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'open the photo timeline' })).toBeNull();
  });

  it('never asks a room for counts: only a property has a timeline to point to', async () => {
    const api = fakeApi(noPhotos());
    renderGallery();
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(api.calls.some((call) => call.path.endsWith('/counts'))).toBe(false);
  });
});
