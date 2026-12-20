import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Coins,
  Columns2,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  GitBranch,
  Image as ImageIcon,
  KeyRound,
  ListTree,
  Maximize2,
  Mic,
  MicOff,
  Paperclip,
  Pencil,
  Pin,
  Quote,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import type { AccountProfile, ChatAttachment, ChatMessage, ProviderId } from '@/core/types';
import { processAttachmentFile } from '@/core/chat/attachment-processor';
import { renderChatMarkdownToHtml } from '@/core/chat/markdown-ui';
import {
  clearUnsentDraft,
  DEFAULT_FOLLOW_UP_CHIPS,
  formatQuoteReplyPrompt,
  getAllPersonas,
  loadUnsentDraft,
  markdownToPlainText,
  saveUnsentDraft,
} from '@/core/chat/productivity-helpers';
import {
  formatThinkingSelectionShort,
  PROVIDER_LIST,
  PROVIDERS,
} from '@/core/models/capability-registry';
import { formatBytes } from '@/core/utils/ids';
import { formatUsd, PROVIDER_BILLING_URLS } from '@/core/usage/pricing-and-usage';
import { useApp } from '@/core/store/AppContext';
import { getPlatformServices } from '@/platform';
import type { DictationState } from '@/platform/storage-types';
import { mergeDictationDraft } from '@/platform/web/web-dictation';
import { ModelThinkingSelector } from '@/ui/chat/ModelThinkingSelector';
import { ConfirmDialog } from '@/ui/common/ConfirmDialog';

const MessageMarkdownBody: React.FC<{ markdown: string }> = React.memo(({ markdown }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const html = useMemo(() => renderChatMarkdownToHtml(markdown), [markdown]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('.ai2epub-copy-code-btn') as HTMLButtonElement | null;
      if (!btn) return;
      const encoded = btn.getAttribute('data-copy-code');
      if (!encoded) return;
      const decoded = decodeURIComponent(encoded);
      navigator.clipboard?.writeText(decoded).then(() => {
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => {
          btn.textContent = orig || 'Copy';
        }, 1500);
      });
    };
    el.addEventListener('click', handleClick);
    return () => el.removeEventListener('click', handleClick);
  }, [html]);

  return (
    <div
      ref={containerRef}
      className="ai2epub-prose text-base"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

const MessageBubble: React.FC<{
  msg: ChatMessage;
  accounts: AccountProfile[];
  isStreaming: boolean;
  readerMode: boolean;
  isSpeakingThis: boolean;
  ttsRate: number;
  onToggleSpeak: (msg: ChatMessage) => void;
  onCycleTtsRate: () => void;
  onRegenerate: (id: string) => void;
  onSwitchAndRetry: (id: string, replacementModelId: string) => void;
  onSwitchAccountAndRetry: (id: string, backupAccountId: string) => void;
  onEditResend: (id: string, text: string) => void;
  onToggleStar: (id: string) => void;
  onBranch: (id: string) => void;
  onDelete: (id: string) => void;
}> = ({
  msg,
  accounts,
  isStreaming,
  readerMode,
  isSpeakingThis,
  ttsRate,
  onToggleSpeak,
  onCycleTtsRate,
  onRegenerate,
  onSwitchAndRetry,
  onSwitchAccountAndRetry,
  onEditResend,
  onToggleStar,
  onBranch,
  onDelete,
}) => {
  const [copiedMode, setCopiedMode] = useState<'md' | 'plain' | 'rich' | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(msg.rawMarkdown);
  const [showReasoning, setShowReasoning] = useState(false);

  const isUser = msg.role === 'user';

  const markCopied = (mode: 'md' | 'plain' | 'rich') => {
    setCopiedMode(mode);
    setTimeout(() => setCopiedMode(null), 1500);
  };

  const handleCopyMarkdown = () => {
    navigator.clipboard?.writeText(msg.rawMarkdown).then(() => markCopied('md'));
  };

  const handleCopyPlain = () => {
    const plain = markdownToPlainText(msg.rawMarkdown);
    navigator.clipboard?.writeText(plain).then(() => markCopied('plain'));
  };

  const handleCopyRichHtml = async () => {
    const html = renderChatMarkdownToHtml(msg.rawMarkdown);
    const plain = markdownToPlainText(msg.rawMarkdown);
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
        markCopied('rich');
        return;
      }
    } catch {
      // Fallback to plain text if clipboard.write is restricted
    }
    await navigator.clipboard?.writeText(plain);
    markCopied('rich');
  };

  return (
    <div
      id={`msg-bubble-${msg.id}`}
      data-testid={`chat-message-${msg.role}`}
      data-message-id={msg.id}
      className={`group flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`w-full ${
          isUser
            ? 'max-w-2xl rounded-2xl rounded-br-md bg-indigo-600/10 dark:bg-indigo-500/18 border border-indigo-500/20 px-4 py-3'
            : 'max-w-3xl rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] px-4 sm:px-5 py-4 shadow-xs'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs text-[var(--text-secondary)]">
          <div className="flex flex-wrap items-center gap-1.5" data-testid="message-metadata-chip">
            {isUser ? (
              <span className="font-semibold text-indigo-700 dark:text-indigo-300">You</span>
            ) : (
              <>
                <span className="font-semibold text-[var(--text-primary)]">
                  {msg.providerId ? PROVIDERS[msg.providerId]?.shortName : 'AI'}
                </span>
                {msg.modelDisplayNameSnapshot && (
                  <>
                    <span>·</span>
                    <span className="font-medium text-[var(--text-primary)]">
                      {msg.modelDisplayNameSnapshot}
                    </span>
                  </>
                )}
                {msg.accountLabelSnapshot && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs">
                    {msg.accountLabelSnapshot}
                  </span>
                )}
                {msg.thinkingConfigUsed && (
                  <span
                    data-testid="message-thinking-meta"
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${
                      msg.thinkingConfigUsed.kind === 'unsupported'
                        ? 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                        : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    <Brain className="w-3 h-3" />
                    {formatThinkingSelectionShort(msg.thinkingConfigUsed)}
                  </span>
                )}
              </>
            )}
          </div>

          {!isUser && msg.usageMetadata && (
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[var(--text-secondary)]">
              {msg.usageMetadata.inputTokens !== undefined && (
                <span>in {msg.usageMetadata.inputTokens.toLocaleString()}</span>
              )}
              {msg.usageMetadata.outputTokens !== undefined && (
                <span>out {msg.usageMetadata.outputTokens.toLocaleString()}</span>
              )}
              {msg.usageMetadata.reasoningTokens !== undefined &&
                msg.usageMetadata.reasoningTokens > 0 && (
                  <span className="text-indigo-600 dark:text-indigo-400">
                    reasoning {msg.usageMetadata.reasoningTokens.toLocaleString()}
                  </span>
                )}
              {msg.usageMetadata.exactCostUsd !== undefined ? (
                <span
                  data-testid="message-cost-badge"
                  className="text-emerald-600 dark:text-emerald-400 font-semibold"
                  title="Exact cost reported by provider API"
                >
                  {formatUsd(msg.usageMetadata.exactCostUsd)}
                </span>
              ) : msg.usageMetadata.estimatedCostUsd !== undefined ? (
                <span
                  data-testid="message-cost-badge"
                  className="text-emerald-700 dark:text-emerald-400"
                  title="Estimated cost from published per-token rates"
                >
                  est. {formatUsd(msg.usageMetadata.estimatedCostUsd)}
                </span>
              ) : null}
            </div>
          )}
        </div>

        {!isUser && msg.failoverNote && (
          <div
            data-testid="failover-badge"
            className="mb-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/12 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-300 font-medium"
          >
            <RefreshCw className="w-3 h-3 shrink-0" />
            <span>{msg.failoverNote}</span>
          </div>
        )}

        {!isUser && msg.reasoningSummary && msg.reasoningSummary.trim().length > 0 && (
          <div className="mb-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowReasoning((v) => !v)}
              data-testid="toggle-reasoning-summary"
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Brain className="w-3.5 h-3.5 text-indigo-500" />
                <span>Provider Reasoning Summary (public summary, not private CoT)</span>
              </span>
              {showReasoning ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {showReasoning && (
              <div className="px-3 pb-3 pt-1 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                <MessageMarkdownBody markdown={msg.reasoningSummary} />
              </div>
            )}
          </div>
        )}

        {editing ? (
          <div className="space-y-2">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={4}
              className="w-full p-2.5 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setEditDraft(msg.rawMarkdown);
                }}
                className="px-3 py-1 rounded-lg text-xs border border-[var(--border-subtle)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  onEditResend(msg.id, editDraft);
                }}
                className="px-3 py-1 rounded-lg text-xs bg-indigo-600 text-white font-medium cursor-pointer"
              >
                Save &amp; Resend
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {msg.attachments && msg.attachments.length > 0 && (
              <div className="flex flex-wrap gap-2" data-testid="message-attachments-list">
                {msg.attachments.map((att) =>
                  att.kind === 'image' && att.dataUrl ? (
                    <figure
                      key={att.id}
                      className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--surface-card)] max-w-[220px]"
                    >
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="max-h-40 w-auto object-contain block"
                      />
                      <figcaption className="px-2 py-1 text-[11px] text-[var(--text-secondary)] truncate">
                        {att.name}
                      </figcaption>
                    </figure>
                  ) : (
                    <div
                      key={att.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] text-xs text-[var(--text-primary)]"
                    >
                      <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                      <span className="truncate max-w-[180px] font-medium">{att.name}</span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        ({formatBytes(att.sizeBytes)})
                      </span>
                    </div>
                  ),
                )}
              </div>
            )}
            {msg.rawMarkdown ? (
              <MessageMarkdownBody markdown={msg.rawMarkdown} />
            ) : msg.status === 'streaming' ? (
              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-1">
                <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                <span>Generating response...</span>
              </div>
            ) : null}
          </div>
        )}

        {(msg.status === 'error' || msg.status === 'interrupted') && msg.errorDetails && (
          <div
            data-testid="message-error-banner"
            className={`mt-3 p-3 rounded-xl text-xs whitespace-pre-wrap border space-y-2.5 ${
              msg.status === 'error'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div>{msg.errorDetails}</div>
            {msg.status === 'error' && !isStreaming && (
              (() => {
                const backupAcc = msg.suggestedBackupAccountId
                  ? accounts.find((a) => a.id === msg.suggestedBackupAccountId)
                  : undefined;
                const showBillingLink =
                  msg.errorCode === 'out_of_credits' || msg.errorCode === 'rate_limit';
                const billingUrl = msg.providerId ? PROVIDER_BILLING_URLS[msg.providerId] : undefined;
                if (!msg.suggestedReplacementModelId && !backupAcc && !showBillingLink) {
                  return null;
                }
                return (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {msg.suggestedReplacementModelId && (
                      <button
                        type="button"
                        onClick={() => onSwitchAndRetry(msg.id, msg.suggestedReplacementModelId!)}
                        data-testid="switch-and-retry-btn"
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Switch to {msg.suggestedReplacementModelId} &amp; Retry</span>
                      </button>
                    )}
                    {backupAcc && (
                      <button
                        type="button"
                        onClick={() => onSwitchAccountAndRetry(msg.id, backupAcc.id)}
                        data-testid="switch-account-retry-btn"
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-500/40 bg-[var(--surface-card)] hover:border-indigo-500 text-[var(--text-primary)] text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Switch to &quot;{backupAcc.label}&quot; &amp; Retry</span>
                      </button>
                    )}
                    {showBillingLink && billingUrl && (
                      <a
                        href={billingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-rose-500/35 bg-[var(--surface-card)] text-xs font-medium text-[var(--text-primary)] hover:border-indigo-400"
                      >
                        <span>Check Billing</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        )}

        {!readerMode && (
        <div className="flex flex-wrap items-center gap-1 mt-2.5 pt-1.5 border-t border-[var(--border-subtle)]/60 opacity-85 group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            title="Copy raw Markdown"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            {copiedMode === 'md' ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedMode === 'md' ? 'Copied' : 'Copy'}</span>
          </button>

          {!isUser && (
            <>
              <button
                type="button"
                onClick={handleCopyPlain}
                title="Copy clean plain text (no ** or ### syntax)"
                data-testid="copy-plain-btn"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                {copiedMode === 'plain' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <FileText className="w-3.5 h-3.5" />
                )}
                <span>{copiedMode === 'plain' ? 'Copied' : 'Plain'}</span>
              </button>
              <button
                type="button"
                onClick={handleCopyRichHtml}
                title="Copy formatted rich text for Google Docs, Word, or Gmail"
                data-testid="copy-rich-btn"
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                {copiedMode === 'rich' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedMode === 'rich' ? 'Copied' : 'Docs'}</span>
              </button>

              {msg.status === 'complete' && msg.rawMarkdown.trim().length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => onToggleSpeak(msg)}
                    title={isSpeakingThis ? 'Stop reading aloud' : 'Read reply aloud (Text-to-Speech)'}
                    data-testid="tts-speak-btn"
                    className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs cursor-pointer ${
                      isSpeakingThis
                        ? 'text-indigo-600 dark:text-indigo-300 bg-indigo-500/12 font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10'
                    }`}
                  >
                    {isSpeakingThis ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    <span>{isSpeakingThis ? 'Stop' : 'Listen'}</span>
                  </button>
                  {isSpeakingThis && (
                    <button
                      type="button"
                      onClick={onCycleTtsRate}
                      title="Change speech speed"
                      data-testid="tts-rate-btn"
                      className="px-1.5 py-1 rounded-md text-[11px] font-mono bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 cursor-pointer"
                    >
                      {ttsRate}x
                    </button>
                  )}
                </>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => onToggleStar(msg.id)}
            aria-label={msg.isStarred ? 'Remove bookmark star' : 'Star message bookmark'}
            title={msg.isStarred ? 'Starred bookmark' : 'Star message'}
            data-testid="star-msg-btn"
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs cursor-pointer ${
              msg.isStarred
                ? 'text-amber-500 font-semibold'
                : 'text-[var(--text-secondary)] hover:text-amber-500 hover:bg-amber-500/10'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${msg.isStarred ? 'fill-amber-500' : ''}`} />
            <span className="hidden sm:inline">{msg.isStarred ? 'Starred' : 'Star'}</span>
          </button>

          {!isStreaming && (
            <button
              type="button"
              onClick={() => onBranch(msg.id)}
              title="Branch into a new conversation from this message"
              data-testid="branch-msg-btn"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10 cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Branch</span>
            </button>
          )}

          {isUser && !isStreaming && (
            <button
              type="button"
              onClick={() => {
                setEditDraft(msg.rawMarkdown);
                setEditing(true);
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
          )}

          {!isUser && !isStreaming && (
            <button
              type="button"
              onClick={() => onRegenerate(msg.id)}
              data-testid="retry-regenerate-btn"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{msg.status === 'error' ? 'Retry' : 'Regenerate'}</span>
            </button>
          )}

          {!isStreaming && (
            <button
              type="button"
              onClick={() => onDelete(msg.id)}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer ml-auto"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>
        )}
      </div>
    </div>
  );
};

export const ChatView: React.FC = () => {
  const {
    accounts,
    preferences,
    activeProviderId,
    activeAccountId,
    activeConversation,
    activeMessages,
    editions,
    isStreaming,
    contextAssessment,
    compareSession,
    models,
    getModelsForProvider,
    activePersonaId,
    setConversationPersona,
    readerMode,
    setReaderMode,
    sendMessage,
    sendComparePrompt,
    resolveCompareSession,
    dismissCompareSession,
    stopGeneration,
    incomingSharedContent,
    clearIncomingSharedContent,
    regenerateAssistantMessage,
    switchModelAndRetryMessage,
    switchAccountAndRetryMessage,
    refreshLiveCreditsForAccount,
    editAndResendUserMessage,
    toggleStarMessage,
    branchConversationFromMessage,
    deleteSingleMessage,
    renameConversation,
    polishConversationTitleById,
    togglePinConversation,
    deleteConversation,
    openEpubCustomizer,
    updateContextStrategy,
    generateAiContextSummary,
    selectModel,
    setActiveNav,
    pushToast,
  } = useApp();

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId),
    [accounts, activeAccountId],
  );
  const [refreshingCredits, setRefreshingCredits] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [selectedQuoteText, setSelectedQuoteText] = useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const messagesWrapRef = useRef<HTMLDivElement>(null);

  const allPersonas = useMemo(
    () => getAllPersonas(preferences.customPersonas),
    [preferences.customPersonas],
  );

  const followUpChips = useMemo(() => {
    const custom = preferences.customFollowUpChips?.filter((c) => c.trim().length > 0);
    return custom && custom.length > 0 ? custom : DEFAULT_FOLLOW_UP_CHIPS;
  }, [preferences.customFollowUpChips]);

  const userQuestions = useMemo(
    () => activeMessages.filter((m) => m.role === 'user'),
    [activeMessages],
  );

  const lastCompletedAssistantMsg = useMemo(() => {
    for (let i = activeMessages.length - 1; i >= 0; i--) {
      if (activeMessages[i].role === 'assistant' && activeMessages[i].usageMetadata) {
        return activeMessages[i];
      }
    }
    return undefined;
  }, [activeMessages]);

  const [draft, setDraft] = useState(() => loadUnsentDraft(activeConversation?.id));
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Read-Aloud Text-to-Speech state
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [ttsRate, setTtsRate] = useState<number>(1.0);

  // Side-by-Side Model Compare Mode state
  const [compareMode, setCompareMode] = useState(false);
  const [compareProviderB, setCompareProviderB] = useState<ProviderId>('claude');
  const [compareAccountBId, setCompareAccountBId] = useState<string | undefined>(undefined);
  const [compareModelBId, setCompareModelBId] = useState<string>('claude-sonnet-4-6');

  const compareAccountsForB = useMemo(
    () => accounts.filter((a) => a.providerId === compareProviderB),
    [accounts, compareProviderB],
  );
  const compareModelsForB = useMemo(
    () => getModelsForProvider(compareProviderB, compareAccountBId),
    [getModelsForProvider, compareProviderB, compareAccountBId],
  );

  // Keep Compare Model B synced to valid account & model when switching providers
  useEffect(() => {
    const validAcct = compareAccountsForB.find((a) => a.id === compareAccountBId) ?? compareAccountsForB[0];
    if (validAcct?.id !== compareAccountBId) {
      setCompareAccountBId(validAcct?.id);
    }
  }, [compareAccountsForB, compareAccountBId]);

  useEffect(() => {
    if (compareModelsForB.length > 0 && !compareModelsForB.some((m) => m.modelId === compareModelBId)) {
      setCompareModelBId(compareModelsForB[0].modelId);
    }
  }, [compareModelsForB, compareModelBId]);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [confirmDeleteActive, setConfirmDeleteActive] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [dictationState, setDictationState] = useState<DictationState>('idle');
  const [dictationLivePreview, setDictationLivePreview] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const activeConvIdRef = useRef<string | undefined>(activeConversation?.id);

  // Restore saved unsent draft whenever switching conversations (or reopening after phone reload!)
  useEffect(() => {
    activeConvIdRef.current = activeConversation?.id;
    setDraft(loadUnsentDraft(activeConversation?.id));
    setOutlineOpen(false);
    setSelectedQuoteText('');
  }, [activeConversation?.id]);

  // Populate composer cleanly when receiving text/URL via Android "Share to AI-to-EPUB"
  useEffect(() => {
    if (!incomingSharedContent?.text) return;
    const prefix = incomingSharedContent.subject ? `${incomingSharedContent.subject}\n` : '';
    setDraft(`${prefix}${incomingSharedContent.text}`);
    setTimeout(() => composerRef.current?.focus(), 50);
  }, [incomingSharedContent]);

  // Auto-persist unsent draft cleanly per conversation
  useEffect(() => {
    saveUnsentDraft(activeConvIdRef.current, draft);
  }, [draft]);

  // Listen for highlighted text inside AI messages to offer one-tap "Ask about this" Quote Reply
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleSelection = () => {
      const sel = window.getSelection();
      const text = sel?.toString().trim() ?? '';
      if (
        text.length >= 4 &&
        sel?.anchorNode &&
        messagesWrapRef.current?.contains(sel.anchorNode)
      ) {
        setSelectedQuoteText(text.slice(0, 500));
      } else {
        setSelectedQuoteText('');
      }
    };
    document.addEventListener('selectionchange', handleSelection);
    return () => document.removeEventListener('selectionchange', handleSelection);
  }, []);

  // Refs prevent stale closures inside Web Speech API / Android native SpeechRecognizer callbacks
  const dictationBaseDraftRef = useRef('');
  const dictationCommittedRef = useRef('');
  const dictationCancelledRef = useRef(false);

  const isDictating = dictationState !== 'idle';

  // Always release microphone & TTS resources if user navigates away or unmounts ChatView
  useEffect(() => {
    return () => {
      dictationCancelledRef.current = true;
      getPlatformServices().dictation.cancel().catch(() => {});
      getPlatformServices().tts.stop().catch(() => {});
    };
  }, []);

  const handleToggleSpeak = async (msg: ChatMessage) => {
    const { tts } = getPlatformServices();
    if (speakingMessageId === msg.id) {
      await tts.stop();
      setSpeakingMessageId(null);
      return;
    }
    const supported = await tts.isSupported();
    if (!supported) {
      pushToast({
        kind: 'warning',
        title: 'Read-Aloud not supported on this device',
        detail: 'Your browser does not expose Web Speech Synthesis.',
      });
      return;
    }
    const plainText = markdownToPlainText(msg.rawMarkdown);
    if (!plainText) return;
    setSpeakingMessageId(msg.id);
    await tts.speak(plainText, {
      rate: ttsRate,
      onDone: () => setSpeakingMessageId((curr) => (curr === msg.id ? null : curr)),
      onError: (errMsg) => {
        setSpeakingMessageId(null);
        pushToast({ kind: 'warning', title: 'Read-Aloud', detail: errMsg });
      },
    });
  };

  const handleCycleTtsRate = () => {
    const nextRate = ttsRate === 1.0 ? 1.25 : ttsRate === 1.25 ? 1.5 : 1.0;
    setTtsRate(nextRate);
    if (speakingMessageId) {
      const targetMsg = activeMessages.find((m) => m.id === speakingMessageId);
      if (targetMsg) {
        const plain = markdownToPlainText(targetMsg.rawMarkdown);
        void getPlatformServices().tts.speak(plain, {
          rate: nextRate,
          onDone: () => setSpeakingMessageId((curr) => (curr === targetMsg.id ? null : curr)),
        });
      }
    }
  };

  const handleFilesSelected = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const processed: ChatAttachment[] = [];
    for (const file of list.slice(0, 6)) {
      try {
        processed.push(await processAttachmentFile(file));
      } catch (err) {
        pushToast({
          kind: 'warning',
          title: `Could not attach "${file.name}"`,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (processed.length > 0) {
      setPendingAttachments((prev) => [...prev, ...processed].slice(0, 6));
    }
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      void handleFilesSelected(files);
    }
  };

  const handleToggleDictation = async () => {
    const { dictation } = getPlatformServices();
    if (dictationState !== 'idle') {
      await dictation.stop();
      return;
    }

    dictationBaseDraftRef.current = draft;
    dictationCommittedRef.current = '';
    dictationCancelledRef.current = false;
    setDictationLivePreview('');

    await dictation.start({
      onPartial: (interim) => {
        if (dictationCancelledRef.current) return;
        setDictationLivePreview(interim);
        setDraft(
          mergeDictationDraft(
            dictationBaseDraftRef.current,
            dictationCommittedRef.current,
            interim,
          ),
        );
      },
      onFinal: (finalChunk) => {
        if (dictationCancelledRef.current) return;
        const clean = finalChunk.trim();
        if (clean) {
          dictationCommittedRef.current = dictationCommittedRef.current
            ? `${dictationCommittedRef.current} ${clean}`
            : clean;
        }
        setDictationLivePreview('');
        setDraft(
          mergeDictationDraft(
            dictationBaseDraftRef.current,
            dictationCommittedRef.current,
            '',
          ),
        );
      },
      onStateChange: (nextState) => {
        setDictationState(nextState);
        if (nextState === 'idle') {
          setDictationLivePreview('');
        }
      },
      onError: (message) => {
        pushToast({
          kind: 'warning',
          title: 'Voice Dictation',
          detail: message,
        });
      },
    });
  };

  const handleCancelDictation = async () => {
    dictationCancelledRef.current = true;
    await getPlatformServices().dictation.cancel();
    setDraft(dictationBaseDraftRef.current);
    setDictationLivePreview('');
    setDictationState('idle');
  };

  const conversationEditions = useMemo(() => {
    if (!activeConversation) return [];
    return editions.filter((e) => e.conversationId === activeConversation.id);
  }, [editions, activeConversation]);
  const conversationEditionsCount = conversationEditions.length;
  const newMsgsSinceLastEpub = useMemo(() => {
    if (conversationEditions.length === 0) return 0;
    const latestSnapshot = Math.max(...conversationEditions.map((e) => e.messageCountSnapshot || 0));
    return Math.max(0, activeMessages.length - latestSnapshot);
  }, [conversationEditions, activeMessages.length]);

  const largerContextModels = useMemo(() => {
    return models
      .filter((m) => m.contextWindow > contextAssessment.estimatedInputTokens * 1.25)
      .slice(0, 3);
  }, [models, contextAssessment.estimatedInputTokens]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, isStreaming]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (dictationState !== 'idle') {
      dictationCancelledRef.current = true;
      await getPlatformServices().dictation.cancel().catch(() => {});
      setDictationState('idle');
      setDictationLivePreview('');
    }
    const text = draft.trim();
    const atts = pendingAttachments;
    if ((!text && atts.length === 0) || isStreaming) return;
    setDraft('');
    setPendingAttachments([]);
    clearUnsentDraft(activeConversation?.id);
    if (compareMode) {
      await sendComparePrompt(
        text,
        {
          providerId: compareProviderB,
          accountId: compareAccountBId,
          modelId: compareModelBId,
        },
        atts,
      );
    } else {
      await sendMessage(text, atts);
    }
  };

  const handleQuoteSelectedText = () => {
    if (!selectedQuoteText) return;
    const formatted = formatQuoteReplyPrompt(selectedQuoteText);
    setDraft((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${formatted}` : formatted));
    setSelectedQuoteText('');
    window.getSelection()?.removeAllRanges();
    setTimeout(() => composerRef.current?.focus(), 20);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const startTitleRename = () => {
    if (!activeConversation) return;
    setTitleDraft(activeConversation.title);
    setRenaming(true);
  };

  const saveTitleRename = async () => {
    if (activeConversation && titleDraft.trim()) {
      await renameConversation(activeConversation.id, titleDraft.trim());
    }
    setRenaming(false);
  };

  return (
    <div className="flex flex-col h-full relative">
      {!readerMode && (
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ModelThinkingSelector />

          <div className="flex items-center gap-1.5 ml-auto">
            <select
              value={activePersonaId}
              onChange={(e) => setConversationPersona(e.target.value)}
              aria-label="System prompt persona"
              title="System prompt persona"
              data-testid="persona-selector"
              className="hidden lg:inline-block max-w-[170px] px-2.5 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
            >
              {allPersonas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setCompareMode((v) => !v)}
              data-testid="compare-mode-toggle-btn"
              title="Toggle Side-by-Side Model Compare Mode"
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                compareMode
                  ? 'bg-indigo-600/15 border-indigo-500 text-indigo-700 dark:text-indigo-300'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-indigo-400'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Compare</span>
            </button>

            {activeConversation && conversationEditionsCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveNav('library')}
                data-testid="chat-view-editions-btn"
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] hover:border-indigo-400 text-xs font-medium text-[var(--text-primary)] cursor-pointer"
              >
                <span>
                  {conversationEditionsCount} Edition{conversationEditionsCount === 1 ? '' : 's'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={!activeConversation || activeMessages.length === 0}
              onClick={() => activeConversation && openEpubCustomizer(activeConversation.id)}
              data-testid="export-epub-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <BookOpen className="w-4 h-4" />
              <span>Export EPUB</span>
              {newMsgsSinceLastEpub > 0 && (
                <span
                  data-testid="new-msgs-since-epub-badge"
                  className="px-1.5 py-0.5 rounded-full bg-white/20 text-xs font-bold"
                >
                  +{newMsgsSinceLastEpub}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Side-by-Side Compare Model B Picker Bar */}
        {compareMode && (
          <div
            data-testid="compare-model-b-bar"
            className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-indigo-500/8 border border-indigo-500/30 text-xs"
          >
            <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
              <Columns2 className="w-3.5 h-3.5" />
              <span>Compare vs Model B:</span>
            </span>
            <select
              value={compareProviderB}
              onChange={(e) => setCompareProviderB(e.target.value as ProviderId)}
              data-testid="compare-provider-b-select"
              className="px-2 py-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs"
            >
              {PROVIDER_LIST.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortName}
                </option>
              ))}
            </select>
            {compareAccountsForB.length > 0 ? (
              <select
                value={compareAccountBId || ''}
                onChange={(e) => setCompareAccountBId(e.target.value)}
                data-testid="compare-account-b-select"
                className="px-2 py-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs max-w-[150px]"
              >
                {compareAccountsForB.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-amber-600 dark:text-amber-400">
                No {PROVIDERS[compareProviderB].shortName} key configured
              </span>
            )}
            <select
              value={compareModelBId}
              onChange={(e) => setCompareModelBId(e.target.value)}
              data-testid="compare-model-b-select"
              className="px-2 py-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs max-w-[220px]"
            >
              {compareModelsForB.map((m) => (
                <option key={m.compositeId} value={m.modelId}>
                  {m.displayName}
                </option>
              ))}
            </select>
          </div>
        )}

        {activeConversation && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            {renaming ? (
              <div className="flex items-center gap-1.5 flex-1 max-w-md">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveTitleRename()}
                  data-testid="inline-rename-input"
                  autoFocus
                  className="flex-1 px-2 py-1 rounded bg-[var(--surface-elevated)] border border-indigo-500 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={saveTitleRename}
                  data-testid="inline-rename-save"
                  className="px-2 py-1 rounded bg-indigo-600 text-white text-xs cursor-pointer"
                >
                  Save
                </button>
              </div>
            ) : (
              <>
                <span className="font-medium text-[var(--text-primary)] truncate max-w-[260px] sm:max-w-md" data-testid="active-conv-title">
                  {activeConversation.title}
                </span>
                <button
                  type="button"
                  onClick={startTitleRename}
                  aria-label="Rename conversation"
                  title="Rename conversation"
                  data-testid="inline-rename-btn"
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => polishConversationTitleById(activeConversation.id)}
                  aria-label="Auto-polish conversation title"
                  title="Polish title into clean book case"
                  data-testid="chat-polish-title-btn"
                  className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 text-indigo-600 dark:text-indigo-400 cursor-pointer"
                >
                  <Wand2 className="w-3 h-3" />
                </button>
                <span className="text-xs opacity-75 hidden sm:inline">
                  · {activeMessages.length} message{activeMessages.length === 1 ? '' : 's'} saved automatically
                </span>

                <div className="flex items-center gap-1 ml-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => togglePinConversation(activeConversation.id)}
                    aria-label={activeConversation.isPinned ? 'Unpin conversation' : 'Pin conversation'}
                    title={activeConversation.isPinned ? 'Pinned to top' : 'Pin to top'}
                    data-testid="chat-pin-conv-btn"
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                      activeConversation.isPinned
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        : 'text-[var(--text-secondary)] hover:text-amber-600 hover:bg-amber-500/10'
                    }`}
                  >
                    <Pin className={`w-3.5 h-3.5 ${activeConversation.isPinned ? 'fill-current' : ''}`} />
                    <span className="hidden md:inline">
                      {activeConversation.isPinned ? 'Pinned' : 'Pin'}
                    </span>
                  </button>

                  {userQuestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOutlineOpen((v) => !v)}
                      aria-label="Questions outline"
                      title="Jump to any question in this chat"
                      data-testid="questions-outline-btn"
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                        outlineOpen
                          ? 'bg-indigo-600/15 text-indigo-700 dark:text-indigo-300'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                    >
                      <ListTree className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Outline ({userQuestions.length})</span>
                    </button>
                  )}

                  {activeMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setReaderMode(true)}
                      aria-label="Enter distraction-free reader mode"
                      title="Distraction-Free Reader Mode"
                      data-testid="reader-mode-btn"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">Read</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteActive(true)}
                    aria-label="Delete this conversation"
                    data-testid="chat-delete-conv-btn"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-rose-600 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Delete Chat</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      )}

      {contextAssessment.exceedsLimit && activeConversation && (
        <div
          data-testid="context-limit-banner"
          className="shrink-0 mx-4 mt-3 p-3.5 rounded-xl bg-amber-500/12 border border-amber-500/40 text-xs space-y-2"
        >
          <div className="flex items-start gap-2 text-amber-900 dark:text-amber-200 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Conversation (~{contextAssessment.estimatedInputTokens.toLocaleString()} tokens) exceeds{' '}
              the selected model&apos;s safe input budget (
              {contextAssessment.availableInputBudget.toLocaleString()} tokens). Your full local
              history and EPUB exports remain 100% intact.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                updateContextStrategy({
                  mode: 'sliding_window',
                  slidingWindowKeepCount: contextAssessment.recommendedKeepCount,
                })
              }
              className={`px-2.5 py-1.5 rounded-lg font-medium border cursor-pointer ${
                activeConversation.contextStrategyState?.mode === 'sliding_window'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-[var(--surface-card)] border-amber-500/40 text-[var(--text-primary)]'
              }`}
            >
              1. Sliding Window (keep first + latest {contextAssessment.recommendedKeepCount} turns)
            </button>
            <button
              type="button"
              disabled={summarizing}
              onClick={async () => {
                setSummarizing(true);
                try {
                  await generateAiContextSummary();
                } finally {
                  setSummarizing(false);
                }
              }}
              className={`px-2.5 py-1.5 rounded-lg font-medium border cursor-pointer ${
                activeConversation.contextStrategyState?.mode === 'summary_checkpoint'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-[var(--surface-card)] border-amber-500/40 text-[var(--text-primary)]'
              }`}
            >
              {summarizing ? 'Summarizing earlier turns...' : '2. Create Non-Destructive AI Summary'}
            </button>
            {largerContextModels.map((lm) => (
              <button
                key={lm.compositeId}
                type="button"
                onClick={() => selectModel(lm.modelId, lm.providerId)}
                className="px-2.5 py-1.5 rounded-lg font-medium border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 cursor-pointer"
              >
                3. Switch to {lm.displayName} ({(lm.contextWindow / 1000).toFixed(0)}k)
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Messages viewport wrapper so slide-out Outline never overlaps the chat header */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      {/* Slide-out Questions Outline Panel */}
      {outlineOpen && !readerMode && userQuestions.length > 0 && (
        <aside
          data-testid="questions-outline-panel"
          className="absolute right-3 top-2 z-30 w-72 max-w-[85vw] max-h-[60vh] flex flex-col rounded-2xl bg-[var(--surface-card)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] text-xs font-semibold">
            <span className="flex items-center gap-1.5">
              <ListTree className="w-3.5 h-3.5 text-indigo-500" />
              <span>Questions Outline ({userQuestions.length})</span>
            </span>
            <button
              type="button"
              onClick={() => setOutlineOpen(false)}
              aria-label="Close outline"
              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {userQuestions.map((q, idx) => (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  const el = document.getElementById(`msg-bubble-${q.id}`);
                  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  setOutlineOpen(false);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-indigo-600/8 text-xs transition-colors cursor-pointer"
              >
                <span className="font-bold text-indigo-600 dark:text-indigo-400 mr-1.5">
                  Q{idx + 1}.
                </span>
                <span className="text-[var(--text-primary)] line-clamp-2">
                  {q.rawMarkdown.replace(/\s+/g, ' ').slice(0, 110)}
                </span>
              </button>
            ))}
          </div>
        </aside>
      )}

      {/* Floating Quote-Reply Pill when user highlights text inside messages */}
      {selectedQuoteText && !readerMode && !isStreaming && (
        <div className="fixed bottom-32 left-1/2 -translate-x-1/2 z-40">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleQuoteSelectedText}
            data-testid="quote-reply-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xl cursor-pointer"
          >
            <Quote className="w-3.5 h-3.5" />
            <span>Ask about selected text</span>
          </button>
        </div>
      )}

      <div
        ref={messagesWrapRef}
        className={`flex-1 overflow-y-auto px-4 sm:px-6 ${readerMode ? 'py-10' : 'py-6'}`}
        data-testid="chat-messages-container"
      >
        <div className={`${readerMode ? 'max-w-2xl' : 'max-w-3xl'} mx-auto space-y-5`}>
          {readerMode && activeConversation && (
            <header className="pb-4 border-b border-[var(--border-subtle)]">
              <h1 className="text-2xl font-bold tracking-tight">{activeConversation.title}</h1>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Reader Mode · {activeMessages.length} messages · Press Esc or click Exit Reader Mode anytime
              </p>
            </header>
          )}
          {activeMessages.length === 0 ? (
            <div className="py-10 sm:py-16 text-center space-y-5">
              <div className="w-14 h-14 rounded-2xl bg-indigo-600/12 text-indigo-600 dark:text-indigo-400 mx-auto flex items-center justify-center">
                <Sparkles className="w-7 h-7" />
              </div>
              <div className="space-y-2 max-w-lg mx-auto">
                <h1 className="text-2xl font-bold tracking-tight">
                  Multi-Model AI Chat &amp; Universal EPUB Studio
                </h1>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                  Chat across Gemini, Claude, OpenAI, and OpenRouter with per-model thinking controls,
                  switch models mid-discussion, preserve every message locally forever, and publish
                  universal EPUB 3 ebooks for Kindle, Kobo, and any e-reader.
                </p>
              </div>

              {/* Quick Persona Picker Cards on New Chat */}
              <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-xl mx-auto">
                {allPersonas.map((persona) => {
                  const selected = persona.id === activePersonaId;
                  return (
                    <button
                      key={persona.id}
                      type="button"
                      onClick={() => setConversationPersona(persona.id)}
                      data-testid={`persona-pill-${persona.id}`}
                      title={persona.description}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-[var(--surface-card)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-indigo-400 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {persona.name}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-xl mx-auto text-left pt-2">
                {[
                  'Compare the trade-offs of Raft vs. Paxos consensus with a comparison table and pseudocode.',
                  'Derive the Black-Scholes PDE step by step with clean LaTeX equations.',
                  'Design a local-first sync architecture for an offline personal knowledge base.',
                  'Explain how EPUB 3 reflowable layout works across Kindle Paperwhite and Kobo e-readers.',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setDraft(sample)}
                    className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {activeMessages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  msg={msg}
                  accounts={accounts}
                  isStreaming={isStreaming}
                  readerMode={readerMode}
                  isSpeakingThis={speakingMessageId === msg.id}
                  ttsRate={ttsRate}
                  onToggleSpeak={handleToggleSpeak}
                  onCycleTtsRate={handleCycleTtsRate}
                  onRegenerate={regenerateAssistantMessage}
                  onSwitchAndRetry={switchModelAndRetryMessage}
                  onSwitchAccountAndRetry={switchAccountAndRetryMessage}
                  onEditResend={editAndResendUserMessage}
                  onToggleStar={toggleStarMessage}
                  onBranch={branchConversationFromMessage}
                  onDelete={deleteSingleMessage}
                />
              ))}

              {/* Side-by-Side Live Model Comparison Panel */}
              {compareSession && (
                <div
                  data-testid="compare-results-panel"
                  className="rounded-2xl border-2 border-indigo-500/45 bg-[var(--surface-card)] p-4 space-y-3 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                      <Columns2 className="w-4 h-4" />
                      <span>Side-by-Side Model Comparison</span>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Choose which answer to save to your conversation (and future EPUBs)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(
                      [
                        { side: 'left', label: 'Model A', cand: compareSession.left },
                        { side: 'right', label: 'Model B', cand: compareSession.right },
                      ] as const
                    ).map(({ side, label, cand }) => (
                      <div
                        key={side}
                        data-testid={`compare-card-${side}`}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 flex flex-col gap-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs border-b border-[var(--border-subtle)] pb-2">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {label}: {PROVIDERS[cand.providerId].shortName} ·{' '}
                            {cand.modelDisplayNameSnapshot}
                          </span>
                          {cand.usageMetadata && (
                            <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                              {cand.usageMetadata.exactCostUsd !== undefined
                                ? formatUsd(cand.usageMetadata.exactCostUsd)
                                : cand.usageMetadata.estimatedCostUsd !== undefined
                                  ? `~${formatUsd(cand.usageMetadata.estimatedCostUsd)}`
                                  : ''}
                            </span>
                          )}
                        </div>
                        <div className="text-sm max-h-96 overflow-y-auto">
                          {cand.rawMarkdown ? (
                            <MessageMarkdownBody markdown={cand.rawMarkdown} />
                          ) : cand.status === 'streaming' ? (
                            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] py-3">
                              <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                              <span>Streaming {cand.modelDisplayNameSnapshot}...</span>
                            </div>
                          ) : (
                            <div className="text-xs text-rose-600 dark:text-rose-400">
                              {cand.errorDetails || 'No response produced.'}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {!isStreaming && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
                      <button
                        type="button"
                        onClick={dismissCompareSession}
                        data-testid="compare-discard-btn"
                        className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveCompareSession('left')}
                        data-testid="compare-keep-left-btn"
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Keep Left ({compareSession.left.modelDisplayNameSnapshot})
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveCompareSession('right')}
                        data-testid="compare-keep-right-btn"
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Keep Right ({compareSession.right.modelDisplayNameSnapshot})
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveCompareSession('both')}
                        data-testid="compare-keep-both-btn"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Keep Both (Comparative Turn)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* One-Tap Follow-Up Prompt Chips below the latest completed assistant reply */}
              {!readerMode &&
                !isStreaming &&
                activeMessages.length > 0 &&
                activeMessages[activeMessages.length - 1].role === 'assistant' &&
                activeMessages[activeMessages.length - 1].status === 'complete' && (
                  <div
                    data-testid="follow-up-chips"
                    className="flex flex-wrap items-center gap-1.5 pt-1"
                  >
                    {followUpChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => sendMessage(chip)}
                        className="px-3 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-indigo-400 hover:bg-indigo-600/8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
            </>
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>
      </div>

      {!readerMode && (
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5">
        <form onSubmit={handleSubmit} className="max-w-3xl mx-auto space-y-2">
          {/* Compact On-Screen Last-Query Usage & Credits / Budget Strip */}
          {activeAccount && (
            <div
              data-testid="usage-credits-bar"
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <Coins className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                {(() => {
                  const stats = activeAccount.localUsageStats;
                  const lastUsage = lastCompletedAssistantMsg?.usageMetadata;
                  const inTok = lastUsage?.inputTokens ?? stats?.lastQueryInputTokens;
                  const outTok = lastUsage?.outputTokens ?? stats?.lastQueryOutputTokens;
                  const reasonTok = lastUsage?.reasoningTokens ?? stats?.lastQueryReasoningTokens;
                  const exactCost =
                    lastUsage?.exactCostUsd ??
                    (stats?.lastQueryIsExactCost ? stats.lastQueryCostUsd : undefined);
                  const estCost =
                    lastUsage?.estimatedCostUsd ??
                    (!stats?.lastQueryIsExactCost ? stats?.lastQueryCostUsd : undefined);

                  if (inTok !== undefined || outTok !== undefined) {
                    return (
                      <span data-testid="last-query-usage" className="truncate">
                        <strong className="text-[var(--text-primary)]">Last query:</strong>{' '}
                        {(inTok ?? 0).toLocaleString()} in · {(outTok ?? 0).toLocaleString()} out
                        {reasonTok && reasonTok > 0 ? ` · ${reasonTok.toLocaleString()} thinking` : ''}
                        {exactCost !== undefined ? (
                          <span className="ml-1 font-semibold text-emerald-600 dark:text-emerald-400">
                            ({formatUsd(exactCost)})
                          </span>
                        ) : estCost !== undefined ? (
                          <span className="ml-1 font-medium text-emerald-700 dark:text-emerald-400">
                            (est. {formatUsd(estCost)})
                          </span>
                        ) : null}
                      </span>
                    );
                  }
                  return (
                    <span data-testid="last-query-usage">
                      No queries yet on &quot;{activeAccount.label}&quot;
                    </span>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeAccount.liveCreditsInfo ? (
                  <span
                    data-testid="credits-remaining-display"
                    className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]"
                    title="Live credits reported directly by OpenRouter /auth/key"
                  >
                    {activeAccount.liveCreditsInfo.remainingUsd !== null ? (
                      <>
                        <span>Credits left:</span>
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {formatUsd(activeAccount.liveCreditsInfo.remainingUsd)}
                        </strong>
                      </>
                    ) : (
                      <>
                        <span>API spent:</span>
                        <strong>{formatUsd(activeAccount.liveCreditsInfo.usageUsd)}</strong>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={refreshingCredits}
                      onClick={async () => {
                        setRefreshingCredits(true);
                        try {
                          await refreshLiveCreditsForAccount(activeAccount.id);
                        } finally {
                          setRefreshingCredits(false);
                        }
                      }}
                      aria-label="Refresh live credit balance"
                      data-testid="refresh-credits-btn"
                      className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshingCredits ? 'animate-spin' : ''}`} />
                    </button>
                  </span>
                ) : activeAccount.userBudgetLimitUsd ? (
                  (() => {
                    const spent = activeAccount.localUsageStats?.totalEstimatedCostUsd ?? 0;
                    const remaining = Math.max(0, activeAccount.userBudgetLimitUsd - spent);
                    const lowBudget = remaining < activeAccount.userBudgetLimitUsd * 0.15;
                    return (
                      <span
                        data-testid="credits-remaining-display"
                        className="inline-flex items-center gap-1"
                        title="Local budget estimate (Gemini, Claude & OpenAI APIs do not expose live account balances to standard keys)"
                      >
                        <span>Budget left (est.):</span>
                        <strong
                          className={
                            lowBudget
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }
                        >
                          {formatUsd(remaining)}
                        </strong>
                        <span className="opacity-70">/ {formatUsd(activeAccount.userBudgetLimitUsd)}</span>
                      </span>
                    );
                  })()
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveNav('accounts')}
                    data-testid="credits-remaining-display"
                    className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline cursor-pointer"
                    title="Gemini, Claude & OpenAI APIs don't expose live dollar balances; set an optional local budget in API Keys"
                  >
                    {activeAccount.localUsageStats &&
                    activeAccount.localUsageStats.totalEstimatedCostUsd > 0
                      ? `Key spent (est.): ${formatUsd(activeAccount.localUsageStats.totalEstimatedCostUsd)} · Set budget`
                      : 'Set budget tracker'}
                  </button>
                )}

                <a
                  href={PROVIDER_BILLING_URLS[activeProviderId]}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                >
                  <span>Billing</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          {isDictating && (
            <div
              data-testid="dictation-status-bar"
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
                <span className="font-semibold shrink-0">
                  {dictationState === 'processing' ? 'Finishing dictation…' : 'Listening…'}
                </span>
                {dictationLivePreview && (
                  <span className="truncate opacity-80 italic" data-testid="dictation-live-preview">
                    {dictationLivePreview}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCancelDictation}
                  data-testid="dictation-cancel-btn"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-500/30 hover:bg-rose-500/15 font-medium cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleDictation}
                  data-testid="dictation-done-btn"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}

          {/* Incoming Android Share-to-AI-to-EPUB Quick Prompt Banner */}
          {incomingSharedContent && (
            <div
              data-testid="shared-intent-banner"
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-500/10 border border-indigo-500/35 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                  Shared into AI-to-EPUB:
                </span>
                {[
                  { label: 'Explain this', prefix: 'Explain this clearly:\n\n' },
                  { label: 'Summarize this', prefix: 'Summarize the key points of this:\n\n' },
                  { label: 'Critique this', prefix: 'Critique the strengths and weaknesses of this:\n\n' },
                ].map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => {
                      const body = `${act.prefix}${incomingSharedContent.text}`;
                      clearIncomingSharedContent();
                      setDraft('');
                      void sendMessage(body);
                    }}
                    className="px-2.5 py-1 rounded-full bg-indigo-600 text-white font-medium cursor-pointer"
                  >
                    {act.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={clearIncomingSharedContent}
                aria-label="Dismiss shared banner"
                className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Pending Multimodal Attachments Preview Strip */}
          {pendingAttachments.length > 0 && (
            <div
              data-testid="pending-attachments-strip"
              className="flex flex-wrap items-center gap-2 px-2 py-1.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)]"
            >
              {pendingAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)] text-xs"
                >
                  {att.kind === 'image' && att.dataUrl ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="w-7 h-7 object-cover rounded shrink-0"
                    />
                  ) : att.kind === 'image' ? (
                    <ImageIcon className="w-4 h-4 text-indigo-500 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                  )}
                  <span className="truncate max-w-[140px] font-medium">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    aria-label={`Remove ${att.name}`}
                    className="p-0.5 rounded hover:bg-rose-500/15 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 rounded-2xl bg-[var(--surface-elevated)] border border-[var(--border-subtle)] focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 p-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.pdf,.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.py,.java,.kt,.go,.rs,.c,.cpp,.h,.html,.css,.xml,.yaml,.yml,.sh,.sql,.log"
              data-testid="chat-attach-input"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) {
                  void handleFilesSelected(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            {!isStreaming && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach image, PDF, or code file"
                title="Attach image, screenshot, PDF, or code/text file"
                data-testid="chat-attach-btn"
                className="p-2.5 rounded-xl shrink-0 border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:text-indigo-600 dark:hover:text-indigo-400 hover:border-indigo-400 transition-colors cursor-pointer"
              >
                <Paperclip className="w-5 h-5" />
              </button>
            )}
            <textarea
              ref={composerRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handleComposerPaste}
              placeholder={
                isDictating
                  ? 'Speak now — words appear here automatically...'
                  : compareMode
                    ? 'Ask once — both models reply side-by-side...'
                    : 'Ask anything, paste an image, or tap the mic...'
              }
              rows={2}
              data-testid="chat-composer-input"
              className="flex-1 resize-none bg-transparent px-2.5 py-2 text-base text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none max-h-44"
            />
            {!isStreaming && (
              <button
                type="button"
                onClick={handleToggleDictation}
                aria-label={isDictating ? 'Stop dictation' : 'Dictate message'}
                aria-pressed={isDictating}
                title={isDictating ? 'Stop dictation' : 'Dictate with microphone'}
                data-testid="chat-dictate-btn"
                className={`p-2.5 rounded-xl shrink-0 transition-colors cursor-pointer ${
                  isDictating
                    ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm ring-2 ring-rose-500/35'
                    : 'border border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:text-indigo-600 dark:hover:text-indigo-400 hover:border-indigo-400'
                }`}
              >
                {isDictating ? (
                  <MicOff className="w-5 h-5" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
              </button>
            )}
            {isStreaming ? (
              <button
                type="button"
                onClick={stopGeneration}
                data-testid="chat-stop-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold shrink-0 cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim() && pendingAttachments.length === 0}
                data-testid="chat-send-btn"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold shrink-0 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{compareMode ? 'Compare' : 'Send'}</span>
              </button>
            )}
          </div>
        </form>
      </div>
      )}
      <ConfirmDialog
        open={confirmDeleteActive && Boolean(activeConversation)}
        title="Delete This Conversation?"
        description={
          activeConversation
            ? `Permanently delete "${activeConversation.title}" and all ${activeMessages.length} message${activeMessages.length === 1 ? '' : 's'}?`
            : ''
        }
        note="Any EPUB editions previously generated from this conversation remain preserved independently in your EPUB Library."
        confirmLabel="Delete Conversation"
        onCancel={() => setConfirmDeleteActive(false)}
        onConfirm={async () => {
          const targetId = activeConversation?.id;
          setConfirmDeleteActive(false);
          if (targetId) {
            await deleteConversation(targetId);
          }
        }}
      />
    </div>
  );
};
