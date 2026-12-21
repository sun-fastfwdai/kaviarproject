import "server-only";
import { localInfraEnabled } from "../localInfra";
import { localFetchThread, localListHistory, localListThreadIdsSince, localSend, localWatch } from "./localGmail";
import { postGmail, type SendGmailArgs, type SendGmailResult } from "./mime";
import { fetchGmailThread, listGmailHistory, listGmailThreadIdsSince, watchGmailMailbox, type GmailLetter } from "./read";

export type GmailPort = {
  send(args: SendGmailArgs): Promise<SendGmailResult>;
  fetchThread(accessToken: string, threadId: string): Promise<GmailLetter[]>;
  listThreadIdsSince(accessToken: string, since: Date): Promise<string[]>;
  listHistory(accessToken: string, startHistoryId: string): Promise<{ threadIds: string[]; historyId: string }>;
  watch(accessToken: string, topicName: string): Promise<{ historyId: string; expirationMs: number }>;
};

const realGmailPort: GmailPort = {
  send: postGmail,
  fetchThread: fetchGmailThread,
  listThreadIdsSince: listGmailThreadIdsSince,
  listHistory: listGmailHistory,
  watch: watchGmailMailbox,
};

const localGmailPort: GmailPort = {
  send: localSend,
  fetchThread: localFetchThread,
  listThreadIdsSince: localListThreadIdsSince,
  listHistory: localListHistory,
  watch: localWatch,
};

/** Real Gmail, unless local infra is on. Chosen at call time so tests can flip the flag. */
export function gmailPort(): GmailPort {
  return localInfraEnabled() ? localGmailPort : realGmailPort;
}
