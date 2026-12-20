// SPIKE CODE: throwaway, never merged (step 4).
import { del, put } from '@vercel/blob';
import { handleUpload } from '@vercel/blob/client';
import type { HandleUploadBody } from '@vercel/blob/client';
import type { Request, Response } from 'express';

import { describeError, instanceUptimeSeconds, round1 } from './shared.js';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const OUTPUT_WIDTHS = [400, 800, 1600] as const;
const BLOB_HOST_SUFFIX = '.public.blob.vercel-storage.com';

/** POST /api/spike/blob/token: the endpoint the browser asks for permission to upload directly. */
export async function blobToken(req: Request, res: Response): Promise<void> {
  const body = req.body as HandleUploadBody;

  const result = await handleUpload({
    body,
    request: req,
    onBeforeGenerateToken: async () => ({
      allowedContentTypes: ['image/jpeg', 'image/png', 'image/webp'],
      maximumSizeInBytes: MAX_UPLOAD_BYTES,
      addRandomSuffix: true,
    }),
    onUploadCompleted: async () => undefined,
  });

  res.json(result);
}

function readUrl(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('url' in body)) return undefined;
  return typeof body.url === 'string' ? body.url : undefined;
}

/** POST /api/spike/blob/process { url }: fetch the upload, resize with sharp, store the sizes. */
export async function blobProcess(req: Request, res: Response): Promise<void> {
  const url = readUrl(req.body);
  if (!url || !new URL(url).hostname.endsWith(BLOB_HOST_SUFFIX)) {
    res.status(400).json({ error: 'Send { url } for a blob in this project' });
    return;
  }

  const startedAt = performance.now();
  try {
    const fetchStartedAt = performance.now();
    const original = Buffer.from(await (await fetch(url)).arrayBuffer());
    const fetchMs = round1(performance.now() - fetchStartedAt);

    const loadStartedAt = performance.now();
    const { default: sharp } = await import('sharp');
    const sharpLoadMs = round1(performance.now() - loadStartedAt);

    const metadata = await sharp(original).metadata();

    const outputs: Record<string, unknown>[] = [];
    for (const width of OUTPUT_WIDTHS) {
      const resizeStartedAt = performance.now();
      const resized = await sharp(original)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      const resizeMs = round1(performance.now() - resizeStartedAt);

      const resizedMetadata = await sharp(resized).metadata();

      const putStartedAt = performance.now();
      const stored = await put(`spike/out/${width}.webp`, resized, {
        access: 'public',
        contentType: 'image/webp',
        addRandomSuffix: true,
      });

      outputs.push({
        width,
        bytes: resized.length,
        resizeMs,
        putMs: round1(performance.now() - putStartedAt),
        metadataStripped: resizedMetadata.exif === undefined,
        url: stored.url,
      });
    }

    const deleteStartedAt = performance.now();
    await del(url);

    res.json({
      originalBytes: original.length,
      originalFormat: metadata.format,
      originalWidth: metadata.width,
      originalHeight: metadata.height,
      originalHadExif: metadata.exif !== undefined,
      fetchMs,
      sharpLoadMs,
      outputs,
      deleteOriginalMs: round1(performance.now() - deleteStartedAt),
      serverMs: round1(performance.now() - startedAt),
      instanceUptimeS: instanceUptimeSeconds(),
    });
  } catch (error: unknown) {
    res.status(500).json({ error: describeError(error) });
  }
}
