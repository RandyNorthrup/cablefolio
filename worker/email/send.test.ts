// SPDX-FileCopyrightText: 2026 Randy Northrup and the Cablefolio contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { senderOf, sendMail, sendToEach } from './send.ts';

/** A stand-in for the EMAIL binding that records what it was handed. */
function fakeSender(outcome: 'sent' | 'refused') {
  const calls: EmailMessageBuilder[] = [];
  const sender: SendEmail = {
    send: async (message: EmailMessage | EmailMessageBuilder) => {
      if (outcome === 'refused') {
        const error = new Error('The sender is not verified');
        Object.assign(error, { code: 'SENDER_NOT_VERIFIED' });
        throw error;
      }
      calls.push(message as EmailMessageBuilder);
      return await Promise.resolve({ messageId: 'id-1' });
    },
  };
  return { sender, calls };
}

const from = 'Northwind Docs <no-reply@example.com>';

describe('senderOf', () => {
  it('splits a display name from the address and leaves a bare address alone', () => {
    expect(senderOf(from)).toEqual({ name: 'Northwind Docs', email: 'no-reply@example.com' });
    expect(senderOf('no-reply@example.com')).toBe('no-reply@example.com');
    expect(senderOf(' <no-reply@example.com> ')).toBe('no-reply@example.com');
  });
});

describe('sendMail', () => {
  it('hands the message to the binding with the configured sender', async () => {
    const { sender, calls } = fakeSender('sent');
    await sendMail(
      { sender, from },
      { to: 'bob@example.com', subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
    );
    expect(calls).toEqual([
      {
        from: { name: 'Northwind Docs', email: 'no-reply@example.com' },
        to: 'bob@example.com',
        subject: 'Hi',
        text: 'Body',
        html: '<p>Body</p>',
      },
    ]);
  });

  it('passes extra headers through, and sends none when a message has none', async () => {
    const { sender, calls } = fakeSender('sent');
    const headers = { 'List-Unsubscribe': '<https://app.example/u>' };
    await sendMail(
      { sender, from },
      { to: 'a@example.com', subject: 'S', text: 'T', html: '<p>T</p>', headers },
    );
    await sendMail(
      { sender, from },
      { to: 'b@example.com', subject: 'S', text: 'T', html: '<p>T</p>' },
    );
    expect(calls[0]?.headers).toEqual(headers);
    expect(calls[1]).not.toHaveProperty('headers');
  });

  it("lets the binding's refusal through as a thrown error", async () => {
    const { sender } = fakeSender('refused');
    await expect(
      sendMail(
        { sender, from },
        { to: 'bob@example.com', subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
      ),
    ).rejects.toThrow('The sender is not verified');
  });
});

describe('sendToEach', () => {
  it('sends each their own, and counts the ones that went past one that was refused', async () => {
    const { sender, calls } = fakeSender('sent');
    const picky: SendEmail = {
      send: async (message: EmailMessage | EmailMessageBuilder) => {
        if (message.to === 'bad@example.com') {
          throw new Error('No such mailbox');
        }
        return await sender.send(message as EmailMessageBuilder);
      },
    };
    const sent = await sendToEach(
      { sender: picky, from },
      ['ana@example.com', 'bad@example.com', 'bob@example.com'],
      (to) => ({ to, subject: 'Hi', text: `Hello ${to}`, html: '<p>Hello</p>' }),
      'note not sent',
    );
    expect(sent).toBe(2);
    expect(calls.map((mail) => mail.text)).toEqual([
      'Hello ana@example.com',
      'Hello bob@example.com',
    ]);
  });
});
