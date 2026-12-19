import { z } from "zod";
import { uploadMimeType, uploadName } from "../../files/files-api";
import { GatewayTransportError } from "../adapter";
import type { GatewayAttachment } from "../adapter";

export const DISCORD_UPLOAD_BYTES = 10 * 1024 * 1024;

const discordCdnUrl = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    (url.host === "cdn.discordapp.com" ||
      url.host === "media.discordapp.net") &&
    !url.username &&
    !url.password &&
    /^\/attachments\/\d+\/\d+\/[^/]+$/u.test(url.pathname)
  );
});

export const discordAttachment = z
  .object({
    name: uploadName,
    contentType: z.string().nullish(),
    size: z.number().int().nonnegative(),
    url: discordCdnUrl,
  })
  .transform(({ contentType, ...file }): GatewayAttachment => ({
    ...file,
    mimeType:
      uploadMimeType.safeParse(contentType).data ?? "application/octet-stream",
  }));

export async function downloadDiscordAttachment(
  file: GatewayAttachment,
  signal: AbortSignal,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<ReadableStream<Uint8Array>> {
  if (!discordCdnUrl.safeParse(file.url).success) {
    throw new GatewayTransportError("Invalid Discord attachment URL.", {
      permanent: true,
    });
  }
  const response = await request(file.url, {
    redirect: "manual",
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new GatewayTransportError("Discord attachment download failed.", {
      permanent:
        response.status < 500 && ![408, 425, 429].includes(response.status),
    });
  }
  return response.body;
}
