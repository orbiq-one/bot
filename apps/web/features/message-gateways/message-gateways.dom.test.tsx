import { expect, spyOn, test } from "bun:test";
import { defaultAvatarDefinition } from "@crumble/server/contract/avatar";
import { gatewayConfigInput } from "@crumble/server/contract/message-gateway";
import { QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { messageGatewaysQuery } from "./api";
import type { MessageGateway } from "./api";
import type { Bot } from "@/features/bots/api";
import { queryClient } from "@/lib/api";
import { settle, waitFor, waitForIdle } from "@/test/wait-for";
import { requestPath } from "@/test/request-path";

const botId = "00000000-0000-4000-8000-000000000001";
const bot: Bot = {
  id: botId,
  name: "Research",
  avatar: defaultAvatarDefinition(botId),
  description: "",
  instructions: "",
  memory: "",
  provider: "anthropic",
  model: "test",
  tools: [],
  mcpServers: [],
  delegates: [],
  createdAt: "",
  updatedAt: "",
  status: "idle",
};

const discordGateway: MessageGateway = {
  id: "discord",
  label: "Discord",
  secretKey: "token",
  tokenConfigured: true,
  status: "disconnected",
  error: null,
  pendingCount: 0,
  failedCount: 0,
  config: {
    enabled: true,
    defaultBotId: botId,
    ownerId: null,
    allowedChannelIds: [],
    allowDirectMessages: false,
    aliases: [],
  },
};

async function renderGateway(
  gateway: MessageGateway,
  options: { bots?: Array<Bot>; failSave?: boolean },
  check: (fixture: {
    container: HTMLElement;
    bodies: Array<unknown>;
    enterOwner: (value: string) => Promise<void>;
  }) => Promise<void>,
) {
  const window = new Window({ url: "http://localhost" });
  const globals = Object.getOwnPropertyDescriptors(globalThis);
  const values = {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    Element: window.Element,
    Node: window.Node,
    MutationObserver: window.MutationObserver,
    ResizeObserver: window.ResizeObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    Event: window.Event,
    KeyboardEvent: window.KeyboardEvent,
    PointerEvent: window.PointerEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    matchMedia: window.matchMedia.bind(window),
  };

  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const bodies: Array<unknown> = [];
  let saved = gateway;
  const fetch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = requestPath(input);

        if (path === "/v1/message-gateways") {
          return Response.json({ gateways: [saved] });
        }

        if (path === "/v1/agents") {
          return Response.json(options.bots ?? []);
        }

        if (path === "/v1/plugin-settings") {
          return Response.json({ plugins: [] });
        }

        if (
          path === `/v1/message-gateways/${gateway.id}` &&
          init?.method === "PUT"
        ) {
          const body: unknown = await new Response(init.body).json();
          bodies.push(body);

          if (options.failSave) {
            return Response.json(
              { error: "Could not save gateway" },
              { status: 500 },
            );
          }

          saved = { ...saved, config: gatewayConfigInput.parse(body) };
          return Response.json(saved);
        }

        throw new Error(`Unexpected request: ${path}`);
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );

  const { createRoot } = await import("react-dom/client");
  const { SidebarProvider } = await import("@/components/ui/sidebar");
  const { MessageGatewaySettings } = await import("./message-gateways");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <SidebarProvider>
            <MessageGatewaySettings gatewayId={gateway.id} />
          </SidebarProvider>
        </QueryClientProvider>,
      ),
    );
    const owner = () =>
      container.querySelector<HTMLInputElement>(`#gateway-${gateway.id}-owner`);
    await waitFor(() => owner() !== null, "the gateway form");

    const enterOwner = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        )!.set?.call(owner(), value);
        owner()!.dispatchEvent(new Event("input", { bubbles: true }));
      });

    await check({ container, bodies, enterOwner });
    await waitForIdle(queryClient);
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    fetch.mockRestore();

    for (const key of Object.keys(values)) {
      if (globals[key]) {
        Object.defineProperty(globalThis, key, globals[key]);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }

    window.close();
  }
}

const click = (element: HTMLElement) => act(async () => element.click());
const saveButton = (container: HTMLElement) =>
  container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const discordSwitch = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[role="switch"]')!;
const optionWithName = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === name,
  );

test("owner validation, refresh, and failed disable preserve edits after its default bot is deleted", async () => {
  await renderGateway(
    discordGateway,
    { failSave: true },
    async ({ container, bodies, enterOwner }) => {
      await click(discordSwitch(container));

      const owner = container.querySelector<HTMLInputElement>(
        "#gateway-discord-owner",
      )!;

      for (const value of ["owner-a,owner-b", "owner-a owner-b"]) {
        await enterOwner(value);
        await click(saveButton(container));
        await waitFor(
          () =>
            owner.getAttribute("aria-invalid") === "true" &&
            container.textContent.includes(
              "Enter one user ID, without spaces or commas.",
            ),
          "the validation error",
        );
        await settle();

        expect(bodies).toHaveLength(0);
        expect(owner.value).toBe(value);
      }

      await enterOwner("owner-a");
      await act(async () =>
        queryClient.setQueryData(messageGatewaysQuery.queryKey, [
          {
            ...discordGateway,
            status: "error",
            error: "Token missing",
            failedCount: 2,
          },
        ]),
      );

      await waitFor(
        () => container.textContent.includes("Token missing"),
        "the refreshed status",
      );

      expect(owner.value).toBe("owner-a");
      expect(container.textContent).toContain("2 failed");
      expect(container.textContent).toContain("Unsaved changes");

      await click(saveButton(container));
      await waitFor(
        () => container.textContent.includes("Could not save gateway"),
        "the save error",
      );

      expect(bodies).toStrictEqual([
        {
          ...discordGateway.config,
          enabled: false,
          ownerId: "owner-a",
        },
      ]);
      expect(owner.value).toBe("owner-a");
    },
  );
});

test("Discord loads legacy aliases disabled and clears them on save without requiring a bot", async () => {
  const gateway: MessageGateway = {
    ...discordGateway,
    config: {
      ...discordGateway.config,
      defaultBotId: null,
      ownerId: "owner",
      allowedChannelIds: ["channel"],
      aliases: [{ handle: "legacy", botId }],
    },
  };
  const randomUUID = spyOn(crypto, "randomUUID").mockImplementation(() => {
    throw new TypeError("crypto.randomUUID is not a function");
  });

  try {
    await renderGateway(
      gateway,
      { bots: [bot] },
      async ({ container, bodies }) => {
        expect(discordSwitch(container).getAttribute("aria-checked")).toBe(
          "false",
        );
        expect(container.textContent).toContain("Disabled");
        expect(container.textContent).toContain(
          "Saving removes those aliases.",
        );
        expect(container.textContent).toContain("!help");
        expect(container.querySelector('[aria-label="Alias 1"]')).toBeNull();
        expect(
          Array.from(container.querySelectorAll("button")).some(
            (button) => button.textContent.trim() === "Alias",
          ),
        ).toBe(false);
        expect(container.textContent).not.toContain("@alias");
        expect(
          container.querySelector<HTMLInputElement>(
            '[aria-label="Channel ID 1"]',
          )?.value,
        ).toBe("channel");
        expect(saveButton(container).disabled).toBe(false);

        await click(saveButton(container));
        await waitFor(
          () =>
            saveButton(container).disabled &&
            !container.textContent.includes("Legacy routing aliases"),
          "migration to save",
        );

        expect(bodies).toStrictEqual([
          { ...gateway.config, enabled: false, aliases: [] },
        ]);
      },
    );
  } finally {
    randomUUID.mockRestore();
  }
});

test("enabling Discord requires selecting one Crumble bot", async () => {
  const gateway: MessageGateway = {
    ...discordGateway,
    config: { ...discordGateway.config, enabled: false, defaultBotId: null },
  };

  await renderGateway(
    gateway,
    { bots: [bot] },
    async ({ container, bodies }) => {
      const select = container.querySelector<HTMLButtonElement>(
        '[aria-label="Crumble bot"]',
      )!;
      await click(discordSwitch(container));
      await click(saveButton(container));
      await waitFor(
        () =>
          container.textContent.includes(
            "Choose a bot before enabling Discord.",
          ),
        "the missing bot error",
      );
      expect(select.getAttribute("aria-invalid")).toBe("true");
      expect(bodies).toHaveLength(0);

      await click(select);
      await waitFor(
        () => optionWithName(bot.name) !== undefined,
        "the bot option",
      );
      await act(async () => {
        const item = optionWithName(bot.name)!;
        item.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            pointerType: "mouse",
          }),
        );
        item.click();
      });
      await waitFor(
        () =>
          select.querySelector('[data-slot="select-value"]')?.textContent ===
          bot.name,
        "the selected bot",
      );
      await click(saveButton(container));
      await waitFor(
        () =>
          container.querySelector('[role="status"]')?.textContent === "Saved",
        "the saved binding",
      );
      expect(bodies).toStrictEqual([
        { ...gateway.config, enabled: true, defaultBotId: botId, aliases: [] },
      ]);
    },
  );
});
