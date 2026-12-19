import { Effect, Option } from "effect";
import { Library } from "../files/library";
import type { SentFile } from "../files/sent-files";
import { MAX_FILE_BYTES } from "../shared/attachment-rules";
import { BotWorkspaces } from "../workspaces/workspace";
import { GatewayTransportError } from "./adapter";
import type { ChatAdapter, GatewayMessage, GatewayUpload } from "./adapter";
import { transport } from "./gateway-connections";
import { GatewayRepository } from "./gateway-repository";
import type { GatewayReceipt } from "./gateway-repository";

const MAX_INBOUND_FILES = 10;

export function attachmentRejection(
  adapter: ChatAdapter,
  message: GatewayMessage,
) {
  const files = message.attachments;
  if ((message.hasAttachments || files?.length) && !adapter.attachments) {
    return "Attachments are not supported by this gateway. Send a text-only message.";
  }
  if (message.hasAttachments && !files?.length) {
    return "Could not read the Discord attachments. Reattach the files and send a new message.";
  }
  if (
    files &&
    (files.length > MAX_INBOUND_FILES ||
      files.some((file) => file.size > MAX_FILE_BYTES))
  ) {
    return "Send at most 10 attachments, no larger than 100 MiB each.";
  }
  return null;
}

export const gatewayFiles = Effect.fnUntraced(function* () {
  const library = yield* Library;
  const receipts = yield* GatewayRepository;
  const workspaces = Option.getOrUndefined(
    yield* Effect.serviceOption(BotWorkspaces),
  );

  const importFiles = Effect.fnUntraced(function* (
    receipt: GatewayReceipt,
    botId: string,
    adapter: ChatAdapter,
  ) {
    const inbound = receipt.inboundFiles;
    if (!inbound) {
      return { kind: "ready" as const, ids: [] };
    }
    const files = adapter.attachments;
    if (!workspaces || !files) {
      return {
        kind: "rejected" as const,
        rejection:
          "Discord attachments require a workspace. Send a text-only message or enable workspaces.",
      };
    }
    while (inbound.pending[0]) {
      const attachment = inbound.pending[0];
      const body = yield* Effect.tryPromise({
        try: (signal) => files.download(attachment, signal),
        catch: (cause) => cause,
      }).pipe(
        Effect.catch((error) =>
          error instanceof GatewayTransportError && error.details.permanent
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
      );
      if (!body) {
        return {
          kind: "rejected" as const,
          rejection:
            "Could not download a Discord attachment. Reattach the files and send a new message.",
        };
      }
      const stored = yield* library
        .upload(
          { kind: "bot", agentId: botId },
          { name: attachment.name, mimeType: attachment.mimeType, body },
        )
        .pipe(
          Effect.result,
          Effect.ensuring(Effect.promise(() => body.cancel().catch(() => {}))),
        );
      if (stored._tag === "Failure") {
        return {
          kind: "rejected" as const,
          rejection:
            stored.failure._tag === "FileTooLarge"
              ? "A Discord attachment is larger than 100 MiB. Send a smaller file."
              : "The selected bot is unavailable. Choose another bot.",
        };
      }
      inbound.pending.shift();
      if (!inbound.ids.includes(stored.success.file.id)) {
        inbound.ids.push(stored.success.file.id);
      }
      yield* receipts.save(receipt);
    }
    return { kind: "ready" as const, ids: inbound.ids };
  });

  const outgoingFile = Effect.fnUntraced(function* (
    botId: string,
    sent: SentFile,
    maxBytes: number,
  ) {
    const loaded = yield* library
      .download({ kind: "bot", agentId: botId }, sent.id)
      .pipe(Effect.result);
    if (loaded._tag === "Failure") {
      return { text: `${sent.name} is no longer available.`, file: undefined };
    }
    const { file, body } = loaded.success;
    if (file.size > maxBytes) {
      yield* transport(() => body.cancel());
      return {
        text: `${sent.name} is too large to attach on Discord. Download it from the bot's Crumble chat.`,
        file: undefined,
      };
    }
    const bytes = yield* transport(
      async () => new Uint8Array(await new Response(body).arrayBuffer()),
    );
    const upload: GatewayUpload = { name: file.name, bytes };
    return { text: sent.caption ?? "", file: upload };
  });

  return { importFiles, outgoingFile };
});
