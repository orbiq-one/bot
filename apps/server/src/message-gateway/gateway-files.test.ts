import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, ManagedRuntime } from "effect";
import { productLayer } from "../app/product-layer";
import { axonDeliveryEntry } from "../axon/client-tools";
import { AgentRepository } from "../bot-store/agent-repository";
import { ConversationRepository } from "../bot-store/conversation-repository";
import { ExecutionRepository } from "../bot-store/execution-repository";
import { Bots } from "../bots/bots";
import { BotRuntime } from "../bots/runtime";
import type { ChatEntries } from "../chat-log/chat-entries";
import type { EntryRecord } from "../chat-log/records";
import { agentInput } from "../contract/agents";
import { defaultGatewayConfig } from "../contract/message-gateway";
import { SEND_FILE_TOOL } from "../contract/tools";
import { Library } from "../files/library";
import { Plugins } from "../plugins/plugins";
import { SecretRepository } from "../secrets/secret-repository";
import { secretsLayer } from "../secrets/secrets";
import { MESSAGE_ENTRY } from "../transcript/entries";
import { BotWorkspaces } from "../workspaces/workspace";
import type { Workspaces } from "../workspaces/workspace";
import type { ChatAdapter, GatewayConnection, GatewayMessage } from "./adapter";
import { GatewayRepository } from "./gateway-repository";
import { MessageGateway } from "./message-gateway";

const body = (text: string) => new Response(text).body!;

const file = (name: string) => ({
  name,
  mimeType: "text/plain",
  size: name.length,
  url: `https://cdn.discordapp.com/attachments/123/456/${name}`,
});

test("only authorized uploads reach the bot; receipts resume imports and send only files from the associated turn", async () => {
  const folder = mkdtempSync(join(tmpdir(), "crumble-discord-files-"));
  const botId = crypto.randomUUID();
  const ref = { kind: "bot", agentId: botId } as const;
  const requests: string[] = [];
  const sent: Parameters<GatewayConnection["send"]>[0][] = [];
  const submitted: { files: Array<string>; text: string }[] = [];
  const interrupted = Promise.withResolvers<void>();
  let pauseDownload = true;
  let chatReads = 0;
  let entries: Array<EntryRecord> = [];
  const adapter: ChatAdapter = {
    id: "discord",
    label: "Discord",
    singleBot: true,
    secretKey: "discord:token",
    maxMessageLength: 2000,
    typingRenewalMs: 8000,
    attachments: {
      maxUploadBytes: 32,
      async download(attachment, signal) {
        requests.push(attachment.name);
        if (attachment.name === "second.txt" && pauseDownload) {
          interrupted.resolve();
          await new Promise<never>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          });
        }
        return body(attachment.name);
      },
    },
    async connect(host) {
      host.onStatus("connected");
      return {
        async close() {},
        async send(input) {
          sent.push(input);
          return `out-${sent.length}`;
        },
      };
    },
  };

  const dependencies = Layer.mergeAll(
    Layer.succeed(Plugins, [{ id: "discord", chatAdapters: [adapter] }]),
    Layer.succeed(BotWorkspaces, {} as Workspaces),
    Layer.succeed(BotRuntime, {
      async chat() {
        chatReads++;
        return { entries: async () => ({ items: entries }) } as Pick<
          ChatEntries,
          "entries"
        > as ChatEntries;
      },
      async response() {
        return ["Reply text"];
      },
    } as unknown as BotRuntime["Service"]),
    Layer.effect(
      Bots,
      Effect.gen(function* () {
        const library = yield* Library;
        const conversations = yield* ConversationRepository;
        const executions = yield* ExecutionRepository;
        const sendChat: Bots["Service"]["sendChat"] = Effect.fnUntraced(
          function* (agentId, text, requestId, _replyTo, files = []) {
            submitted.push({ files, text });
            const download = yield* library.download(ref, files[0]!);
            expect(
              yield* Effect.promise(() => new Response(download.body).text()),
            ).toBe("first.txt");
            const conversation = yield* conversations.create({
              agentId,
              title: "Chat",
            });
            const exercise = (
              id: string,
              name: string,
              caption: string,
              bytes: string,
            ) =>
              library
                .upload(ref, {
                  name,
                  mimeType: "text/plain",
                  sent: true,
                  body: body(bytes),
                })
                .pipe(
                  Effect.map(({ file: stored }) =>
                    axonDeliveryEntry({ provider: "test", model: "test" }, id, {
                      callId: name,
                      name: SEND_FILE_TOOL,
                      args: { path: name },
                      output: [{ type: "text", text: "Sent file" }],
                      details: { id: stored.id, name, caption },
                    }),
                  ),
                );
            entries = [
              yield* exercise(
                "unrelated-request",
                "private.txt",
                "Not for Discord",
                "private",
              ),
              yield* exercise(
                requestId,
                "large.txt",
                "Too big",
                "x".repeat(33),
              ),
              yield* exercise(
                requestId,
                "report.txt",
                "Q3 report",
                "report bytes",
              ),
              { kind: MESSAGE_ENTRY, data: { requestId } },
            ].map((entry, index) => ({
              ...entry,
              id: (100 - index) as EntryRecord["id"],
              conversationId: 1 as EntryRecord["conversationId"],
            }));
            return yield* executions.create({
              agentId,
              conversationId: conversation.id,
              requestId,
              submissionId: `axon:${requestId}`,
              scheduleId: null,
              prompt: text,
              status: "done",
              error: null,
            });
          },
          Effect.orDie,
        );
        return { sendChat } as Bots["Service"];
      }),
    ),
  ).pipe(
    Layer.provideMerge(secretsLayer([])),
    Layer.provideMerge(productLayer(folder)),
  );
  const open = () =>
    ManagedRuntime.make(
      MessageGateway.layer.pipe(Layer.provideMerge(dependencies)),
    );
  let app = open();
  try {
    let gateway = await app.runPromise(MessageGateway);
    await app.runPromise(
      AgentRepository.use((agents) =>
        agents.create(agentInput.parse({ name: "Research" }), botId),
      ),
    );
    await app.runPromise(
      SecretRepository.use((secrets) =>
        secrets.set(adapter.secretKey, "token"),
      ),
    );
    await app.runPromise(
      gateway.update(adapter.id, {
        ...defaultGatewayConfig(),
        enabled: true,
        defaultBotId: botId,
        ownerId: "owner",
        allowedChannelIds: ["channel"],
      }),
    );
    const message: GatewayMessage = {
      id: "in",
      channelId: "channel",
      senderId: "owner",
      text: "",
      isDirectMessage: false,
      attachments: [file("first.txt"), file("second.txt")],
    };
    const receive = (input: GatewayMessage) =>
      app.runPromise(gateway.receive(adapter.id, input));
    const pending = () =>
      app.runPromise(GatewayRepository.use((receipts) => receipts.pending));
    const tick = async () => {
      await app.runPromise(gateway.tick);
      await Bun.sleep(5);
    };

    await receive({ ...message, senderId: "not-the-owner" });
    await receive({ ...message, channelId: "not-allowed" });
    await tick();
    expect(await pending()).toEqual([]);
    expect(requests).toEqual([]);

    await receive(message);
    await tick();
    await interrupted.promise;
    expect((await pending())[0]?.inboundFiles).toMatchObject({
      pending: [file("second.txt")],
      ids: [expect.any(String)],
    });
    expect(submitted).toEqual([]);
    await app.dispose();

    pauseDownload = false;
    app = open();
    gateway = await app.runPromise(MessageGateway);
    await receive(message);
    for (let i = 0; i < 50; i++) {
      await tick();
      if ((await pending())[0]?.sent.length === 1) break;
    }
    expect(sent[0]).toMatchObject({
      replyTo: "in",
      text: "Reply text",
      nonce: "discord:in:0",
    });
    expect(requests).toEqual(["first.txt", "second.txt", "second.txt"]);
    expect(submitted).toEqual([
      { files: [expect.any(String), expect.any(String)], text: "" },
    ]);
    expect(
      (await pending())[0]?.outboundFiles?.map((entry) => entry.name),
    ).toEqual(["report.txt", "large.txt"]);
    await app.dispose();

    entries = [];
    app = open();
    gateway = await app.runPromise(MessageGateway);
    for (let i = 0; i < 50; i++) {
      await tick();
      if (!(await pending()).length) break;
    }
    expect(sent.map((entry) => [entry.nonce, entry.text])).toEqual([
      ["discord:in:0", "Reply text"],
      ["discord:in:1", "Q3 report"],
      ["discord:in:2", expect.stringContaining("too large")],
    ]);
    expect(sent[1]?.file?.name).toBe("report.txt");
    expect(new TextDecoder().decode(sent[1]?.file?.bytes)).toBe("report bytes");
    expect(sent[2]?.file).toBeUndefined();
    expect(submitted).toHaveLength(1);
    expect(chatReads).toBe(1);
    expect(await pending()).toEqual([]);
  } finally {
    await app.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});
