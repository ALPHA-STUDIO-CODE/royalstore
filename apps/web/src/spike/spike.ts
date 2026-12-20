// SPIKE CODE: throwaway, never merged (step 4).
import { upload } from '@vercel/blob/client';

type Json = Record<string, unknown>;

const round1 = (value: number): number => Math.round(value * 10) / 10;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found as T;
}

function show(id: string, data: unknown): void {
  element(id).textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
}

/** Runs an action when a button is pressed, shows its result or error in the section's output. */
function wire(buttonId: string, outputId: string, action: () => Promise<unknown>): void {
  const button = element<HTMLButtonElement>(buttonId);
  button.addEventListener('click', () => {
    button.disabled = true;
    show(outputId, 'Running...');
    action()
      .then((result) => show(outputId, result))
      .catch((error: unknown) => show(outputId, `Error: ${String(error)}`))
      .finally(() => {
        button.disabled = false;
      });
  });
}

async function getJson(
  path: string,
): Promise<{ browserMs: number; body: Json; vercelId: string | null }> {
  const startedAt = performance.now();
  const response = await fetch(path);
  const body = (await response.json()) as Json;
  return {
    browserMs: round1(performance.now() - startedAt),
    body,
    vercelId: response.headers.get('x-vercel-id'),
  };
}

async function shrink(file: File, longestSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas support');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))),
      'image/jpeg',
      0.85,
    );
  });
}

let redirectUri = '';

wire('info-btn', 'info-out', async () => {
  const { body, vercelId } = await getJson('/api/spike/info');
  redirectUri = String(body.redirectUri ?? '');
  element('google-uri').textContent = redirectUri;
  return { ...body, vercelIdHeader: vercelId, pageHost: window.location.host };
});

wire('baseline-btn', 'baseline-out', async () => {
  const runs: { browserMs: number; instanceUptimeS: unknown }[] = [];
  for (let run = 0; run < 5; run += 1) {
    const { browserMs, body } = await getJson('/api/spike/noop');
    runs.push({ browserMs, instanceUptimeS: body.instanceUptimeS });
  }
  const average = runs.reduce((sum, item) => sum + item.browserMs, 0) / runs.length;
  return { averageBrowserMs: round1(average), runs };
});

wire('bcrypt-native-btn', 'bcrypt-out', async () => getJson('/api/spike/bcrypt?lib=native&runs=3'));
wire('bcrypt-js-btn', 'bcrypt-out', async () => getJson('/api/spike/bcrypt?lib=js&runs=3'));

wire('db-btn', 'db-out', async () => {
  const via = element<HTMLSelectElement>('db-via').value;
  const retry = element<HTMLSelectElement>('db-retry').value;
  const path = `/api/spike/db?via=${via}&retry=${retry}`;
  const firstAfterIdle = await getJson(path);
  const secondWarm = await getJson(path);
  return { firstAfterIdle, secondWarm };
});

wire('blob-btn', 'blob-out', async () => {
  const file = element<HTMLInputElement>('blob-file').files?.[0];
  if (!file) throw new Error('Choose a photo first');
  const uploadOriginal = element<HTMLInputElement>('blob-original').checked;

  const shrinkStartedAt = performance.now();
  const toUpload = uploadOriginal ? file : await shrink(file, 2000);
  const shrinkMs = round1(performance.now() - shrinkStartedAt);

  const uploadStartedAt = performance.now();
  const stored = await upload(`spike/${Date.now()}-${file.name}`, toUpload, {
    access: 'public',
    handleUploadUrl: '/api/spike/blob/token',
    contentType: uploadOriginal ? file.type : 'image/jpeg',
  });
  const uploadMs = round1(performance.now() - uploadStartedAt);

  const processStartedAt = performance.now();
  const response = await fetch('/api/spike/blob/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: stored.url }),
  });
  const processed = (await response.json()) as Json;

  return {
    pickedFileBytes: file.size,
    uploadedBytes: toUpload.size,
    shrinkMs: uploadOriginal ? 0 : shrinkMs,
    browserUploadMs: uploadMs,
    browserProcessCallMs: round1(performance.now() - processStartedAt),
    processed,
  };
});

element('google-link').addEventListener('click', (event) => {
  if (!redirectUri) {
    event.preventDefault();
    show(
      'google-uri',
      'Press "Show environment" first, then register the URI shown here in Google Cloud.',
    );
  }
});
