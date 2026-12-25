import type { ModelMessage, UIMessage } from 'ai';
import type { ChatPrepareStep } from './turn-steps';

/**
 * Messages the user wrote while the agent worked (`steer` mode), as they went
 * in together before one step of the turn.
 */
export interface SteerDelivery {
  step: number;
  /** The inbox ids, the first of which names the message in the transcript. */
  ids: string[];
  text: string;
}

/**
 * Before a step: the notes waiting in the inbox, appended to what the model
 * sees as one plain user message. The SDK carries the returned messages on to
 * the later steps of the turn. Before the first step that is right after the
 * user's own message; after that, right after the last step's tool results.
 */
export function createSteeringStep(
  /** Takes the waiting notes as one delivery for this step, if there are any. */
  deliver: (step: number) => SteerDelivery | undefined,
): ChatPrepareStep {
  return ({ stepNumber, messages }) => {
    const delivery = deliver(stepNumber);
    if (!delivery) return undefined;
    const note: ModelMessage = { role: 'user', content: [{ type: 'text', text: delivery.text }] };
    return { messages: [...messages, note] };
  };
}

/** The transcript id of a delivered steer's message. */
export const steerMessageId = (delivery: SteerDelivery) => `steer-${delivery.ids[0]}`;

const steerMessage = (delivery: SteerDelivery): UIMessage => ({
  id: steerMessageId(delivery),
  role: 'user',
  parts: [{ type: 'text', text: delivery.text }],
});

/**
 * Split the turn's assistant message where steers went in, so the transcript,
 * and what later turns replay to the model, reads in the order the model saw
 * it: steps, the user's note, the steps after. Step k begins at the message's
 * k-th `step-start`; a step that hasn't streamed yet puts the note at the end.
 * The first part keeps the message's id, so its bubble is never remounted.
 */
export function splitAtSteers(message: UIMessage, deliveries: SteerDelivery[]): UIMessage[] {
  if (!deliveries.length) return [message];
  const starts = message.parts.flatMap((part, index) => (part.type === 'step-start' ? [index] : []));
  const out: UIMessage[] = [];
  let from = 0;
  deliveries.forEach((delivery, index) => {
    const cut = Math.max(from, starts[delivery.step] ?? message.parts.length);
    out.push({ ...message, id: index ? `${message.id}-${index}` : message.id, parts: message.parts.slice(from, cut) });
    out.push(steerMessage(delivery));
    from = cut;
  });
  out.push({ ...message, id: `${message.id}-${deliveries.length}`, parts: message.parts.slice(from) });
  // A segment with nothing but step markers (a note before the first step) shows nothing.
  return out.filter((item) => item.role !== 'assistant' || item.parts.some((part) => part.type !== 'step-start'));
}

/**
 * The transcript with this turn's assistant message (the last one) split at
 * its steers. A turn stopped before any reply arrived still keeps them.
 */
export function splitTurn(messages: UIMessage[], deliveries: SteerDelivery[]): UIMessage[] {
  if (!deliveries.length) return messages;
  const last = messages[messages.length - 1];
  if (last?.role !== 'assistant') return [...messages, ...deliveries.map(steerMessage)];
  return [...messages.slice(0, -1), ...splitAtSteers(last, deliveries)];
}
