import { useRef, useState, type JSX } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Send, Sparkles } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { messageVariants } from '@/components/common/motion';
import { agentService } from '../agent.service';
import {
  AGENT_QUESTION_MAX_CHARS,
  type AgentAbstentionReason,
  type AgentAnswer,
  type AgentTokenUsage,
} from '../types';
import { HttpApiError } from '@/services/http-client.service';

const ABSTENTION_COPY: Record<AgentAbstentionReason, string> = {
  NO_KNOWLEDGE: 'No indexed passage matched this question.',
  LOW_RELEVANCE: 'The best matching passage scored below the relevance floor.',
  INSUFFICIENT_EVIDENCE: 'Too few usable passages were retrieved to answer safely.',
  MODEL_DECLINED: 'The model judged the retrieved passages insufficient for an answer.',
  UNCITED_ANSWER: 'The model answered without citing any retrieved passage, so the answer was refused.',
};

const ABSTENTION_LABELS: Record<AgentAbstentionReason, string> = {
  NO_KNOWLEDGE: 'No knowledge',
  LOW_RELEVANCE: 'Low relevance',
  INSUFFICIENT_EVIDENCE: 'Insufficient evidence',
  MODEL_DECLINED: 'Model declined',
  UNCITED_ANSWER: 'Uncited answer',
};

interface PlaygroundEntry {
  readonly id: string;
  readonly question: string;
  readonly answer: AgentAnswer | null;
  readonly error: string | null;
}

function tokenSummary(usage: AgentTokenUsage | null): string | null {
  if (usage === null) return null;
  const parts: string[] = [];
  if (usage.inputTokens !== null) parts.push(`${usage.inputTokens} in`);
  if (usage.outputTokens !== null) parts.push(`${usage.outputTokens} out`);
  return parts.length > 0 ? `${parts.join(' / ')} tokens` : null;
}

function answerMeta(answer: AgentAnswer): string {
  const parts = [
    answer.model !== null ? `Model ${answer.model}` : 'No model call',
    `${answer.passagesRetrieved} ${answer.passagesRetrieved === 1 ? 'passage' : 'passages'} retrieved`,
    answer.topScore !== null ? `Top score ${answer.topScore.toFixed(2)}` : null,
    tokenSummary(answer.tokenUsage),
  ];
  return parts.filter((part): part is string => part !== null).join(' · ');
}

function askErrorMessage(error: unknown): string {
  if (error instanceof HttpApiError) {
    // These server messages are composed for the caller (no internals).
    if (error.status === 503) return error.message;
    if (error.status === 429) return 'Too many AI questions in a short time. Wait a moment, then try again.';
    if (error.status === 403) return 'Your role cannot run AI test questions in this workspace.';
  }
  return 'The AI request failed. Please try again.';
}

function AnswerBlock({ answer }: { readonly answer: AgentAnswer }): JSX.Element {
  if (answer.status === 'ANSWERED') {
    return (
      <div className="space-y-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">AI answer (test)</p>
        <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{answer.answer}</p>
        {answer.citations.length > 0 ? (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Sources used</p>
            <ul className="space-y-0.5 text-xs">
              {answer.citations.map((citation) => (
                <li key={citation.chunkId} className="flex flex-wrap items-baseline gap-1.5">
                  <Badge tone="brand" appearance="outline">
                    {citation.sourceType === 'KB_ARTICLE' ? 'Article' : 'Document'}
                  </Badge>
                  <span className="text-foreground">
                    {citation.title ?? `Source unavailable (#${citation.sourceId.slice(-6)})`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="text-[11px] text-muted">{answerMeta(answer)}</p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Alert tone="warning" title={`The assistant abstained: ${ABSTENTION_LABELS[answer.abstentionReason]}`}>
        {ABSTENTION_COPY[answer.abstentionReason]} The abstention reason is reported by the server;
        the assistant never answers without supporting knowledge.
      </Alert>
      <p className="text-[11px] text-muted">{answerMeta(answer)}</p>
    </div>
  );
}

export interface AgentPlaygroundProps {
  readonly workspaceId: string;
  /** `agent.ask` — owner/admin/agent. Each ask may invoke the AI provider. */
  readonly canAsk: boolean;
}

/**
 * AI test playground (`POST …/agent/ask`).
 *
 * Every request is a knowledge-only ask: no `conversationId` is sent, so no
 * message is written, no ticket is touched and no escalation rule is evaluated.
 * That is what makes it a test surface rather than a customer interaction, and
 * the panel says so.
 *
 * The server grounds the answer in workspace knowledge and may ABSTAIN; both
 * outcomes are rendered as returned, including the measured signals (passage
 * count, top score, provider-reported token usage). Hidden prompts, provider
 * credentials and internal reasoning are never displayed.
 *
 * Motion: appended entries rise and fade with the shared `messageVariants`
 * preset. `useReducedMotion` drops the transform entirely, and the transcript is
 * fully readable with animation disabled.
 */
export function AgentPlayground({ workspaceId, canAsk }: AgentPlaygroundProps): JSX.Element {
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState<readonly PlaygroundEntry[]>([]);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entryCounter = useRef(0);
  const reduced = useReducedMotion() === true;

  if (!canAsk) {
    return (
      <Card>
        <CardHeader>
          <div>
            <CardTitle>AI playground</CardTitle>
            <CardDescription>Test the assistant against this workspace's knowledge.</CardDescription>
          </div>
        </CardHeader>
        <CardBody>
          <Alert tone="info" title="Test access required">
            Running AI test questions requires the agent permission (`agent.ask`), which is granted to
            owners, admins and agents. Viewers cannot run test questions because each one may invoke a
            paid AI provider call.
          </Alert>
        </CardBody>
      </Card>
    );
  }

  async function submit(): Promise<void> {
    if (isAsking) return;
    const trimmed = question.trim();
    if (trimmed.length === 0) {
      setError('Write a question before asking the assistant.');
      return;
    }
    if (trimmed.length > AGENT_QUESTION_MAX_CHARS) {
      setError(`Questions are limited to ${AGENT_QUESTION_MAX_CHARS} characters.`);
      return;
    }

    setIsAsking(true);
    setError(null);
    try {
      const answer = await agentService.ask(workspaceId, trimmed);
      entryCounter.current += 1;
      setEntries((current) => [
        ...current,
        { id: `entry-${entryCounter.current}`, question: trimmed, answer, error: null },
      ]);
      setQuestion('');
    } catch (caught) {
      setError(askErrorMessage(caught));
    } finally {
      setIsAsking(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>AI playground</CardTitle>
          <CardDescription>
            Test questions run against this workspace's knowledge. Answers are not saved to any ticket
            or conversation.
          </CardDescription>
        </div>
        {entries.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={isAsking}
            onClick={() => {
              setEntries([]);
              setError(null);
            }}
          >
            Clear transcript
          </Button>
        ) : null}
      </CardHeader>
      <CardBody className="space-y-4">
        <Alert tone="info" title="Testing only">
          Nothing here reaches a customer. A test question is a knowledge-only request: it creates no
          message, touches no ticket and triggers no escalation.
        </Alert>

        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label htmlFor="agent-question" className="block text-sm font-medium text-foreground">
            Test question
          </label>
          <textarea
            id="agent-question"
            rows={3}
            value={question}
            maxLength={AGENT_QUESTION_MAX_CHARS}
            disabled={isAsking}
            aria-describedby="agent-question-hint"
            placeholder="e.g. What is our refund window for annual plans?"
            onChange={(event) => {
              setQuestion(event.target.value);
              if (error !== null) setError(null);
            }}
            className="w-full resize-y rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm leading-6 text-foreground placeholder:text-muted transition-colors duration-150 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary-soft disabled:cursor-not-allowed disabled:bg-surface-subtle"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p id="agent-question-hint" className="text-xs text-muted">
              {question.length}/{AGENT_QUESTION_MAX_CHARS} characters · answers cite retrieved passages
            </p>
            <Button
              type="submit"
              size="sm"
              isLoading={isAsking}
              disabled={isAsking}
              leftIcon={<Sparkles aria-hidden className="h-3.5 w-3.5" />}
              rightIcon={<Send aria-hidden className="h-3.5 w-3.5" />}
            >
              Ask AI
            </Button>
          </div>
        </form>

        {error !== null ? <Alert tone="error">{error}</Alert> : null}

        {entries.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
            No test questions yet. Answers appear here with their citations and measured evidence.
          </p>
        ) : (
          <ol className="space-y-3" aria-label="Test transcript">
            <AnimatePresence initial={false}>
              {entries.map((entry) => (
                <motion.li
                  key={entry.id}
                  layout={reduced ? false : 'position'}
                  variants={messageVariants(reduced)}
                  initial="hidden"
                  animate="visible"
                  className="space-y-2"
                >
                  <div className="rounded-lg bg-surface-hover px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      Test question
                    </p>
                    <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{entry.question}</p>
                  </div>
                  {entry.answer !== null ? (
                    <AnswerBlock answer={entry.answer} />
                  ) : (
                    <Alert tone="error">{entry.error ?? 'The AI request failed.'}</Alert>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ol>
        )}
      </CardBody>
    </Card>
  );
}
