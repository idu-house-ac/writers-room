// What arrives in the mailboxes of the people in the tests: Mailpit takes every email of the app and sends none on.
import { expect } from '@playwright/test';

export const mailbox = process.env.E2E_MAIL ?? 'http://localhost:8025';

const ask = async <T>(path: string) => {
  const response = await fetch(`${mailbox}/api/v1${path}`);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return (await response.json()) as T;
};

/** Waits for an email to this address and returns the link in it. */
export async function linkFor(address: string, kind: 'invite' | 'reset-password' | 'confirm-email'): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = await ask<{ messages: { ID: string }[] }>(`/search?query=${encodeURIComponent(`to:"${address}"`)}`);
        // The newest one comes first.
        for (const { ID } of messages) {
          const { Text } = await ask<{ Text: string }>(`/message/${ID}`);
          link = Text.match(new RegExp(`https?://\\S+/${kind}/[\\w-]+`))?.[0];
          if (link) return true;
        }
        return false;
      },
      { message: `an email to ${address} with a link for "${kind}"` },
    )
    .toBe(true);
  return link!;
}
