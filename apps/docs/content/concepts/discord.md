---
title: Discord
description: Pair Discord with one Crumble bot, control the chat, and exchange files.
sidebar:
  order: 11
---

Pair your Discord application with one Crumble bot. You can continue its
web chat, send files, and stop work from Discord. The gateway supports one
Discord bot token per account.

Discord is the only supported messaging platform. Crumble connects outward to
Discord, so you don't need a public webhook endpoint.

## Set up Discord

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Open **Bot** and create or reset the bot token.
3. Under **Privileged Gateway Intents**, turn on **Message Content Intent**.
4. Configure a server installation with the `bot` OAuth2 scope.
5. Grant **View Channels**, **Send Messages**, **Attach Files**, and **Read Message History** in the channels you plan to use.
6. Install the application in your Discord server.

For threads, also grant **Send Messages in Threads**. Channel permissions can
override server permissions. Crumble requests guild, guild-message,
direct-message, and message-content events; it doesn't need member or presence
intents.

Keep the bot token private. Use the bot token, not your Discord account token,
application ID, or public key. Discord can require approval for privileged
intents on verified applications. See
[Discord's Gateway intent documentation](https://docs.discord.com/developers/events/gateway#gateway-intents)
and [installation documentation](https://docs.discord.com/developers/quick-start/getting-started#adding-scopes-and-bot-permissions).

## Connect Crumble

1. Open **Settings** > **Message gateways**, and select **Discord**.
2. Next to **Discord bot token**, select **Add**. Paste the token, or select a
   connected [password manager](/concepts/password-managers) and paste a
   reference to it.
3. In **Bot**, choose the **Crumble bot** to connect.
4. In **Access**, enter your numeric Discord user ID in **Owner Discord user
   ID**. Select **Channel** for each permitted channel ID, and turn on **Direct
   messages** if you want them.
5. Turn on the **Discord** switch and select **Save**.

The **Discord** row shows the connection status after saving, with pending
deliveries and retained failed receipts. **Reset** discards unsaved edits. To
stop receiving new messages, turn off the **Discord** switch and select
**Save**.

## Owner access

The gateway starts disabled. Enter your own Discord user ID and permitted
channel IDs before using server channels. Use numeric Discord IDs, not display
names or channel names. Discord's **Developer Mode** exposes **Copy User ID**
and **Copy Channel ID** in context menus.

Only the configured owner can send messages to bots. These messages have the
same owner authority as messages in the bot chat, including desktop intent
checks. Don't enter another person's ID. Other Discord users can't submit work,
even in an allowed channel or through direct messages.

Server messages must come from an explicitly allowed channel. Direct messages
also require **Direct messages**. An empty owner ID blocks every sender;
an empty channel list blocks every server channel.

Configurations using the previous sender allowlist are disabled on upgrade.
Enter your owner ID and save the configuration before enabling the gateway.
Crumble never chooses an owner from that list.

Use a dedicated channel when other people share your Discord server.
**Every owner message in an allowed channel can reach a Crumble bot,
without mentioning the Discord application.** Bot and webhook messages are
ignored to prevent message loops.

## One bot per connection

All allowed channels and direct messages share the same bot chat. A leading
`@name` is ordinary text, not a way to switch bots. Replying to a Discord
answer from before you changed the binding won't switch back to the old bot.
Changing the binding pauses pending deliveries for the previous bot.

If you previously configured aliases or had no default bot, the gateway
starts disabled after upgrading. Choose one bot, enable Discord, and save.
Saving removes the old aliases. If you had a default bot and no aliases,
that bot stays connected.

## Chat commands

Send these as ordinary text messages without attachments. You can mention the
Discord application first. Commands don't enter the bot transcript.

| Message          | What happens                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `!help`          | List commands.                                                                                |
| `!status`        | Show the linked bot's current activity.                                                       |
| `!stop`          | Stop current chat work, even if it started on the web. Stop requests expire after 30 seconds. |
| `!history`       | In a direct message, show excerpts from up to five recent messages.                           |
| `!search budget` | In a direct message, show up to five recent messages containing `budget`, ignoring case.      |

Enable **Direct messages** for history and search. Both use the latest page
of chat history (up to 200 messages), including web chat, not just Discord.

## Files

Attach up to ten files per message, each up to 100 MiB, subject to Discord's
own limits. The bot needs a [workspace](/concepts/workspaces) to receive them.
If a download link expires, send a new message with the files attached.
Files the bot sends in response can appear as Discord attachments up to
10 MiB each. Download larger files in the web chat. The Library and live
screen remain in the web app.

## Transcript and delivery

Your original chat message enters the linked bot's
[continuous chat](/concepts/chats), marked **Sent from Discord** under it. The answer appears in that transcript and
returns to the originating Discord channel or direct message as a reply to
your message. While the bot works, the channel shows Crumble as typing.
You can send follow-ups without waiting for the answer.

Only the answer associated with that Discord request returns to Discord.
Messages sent in the web app, automations, and unrelated background activity
aren't mirrored. A reply in a shared Discord channel is visible to everyone
who can read that channel.

Incoming text is limited
to 32,000 characters. Long answers are split into multiple Discord messages.
Outgoing text doesn't trigger Discord mentions.

Retryable submission and delivery failures retry while the gateway is enabled
and the owner and destination remain authorized. Retries back off from 5 seconds
to 15 minutes and respect longer platform retry delays. Retries stop after
10 failures or 24 hours from receipt. Permanent delivery errors and failed bot
executions require a new message.

Disabling the gateway or changing its owner or destination access pauses
pending deliveries. Restoring access resumes deliveries within the 24-hour
window. Failed connection attempts and invalidated sessions back off from
60 seconds to 15 minutes. The backoff resets after five minutes continuously connected.
Connection diagnostics alone don't restart a live Discord client; Discord
handles transient reconnects.

Crumble persists incoming message receipts and outgoing delivery progress.
Replayed events reuse their recorded request, and retries keep the original
recipient and destination. Duplicate receipts are removed after 30 days during
hourly cleanup. A replay after cleanup can submit again.

When a receipt finishes, Crumble clears its stored gateway input and answer.
The original message and answer remain in the bot transcript. An hourly cleanup
removes expired receipt and reply records.

This isn't an exactly-once delivery guarantee: a connection failure can leave
uncertainty about whether Discord accepted a message before Crumble recorded
it. Discord also doesn't guarantee delivery of every event while a connection
is unavailable.

If answers stop arriving, check the connection status and error in settings,
then check the token, Message Content Intent, owner ID, channel IDs, and
channel permissions. After replacing or resetting the token, save the new
token in Crumble.
