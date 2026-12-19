import { Clock, Effect } from "effect";
import {
  isConversational,
  isOwnerInput,
  textOf,
} from "../transcript/transcript";
import type { Bots } from "../bots/bots";
import type { Agent } from "../contract/agents";
import type { GatewayMessage } from "./adapter";

const help = [
  "Send a message to chat with the linked bot.",
  "!status — check what the bot is doing",
  "!stop — stop current chat work, including work started on the web",
  "In direct messages only:",
  "!history — show recent chat messages",
  "!search words — find recent messages containing those words",
].join("\n");

export function chatCommand(message: GatewayMessage) {
  const text = (message.routingText ?? message.text).trim();
  return !message.hasAttachments &&
    !message.attachments?.length &&
    /^!(?:help|status|stop|history|search)(?:\s|$)/u.test(text)
    ? text
    : null;
}

const recentChat = Effect.fnUntraced(function* (
  bots: Bots["Service"],
  agent: Agent,
  query: string,
) {
  const { messages } = yield* bots.history(agent.id, { limit: 200 });
  const lines: Array<string> = [];
  for (const message of messages) {
    if (!isOwnerInput(message) && !isConversational(message)) {
      continue;
    }
    const text = (
      isOwnerInput(message)
        ? message.content
        : (message.presentation?.text ?? textOf(message) ?? "")
    ).trim();
    const match = text.toLowerCase().indexOf(query.toLowerCase());
    if (!text || match < 0) {
      continue;
    }
    const start = Math.max(0, match - 80);
    const excerpt = `${start ? "…" : ""}${text.slice(start, start + 320)}${text.length > start + 320 ? "…" : ""}`;
    lines.push(`${message.role === "user" ? "You" : agent.name}: ${excerpt}`);
  }
  return (
    lines.slice(-5).join("\n\n") ||
    (query ? "No matches in recent chat." : "No recent chat messages.")
  );
});

export const runChatCommand = Effect.fnUntraced(
  function* (
    bots: Bots["Service"],
    agent: Agent,
    command: string,
    direct: boolean,
    createdAt: number,
  ) {
    if (command === "!status") {
      const snapshot = yield* bots.chatSnapshot(agent.id, { limit: 1 });
      return `${agent.name}: ${snapshot.working}`;
    }
    if (command === "!stop") {
      if ((yield* Clock.currentTimeMillis) - createdAt > 30_000) {
        return "Stop request expired. Send !stop again.";
      }
      yield* bots.abortChat(agent.id);
      return `Stop requested for ${agent.name}.`;
    }
    if (command === "!history" || /^!search\s/u.test(command)) {
      if (!direct) {
        return "For privacy, request chat history in a direct message.";
      }
      return yield* recentChat(
        bots,
        agent,
        command === "!history" ? "" : command.slice("!search".length).trim(),
      );
    }
    return help;
  },
  Effect.orElseSucceed(() => "The command failed. Check the chat in Crumble."),
);
