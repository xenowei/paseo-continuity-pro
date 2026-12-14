import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createLeanHostClient } from "@getpaseo/client/node/lean";

export interface NativeSwitchRequest {
  agentId: string;
  currentProvider: string;
  provider: string;
  model: string;
  modeId?: string;
  thinkingOptionId?: string;
  prompt: string;
  resumeOnSameProvider: boolean;
}

export type NativeSwitch = (request: NativeSwitchRequest) => Promise<void>;

/** Normalize wildcard bind addresses in paseo.pid to loopback endpoints for local connections. */
export function normalizeLocalListen(listen: string): string {
  const trimmed = listen.trim();
  const ipv4Wildcard = trimmed.match(/^0\.0\.0\.0:(\d+)$/);
  if (ipv4Wildcard) return `127.0.0.1:${ipv4Wildcard[1]}`;
  const ipv6Wildcard = trimmed.match(/^\[::\]:(\d+)$/);
  if (ipv6Wildcard) return `[::1]:${ipv6Wildcard[1]}`;
  return trimmed;
}

/** The plugin facade does not expose the native provider-switch RPC in Paseo 0.21.0+. */
export const switchInPlace: NativeSwitch = async (request) => {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const { listen } = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8")) as { listen?: string };
  if (!listen?.trim()) throw new Error("The local Paseo daemon has no published endpoint.");
  const client = createLeanHostClient(normalizeLocalListen(listen), {
    clientId: `continuity-pro-${randomUUID()}`,
    clientType: "cli",
    connectTimeoutMs: 5_000,
    localCredential: async () => {
      const credential = await readFile(join(home, "local-credential"), "utf8").catch(() => "");
      return credential.trim() || undefined;
    },
    password: process.env.PASEO_PASSWORD,
  });
  try {
    await client.connect();
    const { agentId, currentProvider, provider, model, modeId, thinkingOptionId, prompt } = request;
    if (currentProvider !== provider) {
      await client.switchAgentProvider(agentId, { provider, model, modeId, thinkingOptionId, text: prompt });
      return;
    }

    await client.setAgentModel(agentId, model, { expectedProvider: provider });
    if (modeId) await client.setAgentMode(agentId, modeId, { expectedProvider: provider });
    if (thinkingOptionId) {
      await client.setAgentThinkingOption(agentId, thinkingOptionId, { expectedProvider: provider });
    }
    if (request.resumeOnSameProvider) {
      await client.sendAgentMessage(agentId, prompt, { activeTurnBehavior: "queue" });
    }
  } finally {
    await client.close();
  }
};
