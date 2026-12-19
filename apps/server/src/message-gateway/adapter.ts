import type { ConnectionStatus } from "../shared/domain";

export type GatewayAttachment = {
  name: string;
  mimeType: string;
  size: number;
  url: string;
};

export type GatewayUpload = { name: string; bytes: Uint8Array };

export type GatewayMessage = {
  id: string;
  channelId: string;
  senderId: string;
  text: string;
  routingText?: string;
  isDirectMessage: boolean;
  replyTo?: string;
  hasAttachments?: boolean;
  attachments?: Array<GatewayAttachment>;
};

export type GatewayConnection = {
  send(input: {
    channelId: string;
    replyTo?: string;
    text: string;
    nonce: string;
    file?: GatewayUpload;
  }): Promise<string>;
  typing?: (channelId: string) => Promise<void>;
  close(): Promise<void>;
};

export type ChatAdapter = {
  id: string;
  label: string;
  secretKey: string;
  singleBot?: boolean;
  maxMessageLength: number;
  typingRenewalMs: number;
  attachments?: {
    maxUploadBytes: number;
    download(
      attachment: GatewayAttachment,
      signal: AbortSignal,
    ): Promise<ReadableStream<Uint8Array>>;
  };
  connect(host: {
    token: string;
    onMessage(message: GatewayMessage): Promise<void>;
    onInvalidated(): void;
    onStatus(status: ConnectionStatus): void;
  }): Promise<GatewayConnection>;
};

export class GatewayTransportError extends Error {
  constructor(
    message: string,
    readonly details: {
      permanent: boolean;
      retryAfterMs?: number;
      rateLimit?: {
        scope: "adapter" | "channel";
      };
    },
  ) {
    super(message);
    this.name = "GatewayTransportError";
  }
}
