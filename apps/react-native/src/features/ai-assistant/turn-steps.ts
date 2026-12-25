import type { ModelMessage } from 'ai';

/**
 * What the chat contributes to every turn of its agent. Hosts pass it on to
 * their ToolLoopAgent (`prepareStep: hooks.prepareStep`); the SDK takes no
 * per-call prepareStep, so the chat can't add it on its own.
 */
export interface ChatTurnHooks {
  prepareStep: ChatPrepareStep;
}

/**
 * A prepareStep that reads only what every agent's has, so it fits any
 * ToolLoopAgent whatever its tools; it may change the step's messages.
 */
export type ChatPrepareStep = (options: StepInput) => StepMessages | undefined | PromiseLike<StepMessages | undefined>;
type StepInput = {
  stepNumber: number;
  messages: ModelMessage[];
  /** The turn's finished steps, for their reported token use. */
  steps?: readonly { usage: { inputTokens?: number; outputTokens?: number } }[];
};
type StepMessages = { messages: ModelMessage[] };

/**
 * Run each step on the messages the one before left. The SDK carries returned
 * messages on to the later steps of the turn, so nothing is returned (and the
 * prompt stays as it was) when none of them changed anything.
 */
export function chainSteps(...steps: ChatPrepareStep[]): ChatPrepareStep {
  return async ({ stepNumber, messages: initial, steps: done }) => {
    let messages = initial;
    for (const step of steps) {
      const result = await step({ stepNumber, messages, steps: done });
      if (result) messages = result.messages;
    }
    return messages === initial ? undefined : { messages };
  };
}
