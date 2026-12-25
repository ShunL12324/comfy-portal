import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { View } from '@/components/ui/view';
import { Copy, Row, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { ShimmerText } from '@/components/self-ui/shimmer-text';
import { LiveDot } from '@/components/ui/design-system/live-dot';
import { Collapsible, DisclosureChevron } from '@/components/ui/design-system/collapsible';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import {
  getToolName,
  isToolUIPart,
  type DynamicToolUIPart,
  type FileUIPart,
  type ToolUIPart,
  type UIMessage,
} from 'ai';
import { AlertCircle, Check, Minimize2, SquareTerminal } from '@/constants/icons';
import { describeBash, isBashPart } from '@/features/ai-assistant/turn-activity';
import type { Checkpoint } from '@/features/ai-assistant/compaction';
import { MotiView } from 'moti';
import { ReduceMotion } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import React, { useContext, useMemo, useState } from 'react';
import { showToast } from '@/utils/toast';
import { EnrichedMarkdownText } from 'react-native-enriched-markdown';
import { useMarkdownStyle } from '@/components/ui/design-system/use-markdown-style';
import { tidyMarkdown } from '@/features/ai-assistant/markdown';
import { spoken } from '@/utils/spoken';
import { StreamdownText } from 'react-native-streamdown';
import { SentAttachments } from './attachment-tiles';
import { KeyNeededCard } from '@/features/keys/components/key-needed-card';
import { PortalChoice } from './portal-choice';
import { isCard } from '@/features/agent/tools/sections';
import { WorkflowAction, WorkflowActionContext, WorkflowRead } from './workflow-action';
import { keysNeeded } from '@/features/keys/utils/key-needed';

interface ChatMessageBubbleProps {
  message: UIMessage;
  /** Messages already present when opening the chat start fully visible. */
  entering?: boolean;
  /** This message is still arriving: its last text part renders through the streaming parser. */
  streaming?: boolean;
  renderFooter?: React.ReactNode;
}

/**
 * Prices are written with dollars ("$0.34/h … $0.39/h"); as LaTeX delimiters
 * they would turn the text between two of them into a formula.
 */
const MD4C_FLAGS = { latexMath: false } as const;

async function openLink({ url }: { url: string }) {
  try {
    const target = new URL(url);
    if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password)
      throw new Error('Not a website');
    const { openBrowserAsync } = await import('expo-web-browser');
    await openBrowserAsync(target.href);
  } catch {
    showToast.info('Couldn’t open this link');
  }
}

/**
 * Memoised on the message object: while one message streams, the SDK keeps
 * the others' identities, so only the growing bubble re-renders.
 */
export const ChatMessageBubble = React.memo(ChatMessageBubbleView);
const VISIBLE = { opacity: 1 };

function ChatMessageBubbleView({ message, entering = true, streaming = false, renderFooter }: ChatMessageBubbleProps) {
  const isUser = message.role === 'user';
  const c = useDesign();
  const reduced = useMotionReduced();
  // Moti reads from on mount. A settings change and each streamed chunk keep the original starting point.
  const [from] = useState(() => ({ opacity: !entering || reduced ? 1 : 0 }));
  const transition = useMemo(
    () => ({
      type: 'timing' as const,
      duration: reduced ? 0 : t.motion.fast,
      reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
    }),
    [reduced],
  );
  const markdownStyle = useMarkdownStyle();
  const lastText = message.parts.findLastIndex((part) => part.type === 'text');
  // What you attached stands above what you wrote.
  const files = isUser ? message.parts.filter((part): part is FileUIPart => part.type === 'file') : [];

  return (
    <MotiView
      testID={`chat-message-${message.id}`}
      from={from}
      animate={VISIBLE}
      transition={transition}
      style={{ width: '100%', alignItems: isUser ? 'flex-end' : 'flex-start' }}
    >
      <View
        style={{
          width: isUser ? undefined : '100%',
          maxWidth: isUser ? '88%' : '100%',
          minWidth: 0,
          gap: t.layout.related,
        }}
      >
        {files.length > 0 && <SentAttachments files={files} />}
        {groupParts(message.parts).map((entry) => {
          if (Array.isArray(entry))
            return (
              <React.Fragment key={entry[0].index}>
                <BashRun calls={entry.map((call) => call.part)} />
                {entry.map(({ part }) =>
                  part.state === 'input-available' ? (
                    <PortalChoice key={part.toolCallId} call={part.toolCallId} />
                  ) : null,
                )}
                <KeysNeeded messageId={message.id} calls={entry.map((call) => call.part)} />
              </React.Fragment>
            );
          const { part, index } = entry;
          if (part.type === 'text') {
            if (!part.text) return null;
            if (isUser)
              return (
                <View
                  key={index}
                  style={{
                    backgroundColor: c.well,
                    borderRadius: t.radius.large,
                    // The corner nearest the edge you write from stays tight, like a speech tail.
                    borderBottomRightRadius: t.radius.small,
                    paddingHorizontal: t.layout.rowX,
                    paddingVertical: t.layout.rowY,
                  }}
                >
                  <Copy size="prose">{part.text}</Copy>
                </View>
              );
            // Only the text still arriving needs incomplete-Markdown repair
            // (on a worklet thread); finished text renders straight to native.
            return streaming && index === lastText ? (
              <StreamdownText
                key={index}
                markdown={tidyMarkdown(part.text)}
                flavor="github"
                md4cFlags={MD4C_FLAGS}
                markdownStyle={markdownStyle}
                containerStyle={{ width: '100%' }}
                onLinkPress={openLink}
                selectable
              />
            ) : (
              <EnrichedMarkdownText
                key={index}
                markdown={tidyMarkdown(part.text)}
                flavor="github"
                md4cFlags={MD4C_FLAGS}
                markdownStyle={markdownStyle}
                containerStyle={{ width: '100%' }}
                onLinkPress={openLink}
                selectable
              />
            );
          }
          if (isToolUIPart(part)) return <ToolPartCard key={index} part={part} />;
          return null;
        })}
        {renderFooter}
      </View>
    </MotiView>
  );
}

type ToolPart = ToolUIPart | DynamicToolUIPart;

/** A command that couldn't run without a key: the app's card to add it, under the run (features/keys). */
function KeysNeeded({ messageId, calls }: { messageId: string; calls: ToolPart[] }) {
  const cards = calls.flatMap((part) => {
    const output =
      part.state === 'output-available' && typeof part.output === 'string'
        ? part.output
        : part.state === 'output-error'
          ? part.errorText
          : '';
    return output
      ? keysNeeded(output).map((id) => ({ id, key: JSON.stringify([messageId, part.toolCallId, id]) }))
      : [];
  });
  return cards.map((card) => <KeyNeededCard key={card.key} id={card.id} cardKey={card.key} />);
}
type Entry = { part: UIMessage['parts'][number]; index: number };
type BashEntry = { part: ToolPart; index: number };

/**
 * Consecutive bash calls become one run, so a chain of commands reads as one
 * line that keeps updating. Step markers and empty text between calls don't
 * break a run; anything the model actually says does.
 */
function groupParts(parts: UIMessage['parts']): (Entry | BashEntry[])[] {
  const out: (Entry | BashEntry[])[] = [];
  let run: BashEntry[] | null = null;
  parts.forEach((part, index) => {
    if (isBashPart(part)) {
      if (!run) out.push((run = []));
      run.push({ part, index });
    } else if (part.type === 'step-start' || (part.type === 'text' && !part.text.trim())) {
      // Invisible: neither ends a run nor renders.
    } else {
      run = null;
      out.push({ part, index });
    }
  });
  return out;
}

/**
 * A run of shell commands, collapsed to the latest command's one-line
 * description (shimmering while it runs). Tapping lists every command with
 * its output.
 */
function BashRun({ calls }: { calls: ToolPart[] }) {
  const c = useDesign();
  const [open, setOpen] = useState(false);
  const latest = calls[calls.length - 1];
  const { summary } = describeBash(latest);
  const running = latest.state === 'input-streaming' || latest.state === 'input-available';
  const failed =
    latest.state === 'output-error' ||
    (latest.state === 'output-available' &&
      typeof latest.output === 'string' &&
      /^exit (?!0\b)\d+/.test(latest.output));
  return (
    <View style={{ width: '100%' }}>
      {/* The whole line is the toggle, 44 high: the summary's text and icons keep their size. */}
      <PressSurface
        feedback="row"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={spoken(summary, failed && 'Failed', calls.length > 1 && `${calls.length} commands`)}
        onPress={() => setOpen((value) => !value)}
        style={{ justifyContent: 'center', minHeight: t.height.touch }}
      >
        <View
          aria-hidden
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.label }}
        >
          {running ? (
            <View style={{ width: t.icon.small, alignItems: 'center' }}>
              <LiveDot size={t.layout.status} />
            </View>
          ) : (
            <StateIcon
              icon={failed ? AlertCircle : SquareTerminal}
              size={t.icon.small}
              color={failed ? c.danger : c.muted}
            />
          )}
          <ShimmerText text={summary} active={running} style={failed ? { color: c.danger } : undefined} />
          {calls.length > 1 && (
            <View
              style={{
                backgroundColor: c.well,
                borderRadius: t.radius.small,
                paddingHorizontal: t.layout.badgeX,
              }}
            >
              <Copy size="metadata" muted mono>
                {calls.length}
              </Copy>
            </View>
          )}
          <DisclosureChevron open={open} />
        </View>
      </PressSurface>
      <Collapsible open={open}>
        <View
          style={{
            backgroundColor: c.well,
            borderRadius: t.radius.panel,
            paddingHorizontal: t.layout.rowX,
            paddingVertical: t.layout.rowY,
            gap: t.layout.related,
          }}
        >
          {calls.map((part) => {
            const { command, summary: line } = describeBash(part);
            return (
              <View key={part.toolCallId} style={{ gap: t.layout.label }}>
                {calls.length > 1 && (
                  <Copy size="metadata" style={{ fontWeight: '500' }}>
                    {line}
                  </Copy>
                )}
                <Copy size="metadata" mono selectable>
                  $ {command}
                </Copy>
                {part.state === 'output-available' && typeof part.output === 'string' && (
                  <Copy size="metadata" muted mono selectable>
                    {part.output}
                  </Copy>
                )}
                {part.state === 'output-error' && (
                  <Copy size="metadata" style={{ color: c.danger }}>
                    {part.errorText}
                  </Copy>
                )}
              </View>
            );
          })}
        </View>
      </Collapsible>
    </View>
  );
}

const thousands = (tokens: number) => (tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens));

/**
 * Where the model's view of the conversation now starts: everything above is
 * folded into a summary, which a tap shows. The messages themselves stay.
 */
export function CompactionNotice({ checkpoint }: { checkpoint: Checkpoint }) {
  const c = useDesign();
  const markdownStyle = useMarkdownStyle();
  const [open, setOpen] = useState(false);
  const label = `Context compacted · ${thousands(checkpoint.tokensBefore)} → ${thousands(checkpoint.tokensAfter)} tokens`;
  return (
    <View style={{ width: '100%' }}>
      <PressSurface
        feedback="row"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label}. ${open ? 'Hide' : 'Show'} the summary`}
        onPress={() => setOpen((value) => !value)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.label, minHeight: t.height.touch }}
      >
        <Minimize2 size={t.icon.micro} strokeWidth={iconStroke(t.icon.micro)} color={c.muted} />
        <Copy size="metadata" muted style={{ flexShrink: 1 }}>
          {label}
        </Copy>
        <DisclosureChevron open={open} />
      </PressSurface>
      <Collapsible open={open}>
        <View
          style={{
            backgroundColor: c.well,
            borderRadius: t.radius.panel,
            paddingHorizontal: t.layout.rowX,
            paddingVertical: t.layout.rowY,
          }}
        >
          <EnrichedMarkdownText
            markdown={tidyMarkdown(checkpoint.summary)}
            flavor="github"
            md4cFlags={MD4C_FLAGS}
            markdownStyle={markdownStyle}
            containerStyle={{ width: '100%' }}
            onLinkPress={openLink}
            selectable
          />
        </View>
      </Collapsible>
    </View>
  );
}

/** Human-readable labels for the workflow assistant's tools. */
const TOOL_LABELS: Record<string, string> = {
  portal_directory: 'Look up saved items',
  read_workflow: 'Reading workflow',
  choose_node: 'Choose a node',
  update_node_input: 'Parameter change',
  batch_update_nodes: 'Parameter changes',
  run_workflow: 'Generate',
  undo: 'Undoing',
};

/**
 * One tool invocation, rendered per lifecycle state.
 *
 * Replaces the old "Applied Changes" summary, which was built by re-parsing
 * tool arguments after the fact and could never show a before value.
 */
const PortalLinks = React.lazy(() => import('./portal-links'));
function ToolPartCard({ part }: { part: ToolPart }) {
  // Our agent only registers static tools, but the type guard also admits
  // dynamic ones, which carry their name on a different field.
  const name = part.type === 'dynamic-tool' ? part.toolName : getToolName(part);
  const label = TOOL_LABELS[name] ?? name;

  const actions = useContext(WorkflowActionContext);
  const pending = part.state === 'input-streaming' || part.state === 'input-available';
  const output = part.state === 'output-available' && typeof part.output === 'string' ? part.output : undefined;
  const failed =
    part.state === 'output-error' || output?.startsWith('Error:') || output?.startsWith('The workflow changed');
  const read = name === 'read_workflow' && output && !failed;
  const success =
    /^(Applied |Changes undone\.|Generation requested\.|Updated \[Node |Workflow generation started\.|Undone:)/.test(
      output ?? '',
    );
  const reviewable =
    name === 'choose_node' || name === 'update_node_input' || name === 'batch_update_nodes' || name === 'run_workflow';
  const c = useDesign();

  if (name === 'portal_directory' && part.state === 'output-available') {
    if (isCard(part.output))
      return (
        <React.Suspense fallback={null}>
          <PortalLinks card={part.output} />
        </React.Suspense>
      );
    return <Copy muted>This library is unavailable.</Copy>;
  }
  // Tool output is also sent to the model. Do not show its follow-up
  // instructions, or offer an earlier Undo for a cancelled, reused call ID.
  if ((reviewable || name === 'undo') && output?.startsWith('The user cancelled.')) {
    return (
      <Copy muted size="label">
        Cancelled
      </Copy>
    );
  }
  if (name === 'undo' && output?.startsWith('Changes undone.')) {
    return (
      <Copy muted size="label">
        Changes undone
      </Copy>
    );
  }
  if (read && output) return <WorkflowRead output={output} />;
  if (actions && reviewable && !failed) {
    let status = output;
    const summary = output?.startsWith('Applied ')
      ? 'Applied changes'
      : output?.startsWith('Generation requested.')
        ? output
        : undefined;
    if (summary) status = undefined;
    if (name === 'choose_node' && output?.startsWith('{')) status = 'Node selected';
    return (
      <>
        <WorkflowAction actions={actions} callId={part.toolCallId} summary={summary} />
        {status && (
          <Copy size="label" muted>
            {status}
          </Copy>
        )}
      </>
    );
  }
  return (
    <View
      style={{
        width: '100%',
        minWidth: 0,
        backgroundColor: c.well,
        borderRadius: t.radius.panel,
        paddingHorizontal: t.layout.rowX,
        paddingVertical: t.layout.rowY,
        borderWidth: 1,
        borderColor: failed ? c.danger : c.line,
        gap: t.layout.label,
      }}
    >
      <Row style={{ gap: t.layout.related }}>
        {pending && !reviewable ? (
          <RotatingSpinner size="sm" />
        ) : (
          !pending &&
          (success || failed) && (
            <StateIcon icon={failed ? AlertCircle : Check} size={t.icon.small} color={failed ? c.danger : c.muted} />
          )
        )}
        <Copy
          size="label"
          muted={!failed}
          style={{ flex: 1, fontWeight: '500', ...(failed ? { color: c.danger } : {}) }}
        >
          {label}
        </Copy>
      </Row>

      {part.state === 'output-error' && (
        <Copy size="metadata" style={{ color: c.danger }}>
          {part.errorText}
        </Copy>
      )}

      {!read && output && (
        <Copy size="metadata" muted numberOfLines={6}>
          {output}
        </Copy>
      )}
    </View>
  );
}
