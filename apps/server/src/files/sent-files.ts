import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Predicate } from "effect";
import { z } from "zod";
import type { ChatEntries } from "../chat-log/chat-entries";
import type { Cursor } from "../chat-log/records";
import { SEND_FILE_TOOL } from "../contract/tools";
import { AXON_TOOL_ENTRY, MESSAGE_ENTRY } from "../transcript/entries";
import { uploadName } from "./files-api";

const sentFile = z.object({
  id: z.uuid(),
  name: uploadName,
  caption: z.string().max(240).optional(),
});

export type SentFile = z.infer<typeof sentFile>;

export async function filesSentFor(
  conversation: Pick<ChatEntries, "entries">,
  requestId: string,
): Promise<Array<SentFile>> {
  const files: Array<SentFile> = [];
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries(
      { order: "descending" },
      200,
      cursor,
      BACKGROUND_CONTEXT,
    );
    for (const entry of page.items) {
      if (
        !Predicate.hasProperty(entry.data, "requestId") ||
        entry.data.requestId !== requestId
      ) {
        continue;
      }
      if (entry.kind === MESSAGE_ENTRY) {
        return files.reverse();
      }
      if (entry.kind !== AXON_TOOL_ENTRY) {
        continue;
      }
      for (const message of entry.model ?? []) {
        if (
          message.role === "toolResult" &&
          message.toolName === SEND_FILE_TOOL &&
          !message.isError
        ) {
          const parsed = sentFile.safeParse(message.details);
          if (parsed.success) {
            files.push(parsed.data);
          }
        }
      }
    }
    cursor = page.next;
  } while (cursor);
  return files.reverse();
}
